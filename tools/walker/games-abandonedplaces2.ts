/**
 * Abandoned Places 2 (Amiga) `GameView`: the view is `view-model.ts`, movement, pits, push squares, gates,
 * plates, switches, levers and their programs are `world.ts`, both checked against the game's routines.
 * Not drawn: projectiles, spells, attack states, the gate animation; monsters stand still and nothing is
 * picked up. Space clicks what is faced (with nothing to click it opens the gate ahead) and K takes the
 * key a faced lock asks for; both are walker aids beyond the game. The frame rate is not measured.
 */
import type { KeyStateLike, Pose, DrawItem, RGBAColor, PieceBankLookup } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import {
  renderView, moveInto, gateAt, cellAt, entrancePose, decodeRes, decodeLevel, resNamesFor, DELTAS, VIEW_W, VIEW_H,
  type ApLevel, type ApTables, type Theme, type Facing,
} from '../abandonedplaces2/amiga/view-model.ts';
import { Ap2World, type Party } from '../abandonedplaces2/amiga/world.ts';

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

/** Time between two frames of the dungeon. */
const FRAME_MS = 100;

interface WorldJson { programs: string; items: string; itemDesc: string; random: string; main: { at: number; b64: string }[] }
const bytes = (b: string): Uint8Array => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));

