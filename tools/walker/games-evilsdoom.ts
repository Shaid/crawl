/**
 * Evil's Doom (Amiga AGA) `GameView`: renders through `tools/evilsdoom/amigaaga/scene.ts`
 * (368x274 indexed view: walls, doors, wall decorations and stair pictures as the game's own
 * draw list, step mirroring) via `renderCanvas`. Level ids are dungeon*10 + level (0x Lost Legions, 1x Belcoon, 2x Mine,
 * 3x Mythil, 4x Wisdom). Map and door records come from the new-game state (save slot Y),
 * collision is checked against the game's routine; stairs, drops, teleports and spinners are
 * followed on arrival (not their damage, messages or prompts).
 * NOT drawn: floor items, objects. Monsters stand where the new-game state puts them. Start poses on levels the party does not start
 * on are a heuristic.
 * DEBUG AID (not a game control): Space opens or closes the door ahead.
 */
import type { KeyStateLike, Pose, DrawItem, RGBAColor, PieceBankLookup } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import {
  stepPose, passageAt, spinAt, DELTAS, DOOR_OPEN, mirrorArt, mirrorPhase, paletteRGB, VIEW_W, VIEW_H,
  type Art, type EdDoor, type EdLink, type EdLevel, type Facing, type Op, type Slot,
} from '../evilsdoom/amigaaga/view-model.ts';
import { composeMain, renderScene, type EdArt, type EdEve, type EdFace, type EdMonster, type EdSceneLevel, type EdSceneTables } from '../evilsdoom/amigaaga/scene.ts';

const STEP_COOLDOWN_MS = 175;

interface DungeonJson {
  index: number; tag: string; name: string; wal: string; palette: number[]; slots: Slot[];
  levels: Array<{ id: number; level: number; grid: string; start: { x: number; y: number; facing: number; source: string }; doors: EdDoor[]; links: EdLink[]; faces: EdFace[]; eves: EdEve[]; door: string; eve: number; monsters: EdMonster[]; monsterFiles: string[]; rawMonsterFacing: boolean; monsterFrame?: number }>;
}

interface SceneJson {
  tables: Record<keyof EdSceneTables, string>;
  main: string;
  doorSets: Record<string, string>;
  monsterFiles: Record<string, string>;
  eveFiles: string[];
}

/** One level's records and pictures. */
export interface LevelScene { level: EdSceneLevel; main: Uint8Array; eve: Uint8Array; eveIndex: number; monsters: Uint8Array[] }

