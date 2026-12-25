/**
 * The W6 remake's play screen from the engine state: the party records, formation positions and status tables are read from the engine's game memory at the game's
 * addresses (party count A4-15306, positions A4-15318, records A4-17922 + 432 i, tables A4-30602 from the user's Bane), the fonts and portraits from the user's files
 * (`W6World.screenFiles`), the command window's text from the decoded messages. Drawn by the ported routines (screen.ts); the 3D view is put into the drawing BitMap's
 * view window by the caller. Pure (no DOM), so the shell view and tests share it.
 */
import { W6Fonts, renderPlayScreen, statusTablesFrom, commandIcons, type W6Screen, type W6PlayWindows, type W6Win } from '../screen';
import { celsFromMazedata, topStrip, type W6Cels } from '../msgwin';
import { D as CS, allyShrink, combatOpen, haveAllies, roundOpen, type W6CombatWindows } from '../combat-screen';
import { A4 } from './image';
import { MenuBytes, runMenu, type MenuInfo } from './menu';
import type { MenuWait } from '../combat-menu';
import { campDeps, chestDeps, levelDeps, menuItem, npcDeps, optDeps, partyRun, runFountainPick, type W6State } from './engine';
import type { PmCtx } from '../party-menu';
import type { PartyWait } from './party-run';
import { runOptions, runLevelUp, type RestLive } from './options-run';
import type { OptWait } from '../options-menu';
import type { SheetWait } from '../sheet';
import { NPC_STOP, runNpc, stopHooks } from './npc-run';
import { runCamp } from './camp-run';
import { runPuzzle } from './puzzle-run';
import type { PuzzleWait } from '../puzzles';
import { runChest, type ChestPreview, type ChestRun } from './chest-run';
import type { ChestWait } from '../chest-screen';
import { PLANE } from '../screen';
import type { CampWait } from '../camp-magic';
import type { NpcWait } from '../npc';

const G = (d: number) => A4 + d;
/** a menu not opened yet (an older save): from the generator as it stands, as the engine opens it */
const menuOpenInfo = (st: W6State): MenuInfo => ({ rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse: 1 });

/** the top strip's inputs (LAB_054D): the six effect words A4-18138 + 4k, the facing A4-18328, the frame step A4-18308 */
export function topInputs(st: W6State): { eff: number[]; facing: number; k18308: number } {
  const m = st.m;
  return { eff: Array.from({ length: 6 }, (_, k) => m.s16(G(-18138) + 4 * k)), facing: st.pose.facing, k18308: m.s16(G(-18308)) };
}

/** the bytes the screen depends on (to redraw only on a change) */
export function screenKey(st: W6State, sidestep: boolean): string {
  const m = st.m, n = Math.max(0, Math.min(6, m.s16(G(-15306))));
  const t = topInputs(st);
  let h = `${st.mode}|${n}|${sidestep ? 1 : 0}|${t.eff.join(',')}|${t.facing}|${t.k18308}|`;
  if (st.mode === 'create' && st.pm) h += `|p${st.pm.screen},${st.pm.rng0.join(',')}:${st.pm.inputs.length}:${st.pm.cursor}:${st.roster.join('.').length}`;
  if (st.mode === 'npc' && st.npc) h += `|n${st.npc.rng0.join(',')}:${st.npc.inputs.length}`;
  if (st.mode === 'camp' && st.camp) h += `|k${st.camp.rng0.join(',')}:${st.camp.inputs.length}`;
  if (st.mode === 'fountain') h += `|f${JSON.stringify(st.fountain?.pick ?? null)}`;
  if (st.mode === 'puzzle' && st.puzzle) h += `|z${st.puzzle.rng0.join(',')}:${st.puzzle.inputs.length}:${m.s16(G(-18148))}`;
  if (st.mode === 'chest' && st.chest) h += `|x${st.chest.screen.rng0.join(',')}:${st.chest.screen.inputs.length}`;
  if (st.mode === 'options' && st.opts) h += `|o${st.opts.rng0.join(',')}:${st.opts.inputs.length}`;
  if (st.mode === 'levelup' && st.lvl) h += `|l${st.lvl.rng0.join(',')}:${st.lvl.inputs.length}`;
  if (st.mode === 'combat') h += combatKey(st) + `|m${st.fight?.menu ? `${st.fight.menu.rng0.join(',')}:${st.fight.menu.inputs.length}` : '-'}`;
  for (let i = 0; i < n; i++) {
    h += m.s16(G(-15318) + 2 * i) + ':';
    const b = G(-17922) + i * 0x1b0;
    let x = 0;
    for (let k = 0; k < 0x1b0; k++) x = (Math.imul(x, 31) + m.u8(b + k)) | 0;
    h += x + ',';
  }
  return h;
}

