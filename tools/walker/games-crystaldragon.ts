/**
 * Crystal Dragon (Amiga) `GameView`. Drawing is `tools/crystaldragon/amiga/scene.ts` (the game's
 * view routine, static layers: walls, floors, ceilings, decorations, locks, doors, door frames,
 * stairs, barrier and teleport cells) and movement is `movement.ts` (the game's cell rules: walls,
 * closed doors, one-sided door faces, spinners, barriers, teleports, level passages). Both are
 * checked against the executable's own routines (amiga/emu/). The new game starts where file c4
 * says. One walker "level" = one area of one of the 23 level files.
 * NOT modelled: monsters, floor items, effects, buttons and pressure plates, keys, darkness.
 * DEBUG AID (not a game control): Space opens or closes the door ahead.
 */
import type { KeyStateLike, Pose, DrawItem, RGBAColor, PieceBankLookup } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import {
  renderScene, paletteRGB, lookup, FWD, LEFT, LISTS, VIEW_W, VIEW_H,
  type CdExeTables, type CdSet, type CdSets,
} from '../crystaldragon/amiga/scene.ts';
import { step, teleportTarget, doorIndex, doorOpen } from '../crystaldragon/amiga/movement.ts';

const STEP_COOLDOWN_MS = 175;
/** game facing after a right turn (N -> E -> S -> W) */
export const TURN_R = [2, 3, 1, 0] as const;
export const TURN_L = [3, 2, 0, 1] as const;
/** seer Pose facing (0 N, 1 E, 2 S, 3 W) <-> game facing (0 N, 1 S, 2 E, 3 W); self-inverse. */
export const toGameFacing = (f: number): number => ([0, 2, 1, 3] as const)[f & 3]!;
export const toSeerFacing = (f: number): Pose['facing'] => ([0, 2, 1, 3] as const)[f & 3]! as Pose['facing'];

async function fetchJSON<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return a;
}

interface AreaJson { id: number; x0: number; y0: number; w: number; h: number; start: { x: number; y: number; facing: number } }
interface LevelJson { level: number; file: string; data: string; sets: Array<number | null>; areas: AreaJson[] }
interface LevelsJson { newGame: { level: number; area: number; x: number; y: number; facing: number }; levels: LevelJson[] }

/** Walker level ids: flattened (level file, area) pairs in file order. */
export function flattenAreas(levels: Array<{ level: number; file: string; areas: Array<{ id: number }> }>): Array<{ id: number; level: number; area: number; label: string }> {
  const out: Array<{ id: number; level: number; area: number; label: string }> = [];
  for (const lv of levels) for (const a of lv.areas) out.push({ id: out.length, level: lv.level, area: a.id, label: `Level ${lv.level + 1} (${lv.file}), area ${a.id}` });
  return out;
}

export async function crystalDragonLevelList(assetBase: string): Promise<Array<{ id: number; label: string }>> {
  const j = await fetchJSON<LevelsJson>(`${assetBase}/walker/levels.json`);
  return flattenAreas(j.levels).map(({ id, label }) => ({ id, label }));
}

export interface CdWorld {
  /** decoded level files, mutated in place (door phases) */
  levels: Uint8Array[];
  sets: CdSets[];
  exe: CdExeTables;
  flat: ReturnType<typeof flattenAreas>;
}

export type Op = 'fwd' | 'back' | 'left' | 'right' | 'turnL' | 'turnR';
export interface CdPose { level: number; area: number; x: number; y: number; facing: number }

