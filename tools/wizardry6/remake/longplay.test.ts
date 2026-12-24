/**
 * What the long play found and fixed (docs/wizardry6/remake-audit-2026-12.md, "Long play"), and a short game of the player itself (longplay.ts), on the user's files
 * (skipped without them). Also what the warp runs on the deep levels found ("Deep levels (by warp)"). Run: `npx vitest run tools/wizardry6/remake/longplay.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { makeEngine, npcDeps as depsOf, npcRun, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles, RETAIL_DIR } from './node-files';
import { A4, L3_BASE, L3_STRIDE, SEC5, SEC6 } from './image';
import { LongPlayer, offeredClasses, PLAYER_CMDS, WarpPlayer } from './longplay';
import { MeetingQueue, meetingEnd, npcTimeline, stateBefore, type NpcReplay } from './npc-view';
import { playScreenOf } from './screen-view';
import { tryMove } from '../movement';
import { removeRow } from '../npc-script';
import { bareHand } from '../camp-magic';
import { runNpc } from './npc-run';

const REC = (i: number): number => A4 - 17922 + i * 0x1b0;
const have = haveRetail() && haveLevels();

describe('the long player', () => {
  it('sends no debug command', () => {
    for (const k of ['warp', 'encounter', 'chest', 'meet', 'camp', 'equip', 'unequip', 'plan', 'planAll', 'round', 'pickLock', 'begin']) expect(PLAYER_CMDS.has(k)).toBe(false);
  });
  it('reads which classes a menu offers from its rows', () => {
    expect(offeredClasses([7, 4, 6, 6, 5], [7, 6, 5])).toEqual([0, 2, 4]);
    expect(offeredClasses([7, 4, 6, 6, 5], [6, 6])).toEqual([2, 3]);
  });
});

describe.skipIf(!have)('W6 long play', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world = have ? (E.load(retailFiles(RETAIL_DIR, true), 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...c: W6Cmd[]): W6Event[] => E.step(st, c);
  const what = (ev: W6Event[]): string[] => ev.map(e => e.what);
  const WATER = A4 - 18136;

  it('water: closed without the word, open with it, and the first dry square or another level ends it', () => {
    const L = world.levels[8]!, W = L.planes.width, wet = (x: number, y: number) => !!L.planes.flagP?.[y * W + x], DX = [0, 1, 0, -1], DY = [1, 0, -1, 0];
    // a dry square with no entity and water ahead
    const busy = new Set<number>(), e = L.links.entities;
    for (let k = 0; k < 144; k++) { const o = L.links.regionOrigin[e.region[k]!]; if (e.kind[k] && o) busy.add((o.y + e.localY[k]!) * W + o.x + e.localX[k]!); }
    let at: { x: number; y: number; f: number } | null = null;
    for (let y = 0; y < L.planes.height && !at; y++) for (let x = 0; x < W && !at; x++) for (let f = 0; f < 4 && !at; f++) {
      if (wet(x, y) || busy.has(y * W + x) || tryMove(L.planes, L.links, x, y, f, f).kind !== 'bounce') continue;
      const nx = x + DX[f]!, ny = y + DY[f]!;
      if (nx >= 0 && ny >= 0 && nx < W && ny < L.planes.height && wet(nx, ny) && !busy.has(ny * W + nx)) at = { x, y, f };
    }
    expect(at).not.toBeNull();
    const st = E.newGame(world, 4, { start: 'stub' });
    run(st, { kind: 'warp', level: 8, x: at!.x, y: at!.y, facing: at!.f });
    expect(what(run(st, { kind: 'move', dir: 'forward' }))).toContain('bounce');
    expect(st.pose).toMatchObject({ x: at!.x, y: at!.y });
    st.m.w16(WATER, 1);                                       // what the item sets
    expect(what(run(st, { kind: 'move', dir: 'forward' }))).toContain('step');
    expect(wet(st.pose.x, st.pose.y)).toBe(true);
    expect(st.m.u16(WATER)).toBe(1);
    expect(what(run(st, { kind: 'move', dir: 'back' }))).toContain('step');
    expect(st.m.u16(WATER)).toBe(0);
    st.m.w16(WATER, 1);
    run(st, { kind: 'warp', level: 3, x: 5, y: 5 });
    expect(st.m.u16(WATER)).toBe(0);
  }, 120_000);

  it('a set-piece fight (entity kind 4) with a mark mode is marked when it starts and does not come again', () => {
    let seen = 0;
    const fresh = E.newGame(world, 4, { start: 'stub' });
    for (const L of world.levels) for (let k = 0; k < 144; k++) {
      const B = L3_BASE + L.id * L3_STRIDE, e = L.links.entities, o = L.links.regionOrigin[e.region[k]!];
      const mode = (fresh.m.u16(B + 576 + 2 * k) >> 4) & 3, bit = fresh.m.u8(B + 1440 + k);
      if (e.kind[k] !== 4 || !o || !bit || mode < 1 || seen >= 4) continue;
      const pers = A4 - 30310 + 10 * L.id + (bit >> 3), trans = A4 - 18290 + 10 * L.id + (bit >> 3), on = (st: W6State, a: number) => (st.m.u8(a) >> (bit & 7)) & 1;
      if (on(fresh, pers)) continue;
      // no other entity on the square: what comes is this fight
      const x = o.x + e.localX[k]!, y = o.y + e.localY[k]!;
      if (Array.from({ length: 144 }, (_, q) => q).some(q => { const oq = L.links.regionOrigin[e.region[q]!]; return q !== k && e.kind[q] && oq && oq.x + e.localX[q]! === x && oq.y + e.localY[q]! === y; })) continue;
      const st0 = E.newGame(world, 4, { start: 'stub' }), enter = { kind: 'warp', level: L.id, x, y } as W6Cmd;
      expect(what(run(st0, enter))).toContain('encounter');
      expect(on(st0, trans)).toBe(1);
      expect(on(st0, pers)).toBe(mode > 1 ? 1 : 0);
      st0.fight = null; st0.mode = 'explore'; st0.m.w16(A4 - 18610, 5);   // forced: the fight is over
      expect(what(run(st0, enter))).not.toContain('encounter');
      seen++;
    }
    expect(seen).toBeGreaterThan(0);
  }, 120_000);

  it('an equipped weapon that leaves the pack in a meeting leaves a bare hand, as taking it off does', () => {
    const armed = (): { st: W6State; who: number } => {
      const st = E.newGame(world, 4, { start: 'stub' });
      const who = [0, 1, 2, 3, 4, 5].find(i => st.m.u8(REC(i) + 272) !== 0xff);
      if (who === undefined) throw new Error('the template party has no weapon in hand');
      return { st, who };
    };
    const a = armed(), b = armed(), hand = (s: { st: W6State; who: number }) => Array.from({ length: 16 }, (_, k) => s.st.m.u8(REC(s.who) + 240 + k));
    const before = hand(a), slot = a.st.m.u8(REC(a.who) + 272);
    run(b.st, { kind: 'unequip', who: b.who, slot: 0 });
    const m = a.st.m;
    removeRow({ m, a4: A4, random: () => 0, hand: (who, k) => bareHand({ m, a4: A4 }, who, k) }, [], a.who, slot);
    expect(hand(a)).toEqual(hand(b));
    expect(hand(a)).not.toEqual(before);
    // and the meeting hands that routine over
    expect(runNpc.toString()).toContain('bareHand');
  });

  it('a meeting logs each line once, and no line that does not exist', () => {
    const st = E.newGame(world, 4, { start: 'stub' }), log: W6Event[] = [...run(st, { kind: 'meet', npc: 1 })];
    for (let k = 0; k < 40 && st.mode === 'npc'; k++) log.push(...run(st, npcRun(st).wait?.kind === 'menu' ? { kind: 'menuKey', key: 0x0b } : { kind: 'menuKey', key: 13 }));
    const lines = log.filter(e => e.what === 'message');
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l.text).toBeDefined();
    const per = run(E.newGame(world, 4, { start: 'stub' }), { kind: 'meet', npc: 1 }).filter(e => e.what === 'message').map(e => e.id);
    for (let k = 1; k < per.length; k++) expect(per[k]).not.toBe(per[k - 1]);
  });

  it('a game from an empty roster by a player\'s inputs alone: six members, equipped, saved, fights won', () => {
    const p = new LongPlayer(E, world, { seed: 1, steps: 1200, twin: 1 }), r = p.run();
    expect(r.findings).toEqual([]);
    expect(r.done['party of six made']).toBe(1);
    expect(r.done['equip on the sheet']).toBeGreaterThan(0);
    expect(r.saves).toBeGreaterThan(0);
    expect(r.fights.won).toBeGreaterThan(0);
  }, 300_000);

  /** the person's records and scripts as the user's file has them: [person, script of theirs, its live entries] */
  const scripts = (): { npc: number; script: number; at: number; cases: { op: number; arg: number; c: number }[] }[] => {
    const sc = world.scenario, out = [];
    for (let npc = 0; npc < 32; npc++) for (let k = 1; k < 20; k++) {
      const r = SEC5.off + npc * SEC5.size, at = (sc[r + 64 + 2 * k]! << 8) | sc[r + 65 + 2 * k]!, cases = [];
      if (!at || at >= 400) continue;   // 400 records (game-rules 23.1)
      for (let e = 0; e < 8; e++) { const o = SEC6.off + 32 * at + 4 * e; if (!sc[o + 3]) break; cases.push({ op: (sc[o]! << 8) | sc[o + 1]!, arg: sc[o + 2]!, c: sc[o + 3]! }); }
      out.push({ npc, script: k, at, cases });
    }
    return out;
  };
  /** a world in which that person says that script at once (no question is answered: the test changes who speaks when, not what is right) */
  const saying = (npc: number, script: number): W6World => {
    const sc = world.scenario.slice(), at = SEC5.off + npc * SEC5.size + 126;
    for (let k = 0; k < 8; k++) sc[at + k] = k ? 0 : script;
    return { ...world, scenario: sc };
  };
  const covered = (st: W6State): boolean => { const t = npcRun(st).target; return !t.screen.owns(t.windows.view, t.windows.view.x, t.windows.view.y); };

  it('the ends of the game: the closing text fills the screen and waits, then every member is marked and the party stands outside', () => {
    const ends = scripts().filter(q => q.cases.some(e => e.c === 41 && e.arg <= 2));
    expect(ends.map(q => q.cases.find(e => e.c === 41)!.arg).sort()).toEqual([0, 1, 2]);
    for (const q of ends) {
      const w = saying(q.npc, q.script), st = E.newGame(w, 4, { start: 'stub' }), arg = q.cases.find(e => e.c === 41)!.arg;
      run(st, { kind: 'warp', level: 13, x: 10, y: 5 }, { kind: 'meet', npc: q.npc });
      let shown = 0;
      for (let k = 0; k < 40 && st.mode === 'npc'; k++) {
        if (covered(st)) {
          shown++;
          expect(what(run(st, { kind: 'menuKey', key: 0x20 }))).not.toContain('npc-left');    // another key does not end it
          expect(playScreenOf(st)!.indices).not.toEqual(playScreenOf({ ...st, npc: null, mode: 'explore' })!.indices);
        }
        run(st, { kind: 'menuKey', key: 13 });
      }
      expect(shown).toBe(1);
      expect(st.mode).toBe('explore');
      expect(st.pose.level).toBe(12);
      for (let i = 0; i < st.m.u16(A4 - 15306); i++) expect((st.m.u8(REC(i) + 408) >> arg) & 1).toBe(1);
      expect(E.save(E.restore(w, E.save(st)))).toEqual(E.save(st));
    }
  }, 120_000);

  it('a script that puts the party before someone else, who speaks and is done at once: both are played', () => {
    const q = scripts().find(x => x.cases.some(e => e.c === 40) && x.cases.every(e => e.c === 1 || e.c === 40))!, st = E.newGame(saying(q.npc, q.script), 4, { start: 'stub' });
    const log = run(st, { kind: 'warp', level: 9, x: 34, y: 18 }, { kind: 'meet', npc: q.npc });
    let last: W6Event[] = log;
    for (let k = 0; k < 40 && st.mode === 'npc'; k++) last = run(st, { kind: 'menuKey', key: 13 });
    expect(st.pose.level).toBe(13);
    const ends = last.filter(meetingEnd).map(e => e.replay as NpcReplay);
    expect(ends.length).toBe(2);
    // each replay is its own meeting's, though the second one has written on what the first reads
    const ops = ends.map(r => npcTimeline(stateBefore(st, r).m, r.info, depsOf(st)));
    expect(JSON.stringify(ops[0])).not.toBe(JSON.stringify(ops[1]));
    expect(ends.map(r => stateBefore(st, r).m.s16(A4 - 15102))[0]).toBe(q.npc);
    expect(ends.map(r => stateBefore(st, r).m.s16(A4 - 15102))[1]).not.toBe(q.npc);
    for (const o of ops) expect(o.filter(x => x.k === 'pause').length).toBeGreaterThan(0);
    // in the shell: one after the other, each on the view it was held in, and what follows only once the scene before it is over
    const queue = new MeetingQueue<W6Event>(), got: string[][] = [], first = queue.take(last, false, false).evs;
    got.push(what(first as W6Event[]));
    expect(queue.take([], true, false).evs).toEqual([]);       // its scene still plays
    expect(queue.take([], false, true).evs).toEqual([]);       // a box is open
    const second = queue.take([], false, false);
    got.push(what(second.evs as W6Event[]));
    expect(second.released).toBe(true);
    for (const g of got) { expect(g.filter(x => x === 'npc-left').length).toBe(1); expect(g.at(-1)).toBe('npc-left'); }
    expect(got[1]).toContain('npc');
    expect(ends.map(r => r.shot!.pose.level)).toEqual([9, 13]);
    expect([...got.flat(), ...what(queue.take([], false, false).evs as W6Event[])]).toEqual(what(last));
    expect(queue.waiting).toBe(false);
  }, 120_000);

  it('a warp run is another player: it says so in its result, and a normal run has no such entry', () => {
    const p = new WarpPlayer(E, world, { seed: 1, steps: 300, from: E.save(E.newGame(world, 4, { start: 'stub' })), warp: { level: 7 } }), r = p.run();
    expect(r.warp?.level).toBe(7);
    expect(r.warp!.landings.length).toBeGreaterThan(0);
    expect(r.warp!.entered).toBeGreaterThan(0);
    expect(r.findings).toEqual([]);
    expect(new LongPlayer(E, world, { seed: 1, steps: 1 }).run().warp).toBeUndefined();
    expect(() => p.send({ kind: 'warp', level: 7, x: 0, y: 0 })).toThrow(/not a player/);
  }, 120_000);
});
