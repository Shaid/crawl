/**
 * Wizardry 7 Gold `GameView`. The picture is composed from the maze by the port of the
 * game's view walk (tools/wizardry7/walk.ts) and painted by tools/wizardry7/view.ts.
 * Level data: tools/wizardry7/maze.ts. Steps, doors, stairs and what the square records do:
 * tools/wizardry7/squares.ts. See docs/wizardry7/pc/data-structure.md.
 */
import type { KeyStateLike, Pose, DrawItem, RGBAColor, PieceBankLookup } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import { parseMazeSet, parsePalette, parsePic } from '../wizardry7/pictures.ts';
import { drawView, viewLimits, viewWindow, SCREEN_W, SCREEN_H, type ViewAssets } from '../wizardry7/view.ts';
import { walkView } from '../wizardry7/walk.ts';
import { slotAnchors } from '../wizardry7/setup.ts';
import { bitmapKind, parseBitmap, type BitmapSet } from '../wizardry7/bitmaps.ts';
import type { ProgramData } from '../wizardry7/program.ts';
import { canStepForward, cellAt, DELTA, edge, outsideValue, parseLevel, type Dir, type Level } from '../wizardry7/maze.ts';
import { newState, step, turn, type Ctx, type LevelData, type PartyState, type SquareEvent, type World } from '../wizardry7/squares.ts';
import type { SquareProgram } from '../wizardry7/squares-program.ts';
import { parseMessageIndex, readMessage, type MessageRun } from '../wizardry7/messages.ts';

const STEP_COOLDOWN_MS = 175;
const MAP_RADIUS = 9;
const MAP_CELL = 10;
/** Noon, our choice: the sun, the moon and the sky colour follow the game clock. */
const CLOCK_MINUTES = 720;
const MAZE_RECORD = 2768;
const SPEC_RECORD = 2896;
const DOOR_FRAME_MS = 130;
const TEXT_LINE = 12;

interface MapJson {
  id: number; blocks: number[]; originX: number[]; originY: number[];
  wallNorth: number[]; wallEast: number[]; feature: number[]; featureDir: number[];
}
/** What the view walk needs for one level record. */
interface Messages { runs: MessageRun[]; text: Uint8Array }
/** The party and the changes to the levels; it outlives the view of one level. */
interface Session {
  base: string;
  state: PartyState;
  world: World;
  program: SquareProgram;
  messages: Messages;
  /** the text of the last thing that happened, shown under the picture */
  lines: string[];
}
let session: Session | null = null;

interface Scene {
  type: number;
  outdoor: boolean;
  maze: Uint8Array;
  tables: Uint8Array;
  anchors: Uint8Array;
  program: ProgramData;
}

type WalkerLevel = Level & { blocks: number[] };

const levelName = (id: number) => `Level record ${id}`;

async function fetchJSON<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}
async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function wizardry7LevelList(assetBase: string): Promise<Array<{ id: number; label: string }>> {
  const maps = await fetchJSON<{ levels: MapJson[] }>(`${assetBase}/maps.json`);
  return maps.levels.map((l) => ({ id: l.id, label: levelName(l.id) }));
}

export class Wizardry7View implements GameView {
  readonly id = 'wizardry7';
  readonly gameLabel = 'Wizardry 7 Gold';
  readonly items: DrawItem[] = [];
  readonly banks: PieceBankLookup = {};
  readonly slots: SlotTableFile = { schemaVersion: 1, banks: [], slotRows: [] } as unknown as SlotTableFile;
  readonly automap = undefined;
  private pose_: Pose;
  private tick = 0;
  private cooldown = 0;
  private noclip = false;
  /** V: the older .VGA art instead of the Windows bitmaps */
  private oldArt = false;
  private readonly screen = new Uint8Array(SCREEN_W * SCREEN_H);

  private readonly scene: Scene;
  private readonly art: ViewAssets;
  private readonly palette_: RGBAColor[];

  private readonly session: Session;
  private readonly blocks: number[];
  private levelChange: Pose | null = null;
  /** a door being walked through: the pose before it, and the time since it began */
  private door: { from: Pose; ms: number } | null = null;

  constructor(session: Session, blocks: number[], scene: Scene, art: ViewAssets, palette: RGBAColor[], start: Pose) {
    this.session = session;
    this.blocks = blocks;
    this.scene = scene;
    this.art = art;
    this.palette_ = palette;
    this.pose_ = start;
  }

  /** The level as it is now: records can change walls and fittings. */
  private get map(): WalkerLevel {
    return { ...parseLevel(this.scene.maze), blocks: this.blocks };
  }

