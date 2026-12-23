/**
 * Inventory phase M3 in the engine: the explore commands that run as TypeScript ports (`explore-run.ts` `PORTED`, `tools/mm2/explore.ts`) against the routine run
 * on the 68000 interpreter (test oracle only) from the same engine snapshots, key by key: the same drawing (the views replay the op list), the same stop and keys
 * taken, the same memory after. The ports' agreement with the game itself is `__tests__/explore.test.ts` (Unicorn vectors). Needs the user's files.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { runPicture } from './screenrun';
import { runPort, PORTED } from './explore-run';
import { GfxPages } from '../gfx-pages';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]) => Mm2Engine.step(st, c);
const ENTRY: Record<string, number> = { controls: 0x13cce, exchange: 0x20f58, dismiss: 0x141f4, view: 0x0907a, mkey: 0x0223a };
const KEY: Record<string, number> = { controls: 0x43, exchange: 0x45, dismiss: 0x44, view: 0x31, mkey: 0x4d };
const pic = (ops: import('../gfx-pages').GfxOp[]) => { const p = new GfxPages(); p.replay(ops); return [p.rows(0), p.rows(1)]; };

/** two hirelings (roster records 24 and 25) after the six characters: party places 7 and 8 */
const hirelings = (st: Mm2State) => {
  const P = 0x167ffe - 31082;
  st.mem.w16(P + 12, 24); st.mem.w16(P + 14, 25); st.mem.w16(0x167ffe - 31066, 8);
};
/** both ways from the command's snapshot, after every prefix of `keys` */
function agree(name: string, keys: number[], prep?: (st: Mm2State) => void) {
  const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
  prep?.(st);
  run(st, { kind: 'command', key: KEY[name] });
  expect(st.mode).toBe('command');
  const c = st.xc!;
  expect(c.name).toBe(name);
  for (let n = 0; n <= keys.length; n++) {
    const a = c.snap.clone(), b = c.snap.clone();
    const ks = keys.slice(0, n);
    // the sheet's spell dispatcher CODE+0xCD90 (ncspells.ts) and spell 5's M screen CODE+0x223A (automap.ts) are ports: the routine whole on the interpreter is the oracle
    const p = runPort(world().exe!, a, name, c.args, ks);
    const q = runPicture(world().exe!, b, ENTRY[name], c.args, ks, world().strdat, undefined, { numReal: true, blits: true });
    expect(p.stop, `${name} ${n}`).toBe(q.stop);
    expect(p.used).toBe(q.used);
    expect(pic(p.ops)).toEqual(pic(q.ops));
    expect(Buffer.from(a.win).equals(Buffer.from(b.win)), 'memory').toBe(true);
    expect(p.calls).toEqual(q.calls);
    if (p.stop === 'done') break;
  }
}
const A4 = 0x167ffe, ROSTER = A4 - 10814;
/** the first item id whose use power (record +0x0F) passes `ok` */
const itemWith = (st: Mm2State, ok: (p: number) => boolean) => { for (let id = 1; id < 255; id++) if (ok(st.mem.r8(A4 - 16126 + 20 * id + 15))) return id; return 0; };
/** pack items for the sheet's commands: member 1 (roster 0) gets a spell item (2 charges), a stat item (1 charge), a weapon and an equipped spell item; member 2 a full pack */
const kit = (st: Mm2State) => {
  const m = st.mem, r0 = ROSTER, r1 = ROSTER + 130;
  const spell = itemWith(st, p => p >= 0x80), stat = itemWith(st, p => p > 0 && p < 0x80);
  m.w8(r0 + 58, spell); m.w8(r0 + 64, 2); m.w8(r0 + 59, stat); m.w8(r0 + 65, 1); m.w8(r0 + 60, m.r8(r1 + 40)); m.w8(r0 + 61, 0x0b); m.w8(r0 + 67, 0xff);
  m.w8(r0 + 41, spell); m.w8(r0 + 47, 1);
  for (let k = 0; k < 6; k++) m.w8(r1 + 58 + k, 2);
  m.w32(r0 + 102, 500); m.w16(r0 + 92, 30); m.w8(r0 + 37, 20); m.w16(ROSTER + 4 * 130 + 92, 10);
};