/** what the combat windows show: the group count, each group's name flag, count and members' state / status bytes, the allies (group 6) */
function combatKey(st: W6State): string {
  const m = st.m, n = Math.max(0, Math.min(4, m.s16(G(CS.groups))));
  let h = `c${n}|`;
  for (const g of [...Array.from({ length: n }, (_, k) => k + 1), 6]) {
    const P = m.u32(G(CS.members + 4 * g)), R = m.u32(G(CS.records + 4 * g)), c = m.u8(P + 413);
    h += `${c}.${m.u8(P + 412)}.${m.u8(R)}:`;
    for (let i = 0; i < c; i++) h += `${m.u8(P + 44 * i + 34)}${m.u8(P + 44 * i + 16)}${m.u8(P + 44 * i + 17)},`;
  }
  return h;
}

export interface W6ScreenPicture {
  screen: W6Screen; windows: W6PlayWindows; indices: Uint8Array; combat?: W6CombatWindows;
  /** in a fight: what the order menu waits for (its prompt tells the shell when the blink runs) */
  menuWait?: MenuWait | null;
  /** in an NPC meeting: what it waits for */
  npcWait?: NpcWait | null;
  /** the meeting's memory at the point the picture shows (at `npcStop`, else at the wait) */
  npcMem?: MenuBytes;
  /** SPELL / USE outside combat: what it waits for */
  campWait?: CampWait | null;
  /** an in-game puzzle: what it waits for */
  puzzleWait?: PuzzleWait | null;
  /** the chest screen: what it waits for */
  chestWait?: ChestWait | null;
  /** the memory of the treasure module at the point shown (the engine may be past it) */
  chestMem?: ChestRun['mem'];
  /** the level-up screens: what they wait for */
  levelWait?: SheetWait | null;
  /** the party menu: what it waits for, and its context (the shell runs the picture's frames on it) */
  partyWait?: PartyWait | null;
  party?: PmCtx;
  /** REVIEW's sheet covers the party menu: its picture does not move */
  partyReview?: boolean;
  /** the options menu: what it waits for */
  optWait?: OptWait | SheetWait | null;
  /** a paced rest the menu waits for: the shell steps it on this screen */
  rest?: RestLive;
}

const celCache = new WeakMap<Uint8Array, W6Cels>();
/** the user's mazedata.ega as the compose list and graphics (parsed once per file) */
export function celsOf(st: W6State): W6Cels | undefined {
  const d = st.world.screenFiles?.mazedata;
  if (!d) return undefined;
  let c = celCache.get(d);
  if (!c) { c = celsFromMazedata(d); celCache.set(d, c); }
  return c;
}

/** the 3D view's colour indices (176 x 112) into the view window of the drawing BitMap */
export function drawViewPixels(screen: W6Screen, px: Uint8Array): void {
  for (let p = 0; p < 4; p++) for (let y = 0; y < 112; y++) for (let xb = 0; xb < 22; xb++) {
    let v = 0;
    for (let b = 0; b < 8; b++) if ((px[y * 176 + xb * 8 + b]! >> p) & 1) v |= 0x80 >> b;
    screen.draw[p * PLANE + (32 + y) * 40 + 9 + xb] = v;
  }
  screen.uncover(72, 32, 176, 112);
}

/** how the chest screen is shown: where the replay stops (chest-view.ts) and the 3D view behind the chest; the view is also WIZARD EYE's background */
export interface ChestShow { preview?: ChestPreview; view?: Uint8Array | null }

/** the cells of `win` no higher window covers, as pixel rectangles (one per 8 x 8 cell) */
export function shownCells(screen: W6Screen, win: W6Win): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let y = win.y; y < win.y + win.h; y++) for (let x = win.x; x < win.x + win.w; x++) if (screen.owns(win, x, y)) out.push({ x: 8 * x, y: 8 * y });
  return out;
}

/** LAB_054D on a built screen: the six effect pieces into the drawing BitMap, the top window presented. `toggle` = A4-11736 (the animation frame, 0 / 1).
 * The game only runs it from its wait loops, where nothing covers the strip; the shell also rebuilds the screen under the character sheet, so the cells a
 * higher window owns keep that window's picture (false when the strip is covered entirely) */
