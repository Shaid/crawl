/**
 * The in-game puzzles in the engine (entity kinds 12 / 13, puzzle-run.ts; game-rules 44): on the user's own files (skipped without them). The routines are
 * harness-checked in __tests__/puzzles.test.ts; this checks the wiring: the scan stops at the slot and goes on behind it, keys, clicks and typed
 * characters replay, a save in the middle restores, the shell's screen shows the wait, the keyboard policy.
 *
 * The first part puts made-up puzzles with made-up messages into the level's entity block and takes both ways through them. The second visits the user's
 * own puzzles and only leaves them (the list's last entry) or types a made-up line; it reports slot numbers and yes / no, never a text.
 */
import { describe, expect, it } from 'vitest';
import { A4, L3_BASE, L3_STRIDE } from './image';
import { makeEngine, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { W6Keys } from './keys';
import { playScreenOf } from './screen-view';
import { tryMove } from '../movement';

const have = haveRetail() && haveLevels();
const D = [[0, 1], [1, 0], [0, -1], [-1, 0]] as const;

describe.skipIf(!have)('the in-game puzzles in the engine', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(undefined, true), 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const whats = (ev: W6Event[]) => ev.map((e) => e.what);
  const key = (k: number): W6Cmd => ({ kind: 'menuKey', key: k });
  const type = (s: string): W6Cmd[] => [...Array.from(s, (ch) => key(ch.charCodeAt(0))), key(13)];
  const click = (st: W6State, k: number): W6Event[] => { const r = E.view(st).puzzle!.wait!.regions[k]!; return run(st, { kind: 'menuClick', x: r[0]! * 8 + 1, y: r[1]! * 8 + 1 }); };
  /** an open cell beside the cell of slot `i` of level `lv` and the way from it, or null */
  const beside = (st: W6State, lv: number, i: number): { x: number; y: number; facing: number } | null => {
    const L = world.levels[lv]!, B = L3_BASE + lv * L3_STRIDE, o = L.links.regionOrigin[st.m.u8(B + 1296 + i)];
    if (!o) return null;
    const x = o.x + st.m.u8(B + 1008 + i), y = o.y + st.m.u8(B + 1152 + i);
    for (let d = 0; d < 4; d++) {
      const nx = x - D[d]![0], ny = y - D[d]![1];
      if (nx < 0 || ny < 0 || nx >= L.width || ny >= L.height || (L.planes.region?.[ny * L.width + nx] ?? -1) < 0) continue;
      if (tryMove(L.planes, L.links, nx, ny, d as 0, d as 0, [0, 0, 0, 0], false).kind === 'moved') return { x: nx, y: ny, facing: d };
    }
    return null;
  };

  describe('made-up puzzles', () => {
    const W0 = 0x6000, NEXT = 0x6100, ANSWER = 'VOLKRIM', LV = 3, FLAG_A = 41, FLAG_B = 42;
    const MADE: Record<number, string> = {
      [W0]: 'TITLE', [W0 + 1]: '20', [W0 + 2]: 'AAA', [W0 + 3]: 'BBB', [W0 + 4]: 'CCC', [W0 + 5]: 'DDD',
      [W0 + 0x20]: '$' + ANSWER, [W0 + 0x21]: 'PLONK', [NEXT]: 'NEXT SLOT', 0x7f6: 'PICK', 0x7f7: 'LINE',
    };
    /** a party beside a cell whose first slot is the puzzle and whose next one a message (kind 8) */
    const made = (kind: 12 | 13, e: number, seed = 5): W6State => {
      const own = world.msg!, w2: W6World = { ...world, msg: (id) => MADE[id] ?? (id >= W0 && id < 0x7000 ? undefined : own(id)) };
      const st = E.newGame(w2, seed, { start: 'stub' }), m = st.m, B = L3_BASE + LV * L3_STRIDE;
      let i = -1, at: ReturnType<typeof beside> = null;
      for (let k = 0; k < 143 && !at; k++) {
        const same = [1296].every((o) => m.u8(B + o + k) === m.u8(B + o + k + 1));
        if (same && m.u8(B + 864 + k) > 0 && k === m.u8(B + 1728 + m.u8(B + 1296 + k))) { at = beside(st, LV, k); i = k; }
      }
      expect(at).not.toBeNull();
      m.w8(B + 1008 + i + 1, m.u8(B + 1008 + i)); m.w8(B + 1152 + i + 1, m.u8(B + 1152 + i));
      const slot = (s: number, k: number, w0: number, w1: number, w2_: number, op: number) => {
        m.w8(B + 864 + s, k); m.w16(B + 2 * s, w0); m.w16(B + 288 + 2 * s, w1); m.w16(B + 576 + 2 * s, w2_); m.w8(B + 1440 + s, 0); m.w8(B + 1584 + s, op);
      };
      slot(i, kind, W0, kind === 12 ? FLAG_A | (FLAG_B << 8) : FLAG_A, e, kind === 12 ? 0 : FLAG_B);
      slot(i + 1, 8, NEXT, 0, 0, 0);
      // no further slot of the cell takes part
      for (let k = i + 2; k < 144; k++) if (m.u8(B + 1296 + k) === m.u8(B + 1296 + i) && m.u8(B + 1008 + k) === m.u8(B + 1008 + i) && m.u8(B + 1152 + k) === m.u8(B + 1152 + i)) m.w8(B + 864 + k, 0);
      run(st, { kind: 'warp', level: LV, ...at! });
      return st;
    };
    const flag = (st: W6State, f: number) => (st.m.u8(A4 - 18290 + 10 * LV + (f >> 3)) >> (f & 7)) & 1;
    const nextSeen = (ev: W6Event[]) => ev.some((e) => e.what === 'message' && e.id === NEXT);
    const LIST = 4 | (2 << 4) | (1 << 15), LINE = 0x20;                    // four entries, two picks, a wrong one ends it; the line's messages at +0x20

    it('a list puzzle stops the scan; the right picks (2, then 0) flip one flag, wrong ones the other; the next slot and the rest of the step follow', () => {
      for (const right of [true, false]) {
        const st = made(12, LIST), clock = st.m.u32(A4 - 18302), ev = run(st, { kind: 'move', dir: 'forward' });
        expect(whats(ev)).toContain('puzzle');
        expect(st.mode).toBe('puzzle');
        expect(nextSeen(ev)).toBe(false);
        expect(E.view(st).puzzle!.wait!.regions).toHaveLength(4);
        expect(whats(run(st, { kind: 'move', dir: 'forward' }))).toContain('refused');
        const done = right ? [...click(st, 2), ...click(st, 0)] : click(st, 1);
        expect(whats(done)).toContain('puzzle-done');
        expect(nextSeen(done)).toBe(true);
        expect([flag(st, FLAG_A), flag(st, FLAG_B)]).toEqual(right ? [0, 1] : [1, 0]);
        expect(st.mode).toBe('explore');
        expect(st.puzzle).toBeNull();
        expect(st.m.u32(A4 - 18302)).toBeGreaterThan(clock);               // the step's tick ran, once the puzzle was over
      }
    });

    it('a typed puzzle: the made-up word inside a line is right, another line wrong; a save in the middle of the line restores and ends the same', () => {
      const ends = ['XX' + ANSWER.toLowerCase(), 'NOT THIS'].map((line, n) => {
        const st = made(13, LINE), ev = run(st, { kind: 'move', dir: 'forward' });
        expect(ev.findIndex((e) => e.what === 'message' && e.id === W0)).toBeLessThan(whats(ev).indexOf('puzzle'));
        expect(E.view(st).puzzle!.wait!.kind).toBe('line');
        run(st, ...type(line).slice(0, 4));
        const r = E.restore(st.world, E.save(st)) as W6State;
        expect(E.view(r)).toEqual(E.view(st));
        const a = run(st, ...type(line).slice(4)), b = run(r, ...type(line).slice(4));
        expect(whats(b)).toEqual(whats(a));
        expect(nextSeen(a)).toBe(true);
        expect([flag(st, FLAG_A), flag(st, FLAG_B)]).toEqual(n === 0 ? [0, 1] : [1, 0]);
        expect(r.rng.s).toEqual(st.rng.s);
        return Buffer.from(E.save(st)).toString();
      });
      expect(ends[0]).not.toBe(ends[1]);
    });

    it('nothing the engine gives out carries the made-up answer: events, view, save, the memory, the shell\'s help lines', () => {
      const st = made(13, LINE), ev = run(st, { kind: 'move', dir: 'forward' }), mem = () => { let t = ''; for (const a of [...st.m.b.keys()].sort((x, y) => x - y)) t += String.fromCharCode(st.m.u8(a)); return t; };
      const out = () => JSON.stringify(ev) + JSON.stringify(E.view(st)) + Buffer.from(E.save(st)).toString();
      expect(out()).not.toContain(ANSWER);
      ev.push(...run(st, ...type('NOT THIS')));
      expect(out()).not.toContain(ANSWER);
      expect(mem()).not.toContain(ANSWER);
      const l = made(12, LIST), e2 = run(l, { kind: 'move', dir: 'forward' });
      for (const id of [W0 + 1]) expect(JSON.stringify(e2) + JSON.stringify(E.view(l))).not.toContain(`"${MADE[id]}"`);
      // null control: the player's own line is in the save (the inputs), as keys
      const own = made(13, LINE);
      run(own, { kind: 'move', dir: 'forward' }, ...type('ABC').slice(0, 3));
      expect(own.puzzle!.inputs).toEqual([{ key: 65 }, { key: 66 }, { key: 67 }]);
    });

    it('a puzzle asked for by the side the party faces waits for the turn', () => {
      const probe = made(13, LINE);
      run(probe, { kind: 'move', dir: 'forward' });
      const side = (probe.pose.facing + 1) & 3, st = made(13, LINE | (side << 9) | (1 << 11));
      const ev = run(st, { kind: 'move', dir: 'forward' });
      expect(st.mode).toBe('explore');
      expect(whats(ev)).not.toContain('puzzle');
      expect(nextSeen(ev)).toBe(true);
      run(st, { kind: 'turn', by: 1 });
      expect(st.mode).toBe('puzzle');
      expect(st.puzzle!.then).toBe('turn');
      const clock = st.m.u32(A4 - 18302);
      run(st, ...type('NOT THIS'));
      expect(st.mode).toBe('explore');
      expect(st.m.u16(A4 - 10896)).toBe(0);
      expect(st.m.u32(A4 - 18302)).toBe(clock);                            // a turn has no world tick
    });

    it('the shell\'s screen shows the wait; keys: the list takes the cursor keys, the line typed characters', () => {
      const st = made(12, LIST), before = Buffer.from(playScreenOf(st)!.indices), k = new W6Keys();
      run(st, { kind: 'move', dir: 'forward' });
      const pic = playScreenOf(st)!;
      expect(pic.puzzleWait?.regions).toEqual(E.view(st).puzzle!.wait!.regions);
      expect(Buffer.from(pic.indices).subarray(144 * 320).equals(before.subarray(144 * 320))).toBe(false);
      expect(Buffer.from(pic.indices).subarray(0, 144 * 320).equals(before.subarray(0, 144 * 320))).toBe(true);
      expect(k.key('Enter', E.view(st))).toEqual({ kind: 'menuKey', key: 13 });
      expect(k.key('KeyQ', E.view(st), 'q')).toBeNull();
      const l = made(13, LINE);
      run(l, { kind: 'move', dir: 'forward' });
      expect(k.key('KeyQ', E.view(l), 'q')).toEqual({ kind: 'menuKey', key: 81 });
      expect(k.key('Space', E.view(l), ' ')).toEqual({ kind: 'menuKey', key: 32 });
      expect(k.key('Backspace', E.view(l), 'Backspace')).toEqual({ kind: 'menuKey', key: 8 });
      expect(k.key('ArrowUp', E.view(l), 'ArrowUp')).toBeNull();
    });
  });

  it('the user\'s own puzzles open and can be left: the list by its last entry, the line by a made-up one (slot numbers and yes / no only)', () => {
    let opened = 0;
    const stuck: string[] = [], drift: string[] = [], kinds = new Set<number>();
    for (let lv = 0; lv < 14; lv++) {
      const m0 = E.newGame(world, 1, { start: 'stub' }).m, B = L3_BASE + lv * L3_STRIDE;
      for (let i = 0; i < 144; i++) {
        const kind = m0.u8(B + 864 + i);
        if (kind !== 12 && kind !== 13) continue;
        const st = E.newGame(world, 7 + i, { start: 'stub' }) as W6State, at = beside(st, lv, i);
        if (!at) continue;
        run(st, { kind: 'warp', level: lv, ...at });
        if (st.mode !== 'explore') continue;
        run(st, { kind: 'move', dir: 'forward' });
        for (let t = 0; t < 4 && st.mode === 'explore'; t++) run(st, { kind: 'turn', by: 1 });
        for (let n = 0; n < 6 && (st.mode as string) === 'puzzle'; n++) {
          opened++;
          kinds.add(st.puzzle!.kind);
          const r = E.restore(world, E.save(st)) as W6State;
          if (JSON.stringify(E.view(r)) !== JSON.stringify(E.view(st))) drift.push(`${lv}/${i}`);
          const w = E.view(st).puzzle!.wait!;
          if (w.kind === 'line') run(st, ...type('ZZQXJ')); else click(st, w.regions.length - 1);
          if ((st.mode as string) === 'puzzle' && st.puzzle!.inputs.length > 0) { stuck.push(`${lv}/${i}`); break; }
        }
      }
    }
    expect(stuck.length).toBe(0);
    expect(drift.length).toBe(0);
    expect(kinds.size).toBe(2);
    expect(opened).toBeGreaterThan(5);
  }, 600_000);
});
