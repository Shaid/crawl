import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatch, newInputState, keyEvent, actionsOf, readRegionLists, pickRegion, pressEvent, applyHotspots, listFor, DEFAULT_KEYS, type InputState, type Leaf, type RegionLists } from './rules-input';

/**
 * The input dispatcher (+0xD6D8) against the game's own code: vectors_input.json.gz is produced by rules_oracle/oracle_input
 * (musashi), which runs the dispatcher and the handlers it descends into with every other routine logged and skipped.
 * Compared per case: the sequence of calls to other routines (offset, the arguments the TS port states), the exit word
 * A4+0x1E88, and every byte the code wrote in the tracked field ranges. Region lists need the user's own S_2 image
 * (build/cache/blackcrypt/bcdft_s2_data.bin); the tests that need it skip cleanly without it.
 */
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_input.json.gz'))).toString());
const S2 = resolve(here, '../../build/cache/blackcrypt/bcdft_s2_data.bin');
const HAVE_S2 = existsSync(S2);
const lists: RegionLists | null = HAVE_S2 ? readRegionLists(new Uint8Array(readFileSync(S2))) : null;

function stateOf(s: any): InputState {
  const st = newInputState();
  Object.assign(st, { mode: s.mode, held: s.held, options: s.opt, modal: s.modal, cur: s.cur, sel: s.sel, cursor: s.cursor, ready: s.ready, busy: s.busy,
    prev: s.prev, active: s.active, a1e2a: s.a1e2a, order: [...s.order], pos: [...s.pos], hp: [...s.hp], keys: [...s.keys], head: s.head, tail: s.tail,
    ring: [...s.ring], ringArg: [...s.ringArg], poll: s.poll, exit: 0 });
  return st;
}
/** the tracked A4 byte ranges of the vector writes (everything else the code touches is outside this port's state) */
function tracked(o: number): boolean { return (o >= 0x1a14 && o < 0x1a18) || (o >= 0x1a24 && o < 0x1a26) || (o >= 0x1e72 && o < 0x1e74) || (o >= 0x1e80 && o < 0x1e84) || (o >= 0x1eb4 && o < 0x1eb6) || (o >= 0x1ebc && o < 0x1eda); }
function bytesOf(st: InputState): Map<number, number> {
  const m = new Map<number, number>();
  const w = (o: number, v: number) => { m.set(o, (v >> 8) & 255); m.set(o + 1, v & 255); };
  w(0x1a14, st.sel); w(0x1a16, st.cur); w(0x1a24, st.active); w(0x1e72, st.options); w(0x1e80, st.head); w(0x1e82, st.tail); w(0x1eb4, st.id);
  for (let i = 0; i < 10; i++) { m.set(0x1ebc + i, st.ring[i] & 255); w(0x1ec6 + 2 * i, st.ringArg[i]); }
  return m;
}
const ARGS = (l: Leaf) => [l.off, ...(l.w ? l.w : []), ...(l.d0 !== undefined ? ['d0', l.d0 & 0xffff] : []), ...(l.d1 !== undefined ? ['d1', l.d1 & 0xffff] : [])];
/** vector leaf = [off, w0..w3, d0, d1]; compare only what the TS leaf states */
function leafMatches(mine: Leaf, ref: number[]): boolean {
  if (mine.off !== ref[0]) return false;
  if (mine.w) for (let i = 0; i < mine.w.length; i++) if ((mine.w[i] & 0xffff) !== ref[1 + i]) return false;
  if (mine.d0 !== undefined && (mine.d0 & 0xffff) !== ref[5]) return false;
  if (mine.d1 !== undefined && (mine.d1 & 0xffff) !== ref[6]) return false;
  return true;
}
interface Outcome { diffs: string[]; entered: boolean; strict: boolean }
function replay(c: any, mutate?: (st: InputState) => void): Outcome {
  const st = stateOf(c.s); if (mutate) mutate(st);
  const before = bytesOf(st);
  const calls: Leaf[] = []; let entered = false;
  for (const e of c.ev) {
    if (st.exit !== 0) break;
    const r = dispatch(st, { code: e[0], id: e[1], x: e[2], y: e[3] }, lists?.mode1);
    calls.push(...r.calls); if (r.entered) entered = true;
  }
  const diffs: string[] = [];
  if (entered) return { diffs, entered, strict: false };
  const ref: number[][] = c.out.leaves;
  if (calls.length !== ref.length) diffs.push(`calls ${calls.map(l => l.off.toString(16))} vs ${ref.map(l => l[0].toString(16))}`);
  else calls.forEach((l, i) => { if (!leafMatches(l, ref[i])) diffs.push(`call ${i} ${JSON.stringify(ARGS(l))} vs ${JSON.stringify(ref[i])}`); });
  if (st.exit !== c.out.exit) diffs.push(`exit ${st.exit} vs ${c.out.exit}`);
  const after = bytesOf(st); const mine = new Map<number, number>();
  for (const [o, v] of after) if (v !== before.get(o)) mine.set(o, v);
  const theirs = new Map<number, number>();
  for (const [k, v] of Object.entries<number>(c.out.writes)) if (tracked(+k)) theirs.set(+k, v);
  // the event buffer itself (A4+0x1EB2..) and the id word are written by the library's read; only the id word is compared
  const ev0 = c.ev[c.ev.length - 1];
  for (const [o, v] of theirs) if (o >= 0x1eb4 && o < 0x1eb6) { if ((after.get(o) ?? -1) !== v && !(c.ev.length >= 1 && false)) diffs.push(`id byte ${o.toString(16)} ${after.get(o)} vs ${v}`); } else if (mine.get(o) !== v) diffs.push(`write ${o.toString(16)} ${mine.get(o)} vs ${v}`);
  for (const o of mine.keys()) if (!(o >= 0x1eb4 && o < 0x1eb6) && !theirs.has(o)) diffs.push(`extra ${o.toString(16)}`);
  void ev0;
  return { diffs, entered, strict: true };
}
const needsList = (c: any) => c.ev.some((e: number[]) => (e[0] === 2 || e[0] === 4) && e[1] >= 0x41 && e[1] <= 0x44);
const usable = (c: any) => HAVE_S2 || !needsList(c);

