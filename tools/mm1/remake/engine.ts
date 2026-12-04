/**
 * Might & Magic I (DOS/EGA) remake engine, round 1 (docs/mm1/remake-plan.md): the fourth implementation of tools/remake/engine.ts and the
 * first for MM1. A thin, UI-free layer over the harness-verified rules in tools/mm1/*.ts (no rule code shared with MM2: see
 * docs/mm1/mm2-engine-port-study.md). Everything lives in one memory image laid out as the game lays it out (`image.ts`), so the verified ports run
 * on it exactly as they ran in the Unicorn oracle.
 *
 * Modes: explore (walk: `Step`, `cellLoad`, edge exits through `screenKey`), greeting (the encounter menu `Surprise` after `encGen`), battle
 * (`combatInit` + the round driver `CombatLoop`, fed the game's own keys), over (party dead / the deliberate age hang).
 * Prompts are replayed, not resumed: the greeting and the battle keep a memory snapshot taken where they began plus the keys given so far, and each
 * new key re-runs the verified routine from that snapshot with the longer script (all state, RNG included, is in memory, so the replay is exact).
 *
 * Evidence grades: harness = the routine is diffed against MM.EXE under Unicorn; code = read from the code, not run; stub = reported, not executed.
 */
import { Mm1Mem, image, loadRoster, formParty, loadScreen, screenFor, setFacing, facingOf, member, diffRuns, applyRuns, TOWN_STARTS, X, Y, NPARTY, type Mm1Files, type Runs } from './image.ts';
import { cellLoad, parseOvr, tableLayout, dispatch, type Ovr } from '../ovr.ts';
import { parseMapSlugsFromExe, MM1_MAP_FILE_SIZE } from '../map.ts';
import { Step, Surprise, Rest } from '../world.ts';
import { encGen, victory, resOut } from '../after.ts';
import { CombatLoop, combatInit, Unmodelled, WON, RAN, ALLDEAD, NEEDKEY, type Site } from '../round.ts';
import { RNG_STATE, type Call } from '../rules.ts';
import type { Engine, FileSet, Detection, CoverageRow } from '../../remake/engine';

export const REQUIRED: Record<string, number> = { 'MM.EXE': 119264, 'MAZEDATA.DTA': MM1_MAP_FILE_SIZE, 'ROSTER.DTA': 0x900 };

export interface Mm1World { files: Mm1Files; base: Mm1Mem; ovr: Map<number, Ovr> }

export type Mm1Mode = 'explore' | 'greeting' | 'battle' | 'over';
export type Mm1Cmd =
  | { kind: 'move'; dir: 'forward' | 'back' }
  | { kind: 'turn'; dir: 'left' | 'right' }
  | { kind: 'rest' }
  /** one key as the game reads it (greeting menu, battle commands, targets, digits, ESC 0x1B) */
  | { kind: 'key'; key: number }
  /** debug: start a wandering encounter here */
  | { kind: 'encounter' };

export type Mm1Event = { tick: number } & (
  | { what: 'moved'; screen: number; x: number; y: number; facing: number; dark: boolean }
  | { what: 'blocked'; stop: number }
  | { what: 'screen'; screen: number; slug: string }
  | { what: 'special'; cell: number; handler: number | 'miss' | 'nomask' | 'custom' }
  | { what: 'encounter'; monsters: number }
  | { what: 'prompt'; mode: Mm1Mode; site?: Site }
  | { what: 'battle'; result: 'won' | 'ran' | 'dead' }
  | { what: 'calls'; calls: Call[] }
  | { what: 'refused'; why: string }
  | { what: 'over'; why: string });

interface Replay { snap: Runs; keys: number[] }
export interface Mm1State {
  world: Mm1World;
  mem: Mm1Mem;
  mode: Mm1Mode;
  screen: number;
  tick: number;
  greet?: Replay;
  battle?: Replay & { site?: Site };
  over?: string;
}

export interface Mm1View {
  mode: Mm1Mode;
  pose: { screen: number; slug: string; x: number; y: number; facing: number };
  party: { name: string; level: number; hp: number; maxHp: number; sp: number; cond: number; speed: number }[];
  monsters: { slot: number; hp: number; cond: number; level: number }[];
  site?: Site;
  over?: string;
}

const STEP_ENTRY = { forward: 0x4d7e, back: 0x4e81, left: 0x4f43, right: 0x4f7a } as const;
const DRAW = 0xf45;
/** edge loaders CODE+0x4FF8 yplus / 0x5022 xplus / 0x504C ymin / 0x5076 xmin (code): new coordinate, then loadnext(getod(a), getod(b), getod(c)) */
const EDGES: Record<number, { set: [number, number]; al: number; bl: number; bp: number }> = {
  0x4ff8: { set: [Y, 0], al: 0x08, bl: 0x09, bp: 0x0a },
  0x5022: { set: [X, 0], al: 0x0b, bl: 0x0c, bp: 0x0d },
  0x504c: { set: [Y, 0xf], al: 0x0e, bl: 0x0f, bp: 0x10 },
  0x5076: { set: [X, 0xf], al: 0x11, bl: 0x12, bp: 0x13 },
};

