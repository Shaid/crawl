/**
 * Abandoned Places 1 (Amiga) `GameView`: the picture is `draw.ts`, the movement and triggers `world.ts`,
 * both checked against the game's routines (tools/abandonedplaces/__tests__/). Doors, teleports,
 * stairs, wall switches, keyholes and floor plates work; monsters stand still, nothing is picked up.
 * Space clicks what is faced (with nothing faced it forces the door ahead) and K takes the key a faced
 * lock asks for; both are walker aids beyond the game. The new game starts on the world map, which is
 * not built: each level starts at an entrance or stairs square.
 */
import type { KeyStateLike, Pose, DrawItem, RGBAColor, PieceBankLookup } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import type { Art, Tables } from '../abandonedplaces/amiga/draw.ts';
import {
  renderView, canEnter, decodeLevel, decodeTables, areaArt, toggleDoor, paletteRGB, fromB64, DELTAS, VIEW_W, VIEW_H,
  type Ap1Level, type Facing, type ArtJson, type LevelJson, type TablesJson,
} from '../abandonedplaces/amiga/view-model.ts';
import { World } from '../abandonedplaces/amiga/world.ts';

const STEP_COOLDOWN_MS = 175;

async function fetchJSON<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

export async function ap1LevelList(assetBase: string): Promise<Array<{ id: number; label: string }>> {
  const levels = await fetchJSON<Array<{ id: number; label: string }>>(`${assetBase}/walker/levels.json`);
  return levels.map((l) => ({ id: l.id, label: l.label }));
}

export type Op = 'fwd' | 'back' | 'left' | 'right' | 'turnL' | 'turnR';
export interface Ap1Pose { x: number; y: number; facing: Facing }

/** Pure movement step, shared with the tests. Returns the new pose or null when blocked. */
export function stepPose(level: Ap1Level, pose: Ap1Pose, op: Op, noclip = false): Ap1Pose | null {
  const { x, y, facing } = pose;
  if (op === 'turnL') return { x, y, facing: ((facing + 3) & 3) as Facing };
  if (op === 'turnR') return { x, y, facing: ((facing + 1) & 3) as Facing };
  // tables 0xAD62/72/82/92: forward, strafe right, back, strafe left
  const dir = op === 'fwd' ? facing : op === 'right' ? (facing + 1) & 3 : op === 'back' ? (facing + 2) & 3 : (facing + 3) & 3;
  const nx = x + DELTAS[dir][0], ny = y + DELTAS[dir][1];
  if (noclip ? nx < 0 || ny < 0 || nx >= 32 || ny >= 32 : !canEnter(level, nx, ny)) return null;
  return { x: nx, y: ny, facing };
}

/** The dungeon as the party left it, handed to the view of the next level (stairs, teleports). */
let carried: { world: World; dungeon: number } | null = null;

/** Time between two frames of the dungeon (doors move one stage per frame); the game's rate is not measured. */
const FRAME_MS = 100;

export class Ap1View implements GameView {
  readonly id = 'abandonedplaces';
  readonly gameLabel = 'Abandoned Places';
  readonly items: DrawItem[] = [];
  readonly banks: PieceBankLookup = {};
  readonly slots: SlotTableFile = { schemaVersion: 1, banks: [], slotRows: [] } as unknown as SlotTableFile;
  readonly automap = undefined;
  private pose_: Pose;
  private tick = 0;
  private noclip = false;
  private cooldown = 0;
  private frame = 0;
  private spaceWasDown = false;
  private levelChange: Pose | null = null;

  private readonly level: Ap1Level;
  private readonly world: World;
  private readonly tables: Tables;
  private readonly art: Art[];
  private readonly palette_: RGBAColor[];

  constructor(level: Ap1Level, world: World, tables: Tables, art: Art[], palette: RGBAColor[]) {
    this.level = level;
    this.world = world;
    this.tables = tables;
    this.art = art;
    this.palette_ = palette;
    world.tick();
    this.pose_ = this.here();
  }
  private here(): Pose {
    return { level: this.level.id, x: this.world.x, y: this.world.y, facing: this.world.facing as Pose['facing'] };
  }
  get levelId(): number { return this.level.id; }
  get levelLabel(): string { return `${this.level.label} (area ${this.world.area})`; }
  get pose(): Pose { return this.pose_; }
  get currentTick(): number { return this.tick; }
  get palette(): RGBAColor[] { return this.palette_; }
  takeLevelChange(): Pose | null { const c = this.levelChange; this.levelChange = null; return c; }

