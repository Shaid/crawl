/**
 * Crystal Dragon (Amiga) `GameView`. Drawing is `tools/crystaldragon/amiga/scene.ts` (the game's
 * view routine, static layers: walls, floors, ceilings, decorations, locks, doors, door frames,
 * stairs, barrier and teleport cells) and movement is `movement.ts` (the game's cell rules: walls,
 * closed doors, one-sided door faces, spinners, barriers, teleports, level passages). Both are
 * checked against the executable's own routines (amiga/emu/). The new game starts where file c4
 * says. One walker "level" = one area of one of the 23 level files.
 * Buttons, pressure plates, lock slots, the delayed actions and the door movement are `triggers.ts`
 * (checked byte for byte against the game's routines). Space presses the buttons on the face ahead,
 * a step onto a plate works it. The walker has no inventory: K uses the key slots and door locks
 * ahead as if the party held the right key. The click position is not modelled, so every button of
 * the face is pressed at once. The tick length (40 ms) is a guess.
 * Floor items are drawn (where the new game has them). NOT modelled: monsters, effects, picking items
 * up, items on plates or in alcoves, darkness.
 * DEBUG AID (not a game control): G opens or closes the door ahead.
 */
import type { KeyStateLike, Pose, DrawItem, RGBAColor, PieceBankLookup } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import {
  renderScene, paletteRGB, lookup, FWD, LEFT, LISTS, VIEW_W, VIEW_H,
  type CdExeTables, type CdItems, type CdSet, type CdSets,
} from '../crystaldragon/amiga/scene.ts';
import { step, teleportTarget, doorIndex, doorOpen } from '../crystaldragon/amiga/movement.ts';
import { busy, newTriggerState, tick, useRecord, type TriggerState } from '../crystaldragon/amiga/triggers.ts';

const STEP_COOLDOWN_MS = 175;
/** length of one game tick for timers and doors (hypothesis) */
const TICK_MS = 40;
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
  states: Map<number, TriggerState>;
  items?: CdItems;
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

/** The button (`press`) and lock (`key`) records on the face ahead, as the view routine picks them. */
export function recordsAhead(lv: Uint8Array, pose: CdPose): { press: number[]; key: number[] } {
  const out = { press: [] as number[], key: [] as number[] };
  const [dx, dy] = FWD[pose.facing]!;
  const c = lookup(lv, pose.area, pose.x + dx, pose.y + dy);
  if (!c) return out;
  const t = lv[c.eff + 1]! & 7;
  // wall records: the face toward the party is the opposite of its facing
  const face = pose.facing ^ 1;
  const p = c.eff + 2;
  const refs: number[] = [];
  if (t === 1) {
    const n = 12 * face, at = p + (n >> 3);
    if (n & 7) refs.push(((lv[at]! << 2) | (lv[at + 1]! >> 6)) & 0x3f, lv[at + 1]! & 0x3f);
    else refs.push(lv[at]! >> 2, ((lv[at]! & 3) << 4) | (lv[at + 1]! >> 4));
  } else if (t === 3 && lv[p]! >> 6 === face) refs.push(lv[p]! & 0x3f);
  for (const r of refs) {
    if (!r) continue;
    const rec = LISTS.wallDecor + 32 * (r - 1), type = lv[rec]!;
    if (type === 1 || (type >= 3 && type <= 6)) out.press.push(rec);
    else if (type === 0 || type === 2) out.key.push(rec);
  }
  if (t === 6) {
    const b3 = lv[c.eff + 3]!;
    if (b3 & 0x0f) out.press.push(LISTS.cellDoorDecor + 32 * ((b3 & 0x0f) - 1));
    if (b3 >> 4) out.key.push(LISTS.cellLocks + 32 * ((b3 >> 4) - 1));
  }
  return out;
}

/** The level offset of the pressure plate a step onto the pose's cell works, or null (+0x0F89x). */
export function plateAt(lv: Uint8Array, pose: CdPose): number | null {
  const c = lookup(lv, pose.area, pose.x, pose.y);
  if (!c) return null;
  const t = lv[c.eff + 1]! & 7, b = lv[c.eff + 2]!;
  if (!(t < 3 || t === 6) || lv[c.eff]! & 0x10 || !b || b & 3) return null;
  return LISTS.floorDecor + 8 * ((b & 0xfc) - 4);
}