const getod = (m: Mm1Mem, o: number) => m.r8(m.r16(0x132) + o);
const ascii = (m: Mm1Mem, a: number, n: number) => { let s = ''; for (let i = 0; i < n; i++) { const c = m.r8(a + i); if (c === 0) break; s += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '?'; } return s.trim(); };

function filesFrom(fs: FileSet): Mm1Files {
  const need = (n: string) => { const b = fs.read(n); if (!b) throw new Error(`MM1: missing ${n}`); return b; };
  const exe = need('MM.EXE');
  return { exe, maze: need('MAZEDATA.DTA'), roster: need('ROSTER.DTA'), slugs: parseMapSlugsFromExe(exe), ovr: n => fs.read(n) };
}

function emit(st: Mm1State, out: Mm1Event[], e: Record<string, unknown>) { out.push({ tick: st.tick, ...e } as Mm1Event); }

/** enter a MAZEDATA screen (loadmaze + the overlay; `loadnext`'s text / picture leaves are not modelled) */
function enter(st: Mm1State, screen: number, out: Mm1Event[]) {
  loadScreen(st.mem, st.world.files, screen);
  st.screen = screen;
  emit(st, out, { what: 'screen', screen, slug: st.world.files.slugs[screen] });
}

/** after a step / a screen change: `draw`'s cell loader (harness), then the special-cell dispatcher decision (harness; the handler is not run yet:
 *  `mm1-remake-events`) and the wandering-encounter flag DS:3C18 set by `Step` */
function arrive(st: Mm1State, out: Mm1Event[]) {
  const m = st.mem;
  const r = cellLoad(m);
  emit(st, out, { what: 'moved', screen: st.screen, x: m.r8(X), y: m.r8(Y), facing: facingOf(m), dark: r.stop !== 0xfa3 });
  if (m.r8(0x3c10) & 0x80) {
    const o = st.world.ovr.get(st.screen) ?? parseOvr('x', st.world.files.ovr(st.world.files.slugs[st.screen].toUpperCase() + '.OVR')!);
    const lay = tableLayout(o);
    const cell = m.r8(0x3c3a);
    emit(st, out, { what: 'special', cell, handler: lay ? dispatch(o, lay, cell, m.r8(0x3c3d)) : 'custom' });
  }
  if (m.r8(0x3c18) !== 0) { m.w8(0x3c18, 0); startEncounter(st, out); }
}

/** `encounter` CODE+0x2F87: the group (harness `encGen`), then the greeting menu (harness `Surprise`) */
function startEncounter(st: Mm1State, out: Mm1Event[]) {
  const m = st.mem;
  const g = encGen(m);
  emit(st, out, { what: 'calls', calls: g.calls });
  emit(st, out, { what: 'encounter', monsters: m.r8(0x3c1d) });
  st.greet = { snap: diffRuns(m, st.world.base), keys: [] };
  st.mode = 'greeting';
  greetRun(st, out);
}

/** replay the greeting with the keys so far. Surprise's exhausted script cycles N, A; a run that asked for more keys than given is still waiting. */
function greetRun(st: Mm1State, out: Mm1Event[]) {
  const g = st.greet!;
  const m = applyRuns(st.world.base, g.snap);
  const s = new Surprise(m, g.keys);
  const r = s.run();
  const waits = r.calls.filter(c => c[0] === 'wait_').length;
  if (waits > g.keys.length) { emit(st, out, { what: 'prompt', mode: 'greeting' }); return; }
  st.mem = m;
  st.greet = undefined;
  emit(st, out, { what: 'calls', calls: r.calls });
  if (r.stop === 0x4fef) return startBattle(st, out);
  st.mode = 'explore';
  arrive(st, out);
}

/** `combat` CODE+0x9736 (harness `combatInit`), then the round driver up to the first key it needs */
function startBattle(st: Mm1State, out: Mm1Event[]) {
  const m = st.mem;
  emit(st, out, { what: 'calls', calls: combatInit(m).calls });
  st.battle = { snap: diffRuns(m, st.world.base), keys: [] };
  st.mode = 'battle';
  battleRun(st, out);
}