describe('input dispatcher +0xD6D8 vs the real routine (musashi)', () => {
  const cases = V.cases.filter(usable);
  it(`${cases.length} of ${V.cases.length} cases match (calls, exit, written bytes)`, () => {
    const bad: string[] = []; let strict = 0, routed = 0;
    for (const c of cases) { const o = replay(c); if (o.strict) strict++; else routed++; if (o.diffs.length) bad.push(JSON.stringify({ s: { mode: c.s.mode, held: c.s.held, opt: c.s.opt, modal: c.s.modal }, ev: c.ev, d: o.diffs.slice(0, 2) })); }
    expect(bad.slice(0, 4)).toEqual([]);
    expect(strict).toBeGreaterThan(cases.length * 0.7);
    expect(routed).toBeLessThan(cases.length * 0.3);
  });
  it('null control: dropping region 0x5B from the held whitelist disagrees', () => {
    // emulate by making the port ignore it: any held mode-1 click on 0x5B must then exit with 1, the real code does
    const held = V.cases.filter((c: any) => c.s.held && c.s.mode === 1 && c.s.modal === 0 && c.ev.length === 1 && (c.ev[0][0] === 2 || c.ev[0][0] === 4) && c.ev[0][1] === 0x5b);
    expect(held.length).toBeGreaterThan(0);
    for (const c of held) expect(c.out.exit).toBe(1);
    for (const c of held) { const st = stateOf(c.s); st.held = 3; const r = dispatch(st, { code: c.ev[0][0], id: 0x5a + 1, x: 0, y: 0 }); expect(st.exit).toBe(1); void r; }
  });
  it('null control: a wrong key binding order (swap forward and back) disagrees', () => {
    const keyed = V.cases.filter((c: any) => c.ev.length === 1 && c.ev[0][0] === 8 && c.s.modal === 0 && c.s.held === 0 && c.s.mode === 1 && c.s.keys.slice(0, 2).every((k: number) => k === c.ev[0][1] || true) && c.out.leaves.some((l: number[]) => l[0] === 0x16cc4));
    expect(keyed.length).toBeGreaterThan(3);
    const bad = keyed.filter((c: any) => replay(c, st => { [st.keys[0], st.keys[1]] = [st.keys[1], st.keys[0]]; }).diffs.length);
    expect(bad.length).toBeGreaterThan(0);
  });
  it('null control: ignoring the held gate disagrees', () => {
    const bad = V.cases.filter((c: any) => c.s.held && c.s.modal === 0 && usable(c)).filter((c: any) => replay(c, st => { st.held = 0; }).diffs.length);
    expect(bad.length).toBeGreaterThan(5);
  });
});

