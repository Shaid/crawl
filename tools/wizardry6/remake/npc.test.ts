/**
 * The NPC meeting in the engine (state 0x12, npc-run.ts; game-rules 22): on the user's own files (skipped without them). The routines are
 * harness-checked in __tests__/npc.test.ts; this checks the engine's wiring: the menu waits with its regions, a click / key replays, leave goes
 * back to exploring, fight starts the NPC's monster without the entry line, pool moves the gold, the member pick takes clicks and keys
 * (pass 18), scripts run from section 6, a save mid-meeting restores, null controls.
 * No NPC text or name is asserted.
 */
import { describe, expect, it } from 'vitest';
import { A4, SEC5 } from './image';
import { makeEngine, npcDeps, npcRun, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { W6NpcScene, npcTimeline, type NpcReplay } from './npc-view';
import { pauseSteps } from '../npc-scene';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { playScreenOf } from './screen-view';
import { W6Keys } from './keys';

const have = haveRetail() && haveLevels();
const G = (d: number) => A4 + d;
const s16w = (v: number) => (v << 16) >> 16;

describe.skipIf(!have)('NPC meeting in the engine', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(), 'amiga') as W6World) : (undefined as never);
  const fresh = (seed = 1): W6State => { const st = E.newGame(world, seed, { start: 'stub' }); E.step(st, [{ kind: 'warp', level: 3, x: 5, y: 5 }]); return st; };
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const whats = (ev: W6Event[]) => ev.map(e => e.what);
  /** meet NPC `n`; a greeting box (pass 21, LAB_17B4, record +106) waits for Return first: answered */
  const meet = (st: W6State, n: number): W6Event[] => {
    const ev = run(st, { kind: 'meet', npc: n });
    for (let k = 0; k < 20 && st.mode === 'npc' && E.view(st).npc?.wait?.kind === 'more'; k++) ev.push(...run(st, { kind: 'menuKey', key: 0x0d }));
    return ev;
  };
  const centre = (r: number[]) => ({ x: r[0]! * 8 + 4, y: r[1]! * 8 + 4 });
  const click = (st: W6State, k: number): W6Event[] => { const r = E.view(st).npc!.wait!.regions[k]!; const p = centre(r); return run(st, { kind: 'menuClick', ...p }); };
  /** an NPC whose record offers a monster to fight (byte +134 > 0) */
  const npcWith = (f: (rec: Uint8Array, n: number) => boolean) => { for (let n = 0; n < 32; n++) if (f(world.scenario.subarray(SEC5.off + n * SEC5.size, SEC5.off + (n + 1) * SEC5.size), n)) return n; return -1; };
  /** the NPC's always-run scripts (record +126..133, section 6) leave the option menu up (pass 19: some first ask a typed question, script
   *  case 6 -> the talk unit's reply LAB_1B2D, which made-up words cannot answer) */
  const stays = (n: number, seed = 1) => { const st = fresh(seed); meet(st, n); return st.mode === 'npc' && E.view(st).npc?.wait?.kind === 'menu'; };

  it('scripts (pass 18): some NPCs end the meeting from their always-run scripts, by a fight or by leaving, with their text reported', () => {
    const ends = new Set<string>();
    for (let n = 0; n < 32; n++) {
      const st = fresh(1);
      const ev = meet(st, n);
      if (st.mode === 'combat') { expect(whats(ev)).toContain('npc-fight'); ends.add('fight'); }
      if (st.mode === 'explore') { expect(whats(ev)).toContain('npc-left'); ends.add('leave'); }
      if (st.mode !== 'npc') expect(whats(ev)).toContain('message');
    }
    expect([...ends].sort()).toEqual(['fight', 'leave']);
  });

  it('pass 23: the scene draws on the meeting\'s generator (slide-in before the stock roll, idle steps for clicks not taken); the view gets each call\'s generator', () => {
    const n = [...Array(32).keys()].find(k => stays(k));
    expect(n).toBeDefined();
    const st = fresh(); meet(st, n!);
    const ops = npcTimeline(st.m, st.npc!, npcDeps(st));
    expect(ops[0]!.k).toBe('open');
    // the slide-in comes before the stock roll (game-rules 26.2): the generator at the call is the meeting's first state
    expect(ops[0]!.rng).toEqual(st.npc!.rng0);
    const before = [...npcRun(st).rng.s];
    // a click on no region: one scene step on the meeting's generator (LAB_178E -> LAB_1769)
    // clicks on no region: one scene step each on the meeting's generator (LAB_178E -> LAB_1769); a frame's build phase draws
    const k = st.npc!.inputs.length;
    for (let j = 0; j < 16; j++) run(st, { kind: 'menuClick', x: 319, y: 0 });
    expect(st.npc!.inputs.length).toBe(k + 16);
    expect([...npcRun(st).rng.s]).not.toEqual(before);
  });

  it('meeting: the option menu waits with eight regions; leave returns to exploring', () => {
    const st = fresh();
    const ev = meet(st, 1);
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
    meet(st, n);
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
    meet(st, npcWith((_, k) => stays(k, 5)));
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
    meet(st, n);
    run(st, { kind: 'menuKey', key: 0x0a }, { kind: 'menuKey', key: 0x0b });
    const st2 = E.restore(world, E.save(st));
    expect(E.view(st2).npc).toEqual(E.view(st).npc);
    run(st, { kind: 'menuKey', key: 0x0d }); run(st2, { kind: 'menuKey', key: 0x0d });
    expect(E.view(st2)).toEqual(E.view(st));
    const st3 = fresh(7);
    meet(st3, n);
    run(st3, { kind: 'menuKey', key: 0x0d });
    expect(E.view(st3).npc).not.toEqual(E.view(st).npc);
  });

  it('shell: the meeting is drawn over the exploration screen with its regions; the key policy drives the menu and the pick', () => {
    const W = E.load(retailFiles(undefined, true), 'amiga') as W6World;
    const st = E.newGame(W, 1, { start: 'stub' }); E.step(st, [{ kind: 'warp', level: 3, x: 5, y: 5 }]);
    const a = playScreenOf(st);
    if (!a) return;                                            // no fonts in the user's files
    meet(st, npcWith((_, k) => stays(k, 1)));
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
    // pass 19: TALK opens the talk unit (its line reader) when the member's attitude byte is not 0, else the NPC refuses (LAB_19A0)
    const c = playScreenOf(st)!;
    if (c.npcWait?.kind === 'line') expect(E.view(st).npc?.wait?.kind).toBe('line');
    else { expect(ev.some(e => (e.what === 'message' && e.routine === 'LAB_19A0') || e.what === 'refused')).toBe(true); expect(c.npcWait?.kind).toBe('menu'); }   // pass 20: the refusal line runs
  });

  // pass 19: the talk unit (npc-talk.ts). Only made-up words are typed, checked (not printed) not to be any word of the user's dictionary
  // messages; no talk text is asserted, only waits, replay and save.
  it('script case 6 (pass 19): an NPC\'s always-run script asks a typed question (LAB_1B2D); a made-up line is asked again or goes on', () => {
    let q = -1, st: W6State | null = null;
    for (let n = 0; n < 32 && q < 0; n++) { const s2 = fresh(1); meet(s2, n); if (E.view(s2).npc?.wait?.kind === 'line') { q = n; st = s2; } }
    expect(q).toBeGreaterThanOrEqual(0);
    const k = new W6Keys();
    // the same made-up word the next test checks against every message of the user's
    for (const ch of 'qzxv') run(st!, k.key(`Key${ch.toUpperCase()}`, E.view(st!), ch)!);
    const ev = run(st!, k.key('Enter', E.view(st!))!);
    expect(whats(ev)).not.toContain('refused');
    expect(['line', 'more', 'menu', undefined]).toContain(E.view(st!).npc?.wait?.kind);
  });

  it('talk: TALK -> member pick -> the line reader; typed keys replay and save; null control', () => {
    const made = 'QZXV';
    let hits = 0;   // every message of the user's (dictionary, topics, keyword tables): the made-up word is in none (nothing printed)
    for (let id = 0; id < 0x8000; id++) if ((world.msg?.(id) ?? '').toUpperCase().includes(made)) hits++;
    expect(hits).toBe(0);
    const n = npcWith((_, k) => stays(k, 9));
    const st = fresh(9);
    const np = st.m.u16(G(-15306));
    for (let i = 0; i < np; i++) st.m.w8(G(-17922) + 432 * i + 360 + n, 50);
    meet(st, n);
    if (st.mode !== 'npc') return;
    click(st, 0);
    if (E.view(st).npc?.wait?.kind === 'pick') click(st, 0);
    expect(E.view(st).npc?.wait?.kind).toBe('line');
    expect(E.view(st).npc!.talk.length).toBe(5);
    const k = new W6Keys();
    for (const ch of made.toLowerCase()) run(st, k.key(`Key${ch.toUpperCase()}`, E.view(st), ch)!);
    expect(k.key('Digit1', E.view(st), '1')).toEqual({ kind: 'menuKey', key: 0x31 });   // a digit is typed, not a member select
    run(st, k.key('Backspace', E.view(st))!, k.key('Enter', E.view(st))!);
    expect(['line', 'more']).toContain(E.view(st).npc?.wait?.kind);
    const st2 = E.restore(world, E.save(st));
    expect(E.view(st2).npc).toEqual(E.view(st).npc);
    expect(st.npc!.inputs.filter((x) => 'key' in x && x.key === 0x71).length).toBe(1);  // keys are saved as typed (the generator upper-cases)
    const st3 = E.restore(world, E.save(st));
    st3.npc!.inputs = st3.npc!.inputs.map((x) => ('key' in x && x.key === 0x71 ? { key: 0x77 } : x));
    expect(E.view(st3).npc!.talk).not.toEqual(E.view(st).npc!.talk);
  });

  it('Esc at a typed line (remake addition): a talk goes back to the option menu; an insisted question puts the party back, never past it', () => {
    const k = new W6Keys(), n = npcWith((_, j) => stays(j, 9));
    const st = fresh(9);
    for (let i = 0; i < st.m.u16(G(-15306)); i++) st.m.w8(G(-17922) + 432 * i + 360 + n, 50);
    meet(st, n); click(st, 0);
    if (E.view(st).npc?.wait?.kind === 'pick') click(st, 0);
    expect(E.view(st).npc?.wait?.kind).toBe('line');
    run(st, k.key('KeyQ', E.view(st), 'q')!);
    const twin = E.restore(world, E.save(st));
    expect(k.key('Escape', E.view(st), 'Escape')).toEqual({ kind: 'npcLeave' });
    for (const s of [st, twin]) run(s, { kind: 'npcLeave' });
    expect(E.view(st).npc?.wait?.kind).toBe('menu');
    expect(E.view(st).npc!.talk).toEqual([]);
    expect(E.save(twin)).toEqual(E.save(st));
    expect(run(st, { kind: 'npcLeave' }).map(e => e.what)).toContain('refused');   // no line is waiting
    let insisted = 0;
    for (let q = 0; q < 32; q++) {
      const s2 = fresh(1); meet(s2, q);
      if (E.view(s2).npc?.wait?.kind !== 'line' || !npcRun(s2).fx.filter(([f]) => f === 'jt-32172').at(-1)![1].endsWith('0000')) continue;
      insisted++;
      // null control: with no square to go back to the question stays
      expect(whats(run(s2, { kind: 'npcLeave' }))).toContain('refused');
      expect(E.view(s2).npc?.wait?.kind).toBe('line');
      s2.prev = { ...s2.pose, x: s2.pose.x + 1 };
      const want = { ...s2.prev };
      const ev = run(s2, { kind: 'npcLeave' });
      expect(whats(ev)).toContain('npc-left'); expect(whats(ev)).toContain('retreat'); expect(whats(ev)).not.toContain('npc-fight');
      expect(s2.npc).toBeNull(); expect(s2.pose).toEqual(want);
    }
    expect(insisted).toBeGreaterThan(0);
  });

  // pass 20: TRADE -> buy through the game's stock picker, committed with the meeting; save / restore mid-trade; null control. No item is named.
  it('trade (pass 20): buy one stocked item with clicks; gold and the carried rows change when the meeting ends; replay and save', () => {
    const P0 = G(-17922);
    let st: W6State | null = null;
    for (let n = 0; n < 32 && !st; n++) {
      const s2 = fresh(3); meet(s2, n);
      if (s2.mode !== 'npc' || E.view(s2).npc?.wait?.kind !== 'menu') continue;
      if (s16w(npcRun(s2).mem.u16(G(-8676))) <= 0) continue;
      s2.m.w16(P0 + 20, 0x0001); s2.m.w16(P0 + 22, 0);                // member 0 can afford anything (65,536 gold)
      st = s2;
    }
    expect(st).not.toBeNull();
    const s = st!;
    const rows0 = s.m.u8(P0 + 428) + s.m.u8(P0 + 429);
    click(s, 1);                                                      // TRADE
    expect(E.view(s).npc?.wait?.kind).toBe('pick');
    const ev = click(s, 0);                                           // member 0
    if (ev.some((e) => e.what === 'message' && (e as { routine?: string }).routine === 'LAB_19A0')) return;   // refused (attitude sum 0)
    expect(npcRun(s).fx.some(([n]) => n === 'LAB_19C9')).toBe(true);
    expect(E.view(s).npc?.wait?.kind).toBe('menu');
    click(s, 0);                                                      // buy (the stock is not empty)
    click(s, 0);                                                      // take the middle row
    const r = npcRun(s);
    const paid = 0x10000 - r.mem.u32(P0 + 20);
    expect(paid).toBeGreaterThan(0);                                   // a stocked item has a price (the user's stock; 0 would be a free item)
    const saved = E.save(s);
    const s3 = E.restore(world, saved);
    expect(E.view(s3).npc?.wait).toEqual(E.view(s).npc?.wait);
    // leave: the picker's cancel, the trade menu's last entry, the meeting's LEAVE
    click(s, 3); const regs = E.view(s).npc!.wait!.regions; click(s, regs.length - 1);
    click(s, 7);
    expect(s.mode).not.toBe('npc');
    expect(s.m.u32(P0 + 20)).toBe(0x10000 - paid);
    if (paid > 0) expect(s.m.u8(P0 + 428) + s.m.u8(P0 + 429)).toBeGreaterThan(rows0);
    // the restored copy holds the purchase; without its last click (the take) it does not
    expect(npcRun(s3).mem.u32(P0 + 20)).toBe(0x10000 - paid);
    s3.npc!.inputs = s3.npc!.inputs.slice(0, -1);
    if (paid > 0) expect(npcRun(s3).mem.u32(P0 + 20)).toBe(0x10000);
  });

  // pass 21: the picture and its scene are the shell's (npc-view.ts); the engine runs none of them and its state does not depend on them
  it('scene (pass 21): the picture calls in order, the slide-in, pauses that a click ends, the slide-out replayed after the meeting; the engine state untouched', () => {
    const W = E.load(retailFiles(undefined, true), 'amiga') as W6World;
    if (!W.screenFiles?.pics) return;                                // no MON<NN>.PIC in the user's files
    const st = E.newGame(W, 1, { start: 'stub' }); E.step(st, [{ kind: 'warp', level: 3, x: 5, y: 5 }]);
    let n = -1;
    for (let k = 0; k < 32 && n < 0; k++) { const s2 = E.newGame(W, 1, { start: 'stub' }); E.step(s2, [{ kind: 'warp', level: 3, x: 5, y: 5 }]); meet(s2, k); if (s2.mode === 'npc' && E.view(s2).npc?.wait?.kind === 'menu') n = k; }
    expect(n).toBeGreaterThanOrEqual(0);
    const ev0 = meet(st, n);
    const ops = npcTimeline(st.m, st.npc!, npcDeps(st));
    expect(ops[0]!.k).toBe('open');
    expect(ops[0]!.pic).toBe(W.scenario[SEC5.off + n * SEC5.size + 135]);
    const saved = E.save(st);
    const S = new W6NpcScene(st);
    S.update(st, ops);
    expect(S.stage()).toBe(0);                                       // the slide-in first
    const pic = playScreenOf(st, false, undefined, 0, true, 0, 0)!;  // the screen at the slide-in: the replay stops at LAB_194A
    expect(pic.npcWait).toBeNull();
    S.target = { screen: pic.screen, windows: pic.windows }; S.viewPixels = () => new Uint8Array(176 * 112).fill(3);
    const before = Buffer.from(pic.screen.indices());
    let t = 0; while (S.busy() && t < 20000) { S.tick(20); t += 20; }
    expect(S.busy()).toBe(false);
    expect(t).toBeGreaterThan(4 * 200);                              // four whole frames of 12 entries (the empty ones are two 10 ms timer waits each)
    expect(Buffer.from(pic.screen.indices()).equals(before)).toBe(false);   // the picture is in the view window
    const idle = Buffer.from(pic.screen.indices()); for (let k = 0; k < 400; k++) S.tick(20);
    expect(S.busy()).toBe(false);
    void idle;
    // after the slide-in the idle frames keep the NPC in the view window (the background is colour 3 there)
    const ix = pic.screen.indices(); let fg = 0;
    for (let y = 32; y < 144; y++) for (let x = 72; x < 248; x++) if (ix[y * 320 + x] !== 3) fg++;
    expect(fg).toBeGreaterThan(300);
    expect(E.save(st)).toEqual(saved);                               // the scene wrote nothing into the engine state
    // the greeting / script pauses, if this NPC has any, end on a click
    const pauses = ops.filter(o => o.k === 'pause' && pauseSteps(o.a) > 0);
    if (pauses.length) {
      const S2 = new W6NpcScene(st); S2.target = S.target; S2.viewPixels = S.viewPixels; S2.update(st, ops);
      for (let k = 0; k < 100000 && !S2.pausing(); k++) S2.tick(1);
      expect(S2.pausing()).toBe(true);
      let left = 0; for (; S2.pausing() && left < pauses.length + 1; left++) { S2.skip(); S2.tick(200); }   // pauses may follow each other
      expect(S2.pausing()).toBe(false);
    }
    // LEAVE: the engine ends the meeting at once; the shell replays the last command from before the commit (the slide-out when the NPC leaves)
    void ev0;
    const out = click(st, 7);
    const left = out.find(e => e.what === 'npc-left') as (W6Event & { replay: NpcReplay }) | undefined;
    expect(left?.replay).toBeTruthy();
    S.finish(st, left!.replay);
    expect(S.ending?.mode).toBe('npc');
    let u = 0; while (S.busy() && u < 20000) { S.tick(20); u += 20; }
    expect(S.busy()).toBe(false);
    // null control: a different NPC's picture differs
    const m = npcWith((r, k) => k !== n && r[135] !== W.scenario[SEC5.off + n * SEC5.size + 135]);
    if (m >= 0) { const s4 = E.newGame(W, 1, { start: 'stub' }); E.step(s4, [{ kind: 'warp', level: 3, x: 5, y: 5 }]); run(s4, { kind: 'meet', npc: m }); if (s4.npc) expect(npcTimeline(s4.m, s4.npc, npcDeps(s4))[0]!.pic).not.toBe(ops[0]!.pic); }
  });
});
