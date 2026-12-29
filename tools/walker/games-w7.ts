/**
 * Wizardry 7 Gold `GameView`. The picture is the game's own draw list for the pose,
 * captured offline from WIZARD.EXE's view routine (tools/wizardry7/capture_views.py) and
 * painted by tools/wizardry7/view.ts; nothing from the executable runs here.
 * Level data and movement: tools/wizardry7/maze.ts. See docs/wizardry7/pc/data-structure.md.
 */
import type { KeyStateLike, Pose, DrawItem, RGBAColor, PieceBankLookup } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import { parseMazeSet, parsePalette, parsePic } from '../wizardry7/pictures.ts';
import { drawView, WINDOW, SCREEN_W, SCREEN_H, type DrawOp, type ViewAssets } from '../wizardry7/view.ts';
import { canStepForward, cellAt, DELTA, edge, type Dir, type Level } from '../wizardry7/maze.ts';

const STEP_COOLDOWN_MS = 175;
const MAP_RADIUS = 9;
const MAP_CELL = 10;

interface MapJson {
  id: number; blocks: number[]; originX: number[]; originY: number[];
  wallNorth: number[]; wallEast: number[]; feature: number[]; featureDir: number[];
}
interface ViewsJson {
  type: number;
  sets: Record<string, string>;
  pics: Record<string, number>;
  poses: Record<string, number[]>;
  lists: DrawOp[][];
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
  private message: string | null = null;
  private readonly screen = new Uint8Array(SCREEN_W * SCREEN_H);

  private readonly map: WalkerLevel;
  private readonly views: ViewsJson;
  private readonly art: ViewAssets;
  private readonly palette_: RGBAColor[];

  constructor(map: WalkerLevel, views: ViewsJson, art: ViewAssets, palette: RGBAColor[], start: Pose) {
    this.map = map;
    this.views = views;
    this.art = art;
    this.palette_ = palette;
    this.pose_ = start;
  }

  get levelId(): number { return this.pose_.level; }
  get levelLabel(): string { return levelName(this.pose_.level); }
  get pose(): Pose { return this.pose_; }
  get currentTick(): number { return this.tick; }
  get palette(): RGBAColor[] { return this.palette_; }

  update(dtMs: number, keys: KeyStateLike): Pose | null {
    this.cooldown = Math.max(0, this.cooldown - dtMs);
    if (this.cooldown > 0) return null;
    const d = (...c: string[]) => c.some((k) => keys.isDown(k));
    const turn = d('KeyQ', 'ArrowLeft') ? 3 : d('KeyE', 'ArrowRight') ? 1 : 0;
    const move = d('KeyW', 'ArrowUp') ? 0 : d('KeyD') ? 1 : d('KeyS', 'ArrowDown') ? 2 : d('KeyA') ? 3 : -1;
    if (!turn && move < 0) return null;
    this.cooldown = STEP_COOLDOWN_MS;
    this.tick++;
    const facing = this.pose_.facing as Dir;
    if (turn) {
      this.pose_ = { ...this.pose_, facing: ((facing + turn) & 3) as Dir };
      return this.pose_;
    }
    const dir = ((facing + move) & 3) as Dir;
    const x = this.pose_.x + DELTA[dir]![0];
    const y = this.pose_.y + DELTA[dir]![1];
    if (cellAt(this.map, x, y) < 0) { this.message = 'no square there'; return null; }
    const here = cellAt(this.map, this.pose_.x, this.pose_.y);
    if (!this.noclip && !canStepForward(this.map, here, dir, this.views.type)) {
      this.message = `blocked (edge value ${edge(this.map, here, dir, this.views.type)})`;
      return null;
    }
    this.pose_ = { ...this.pose_, x, y };
    return this.pose_;
  }

  takeMessage(): string | null { const m = this.message; this.message = null; return m; }
  setPose(pose: Pose): void { this.pose_ = pose; this.tick++; }
  setNoclip(on: boolean): void { this.noclip = on; }
  interactCodes(): string[] { return []; }
  automapCodes(): string[] { return []; }
  pick(): void { /* no hotspots */ }

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    const { x, y, facing } = this.pose_;
    const list = this.views.lists[this.views.poses[`${x},${y}`]?.[facing] ?? -1] ?? [];
    this.screen.fill(0);
    drawView(list, this.art, this.screen);
    const img = ctx.createImageData(WINDOW.w, WINDOW.h);
    for (let row = 0; row < WINDOW.h; row++) {
      for (let col = 0; col < WINDOW.w; col++) {
        const c = this.palette_[this.screen[(WINDOW.y + row) * SCREEN_W + WINDOW.x + col]!]!;
        img.data.set([c.r, c.g, c.b, 255], (row * WINDOW.w + col) * 4);
      }
    }
    ctx.canvas.width = WINDOW.w;
    ctx.canvas.height = WINDOW.h;
    ctx.putImageData(img, 0, 0);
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
  const views = await fetchJSON<ViewsJson>(`${assetBase}/views/level${String(m.id).padStart(2, '0')}.json`);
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
  const art: ViewAssets = { sets: [], pics: [], shadeLimit: await fetchBytes(`${assetBase}/shade-limit.bin`) };
  for (const [slot, name] of Object.entries(views.sets)) art.sets[Number(slot)] = parseMazeSet(await file(name));
  for (const [slot, n] of Object.entries(views.pics)) {
    art.pics[Number(slot)] = parsePic(await file(`MON${String(n).padStart(2, '0')}.PIC`)) ?? undefined;
  }
  const palette = parsePalette(await file('PALETTE.DEF')).map((c) => ({ ...c, a: 255 }));
  const start = pose && pose.level === m.id ? pose : startPose(map, m.id, views.type);
  return new Wizardry7View(map, views, art, palette, start);
}