export function drawTop(st: W6State, pic: { screen: W6Screen; windows: W6PlayWindows }, toggle: number): boolean {
  const cels = celsOf(st);
  if (!cels) return false;
  const t = topInputs(st), { screen } = pic, win = pic.windows.top;
  const shown = shownCells(screen, win).length;
  if (!shown) return false;
  const before = shown < win.w * win.h ? screen.disp.slice() : null;
  topStrip(screen, win, cels, t.eff, toggle, t.facing, t.k18308);
  if (before) {
    const plane = screen.disp.length / 4;
    for (let y = win.y; y < win.y + win.h; y++) for (let x = win.x; x < win.x + win.w; x++) {
      if (screen.owns(win, x, y)) continue;
      for (let p = 0; p < 4; p++) for (let r = 8 * y; r < 8 * y + 8; r++) { const o = p * plane + r * 40 + x; screen.disp[o] = before[o]!; }
    }
  }
  return true;
}

/**
 * null when the user's files lack the fonts / portraits. In combat the screen is the exploration screen the fight started from with the combat
 * windows over it (combat-screen.ts: LAB_0AB5's windows; once `round` the round start of LAB_0C9F with the group list, and the allies' shrunken view,
 * then the party's order menu LAB_0C05 (combat-menu.ts) with its spell / item picks (combat-picks.ts) replayed to its current wait, plus `blinks` blink
 * frames). The group list's able counts and the menu's writes go
 * to a layer over the engine's memory, never to the engine state. In a meeting, `npcStop` stops the replay at that timed scene call (npc-view.ts).
 */