/** the trigger state of a level file, made on first use */
export function triggerState(world: Pick<CdWorld, 'levels' | 'states'>, level: number): TriggerState {
  let s = world.states.get(level);
  if (!s) world.states.set(level, s = newTriggerState(world.levels[level]!));
  return s;
}

/** Fires records of the pose's level. True when there was at least one. */
export function fire(world: Pick<CdWorld, 'levels' | 'states'>, pose: CdPose, how: 'press' | 'plate' | 'key', recs: number[]): boolean {
  const st = triggerState(world, pose.level);
  st.party = { area: pose.area, x: pose.x, y: pose.y };
  for (const rec of recs) {
    try { useRecord(st, how, rec); } catch (e) { console.warn(e); }
  }
  return recs.length > 0;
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
  private pending = 0;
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
    this.runTicks(dtMs);
    if (this.cooldown > 0) return null;
    const d = (...c: string[]) => c.some((k) => keys.isDown(k));
    if (d('Space', 'KeyK', 'KeyG')) {
      const p = this.pose_, ahead = recordsAhead(this.world.levels[p.level]!, p);
      const done = d('KeyG') ? toggleDoor(this.world, p)
        : d('KeyK') ? fire(this.world, p, 'key', ahead.key) : fire(this.world, p, 'press', ahead.press);
      if (done) {
        this.cooldown = STEP_COOLDOWN_MS * 2;
        return this.pose;
      }
    }
    const op: Op | null = d('KeyQ', 'ArrowLeft') ? 'turnL' : d('KeyE', 'ArrowRight') ? 'turnR'
      : d('KeyW', 'ArrowUp') ? 'fwd' : d('KeyS', 'ArrowDown') ? 'back' : d('KeyA') ? 'left' : d('KeyD') ? 'right' : null;
    if (!op) return null;
    const next = stepPose(this.world, this.pose_, op, this.noclip);
    if (!next) return null;
    this.cooldown = STEP_COOLDOWN_MS;
    const moved = next.x !== this.pose_.x || next.y !== this.pose_.y || next.level !== this.pose_.level || next.area !== this.pose_.area;
    this.pose_ = next;
    if (moved && !this.noclip) {
      const plate = plateAt(this.world.levels[next.level]!, next);
      if (plate !== null) fire(this.world, next, 'plate', [plate]);
    }
    return this.pose;
  }
  /** timers and doors of the current level file (those of the others stand still) */
  private runTicks(dtMs: number): void {
    const st = this.world.states.get(this.pose_.level);
    if (!st) return;
    this.pending = Math.min(this.pending + dtMs, 10 * TICK_MS);
    st.party = { area: this.pose_.area, x: this.pose_.x, y: this.pose_.y };
    for (; this.pending >= TICK_MS; this.pending -= TICK_MS) {
      if (!busy(st)) continue;
      try { tick(st); } catch (e) { console.warn(e); }
    }
  }
  setPose(pose: Pose): void {
    const e = this.world.flat[pose.level];
    if (e) this.pose_ = { level: e.level, area: e.area, x: pose.x, y: pose.y, facing: toGameFacing(pose.facing) };
  }
  setNoclip(on: boolean): void { this.noclip = on; }
  interactCodes(): string[] { return ['Space', 'KeyK', 'KeyG']; }
  automapCodes(): string[] { return []; }
  pick(): void { /* no hotspots */ }

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    const p = this.pose_;
    const scene = { level: this.world.levels[p.level]!, sets: this.world.sets[p.level]!, exe: this.world.exe, items: this.world.items };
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
    states: new Map(),
  };
  // absent in an export made before the items were drawn
  const it = await fetchJSON<{ objects: string; set: string; iconFrames: number; ypos: string }>(`${w}/items.json`).catch(() => null);
  if (it) world.items = { objects: fromB64(it.objects), set: { data: fromB64(it.set), table: new Uint8Array(0) }, iconFrames: it.iconFrames, ypos: fromB64(it.ypos) };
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