  update(dtMs: number, keys: KeyStateLike): Pose | null {
    this.tick += dtMs;
    this.cooldown = Math.max(0, this.cooldown - dtMs);
    const space = keys.isDown('Space');
    if (space && !this.spaceWasDown) this.act();
    this.spaceWasDown = space;
    // walker aid: K puts into the party's hand whatever the faced lock asks for
    if (keys.isDown('KeyK')) this.world.held = this.world.wanted();
    this.frame += dtMs;
    while (this.frame >= FRAME_MS) { this.frame -= FRAME_MS; this.world.tick(); }
    if (this.cooldown > 0) return this.settle();
    const d = (...c: string[]) => c.some((k) => keys.isDown(k));
    const op: Op | null = d('KeyQ', 'ArrowLeft') ? 'turnL' : d('KeyE', 'ArrowRight') ? 'turnR'
      : d('KeyW', 'ArrowUp') ? 'fwd' : d('KeyS', 'ArrowDown') ? 'back' : d('KeyA') ? 'left' : d('KeyD') ? 'right' : null;
    if (!op) return this.settle();
    this.cooldown = STEP_COOLDOWN_MS;
    if (this.noclip) {
      const next = stepPose(this.level, { x: this.world.x, y: this.world.y, facing: this.world.facing as Facing }, op, true);
      if (next) { this.world.x = next.x; this.world.y = next.y; this.world.facing = next.facing; }
    } else this.world.move(op);
    this.world.tick(); // the switches and plates under the new square
    return this.settle();
  }

  /** The game's click on what is faced; with nothing to click, a door ahead is forced (walker aid). */
  private act(): void {
    if (this.world.faced()) { this.world.use(); this.world.read(); this.world.tick(); return; }
    if (this.world.nicheState()) { this.world.toggleNiche(); this.world.tick(); return; }
    const [dx, dy] = DELTAS[this.world.facing as Facing];
    toggleDoor({ ...this.level, scene: this.world.scene }, this.world.x + dx, this.world.y + dy);
  }

  /** Take over what the world did: a new level, or a new pose. */
  private settle(): Pose | null {
    const events = this.world.take();
    if (events.includes('leave')) this.world.gone = false; // the walker stays inside
    if (events.includes('level')) {
      const id = this.level.id - this.level.index + this.world.level - 1;
      carried = { world: this.world, dungeon: Math.floor(id / 12) };
      this.levelChange = { level: id, x: this.world.x, y: this.world.y, facing: this.world.facing as Pose['facing'] };
      return null;
    }
    const next = this.here();
    if (next.x === this.pose_.x && next.y === this.pose_.y && next.facing === this.pose_.facing) return null;
    this.pose_ = next;
    return next;
  }
  setPose(pose: Pose): void {
    this.world.x = pose.x;
    this.world.y = pose.y;
    this.world.facing = pose.facing;
    this.pose_ = pose;
  }
  setNoclip(on: boolean): void { this.noclip = on; }
  interactCodes(): string[] { return ['Space', 'KeyK']; }
  automapCodes(): string[] { return []; }
  pick(): void { /* no hotspots */ }

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    const px = renderView({ ...this.level, scene: this.world.scene }, this.tables, this.art[this.world.area & 3], this.pose_.x, this.pose_.y, this.pose_.facing as Facing);
    const img = ctx.createImageData(VIEW_W, VIEW_H);
    for (let i = 0; i < px.length; i++) {
      const c = this.palette_[px[i] & 15] ?? { r: 255, g: 0, b: 255, a: 255 };
      img.data[i * 4] = c.r; img.data[i * 4 + 1] = c.g; img.data[i * 4 + 2] = c.b; img.data[i * 4 + 3] = 255;
    }
    ctx.canvas.width = VIEW_W;
    ctx.canvas.height = VIEW_H;
    ctx.putImageData(img, 0, 0);
  }
}

export async function loadAp1View(assetBase: string, levelId: number, startPose: Pose | null): Promise<Ap1View> {
  const w = `${assetBase}/walker`;
  const [tables, levels, art] = await Promise.all([
    fetchJSON<TablesJson & { palette: number[] }>(`${w}/tables.json`), fetchJSON<LevelJson[]>(`${w}/levels.json`), fetchJSON<ArtJson>(`${w}/art.json`),
  ]);
  const level = decodeLevel(levels[levelId]!);
  const names = new Set([...art.fixed, ...art.areas[levelId].flatMap((a) => a ?? [])].map((f) => f.name));
  const files = new Map<string, Uint8Array>();
  await Promise.all([...names].map(async (name) => {
    const res = await fetch(`${w}/art/${name}`);
    if (res.ok) files.set(name, new Uint8Array(await res.arrayBuffer()));
  }));
  const perArea = [0, 1, 2, 3].map((a) => areaArt(art, levelId, a, (n) => files.get(n)));
  const dungeon = Math.floor(levelId / 12);
  const t = decodeTables(tables);
  let world = carried && carried.dungeon === dungeon && carried.world.level === level.index + 1 ? carried.world : null;
  carried = null;
  if (!world) {
    const source = (n: number) => {
      const j = levels[dungeon * 12 + n - 1]!;
      return { words: j.grid, records: j.records.map((l) => l.map(fromB64)) };
    };
    const range = (at: number, n: number) => Array.from({ length: n }, (_, i) => t.u8(at + i));
    const start = startPose ?? { x: level.start.x, y: level.start.y, facing: level.start.facing };
    world = new World(source, range(0x7330, 18), range(0x1613e, 256),
      { level: level.index + 1, x: start.x, y: start.y, facing: start.facing, area: level.start.area });
  }
  const pal = paletteRGB(tables.palette).map(([r, g, b]) => ({ r, g, b, a: 255 }));
  return new Ap1View(level, world, t, perArea, pal);
}
