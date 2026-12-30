/**
 * Wizardry 6's in-shell 3D view: the walker's `Wizardry6View` (the Amiga renderer ported from LAB_0554, `tools/walker/games.ts`) driven from the engine each frame: the
 * pose, the planes rebuilt from the maze block in memory (`viewPlanes`: walls, gates and features the entity handlers changed), the torch frame `-11736` (flipped by the
 * exploration wait loop LAB_0798 every tenth iteration and right after a move or turn) and the door-opening frames `-11728` 1, 2 at the pose before a step through a closed
 * door (TryMove CODE+0x11740-0x11772: 200 ms each). Game-rules 21. Imported lazily by the entry's `viewFactory`. The loader below is the walker page's `loadWizardry6`
 * (tools/walker/walker.ts) for a given level, without the page's DOM; same files, same construction.
 */
import { PieceBank, DEFAULT_BINDINGS, parseRampPalette, FlatGridLevel, type Pose, type RampPaletteFile } from '@seer-project/dungeon';
import { validateDungeonLevelFile, validateSlotTableFile } from '@seer-project/dungeon/schema';
import type { AtlasMeta } from '@seer-project/core';
import { Wizardry6View, type GameView } from '../../walker/games';
import { fetchJSON, tryFetchJSON, decodePNGToRGBA, loadBank } from '../../walker/bc-loader';
import { shellKeys } from './shell-entry';
import { createWalkerSurface } from '../../remake/walker-surface';
import { idleTick, doorOpening, type DoorStep } from '../party-menu';
import { AMBIENT, type RestStep } from '../rest-screen';
import type { RestLive } from './options-run';
import type { W6ScreenPicture } from './screen-view';
import type { W6Screen } from '../screen';
import { W6TriggerState, type W6LevelLinks } from '../movement';
import type { CellPlanes } from '../evaluate-cell';
import type { ViewContext } from '../../remake/registry';
import type { W6OriginalSurface } from './enhanced-view';
import { W6Engine, npcDeps, rosterToKeep, viewPlanes, takeRoundSnapshot, type ViewShot, type W6Cmd, type W6State, type W6View } from './engine';
import { DELAY_STEP_MS } from '../sound-calls';
import { MENU_KEYS } from './menu';
import { screenKey, playScreenOf, drawTop, shownCells, topInputs } from './screen-view';
import { W6MessageLayer, type W6Live } from './msg-layer';
import { stripMessage } from '../msgwin';
import type { W6Event } from './engine';
import { exploreRegionAt, SCREEN_PALETTE } from '../screen';
import { W6CombatScene, VIEW_RECT, FRAME_MS } from './combat-view';
import { recordRound, type RoundFrame } from './round-view';
import { loadW7Walls, type W7Walls } from './w7-walls';
import { MonsterArt, checkIndex, layerOf, paintLayer, type ArtLayer } from './monster-art';
import { SnesWalls, wallPalettes } from './snes-walls';
import { extractPoolIndices, type LevelPalettesFile, type MazeWindowsFile, type Palette16, type ViewPiecesFile } from '../snes/view-model';
import { W6ChestScene, type ChestReplay } from './chest-view';
import { W6NpcScene, MeetingQueue, meetingEnd, npcTimeline, type NpcReplay } from './npc-view';
import { W6SoundPlayer, sec9Files, DOOR_SOUNDS } from './sound';
import { A4 } from './image';

/** TryMove's door opening (CODE+0x11740-0x11772): frame 1, `LAB_005E(2)` = 2 x 10 x 10 ms, frame 2, the same delay, then the step (code; the timer requests' latency is hyp) */
const DOOR_FRAME_MS = 200;
/** the events after which the exploration loop's tick counter -11722 restarts (cleared at CODE+0x1409a / 0x140b4 before the move and turn arms; other arms hyp) */
const TICK_RESET: ReadonlySet<string> = new Set(['step', 'turn', 'bump', 'locked', 'bounce', 'door-open']);

/** the spell pick's blink LAB_0AFA: once per two animation cycles of the wait loop (game-rules 19.1; the rate is hyp, as FRAME_MS) */
const BLINK_MS = 2 * FRAME_MS;

/** a full-screen .EGA picture: 4 planes of 0x2000 bytes, 40 bytes a row (decode-ega-screen.ts) */
function showPicture(g: CanvasRenderingContext2D, b: Uint8Array): void {
  const im = g.createImageData(320, 200);
  for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) {
    const o = y * 40 + (x >> 3), k = 7 - (x & 7);
    let v = 0;
    for (let p = 0; p < 4; p++) v |= ((b[p * 0x2000 + o]! >> k) & 1) << p;
    const c = SCREEN_PALETTE[v]!, i = 4 * (y * 320 + x);
    im.data[i] = c.r; im.data[i + 1] = c.g; im.data[i + 2] = c.b; im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
}

/** the keys the title takes (all of them, whatever the game waits for: the shell has no key map to fall back on); the rest are the browser's */
const GAME_KEYS = /^(Key[A-Z]|Digit\d|Numpad.*|Arrow.*|Enter|Escape|Backspace|Space|Minus|Equal|Quote|Comma|Period|Slash|Semicolon|Backslash|Bracket.*|Backquote|IntlBackslash)$/;
/** the keys whose auto-repeat counts */
const REPEATS = /^(Arrow.*|Key[WASDQE])$/;
const BLINKING: ReadonlySet<string> = new Set(['realm', 'list', 'power']);

/** the walker's 3D view (RGBA) as screen palette indices, for the drawing BitMap (the walker draws with the same 16 colours, palettes/mazedata.json) */
function viewIndices(c: HTMLCanvasElement): Uint8Array | null {
  const g = c.getContext('2d');
  if (!g) return null;
  const R = VIEW_RECT, img = g.getImageData(R.x, R.y, R.w, R.h).data, out = new Uint8Array(R.w * R.h);
  const exact = new Map(SCREEN_PALETTE.map((c, i) => [(c.r << 16) | (c.g << 8) | c.b, i]));
  for (let i = 0; i < out.length; i++) {
    const r = img[4 * i]!, gg = img[4 * i + 1]!, b = img[4 * i + 2]!;
    let k = exact.get((r << 16) | (gg << 8) | b);
    if (k === undefined) { let best = 1e9; SCREEN_PALETTE.forEach((c, j) => { const d = (c.r - r) ** 2 + (c.g - gg) ** 2 + (c.b - b) ** 2; if (d < best) { best = d; k = j; } }); }
    out[i] = k!;
  }
  return out;
}

