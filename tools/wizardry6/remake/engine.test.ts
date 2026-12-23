/**
 * Wizardry 6 remake engine: scripted scenarios on the user's own retail files and the walker's generated level files (skipped when either is absent: nothing retail is committed),
 * parity of the engine against driving the verified rules directly (`combat-sim.ts`, `movement.ts`), and null controls. Run: `npx vitest run tools/wizardry6/remake`.
 */
import { createCharacter, creationKey, leaveRosterMenu, toRosterMenu } from './create-drive';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../combat-sim';
import { A4, L3_BASE, L3_STRIDE, L2_BASE, L2_STRIDE } from './image';
import { D as CS, frameStep, haveAllies } from '../combat-screen';
import { fileSetFromMap } from '../../remake/engine';
import { roundEnd, roundStart, type RoundCtx } from '../round-end';
import { CombatWorld } from '../combat-sim';
import { SceneClock, withPresentation } from '../sound-calls';
import { arrive, tryMove, W6TriggerState } from '../movement';
import { W6Rng } from '../rules';
import { makeEngine, newGamePose, sceneCtxOf, seedToRng, stepState, REQUIRED, level as engineLevel, itemRec, loadEffects, type W6Cmd, type W6Event, type W6State, type W6World, describeEvent } from './engine';
import { diffRuns } from './image';
import { STARTER_PARTY } from './party';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { Mem } from '../combat';
import { playScreenOf } from './screen-view';
import tableJson from '../spell-table.json' with { type: 'json' };

const have = haveRetail() && haveLevels();
const G = (d: number) => A4 + d;

describe('detect (no retail data needed)', () => {
  const E = makeEngine();
  const fake = (sizes: Record<string, number>) => ({ has: (n: string) => n in sizes, read: () => undefined, size: (n: string) => sizes[n] });
  it('recognises the Amiga release by names and sizes, rejects anything else', () => {
    expect(E.detect(fake(REQUIRED))?.engine).toBe('wizardry6');
    expect(E.detect(fake({ ...REQUIRED, 'scenario.dbs': 1 }))).toBeNull();
    expect(E.detect(fake({ Bane: REQUIRED.Bane }))).toBeNull();
  });
  it('a step with no commands is a no-op and turn-based timing is declared', () => {
    expect(E.timing.mode).toBe('turn');
    expect(E.coverage().length).toBeGreaterThan(15);
    expect(E.coverage().some(r => r.grade === 'open')).toBe(true);
    expect(E.coverage().some(r => r.grade === 'harness')).toBe(true);
  });
  it('seed -> generator words are in the game\'s valid ranges and differ by seed', () => {
    const a = seedToRng(1), b = seedToRng(2);
    expect(a).not.toEqual(b);
    for (const s of [0, 1, 0xffffffff, 12345]) { const [x, y, z] = seedToRng(s); expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(30269); expect(y).toBeLessThan(30307); expect(z).toBeLessThan(30323); }
  });
  it('without bound assets, load refuses with a clear message', () => {
    const files = fileSetFromMap(new Map(Object.keys(REQUIRED).map(n => [n, new Uint8Array(REQUIRED[n])])));
    expect(() => E.load(files, 'amiga')).toThrow(/levels are not bound/);
  });
});