  get levelId(): number { return this.pose_.level; }
  get levelLabel(): string { return levelName(this.pose_.level); }
  get pose(): Pose { return this.pose_; }
  get currentTick(): number { return this.tick; }
  get palette(): RGBAColor[] { return this.palette_; }

  update(dtMs: number, keys: KeyStateLike): Pose | null {
    if (this.door) {
      this.door.ms += dtMs;
      if (this.door.ms < DOOR_FRAME_MS * 2) return null;
      this.door = null;
      this.tick++;
      return this.settle();
    }
    this.cooldown = Math.max(0, this.cooldown - dtMs);
    if (this.cooldown > 0) return null;
    const d = (...c: string[]) => c.some((k) => keys.isDown(k));
    if (d('KeyV')) {
      this.oldArt = !this.oldArt;
      this.cooldown = STEP_COOLDOWN_MS * 2;
      return null;
    }
    const turnBy = d('KeyQ', 'ArrowLeft') ? 3 : d('KeyE', 'ArrowRight') ? 1 : 0;
    const move = d('KeyW', 'ArrowUp') ? 0 : d('KeyD') ? 1 : d('KeyS', 'ArrowDown') ? 2 : d('KeyA') ? 3 : -1;
    if (!turnBy && move < 0) return null;
    this.cooldown = STEP_COOLDOWN_MS;
    this.tick++;
    const s = this.session.state;
    Object.assign(s, this.place(this.pose_));
    const before = structuredClone(s);
    const ctx: Ctx = {
      world: this.session.world, program: this.session.program,
      random: (n) => Math.floor(Math.random() * n), events: [],
    };
    if (turnBy) turn(s, turnBy as 1 | 3, ctx);
    else if (this.noclip) {
      const dir = (s.facing + move) & 3;
      const x = s.gx + DELTA[dir]![0];
      const y = s.gy + DELTA[dir]![1];
      const cell = cellAt(this.map, x, y, s.block);
      if (cell >= 0) Object.assign(s, { gx: x, gy: y, block: cell >> 6, col: cell & 7, row: (cell >> 3) & 7, pass: [0, 0, 0, 0] });
    } else step(s, move, outsideValue(this.scene.type), ctx);
    this.report(ctx.events, before);
    if (ctx.events.some((e) => e[0] === 'door') && !this.door) {
      this.door = { from: this.pose_, ms: 0 };
      return null;
    }
    return this.settle();
  }

  /** The state's fields that go with a pose set by the walker. */
  private place(pose: Pose): Partial<PartyState> {
    const s = this.session.state;
    if (s.level === pose.level && s.gx === pose.x && s.gy === pose.y && s.facing === pose.facing) return {};
    const cell = cellAt(this.map, pose.x, pose.y);
    return { level: pose.level, gx: pose.x, gy: pose.y, facing: pose.facing, block: cell >> 6, col: cell & 7, row: (cell >> 3) & 7, pass: [0, 0, 0, 0] };
  }

  private settle(): Pose {
    const s = this.session.state;
    const pose: Pose = { level: s.level, x: s.gx, y: s.gy, facing: s.facing as Dir };
    if (s.level !== this.pose_.level) {
      this.levelChange = pose;
      return this.pose_;
    }
    this.pose_ = pose;
    return pose;
  }

  /** Put the events into words. The walker has no party, so what needs one is only named. */
  private report(events: SquareEvent[], before: PartyState): void {
    const s = this.session.state;
    const lines: string[] = [];
    const message = (n: number): string | null => {
      const bytes = readMessage(this.session.messages.runs, this.session.messages.text, n);
      return bytes && String.fromCharCode(...bytes).replace(/[^\x20-\x7e]/g, ' ');
    };
    for (const e of events) {
      if (e[0] === 'line') lines.push(message(e[1]) ?? '');
      else if (e[0] === 'text') {
        for (let n = e[1], line = message(n); line !== null && n < e[1] + 40; line = message(++n)) lines.push(line);
      } else if (e[0] === 'search') lines.push('[the party would get a chance to notice something]');
      else if (e[0] === 'water' || e[0] === 'hazard') lines.push('[the square would harm the party]');
      else if (e[0] === 'unported') lines.push(`[square record of kind ${e[1]}: not ported]`);
    }
    const hand: Partial<Record<PartyState['mode'], string>> = {
      fight: 'a fight would start here', meeting: 'someone would be met here', treasure: 'something would be found here',
      screen9: 'another screen would open here (not ported)', screen12: 'another screen would open here (not ported)',
    };
    if (s.mode === 'dead' || s.mode === 'leave') {
      // nothing to go on with: stay where the step began
      Object.assign(s, before);
      lines.push(events.length ? '[the walker stays where it was]' : '');
    } else if (s.mode !== 'walk') {
      lines.push(`[${hand[s.mode]}]`);
      s.mode = 'walk';
    }
    this.session.lines = lines;
  }