export async function loadW6WalkerView(assetBase: string, levelId: number, pose: Pose): Promise<GameView> {
  const rawLevel = await fetchJSON<unknown>(`${assetBase}/dungeon/level${String(levelId).padStart(2, '0')}.json`);
  const levelFile = validateDungeonLevelFile(rawLevel);
  const unit = levelFile.units[0]!;
  const origin = (rawLevel as { origin?: { x: number; y: number } }).origin ?? { x: 0, y: 0 };
  const w6 = (rawLevel as { w6?: { links?: W6LevelLinks } }).w6;
  const planes: CellPlanes = {
    width: levelFile.cellSpace.kind === 'flat' ? levelFile.cellSpace.width : 16, height: levelFile.cellSpace.kind === 'flat' ? levelFile.cellSpace.height : 16,
    wallA: unit.planes.wallA, wallB: unit.planes.wallB, feature: unit.planes.feature, orient: unit.planes.orient, flagP: unit.planes.flagP, flagQ: unit.planes.flagQ, region: unit.planes.region, level: levelId,
  };
  const slots = validateSlotTableFile(await fetchJSON<unknown>(`${assetBase}/dungeon/slots.json`));
  const bankRef = slots.banks[0]!;
  const [atlas, indexImg, maskImg, paletteFile] = await Promise.all([
    tryFetchJSON<AtlasMeta>(`${assetBase}/${bankRef.atlas}`),
    decodePNGToRGBA(`${assetBase}/${bankRef.image}`),
    decodePNGToRGBA(`${assetBase}/${bankRef.image.replace('.png', '-mask.png')}`),
    tryFetchJSON<RampPaletteFile>(`${assetBase}/${bankRef.palette ?? 'palettes/mazedata.json'}`),
  ]);
  if (!atlas || !indexImg || !maskImg || !paletteFile) throw new Error(`wizardry6: missing indexed atlas/palette under ${assetBase} (npm run w6:atlas && npm run w6:slots)`);
  const palette = parseRampPalette(paletteFile);
  const bank = PieceBank.fromIndexedRGBA(indexImg.rgba, maskImg.rgba, indexImg.width, indexImg.height, atlas, palette);
  const level = new FlatGridLevel(levelFile, unit);
  const automapBank = await loadBank('/assets/blackcrypt/amiga', 'sprites/automap.json', 'sprites/automap.png');
  return new Wizardry6View({
    planes, slots, bank, palette, bindings: DEFAULT_BINDINGS, levelId, levelLabel: `Level ${String(levelId).padStart(2, '0')}`,
    startPose: { ...pose, level: levelId },
    level, automapBank, origin, links: w6?.links, triggers: new W6TriggerState(),
  });
}

/** the door opening's pacing (hyp: the game's frames take as long as their drawing and sound) */
const DOORS_FRAME_MS = 120, DOORS_TEXT_MS = 1500;
/** a pass of the game's wait loops: two 10 ms timer requests (game-rules 16) */
const TICK_MS = 20;
/** one pass of the rest screen's wait loop (hyp: the game runs it as fast as the machine does) */
const REST_PASS_MS = 10;

function show(g: CanvasRenderingContext2D, screen: W6Screen, layer?: ArtLayer | null, walls: Uint32Array | null = null): void {
  const idx = screen.indices(), frame = g.createImageData(320, 200);
  for (let i = 0; i < 320 * 200; i++) { const c = SCREEN_PALETTE[idx[i]!]!; frame.data[4 * i] = c.r; frame.data[4 * i + 1] = c.g; frame.data[4 * i + 2] = c.b; frame.data[4 * i + 3] = 255; }
  if (layer) paintLayer(layer, idx, frame.data, walls);
  g.putImageData(frame, 0, 0);
}

