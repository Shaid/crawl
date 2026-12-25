/**
 * Abandoned Places 2 (Amiga) `GameView`: renders through the ported renderer in
 * `tools/abandonedplaces2/amiga/view-model.ts` (192x135 indexed view) via `renderCanvas`.
 * The picture and the movement test are checked against the game's own routines
 * (tools/abandonedplaces2/__tests__/view.test.ts). Stairs and floor pits are followed. Not drawn: projectiles, spells,
 * attack states, gate animation; monsters stand still. Space toggles the gate ahead (walker aid).
 * Palette: 64-entry screen palette (spec §5.1).
 */
import type { KeyStateLike, Pose, DrawItem, RGBAColor, PieceBankLookup } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import {
  renderView, moveInto, gateAt, cellAt, entrancePose, decodeRes, decodeLevel, resNamesFor, DELTAS, VIEW_W, VIEW_H,
  type ApLevel, type ApTables, type Theme, type Facing,
} from '../abandonedplaces2/amiga/view-model.ts';

const STEP_COOLDOWN_MS = 175;

async function fetchJSON<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

export async function ap2LevelList(assetBase: string): Promise<Array<{ id: number; label: string }>> {
  const levels = await fetchJSON<Array<{ id: number; theme: number }>>(`${assetBase}/walker/levels.json`);
  return levels.map((l) => ({ id: l.id, label: `Level ${l.id} (theme ${l.theme})` }));
}

/** Levels 28 and up are not dungeon files (the game handles them apart): such stairs stay shut. */
const LEVELS = 28;

/** Pure movement step, shared with the tests. Returns the new pose or null when blocked/no-op;
 *  `level` is set when the step takes stairs. */
export function stepPose(level: ApLevel, pose: { x: number; y: number; facing: Facing }, op: 'fwd' | 'back' | 'left' | 'right' | 'turnL' | 'turnR', noclip = false): { x: number; y: number; facing: Facing; level?: number } | null {
  let { x, y, facing } = pose;
  if (op === 'turnL') return { x, y, facing: ((facing + 3) & 3) as Facing };
  if (op === 'turnR') return { x, y, facing: ((facing + 1) & 3) as Facing };
  const dir = op === 'fwd' ? facing : op === 'back' ? (facing + 2) & 3 : op === 'left' ? (facing + 3) & 3 : (facing + 1) & 3;
  const [dx, dy] = DELTAS[dir];
  x += dx; y += dy;
  if (noclip) return x < 0 || y < 0 || x >= level.w || y >= level.h ? null : { x, y, facing };
  const move = moveInto(level, x, y);
  if (move.kind === 'blocked') return null;
  if (move.kind === 'step') {
    // a floor pit drops the party (0xB8C2; the game skips this while levitating, not modelled)
    const pit = cellAt(level, x, y)[4] & 8 ? level.pits.find((p) => p.type === 1 && p.x === x && p.y === y) : undefined;
    return pit && pit.level < LEVELS ? { x: pit.dx, y: pit.dy, facing, level: pit.level } : { x, y, facing };
  }
  return move.level < LEVELS ? { x: move.x, y: move.y, facing, level: move.level } : null;
}

export class Ap2View implements GameView {
  readonly id = 'abandonedplaces2';
  readonly gameLabel = 'Abandoned Places 2';
  readonly items: DrawItem[] = [];
  readonly banks: PieceBankLookup = {};
  readonly slots: SlotTableFile = { schemaVersion: 1, banks: [], slotRows: [] } as unknown as SlotTableFile;
  readonly automap = undefined;
  private pose_: Pose;
  private tick = 0;
  private noclip = false;
  private cooldown = 0;
  private spaceWasDown = false;
  private levelChange: Pose | null = null;

  private readonly level: ApLevel;
  private readonly tables: ApTables;
  private readonly theme: Theme;
  private readonly palette_: RGBAColor[];