  takeLevelChange(): Pose | null { const p = this.levelChange; this.levelChange = null; return p; }
  takeMessage(): string | null { return null; }
  setPose(pose: Pose): void { this.pose_ = pose; this.tick++; }
  setNoclip(on: boolean): void { this.noclip = on; }
  interactCodes(): string[] { return []; }
  automapCodes(): string[] { return []; }
  pick(): void { /* no hotspots */ }

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    const { x, y, facing } = this.door?.from ?? this.pose_;
    const door = this.door ? 1 + Math.min(1, Math.floor(this.door.ms / DOOR_FRAME_MS)) : 0;
    this.screen.fill(0);
    const cell = cellAt(this.map, x, y);
    if (cell >= 0) {
      const list = walkView({
        ...this.scene, level: this.pose_.level, block: cell >> 6, col: cell & 7, row: (cell >> 3) & 7,
        gx: x, gy: y, facing, time: CLOCK_MINUTES, door,
      });
      drawView(list, this.oldArt ? { ...this.art, bitmaps: undefined } : this.art, this.screen);
    }
    const window = viewWindow(this.scene.program);
    const img = ctx.createImageData(window.w, window.h);
    for (let row = 0; row < window.h; row++) {
      for (let col = 0; col < window.w; col++) {
        const c = this.palette_[this.screen[(window.y + row) * SCREEN_W + window.x + col]!]!;
        img.data.set([c.r, c.g, c.b, 255], (row * window.w + col) * 4);
      }
    }
    ctx.canvas.width = window.w;
    const lines = this.session.lines;
    ctx.canvas.height = window.h + (lines.length ? lines.length * TEXT_LINE + 8 : 0);
    ctx.putImageData(img, 0, 0);
    if (!lines.length) return;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, window.h, window.w, ctx.canvas.height - window.h);
    ctx.fillStyle = '#ddd';
    ctx.font = '10px monospace';
    ctx.textBaseline = 'top';
    lines.forEach((line, i) => ctx.fillText(line, 4, window.h + 4 + i * TEXT_LINE, window.w - 8));
  }

  renderMinimap(ctx: CanvasRenderingContext2D): void {
    const size = (MAP_RADIUS * 2 + 1) * MAP_CELL;
    ctx.canvas.width = size;
    ctx.canvas.height = size;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, size, size);
    const colours = ['', '#777', '#eee', '#f80', '#3b3', '#3cf', '#f33', '#ff3'];
    for (let dy = -MAP_RADIUS; dy <= MAP_RADIUS; dy++) {
      for (let dx = -MAP_RADIUS; dx <= MAP_RADIUS; dx++) {
        const cell = cellAt(this.map, this.pose_.x + dx, this.pose_.y + dy);
        if (cell < 0) continue;
        const px = (dx + MAP_RADIUS) * MAP_CELL;
        const py = (MAP_RADIUS - dy) * MAP_CELL;
        ctx.fillStyle = '#223';
        ctx.fillRect(px + 1, py + 1, MAP_CELL - 2, MAP_CELL - 2);
        const north = this.map.wallNorth[cell]!;
        const east = this.map.wallEast[cell]!;
        if (north) { ctx.fillStyle = colours[north]!; ctx.fillRect(px, py, MAP_CELL, 1); }
        if (east) { ctx.fillStyle = colours[east]!; ctx.fillRect(px + MAP_CELL - 1, py, 1, MAP_CELL); }
      }
    }
    const c = MAP_RADIUS * MAP_CELL + MAP_CELL / 2;
    const [fx, fy] = DELTA[this.pose_.facing as Dir]!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(c - 2, c - 2, 4, 4);
    ctx.fillRect(c + fx * 4 - 1, c - fy * 4 - 1, 2, 2);
  }
}

/** A square with a wall beside it and open squares ahead: the party's real start is not traced. */
function startPose(map: WalkerLevel, level: number, type: number): Pose {
  let best: Pose | null = null;
  let score = -1;
  for (const block of map.blocks) {
    for (let c = 0; c < 64; c++) {
      const cell = block * 64 + c;
      for (let f = 0 as Dir; f < 4; f++) {
        let at = cell;
        let n = 0;
        while (n < 3 && canStepForward(map, at, f, type)) {
          const b = at >> 6;
          const next = cellAt(map, map.originX[b]! + (at & 7) + DELTA[f]![0], map.originY[b]! + ((at >> 3) & 7) + DELTA[f]![1]);
          if (next < 0) break;
          at = next;
          n++;
        }
        const s = n * 2 + (edge(map, cell, ((f + 1) & 3) as Dir, type) ? 1 : 0) + (edge(map, cell, ((f + 3) & 3) as Dir, type) ? 1 : 0);
        if (s > score) {
          score = s;
          best = { level, x: map.originX[block]! + (c % 8), y: map.originY[block]! + Math.floor(c / 8), facing: f };
        }
      }
    }
  }
  return best ?? { level, x: 0, y: 0, facing: 0 };
}