export function createW6View(ctx: ViewContext): Promise<W6OriginalSurface> {
  // the door opening in progress: the pose before the step and the time into it (view only; the engine has already moved)
  let doorAnim: { pose: Pose; ms: number } | null = null;
  const held: W6Event[] = [];
  // a step's cell scan playing: what its handlers show, in order (the view after each move of the party or change of a wall, their timed waits, the message
  // boxes); the engine is already past it, so what follows waits and the view shows `shot`
  const seq: W6Event[] = [];
  let shot: ViewShot | null = null, seqWait = 0;
  // the view an ended meeting was held in, while its last command still plays (its script may have put the party elsewhere)
  let npcShot: ViewShot | null = null;
  const scanning = () => seq.length > 0 || seqWait > 0;
  const poseOf = (v: W6View): Pose => { const p = doorAnim ? doorAnim.pose : (shot ?? npcShot)?.pose ?? v.pose; return { level: p.level, x: p.x, y: p.y, facing: p.facing as 0 | 1 | 2 | 3 }; };
  const doorFrame = (): number => (doorAnim ? (doorAnim.ms < DOOR_FRAME_MS ? 1 : 2) : 0);
  // the walker draws the 3D view on its own canvas; the shell's canvas shows the game's play screen (screen.ts) with the view in its window. Without the user's
  // WFONT / WPORT files the walker's picture is shown as before.
  const doc = ctx.canvas.ownerDocument;
  const off = doc.createElement('canvas');
  const inner: ViewContext = { ...ctx, canvas: off };
  // the party menu's screen (kept for the door opening after it), its frame clock, and the doors playing
  let menu: { key: string; pic: W6ScreenPicture } | null = null, menuMs = 0;
  let doors: { steps: Generator<DoorStep, void, void>; left: number; pic: W6ScreenPicture } | null = null;
  let sidestep = false, lastKey = '', frame: ImageData | null = null, live: W6Live | null = null, drawn = -1, toggle = 0, lastTick = 0;
  // the blink in the spell pick's waits: frames counted since the menu's last input (display only, never sent to the engine)
  let blinkN = 0, blinkAcc = 0, blinkSig = '', blinkOn = false;
  // in a fight: the monsters in the view window (combat-view.ts), on a layer over the engine state; dropped when the fight ends
  let scene: W6CombatScene | null = null;
  // the SNES version's monsters and walls (monster-art.ts, snes-walls.ts; remake addition, off by default): the user's own extracted pictures, fetched when wanted
  const snesBase = ctx.assetBase.replace(/\/amiga$/, '/snes'), artBase = `${snesBase}/monsters`;
  const art = new MonsterArt(null, async r => {
    const p = await decodePNGToRGBA(`${artBase}/${r}.png`);
    return p ? { width: p.width, height: p.height, px: Uint8Array.from({ length: p.width * p.height }, (_, i) => p.rgba[4 * i]!) } : null;
  });
  let artIds = '', walls: SnesWalls | null = null;
  // Wizardry 7's walls instead (w7-walls.ts; F7; remake addition, off by default), over whichever walls F8 picks
  let w7: W7Walls | null = null, w7On = false;
  const loadWalls = async (): Promise<SnesWalls | null> => {
    const [windows, pieces, palettes] = await Promise.all([tryFetchJSON<MazeWindowsFile>(`${snesBase}/dungeon/maze-windows.json`), tryFetchJSON<ViewPiecesFile>(`${snesBase}/dungeon/view-pieces.json`), tryFetchJSON<LevelPalettesFile>(`${snesBase}/dungeon/level-palettes.json`)]);
    if (!windows || !pieces || !palettes) return null;
    const [img, ...cols] = await Promise.all([decodePNGToRGBA(`${snesBase}/dungeon/${pieces.poolAtlas}`), ...wallPalettes(palettes).map(async (n): Promise<[number, Palette16 | undefined]> => [n, (await tryFetchJSON<{ colors: Palette16 }>(`${snesBase}/palettes/dungeon-region-${n}.json`))?.colors])]);
    if (!img) return null;
    return new SnesWalls({ windows, pieces, palettes, colours: new Map(cols.filter((c): c is [number, Palette16] => !!c[1])), pool: extractPoolIndices(img.rgba, img.width, img.height), poolW: img.width });
  };
  /** the SNES walls for what the 3D view shows now (the same pose and live maze the Amiga view is drawn from); null = the Amiga's */
  const wallsNow = (): Uint32Array | null => {
    if (!(w7On && w7) && !(walls && art.on)) return null;
    const st = ctx.state() as W6State, seen = shot ?? npcShot;
    if (st.mode === 'create' || !st.pose) return null;
    const p = doorAnim ? doorAnim.pose : seen?.pose ?? st.pose, lv = seen ? seen.pose.level : st.pose.level, origin = st.world.levels[lv]?.origin;
    if (p.level !== lv || !origin) return null;
    const pose = { level: lv, x: p.x + origin.x, y: p.y + origin.y, facing: p.facing, planes: seen ? seen.planes() : viewPlanes(st), origin };
    return (w7On ? w7?.picture(pose) : null) ?? (art.on ? walls?.picture(pose) : null) ?? null;
  };
  const setArt = async (on: boolean, tell = true): Promise<void> => {
    if (on && !art.index) { const [ix, w] = await Promise.all([tryFetchJSON<unknown>(`${artBase}/index.json`), loadWalls().catch(() => null)]); art.index = checkIndex(ix); walls = w; }
    art.on = on && !!art.index; artIds = ''; drawn = -1;
    if (!tell) return;
    if (on && !art.index) { ctx.setStatus('SNES art: no pictures yet (npm run w6:snes:monsters)'); return; }
    ctx.store?.set('art', on ? 'snes' : 'amiga');
    ctx.setStatus(on ? `SNES art${walls ? '' : ' (monsters only: npm run w6:snes:view, w6:snes:windows)'} (F8: Amiga)` : 'Amiga art (F8: SNES)');
  };
  const setW7 = async (on: boolean, tell = true): Promise<void> => {
    const base = ctx.assetBase.replace(/wizardry6\/amiga$/, 'wizardry7/pc');
    if (on && !w7) w7 = await loadW7Walls(async path => { const r = await fetch(`${base}/${path}`).catch(() => null); return r?.ok ? new Uint8Array(await r.arrayBuffer()) : null; });
    w7On = on && !!w7; drawn = -1;
    if (!tell) return;
    if (on && !w7) { ctx.setStatus('Wizardry 7 walls: no pictures yet (npx tsx tools/wizardry7/export-data.ts)'); return; }
    ctx.store?.set('walls', on ? 'w7' : 'own');
    ctx.setStatus(on ? 'Wizardry 7 walls (F7: off)' : 'Wizardry 7 walls off (F7)');
  };
  if ((new URLSearchParams(globalThis.location?.search ?? '').get('w6walls') ?? ctx.store?.get('walls')) === 'w7') void setW7(true, false);
  const wanted = new URLSearchParams(globalThis.location?.search ?? '').get('w6art') ?? ctx.store?.get('art');
  if (wanted === 'snes') void setArt(true, false);
  // a resolved round playing on the combat screen (round-view.ts, game-rules 46): its pictures by scene step, from `t0` on the shell's clock. The engine is
  // already past it, so what follows (the next round's menu, the treasure) waits, and input only ends the delay under way
  let roundWalls: Uint32Array | null = null;
  let playing: { frames: RoundFrame[]; steps: number; t0: number; at: number } | null = null;
  // in an NPC meeting: its picture, slides and pauses (npc-view.ts), on its own layer; kept after the meeting ends until its last command has played
  let npc: W6NpcScene | null = null, npcSig = '', npcMem: typeof chestMem = null;
  const meetings = new MeetingQueue<W6Event>();
  let chest: W6ChestScene | null = null, chestMem: { u8(a: number): number; u16(a: number): number; u32(a: number): number } | null = null;
  // WIZARD EYE's map is on screen (wizard-eye.ts): it lies on the 3D view, so the view window is the drawing BitMap's and is drawn again with each torch frame
  let eye = false;
  const chestHeld: W6Event[] = [];
  // the engine's text events through the game's printers (msg-layer.ts / msgwin.ts) on the live screen
  const layer = new W6MessageLayer();
  // the game's sound player (sound.ts, harness-verified) on the shell's audio service, from the user's SOUND<NN>.SND and scenario.dbs section 9 (remake/sound.ts);
  // without the files it stays null and the game is silent. Volume and mute are the shell's.
  const st00 = ctx.state() as W6State;
  const player = st00.world.sounds ? new W6SoundPlayer(sec9Files(st00.world.scenario, n => st00.world.sounds?.get(n)), ctx.audio ?? null).init() : null;
  const sound = (n: number) => { if (player) { player.setMode((ctx.state() as W6State).m.u8(A4 - 29902)); player.play(n); } };
  // the configuration (LAB_082B): the game writes A4-29902..-29897 back to its scenario header; the remake keeps them in the shell's title store
  const stored = ctx.store?.get('config');
  if (stored && /^[0-9a-f]{12}$/.test(stored)) {
    const bytes = Array.from({ length: 6 }, (_, k) => parseInt(stored.slice(2 * k, 2 * k + 2), 16));
    if (bytes.some((b, k) => b !== st00.m.u8(A4 - 29902 + k))) ctx.command({ kind: 'config', bytes });
  }
  // the game's saved game (SAVEGAME.DBS, game-rules 38): kept in the shell's title store beside the configuration, so that the party menu's resume finds it
  // in a new session; the user's files are never written
  const disk = ctx.store?.get('savegame');
  if (disk && disk !== st00.disk) ctx.command({ kind: 'disk', data: disk });
  // the roster file (PCFILE.DBS) likewise: every character made or changed goes there, and a new game starts with them
  const kept = ctx.store?.get('roster');
  if (kept) ctx.command({ kind: 'roster', data: kept });
  // the lost party's picture (LAB_031D: GRAVEYRD.EGA, sound 14, then a key or a click); up once the messages of the death have been read
  let grave = false;
  layer.onSound = x => (x.kind === 'load' ? player?.load(x.n) : sound(x.n));
  // the round's sounds (game-rules 28, 45): each at its `atMs` after the round's command, the time the game's delays before it take; the shell's clock
  let clock = 0;
  const queued: { n: number; at: number; sample?: true }[] = [];
  let delays: [number, number][] = [];   // the round's delays, on the same clock
  /** what is left of a round whose time was not waited for: its sounds are dropped, a fight's next sample is still loaded */
  const cutRound = () => { for (const q of queued.splice(0)) if (q.sample) player?.load(q.n); delays = []; playing = null; };
  /** a click or Return ends the delay under way (LAB_0E21's key and mouse tests): what follows comes that much earlier */
  const hurry = () => {
    // the fight is over and its round has been shown: the treasure lines are up at once here (engine choice), so the first input drops what is left of it
    if ((ctx.state() as W6State).mode !== 'combat' && !playing) { cutRound(); return; }
    const d = delays.find(([a, b]) => a <= clock && clock < b);
    if (!d) return;
    const cut = d[1] - clock;
    for (const q of queued) q.at = Math.max(clock, q.at - cut);
    if (playing) playing.t0 -= cut;
    delays = delays.filter(x => x !== d).map(([a, b]) => (a >= d[1] ? [a - cut, b - cut] : [a, b]));
  };
  layer.sampleSlot = () => player?.dev.sample ?? -1;
  // the live inputs of the view renderer (game-rules 21.1): the maze block in memory for the level shown, the torch and door frames
  const attach = (gv: GameView) => (gv instanceof Wizardry6View ? () => {
    const st = ctx.state() as W6State;
    const seen = shot ?? npcShot, lv = seen ? seen.pose.level : st.pose?.level;
    gv.setLive({ planes: lv === gv.levelId && st.mode !== 'create' ? (seen ? seen.planes() : viewPlanes(st)) : undefined, torchFrame: toggle, doorFrame: doorFrame() });
  } : undefined);
  // the game's screens of a new game: the party menu, the roster menu and the creation screens (game-rules 35-37)
  const atMenu = (st: W6State) => st.mode === 'create' && !!st.pm && !!st.world.screenFiles;
  // the karma roll (LAB_11B8) runs while its wait is on screen: the passes run so far, sent with the input that stops it
  let karma: { key: string; polls: number } | null = null;
  const polls = () => (karma ? { polls: karma.polls } : {});
  // the rest screen (LAB_0808, game-rules 39): the menu waits while its passes are played here; the pass it was ended at goes to the engine
  let resting: { run: RestLive; next: IteratorResult<RestStep, number>; n: number; ms: number; heard: number } | null = null;
  const restAdvance = (ms: number) => {
    const r = resting!;
    r.ms = Math.min(r.ms + ms, 200);
    let moved = false;
    while (r.ms >= REST_PASS_MS && !r.next.done) {
      r.ms -= REST_PASS_MS;
      r.next = r.run.steps.next(false);
      r.n++; moved = true;
    }
    for (; r.heard < r.run.fx.length; r.heard++) {
      const [name, hex] = r.run.fx[r.heard]!;
      if (name === AMBIENT || name === 'jt-32634') sound(parseInt(hex.slice(0, 4), 16));
      else if (name === 'jt-32358') { toggle ^= 1; moved = true; }
    }
    if (r.next.done) { resting = null; ctx.command({ kind: 'restEnd', at: -1 }); }
    return moved;
  };
  /** the player ends the rest: Return at the pending step, a click at the next wait-loop pass */
  const restStop = (click: boolean) => {
    const r = resting!;
    if (r.next.done) return;
    resting = null;
    ctx.command({ kind: 'restEnd', at: r.n + (click && r.next.value.kind === 'poll' ? 1 : 0) });
  };
  return createWalkerSurface(inner, poseOf(W6Engine.view(ctx.state() as W6State)), { poseOf, load: (level, pose) => loadW6WalkerView(ctx.assetBase, level, pose), attach }).then(surface => {
    const g = ctx.canvas.getContext('2d')!;
    const walkerRender = surface.render.bind(surface);
    // the walker's picture in the view window's cells: only those no higher window covers (the character sheet lies over the whole view)
    const wallCanvas = doc.createElement('canvas'), R = VIEW_RECT;
    wallCanvas.width = R.w; wallCanvas.height = R.h;
    let wallDrawn: Uint32Array | null = null;
    const pasteView = () => {
      if (!live) return;
      const px = wallsNow();
      if (px && px !== wallDrawn) { const wg = wallCanvas.getContext('2d')!, im = wg.createImageData(R.w, R.h); px.forEach((v, i) => { im.data[4 * i] = v & 255; im.data[4 * i + 1] = (v >> 8) & 255; im.data[4 * i + 2] = (v >> 16) & 255; im.data[4 * i + 3] = 255; }); wg.putImageData(im, 0, 0); wallDrawn = px; }
      for (const c of shownCells(live.screen, live.windows.view)) if (px) g.drawImage(wallCanvas, c.x - R.x, c.y - R.y, 8, 8, c.x, c.y, 8, 8); else g.drawImage(off, c.x, c.y, 8, 8, c.x, c.y, 8, 8);
    };
    let framed: Uint32Array | null = null;
    /** the live screen to the canvas */
    const present = () => {
      const behind = (scene || npc || chest) && !eye ? wallsNow() : null;
      if (layer.version !== drawn || !frame || framed !== behind) {
        drawn = layer.version; framed = behind;
        const idx = live!.screen.indices();
        frame = g.createImageData(320, 200);
        for (let i = 0; i < 320 * 200; i++) { const c = SCREEN_PALETTE[idx[i]!]!; frame.data[4 * i] = c.r; frame.data[4 * i + 1] = c.g; frame.data[4 * i + 2] = c.b; frame.data[4 * i + 3] = 255; }
        if (behind || (scene && art.shown)) paintLayer(layerOf(scene ? art : null, live!.screen, live!.windows.view), idx, frame.data, behind);
      }
      g.putImageData(frame, 0, 0);
    };
    surface.render = (view, fr) => {
      const st0 = ctx.state() as W6State;
      // the door opening: frames 1 and 2 at the pose before the step, then the engine's pose. The game is inside TryMove meanwhile, so the screen and
      // the command's other events (the step's messages, a fight) wait for its end
      if (doorAnim) { doorAnim.ms += fr.dtMs; if (doorAnim.ms >= 2 * DOOR_FRAME_MS) doorAnim = null; }
      for (const e of fr.events as readonly W6Event[]) if (e.what === 'door-open' && e.from) {
        const f = e.from as Pose; doorAnim = { pose: { level: f.level, x: f.x, y: f.y, facing: f.facing as 0 | 1 | 2 | 3 }, ms: 0 };
        for (const n of DOOR_SOUNDS) sound(n);   // TryMove: sound 4, frame 1, sound 13 (their waits are the records' flag bit 0)
      }
      for (const e of fr.events as readonly W6Event[]) if (e.what === 'options-done' && e.wrote && Array.isArray(e.config)) ctx.store?.set('config', (e.config as number[]).map(b => b.toString(16).padStart(2, '0')).join(''));
      for (const e of fr.events as readonly W6Event[]) if (e.what === 'saved' && typeof e.data === 'string') ctx.store?.set('savegame', e.data);
      if ((fr.events as readonly W6Event[]).some(e => e.what === 'cg-saved' || e.what === 'roster-edit' || e.what === 'roster-delete')) ctx.store?.set('roster', rosterToKeep(st0));
      if (st0.mode !== 'over') grave = false;
      let evs = fr.events as readonly W6Event[];
      // the party leaves the menu: the doors open (LAB_036F) on the menu's screen before the dungeon is shown
      if (menu?.pic.party && evs.some(e => e.what === 'begin')) {
        doors = { steps: doorOpening(menu.pic.party), left: 0, pic: menu.pic };
        menu = null;
      }
      if (doors) {
        doors.left -= fr.dtMs;
        if (doors.left <= 0) {
          const r = doors.steps.next();
          if (r.done) doors = null;
          else if (r.value.kind === 'frame') { sound(r.value.sound); doors.left = DOORS_FRAME_MS; }
          else doors.left = r.value.kind === 'wait' ? r.value.ticks * TICK_MS : DOORS_TEXT_MS;
        }
      }
      if (doors) { held.push(...evs); walkerRender(view, fr); show(g, doors.pic.screen); return; }
      if (doorAnim) { held.push(...evs); evs = []; } else if (held.length) evs = [...held.splice(0), ...evs];
      // a meeting that ended plays out, on the view it was held in, before what came after it
      const turn = meetings.take(evs, !!npc?.ending && npc.busy(), scanning() || layer.busy());
      evs = turn.evs;
      if (turn.released && live) {
        // the party stands elsewhere: the meeting's windows are gone before anything is shown there
        npcShot = null; lastKey = '';
        const pic = playScreenOf({ ...st0, mode: 'explore', npc: null }, sidestep, undefined, toggle);
        if (pic) { live = { screen: pic.screen, windows: pic.windows }; layer.rebuilt(st0, live); layer.version++; }
      }
      const last = evs.find(meetingEnd);
      if (last) npcShot = (last.replay as NpcReplay).shot ?? null;
      // a scan that shows something: its events one after the other; the rest of the command waits behind them
      if (scanning() || shot || evs.some(e => e.what === 'view')) {   // also once more after a box that came last, to give the view back
        seq.push(...evs);
        const out: W6Event[] = [];
        evs = out;
        if (!live) { out.push(...seq.splice(0).filter(e => e.what !== 'view' && e.what !== 'wait')); seqWait = 0; }   // no picture yet (a view made just now)
        else {
          if (!layer.busy()) seqWait = Math.max(0, seqWait - fr.dtMs);
          let box = false;
          while (seq.length && seqWait <= 0 && !box && !layer.busy()) {
            const e = seq.shift()!;
            if (e.what === 'view') shot = e.shot as ViewShot;
            else if (e.what === 'wait') seqWait = Number(e.units) * 5 * TICK_MS;   // LAB_0784
            else { out.push(e); box = e.what === 'message' && e.routine === 'box'; }
          }
          if (scanning() || box || layer.busy()) {
            for (const e of out) if (e.what === 'sound') { if (e.sample !== undefined) player?.load(Number(e.sample)); else sound(Number(e.n)); }
            walkerRender(view, fr);
            layer.events(st0, out, live);
            layer.tick(st0, live, fr.dtMs);
            present();
            pasteView();
            return;
          }
        }
        shot = null;
        if (layer.closeWindow(live)) lastKey = '';
      }
      // the engine's sound calls (NPC, entities, traps, locks, refusals), in order; a sample event is the loader's, the sound comes later as 14
      clock += fr.dtMs;
      for (const e of evs) {
        if (e.what === 'round-clock') { cutRound(); delays = (e.delays as [number, number][]).map(([a, b]) => [clock + a, clock + b]); }   // a new round: the last one is over
        if (e.what !== 'sound' || e.routine === 'chest') continue;
        const sample = e.sample !== undefined, n = Number(sample ? e.sample : e.n);
        if (typeof e.atMs === 'number' && e.atMs > 0) queued.push({ n, at: clock + e.atMs, ...(sample ? { sample } : {}) });
        else if (sample) player?.load(n);
        else sound(n);
      }
      while (queued.length && queued[0]!.at <= clock) { const q = queued.shift()!; if (q.sample) player?.load(q.n); else sound(q.n); }
      const snapshot = evs.some(e => e.what === 'round-clock') ? takeRoundSnapshot(ctx.state() as W6State) : undefined;
      if (snapshot && live) {
        const rec = recordRound(ctx.state() as W6State, snapshot, viewIndices(off), undefined, art.on ? art : null);
        roundWalls = wallsNow();
        if (rec) playing = { frames: rec.frames, steps: rec.steps, t0: clock, at: 0 };
      }
      if (playing) {
        const step = Math.floor((clock - playing.t0) / DELAY_STEP_MS);
        if (step < playing.steps && live) {
          // the step's other events wait for the round's end (the sounds above are already queued)
          held.push(...evs.filter(e => e.what !== 'round-clock' && e.what !== 'sound'));
          walkerRender(view, fr);
          while (playing.at + 1 < playing.frames.length && playing.frames[playing.at + 1]!.step <= step) playing.at++;
          live.screen.disp.set(playing.frames[playing.at]!.disp);
          show(g, live.screen, playing.frames[playing.at]!.layer, art.on || w7On ? roundWalls : null);
          return;
        }
        playing = null;
        lastKey = '';
        scene?.skipEntry((ctx.state() as W6State).fight?.round ?? 0);   // the round's own pictures showed the monsters coming in
        if (held.length) evs = [...held.splice(0), ...evs];
      }
      // a move or turn clears the loop's tick counter: its first iteration flips the torch at once (CODE+0x1409a / 0x140b4, then LAB_079B)
      for (const e of evs) if (TICK_RESET.has(e.what) && st0.mode === 'explore') { layer.ticker.tick = 0; toggle ^= 1; lastTick = 0; if (live) { drawTop(st0, live, toggle); layer.version++; } }
      walkerRender(view, fr);
      if (doorAnim) {
        if (live && frame) { g.putImageData(frame, 0, 0); if (!scene) pasteView(); } else g.drawImage(off, 0, 0);
        return;
      }
      const st = ctx.state() as W6State;
      if (atMenu(st)) {
        const key = screenKey(st, false);
        if (!menu || menu.key !== key) {
          const pic = playScreenOf(st, false);
          menu = pic ? { key, pic } : null;
        }
        // resume without a saved game: the game's line on row 18 of the menu's screen
        if (menu) for (const e of evs) if (e.what === 'message' && e.routine === 'strip') stripMessage(menu.pic.screen, menu.pic.windows, Number(e.id), id => st.world.msg?.(id));
        if (menu) {
          lastKey = ''; live = null; scene = null;
          // the game's wait loops: one pass every 20 ms, a new picture frame every tenth; under REVIEW the sheet covers the picture
          menuMs = Math.min(menuMs + fr.dtMs, 200);
          const roll = menu.pic.partyWait && 'spin' in menu.pic.partyWait ? menu.pic.partyWait.spin : undefined;
          if (roll && karma?.key !== menu.key) karma = { key: menu.key, polls: 0 };
          else if (!roll) karma = null;
          while (menuMs >= TICK_MS) {
            menuMs -= TICK_MS;
            // one pass of the roll every 20 ms (hyp: the game runs it as fast as the machine does)
            if (roll) { roll(); karma!.polls++; } else if (!menu.pic.partyReview && menu.pic.party) idleTick(menu.pic.party);
          }
          show(g, menu.pic.screen);
          return;
        }
      } else menu = null;
      if (st.mode === 'create' || !st.world.screenFiles) { lastKey = ''; live = null; g.drawImage(off, 0, 0); return; }
      // the meeting's scene: made at the meeting's start (a view made mid-meeting plays what came before at once); its calls re-read after each command
      const met = evs.some(e => e.what === 'npc'), ended = evs.find(meetingEnd);
      if (ended && (npc || met)) {
        if (!npc || npc.ending) npc = new W6NpcScene(st);
        npc.finish(st, ended.replay as NpcReplay); npcSig = '';
      }
      if (npc?.ending && !npc.busy()) npc = null;
      if (st.mode === 'npc' && st.npc && !npc?.ending && !meetings.waiting) {
        const sig = `${st.npc.rng0.join(',')}:${st.npc.inputs.length}`;
        if (!npc) { npc = new W6NpcScene(st); npc.update(st, npcTimeline(st.m, st.npc, npcDeps(st)), !met); npcSig = sig; }
        else if (sig !== npcSig) { npc.update(st, npcTimeline(st.m, st.npc, npcDeps(st))); npcSig = sig; }
      }
      if (npc && st.mode !== 'npc' && !npc.busy()) npc = null;
      if (!npc) npcShot = null;
      // the treasure module (victory lines, chest, hand-out): its pauses and the chest picture's frames (chest-view.ts); after it returns, the last pauses on the state before
      const done = evs.find(e => e.what === 'chest-done' && e.replay) as (W6Event & { replay: ChestReplay }) | undefined;
      if (done) {
        if (!chest) chest = new W6ChestScene();
        chest.onSound = sound;
        chest.finish(st, done.replay);
      } else if (st.mode === 'chest' && st.chest) {
        const fresh = !chest;
        if (!chest) chest = new W6ChestScene();
        chest.onSound = sound;
        chest.update(st, fresh && !evs.some(e => e.what === 'treasure'));
      }
      if (chest?.ending && !chest.busy()) chest = null;
      if (chest && !chest.ending && st.mode !== 'chest') chest = null;
      const sst = chest?.ending ?? npc?.ending ?? st;
      if (sst.mode === 'combat' && st.world.screenFiles) {
        if (!scene) {
          art.shown = null;
          scene = new W6CombatScene(st, id => st.world.msg?.(id), art);
          scene.onSound = sound;
          const smp = scene.sample();
          if (smp > 0) player?.load(smp);   // CODE+0x1607a: LAB_0979 loads the fight's sample at the set-up, before the entry animation
        } else scene.update(st);
        const ids = W6Engine.view(st).fight?.groups.map(x => x.id) ?? [], sig = ids.join();
        if (art.on && sig !== artIds) { artIds = sig; void art.want(ids); }
      } else scene = null;
      if (npc && !npc.onSound) npc.onSound = sound;
      const mi = st.mode === 'combat' ? st.fight?.menu : null;
      const sig = mi ? `${mi.rng0.join(',')}:${mi.inputs.length}` : '';
      if (sig !== blinkSig) { blinkSig = sig; blinkN = 0; blinkAcc = 0; }
      else if (blinkOn) { blinkAcc += fr.dtMs; if (blinkAcc >= BLINK_MS) { blinkAcc -= BLINK_MS; blinkN++; } }
      const blinks = blinkN ? ((blinkN - 1) % 2) + 1 : 0;   // the picture depends only on the parity of the frames
      const npcStop = npc?.stage();
      const key = screenKey(sst, sidestep) + (scene ? (scene.entryDone ? '|R' : '|E') : '') + `|b${blinks}` + (npc ? `|n${npcStop ?? '-'}${npc.ending ? 'e' : ''}` : '')
        + (chest ? `|x${JSON.stringify(chest.preview())}${chest.ending ? 'e' : ''}` : '') + (eye ? `|w${toggle}` : '');
      // the screen is rebuilt from the engine state on a change, but not under an open message box (the game is inside the box routine then)
      // a puzzle's message box comes before its window: the box is shown on the screen as it stands, the window is built once the box is gone
      const boxFirst = !!live && st.mode === 'puzzle' && evs.some(e => e.what === 'message' && e.routine === 'box' && e.text !== undefined);
      if (!layer.busy() && !boxFirst && (key !== lastKey || !live)) {
        const pic = playScreenOf(sst, sidestep, undefined, toggle, scene ? scene.entryDone : true, blinks, npcStop, chest ? { preview: chest.preview(), view: viewIndices(off) } : st.mode === 'camp' ? { view: viewIndices(off) } : undefined);
        if (!pic) { g.drawImage(off, 0, 0); return; }
        eye = pic.campWait?.prompt === 'eye'; chestMem = pic.chestMem ?? null; npcMem = pic.npcMem ?? null;
        blinkOn = BLINKING.has(pic.menuWait?.prompt ?? '');
        lastKey = key; live = { screen: pic.screen, windows: pic.windows };
        resting = pic.rest ? { run: pic.rest, next: pic.rest.steps.next(), n: 0, ms: 0, heard: 0 } : null;
        layer.rebuilt(st, live);
        if (scene) { scene.target = live; scene.viewPixels = () => viewIndices(off); scene.draw(); layer.version++; }
        if (npc) { npc.target = live; npc.viewPixels = () => viewIndices(off); npc.draw(); layer.version++; }
      }
      // what follows the chest screen (the treasure, a level-up, the end) waits for its last pauses
      if (chest?.ending) chestHeld.push(...evs); else layer.events(st, chestHeld.length ? [...chestHeld.splice(0), ...evs] : evs, live);
      if (chest && !layer.busy()) chest.tick(fr.dtMs);
      const line = layer.pausing();
      layer.tick(st, live, fr.dtMs);
      if (line && !layer.pausing() && st.mode === 'fountain') lastKey = '';   // the fountain's pick writes its prompt on row 18 again
      if (resting && restAdvance(fr.dtMs)) layer.version++;
      // the monsters' frames: the entry animation (LAB_0A89), then whole frames (LAB_0A87); not under a message box
      art.now += Math.min(fr.dtMs, 200);
      if (scene && !layer.busy() && scene.tick(fr.dtMs)) layer.version++;
      // the meeting's picture: slides, pauses, then idle scene steps (LAB_1769 from the wait loops)
      if (npc && !layer.busy() && npc.tick(fr.dtMs)) layer.version++;
      // A4-11736 (the torch frame of the 3D view and the top strip's) flips on the tenth tick of the wait loops, the exploration loop LAB_0798 included
      // (CODE+0x11248, code); the view is redrawn with it (the per-frame `attach` above), the top strip when it shows an effect
      if (layer.ticker.tick === 0 && lastTick !== 0 && live) { toggle ^= 1; if (topInputs(st).eff.some(e => e > 0) && drawTop(st, live, toggle)) layer.version++; }
      lastTick = layer.ticker.tick;
      if (st.mode === 'over' && !grave && !layer.busy() && !layer.pausing() && !chest && !npc && !playing) { grave = true; sound(14); }
      if (grave && st.world.graveyard) { showPicture(g, st.world.graveyard); return; }
      if (!live) { g.drawImage(off, 0, 0); return; }
      present();
      // in a fight the view window is the drawing BitMap's (the 3D view with the monsters, presented by the frames); else the walker's picture
      if (!scene && !npc && !chest && !eye) pasteView();
    };
    // the exploration loop's pointer regions (screen.ts EXPLORE_REGIONS) as the engine's commands (region 4: the options menu); in a fight, the order menu's regions
    surface.pointer = e => {
      if (e.type !== 'down' || e.button !== 'left') return;
      const st = ctx.state() as W6State;
      hurry();
      if (doors || playing) return;
      if (atMenu(st)) { ctx.command({ kind: 'menuClick', x: Math.floor(e.x), y: Math.floor(e.y), ...polls() }); karma = null; return; }
      if (resting) { restStop(true); return; }
      if (scanning() && !layer.busy()) { seqWait = 0; return; }   // a click ends LAB_0784's wait
      if (layer.busy()) { layer.press(st, live); return; }   // a click ends a message page (LAB_0595); nothing else is taken meanwhile
      // the meeting's picture is playing: a click ends a pause (LAB_1796's mouse test); a slide takes nothing
      if (npc?.busy()) { npc.skip(); return; }
      if (chest?.busy()) { chest.skip(); return; }
      if (chest?.ending) return;
      // in a fight the game's order menu takes the click (LAB_0B09 -> LAB_0083 -> LAB_029F: the region table it set, in cells); the engine tests the regions
      if (st.mode === 'combat' && scene?.entryDone && W6Engine.view(st).fight?.menu) { ctx.command({ kind: 'menuClick', x: Math.floor(e.x), y: Math.floor(e.y), round: st.fight!.round }); return; }
      // an NPC meeting: the option menu's regions (LAB_178E -> LAB_0083), tested by the engine
      if (st.mode === 'npc' && W6Engine.view(st).npc?.wait) { ctx.command({ kind: 'menuClick', x: Math.floor(e.x), y: Math.floor(e.y) }); return; }
      // SPELL / USE outside combat (camp-magic.ts): the picks' regions (LAB_1DB4 -> LAB_0083), tested by the engine; a miss is the game's idle step
      if (st.mode === 'camp' || st.mode === 'options' || st.mode === 'levelup' || st.mode === 'chest' || st.mode === 'puzzle' || st.mode === 'fountain') { if (st.mode !== 'fountain' || !layer.pausing()) ctx.command({ kind: 'menuClick', x: Math.floor(e.x), y: Math.floor(e.y) }); return; }
      if (st.mode === 'over') { if (grave) ctx.command({ kind: 'menuClick', x: 0, y: 0 }); return; }
      if (st.mode !== 'explore' || !st.world.screenFiles) return;
      device(1);
      switch (exploreRegionAt(e.x, e.y)) {
        case 0: ctx.command({ kind: 'move', dir: 'forward' }); break;
        case 1: ctx.command(sidestep ? { kind: 'move', dir: 'right' } : { kind: 'turn', by: 1 }); break;
        case 3: ctx.command(sidestep ? { kind: 'move', dir: 'left' } : { kind: 'turn', by: -1 }); break;
        case 2: sidestep = !sidestep; break;
        case 4: ctx.command({ kind: 'options', paced: true }); break;   // LAB_03C7's region 4: the options menu LAB_0898
        default: break;
      }
    };
    surface.pick = (x, y) => {
      const st = ctx.state() as W6State;
      if (atMenu(st)) {
        const regs = W6Engine.view(st).create?.wait?.regions ?? [], cx = Math.floor(x / 8), cy = Math.floor(y / 8);
        const k = regs.findIndex(r => cx >= r[0] && cy >= r[1] && cx <= r[2] && cy <= r[3]);
        return k < 0 ? null : { region: k };
      }
      if (st.mode === 'combat' || st.mode === 'npc' || st.mode === 'camp' || st.mode === 'options' || st.mode === 'levelup' || st.mode === 'chest' || st.mode === 'puzzle') {
        const v = W6Engine.view(st);
        const regs = (st.mode === 'npc' ? v.npc?.wait?.regions : st.mode === 'camp' ? v.camp?.wait?.regions : st.mode === 'options' ? v.options?.wait?.regions : st.mode === 'levelup' ? v.levelup?.wait?.regions : st.mode === 'chest' ? v.chest?.wait?.regions : st.mode === 'puzzle' ? v.puzzle?.wait?.regions : v.fight?.menu?.regions) ?? [], cx = Math.floor(x / 8), cy = Math.floor(y / 8);
        const k = regs.findIndex(r => cx >= r[0] && cy >= r[1] && cx <= r[2] && cy <= r[3]);
        return k < 0 ? null : { region: k };
      }
      const id = exploreRegionAt(x, y); return id < 0 ? null : { region: id };
    };
    // the roster screen and creation need a mode-aware policy (typed names, menu cursors) the shell's static key map cannot give
    let sent = false;   // a key's command waits for the next tick
    const frameOf = surface.render;
    surface.render = (view, fr) => { if (fr.ticks) sent = false; frameOf(view, fr); };
    const device = (mouse: 0 | 1) => { const st = ctx.state() as W6State; if (st.mode === 'explore' && (st.mouse ?? 1) !== mouse) ctx.command({ kind: 'device', mouse }); };
    surface.key = e => {
      if (e.code === 'F7') { if (e.type === 'down' && !e.repeat) void setW7(!w7On); return true; }
      if (e.code === 'F8') { if (e.type === 'down' && !e.repeat) void setArt(!art.on); return true; }
      if (!GAME_KEYS.test(e.code) || (e.type === 'down' && (e.ctrl || e.meta || e.alt))) return false;   // the browser's own (F5, Ctrl+R)
      if (doors) return true;
      if (e.type === 'down' && !e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter' || ((ctx.state() as W6State).mode !== 'combat' && !playing))) hurry();
      if (resting) { if (e.type === 'down' && !e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter')) restStop(false); return true; }
      if (playing) return true;
      if (atMenu(ctx.state() as W6State)) {
        if (e.type === 'down') {
          const c = shellKeys.key(e.code, W6Engine.view(ctx.state() as W6State), e.key);
          if (c?.kind === 'menuKey') { ctx.command({ ...c, ...polls() }); karma = null; } else if (c) ctx.command(c);
        }
        return true;
      }
      if (scanning() && !layer.busy()) { if (e.type === 'down' && !e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter')) seqWait = 0; return true; }
      if (layer.busy()) {
        if (e.type === 'down' && !e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space')) layer.press(ctx.state() as W6State, live);
        return true;
      }
      if (npc?.busy()) { if (e.type === 'down' && !e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter')) npc.skip(); return true; }   // LAB_1796: Return ends a pause
      // the chest screen's pauses: Return ends one (LAB_1B62); nothing else is taken meanwhile
      if (chest?.busy()) { if (e.type === 'down' && !e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter')) chest.skip(); return true; }
      if (chest?.ending) return true;
      const v = W6Engine.view(ctx.state() as W6State);
      if (v.mode === 'over') { if (grave && e.type === 'down' && !e.repeat) ctx.command({ kind: 'menuKey', key: 13 }); return true; }
      if (v.mode === 'npc') { if (e.type === 'down') { const c = shellKeys.key(e.code, v, e.key); if (c) ctx.command(c); } return true; }
      if (v.mode === 'fountain' && layer.pausing()) return true;
      // the other modes and exploring: the mode-aware policy (keys.ts) decides
      if (e.type !== 'down') return true;
      if (e.repeat) {
        // the cursor and walking keys repeat, at most once a tick and not while the wall line stands (LAB_07A9 blocks); Return, Esc and the letters act once a press
        if (!REPEATS.test(e.code) || sent || layer.pausing()) return true;
      }
      sent = true;
      // in a fight the order menu (LAB_0C05) takes its keys, once the monsters stand
      if (v.mode === 'combat' && !scene?.entryDone && MENU_KEYS[e.code] !== undefined) return true;
      const c = shellKeys.key(e.code, v, e.key);
      if (!c) return true;
      device(0);
      if (v.mode === 'combat' && c.kind === 'menuKey') ctx.command({ ...c, round: v.fight!.round });
      else ctx.command(c.kind === 'options' ? { ...c, paced: true } : c);
      return true;
    };
    const walkerDispose = surface.dispose.bind(surface);
    surface.dispose = () => { walkerDispose(); off.remove(); };
    // debug / audit access (as MM1's `__mm1Shell`): the live engine state and its view (view only; commands go through the shell)
    (globalThis as unknown as { __w6Shell?: unknown }).__w6Shell = { state: ctx.state, view: () => W6Engine.view(ctx.state() as W6State), command: ctx.command, screen: () => ({ sidestep, key: lastKey, box: layer.busy(), scan: scanning(), grave, shown: shot?.pose ?? null, version: layer.version, combat: scene ? { entryDone: scene.entryDone, sounds: [...scene.sounds] } : null,
        round: playing ? { steps: playing.steps, frame: playing.at, frames: playing.frames.length } : null,
        npc: npc ? { stage: npc.stage() ?? null, busy: npc.busy(), pausing: npc.pausing(), ending: !!npc.ending, sounds: [...npc.sounds] } : null,
        sound: player ? { queued: queued.length, error: player.error, sample: player.dev.sample, mode: player.dev.mode, slots: player.dev.slots.map(x => x.len), played: player.played.slice(-16) } : null }),
      // debug: show message `id` through the box routine (view only; the engine is not told)
      showBox: (id: number, mode = 0) => layer.events(ctx.state() as W6State, [{ tick: 0, what: 'message', id, routine: 'box', mode }], live) };
    // for the shared screens (enhanced-view.ts): what is on the play screen now, and the way a press of theirs goes to the engine: as a click here does
    /** a meeting's slide, pause or end is still being shown (or the next meeting waits behind it) */
    const inMeeting = () => !!npc && (npc.busy() || !!npc.ending || meetings.waiting);
    const idle = () => !(doors || playing || resting || scanning() || layer.busy() || inMeeting() || chest?.busy() || chest?.ending || (scene && !scene.entryDone));
    return Object.assign(surface, { pointer: surface.pointer, key: surface.key, shared: {
      free: idle,
      art: { on: () => art.on, set: (on: boolean) => void setArt(on) },
      w7: { on: () => w7On, set: (on: boolean) => void setW7(on) },
      up: () => !!live && !doors && !npc?.covered() && !((ctx.state() as W6State).mode === 'npc' && !npc) && !eye && !grave && !!(ctx.state() as W6State).world.screenFiles,
      line: () => (ctx.state() as W6State).mode === 'explore' && layer.lineUp(),
      round: () => (playing ? playing.frames[playing.at]!.party : null),
      treasure: () => (chest && (chest.busy() || chest.ending) ? { m: chestMem ?? (ctx.state() as W6State).m } : null),
      meeting: () => (inMeeting() ? { m: npcMem ?? (ctx.state() as W6State).m, pause: npc!.pausing() } : null),
      rest: () => (resting ? { m: resting.run.mem } : null),
      entry: () => !!scene && !scene.entryDone,
      box: () => (layer.busy() ? 'press' as const : layer.windowUp() ? 'shown' as const : false as const),
      press: () => { if (layer.busy() || scanning() || playing || resting || npc?.busy() || chest?.busy()) surface.pointer!({ type: 'down', button: 'left', x: 0, y: 0 } as never); },
      send: (c: W6Cmd) => {
        if (!idle()) return false;
        hurry();
        if (c.kind !== 'menuKey') device(1);
        const st = ctx.state() as W6State;
        ctx.command(st.mode === 'combat' && (c.kind === 'menuKey' || c.kind === 'menuClick') ? { ...c, round: st.fight!.round } : c);
        return true;
      },
    } }) as W6OriginalSurface;
  });
}
