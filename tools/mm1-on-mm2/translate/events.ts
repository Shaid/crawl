/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 1.3, 2, 3): the event-file builder. At load, from the user's MM1 overlays, it lifts every
 * dispatcher handler (lift.ts), emits MM2 script segments (emit.ts) and writes an `event.dat`-shaped file: per screen one record of triplets, the script
 * segments, and the strings **copied from the user's files** into the in-memory record (never committed), plus the screen's extension table (ext.ts).
 *
 * Triplets follow MM1's dispatcher (tools/mm1/ovr.ts `dispatch`): the first table entry for a cell decides, its facing mask maps to MM2's facing bits
 * (N 0xC0 -> 0x80, E 0x30 -> 0x40, S 0x0C -> 0x20, W 0x03 -> 0x10: rules7 reads `A4-27622[shift]`, the shifts 6 / 4 / 2 / 0 of rules10 `faceMasks`).
 * A handler that reads the facing or the party's square is lifted once per facing / cell (one triplet each). A handler the lifter or the emitter refuses,
 * and a gate, gets a script that only logs (`LOG`) and ends: no effect (R3 translates more; gates run by reference in R3).
 * Text (design 3): MM1 bytes up to the NUL, CR -> '@' (MM2's line break), bit 7 cleared, characters outside 0x20..0x7E (and a literal '@') -> '?', the
 * NUL -> 0xFF. Records are at most 0x8AC bytes (rules7 `EVENT_BUF_LEN`); a screen over budget loses its largest translations to `LOG` scripts until it fits.
 */
import { lift, writableOd, type Lifted, type LiftResult } from './lift.ts';
import { emit, EXT, TOKEN_LEN, type ExtEntry } from './emit.ts';
import { GATE_OVERLAYS, isGateHandler } from './gates.ts';
import { resolveExit, type Mm1Data } from '../world.ts';
import { OVR_CODE, OVR_DATA } from '../../mm1/ovr.ts';
import { EVENT_LOCATION_COUNT } from '../../mm2/event.ts';
import { EVENT_BUF_LEN } from '../../mm2/rules7.ts';
import { MM1_MAP_SCREENS } from '../../mm1/map.ts';

/** MM1 facing mask bits -> MM2 facing bit (by shift): mask & 0xC0 -> 0x80, 0x30 -> 0x40, 0x0C -> 0x20, 0x03 -> 0x10 */
export function mm2FacingBits(mask: number): number {
  let b = 0;
  for (let f = 0; f < 4; f++) if (mask & [0xc0, 0x30, 0x0c, 0x03][f]) b |= [0x80, 0x40, 0x20, 0x10][f];
  return b;
}
export const FACING_OF_BIT = [0x80, 0x40, 0x20, 0x10];

export type Grade = 'translated' | 'untranslated' | 'gate';
export interface HandlerInfo {
  screen: number; ovr: string; entry: number; index: number;
  /** the dispatcher entries (cell, mask) that reach it (first entry per cell) */
  cells: [number, number][];
  grade: Grade; why?: string;
  /** translated variants: unspecialised, or one per (cell, facing) */
  variants: { cell?: number; facing?: number; lifted: Lifted; seg: number }[];
}
export interface ScreenEvents { screen: number; triplets: [number, number, number][]; segs: number[][]; strings: number[]; ext: ExtEntry[]; size: number; demoted: number }
export interface EventBuild { evf: Uint8Array; screens: ScreenEvents[]; handlers: HandlerInfo[]; ext: ExtEntry[][]; cells: Set<number> }
export interface EventOpts {
  /** null controls for the tests */
  wrong?: 'skipOffByOne' | 'swapText';
  /** MM2's token-length table (from the user's executable, A4-27848): every native opcode the emitter uses must agree */
  tokenLen?: (op: number) => number;
  /** MM1 noises / dosound id -> MM2 sound id (-1 = none). Default: none (the sound table is reviewed with the art, design 6) */
  sound?: (id: number) => number;
}

/** MM1 text at a DS address -> MM2 record bytes (without the 0xFF terminator), from the user's files; null when no NUL within 600 bytes */
export function convertText(read: (a: number) => number, addr: number): number[] | null {
  const out: number[] = [];
  for (let i = 0; i < 600; i++) {
    const c = read((addr + i) & 0xffff);
    if (c === 0) return out;
    if (c === 0x0d) { out.push(0x40); continue; }
    const ch = c & 0x7f;
    out.push(ch >= 0x20 && ch < 0x7f && ch !== 0x40 ? ch : 0x3f);
  }
  return null;
}

/** the dispatcher entries of a screen: [index, cell, mask, handler], first entry per cell, handlers inside the overlay's code */
export function entriesOf(d: Mm1Data, s: number): [number, number, number, number][] {
  const sc = d.screens[s], l = sc.layout;
  if (!l || GATE_OVERLAYS.includes(sc.ovr.name.replace('.OVR', ''))) return [];
  const o = sc.ovr, dd = (a: number) => (a - OVR_DATA < o.data.length ? o.data[a - OVR_DATA] : 0);
  const n = dd(l.countAddr), seen = new Set<number>(), out: [number, number, number, number][] = [];
  for (let k = 0; k < n; k++) {
    const cell = dd(l.cells + k);
    if (seen.has(cell)) continue;
    seen.add(cell);
    const h = dd(l.handlers + 2 * k) | (dd(l.handlers + 2 * k + 1) << 8), mask = dd(l.masks + k);
    if (h < OVR_CODE || h >= OVR_CODE + o.csz || !mask) continue;
    out.push([k, cell, mask, h]);
  }
  return out;
}

/** lift one handler; facing / position reads restart it per (cell, facing) of its entries */
export function liftHandler(d: Mm1Data, s: number, entry: number, index: number, cells: [number, number][], writable: Set<number>):
  { r: LiftResult; variants?: { cell: number; facing: number; r: LiftResult }[] } {
  const sc = d.screens[s], name = sc.ovr.name.replace('.OVR', '');
  const base = { ovr: sc.ovr, name, index, entry, writable, screenOf: (al: number, bl: number, bp: number) => resolveExit(d.mem, al, bl, bp) };
  const r = lift(base);
  if (r.ok || !r.why.startsWith('specialize')) return { r };
  const variants: { cell: number; facing: number; r: LiftResult }[] = [];
  for (const [cell, mask] of cells) for (let f = 0; f < 4; f++) if (mask & [0xc0, 0x30, 0x0c, 0x03][f]) variants.push({ cell, facing: f, r: lift({ ...base, cell, facing: f }) });
  return { r, variants };
}

export function buildEvents(d: Mm1Data, o: EventOpts = {}): EventBuild {
  const handlers: HandlerInfo[] = [];
  const screens: ScreenEvents[] = [];
  const cells = new Set<number>();
  for (const [op, len] of Object.entries(TOKEN_LEN)) if (o.tokenLen && o.tokenLen(Number(op)) !== len) throw new Error(`mm1-on-mm2: MM2 token length of opcode ${op} is ${o.tokenLen(Number(op))}, the emitter assumes ${len}`);
  const sound = o.sound ?? (() => -1);
  for (let s = 0; s < MM1_MAP_SCREENS; s++) {
    const sc = d.screens[s], name = sc.ovr.name.replace('.OVR', '');
    const ents = entriesOf(d, s);
    const byH = new Map<number, HandlerInfo>();
    for (const [k, cell, mask, h] of ents) {
      let hi = byH.get(h);
      if (!hi) { hi = { screen: s, ovr: name, entry: h, index: k, cells: [], grade: 'untranslated', variants: [] }; byH.set(h, hi); }
      hi.cells.push([cell, mask]);
    }
    const writable = ents.length ? writableOd(sc.ovr, [...byH.keys()].filter(h => !isGateHandler(name, h)), name) : new Set<number>();
    const lifted = new Map<number, ReturnType<typeof liftHandler>>();
    for (const hi of byH.values()) lifted.set(hi.entry, liftHandler(d, s, hi.entry, hi.index, hi.cells, writable));
    // build the record, demoting the largest translations while it does not fit
    const demoted = new Set<number>();
    let rec: ScreenEvents & { bytes: Uint8Array } | null = null;
    for (;;) {
      rec = buildRecord(d, s, byH, lifted, demoted, o, sound);
      if (rec.size <= EVENT_BUF_LEN) break;
      const big = [...byH.values()].filter(h => h.grade === 'translated' && !demoted.has(h.entry))
        .sort((a, b) => b.variants.reduce((x, v) => x + rec!.segs[v.seg].length, 0) - a.variants.reduce((x, v) => x + rec!.segs[v.seg].length, 0))[0];
      if (!big) throw new Error(`mm1-on-mm2: screen ${s}'s event record does not fit (${rec.size} bytes)`);
      demoted.add(big.entry);
    }
    for (const hi of byH.values()) { handlers.push(hi); for (const [cell] of hi.cells) cells.add(s * 256 + cell); }
    screens.push({ ...rec, demoted: demoted.size });
  }
  // the event file: 71 records (screens 0..54 built, the rest empty), 6-byte big-endian headers
  const EMPTY = [0, 0, 0, 3, 0, 0xff, 0xff];
  const recs: number[][] = [];
  for (let i = 0; i < EVENT_LOCATION_COUNT; i++) { const r = screens[i] as (ScreenEvents & { bytes?: Uint8Array }) | undefined; recs.push(r?.bytes ? [...r.bytes] : EMPTY); }
  const total = EVENT_LOCATION_COUNT * 6 + recs.reduce((a, r) => a + r.length, 0);
  const evf = new Uint8Array(total);
  let off = EVENT_LOCATION_COUNT * 6;
  recs.forEach((r, i) => {
    evf[i * 6] = off >>> 24; evf[i * 6 + 1] = (off >>> 16) & 0xff; evf[i * 6 + 2] = (off >>> 8) & 0xff; evf[i * 6 + 3] = off & 0xff;
    evf[i * 6 + 4] = r.length >> 8; evf[i * 6 + 5] = r.length & 0xff;
    evf.set(r, off); off += r.length;
  });
  return { evf, screens: screens.map(({ ...x }) => { delete (x as { bytes?: unknown }).bytes; return x; }), handlers, ext: screens.map(x => x.ext), cells };
}

function buildRecord(d: Mm1Data, s: number, byH: Map<number, HandlerInfo>, lifted: Map<number, ReturnType<typeof liftHandler>>, demoted: Set<number>,
  o: EventOpts, sound: (id: number) => number): ScreenEvents & { bytes: Uint8Array } {
  const sc = d.screens[s];
  const strings: number[] = [], strKeys: string[] = [], strIdx = new Map<string, number>(), strBytes: number[][] = [];
  const ext: ExtEntry[] = [], extIdx = new Map<string, number>();
  const segs: number[][] = [], segIdx = new Map<string, number>();
  const read = (a: number) => (a >= OVR_DATA && a - OVR_DATA < sc.ovr.data.length ? sc.ovr.data[a - OVR_DATA] : a >= OVR_DATA ? 0 : d.mem.ds[a]);
  let room = true;
  const scope = {
    screen: s,
    sound,
    text(addr: number, chars?: number[]): number | null {
      const key = chars ? `c${chars.join(',')}` : `a${addr}`;
      let k = strIdx.get(key);
      if (k !== undefined) return k;
      const b = chars ? convertText(i => (i < chars.length ? chars[i] : 0), 0) : convertText(read, addr);
      if (!b || !room || strings.length >= 0xfe) return null;
      k = strings.length; strings.push(addr); strKeys.push(key); strBytes.push(b); strIdx.set(key, k);
      return k;
    },
    ext(e: ExtEntry): number | null {
      const key = e.join(',');
      let k = extIdx.get(key);
      if (k === undefined) { if (ext.length >= 0x7f) return null; k = ext.length; ext.push(e); extIdx.set(key, k); }
      return 0x80 + k;
    },
  };
  const seg = (bytes: number[]): number => {
    const key = bytes.join(',');
    let k = segIdx.get(key);
    if (k === undefined) { k = segs.length; segs.push(bytes); segIdx.set(key, k); }
    return k;
  };
  const logSeg = (hi: HandlerInfo, kind: number) => seg([0x0d, scope.ext([EXT.LOG, kind, s, hi.entry])!, 0x0f]);
  const trip: [number, number, number][] = [];
  for (const hi of byH.values()) {
    hi.variants = []; hi.why = undefined;
    const L = lifted.get(hi.entry)!;
    const fail = (why: string, gate = false) => { hi.grade = gate ? 'gate' : 'untranslated'; hi.why = why; hi.variants = []; };
    // a failed emit leaves nothing in the record's tables (roll back to the checkpoint)
    const tryEmit = (l: Lifted) => {
      const cp = [strings.length, ext.length];
      const r = emit(l, scope, o.wrong === 'skipOffByOne' ? { wrong: 'skipOffByOne' } : {});
      if (!r.ok) {
        strings.splice(cp[0]);
        for (const k of strKeys.splice(cp[0])) strIdx.delete(k);
        strBytes.splice(cp[0]);
        for (const e of ext.splice(cp[1])) extIdx.delete(e.join(','));
      }
      return r;
    };
    if (!L.r.ok && !L.variants) fail(L.r.why, !!L.r.gate);
    else if (demoted.has(hi.entry)) fail('record-budget');
    else if (L.r.ok) {
      const e = tryEmit(L.r.l);
      if (e.ok) { hi.grade = 'translated'; hi.variants = [{ lifted: L.r.l, seg: seg(e.bytes) }]; } else fail(e.why);
    } else {
      const vs: HandlerInfo['variants'] = [];
      let why = '';
      for (const v of L.variants!) {
        if (!v.r.ok) { why = v.r.why; break; }
        const e = tryEmit(v.r.l);
        if (!e.ok) { why = e.why; break; }
        vs.push({ cell: v.cell, facing: v.facing, lifted: v.r.l, seg: seg(e.bytes) });
      }
      if (why) fail('variant:' + why); else { hi.grade = 'translated'; hi.variants = vs; }
    }
    const kind = hi.grade === 'gate' ? 1 : 0;
    for (const [cell, mask] of hi.cells) {
      if (hi.grade !== 'translated') { trip.push([cell, logSeg(hi, kind), mm2FacingBits(mask)]); continue; }
      if (hi.variants.length === 1 && hi.variants[0].cell === undefined) { trip.push([cell, hi.variants[0].seg, mm2FacingBits(mask)]); continue; }
      for (const v of hi.variants) if (v.cell === cell) trip.push([cell, v.seg, FACING_OF_BIT[v.facing!]]);
    }
  }
  if (o.wrong === 'swapText' && strBytes.length >= 2) [strBytes[0], strBytes[1]] = [strBytes[1], strBytes[0]];
  room = false;
  // record: triplets, 00 00 00, LE word = 2 + script bytes, segments (each ends 0xFF), strings (each ends 0xFF)
  const scripts = segs.flatMap(b => [...b, 0xff]);
  const out: number[] = [];
  for (const [c, h, f] of trip) out.push(c, h, f);
  out.push(0, 0, 0);
  const w = 2 + scripts.length;
  out.push(w & 0xff, w >> 8, ...scripts);
  for (const b of strBytes) out.push(...b, 0xff);
  if (segs.length > 0xfe) throw new Error(`mm1-on-mm2: screen ${s} has ${segs.length} script segments`);
  return { screen: s, triplets: trip, segs, strings, ext, size: out.length, demoted: 0, bytes: Uint8Array.from(out) };
}