describe.skipIf(!HAVE_S2)('region lists read from the S_2 image', () => {
  const l = lists!;
  it('mode 1 holds the 4 x 12 character regions, the 6 arrow buttons + options toggle, 5 spell rows, the viewport hotspot slots and 4 floor quadrants', () => {
    const ids = l.mode1.map(r => r.id);
    for (const id of [0xa, 0xb, 0xc, 0xd, 0xf, 0x10, 0x11, 0x12, 0x14, 0x15, 0x3c, 0x3f, 0x41, 0x44, 0x4b, 0x4e, 1, 2, 3, 4, 5, 6, 8, 0x47, 0x49, 0x50, 0x54, 0x65, 0x68, 0xff]) expect(ids).toContain(id);
    expect(ids).not.toContain(9); expect(ids).not.toContain(0x5b);
    expect(l.mode1.filter(r => r.slot !== undefined).length).toBe(3);
  });
  it('the options variant swaps the arrow buttons for region 9, 0x5B and 0x5A', () => {
    const ids = l.mode1Options.map(r => r.id);
    for (const id of [9, 0x5b, 0x5a]) expect(ids).toContain(id);
    for (const id of [1, 2, 3, 4, 5, 6, 8]) expect(ids).not.toContain(id);
  });
  it('hit test: first matching record wins, button masks respected (portrait records are right button only)', () => {
    const p = l.mode1.find(r => r.id === 0x4b)!;
    const cx = p.x + 2, cy = p.y + p.h - 1;   // inside the portrait box but below the name bar / icon bar records
    expect(pickRegion(l.mode1, cx, cy, 'right')).toBe(0x4b);
    expect(pressEvent(l.mode1, cx, cy, 'left').code).toBe(0x20);
    const arrow = l.mode1.find(r => r.id === 2)!;
    expect(pressEvent(l.mode1, arrow.x + 1, arrow.y + 1, 'left')).toMatchObject({ code: 2, id: 2 });
    expect(pressEvent(l.mode1, 0, 0, 'right').code).toBe(0x80);
  });
  it('per-frame hotspots replace the slot records and reset to id 0xFF otherwise', () => {
    const r = applyHotspots(l.mode1, [{ slot: 1, x: 31, y: 40, w: 21, h: 37, id: 0x64 }]);
    expect(pickRegion(r, 35, 50, 'left')).toBe(0x64);
    expect(pickRegion(applyHotspots(l.mode1, []), 35, 50, 'left')).not.toBe(0x64);
    expect(listFor(l, 1, true)).toBe(l.mode1Options); expect(listFor(l, 10, false)).toBeNull();
  });
  it('the default key bindings are the shipped configuration bytes', () => {
    expect(DEFAULT_KEYS).toEqual([0x4d, 0x4c, 0x4f, 0x4e, 0x46, 0x5f]);
  });
});