  constructor(level: ApLevel, tables: ApTables, theme: Theme, palette: RGBAColor[], start: Pose | null) {
    this.level = level;
    this.tables = tables;
    this.theme = theme;
    this.palette_ = palette;
    const e = entrancePose(level);
    this.pose_ = start ?? { level: level.id, x: e.x, y: e.y, facing: e.facing };
  }
  get levelId(): number { return this.level.id; }
  get levelLabel(): string { return `Level ${this.level.id} (theme ${this.level.theme})`; }
  get pose(): Pose { return this.pose_; }
  get currentTick(): number { return this.tick; }
  get palette(): RGBAColor[] { return this.palette_; }

  takeLevelChange(): Pose | null { const c = this.levelChange; this.levelChange = null; return c; }

  update(dtMs: number, keys: KeyStateLike): Pose | null {
    this.tick += dtMs;
    this.cooldown = Math.max(0, this.cooldown - dtMs);
    // walker aid: Space opens or shuts the gate ahead (the game uses its levers and keys)
    const space = keys.isDown('Space');
    if (space && !this.spaceWasDown) {
      const [dx, dy] = DELTAS[this.pose_.facing as Facing];
      const gate = gateAt(this.level, this.pose_.x + dx, this.pose_.y + dy);
      if (gate) gate.state ^= 1;
    }
    this.spaceWasDown = space;
    if (this.cooldown > 0) return null;
    const d = (...c: string[]) => c.some((k) => keys.isDown(k));
    const op = d('KeyQ', 'ArrowLeft') ? 'turnL' : d('KeyE', 'ArrowRight') ? 'turnR'
      : d('KeyW', 'ArrowUp') ? 'fwd' : d('KeyS', 'ArrowDown') ? 'back' : d('KeyA') ? 'left' : d('KeyD') ? 'right' : null;
    if (!op) return null;
    const next = stepPose(this.level, { x: this.pose_.x, y: this.pose_.y, facing: this.pose_.facing as Facing }, op, this.noclip);
    if (!next) return null;
    this.cooldown = STEP_COOLDOWN_MS;
    if (next.level !== undefined) {
      this.levelChange = { level: next.level, x: next.x, y: next.y, facing: next.facing };
      return null;
    }
    this.pose_ = { level: this.level.id, x: next.x, y: next.y, facing: next.facing };
    return this.pose_;
  }
  setPose(pose: Pose): void { this.pose_ = pose; }
  setNoclip(on: boolean): void { this.noclip = on; }
  interactCodes(): string[] { return ['Space']; }
  automapCodes(): string[] { return []; }
  pick(): void { /* no hotspots */ }

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    // fire flickers: one bit per fire and frame (the game reads it from rnd.dat)
    let n = Math.floor(this.tick / 150);
    const px = renderView(this.level, this.tables, this.theme, this.pose_.x, this.pose_.y, this.pose_.facing as Facing, { rnd: () => n++ & 1 });
    const img = ctx.createImageData(VIEW_W, VIEW_H);
    for (let i = 0; i < px.length; i++) {
      const c = this.palette_[px[i]] ?? { r: 255, g: 0, b: 255, a: 255 };
      img.data[i * 4] = c.r; img.data[i * 4 + 1] = c.g; img.data[i * 4 + 2] = c.b; img.data[i * 4 + 3] = 255;
    }
    ctx.canvas.width = VIEW_W;
    ctx.canvas.height = VIEW_H;
    ctx.putImageData(img, 0, 0);
  }
}

export async function loadAp2View(assetBase: string, levelId: number, startPose: Pose | null): Promise<Ap2View> {
  const w = `${assetBase}/walker`;
  const [tables, levels] = await Promise.all([fetchJSON<ApTables>(`${w}/tables.json`), fetchJSON<Parameters<typeof decodeLevel>[0][]>(`${w}/levels.json`)]);
  const level = decodeLevel(levels[levelId]!);
  const theme: Theme = { res: {} };
  await Promise.all(resNamesFor(level).map(async (n) => { theme.res[n] = decodeRes(await fetchJSON(`${w}/res/${n}.json`)); }));
  const pal = await fetchJSON<[number, number, number][]>(`${w}/pal/set_${String(level.set).padStart(2, '0')}.json`);
  return new Ap2View(level, tables, theme, pal.map(([r, g, b]) => ({ r, g, b, a: 255 })), startPose);
}
