/**
 * Abandoned Places 1 (Amiga) `GameView`: renders through `tools/abandonedplaces/amiga/draw.ts` (the
 * game's own view routines read into TypeScript, walls and objects) via `renderCanvas`. Doors, items,
 * monsters and fittings are drawn as the level starts; closed doors and monsters block (noclip passes).
 * Space opens or closes the door ahead: a walker aid, not the game's lock rules.
 * Hypotheses: start pose of levels other than dungeon 1 level 1; the 8 forest levels are not supported.
 */

import type { KeyStateLike, Pose, DrawItem, RGBAColor, PieceBankLookup } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import type { Art, Tables } from '../abandonedplaces/amiga/draw.ts';
import {
  renderView, canEnter, teleportAt, decodeLevel, decodeTables, areaArt, toggleDoor, paletteRGB, DELTAS, VIEW_W, VIEW_H,
  type Ap1Level, type Facing, type ArtJson, type LevelJson, type TablesJson,
} from '../abandonedplaces/amiga/view-model.ts';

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

/** Area (theme block 0-3) requested by a teleport that crosses levels; consumed by the next load. */
let pendingArea: number | null = null;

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
  private area: number;
  private spaceWasDown = false;
  private levelChange: Pose | null = null;

  private readonly level: Ap1Level;
  private readonly tables: Tables;
  private readonly art: Art[];
  private readonly palette_: RGBAColor[];

  constructor(level: Ap1Level, tables: Tables, art: Art[], palette: RGBAColor[], start: Pose | null, area: number | null) {
    this.level = level;
    this.tables = tables;
    this.art = art;
    this.palette_ = palette;
    this.area = area ?? level.start.area;
    this.pose_ = start ?? { level: level.id, x: level.start.x, y: level.start.y, facing: level.start.facing as Pose['facing'] };
  }
  get levelId(): number { return this.level.id; }
  get levelLabel(): string { return `${this.level.label} (area ${this.area})`; }
  get pose(): Pose { return this.pose_; }
  get currentTick(): number { return this.tick; }
  get palette(): RGBAColor[] { return this.palette_; }
  takeLevelChange(): Pose | null { const c = this.levelChange; this.levelChange = null; return c; }

  update(dtMs: number, keys: KeyStateLike): Pose | null {
    this.tick += dtMs;
    this.cooldown = Math.max(0, this.cooldown - dtMs);
    const space = keys.isDown('Space');
    if (space && !this.spaceWasDown) {
      const [dx, dy] = DELTAS[this.pose_.facing as Facing];
      toggleDoor(this.level, this.pose_.x + dx, this.pose_.y + dy);
    }
    this.spaceWasDown = space;
    if (this.cooldown > 0) return null;
    const d = (...c: string[]) => c.some((k) => keys.isDown(k));
    const op: Op | null = d('KeyQ', 'ArrowLeft') ? 'turnL' : d('KeyE', 'ArrowRight') ? 'turnR'
      : d('KeyW', 'ArrowUp') ? 'fwd' : d('KeyS', 'ArrowDown') ? 'back' : d('KeyA') ? 'left' : d('KeyD') ? 'right' : null;
    if (!op) return null;
    const next = stepPose(this.level, { x: this.pose_.x, y: this.pose_.y, facing: this.pose_.facing as Facing }, op, this.noclip);
    if (!next) return null;
    this.cooldown = STEP_COOLDOWN_MS;
    let pose: Pose = { level: this.level.id, ...next };
    // teleport / stairs cell (list 7 types 5/6, loader 0x5C7A): move to the record's destination
    const tp = op === 'turnL' || op === 'turnR' ? undefined : teleportAt(this.level, next.x, next.y);
    if (tp && tp.level !== -1) {
      const facing = (tp.facing === 4 ? next.facing : tp.facing & 3) as Facing;
      pose = { level: this.level.id, x: tp.dx, y: tp.dy, facing };
      if (tp.level === 0 || tp.level - 1 === this.level.index) this.area = tp.area & 3;
      else {
        pendingArea = tp.area & 3;
        this.levelChange = { level: this.level.id - this.level.index + (tp.level - 1), x: tp.dx, y: tp.dy, facing };
      }
    }
    this.pose_ = pose;
    return this.pose_;
  }
  setPose(pose: Pose): void { this.pose_ = pose; }
  setNoclip(on: boolean): void { this.noclip = on; }
  interactCodes(): string[] { return ['Space']; }
  automapCodes(): string[] { return []; }
  pick(): void { /* no hotspots */ }

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    const px = renderView(this.level, this.tables, this.art[this.area], this.pose_.x, this.pose_.y, this.pose_.facing as Facing);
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
  const area = pendingArea;
  pendingArea = null;
  const pal = paletteRGB(tables.palette).map(([r, g, b]) => ({ r, g, b, a: 255 }));
  return new Ap1View(level, decodeTables(tables), perArea, pal, startPose, area);
}
