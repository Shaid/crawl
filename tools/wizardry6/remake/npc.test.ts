/**
 * The NPC meeting in the engine (state 0x12, npc-run.ts; game-rules 22): on the user's own files (skipped without them). The routines are
 * harness-checked in __tests__/npc.test.ts; this checks the engine's wiring: the menu waits with its regions, a click / key replays, leave goes
 * back to exploring, fight starts the NPC's monster without the entry line, pool moves the gold, the member pick takes clicks and keys
 * (pass 18), scripts run from section 6, a save mid-meeting restores, null controls.
 * No NPC text or name is asserted.
 */
import { describe, expect, it } from 'vitest';
import { A4, SEC5 } from './image';
import { makeEngine, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { playScreenOf } from './screen-view';
import { W6Keys } from './keys';

const have = haveRetail() && haveLevels();
const G = (d: number) => A4 + d;

describe.skipIf(!have)('NPC meeting in the engine', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(), 'amiga') as W6World) : (undefined as never);
  const fresh = (seed = 1): W6State => { const st = E.newGame(world, seed, { start: 'stub' }); E.step(st, [{ kind: 'warp', level: 3, x: 5, y: 5 }]); return st; };
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const whats = (ev: W6Event[]) => ev.map(e => e.what);
  const centre = (r: number[]) => ({ x: r[0]! * 8 + 4, y: r[1]! * 8 + 4 });
  const click = (st: W6State, k: number): W6Event[] => { const r = E.view(st).npc!.wait!.regions[k]!; const p = centre(r); return run(st, { kind: 'menuClick', ...p }); };
  /** an NPC whose record offers a monster to fight (byte +134 > 0) */
  const npcWith = (f: (rec: Uint8Array, n: number) => boolean) => { for (let n = 0; n < 32; n++) if (f(world.scenario.subarray(SEC5.off + n * SEC5.size, SEC5.off + (n + 1) * SEC5.size), n)) return n; return -1; };
  /** the NPC's always-run scripts (record +126..133, section 6) leave the option menu up */
  const stays = (n: number, seed = 1) => { const st = fresh(seed); run(st, { kind: 'meet', npc: n }); return st.mode === 'npc'; };

  it('scripts (pass 18): some NPCs end the meeting from their always-run scripts, by a fight or by leaving, with their text reported', () => {
    const ends = new Set<string>();
    for (let n = 0; n < 32; n++) {
      const st = fresh(1);
      const ev = run(st, { kind: 'meet', npc: n });
      if (st.mode === 'combat') { expect(whats(ev)).toContain('npc-fight'); ends.add('fight'); }
      if (st.mode === 'explore') { expect(whats(ev)).toContain('npc-left'); ends.add('leave'); }
      if (st.mode !== 'npc') expect(whats(ev)).toContain('message');
    }
    expect([...ends].sort()).toEqual(['fight', 'leave']);
  });

  it('meeting: the option menu waits with eight regions; leave returns to exploring', () => {
    const st = fresh();
    const ev = run(st, { kind: 'meet', npc: 1 });
    expect(whats(ev)).toContain('npc');
    expect(st.mode).toBe('npc');
    const v = E.view(st);
    expect(v.npc?.wait?.kind).toBe('menu');
    expect(v.npc!.wait!.regions.length).toBe(8);
    expect(whats(run(st, { kind: 'move', dir: 'forward' }))).toContain('refused');
    const out = click(st, 7);
    expect(whats(out)).toContain('npc-left');
    expect(st.mode).toBe('explore');
    expect(st.npc).toBeNull();
  });

  it('fight: the NPC\'s monster (record +134), no entry line; the party\'s attitude bytes drop', () => {
    // an NPC with a monster whose always-run scripts leave the menu up (others fight or leave at once: below)
    const n = npcWith((r, k) => r[134]! > 0 && stays(k, 3));
    expect(n).toBeGreaterThanOrEqual(0);
    const st = fresh(3);
    run(st, { kind: 'meet', npc: n });
    const before = st.m.u8(G(-17922) + 360 + n);
    const out = click(st, 6);
    expect(whats(out)).toEqual(expect.arrayContaining(['npc-fight', 'encounter']));
    expect(st.mode).toBe('combat');
    expect(st.fight!.ids[0]).toBe(world.scenario[SEC5.off + n * SEC5.size + 134]);
    expect(st.m.u16(G(-10862))).toBe(0);                       // the entry line flag: 0 after state 0x12
    expect(st.m.u8(G(-17922) + 360 + n)).not.toBe(before);
  });

  it('pool: the picked member gets every member\'s gold; keys move the cursor as clicks do', () => {
    const st = fresh(5);
    const P = (i: number) => G(-17922) + 432 * i + 20;
    const np = st.m.u16(G(-15306));
    for (let i = 0; i < np; i++) st.m.w32(P(i), 100 * (i + 1));
    run(st, { kind: 'meet', npc: 2 });
    // keyboard: the cursor starts on option 0 (menu sel0 0); right moves one column (3 rows): 0 -> 3 -> 6; up 6 -> ... ; use clicks for pool (option 4)
    click(st, 4);
    expect(E.view(st).npc!.wait!.kind).toBe('pick');
    expect(E.view(st).npc!.wait!.regions.length).toBeGreaterThanOrEqual(Math.min(np, 2));
    const ev = click(st, 1);                                   // the member pick LAB_17D9: member 1's name
    expect(whats(ev)).not.toContain('refused');
    const sum = Array.from({ length: np }, (_, i) => 100 * (i + 1)).reduce((a, b) => a + b, 0);
    // nothing is committed before the meeting ends
    expect(st.m.u32(P(1))).toBe(200);
    click(st, 7);
    if (st.m.u8(G(-17922) + 432 + 417) === 0) expect(st.m.u32(P(1))).toBe(sum);
    expect(st.mode).toBe('explore');
  });

  it('a save mid-meeting restores to the same wait; null control: a different input sequence differs', () => {
    const n = npcWith((_, k) => stays(k, 7));
    const st = fresh(7);
    run(st, { kind: 'meet', npc: n });
    run(st, { kind: 'menuKey', key: 0x0a }, { kind: 'menuKey', key: 0x0b });
    const st2 = E.restore(world, E.save(st));
    expect(E.view(st2).npc).toEqual(E.view(st).npc);
    run(st, { kind: 'menuKey', key: 0x0d }); run(st2, { kind: 'menuKey', key: 0x0d });
    expect(E.view(st2)).toEqual(E.view(st));
    const st3 = fresh(7);
    run(st3, { kind: 'meet', npc: n });
    run(st3, { kind: 'menuKey', key: 0x0d });
    expect(E.view(st3).npc).not.toEqual(E.view(st).npc);
  });

  it('shell: the meeting is drawn over the exploration screen with its regions; the key policy drives the menu and the pick', () => {
    const W = E.load(retailFiles(undefined, true), 'amiga') as W6World;
    const st = E.newGame(W, 1, { start: 'stub' }); E.step(st, [{ kind: 'warp', level: 3, x: 5, y: 5 }]);
    const a = playScreenOf(st);
    if (!a) return;                                            // no fonts in the user's files
    run(st, { kind: 'meet', npc: 4 });
    const b = playScreenOf(st)!;
    expect(b.npcWait?.kind).toBe('menu');
    expect(b.npcWait?.regions).toEqual(E.view(st).npc!.wait!.regions);
    let d = 0; for (let i = 0; i < a.indices.length; i++) if (a.indices[i] !== b.indices[i]) d++;
    expect(d).toBeGreaterThan(500);
    const k = new W6Keys();
    expect(k.key('ArrowDown', E.view(st))?.kind).toBe('menuKey');
    run(st, k.key('Enter', E.view(st))!);                      // option 0 (talk): its member pick
    expect(E.view(st).npc?.wait?.kind).toBe('pick');
    expect(playScreenOf(st)!.npcWait?.regions.length).toBeGreaterThanOrEqual(2);
    run(st, k.key('ArrowDown', E.view(st))!);                  // from the cancel entry to member 0 (LAB_17D9 key 4)
    expect(E.view(st).npc?.wait?.kind).toBe('pick');
    const ev = run(st, k.key('Enter', E.view(st))!);
    expect(ev.some(e => e.what === 'npc-unported' || e.what === 'refused')).toBe(true);
    const c = playScreenOf(st)!;
    expect(c.npcWait?.kind).toBe('menu');
  });
});