function battleRun(st: Mm1State, out: Mm1Event[]): boolean {
  const b = st.battle!;
  const m = applyRuns(st.world.base, b.snap);
  let r;
  try { r = new CombatLoop(m, b.keys).run(); } catch (e) {
    if (e instanceof Unmodelled) { b.keys.pop(); emit(st, out, { what: 'refused', why: e.message }); return false; }
    throw e;
  }
  st.mem = m;
  if (r.stop === NEEDKEY) { b.site = r.site; emit(st, out, { what: 'prompt', mode: 'battle', site: r.site }); return true; }
  st.battle = undefined;
  emit(st, out, { what: 'calls', calls: r.calls });
  if (r.stop === WON) {
    emit(st, out, { what: 'calls', calls: victory(m).calls });
    resorlp2(m);
    emit(st, out, { what: 'battle', result: 'won' });
  } else if (r.stop === RAN) {
    for (let i = 0; i < 8; i++) m.w8(0x3c78 + i, 0);    // runcomb CODE+0xA242 (code)
    resOut(m);
    resorlp2(m);
    emit(st, out, { what: 'battle', result: 'ran' });
  } else if (r.stop === ALLDEAD) {
    st.mode = 'over'; st.over = 'party dead';
    emit(st, out, { what: 'battle', result: 'dead' }); emit(st, out, { what: 'over', why: st.over });
    return true;
  }
  st.mode = 'explore';
  arrive(st, out);
  return true;
}
/** `resorlp2` CODE+0xA255 (code): party effects 3CA2..3CA5 end, the party order before the battle comes back */
function resorlp2(m: Mm1Mem) {
  for (const a of [0x3ca2, 0x3ca3, 0x3ca4, 0x3ca5]) m.w8(a, 0);
  for (let bl = 0; bl < 0xc; bl++) m.w8(0x3ca8 + bl, m.r8(0x3848 + bl));
}

/** `rest` CODE+0x6EE5 (harness `Rest`; its confirmation is answered Y): an ambush goes to the encounter, the deliberate age hang ends the game */
function restCmd(st: Mm1State, out: Mm1Event[]) {
  const r = new Rest(st.mem, []).run();
  emit(st, out, { what: 'calls', calls: r.calls });
  if (r.stop === 0x7100) { st.mode = 'over'; st.over = 'an aged stat reached 0 (the game hangs here)'; emit(st, out, { what: 'over', why: st.over }); }
  else if (r.stop === 0x45fd) startEncounter(st, out);
}

export interface Mm1NewGame { town?: number; party?: number[] }

