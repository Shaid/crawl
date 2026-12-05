/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 1.3, 2, 3): the event-file builder. At load, from the user's MM1 overlays, it lifts every
 * dispatcher handler (lift.ts), emits MM2 script segments (emit.ts) and writes an `event.dat`-shaped file: per screen one record of triplets, the script
 * segments, and the strings **copied from the user's files** into the in-memory record (never committed), plus the screen's extension table (ext.ts).
 *
 * Triplets follow MM1's dispatcher (tools/mm1/ovr.ts `dispatch`): the first table entry for a cell decides, its facing mask maps to MM2's facing bits
 * (N 0xC0 -> 0x80, E 0x30 -> 0x40, S 0x0C -> 0x20, W 0x03 -> 0x10: rules7 reads `A4-27622[shift]`, the shifts 6 / 4 / 2 / 0 of rules10 `faceMasks`).
 * A handler that reads the facing or the party's square is lifted once per facing / cell (one triplet each). A handler the lifter or the emitter refuses,
 * gets a script that only logs (`LOG`) and ends: no effect. R3: a gate cell runs XGATE (gate-run.ts: by reference) then the effects after a match; the
 * ending (ASTRAL f5EA) is a code-read override (`ENDING`).
 * Text (design 3): MM1 bytes up to the NUL, CR -> '@' (MM2's line break), bit 7 cleared, characters outside 0x20..0x7E (and a literal '@') -> '?', the
 * NUL -> 0xFF. Records are at most 0x8AC bytes (rules7 `EVENT_BUF_LEN`); a screen over budget loses its largest translations to `LOG` scripts until it fits.
 */
import { mm2Sound } from '../tables/sounds.ts';
import { lift, writableOd, type Lifted, type LiftResult } from './lift.ts';
import { emit, EXT, TOKEN_LEN, EXT_PAGE, EXT_PAGES, EXT_PAGE_OP, type ExtEntry } from './emit.ts';
import { GATE_OVERLAYS, isGateHandler } from './gates.ts';
import { GATE_MATCH } from '../gate-run.ts';
import { resolveExit, type Mm1Data } from '../world.ts';
import { OVR_CODE, OVR_DATA } from '../../mm1/ovr.ts';
import { EVENT_LOCATION_COUNT } from '../../mm2/event.ts';
import { EVENT_BUF_LEN } from '../../mm2/rules7.ts';
import { MM1_MAP_SCREENS } from '../../mm1/map.ts';
import { serviceCells, serviceScript, type ServiceCell } from './services.ts';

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
export interface EventBuild {
  evf: Uint8Array; screens: ScreenEvents[]; handlers: HandlerInfo[]; ext: ExtEntry[][]; cells: Set<number>;
  /** R4: the invented guild / skill squares that got a script (their page-1 bit is set by the world builder) */
  services: ServiceCell[];
}
export interface EventOpts {
  /** null controls for the tests */
  wrong?: 'skipOffByOne' | 'swapText';
  /** MM2's token-length table (from the user's executable, A4-27848): every native opcode the emitter uses must agree */
  tokenLen?: (op: number) => number;
  /** MM1 noises / dosound id -> MM2 sound id (-1 = none). Default: tables/sounds.ts (R3) */
  sound?: (id: number) => number;
  /** R4: the five towns' guild bits (MM2 A4-26281[town], from the user's executable); absent = no invented guild / skill squares */
  guildBits?: readonly number[];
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
  // the builder takes the variants up to the first refusal (the handler is then untranslated): lifting stops there
  outer: for (const [cell, mask] of cells) for (let f = 0; f < 4; f++) if (mask & [0xc0, 0x30, 0x0c, 0x03][f]) {
    const v = lift({ ...base, cell, facing: f });
    variants.push({ cell, facing: f, r: v });
    if (!v.ok) break outer;
  }
  return { r, variants };
}

export function buildEvents(d: Mm1Data, o: EventOpts = {}): EventBuild {
  const handlers: HandlerInfo[] = [];
  const screens: ScreenEvents[] = [];
  const cells = new Set<number>();
  for (const [op, len] of Object.entries(TOKEN_LEN)) if (o.tokenLen && o.tokenLen(Number(op)) !== len) throw new Error(`mm1-on-mm2: MM2 token length of opcode ${op} is ${o.tokenLen(Number(op))}, the emitter assumes ${len}`);
  const sound = o.sound ?? mm2Sound;
  const extras = o.guildBits ? serviceCells(d) : [], services: ServiceCell[] = [];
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
    const lifted = new Map<number, ReturnType<typeof liftHandler>>(), success = new Map<number, ReturnType<typeof liftHandler>>();
    for (const hi of byH.values()) lifted.set(hi.entry, liftHandler(d, s, hi.entry, hi.index, hi.cells, writable));
    // R3 gates by reference: the effects after a match, lifted from the overlay's one match address (code: the match path is never run, MM1 game-rules
    // 15.1); an overlay with two match paths (CAVE7) logs the match instead
    const matches = GATE_MATCH[name] ?? [];
    for (const hi of byH.values()) if (matches.length === 1 && (lifted.get(hi.entry)!.r as { gate?: boolean }).gate)
      success.set(s * 0x10000 + hi.entry, liftHandler(d, s, matches[0], hi.index, hi.cells, writable));
    const demoted = new Set<number>();
    let rec: ScreenEvents & { bytes: Uint8Array; services: ServiceCell[] } | null = null;
    // MM1's own translations first (the largest demoted until the record fits), then the R4 invented squares in the room left (last kind dropped first)
    for (;;) {
      rec = buildRecord(d, s, byH, lifted, demoted, o, sound, success);
      if (rec.size <= EVENT_BUF_LEN) break;
      const big = [...byH.values()].filter(h => h.grade === 'translated' && !demoted.has(h.entry))
        .sort((a, b) => b.variants.reduce((x, v) => x + rec!.segs[v.seg].length, 0) - a.variants.reduce((x, v) => x + rec!.segs[v.seg].length, 0))[0];
      if (!big) throw new Error(`mm1-on-mm2: screen ${s}'s event record does not fit (${rec.size} bytes)`);
      demoted.add(big.entry);
    }
    for (const mine = extras.filter(x => x.screen === s); mine.length; mine.pop()) {
      const r = buildRecord(d, s, byH, lifted, demoted, o, sound, success, mine);
      if (r.size <= EVENT_BUF_LEN) { rec = r; break; }
    }
    for (const hi of byH.values()) { handlers.push(hi); for (const [cell] of hi.cells) cells.add(s * 256 + cell); }
    for (const x of rec.services) { services.push(x); cells.add(s * 256 + x.cell); }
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
  return { evf, screens: screens.map(({ ...x }) => { delete (x as { bytes?: unknown }).bytes; delete (x as { services?: unknown }).services; return x; }), handlers, ext: screens.map(x => x.ext), cells, services };
}

/** handlers translated by a code-read override (R3) */
const ENDING: Record<string, true> = { 'ASTRAL:f5ea': true };
/** MM2 tokens in a byte string (skips count tokens: rules7) */
export function tokens(b: number[]): number {
  let n = 0;
  for (let i = 0; i < b.length; n++) { const l = TOKEN_LEN[b[i]]; if (!l) throw new Error(`mm1-on-mm2: no token length for opcode ${b[i]}`); i += l; }
  return n;
}

function buildRecord(d: Mm1Data, s: number, byH: Map<number, HandlerInfo>, lifted: Map<number, ReturnType<typeof liftHandler>>, demoted: Set<number>,
  o: EventOpts, sound: (id: number) => number, success: Map<number, ReturnType<typeof liftHandler>> = new Map(), extras: ServiceCell[] = []):
  ScreenEvents & { bytes: Uint8Array; services: ServiceCell[] } {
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
      if (k === undefined) { if (ext.length >= EXT_PAGE * EXT_PAGES) return null; k = ext.length; ext.push(e); extIdx.set(key, k); }
      return k;
    },
  };
  const seg = (bytes: number[]): number => {
    const key = bytes.join(',');
    let k = segIdx.get(key);
    if (k === undefined) { k = segs.length; segs.push(bytes); segIdx.set(key, k); }
    return k;
  };
  const logSeg = (hi: HandlerInfo, kind: number) => { const k = scope.ext([EXT.LOG, kind, s, hi.entry])!; return seg([0x0d, EXT_PAGE_OP + Math.floor(k / EXT_PAGE), 0x0d, 0x80 + (k % EXT_PAGE), 0x0f]); };
  const trip: [number, number, number][] = [];
  /** the ending (ASTRAL f5EA): the worthy award by extension ENDING (MM1's +500,000 XP scaled to MM2's curve, +0x7D = 0xFF, the count of worthy members
   *  into the condition byte; the rating kept in the extension state), the texts in the game's order, then MM1's `loadnext` to Sorpigal (8, 5) */
  const endingSeg = (): number[] | null => {
    const t = (a: number) => { const k = scope.text(a); return k === null || k >= 0xff ? null : [0x01, k]; };
    const call = (e: number[]) => { const k = scope.ext(e); return k === null ? null : [0x0d, EXT_PAGE_OP + Math.floor(k / EXT_PAGE), 0x0d, 0x80 + (k % EXT_PAGE)]; };
    const scr = resolveExit(d.mem, 4, 6, 1);
    if (scr === null) return null;
    const go = [0x0c, scr, (5 << 4) | 8];
    const snd = sound(2), parts = [snd >= 0 && snd < 0x80 ? [0x0d, snd] : [], t(0xcde4), [0x07], t(0xce51), t(0xca47), call([EXT.ENDING])];
    const yes = [t(0xcb92), [0x07], go], no = [t(0xcbe0), [0x07], go];
    if ([...parts, ...yes, ...no].some(x => x === null)) return null;
    const y = (yes as number[][]).flat();
    return [...(parts as number[][]).flat(), 0x11, tokens(y), ...y, ...(no as number[][]).flat()];
  };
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
    // a gate: XGATE (the player's keys to the original handler, the match bit into the condition byte), then the effects after a match
    let gateSeg = -1;
    if (hi.grade === 'gate') {
      const k = scope.ext([EXT.XGATE]);
      const sl = success.get(s * 0x10000 + hi.entry);
      let yes: number[] | null = null;
      if (sl?.r.ok) { const e = tryEmit(sl.r.l); if (e.ok && e.bytes.length <= 0xfe) yes = e.bytes; }
      if (!yes) { const kl = scope.ext([EXT.LOG, 2, s, hi.entry])!; yes = [0x0d, EXT_PAGE_OP + Math.floor(kl / EXT_PAGE), 0x0d, 0x80 + (kl % EXT_PAGE), 0x0f]; }
      if (k !== null && tokens(yes) <= 0xfe) gateSeg = seg([0x0d, EXT_PAGE_OP + Math.floor(k / EXT_PAGE), 0x0d, 0x80 + (k % EXT_PAGE), 0x11, tokens(yes), ...yes, 0x0f]);
    }
    // R3: the ending (ASTRAL's projector square, MM1 game-rules 5; code-read override, design 8 R3 note)
    if (hi.grade !== 'translated' && hi.grade !== 'gate' && ENDING[`${hi.ovr}:${hi.entry.toString(16)}`]) {
      const b = endingSeg();
      if (b) { hi.grade = 'translated'; hi.why = 'override'; gateSeg = seg(b); }
    }
    for (const [cell, mask] of hi.cells) {
      if (gateSeg >= 0) { trip.push([cell, gateSeg, mm2FacingBits(mask)]); continue; }
      if (hi.grade !== 'translated') { trip.push([cell, logSeg(hi, kind), mm2FacingBits(mask)]); continue; }
      if (hi.variants.length === 1 && hi.variants[0].cell === undefined) { trip.push([cell, hi.variants[0].seg, mm2FacingBits(mask)]); continue; }
      for (const v of hi.variants) if (v.cell === cell) trip.push([cell, v.seg, FACING_OF_BIT[v.facing!]]);
    }
  }
  // R4: the invented squares beside the inn (services.ts), all facings
  const services: ServiceCell[] = [];
  for (const x of extras) {
    const b = serviceScript(x.kind, c => scope.text(0, c), o.guildBits?.[s] ?? 0);
    if (b) { trip.push([x.cell, seg(b), 0xf0]); services.push(x); }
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
  return { screen: s, triplets: trip, segs, strings, ext, size: out.length, demoted: 0, bytes: Uint8Array.from(out), services };
}