export function playScreenOf(st: W6State, sidestep = false, draw?: Uint8Array, toggle = 0, round = true, blinks = 0, npcStop?: number, chestShow?: ChestShow): W6ScreenPicture | null {
  const f = st.world.screenFiles;
  if (!f) return null;
  const m = st.m, n = Math.max(0, Math.min(6, m.s16(G(-15306))));
  const party = Array.from({ length: n }, (_, i) => {
    const rec = new Uint8Array(0x1b0), b = G(-17922) + i * 0x1b0;
    for (let k = 0; k < 0x1b0; k++) rec[k] = m.u8(b + k);
    return { rec, pos: m.s16(G(-15318) + 2 * i) };
  });
  // the engine's template party (no formation written) stands in positions 0..n-1 (engine choice; the game's LAB_037C gives the first free position)
  if (new Set(party.map(p => p.pos)).size !== party.length || party.some(p => p.pos < 0 || p.pos > 5)) party.forEach((p, i) => { p.pos = i; });
  const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(G(-30602) + 2 * k)));
  const explore = st.mode === 'explore' || st.mode === 'npc' || st.mode === 'camp' || st.mode === 'options' || st.mode === 'levelup' || st.mode === 'chest' || st.mode === 'puzzle' || st.mode === 'fountain', fight = st.mode === 'combat';
  const msg = (id: number) => st.world.msg?.(id);
  const fonts = new W6Fonts({ wfont: f.wfont });
  const { screen, windows } = renderPlayScreen({ fonts, wport: f.wport, party, tables, msg, explore: explore || fight, draw });
  // the party menu or the roster menu (party-run.ts): LAB_043B / LAB_1285 replayed with the player's inputs so far, on this screen. The portraits go into the screen's own fonts (`renderPlayScreen` works on a copy)
  if (st.mode === 'create' && st.pm) {
    let partyWait: PartyWait | null = null, party: PmCtx | undefined, partyReview = false;
    const moves = st.pm.screen === 'menu';   // only the party menu has a moving picture
    try { const r = partyRun(st, st.pm, { screen, windows, fonts: screen.fonts }); partyWait = r.wait; if (moves) party = r.ctx; partyReview = r.review; } catch { /* the engine refused that input */ }
    return { screen, windows, indices: screen.indices(), partyWait, partyReview, ...(party ? { party } : {}) };
  }
  if (explore && sidestep && windows.cmd) commandIcons(screen, windows.cmd, true);
  let combat: W6CombatWindows | undefined, menuWait: MenuWait | null = null;
  if (fight) {
    const om = new MenuBytes(m);
    combat = combatOpen(screen, windows);
    if (round) {
      roundOpen(screen, windows, combat, om, A4, msg);
      if (haveAllies(om, A4)) allyShrink(screen, windows, combat, om, A4, msg);
      // the party's order menu (LAB_0C05) replayed with the player's inputs so far to its current wait, on this screen
      // `blinks`: blink frames after the inputs (LAB_0AFA in the spell pick's waits; display only)
      if (st.fight) { try { menuWait = runMenu(m, st.fight.menu ?? menuOpenInfo(st), msg, { screen, windows, combat }, om, { item: menuItem(st), ticks: blinks }).wait; } catch { /* a hang of the game's (LAB_0B5C): the engine refuses that input */ } }
    }
    screen.flush();
  }
  // an NPC meeting (npc-run.ts): LAB_1A1F's windows and the meeting replayed with the player's inputs so far, on this screen
  let npcWait: NpcWait | null = null, npcMem: MenuBytes | undefined;
  if (st.mode === 'npc' && st.npc) {
    // `npcStop`: the replay stops at that timed scene call (the shell is playing a pause or a slide: the display as it stands, no flush)
    let stopped = false;
    try { npcWait = runNpc(m, st.npc, npcDeps(st), { screen, windows }, mem => { npcMem = mem; return npcStop === undefined ? {} : stopHooks(npcStop); }).wait; } catch (e) { stopped = e === NPC_STOP; /* else the engine refused that input */ }
    if (!stopped) screen.flush();
  }
  // SPELL / USE outside combat (camp-run.ts): LAB_1DA6 replayed with the player's inputs so far, on this screen
  let campWait: CampWait | null = null;
  if (st.mode === 'camp' && st.camp) {
    try { const px = chestShow?.view; campWait = runCamp(m, st.camp, { ...campDeps(st), picFile: npcDeps(st).picFile }, { screen, windows }, px ? () => drawViewPixels(screen, px) : undefined).wait; } catch { /* the engine refused that input */ }
    screen.flush();
  }
  // an in-game puzzle (puzzle-run.ts): LAB_0674 / LAB_068C replayed with the player's inputs so far, on this screen
  let puzzleWait: PuzzleWait | null = null;
  if (st.mode === 'puzzle' && st.puzzle) {
    try { puzzleWait = runPuzzle(m, st.puzzle, msg, { screen, windows }).wait; } catch { /* the engine refused that input */ }
    screen.flush();
  }
  // a fountain: its member pick (LAB_0768) replayed with the player's inputs so far, on this screen
  if (st.mode === 'fountain' && st.fountain) { try { runFountainPick(st, st.fountain.pick ?? { inputs: [], mouse: st.mouse ?? 1 }, { screen, windows }); } catch { /* the engine refused that input */ } screen.flush(); }
  // the chest screen (chest-run.ts): LAB_1D5C replayed with the player's inputs so far, on this screen (the game presents its own picture: no flush)
  let chestWait: ChestWait | null = null, chestMem: ChestRun['mem'] | undefined;
  if (st.mode === 'chest' && st.chest) {
    const px = chestShow?.view;
    try { ({ wait: chestWait, mem: chestMem } = runChest(m, st.chest.screen, chestDeps(st), { screen, windows }, chestShow?.preview, px ? () => drawViewPixels(screen, px) : undefined)); } catch { /* the engine refused that input */ }
  }
  // the options menu (options-run.ts): LAB_0898 replayed with the player's inputs so far, on this screen
  let optWait: OptWait | SheetWait | null = null;
  let rest: RestLive | undefined;
  if (st.mode === 'options' && st.opts) {
    try { ({ wait: optWait, rest } = runOptions(m, st.opts, optDeps(st), { screen, windows })); } catch { /* the engine refused that input */ }
    screen.flush();
  }
  // the level-up screens (LAB_1705) replayed with the player's inputs so far, on this screen
  let levelWait: SheetWait | null = null;
  const deps = st.mode === 'levelup' && st.lvl ? levelDeps(st) : null;
  if (deps) {
    try { levelWait = runLevelUp(m, st.lvl!, deps, { screen, windows }).wait; } catch { /* the engine refused that input */ }
    screen.flush();
  }
  if (st.mode !== 'create') drawTop(st, { screen, windows }, toggle);
  return { screen, windows, indices: screen.indices(), ...(combat ? { combat, menuWait } : {}), ...(st.mode === 'npc' ? { npcWait, npcMem } : {}), ...(st.mode === 'camp' ? { campWait } : {}), ...(st.mode === 'chest' ? { chestWait, chestMem } : {}), ...(st.mode === 'puzzle' ? { puzzleWait } : {}), ...(st.mode === 'options' ? { optWait, rest } : {}), ...(st.mode === 'levelup' ? { levelWait } : {}) };
}