export async function loadWizardry7View(assetBase: string, levelId: number, pose: Pose | null): Promise<Wizardry7View> {
  const maps = await fetchJSON<{ levels: MapJson[] }>(`${assetBase}/maps.json`);
  const m = maps.levels[levelId] ?? maps.levels[0]!;
  const map: WalkerLevel = {
    blocks: m.blocks,
    originX: Uint8Array.from(m.originX),
    originY: Uint8Array.from(m.originY),
    wallNorth: Uint8Array.from(m.wallNorth),
    wallEast: Uint8Array.from(m.wallEast),
    feature: Uint8Array.from(m.feature),
    featureDir: Uint8Array.from(m.featureDir),
  };
  const file = (name: string) => fetchBytes(`${assetBase}/files/${name}`);
  const walk = (name: string) => fetchBytes(`${assetBase}/walk/${name}`);
  const levels = await fetchJSON<Array<{ type: number; outdoor: boolean }>>(`${assetBase}/walk/levels.json`);
  const kind = levels[m.id]!;
  const program = await fetchJSON<ProgramData>(`${assetBase}/walk/program.json`);
  const { sets, pics } = program.loads[kind.type]!;
  const art: ViewAssets = { sets: [], pics: [], shadeLimit: await walk('shade-limit.bin'), limits: viewLimits(program) };
  for (const [slot, name] of Object.entries(sets)) art.sets[Number(slot)] = parseMazeSet(await file(`${name}.VGA`));
  for (const [slot, n] of Object.entries(pics)) {
    art.pics[Number(slot)] = parsePic(await file(`MON${String(n).padStart(2, '0')}.PIC`)) ?? undefined;
  }
  const present = await fetchJSON<Record<string, number[]>>(`${assetBase}/files/bits.json`);
  const own: Array<BitmapSet | undefined> = [];
  for (const [slot, name] of Object.entries(sets)) {
    if (!present[name]) continue;
    const images: BitmapSet['images'] = [];
    await Promise.all(present[name].map(async (n) => { images[n] = parseBitmap(await file(`bits/${name}/${n}.bmp`)); }));
    own[Number(slot)] = { images, kind: bitmapKind(program.bitmaps, art.sets[Number(slot)]!.images.length, Number(slot)) };
  }
  art.bitmaps = { rules: program.bitmaps, sets: own };
  const start = pose && pose.level === m.id ? pose : startPose(map, m.id, kind.type);
  // a level change the party walked into keeps the session; anything else starts a new one
  const s = session?.state;
  if (!session || session.base !== assetBase || !pose || !s || s.level !== pose.level || s.gx !== pose.x || s.gy !== pose.y) {
    session = await newSession(assetBase, start);
  }
  const current = session;
  const scene: Scene = {
    ...kind,
    maze: current.world.level(m.id).maze,
    tables: await walk('tables.bin'),
    anchors: slotAnchors(await walk('pictures.bin'), pics),
    program,
  };
  const palette = parsePalette(await file('PALETTE.DEF')).map((c) => ({ ...c, a: 255 }));
  return new Wizardry7View(current, m.blocks, scene, art, palette, start);
}

async function newSession(base: string, start: Pose): Promise<Session> {
  const get = (path: string) => fetchBytes(`${base}/${path}`);
  const [maze, spec, index, text] = await Promise.all([get('walk/maze.bin'), get('walk/spec.bin'), get('files/MSG.HDR'), get('files/MSG.GLD')]);
  const levels = new Map<number, LevelData>();
  const world: World = {
    level(n) {
      let l = levels.get(n);
      if (!l) {
        levels.set(n, (l = {
          maze: maze.slice(n * MAZE_RECORD, (n + 1) * MAZE_RECORD),
          spec: spec.subarray(n * SPEC_RECORD, (n + 1) * SPEC_RECORD),
        }));
      }
      return l;
    },
  };
  const at = cellAt(parseLevel(world.level(start.level).maze), start.x, start.y);
  const state = newState(start.level, at >> 6, at & 7, (at >> 3) & 7, start.facing, world);
  state.time = CLOCK_MINUTES;
  const program = await fetchJSON<SquareProgram>(`${base}/walk/squares.json`);
  return { base, state, world, program, messages: { runs: parseMessageIndex(index), text }, lines: [] };
}