describe.skipIf(!have)('inventory M3: ported explore commands equal the routine on the interpreter over engine states', () => {
  it('the port table names only routines the dispatch calls', () => {
    for (const k of Object.keys(PORTED)) expect(ENTRY[k]).toBeDefined();
  });
  it('M, the auto-map (M5): unmarked, then half the screen marked; blinking keys, Esc, the full redraw', () => {
    agree('mkey', [0x20, 0x41, 0x1b]);
    agree('mkey', [0x31, 0x0d, 0x20, 0x1b], st => { for (let y = 0; y < 16; y += 2) st.mem.w16(0x167ffe - 20300 + st.screen * 32 + y * 2, 0xffff); });
  });
  it('C, the options screen: every toggle, a wrap of the difficulty and delay, Esc', () => {
    agree('controls', [0x31, 0x32, 0x33, 0x33, 0x33, 0x33, 0x34, 0x20, 0x41, 0x35, 0x1b]);
  });
  it('E, exchange: two places, then again the same place twice, a key out of range, Esc', () => {
    agree('exchange', [0x31, 0x33]);
    agree('exchange', [0x32, 0x20, 0x32]);
    agree('exchange', [0x31, 0x1b]);
  });
  it('D, dismiss: a character\'s digit (refused), a digit past the party, a hireling\'s digit; Esc; with no hireling', () => {
    agree('dismiss', [0x31, 0x39, 0x37, 0x1b], hirelings);
    agree('dismiss', [0x38, 0x1b], hirelings);
    agree('dismiss', [0x20, 0x1b], hirelings);
    agree('dismiss', [0x32, 0x1b]);
  });
  it('the sheet (CODE+0x907A): Q, the commands without an item, member switches, Esc', () => {
    agree('view', [0x51, 0x31, 0x1b]);
    agree('view', [0x32, 0x53, 0x31, 0x47, 0x32, 0x53, 0x33, 0x1b, 0x1b]);
    agree('view', [0x54, 0x31, 0x32, 0x31, 0x32, 0x08, 0x35, 0x0d, 0x1b, 0x1b]);
    agree('view', [0x54, 0x32, 0x33, 0x39, 0x39, 0x39, 0x39, 0x39, 0x0d, 0x54, 0x33, 0x32, 0x34, 0x35, 0x0d, 0x1b, 0x1b]);
    agree('view', [0x54, 0x34, 0x32, 0x1b, 0x54, 0x1b, 0x45, 0x1b, 0x52, 0x1b, 0x44, 0x1b, 0x55, 0x1b, 0x1b]);
  });
  it('the sheet with items: trade an item (and to a full pack), equip (cursed, refused, fitting), remove, drop, use (stat, spell, no charges)', () => {
    agree('view', [0x54, 0x34, 0x33, 0x41, 0x54, 0x34, 0x32, 0x41, 0x1b, 0x1b], kit);
    agree('view', [0x45, 0x44, 0x45, 0x43, 0x45, 0x41, 0x52, 0x31, 0x52, 0x32, 0x44, 0x42, 0x1b], kit);
    agree('view', [0x55, 0x42, 0x55, 0x42, 0x55, 0x41, 0x0d, 0x1b, 0x1b, 0x1b], kit);
    agree('view', [0x55, 0x32, 0x0d, 0x1b, 0x1b, 0x1b], kit);
  });
  it('the sheet\'s cast: every first-level spell of both casters (the dispatcher a port, ncspells.ts), and the book in battle mode is not reached', () => {
    for (const who of [0x34, 0x35]) for (let n = 0x31; n <= 0x37; n++) agree('view', [who, 0x43, 0x31, n, 0x0d, 0x31, 0x0d, 0x1b, 0x1b, 0x1b, 0x1b]);
    agree('view', [0x35, 0x43, 0x32, 0x1b, 0x43, 0x1b, 0x1b]);
  }, 60_000);
  it('the sheet\'s cast over every non-combat spell (the dispatcher CODE+0xCD90 a port): casters at level 9 with SP, gems and a full book; members, items, Fly, Beacon, Teleport, Town Portal, Location', async () => {
    // the two casters (places 4 and 5) know every spell, have the SP and gems; member 2 is dead, member 3 stoned; member 1 has pack items with charges
    const prep = (st: Mm2State) => {
      kit(st);
      const m = st.mem;
      for (const p of [3, 4]) { const c = ROSTER + 130 * m.r16(A4 - 31082 + 2 * p); m.w8(c + 0x72, 9); m.w8(c + 113, 12); m.w16(c + 88, 900); m.w16(c + 92, 900); for (let f = 0x51; f < 0x57; f++) m.w8(c + f, 0xff); for (let k = 0; k < 6; k++) { m.w8(c + 58 + k, 1 + k); m.w8(c + 64 + k, 3); } }
      m.w8(ROSTER + 130 * m.r16(A4 - 31082 + 2) + 38, 0x81); m.w8(ROSTER + 130 * m.r16(A4 - 31082 + 4) + 38, 0x82);
    };
    const follow = [[0x0d, 0x32, 0x41, 0x0d], [0x0d, 0x33, 0x42, 0x31], [0x0d, 0x31, 0x43, 0x32], [0x0d, 0x0d, 0x41, 0x33]];
    let n = 0;
    for (const who of [0x34, 0x35]) for (let lv = 0x31; lv <= 0x39; lv++) for (let k = 0x31; k <= 0x37; k++) {
      if (n % 7 === 0) await new Promise<void>(done => setTimeout(done, 0));   // a turn for the test worker's messages: the loop is most of a minute of synchronous work
      const f = follow[n++ % follow.length];
      agree('view', [who, 0x43, lv, k, ...f, 0x1b, 0x1b, 0x1b, 0x1b, 0x1b], prep);
    }
  }, 600_000);
  it('null control: a different key script changes the memory or the picture', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    run(st, { kind: 'command', key: 0x45 });
    const c = st.xc!, a = c.snap.clone(), b = c.snap.clone();
    runPort(world().exe!, a, 'exchange', c.args, [0x31, 0x33]);
    runPicture(world().exe!, b, 0x20f58, c.args, [0x31, 0x32], world().strdat);
    expect(Buffer.from(a.win).equals(Buffer.from(b.win))).toBe(false);
  });
  it('the engine runs them: a command, its keys, the end committed (save in the middle restores)', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    const p0 = st.mem.r16(0x167ffe - 31082), p2 = st.mem.r16(0x167ffe - 31082 + 4);
    run(st, { kind: 'command', key: 0x45 }, { kind: 'cmdKey', key: 0x31 });
    expect(st.mode).toBe('command');
    const saved = Mm2Engine.restore(world(), Mm2Engine.save(st)) as Mm2State;
    for (const s of [st, saved]) {
      run(s, { kind: 'cmdKey', key: 0x33 });
      expect(s.mode).toBe('explore');
      expect([s.mem.r16(0x167ffe - 31082), s.mem.r16(0x167ffe - 31082 + 4)]).toEqual([p2, p0]);
    }
  });
  it('the engine runs D: a hireling dismissed (save in the middle restores), the party size and places as the routine leaves them', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    hirelings(st);
    run(st, { kind: 'command', key: 0x44 }, { kind: 'cmdKey', key: 0x31 });
    expect(st.mode).toBe('command');
    const saved = Mm2Engine.restore(world(), Mm2Engine.save(st)) as Mm2State;
    for (const s of [st, saved]) {
      run(s, { kind: 'cmdKey', key: 0x37 });
      expect(s.mode).toBe('explore');
      expect(s.mem.r16(0x167ffe - 31066)).toBe(7);
      expect([s.mem.r16(0x167ffe - 31082 + 12), s.mem.r16(0x167ffe - 31082 + 14)]).toEqual([25, 0xffff]);
    }
  });
  it('the engine runs the sheet\'s cast: saved at the confirm and inside a spell\'s own question (member, item, Fly, digits), restored, finished the same', () => {
    let asked = 0;
    const rest = [0x0d, 0x31, 0x41, 0x0d, 0x1b, 0x1b, 0x1b, 0x1b, 0x1b];
    for (const [lv, k] of [[1, 1], [1, 3], [2, 2], [3, 1], [4, 3], [5, 2], [6, 1], [7, 2], [8, 1], [9, 1]]) for (let cut = 0; cut < 3; cut++) {
      const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
      const m = st.mem, c = ROSTER + 130 * m.r16(A4 - 31082 + 8);
      kit(st);
      m.w8(c + 0x72, 9); m.w8(c + 113, 12); m.w16(c + 88, 900); m.w16(c + 92, 900); for (let f = 0x51; f < 0x57; f++) m.w8(c + f, 0xff);
      run(st, { kind: 'command', key: 0x35 }, ...[0x43, 0x30 + lv, 0x30 + k, ...rest.slice(0, cut)].map(key => ({ kind: 'cmdKey', key }) as Mm2Cmd));
      if (st.mode !== 'command') continue;
      const saved = Mm2Engine.restore(world(), Mm2Engine.save(st)) as Mm2State;
      for (const s of [st, saved]) for (const key of rest.slice(cut)) if (s.mode === 'command') run(s, { kind: 'cmdKey', key });
      expect(Buffer.from(Mm2Engine.save(saved)).equals(Buffer.from(Mm2Engine.save(st))), `level ${lv} spell ${k} cut ${cut}`).toBe(true);
      expect(st.mode).toBe('explore');
      asked++;
    }
    expect(asked).toBeGreaterThan(15);
  });
  it('the engine runs the sheet: a trade of gold with a typed amount saved mid-amount (and mid-sheet), restored, finished the same', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    kit(st);
    const g0 = st.mem.r32(ROSTER + 102), g1 = st.mem.r32(ROSTER + 130 + 102);
    run(st, { kind: 'command', key: 0x31 }, ...[0x54, 0x31, 0x32, 0x31].map(key => ({ kind: 'cmdKey', key }) as Mm2Cmd));
    expect(st.mode).toBe('command');
    const view = Mm2Engine.view(st) as { command?: { amount?: { text: string } } };
    expect(view.command?.amount?.text).toBe('1');
    const saved = Mm2Engine.restore(world(), Mm2Engine.save(st)) as Mm2State;
    for (const s of [st, saved]) {
      run(s, ...[0x32, 0x0d].map(key => ({ kind: 'cmdKey', key }) as Mm2Cmd));
      expect(s.mode).toBe('command');
      run(s, ...[0x1b, 0x1b].map(key => ({ kind: 'cmdKey', key }) as Mm2Cmd));
      expect(s.mode).toBe('explore');
      expect([s.mem.r32(ROSTER + 102), s.mem.r32(ROSTER + 130 + 102)]).toEqual([g0 - 12, g1 + 12]);
    }
  });
});