/** The party and the levels it has seen, kept while the walker changes levels. */
let carried: { party: Party; items: Uint8Array; levels: Map<number, Ap2World> } | null = null;
let worldFiles: WorldJson | null = null;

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
  private frame = 0;

  private readonly world: Ap2World;
  private readonly level: ApLevel;
  private readonly tables: ApTables;
  private readonly theme: Theme;
  private readonly palette_: RGBAColor[];

  constructor(level: ApLevel, world: Ap2World, tables: ApTables, theme: Theme, palette: RGBAColor[], start: Pose | null) {
    this.world = world;
    level.cells = world.grid(); // live
    this.level = level;
    this.tables = tables;
    this.theme = theme;
    this.palette_ = palette;
    const e = entrancePose(level);
    this.pose_ = start ?? { level: level.id, x: e.x, y: e.y, facing: e.facing };
    this.setPose(this.pose_);
    world.cell(world.party.x, world.party.y)[2] |= 1;
    this.sync();
  }
  /** Take the gates' and mechanisms' state over into the drawn level. */
  private sync(): void {
    this.world.gateRecords().forEach((g, i) => { if (this.level.gates[i]) this.level.gates[i].state = (g[6] << 8) | g[7]; });
    this.world.mechanisms().filter((m) => m[0] | m[1]).forEach((m, i) => { if (this.level.mechs[i]) this.level.mechs[i].flags = (m[18] << 8) | m[19]; });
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
    const space = keys.isDown('Space');
    if (space && !this.spaceWasDown) this.act();
    this.spaceWasDown = space;
    if (keys.isDown('KeyK')) this.takeKey();
    for (this.frame += dtMs; this.frame >= FRAME_MS; this.frame -= FRAME_MS) this.world.tick();
    if (this.cooldown <= 0) this.walk(keys);
    return this.settle();
  }

  private walk(keys: KeyStateLike): void {
    const d = (...c: string[]) => c.some((k) => keys.isDown(k));
    const op = d('KeyQ', 'ArrowLeft') ? 'turnL' : d('KeyE', 'ArrowRight') ? 'turnR'
      : d('KeyW', 'ArrowUp') ? 'fwd' : d('KeyS', 'ArrowDown') ? 'back' : d('KeyA') ? 'left' : d('KeyD') ? 'right' : null;
    if (!op) return;
    this.cooldown = STEP_COOLDOWN_MS;
    if (op === 'turnL') return this.world.turn(-1);
    if (op === 'turnR') return this.world.turn(1);
    const p = this.world.party;
    const pose = { x: p.x, y: p.y, facing: p.facing as Facing };
    const next = stepPose(this.level, pose, op, this.noclip);
    if (this.noclip) {
      if (next) { p.x = next.x; p.y = next.y; }
    } else if (next) this.world.step(op === 'fwd' ? 0 : op === 'back' ? 2 : op === 'right' ? 1 : 3);
  }

  /** The clicks on what is faced; with nothing to click, the gate ahead is opened (walker aid). */
  private act(): void {
    const state = () => this.world.mechanisms().map((m) => m[18]).join();
    const before = state();
    this.world.clickSwitch();
    this.world.clickKeyhole();
    this.world.clickLever();
    if (state() !== before) return;
    const p = this.world.party;
    const [dx, dy] = DELTAS[p.facing as Facing];
    const gate = gateAt(this.level, p.x + dx, p.y + dy);
    const record = this.world.gateRecords()[gate ? this.level.gates.indexOf(gate) : -1];
    if (record) record[7] ^= 1;
  }
  /** Put into the hand the thing a faced lock asks for. */
  private takeKey(): void {
    const p = this.world.party;
    const [dx, dy] = DELTAS[p.facing as Facing];
    const word = (m: Uint8Array, o: number) => (m[o] << 8) | m[o + 1];
    const lock = this.world.mechanisms().find((m) => word(m, 0x14) & 16 && ((word(m, 0x16) === p.x + dx && word(m, 0x18) === p.y + dy)
      || (word(m, 0x16) === p.x && word(m, 0x18) === p.y)) && word(m, 0x20));
    if (!lock) return;
    for (let i = 1; i < this.world.items.length / 10; i++) {
      if (word(this.world.items, 10 * i) === word(lock, 0x20)) { p.held = i; return; }
    }
  }

  private settle(): Pose | null {
    this.sync();
    const travel = this.world.events.find((e) => e.kind === 'level');
    this.world.events = [];
    const p = this.world.party;
    if (travel && travel.kind === 'level') {
      this.world.cell(p.x, p.y)[2] &= ~1; // the mark belongs to the level arrived in
      if (travel.level < LEVELS) {
        this.levelChange = { level: travel.level, x: p.x, y: p.y, facing: p.facing as Pose['facing'] };
        return null;
      }
      this.setPose(this.pose_);
      return null;
    }
    if (p.x === this.pose_.x && p.y === this.pose_.y && p.facing === this.pose_.facing) return null;
    this.pose_ = { level: this.level.id, x: p.x, y: p.y, facing: p.facing as Pose['facing'] };
    return this.pose_;
  }
  setPose(pose: Pose): void {
    this.pose_ = pose;
    Object.assign(this.world.party, { x: pose.x, y: pose.y, facing: pose.facing });
  }
  setNoclip(on: boolean): void { this.noclip = on; }
  interactCodes(): string[] { return ['Space', 'KeyK']; }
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
  const json = levels[levelId]! as Parameters<typeof decodeLevel>[0] & { raw: string };
  const level = decodeLevel(json);
  // a new session starts with level changes empty-handed; stairs keep the party and the levels seen
  if (!startPose || !carried) {
    const things = await fetchJSON<WorldJson>(`${w}/world.json`);
    carried = {
      party: { x: 0, y: 0, facing: 0, held: 0, levitating: false, flags: new Uint16Array(64), characters: Array.from({ length: 4 }, () => new Uint8Array(0x200)), order: [0, 1, 2], rnd: 0 },
      items: bytes(things.items), levels: new Map(),
    };
    worldFiles = things;
  }
  let world = carried.levels.get(levelId);
  if (!world) {
    const main = new Uint8Array(0x20 + 0x12000);
    for (const r of worldFiles!.main) main.set(bytes(r.b64), 0x20 + r.at);
    world = new Ap2World({
      level: bytes(json.raw), programs: bytes(worldFiles!.programs), items: carried.items,
      itemDesc: bytes(worldFiles!.itemDesc), random: bytes(worldFiles!.random), main,
    }, carried.party);
    carried.levels.set(levelId, world);
  }
  const theme: Theme = { res: {} };
  await Promise.all(resNamesFor(level).map(async (n) => { theme.res[n] = decodeRes(await fetchJSON(`${w}/res/${n}.json`)); }));
  const pal = await fetchJSON<[number, number, number][]>(`${w}/pal/set_${String(level.set).padStart(2, '0')}.json`);
  return new Ap2View(level, world, tables, theme, pal.map(([r, g, b]) => ({ r, g, b, a: 255 })), startPose);
}
