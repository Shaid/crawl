/**
 * Dungeon Master: Theron's Quest (PC Engine CD) `GameView`.
 *
 * Shows the pictures the program's own drawer made for each square and
 * direction (tools/theronsquest/pcecd/export-views.ts); no view is composed
 * here, so doors, objects and buttons look as on a new game and creatures are
 * absent. Movement follows the Dungeon Master rules as far as the data is
 * understood: walls and closed doors block, teleporters for the party and open
 * pits move it. Stairs do not move it yet.
 *
 * Controls: W/Up forward, S/Down back, A/D strafe, Q/E or Left/Right turn.
 * Level id = dungeon (0-6) * 16 + map.
 */
import type { DrawItem, KeyStateLike, PieceBankLookup, Pose, RGBAColor } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import type { Quest, QuestMap, Start } from '../theronsquest/pcecd/dungeon.ts';
import type { ViewSheet } from '../theronsquest/pcecd/export-views.ts';
import { levelId, step, type Position } from '../theronsquest/pcecd/walk.ts';

const DUNGEONS = 7;
const STEP_COOLDOWN_MS = 175;

interface DungeonJson {
  start: Start;
  maps: Quest['maps'];
}

async function fetchJSON<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

const loadDungeon = (assetBase: string, q: number) => fetchJSON<DungeonJson>(`${assetBase}/dungeons/quest${q + 1}.json`);

export async function theronsQuestLevelList(assetBase: string): Promise<Array<{ id: number; label: string }>> {
  const all = await Promise.all(Array.from({ length: DUNGEONS }, (_, q) => loadDungeon(assetBase, q)));
  return all.flatMap((d, q) =>
    d.maps.map((m, i) => ({ id: levelId(q, i), label: `Dungeon ${q + 1}, map ${i} (${m.width}x${m.height})` })),
  );
}

interface Sheet {
  info: ViewSheet;
  image: HTMLImageElement;
}

async function loadSheet(assetBase: string, q: number, m: number): Promise<Sheet> {
  const base = `${assetBase}/views/quest${q + 1}/map${m}`;
  const info = await fetchJSON<ViewSheet>(`${base}.json`);
  const image = new Image();
  image.src = `${base}.png`;
  await image.decode();
  return { info, image };
}

class TheronsQuestView implements GameView {
  readonly id = 'theronsquest';
  readonly gameLabel = "Dungeon Master: Theron's Quest";
  readonly items: DrawItem[] = [];
  readonly banks: PieceBankLookup = {};
  readonly slots = { schemaVersion: 1, banks: [], slotRows: [] } as unknown as SlotTableFile;
  readonly palette: RGBAColor[] = [];
  private tick = 0;
  private cooldown = 0;
  private noclip = false;
  private pending: Pose | null = null;
  private message: string | null = null;
  private readonly maps: QuestMap[];
  private readonly sheet: Sheet;
  private readonly quest: number;
  private at: Position;

  constructor(quest: number, maps: QuestMap[], sheet: Sheet, at: Position) {
    this.quest = quest;
    this.maps = maps;
    this.sheet = sheet;
    this.at = at;
  }

  get levelId(): number {
    return levelId(this.quest, this.at.map);
  }
  get levelLabel(): string {
    return `Dungeon ${this.quest + 1}, map ${this.at.map}`;
  }
  get pose(): Pose {
    return { level: this.levelId, x: this.at.x, y: this.at.y, facing: this.at.direction as Pose['facing'] };
  }
  get currentTick(): number {
    return this.tick;
  }

  update(dtMs: number, keys: KeyStateLike): Pose | null {
    this.tick += dtMs;
    this.cooldown = Math.max(0, this.cooldown - dtMs);
    if (this.cooldown > 0) return null;
    const down = (...codes: string[]) => codes.some((k) => keys.isDown(k));
    const f = this.at.direction;
    const turn = down('KeyQ', 'ArrowLeft') ? 3 : down('KeyE', 'ArrowRight') ? 1 : 0;
    const way = down('KeyW', 'ArrowUp') ? f : down('KeyS', 'ArrowDown') ? f + 2 : down('KeyD') ? f + 1 : down('KeyA') ? f + 3 : -1;
    if (!turn && way < 0) return null;
    this.cooldown = STEP_COOLDOWN_MS;
    if (turn) {
      this.at = { ...this.at, direction: (f + turn) & 3 };
      return this.pose;
    }
    const next = step(this.maps, this.at, way & 3, this.noclip);
    if (next.message) this.message = next.message;
    if (!next.position) return null;
    const changed = next.position.map !== this.at.map;
    this.at = next.position;
    if (changed) this.pending = this.pose;
    return this.pose;
  }

  takeLevelChange(): Pose | null {
    const p = this.pending;
    this.pending = null;
    return p;
  }
  takeMessage(): string | null {
    const m = this.message;
    this.message = null;
    return m;
  }
  setPose(pose: Pose): void {
    this.at = { map: pose.level % 16, x: pose.x, y: pose.y, direction: pose.facing };
  }
  setNoclip(on: boolean): void {
    this.noclip = on;
  }
  interactCodes(): string[] {
    return [];
  }
  automapCodes(): string[] {
    return [];
  }
  pick(): void {}

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    const { info, image } = this.sheet;
    const map = this.maps[this.at.map]!;
    const n = info.views[this.at.y * map.width + this.at.x]?.[this.at.direction] ?? -1;
    ctx.canvas.width = info.width;
    ctx.canvas.height = info.height;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, info.width, info.height);
    if (n < 0) return; // inside a wall (noclip)
    const sx = (n % info.columns) * info.width;
    const sy = Math.floor(n / info.columns) * info.height;
    ctx.drawImage(image, sx, sy, info.width, info.height, 0, 0, info.width, info.height);
  }
}

export async function loadTheronsQuestView(assetBase: string, level: number, startPose: Pose | null): Promise<GameView> {
  const quest = Math.min(DUNGEONS - 1, Math.floor(level / 16));
  const data = await loadDungeon(assetBase, quest);
  const m = data.maps[level % 16] ? level % 16 : 0;
  const open = () => {
    const map = data.maps[m]!;
    for (let x = 0; x < map.width; x++) for (let y = 0; y < map.height; y++) if (map.columns[x]![y]! >> 5 === 1) return { x, y };
    return { x: 0, y: 0 };
  };
  let at: Position;
  if (startPose) at = { map: m, x: startPose.x, y: startPose.y, direction: startPose.facing };
  else if (m === data.start.map) {
    // A new game stands on the teleporter at the start position, which moves the party at once.
    const landed = step(data.maps, data.start, data.start.direction, false, true).position ?? data.start;
    at = landed;
  } else at = { map: m, ...open(), direction: 0 };
  return new TheronsQuestView(quest, data.maps, await loadSheet(assetBase, quest, at.map), at);
}