async function fetchJSON<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class EvilsDoomView implements GameView {
  readonly id = 'evilsdoom';
  readonly gameLabel = "Evil's Doom";
  readonly items: DrawItem[] = [];
  readonly banks: PieceBankLookup = {};
  readonly slots: SlotTableFile = { schemaVersion: 1, banks: [], slotRows: [] } as unknown as SlotTableFile;
  readonly automap = undefined;
  private pose_: Pose;
  private tick = 0;
  private noclip = false;
  private cooldown = 0;
  private readonly palette_: RGBAColor[];
  /** every level of this dungeon, for stairs */
  dungeon: ReadonlyMap<number, { id: number; level: EdLevel }> = new Map();
  private origin: { x: number; y: number; facing: number };
  /** pictures and face records per level number */
  scenes: ReadonlyMap<number, LevelScene> = new Map();
  private sceneTables!: EdSceneTables;

  private readonly dungeonName: string;
  private id_: number;
  private level: EdLevel;
  private levelNo: number;
  private readonly wallSlots: Slot[];
  private readonly art: Art;

  constructor(
    dungeonName: string, levelNo: number, id: number, level: EdLevel, wallSlots: Slot[], art: Art, sceneTables: EdSceneTables,
    paletteWords: number[], start: { x: number; y: number; facing: number }, pose: Pose | null,
  ) {
    this.dungeonName = dungeonName;
    this.levelNo = levelNo;
    this.id_ = id;
    this.level = level;
    this.wallSlots = wallSlots;
    this.art = art;
    this.sceneTables = sceneTables;
    this.palette_ = paletteRGB(paletteWords).map(([r, g, b]) => ({ r, g, b, a: 255 }));
    this.origin = start;
    this.pose_ = pose ?? { level: id, x: start.x, y: start.y, facing: (start.facing & 3) as Facing };
  }
  get levelId(): number { return this.id_; }
  get levelLabel(): string { return `${this.dungeonName} ${this.levelNo + 1}`; }
  get pose(): Pose { return this.pose_; }
  get currentTick(): number { return this.tick; }
  get palette(): RGBAColor[] { return this.palette_; }

  update(dtMs: number, keys: KeyStateLike): Pose | null {
    this.tick += dtMs;
    this.cooldown = Math.max(0, this.cooldown - dtMs);
    if (this.cooldown > 0) return null;
    const d = (...c: string[]) => c.some((k) => keys.isDown(k));
    const op: Op | null = d('KeyQ', 'ArrowLeft') ? 'turnL' : d('KeyE', 'ArrowRight') ? 'turnR'
      : d('KeyW', 'ArrowUp') ? 'fwd' : d('KeyS', 'ArrowDown') ? 'back' : d('KeyA') ? 'left' : d('KeyD') ? 'right' : null;
    if (d('Space')) {
      const [dx, dy] = DELTAS[this.pose_.facing]!;
      const door = this.level.doors?.find((r) => r.x === this.pose_.x + dx && r.y === this.pose_.y + dy);
      if (!door) return null;
      door.state = door.state === DOOR_OPEN ? 0 : DOOR_OPEN;
      this.cooldown = STEP_COOLDOWN_MS * 2;
      return this.pose_;
    }
    if (!op) return null;
    const next = stepPose(this.level, { x: this.pose_.x, y: this.pose_.y, facing: this.pose_.facing as Facing }, op, this.noclip);
    if (!next) return null;
    this.cooldown = STEP_COOLDOWN_MS;
    this.pose_ = { level: this.id_, ...next };
    if (op !== 'turnL' && op !== 'turnR' && !this.noclip) {
      const spin = spinAt(this.level, next.x, next.y, next.facing, Math.floor(Math.random() * 4));
      if (spin !== null) this.pose_ = { level: this.id_, ...next, facing: spin };
      else this.follow(next.x, next.y, next.facing);
    }
    return this.pose_;
  }
  /** Stairs, drops and teleports (`passageAt`). The mirror phase is re-based so it does not jump. */
  private follow(x: number, y: number, facing: number): void {
    const to = passageAt(this.level, this.levelNo, x, y);
    const target = to && this.dungeon.get(to.level);
    if (!to || !target) return;
    const phase = mirrorPhase(x, y, facing, this.origin);
    this.origin = { x: to.x + phase, y: to.y, facing };
    this.levelNo = to.level;
    this.id_ = target.id;
    this.level = target.level;
    this.pose_ = { level: target.id, x: to.x, y: to.y, facing: facing as Facing };
  }
  setPose(pose: Pose): void { this.pose_ = pose; }
  setNoclip(on: boolean): void { this.noclip = on; }
  interactCodes(): string[] { return ['Space']; }
  automapCodes(): string[] { return []; }
  pick(): void { /* no hotspots */ }

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    const { x, y } = this.pose_;
    const f = this.pose_.facing as Facing;
    const sc = this.scenes.get(this.levelNo)!;
    const art: EdArt = { walls: this.art.normal, wallsMirrored: this.art.mirror, slots: this.wallSlots, main: sc.main, eve: sc.eve, monsters: sc.monsters };
    const px = renderScene(sc.level, art, this.sceneTables, sc.eveIndex, x, y, f, mirrorPhase(x, y, f, this.origin));
    const img = ctx.createImageData(VIEW_W, VIEW_H);
    for (let i = 0; i < px.length; i++) {
      const c = this.palette_[px[i]];
      img.data[i * 4] = c.r; img.data[i * 4 + 1] = c.g; img.data[i * 4 + 2] = c.b; img.data[i * 4 + 3] = 255;
    }
    ctx.canvas.width = VIEW_W;
    ctx.canvas.height = VIEW_H;
    ctx.putImageData(img, 0, 0);
  }
}

export async function loadEvilsDoomView(assetBase: string, levelId: number, startPose: Pose | null): Promise<EvilsDoomView> {
  const dungeons = await fetchJSON<DungeonJson[]>(`${assetBase}/walker/dungeons.json`);
  const dn = dungeons.find((d) => d.levels.some((l) => l.id === levelId)) ?? dungeons[0];
  const lv = dn.levels.find((l) => l.id === levelId) ?? dn.levels[0];
  const artJ = await fetchJSON<{ data: string }>(`${assetBase}/walker/art/${dn.wal}.json`);
  const normal = fromB64(artJ.data);
  const art: Art = { normal, mirror: mirrorArt(normal, dn.slots) };
  const pose = startPose && startPose.level === lv.id ? startPose : null;
  const sceneJ = await fetchJSON<SceneJson>(`${assetBase}/walker/scene/${dn.tag}.json`);
  const tables = Object.fromEntries(Object.entries(sceneJ.tables).map(([k, v]) => [k, fromB64(v)])) as unknown as EdSceneTables;
  const main = fromB64(sceneJ.main);
  const eveFiles = sceneJ.eveFiles.map(fromB64);
  const monsterData = new Map(Object.entries(sceneJ.monsterFiles).map(([k, v]) => [k, fromB64(v)]));
  const mains = new Map(Object.entries(sceneJ.doorSets).map(([k, v]) => [k, composeMain(main, fromB64(v), tables)]));
  const scenes = new Map(dn.levels.map((l) => [l.level, {
    level: {
      grid: fromB64(l.grid), doors: l.doors, links: l.links, passages: l.links, faces: l.faces, eves: l.eves,
      monsters: l.monsters, rawMonsterFacing: l.rawMonsterFacing, monsterFrame: l.monsterFrame,
    },
    monsters: l.monsterFiles.map((n) => monsterData.get(n)!),
    main: mains.get(l.door)!, eve: eveFiles[l.eve]!, eveIndex: l.eve,
  }] as const));
  const levels = new Map(dn.levels.map((l) => [l.level, { id: l.id, level: scenes.get(l.level)!.level }] as const));
  const view = new EvilsDoomView(dn.name, lv.level, lv.id, levels.get(lv.level)!.level, dn.slots, art, tables, dn.palette, lv.start, pose);
  view.scenes = scenes;
  view.dungeon = levels;
  return view;
}