export const Mm1Engine: Engine<Mm1World, Mm1State, Mm1Cmd, Mm1Event, Mm1View> = {
  id: 'mm1',
  timing: { tickMs: 100, mode: 'turn' },
  detect(files: FileSet): Detection | null {
    for (const [n, size] of Object.entries(REQUIRED)) if (files.size(n) !== size) return null;
    if (!files.has('SORPIGAL.OVR')) return null;
    return { engine: 'mm1', variant: 'dosega', title: 'Might and Magic I (DOS)', evidence: [...Object.entries(REQUIRED).map(([n, s]) => `${n} ${s} bytes`), 'SORPIGAL.OVR'] };
  },
  load(fs: FileSet): Mm1World {
    const files = filesFrom(fs);
    const base = Mm1Mem.fromImage(image(files.exe));
    const ovr = new Map<number, Ovr>();
    files.slugs.forEach((s, i) => { const b = files.ovr(s.toUpperCase() + '.OVR'); if (b) ovr.set(i, parseOvr(s, b)); });
    return { files, base, ovr };
  },
  newGame(world: Mm1World, seed: number, opts?: unknown): Mm1State {
    const o = (opts ?? {}) as Mm1NewGame;
    const m = world.base.clone();
    loadRoster(m, world.files.roster);
    const town = Math.min(5, Math.max(1, o.town ?? 1));
    // default party: the first six roster records whose town byte (DS:0x45E8 + slot) is this town, else the first six
    let party = o.party;
    if (!party) { party = []; for (let s = 0; s < 18 && party.length < 6; s++) if (m.r8(0x45e8 + s) === town) party.push(s); }
    if (!party.length) party = [0, 1, 2, 3, 4, 5];
    formParty(m, party.slice(0, 6));
    for (let i = 0; i < 4; i++) m.w8(RNG_STATE + i, (seed >>> (8 * i)) & 0xff);
    if (m.r8(RNG_STATE) === 0 && m.r8(RNG_STATE + 1) === 0) m.w8(RNG_STATE, 1);
    m.w8(0x3bbc, town);
    const t = TOWN_STARTS[town - 1];
    setFacing(m, t.facing);
    m.w8(X, t.x); m.w8(Y, t.y);
    const st: Mm1State = { world, mem: m, mode: 'explore', screen: 0, tick: 0 };
    const out: Mm1Event[] = [];
    enter(st, screenFor(m, t.al, t.bl, 1), out);
    cellLoad(m);
    return st;
  },
  step(st: Mm1State, cmds: Mm1Cmd[]): Mm1Event[] {
    const out: Mm1Event[] = [];
    for (const c of cmds) {
      st.tick++;
      const refuse = (why: string) => emit(st, out, { what: 'refused', why });
      if (st.mode === 'over') { refuse('game over'); continue; }
      if (c.kind === 'key') {
        if (st.mode === 'greeting') { st.greet!.keys.push(c.key & 0xff); greetRun(st, out); continue; }
        if (st.mode === 'battle') { st.battle!.keys.push(c.key & 0xff); battleRun(st, out); continue; }
        if (st.mode === 'explore' && (c.key & 0xff) === 0x52) { restCmd(st, out); continue; }   // R rests, as the game's own explore key
        refuse('no prompt'); continue;
      }
      if (st.mode !== 'explore') { refuse(`${c.kind} in ${st.mode}`); continue; }
      const m = st.mem;
      if (c.kind === 'encounter') { startEncounter(st, out); continue; }
      if (c.kind === 'rest') { restCmd(st, out); continue; }
      const entry = STEP_ENTRY[c.dir];
      const r = new Step(m).run(entry);
      if (r.stop === DRAW) { arrive(st, out); continue; }
      const edge = EDGES[r.stop];
      if (edge) {
        m.w8(edge.set[0], edge.set[1]);
        const scr = screenFor(m, getod(m, edge.al), getod(m, edge.bl), getod(m, edge.bp));
        enter(st, scr, out);
        arrive(st, out);
        continue;
      }
      emit(st, out, { what: 'blocked', stop: r.stop });
    }
    return out;
  },
  view(st: Mm1State): Mm1View {
    const m = st.mem;
    const party = [];
    for (let i = 0; i < m.r8(NPARTY); i++) {
      const c = member(m, i);
      party.push({ name: ascii(m, c, 15), level: m.r8(c + 0x24), hp: m.r16(c + 0x33), maxHp: m.r16(c + 0x35), sp: m.r16(c + 0x2b), cond: m.r8(c + 0x3f), speed: m.r8(c + 0x1e) });
    }
    const monsters = [];
    if (st.mode === 'battle') for (let k = 0; k < m.r8(0x3c1d); k++) {
      const slot = (m.r16(0x3c58 + 2 * k) - 0x2e80) >> 5;
      monsters.push({ slot, hp: m.r8(0x3888 + slot), cond: m.r8(0x3879 + slot), level: m.r8(0x3c29 + slot) });
    }
    return {
      mode: st.mode,
      pose: { screen: st.screen, slug: st.world.files.slugs[st.screen], x: m.r8(X), y: m.r8(Y), facing: facingOf(m) },
      party, monsters, site: st.battle?.site, over: st.over,
    };
  },
  save(st: Mm1State): Uint8Array {
    const o = { v: 1, mode: st.mode, screen: st.screen, tick: st.tick, mem: diffRuns(st.mem, st.world.base), greet: st.greet, battle: st.battle, over: st.over };
    return new TextEncoder().encode(JSON.stringify(o));
  },
  restore(world: Mm1World, bytes: Uint8Array): Mm1State {
    const o = JSON.parse(new TextDecoder().decode(bytes));
    if (o.v !== 1) throw new Error('MM1 save: unknown version');
    return { world, mem: applyRuns(world.base, o.mem), mode: o.mode, screen: o.screen, tick: o.tick, greet: o.greet, battle: o.battle, over: o.over };
  },
  coverage(): CoverageRow[] { return COVERAGE; },
};

export const COVERAGE: CoverageRow[] = [
  { area: 'movement, walls, doors, edge exits, wandering-encounter roll (Step)', grade: 'harness' },
  { area: 'cell loader, dark rule (cellLoad); screen keys (screenKey)', grade: 'harness' },
  { area: 'edge loaders yplus / xplus / ymin / xmin, loadmaze file loads', grade: 'code' },
  { area: 'encounter group (encGen), greeting / surprise / bribe / run (Surprise)', grade: 'harness' },
  { area: 'battle set-up (combatInit) and round driver (CombatLoop: attack, fight, shoot, block, run, delay, exchange, cast; monster turns)', grade: 'harness' },
  { area: 'combat use item (UseItem inside the loop)', grade: 'code', note: 'UseItem is harness-verified alone; not in the loop vectors' },
  { area: 'battle won: XP, treasure roll (victory)', grade: 'harness' },
  { area: 'after the battle: chest screen, resorlp2, runcomb', grade: 'code', note: 'chest flow not wired (mm1-remake-chest)' },
  { area: 'rest (Rest)', grade: 'harness' },
  { area: 'party formation at the inn exit, roster load, town starts', grade: 'code' },
  { area: 'special cells: dispatcher decision', grade: 'harness', note: 'handlers not executed yet (mm1-remake-events, needs mm1-x86-runtime)' },
  { area: 'towns, shops, temple, training, chests, spells outside combat', grade: 'stub' },
];