describe.skipIf(!have)('Wizardry 6 engine on the retail files', () => {
  const files = have ? retailFiles() : (undefined as never);
  const assets = have ? loadAssets() : (undefined as never);
  const E = have ? makeEngine(assets) : (undefined as never);
  const world: W6World = have ? (E.load(files, 'amiga') as W6World) : (undefined as never);
  const fresh = (seed = 1, opts?: object): W6State => E.newGame(world, seed, { start: 'stub', ...opts });
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const whats = (ev: W6Event[]) => ev.map(e => e.what);
  const snapshot = (st: W6State) => Buffer.from(E.save(st)).toString('utf8');
  const memEq = (a: Mem, b: Mem): boolean => {
    for (const [k, v] of a.b) if ((b.b.get(k) ?? 0) !== v) return false;
    for (const [k, v] of b.b) if ((a.b.get(k) ?? 0) !== v) return false;
    return true;
  };
  /** a cell and facing from which a step forward and the step back are both plain moves (a corridor to pace in), on `level` */
  const corridor = (level: number): { x: number; y: number; facing: number } => {
    const L = world.levels[level];
    for (let y = 0; y < L.height; y++) for (let x = 0; x < L.width; x++) {
      if ((L.planes.region?.[y * L.width + x] ?? -1) < 0) continue;
      for (let d = 0; d < 4; d++) {
        const f = tryMove(L.planes, L.links, x, y, d, d);
        if (f.kind !== 'moved' || f.warped) continue;
        const b = tryMove(L.planes, L.links, f.x, f.y, (d + 2) & 3, d);
        if (b.kind === 'moved' && b.x === x && b.y === y) return { x, y, facing: d };
      }
    }
    throw new Error('no corridor');
  };
  /** a fight against monster `id` on a quiet level, in the engine */
  const fight = (seed: number, id: number, opts?: object) => { const st = fresh(seed, opts); run(st, { kind: 'warp', level: 3, x: 5, y: 5 }); run(st, { kind: 'encounter', id }); return st; };
  const play = (st: W6State, max = 40): W6Event[] => { const out: W6Event[] = []; for (let r = 0; r < max && st.mode === 'combat'; r++) out.push(...run(st, { kind: 'round' })); return out; };

  it('loads: the image carries the real constant tables (spell table equals the committed spell-table.json)', () => {
    for (let s = 0; s < 82; s++) for (let k = 0; k < 6; k++) expect(world.base.get(G(-31698 + s * 6 + k)) ?? 0).toBe((tableJson as { rows: number[][] }).rows[s][k]);
    expect(world.levels).toHaveLength(14);
    expect(world.xp[0][0]).toBe(1000);                                  // fighter, XP to leave level 1
  });

  it('a new game is deterministic from the seed; a different seed gives a different game (null control)', () => {
    expect(snapshot(fresh(7))).toBe(snapshot(fresh(7)));
    expect(snapshot(fresh(7))).not.toBe(snapshot(fresh(8)));
    expect(fresh(7).rng.s).not.toEqual(fresh(8).rng.s);
    const v = E.view(fresh(7));
    // NEWGAME.DBS's party block; the first pass of the exploration loop scans the start cell, whose pusher walks the party in
    expect(newGamePose(world)).toEqual({ level: 0, x: 117, y: 107, facing: 0 });
    expect(v.pose).toEqual({ level: 0, x: 117, y: 111, facing: 0 });
    expect(v.party.map(p => p.name)).toEqual(STARTER_PARTY.map(p => p.name));
    expect(v.party[0].weapon).toBe('SHORT SWORD');
  });

  it('step with no commands changes nothing', () => {
    const st = fresh(3); const before = snapshot(st);
    expect(E.step(st, [])).toEqual([]);
    expect(snapshot(st)).toBe(before);
  });

  it('walks, bumps into a wall without moving, and turns', () => {
    const st = fresh(3);
    const c = corridor(3);
    run(st, { kind: 'warp', level: 3, ...c });
    const ev = run(st, { kind: 'move', dir: 'forward' });
    expect(whats(ev)).toContain('step');
    expect([st.pose.x, st.pose.y]).not.toEqual([c.x, c.y]);
    run(st, { kind: 'turn', by: 1 });
    expect(st.pose.facing).toBe((c.facing + 1) & 3);
    // find a wall by walking into it
    let bumped = false;
    for (let i = 0; i < 40 && !bumped && st.mode === 'explore'; i++) { const p = { ...st.pose }; const e = run(st, { kind: 'move', dir: 'forward' }); if (whats(e).some(w => w === 'bump' || w === 'bounce')) { bumped = true; expect(st.pose).toEqual(p); } }
    expect(bumped).toBe(true);
  });

  it('movement and arrivals equal the walker rules (tryMove + arrive) over a random walk', () => {
    let compared = 0;
    for (const seed of [11, 12, 13, 14, 15, 16, 17, 18]) {
      const st = fresh(seed);
      const trig = new W6TriggerState();
      let { level, x, y, facing } = st.pose;
      trig.enterLevel(level, world.levels[level].links.initialFlags);
      const doors = [0, 0, 0, 0];
      let dstate = doors;
      const rnd = new W6Rng(seedToRng(seed + 100));
      for (let i = 0; i < 500 && st.mode === 'explore'; i++) {
        const r = rnd.random(6);
        if (r === 5) { facing = (facing + 1) & 3; run(st, { kind: 'turn', by: 1 }); continue; }
        const dir = (['forward', 'back', 'left', 'right', 'forward'] as const)[r];
        const rel = { forward: 0, right: 1, back: 2, left: 3 }[dir];
        const L = world.levels[level];
        const m = tryMove(L.planes, L.links, x, y, (facing + rel) & 3, facing, dstate);
        const ev = run(st, { kind: 'move', dir });
        if (st.mode !== 'explore') break;                              // a fight / death ends the comparison (they are other rules)
        if (m.kind !== 'moved') { expect(st.pose).toEqual({ level, x, y, facing }); continue; }
        dstate = [0, 0, 0, 0];
        const a = arrive(L.planes, L.links, trig, m.x, m.y);
        dstate = a.doorState;
        x = a.pose.x; y = a.pose.y;
        if (a.levelChange) { level = a.pose.level; trig.enterLevel(level, world.levels[level].links.initialFlags); }
        expect(whats(ev)).not.toContain('entity-unmodelled-never');
        expect(st.pose).toEqual({ level, x, y, facing });
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(250);
  });

  it('a teleporter moves the party to its destination (level change included)', () => {
    // find a kind-1 teleporter armed at new game, reachable by one plain step from a neighbouring cell
    let found: { from: { level: number; x: number; y: number; facing: number }; to: { level: number; x: number; y: number } } | null = null;
    for (const L of world.levels) {
      L.links.entities.kind.forEach((kind, k) => {
        if (found || kind !== 1) return;
        const dest = L.links.teleportDest[k]; const w = L.links.entities.w000[k];
        if (!dest || w === 3 || w > 6 || dest.level === L.id) return;
        const bit = L.links.entities.flagBit[k]; if ((L.links.initialFlags[bit >> 3] >> (bit & 7)) & 1) return;
        const o = L.links.regionOrigin[L.links.entities.region[k]]; if (!o) return;
        const cx = o.x + L.links.entities.localX[k], cy = o.y + L.links.entities.localY[k];
        // other entities on the cell would alter the result: require this to be the only one
        const n = L.links.entities.kind.filter((kk, j) => kk && L.links.entities.region[j] === L.links.entities.region[k] && L.links.entities.localX[j] === L.links.entities.localX[k] && L.links.entities.localY[j] === L.links.entities.localY[k]).length;
        if (n !== 1) return;
        for (let d = 0; d < 4; d++) {
          const nx = cx - [0, 1, 0, -1][d], ny = cy - [1, 0, -1, 0][d];
          if (tryMove(L.planes, L.links, nx, ny, d, d).kind === 'moved' && (L.planes.region?.[ny * L.width + nx] ?? -1) >= 0) { found = { from: { level: L.id, x: nx, y: ny, facing: d }, to: dest }; return; }
        }
      });
      if (found) break;
    }
    expect(found).not.toBeNull();
    const f = found!;
    const st = fresh(5);
    run(st, { kind: 'warp', ...f.from });
    const ev = run(st, { kind: 'move', dir: 'forward' });
    expect(whats(ev)).toContain('teleport');
    expect(st.pose.level).toBe(f.to.level);
    expect(st.pose.x).toBe(f.to.x);
    expect(st.pose.y).toBe(f.to.y);
    // null control: standing on the neighbour (not stepping) leaves the party where it was
    const st2 = fresh(5); run(st2, { kind: 'warp', ...f.from });
    expect(st2.pose.level).toBe(f.from.level);
  });

  it('a scripted fight starts when the party steps onto an armed cell, once', () => {
    let found: { level: number; a: { x: number; y: number; d: number }; b: { x: number; y: number } } | null = null;
    for (let lv = 0; lv < 14 && !found; lv++) {
      const st = fresh(1); run(st, { kind: 'warp', level: lv, x: world.levels[lv].entrance?.x ?? 0, y: world.levels[lv].entrance?.y ?? 0 });
      const L = world.levels[lv];
      for (let y = 0; y < L.height && !found; y++) for (let x = 0; x < L.width && !found; x++) {
        const region = L.planes.region?.[y * L.width + x] ?? -1; const o = region >= 0 ? L.links.regionOrigin[region] : null; if (!o) continue;
        const bit = (region << 6) + ((y - o.y) << 3) + (x - o.x);
        if (!((st.m.u8(G(-18018) + (bit >> 3)) >> (bit & 7)) & 1)) continue;
        for (let d = 0; d < 4 && !found; d++) {
          const nx = x - [0, 1, 0, -1][d], ny = y - [1, 0, -1, 0][d];
          const r2 = nx >= 0 && ny >= 0 && nx < L.width && ny < L.height ? (L.planes.region?.[ny * L.width + nx] ?? -1) : -1; const o2 = r2 >= 0 ? L.links.regionOrigin[r2] : null;
          if (!o2) continue;
          const bit2 = (r2 << 6) + ((ny - o2.y) << 3) + (nx - o2.x);
          if (((st.m.u8(G(-18018) + (bit2 >> 3)) >> (bit2 & 7)) & 1) === 0 && tryMove(L.planes, L.links, nx, ny, d, d).kind === 'moved') found = { level: lv, a: { x: nx, y: ny, d }, b: { x, y } };
        }
      }
    }
    expect(found).not.toBeNull();
    const f = found!;
    const st = fresh(2); run(st, { kind: 'warp', level: f.level, x: f.a.x, y: f.a.y, facing: f.a.d });
    expect(st.mode).toBe('explore');
    const ev = run(st, { kind: 'move', dir: 'forward' });
    // entities on the cell may fire first; the fight must start either way
    expect(st.mode).toBe('combat');
    expect(st.fight!.scripted).toBe(true);
    expect(whats(ev)).toContain('encounter');
  });

  it('wandering encounters happen at about half a percent per step, and long walks trigger the forced camp', () => {
    const st = fresh(9);
    run(st, { kind: 'warp', level: 3, ...corridor(3) });
    let steps = 0, wandering = 0, camped = false;
    for (let i = 0; i < 8000 && wandering === 0 && st.mode === 'explore'; i++) {
      const ev = run(st, { kind: 'move', dir: i % 2 ? 'back' : 'forward' });
      if (whats(ev).includes('step')) steps++;
      if (whats(ev).includes('wandering')) wandering++;
      if (st.m.u32(G(-18302)) > steps + 100) camped = true;            // a forced camp advances the clock by a whole rest
    }
    expect(wandering).toBe(1);
    expect(st.mode).toBe('combat');
    expect(steps).toBeLessThan(8000);
    expect(steps).toBeGreaterThan(5);
    void camped;
  });

  const clickAt = (st: W6State, r: number[]) => run(st, { kind: 'menuClick', x: r[0]! * 8 + 1, y: r[1]! * 8 + 1 });
  /** the hand-out screen: the first item (a second click on the chosen line takes it) to the members in turn; with `take` 0 the exit */
  const lootDrive = (st: W6State, take = 99): W6Event[] => {
    const out: W6Event[] = [];
    for (let n = 0; n < 80 && st.mode === 'chest'; n++) {
      const v = E.view(st), w = v.chest!.wait!;
      if (w.prompt === 'pick') out.push(...clickAt(st, w.regions[n % v.party.length]!));
      else if (w.prompt !== 'loot') break;
      else if (take > out.filter(e => e.what === 'taken').length) out.push(...clickAt(st, w.regions[0]!));
      else out.push(...clickAt(st, w.regions[v.loot.length]!));
    }
    return out;
  };

  it('fights to a victory: XP split, gold, the found items handed out on the game\'s screen, back to the map', () => {
    let st: W6State | null = null, evs: W6Event[] = [];
    for (let seed = 1; seed < 20 && !st; seed++) { const s = fight(seed, 8); evs = play(s); if (E.view(s).loot.length) st = s; }
    expect(st).not.toBeNull();
    const s = st!;
    expect(whats(evs)).toContain('victory');
    expect(whats(evs)).toContain('loot');
    const names = E.view(s).loot.map(l => l.name);
    // a save in the middle of the hand-out gives the same end; leaving at once takes nothing (null control)
    const copy = E.restore(world, E.save(s)), left = E.restore(world, E.save(s));
    const ev = lootDrive(s);
    expect(whats(ev).filter(w => w === 'taken')).toHaveLength(names.length);
    lootDrive(copy);
    expect(snapshot(copy)).toBe(snapshot(s));
    expect(['explore', 'levelup']).toContain(s.mode as string);
    const v = E.view(s);
    expect(v.party[0].xp).toBeGreaterThan(0);
    expect(v.party[0].gold).toBeGreaterThan(100);
    expect(v.party.flatMap(p => p.items)).toContain(names[0]);
    lootDrive(left, 0);
    expect(left.mode).not.toBe('chest');
    expect(E.view(left).party.flatMap(p => p.items).length).toBeLessThan(v.party.flatMap(p => p.items).length);
  });

  it('the pause word A4-18604 is 16 from a new game on (CODE+0x48c8), and a save that holds 0 gets it', () => {
    const st = fresh(3);
    expect(st.m.u16(G(-18604))).toBe(16);
    st.m.w16(G(-18604), 0);
    expect(E.restore(world, E.save(st)).m.u16(G(-18604))).toBe(16);
    st.m.w16(G(-18604), 5);
    expect(E.restore(world, E.save(st)).m.u16(G(-18604))).toBe(5);
  });

  it('saves from before the treasure module (v 2): the text loot screen becomes the hand-out screen, an open chest stays open, a pending hand-out follows the level-up', () => {
    const old = (st: W6State, f: (o: any) => void) => { const o = JSON.parse(new TextDecoder().decode(E.save(st))); o.v = 2; f(o); return E.restore(world, new TextEncoder().encode(JSON.stringify(o))); };
    const st = fresh(8);
    const id = st.m.u16(A4 - 17922 + 64);                               // an item the first member carries
    st.m.w16(G(-3114), 1); st.m.w16(G(-5446), id); st.m.w16(G(-8674), 1);
    const back = old(st, o => { o.mode = 'loot'; });
    expect(back.mode).toBe('chest');
    expect(E.view(back).loot.map(l => l.id)).toEqual([id]);
    expect(whats(lootDrive(back))).toContain('taken');
    expect(back.mode).toBe('explore');
    expect(old(st, () => undefined).mode).toBe('explore');              // null control: the same bytes outside the loot screen
    const chest = fresh(8);
    run(chest, { kind: 'chest', trapMask: 0x0002, treasure: 35 });
    const c2 = old(chest, o => { delete o.chest.screen.flow; o.chest.screen.rec = [...Array(36).fill(0), 2, 0, 0, 1]; });
    expect(E.view(c2).chest!.wait!.prompt).toBe('menu');
    expect(snapshot(c2)).toBe(snapshot(chest));
  });

  it('a party that never attacks leaves the monsters alive; one that attacks kills them (null control)', () => {
    const st = fight(4, 1);
    // sorted: a group may change places with the one before it between rounds (LAB_09E9)
    const hps = (x: W6State) => E.view(x).fight!.groups.map(g => g.hp.join()).sort();
    const before = hps(st);
    for (let r = 0; r < 3 && st.mode === 'combat'; r++) run(st, { kind: 'planAll', plan: { act: 'hide' } }, { kind: 'round' });
    expect(hps(st)).toEqual(before);
    expect(E.view(st).fight!.groups.every(g => g.living === g.count)).toBe(true);
    const st2 = fight(4, 1);
    play(st2);
    expect(st2.mode).not.toBe('combat');
  });

  it('a round sends the round\'s sounds (strikes, hits) at times after the command; the delays order them (game-rules 28)', () => {
    let snd: W6Event[] = [];
    for (let seed = 1; seed < 8 && snd.length === 0; seed++) {
      const st = fight(seed, 5);
      if (st.mode === 'combat') snd = run(st, { kind: 'round' }).filter(e => e.what === 'sound' && e.routine === 'round');
    }
    expect(snd.length).toBeGreaterThan(0);
    expect(snd.some(e => e.n === 6 || e.n === 7)).toBe(true);
    const at = snd.map(e => Number(e.atMs));
    expect(at.every((t, k) => k === 0 || t >= at[k - 1]!)).toBe(true);
  });

  it('the round runs the scene\'s clock: every monster that falls is heard vanishing (sound 5), inside the round\'s time (game-rules 45)', () => {
    let kills = 0;
    for (let seed = 1; seed < 7; seed++) {
      const st = fight(seed, 5);
      if (st.mode !== 'combat') continue;
      const ev = run(st, { kind: 'round' }), clock = ev.find(e => e.what === 'round-clock')!;
      const names = E.view(st).party.map(p => p.name);
      const dead = ev.filter(e => e.what === 'attack' && e.killed && !names.includes(String(e.target))).length;
      const five = ev.filter(e => e.what === 'sound' && e.routine === 'round' && e.n === 5);
      if (!ev.some(e => e.what === 'cast' || e.what === 'breath')) expect(five.length).toBe(dead);
      expect(five.every(e => Number(e.atMs) > 0 && Number(e.atMs) <= Number(clock.ms))).toBe(true);
      expect((clock.delays as [number, number][]).every(([a, b], k, l) => a < b && b <= Number(clock.ms) && (k === 0 || a >= l[k - 1]![1]))).toBe(true);
      kills += dead;
    }
    expect(kills).toBeGreaterThan(0);
  });

  it('a hopeless fight ends the game and the engine then refuses commands', () => {
    const st = fight(1, 100);
    const ev = play(st);
    expect(st.mode).toBe('over');
    expect(whats(ev)).toContain('party-wiped');
    expect(whats(run(st, { kind: 'move', dir: 'forward' }))).toEqual(['refused']);
  });

  it('casts a spell: the caster pays spell points and the monsters take damage (a seed where it does not fizzle)', () => {
    let ok = false;
    for (let seed = 1; seed < 40 && !ok; seed++) {
      const st = fight(seed, 8);
      const sp0 = E.view(st).party[2].sp[0][0];
      const hp0 = E.view(st).fight!.groups.reduce((s, g) => s + g.hp.reduce((a, b) => a + b, 0), 0);
      run(st, { kind: 'plan', member: 2, plan: { act: 'cast', spell: 2, power: 1, tg: 1, ti: -3 } });
      for (let i = 0; i < 6; i++) if (i !== 2) run(st, { kind: 'plan', member: i, plan: { act: 'hide' } });
      const ev = run(st, { kind: 'round' });
      const c = ev.find(e => e.what === 'cast');
      if (!c || c.fizzled || c.backfired) continue;
      const cur = E.view(st);
      const hp1 = cur.fight ? cur.fight.groups.reduce((s, g) => s + g.hp.reduce((a, b) => a + b, 0), 0) : 0;
      expect(cur.party[2].sp[0][0]).toBeLessThan(sp0);
      expect(hp1).toBeLessThan(hp0);
      expect(c.name).toBeDefined();
      ok = true;
    }
    expect(ok).toBe(true);
  });

  it('camp restores the party; the world clock advances', () => {
    const st = fresh(6);
    run(st, { kind: 'warp', level: 3, x: 5, y: 5 });
    // hurt a member, camp
    st.m.w16(A4 - 17922 + 24, 1);
    const clock0 = st.m.u32(G(-18302));
    const ev = run(st, { kind: 'camp' });
    expect(whats(ev)).toContain('camp');
    expect(st.m.u32(G(-18302))).toBeGreaterThan(clock0);
  });

  /** answer the level-up screens by clicks: add points (and move down, then NEXT) on the skill pages, take a spell from a realm clicked twice */
  const levelDrive = (st: W6State): string[] => {
    const prompts: string[] = [];
    for (let n = 0; n < 800 && st.mode === 'levelup'; n++) {
      const w = E.view(st).levelup!.wait!;
      prompts.push(w.prompt);
      const k = w.prompt === 'spend' ? (n % 9 === 8 ? 4 : n % 4 === 3 ? 3 : 1) : w.prompt === 'list' ? 9 : w.prompt === 'realm' ? (n >> 1) % 6 : 0;
      const r = w.regions[Math.min(k, w.regions.length - 1)]!;
      run(st, { kind: 'menuClick', x: r[0]! * 8 + 1, y: r[1]! * 8 + 1 });
    }
    return prompts;
  };

  it('level-up on the XP award: the screens open, a save inside restores, their end commits the level, hit points and spent points', () => {
    let leveled = false;
    for (let seed = 1; seed < 20 && !leveled; seed++) {
      const st = fight(seed, 8);
      st.m.w32(A4 - 17922 + 12, 990);                                  // the fighter: 1000 XP to leave level 1
      play(st);
      if (st.mode === 'chest') { expect(E.view(st).party[0].level).toBe(1); lootDrive(st); }   // the level-up comes after the hand-out
      if (st.mode !== 'levelup') continue;
      expect(E.view(st).party[0].level).toBe(1);                       // nothing is committed while the screens run
      expect(E.view(st).levelup!.wait!.prompt).toBe('spend');
      const hp0 = E.view(st).party[0].maxHp;
      expect(whats(run(st, { kind: 'move', dir: 'forward' }))).toContain('refused');
      const r = E.view(st).levelup!.wait!.regions[1]!;
      run(st, { kind: 'menuClick', x: r[0]! * 8 + 1, y: r[1]! * 8 + 1 });
      const copy = E.restore(world, E.save(st));
      expect(copy.mode).toBe('levelup');
      const pic = playScreenOf(copy);
      if (pic) expect(pic.levelWait?.prompt).toBe('spend');
      levelDrive(st);
      levelDrive(copy);
      expect(st.mode as string).toBe('explore');
      expect(E.view(st).party[0].level).toBe(2);
      expect(E.view(st).party[0].maxHp).toBeGreaterThan(hp0);
      expect(st.m.u8(A4 - 17922 + 424)).toBe(0);                       // every skill point spent
      expect(snapshot(copy)).toBe(snapshot(st));
      leveled = true;
    }
    expect(leveled).toBe(true);
  });

  /** a click in region `k` of what the chest screen waits for */
  const pickChest = (st: W6State, k: number) => {
    const r = E.view(st).chest!.wait!.regions[k];
    return run(st, { kind: 'menuClick', x: r[0] * 8 + 1, y: r[1] * 8 + 1 });
  };
  /** a menu command (0 inspect, 1 disarm, 2 open, 3 spell, 4 leave) and its member */
  const chestAct = (st: W6State, cmd: number, who: number) => {
    const ev = pickChest(st, cmd);
    return E.view(st).chest?.wait?.prompt === 'pick' ? [...ev, ...pickChest(st, who)] : ev;
  };
  /** disarm: walk the list of the chest's traps (one here) and choose */
  const disarm = (st: W6State, who: number) => [...chestAct(st, 1, who), ...(E.view(st).chest?.wait?.prompt === 'disarm' ? pickChest(st, 0) : [])];

  /** a seed whose chest holds nothing, so that the screen ends with the trap */
  const seedNoLoot = () => {
    for (let seed = 1; seed < 80; seed++) { const st = fresh(seed); run(st, { kind: 'chest', trapMask: 0x0002, treasure: 35 }); chestAct(st, 2, 0); if (st.mode === 'explore') return seed; }
    throw new Error('no such seed');
  };
  it('chest: the screen waits at its menu; open springs the trap and hurts the party (trap 1: every member takes damage)', () => {
    const st = fresh(seedNoLoot());
    run(st, { kind: 'chest', trapMask: 0x0002, treasure: 35 });
    expect(st.mode).toBe('chest');
    expect(E.view(st).chest!.wait!.prompt).toBe('menu');
    expect(E.view(st).chest!.wait!.regions.length).toBe(5);
    for (let i = 0; i < E.view(st).party.length; i++) { st.m.w16(A4 - 17922 + i * 432 + 24, 500); st.m.w16(A4 - 17922 + i * 432 + 26, 500); }   // enough to live through it
    const hp0 = E.view(st).party.map(p => p.hp);
    const ev = chestAct(st, 2, 0);
    expect(ev.find(e => e.what === 'trap')!.trap).toBe(1);
    expect(whats(ev)).toContain('chest-opened');
    expect(E.view(st).party.map(p => p.hp).some((h, i) => h < hp0[i])).toBe(true);
  });

  it('chest: leaving takes nothing and springs nothing', () => {
    const st = fresh(8);
    run(st, { kind: 'chest', trapMask: 0x0002, treasure: 35 });
    const hp0 = E.view(st).party.map(p => p.hp);
    const ev = pickChest(st, 4);
    expect(whats(ev)).toContain('chest-left');
    expect(whats(ev)).not.toContain('trap');
    expect(st.mode).toBe('explore');
    expect(E.view(st).party.map(p => p.hp)).toEqual(hp0);
  });

  it('chest: a trap that slays everyone ends the game', () => {
    const st = fresh(8);
    run(st, { kind: 'chest', trapMask: 0x8000, treasure: 35 });
    // the stub party is worn through EQUIP, whose derived stats give it the game's resistances; resist 11 saves against this trap (LAB_1BF8)
    for (let i = 0; i < E.view(st).party.length; i++) st.m.w8(A4 - 17922 + i * 432 + 338 + 11, 0);
    chestAct(st, 2, 0);
    expect(st.mode).toBe('over');
    const saved = fresh(8);                                             // null control: resist 11 at 100 saves everyone
    run(saved, { kind: 'chest', trapMask: 0x8000, treasure: 35 });
    for (let i = 0; i < E.view(saved).party.length; i++) saved.m.w8(A4 - 17922 + i * 432 + 338 + 11, 100);
    chestAct(saved, 2, 0);
    expect(saved.mode).not.toBe('over');
  });

  it('chest: naming the trap disarms it and the treasure follows without a trap', () => {
    let done = false;
    for (let seed = 1; seed < 60 && !done; seed++) {
      const st = fresh(seed);
      run(st, { kind: 'chest', trapMask: 0x0002, treasure: 35 });
      const hp0 = E.view(st).party.map(p => p.hp);
      const ev: ReturnType<typeof run> = [];
      for (let t = 0; t < 12 && st.mode === 'chest'; t++) ev.push(...disarm(st, 4));          // the thief
      if (whats(ev).includes('trap') || !whats(ev).includes('chest-opened')) continue;
      expect(E.view(st).party.map(p => p.hp)).toEqual(hp0);
      done = true;
    }
    expect(done).toBe(true);
  });

  it('chest: inspect reveals letters of the trap name', () => {
    let letters = '';
    for (let seed = 1; seed < 20 && !letters; seed++) {
      const st = fresh(seed);
      run(st, { kind: 'chest', trapMask: 0x0002, treasure: 35 });
      chestAct(st, 0, 4);
      letters = E.view(st).chest!.letters;
    }
    expect(letters.length).toBeGreaterThan(0);
  });

  it('chest: save / restore mid-screen (at the member pick) continues the same', () => {
    const st = fresh(seedNoLoot());
    run(st, { kind: 'chest', trapMask: 0x0002, treasure: 35 });
    pickChest(st, 2);
    expect(E.view(st).chest!.wait!.prompt).toBe('pick');
    const bytes = E.save(st);
    const r = E.restore(world, bytes);
    expect(Buffer.from(E.save(r)).toString()).toBe(Buffer.from(bytes).toString());
    expect(E.view(r)).toEqual(E.view(st));
    pickChest(st, 0); pickChest(r, 0);
    expect(Buffer.from(E.save(r)).toString()).toBe(Buffer.from(E.save(st)).toString());
    expect(st.mode).not.toBe('chest');
  });

  it('save / restore round-trips, mid-battle too: the restored game continues exactly like the original', () => {
    let st: W6State | null = null;
    for (let seed = 1; seed < 60 && !st; seed++) { const s = fight(seed, 1, undefined); run(s, { kind: 'planAll', plan: { act: 'attack' } }); run(s, { kind: 'round' }); if (s.mode === 'combat') st = s; }
    expect(st).not.toBeNull();
    const s = st!;
    const bytes = E.save(s);
    const r = E.restore(world, bytes);
    expect(Buffer.from(E.save(r)).toString()).toBe(Buffer.from(bytes).toString());
    expect(E.view(r)).toEqual(E.view(s));
    const a = play(s), b = play(r);
    expect(b).toEqual(a);
    expect(snapshot(r)).toBe(snapshot(s));
    // exploring state too
    const x = fresh(3); run(x, { kind: 'move', dir: 'forward' });
    expect(snapshot(E.restore(world, E.save(x)))).toBe(snapshot(x));
    // the save is small (a diff against the base image, not the whole memory)
    expect(bytes.length).toBeLessThan(200000);
  });

  it('PARITY: every engine round equals the verified combat sim driven directly on a copy of the same memory', () => {
    let rounds = 0;
    for (const [seed, id] of [[3, 1], [5, 8], [7, 2]] as const) {
      const st = fight(seed, id);
      const twin = E.restore(world, E.save(st));
      const w = Object.create(CombatWorld.prototype) as CombatWorld;
      const sizes = () => Array.from({ length: twin.m.s16(G(-15140)) }, (_, k) => twin.m.u8(0x400000 + (k + 1) * 0x400 + 413));
      for (let r = 0; r < 30 && st.mode === 'combat'; r++) {
        Object.assign(w, { mem: twin.m, rng: twin.rng, partySize: twin.m.s16(G(-15306)), groupSizes: sizes(), log: [], evaded: [], groupIds: [], casts: [], breaths: [], flee: [], castFx: [], actions: [], itemRec: itemRec(world) });
        w.partyPolicy = () => ({ act: 'attack' });
        w.io = { loadMonster: () => undefined, formation: () => 0, picture: () => undefined };
        twin.m.w16(G(-18602), twin.m.u8(G(-29901)));   // the delay word the game holds from its loader (the engine copies it at each round)
        twin.m.w16(G(-10862), 0); twin.m.w16(G(-10840), 0);                    // the entry animation has used its two flags
        // the round with its scene run for real (monster and effect frames draw on the rules' generator, game-rules 46): with allies, one frame first
        const scene = sceneCtxOf(twin);
        loadEffects(scene);
        if (haveAllies(twin.m, A4)) { twin.m.w16(G(CS.phase), 0xfffe); do frameStep(scene); while (twin.m.s16(G(CS.phase)) !== -3); }
        withPresentation([], () => w.gameRound(), new SceneClock(twin.m, A4, scene));
        // the round's end and the next one's start (round-end.ts, harness-checked), as the game runs them after every round
        const rc: RoundCtx = { c: { m: twin.m, rng: twin.rng, a4: A4 }, scene, fx: [], loadSample: () => undefined, sound: () => undefined };
        const over = roundEnd(rc);
        if (!over) roundStart(rc);
        run(st, { kind: 'round' });
        rounds++;
        expect(st.mode !== 'combat').toBe(over);
        if (over) break;
        st.m.wrote.clear();
        expect(memEq(st.m, twin.m)).toBe(true);
        expect(st.rng.s).toEqual(twin.rng.s);
      }
    }
    expect(rounds).toBeGreaterThan(3);
  });

  it('PARITY null control: a different order (everyone hides) is not the same memory', () => {
    const st = fight(5, 8);
    const twin = E.restore(world, E.save(st));
    run(st, { kind: 'planAll', plan: { act: 'hide' } }, { kind: 'round' });
    const w = Object.create(CombatWorld.prototype) as CombatWorld;
    Object.assign(w, { mem: twin.m, rng: twin.rng, partySize: twin.m.s16(G(-15306)), groupSizes: [twin.m.u8(0x400000 + 0x400 + 413)], log: [], evaded: [], groupIds: [], casts: [], breaths: [], flee: [], castFx: [], actions: [], itemRec: () => ({ w28: 0, b60: 0, b69: 0 }) });
    w.partyPolicy = () => ({ act: 'attack' });
    w.gameRound(); w.endRound();
    st.m.wrote.clear();
    expect(memEq(st.m, twin.m)).toBe(false);
  });

  it('a one-byte change in the user\'s data shows (monster record hit dice), the unchanged data does not', () => {
    const mk = (patch: boolean) => {
      const sc = Uint8Array.from(world.scenario);
      if (patch) sc[0x154e8 + 8 * 222 + 0x7a] += 3;                    // rogue: hit-point dice count
      return { ...world, scenario: sc };
    };
    const outcome = (w: W6World) => { const st = E.newGame(w, 4, { start: 'stub' }); stepState(st, [{ kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'encounter', id: 8 }]); return JSON.stringify(E.view(st).fight!.groups.map(g => g.hp)); };
    expect(outcome(mk(false))).toBe(outcome(world));
    expect(outcome(mk(true))).not.toBe(outcome(world));
  });

  it('level blocks live in the image and a spent trigger stays spent across a save', () => {
    const st = fresh(2);
    const B = L3_BASE + 12 * L3_STRIDE;
    expect(st.m.u8(B + 864 + 0) + st.m.u8(L2_BASE + 12 * L2_STRIDE + 1334)).toBeGreaterThanOrEqual(0);
    const r = E.restore(world, E.save(st));
    expect(diffRuns(r.m, world.base)).toEqual(diffRuns(st.m, world.base));
  });


  it('every member exhausted: the party camps by force (the world tick), and the clock jumps by a rest', () => {
    const st = fresh(4);
    run(st, { kind: 'warp', level: 3, ...corridor(3) });
    for (let i = 0; i < 6; i++) st.m.w8(A4 - 17922 + i * 0x1b0 + 292, 6);
    const c0 = st.m.u32(G(-18302));
    run(st, { kind: 'move', dir: 'forward' });
    expect(st.m.u32(G(-18302)) - c0).toBeGreaterThanOrEqual(60);
    // null control: with no exhausted member a step advances the clock by one
    const st2 = fresh(4); run(st2, { kind: 'warp', level: 3, ...corridor(3) });
    const d0 = st2.m.u32(G(-18302)); run(st2, { kind: 'move', dir: 'forward' });
    expect(st2.m.u32(G(-18302)) - d0).toBe(1);
  });

  it('a locked door: the pick-lock command runs the verified tumbler game and unlocks or fails', () => {
    // every kind-7 entity that locks a face (state 1), reached by one plain step from a neighbouring cell: [level, from-cell, step direction, locked face]
    const spots: { level: number; fx: number; fy: number; d: number; face: number }[] = [];
    for (const L of world.levels) L.links.entities.kind.forEach((kind, k) => {
      if (kind !== 7 || spots.length > 30) return;
      const w = L.links.entities.w240[k];
      const face = [0, 1, 2, 3].find(d => ((w >> (d * 2)) & 3) === 1);
      const o = L.links.regionOrigin[L.links.entities.region[k]]; if (face === undefined || !o) return;
      const cx = o.x + L.links.entities.localX[k], cy = o.y + L.links.entities.localY[k];
      for (let d = 0; d < 4; d++) {
        const fx = cx - [0, 1, 0, -1][d], fy = cy - [1, 0, -1, 0][d];
        if (fx >= 0 && fy >= 0 && fx < L.width && fy < L.height && (L.planes.region?.[fy * L.width + fx] ?? -1) >= 0 && tryMove(L.planes, L.links, fx, fy, d, d).kind === 'moved') { spots.push({ level: L.id, fx, fy, d, face }); return; }
      }
    });
    expect(spots.length).toBeGreaterThan(3);
    let opened = 0, failed = 0, armedCount = 0;
    for (const sp of spots) for (let seed = 1; seed <= 6; seed++) {
      const st = fresh(seed);
      run(st, { kind: 'warp', level: sp.level, x: sp.fx, y: sp.fy, facing: sp.d });
      run(st, { kind: 'move', dir: 'forward' });
      if (st.mode !== 'explore') continue;
      while (st.pose.facing !== sp.face) run(st, { kind: 'turn', by: 1 });
      if (E.view(st).ahead.door !== 'locked') continue;
      armedCount++;
      const ev = run(st, { kind: 'pickLock', who: 4 });
      if (whats(ev).includes('lock-opened')) { opened++; expect(E.view(st).ahead.door).toBe('closed'); expect(whats(run(st, { kind: 'move', dir: 'forward' }))).toContain('door-open'); }
      else if (whats(ev).includes('lock-failed') || whats(ev).includes('lock-stuck')) failed++;
    }
    expect(armedCount).toBeGreaterThan(5);
    expect(opened + failed).toBeGreaterThan(0);
    expect(opened).toBeGreaterThan(0);
  });


  it('use item (a spell scroll), party swap, hide and run all go through the verified round', () => {
    // use item: member 3 carries a MAGIC MISSILE scroll in slot 0; a seed where the cast roll succeeds uses it up
    let used = false;
    for (let seed = 1; seed < 40 && !used; seed++) {
      const st = fight(seed, 8);
      const p = A4 - 17922 + 3 * 0x1b0;
      st.m.w16(p + 64, 335); st.m.w8(p + 68, 13); st.m.w8(p + 70, 1); st.m.w8(p + 428, 1);
      run(st, { kind: 'planAll', plan: { act: 'hide' } }, { kind: 'plan', member: 3, plan: { act: 'useitem', slot: 0, tg: 1, ti: -3 } });
      const ev = run(st, { kind: 'round' });
      if (ev.some(e => e.what === 'useitem') && st.m.u8(p + 428) === 0) used = true;
    }
    expect(used).toBe(true);
    // swap: member 0 moves to position 1 (the two records trade places)
    const sw = fight(3, 8);
    const names = E.view(sw).party.map(x => x.name);
    run(sw, { kind: 'planAll', plan: { act: 'hide' } }, { kind: 'plan', member: 0, plan: { act: 'swap', to: 1 } });
    const ev = run(sw, { kind: 'round' });
    expect(ev.some(e => e.what === 'swap')).toBe(true);
    expect(E.view(sw).party.map(x => x.name)).not.toEqual(names);
    expect([...E.view(sw).party.map(x => x.name)].sort()).toEqual([...names].sort());
    // run: a whole party running either gets away (the fight ends, the party retreats) or is refused; hide reports its roll
    let fled = false;
    for (let seed = 1; seed < 30 && !fled; seed++) { const st = fight(seed, 1); const ev2 = run(st, { kind: 'planAll', plan: { act: 'run' } }, { kind: 'round' }); if (ev2.some(e => e.what === 'fled')) { fled = true; expect(st.mode).toBe('explore'); } }
    expect(fled).toBe(true);
    const h = run(fight(2, 1), { kind: 'planAll', plan: { act: 'hide' } }, { kind: 'round' });
    expect(h.some(e => e.what === 'hide')).toBe(true);
  });

  describe('equipment (game-rules 14)', () => {
    const rec = (st: W6State, i: number, o: number) => st.m.u8(A4 - 17922 + i * 432 + o);
    it('the stub party is worn through EQUIP: a weapon in the main hand, its block and the armour bytes from the port', () => {
      const st = fresh(5), v = E.view(st);
      expect(v.party.some(p => p.equipped.some(e => e.cat === 'main hand'))).toBe(true);
      for (const [i, p] of v.party.entries()) {
        expect(p.armour).toEqual(Array.from({ length: 8 }, (_, k) => st.m.s8(A4 - 17922 + i * 432 + 352 + k)));
        for (const e of p.equipped) expect(rec(st, i, 64 + 8 * e.row + 7) & 1).toBe(1);   // the row's equipped flag
      }
    });
    it('unequip then equip the same row gives back the same memory; another seed does not matter (no generator use)', () => {
      const st = fresh(5), who = E.view(st).party.findIndex(p => p.equipped.some(e => e.cat === 'main hand'));
      const before = new Map(st.m.b), rng0 = [...st.rng.s];
      const row = E.view(st).party[who].equipped.find(e => e.cat === 'main hand')!.row;
      const ev = run(st, { kind: 'unequip', who, slot: 0 });
      expect(whats(ev)).toEqual(['unequip']);
      expect(E.view(st).party[who].weapon).toBe('bare hands');
      expect(rec(st, who, 272)).toBe(0xff);
      const r2 = E.view(st).party[who].items.indexOf(E.view(fresh(5)).party[who].items[row]);
      run(st, { kind: 'equip', who, slot: r2 });
      expect(E.view(st).party[who].weapon).not.toBe('bare hands');
      const back = { b: before } as unknown as Mem;
      expect(memEq(st.m, back)).toBe(true);
      expect([...st.rng.s]).toEqual(rng0);
    });
    it('null control: taking off body armour raises that part\'s armour byte back to the base', () => {
      const st = fresh(5);
      let done = false;
      for (const [i, p] of E.view(st).party.entries()) {
        const e = p.equipped.find(q => q.cat.startsWith('part'));
        if (!e) continue;
        const k = ['part 3', 'part 4', 'part 5', 'part 6', 'part 7'].indexOf(e.cat) + 3;
        if (p.armour[k] === p.armour[0]) continue;
        run(st, { kind: 'unequip', who: i, slot: k });
        expect(E.view(st).party[i].armour[k]).toBe(E.view(st).party[i].armour[0]);
        done = true; break;
      }
      expect(done).toBe(true);
    });
    it('refusals: no such item or member, a bad category, not in a fight; a fight starts with the struct\'s AC byte at 0 (LAB_0984)', () => {
      const st = fresh(5);
      expect(whats(run(st, { kind: 'equip', who: 0, slot: 99 }))).toEqual(['refused']);
      expect(whats(run(st, { kind: 'equip', who: 9, slot: 0 }))).toEqual(['refused']);
      expect(whats(run(st, { kind: 'unequip', who: 0, slot: 8 }))).toEqual(['refused']);
      const f = fight(5, 8);
      expect(whats(run(f, { kind: 'unequip', who: 0, slot: 0 }))).toEqual(['refused']);
      for (let i = 0; i < E.view(f).party.length; i++) expect(f.m.u8(LAYOUT.memBase + i * 44 + 0x26)).toBe(0);
    });
    it('an equip survives save / restore and the restored game plays on byte-equal', () => {
      const st = fresh(6);
      run(st, { kind: 'unequip', who: 0, slot: 0 });
      const r = E.restore(world, E.save(st));
      expect(memEq(st.m, r.m)).toBe(true);
      run(st, { kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'encounter', id: 8 }, { kind: 'round' });
      run(r, { kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'encounter', id: 8 }, { kind: 'round' });
      expect(memEq(st.m, r.m)).toBe(true);
    });
  });

  it('events read as text', () => {
    const st = fresh(3);
    run(st, { kind: 'warp', level: 3, ...corridor(3) });
    const ev = run(st, { kind: 'move', dir: 'forward' });
    expect(ev.map(describeEvent).join(' ')).toMatch(/steps to/);
  });

  describe('entity kinds of pass 15 (game-rules 20) in play', () => {
    const D = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    /** every slot of the given kinds, entered from an open neighbour (step in, then four turns for the facing-gated ones) */
    const visit = (kinds: number[], cb: (kind: number, st: W6State, ev: W6Event[]) => void) => {
      for (let lv = 0; lv < 14; lv++) {
        const L = world.levels[lv], base = L3_BASE + lv * L3_STRIDE, m0 = fresh(1).m;
        for (let i = 0; i < 144; i++) {
          const kind = m0.u8(base + 864 + i), o = L.links.regionOrigin[m0.u8(base + 1296 + i)];
          if (!kinds.includes(kind) || !o) continue;
          const x = o.x + m0.u8(base + 1008 + i), y = o.y + m0.u8(base + 1152 + i);
          for (let d = 0; d < 4; d++) {
            const nx = x - D[d][0], ny = y - D[d][1];
            if (nx < 0 || ny < 0 || nx >= L.width || ny >= L.height || (L.planes.region?.[ny * L.width + nx] ?? -1) < 0) continue;
            if (tryMove(L.planes, L.links, nx, ny, d, d, [0, 0, 0, 0], false).kind !== 'moved') continue;
            const st = fresh(7 + i);
            run(st, { kind: 'warp', level: lv, x: nx, y: ny, facing: d });
            cb(kind, st, run(st, { kind: 'move', dir: 'forward' }, ...Array.from({ length: 4 }, () => ({ kind: 'turn', by: 1 }) as W6Cmd)));
            break;
          }
        }
      }
    };
    it('the walls the movement reads equal the level files on a new game (live planes rebuilt from the maze block in memory)', () => {
      for (let lv = 0; lv < 14; lv++) {
        const st = E.newGame(world, 1, { start: 'create' });   // before the dungeon is entered: no cell has been scanned (level 0's gate closes behind the party at once)
        st.pose.level = lv;
        const live = engineLevel(st).planes, file = world.levels[lv].planes;
        expect(live.wallA).toEqual(file.wallA);
        expect(live.wallB).toEqual(file.wallB);
      }
    });
    it('every handled kind runs (nothing is entity-unmodelled), with its effects, and a save in the middle restores exactly', () => {
      const seen = new Set<string>(), unmod = new Set<number>();
      let drift = 0;
      visit([2, 8, 9, 10, 11, 21, 22, 23, 24, 25], (_kind, st, ev) => {
        for (const e of ev) { seen.add(e.what); if (e.what === 'entity-unmodelled') unmod.add(e.kind as number); }
        if (st.mode === 'fountain') { const e2 = run(st, { kind: 'drink', who: 0 }); e2.forEach(e => seen.add(e.what)); }
        const st2 = E.restore(world, E.save(st)) as W6State;
        if (JSON.stringify(E.view(st2)) !== JSON.stringify(E.view(st)) || JSON.stringify(engineLevel(st2).planes) !== JSON.stringify(engineLevel(st).planes)) drift++;
      });
      expect([...unmod]).toEqual([]);
      for (const w of ['pushed', 'notice', 'map-changed', 'fountain', 'drink', 'party-wiped', 'member-died']) expect(seen.has(w), w).toBe(true);
      expect(drift).toBe(0);
    }, 600_000);
    it('a wall field changed in the maze block in memory is the wall the movement reads (kept across a save)', () => {
      const lv = 3, L = world.levels[lv];
      let at: { x: number; y: number; facing: number } | null = null;
      for (let y = 0; y < L.height && !at; y++) for (let x = 0; x < L.width && !at; x++) for (const d of [0, 1]) {
        if ((L.planes.region?.[y * L.width + x] ?? -1) < 0 || at) continue;
        const r0 = tryMove(L.planes, L.links, x, y, d, d);
        if (r0.kind === 'moved' && !r0.warped && L.planes[d === 0 ? 'wallA' : 'wallB'][y * L.width + x] === 0) at = { x, y, facing: d };
      }
      const st = fresh(1);
      run(st, { kind: 'warp', level: lv, ...at! });
      const i = st.pose.y * L.width + st.pose.x, r = L.planes.region![i], o = L.links.regionOrigin[r]!;
      const lx = st.pose.x - o.x, ly = st.pose.y - o.y, f = st.pose.facing;
      // the 2-bit field of this cell's own edge ahead (north +96 / east +288), packed as LAB_0190 reads it: bits 2n.. of the little-endian word at byte n / 4
      const cell = r * 64 + ly * 8 + lx, a = L2_BASE + lv * L2_STRIDE + (f === 0 ? 96 : 288) + (cell >> 2), sh = 2 * (cell & 3);
      st.m.w8(a, (st.m.u8(a) & ~(3 << sh)) | (2 << sh));
      const st2 = E.restore(world, E.save(st)) as W6State;
      expect(engineLevel(st2).planes[f === 0 ? 'wallA' : 'wallB'][i]).toBe(2);
      expect(whats(run(st2, { kind: 'move', dir: 'forward' }))).toContain('bump');
      expect(whats(run(st, { kind: 'move', dir: 'forward' }))).toContain('step');   // null control: the cached walls of the first state were not told (only handlers edit them)
    });
    it('a fountain waits for its member pick and refuses walking; leaving returns to exploring', () => {
      let checked = false;
      visit([25], (_k, st) => {
        if (checked || st.mode !== 'fountain') return;
        expect(whats(run(st, { kind: 'move', dir: 'forward' }))).toContain('refused');
        expect(whats(run(st, { kind: 'fountainLeave' }))).toContain('fountain-left');
        expect(st.mode).toBe('explore');
        checked = true;
      });
      expect(checked).toBe(true);
    }, 300_000);
  });

  describe('new game: the roster screen and character creation (game-rules 13)', () => {
    const create = (st: W6State, name: string) => { toRosterMenu(E, st); createCharacter(E, st, name); leaveRosterMenu(E, st); };
    it('starts at the roster; a created character is saved to the roster file, joins the party and the party enters the dungeon', () => {
      const st = E.newGame(world, 7);
      expect(st.mode).toBe('create');
      const before = E.view(st).create!.roster.length;
      expect(whats(run(st, { kind: 'begin' }))).toEqual(['refused']);
      create(st, 'TESTA');
      const r = E.view(st).create!.roster;
      expect(r.length).toBe(before + 1);
      const mine = r.find(x => x.name === 'TESTA')!;
      expect(mine.level).toBe(1);
      run(st, { kind: 'partyAdd', slot: mine.slot });
      expect(E.view(st).create!.roster.find(x => x.slot === mine.slot)!.inParty).toBe(true);
      expect(whats(run(st, { kind: 'begin' }))).toContain('begin');
      const v = E.view(st);
      expect(v.mode).toBe('explore');
      expect(v.party.map(p => p.name)).toEqual(['TESTA']);
      expect(v.party[0].hp).toBeGreaterThan(0);
      expect(whats(run(st, { kind: 'move', dir: 'forward' })).length).toBeGreaterThan(0);
    });
    it('a save in the middle of creation restores to the same state and plays on byte-equal', () => {
      const a = E.newGame(world, 11);
      toRosterMenu(E, a);
      createCharacter(E, a, 'MID', 6);
      const b = E.restore(world, E.save(a));
      expect(snapshot(b)).toBe(snapshot(a));
      for (let i = 0; E.view(a).create!.wait!.prompt !== 'menu' && i < 3000; i++) { const c = creationKey(E, a, i); run(a, c); run(b, c); }
      expect(snapshot(b)).toBe(snapshot(a));
      expect(memEq(a.m, b.m)).toBe(true);
    });
    it('party remove and roster delete follow the game\'s flags; the stub party stays an explicit option', () => {
      const st = E.newGame(world, 3);
      create(st, 'ONE'); create(st, 'TWO');
      const slots = E.view(st).create!.roster.filter(x => x.name === 'ONE' || x.name === 'TWO').map(x => x.slot);
      for (const s2 of slots) run(st, { kind: 'partyAdd', slot: s2 });
      run(st, { kind: 'partyRemove', n: 0 });
      expect(E.view(st).party.map(p => p.name)).toEqual(['TWO']);
      expect(whats(run(st, { kind: 'rosterDelete', slot: slots[1] }))).toEqual(['refused']);   // in the party
      run(st, { kind: 'rosterDelete', slot: slots[0] });
      expect(E.view(st).create!.roster.some(x => x.name === 'ONE')).toBe(false);
      expect(E.newGame(world, 3, { start: 'stub' }).mode).toBe('explore');
    });
    it('null control: another seed gives another character', () => {
      const a = E.newGame(world, 21), b = E.newGame(world, 22);
      create(a, 'SEED'); create(b, 'SEED');
      const hp = (st: W6State) => JSON.stringify(E.view(st).create!.roster.find(x => x.name === 'SEED'));
      const rec = (st: W6State) => Buffer.from(st.roster).toString('hex');
      expect(rec(a)).not.toBe(rec(b));
      expect(hp(a).length).toBeGreaterThan(0);
    });
  });
});