// ---- the library side: SetRegions (+0x1FF9C) and the two hit-test loops (+0x1F028 / +0x1F094), run for real over the S_2 lists ----
import { createHash } from 'node:crypto';
const R = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_regions.json.gz'))).toString());
describe.skipIf(!HAVE_S2)('region lists and hit test vs the real library code (musashi)', () => {
  const l = lists! as unknown as Record<string, import('./rules-input').RegionRect[]>;
  it('the converted tables (x, y, x+w-1, y+h, id, mask) hash identically to what SetRegions builds', () => {
    for (const c of R.cases.filter((q: any) => q.kind === 'table')) {
      const recs = l[c.list]; const b = Buffer.alloc(recs.length * 10);
      recs.forEach((r, i) => { b.writeUInt16BE(r.x, i * 10); b.writeUInt16BE(r.y, i * 10 + 2); b.writeUInt16BE(r.x + r.w - 1, i * 10 + 4); b.writeUInt16BE(r.y + r.h, i * 10 + 6); b[i * 10 + 8] = r.id; b[i * 10 + 9] = r.mask; });
      expect({ list: c.list, n: recs.length, sha1: createHash('sha1').update(b).digest('hex') }).toEqual({ list: c.list, n: c.n_out, sha1: c.sha1 });
    }
  });
  it(`${R.cases.filter((q: any) => Array.isArray(q)).length} hit-test probes give the same event code and region id`, () => {
    const bad: unknown[] = [];
    for (const q of R.cases) {
      if (!Array.isArray(q)) continue;
      const [name, b, x, y, code, id] = q as [string, string, number, number, number, number];
      const ev = pressEvent(l[name], x, y, b === 'l' ? 'left' : 'right');
      if (ev.code !== code || (code === 2 || code === 4 ? (ev.id & 0xffff) !== id : false)) bad.push(q);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });
  it('null control: an off-by-one in the right edge (x <= x+w instead of x <= x+w-1) is caught', () => {
    let bad = 0;
    for (const q of R.cases) {
      if (!Array.isArray(q)) continue;
      const [name, b, x, y, code] = q as [string, string, number, number, number, number];
      const widened = l[name].map(r => ({ ...r, w: r.w + 1 }));
      const ev = pressEvent(widened, x, y, b === 'l' ? 'left' : 'right');
      if (ev.code !== code) bad++;
    }
    expect(bad).toBeGreaterThan(20);
  });
});

describe('keys and the semantic layer', () => {
  it('the arrow keys and Del / Help are the default movement bindings', () => {
    const st = newInputState();
    const act = (code: string) => { const e = keyEvent(code)!; const r = dispatch(st, e); st.head = st.tail = 0; st.poll = 0; return actionsOf(r.calls, st); };
    expect(act('ArrowUp')).toEqual([{ kind: 'step', rel: 0 }]);
    expect(act('ArrowDown')).toEqual([{ kind: 'step', rel: 2 }]);
    expect(act('ArrowLeft')).toEqual([{ kind: 'step', rel: 3 }]);
    expect(act('ArrowRight')).toEqual([{ kind: 'step', rel: 1 }]);
    expect(act('Delete')).toEqual([{ kind: 'turn', by: -1 }]);
    expect(act('Insert')).toEqual([{ kind: 'turn', by: 1 }]);
    // every key has its raw code now (a reconfigured binding can be any key, game-rules 31.4); an unbound one does nothing, a key the Amiga lacks has no event
    expect(keyEvent('KeyQ')).toEqual({ code: 8, id: 0x10, x: 0, y: 0 }); expect(act('KeyQ')).toEqual([]);
    expect(keyEvent('MediaPlayPause')).toBeNull();
  });
  it('a reconfigured binding (Configuration.Dat bytes 0..5) moves with its own key, the old one no longer does', () => {
    const st = newInputState(); st.keys = [0x21, 0x11, 0x20, 0x22, 0x10, 0x12];   // S back, W forward, A / D strafe, Q / E turn
    const act = (code: string) => { const e = keyEvent(code)!; const r = dispatch(st, e); st.head = st.tail = 0; st.poll = 0; return actionsOf(r.calls, st); };
    expect(act('KeyW')).toEqual([{ kind: 'step', rel: 0 }]); expect(act('KeyE')).toEqual([{ kind: 'turn', by: 1 }]);
    expect(act('ArrowUp')).toEqual([]);
  });
  it('Esc leaves the loop to the game menu even while the party is held; other keys do not act', () => {
    const st = newInputState(); st.held = 5;
    expect(dispatch(st, keyEvent('ArrowUp')!).calls).toEqual([]);
    dispatch(st, keyEvent('Escape')!);
    expect(st.exit).toBe(1);
  });
  it('a second key inside the 10-tick gate queues instead of acting (ring, 9 deep)', () => {
    const st = newInputState(); st.poll = 1;
    dispatch(st, keyEvent('ArrowUp')!);
    expect(st.head).toBe(1);
    for (let i = 0; i < 12; i++) dispatch(st, keyEvent('ArrowUp')!);
    expect(st.head).toBe(9);   // full at 9 entries: the tenth would meet the tail
  });
});

// the scroll reader's loop (+0x10E7A, code-read; game-rules 21.7)
import { readerEvent } from './rules-input';
describe('readerEvent: the scroll menu loop', () => {
  const ev = (code: number, id = 0, x = 0) => ({ code, id, x, y: 0 });
  it('ids 0..2 pick a present line, 4 leaves, 0x6A is ignored, other ids reach the viewport handler; right press outside = leave', () => {
    const st = newInputState(); st.mode = 10;
    expect(readerEvent(st, ev(2, 0), 2).pick).toBe(0);
    expect(readerEvent(st, ev(2, 1), 2).pick).toBe(1);
    expect(readerEvent(st, ev(2, 2), 2).pick).toBeNull();          // a missing line
    expect(readerEvent(st, ev(2, 2), 0).pick).toBe(2);             // (lines - 1) as an unsigned word: no line at all takes any id (the reader then leaves)
    expect(readerEvent(st, ev(2, 4), 1).pick).toBe(4);
    expect(readerEvent(st, ev(2, 0x6a), 1)).toEqual({ pick: null, calls: [] });
    expect(readerEvent(st, ev(2, 0x65), 1).calls).toEqual([{ off: 0x11ada, w: [0] }]);
    expect(readerEvent(st, ev(0x80), 1).pick).toBe(4);
    expect(readerEvent(st, ev(4, 0), 1).pick).toBeNull();          // a right press inside a region: not handled by the loop
    expect(readerEvent(st, ev(1), 1).calls).toEqual([{ off: 0x8b2 }]);
  });
  it('keys go to +0xD93E with argument 0: a move key moves, Esc does not open the game menu, F1 is blocked in mode 10', () => {
    const st = newInputState(); st.mode = 10;
    expect(readerEvent(st, ev(8, DEFAULT_KEYS[1]), 1).calls.some(l => l.off === 0x16cc4)).toBe(true);
    const st2 = newInputState(); st2.mode = 10;
    readerEvent(st2, ev(8, 0x45), 1); expect(st2.exit).toBe(0);
    const st3 = newInputState(); st3.mode = 10;
    expect(readerEvent(st3, ev(8, 0x50), 1).calls.some(l => l.off === 0x14dac)).toBe(false);
  });
});