/** One key press, shared with the tests. Returns the new pose or null when blocked. */
export function stepPose(world: Pick<CdWorld, 'levels' | 'exe'>, pose: CdPose, op: Op, noclip = false): CdPose | null {
  const { facing } = pose;
  if (op === 'turnL') return { ...pose, facing: TURN_L[facing]! };
  if (op === 'turnR') return { ...pose, facing: TURN_R[facing]! };
  const [fx, fy] = FWD[facing]!, [lx, ly] = LEFT[facing]!;
  const [dx, dy] = op === 'fwd' ? [fx, fy] : op === 'back' ? [-fx, -fy] : op === 'left' ? [lx, ly] : [-lx, -ly];
  const dir = FWD.findIndex(([a, b]) => a === dx && b === dy);
  const lv = world.levels[pose.level]!;
  if (noclip) {
    const x = pose.x + dx, y = pose.y + dy;
    return lookup(lv, pose.area, x, y) ? { ...pose, x, y } : null;
  }
  const r = step(lv, pose, dir, world.exe);
  if (r.kind === 'blocked') return null;
  if (r.kind === 'level') {
    const level = pose.level + r.delta;
    const to = world.levels[level];
    if (!to || !lookup(to, r.area, r.x, r.y)) return null;
    return { level, area: r.area, x: r.x, y: r.y, facing };
  }
  if (r.teleport) {
    const c = lookup(lv, r.area, r.x, r.y)!;
    const t = teleportTarget(lv, lv[c.eff + 2]!);
    if (lookup(lv, t.area, t.x, t.y)) return { level: pose.level, ...t, facing: r.facing };
  }
  return { level: pose.level, area: r.area, x: r.x, y: r.y, facing: r.facing };
}

/** Debug aid: open or close the door on the face ahead. True when there was one. */
export function toggleDoor(world: Pick<CdWorld, 'levels' | 'exe'>, pose: CdPose): boolean {
  const lv = world.levels[pose.level]!;
  const [dx, dy] = FWD[pose.facing]!;
  for (const [x, y] of [[pose.x, pose.y], [pose.x + dx, pose.y + dy]] as const) {
    const c = lookup(lv, pose.area, x, y);
    if (!c) continue;
    const t = lv[c.eff + 1]! & 7;
    const idx = t === 6 || t === 7 ? doorIndex(lv, c.eff) : 0;
    if (!idx) continue;
    lv[LISTS.doors + 32 * (idx - 1) + 4] = doorOpen(lv, idx, world.exe.doorPhase) ? 24 : 0;
    return true;
  }
  return false;
}

export class CrystalDragonView implements GameView {
  readonly id = 'crystaldragon';
  readonly gameLabel = 'Crystal Dragon';
  readonly items: DrawItem[] = [];
  readonly banks: PieceBankLookup = {};
  readonly slots: SlotTableFile = { schemaVersion: 1, banks: [], slotRows: [] } as unknown as SlotTableFile;
  readonly automap = undefined;
  private pose_: CdPose;
  private tick = 0;
  private noclip = false;
  private cooldown = 0;
  private readonly world: CdWorld;
  private readonly palette_: RGBAColor[];

  constructor(world: CdWorld, palette: RGBAColor[], start: CdPose) {
    this.world = world;
    this.palette_ = palette;
    this.pose_ = start;
  }
  private get entry() { return this.world.flat.find((e) => e.level === this.pose_.level && e.area === this.pose_.area)!; }
  get levelId(): number { return this.entry.id; }
  get levelLabel(): string { return this.entry.label; }
  get pose(): Pose { return { level: this.levelId, x: this.pose_.x, y: this.pose_.y, facing: toSeerFacing(this.pose_.facing) }; }
  get currentTick(): number { return this.tick; }
  get palette(): RGBAColor[] { return this.palette_; }

  update(dtMs: number, keys: KeyStateLike): Pose | null {
    this.tick += dtMs;
    this.cooldown = Math.max(0, this.cooldown - dtMs);
    if (this.cooldown > 0) return null;
    const d = (...c: string[]) => c.some((k) => keys.isDown(k));
    if (d('Space') && toggleDoor(this.world, this.pose_)) {
      this.cooldown = STEP_COOLDOWN_MS * 2;
      return this.pose;
    }
    const op: Op | null = d('KeyQ', 'ArrowLeft') ? 'turnL' : d('KeyE', 'ArrowRight') ? 'turnR'
      : d('KeyW', 'ArrowUp') ? 'fwd' : d('KeyS', 'ArrowDown') ? 'back' : d('KeyA') ? 'left' : d('KeyD') ? 'right' : null;
    if (!op) return null;
    const next = stepPose(this.world, this.pose_, op, this.noclip);
    if (!next) return null;
    this.cooldown = STEP_COOLDOWN_MS;
    this.pose_ = next;
    return this.pose;
  }
  setPose(pose: Pose): void {
    const e = this.world.flat[pose.level];
    if (e) this.pose_ = { level: e.level, area: e.area, x: pose.x, y: pose.y, facing: toGameFacing(pose.facing) };
  }
  setNoclip(on: boolean): void { this.noclip = on; }
  interactCodes(): string[] { return ['Space']; }
  automapCodes(): string[] { return []; }
  pick(): void { /* no hotspots */ }

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    const p = this.pose_;
    const scene = { level: this.world.levels[p.level]!, sets: this.world.sets[p.level]!, exe: this.world.exe };
    // the game's frame counter runs at 50 Hz; it animates teleports and some decorations
    const px = renderScene(scene, p.area, p.x, p.y, p.facing, { tick: Math.floor(this.tick / 20) });
    const img = ctx.createImageData(VIEW_W, VIEW_H);
    for (let i = 0; i < px.length; i++) {
      const c = this.palette_[px[i]!] ?? { r: 255, g: 0, b: 255, a: 255 };
      img.data[i * 4] = c.r; img.data[i * 4 + 1] = c.g; img.data[i * 4 + 2] = c.b; img.data[i * 4 + 3] = 255;
    }
    ctx.canvas.width = VIEW_W;
    ctx.canvas.height = VIEW_H;
    ctx.putImageData(img, 0, 0);
  }
}

export async function loadCrystalDragonView(assetBase: string, levelId: number, startPose: Pose | null): Promise<CrystalDragonView> {
  const w = `${assetBase}/walker`;
  const [j, pal, exeJson] = await Promise.all([
    fetchJSON<LevelsJson>(`${w}/levels.json`),
    fetchJSON<{ words: number[] }>(`${w}/palette.json`),
    fetchJSON<Record<string, string>>(`${w}/exe.json`),
  ]);
  const ids = [...new Set(j.levels.flatMap((l) => l.sets).filter((s): s is number => s !== null))];
  const setFile = (id: number) => (id >= 0x100 ? '1' : '') + (id & 0xff).toString(16).padStart(2, '0');
  const sets = new Map<number, CdSet>(await Promise.all(ids.map(async (id) => {
    const s = await fetchJSON<{ data: string; table: string }>(`${w}/sets/${setFile(id)}.json`);
    return [id, { data: fromB64(s.data), table: fromB64(s.table) }] as const;
  })));
  const world: CdWorld = {
    levels: j.levels.map((l) => fromB64(l.data)),
    sets: j.levels.map((l) => l.sets.map((id) => (id === null ? null : sets.get(id)!))),
    exe: Object.fromEntries(Object.entries(exeJson).map(([k, v]) => [k, fromB64(v)])) as CdExeTables,
    flat: flattenAreas(j.levels),
  };
  const entry = world.flat[levelId] ?? world.flat[0]!;
  const ng = j.newGame;
  const area = j.levels[entry.level]!.areas.find((a) => a.id === entry.area)!;
  const start: CdPose = startPose
    ? { level: entry.level, area: entry.area, x: startPose.x, y: startPose.y, facing: toGameFacing(startPose.facing) }
    : entry.level === ng.level && entry.area === ng.area
      ? { level: ng.level, area: ng.area, x: ng.x, y: ng.y, facing: ng.facing }
      : { level: entry.level, area: entry.area, ...area.start };
  const palette = paletteRGB(pal.words).map(([r, g, b]) => ({ r, g, b, a: 255 }));
  return new CrystalDragonView(world, palette, start);
}
