/**
 * Dungeon Master: Theron's Quest (PC Engine CD) `GameView`.
 *
 * The view is composed from the user's pieces by the project's own renderer
 * (tools/theronsquest/pcecd/view.ts), from the dungeon as play.ts keeps it:
 * stairs, pits, teleporters, doors, wall switches and floor plates work, for a
 * party with empty hands. Creature groups stand where the dungeon puts them,
 * in their plain pose, and block the way; they do not move or fight. The
 * writing straight ahead on a wall is not drawn.
 *
 * Controls: W/Up forward, S/Down back, A/D strafe, Q/E or Left/Right turn.
 * A click on the view presses the door button or the wall switch ahead
 * (anywhere on the picture; the game wants the click on the thing itself).
 * Level id = dungeon (0-6) * 16 + map.
 */
import type { DrawItem, KeyStateLike, PieceBankLookup, Pose, RGBAColor } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { GameView } from './games.ts';
import type { Quest, QuestMap, Start } from '../theronsquest/pcecd/dungeon.ts';
import { WINDOW_HEIGHT, WINDOW_WIDTH } from '../theronsquest/pcecd/blit.ts';
import { ViewRenderer } from '../theronsquest/pcecd/view.ts';
import { COMMANDS, Play, type Pose as Position } from '../theronsquest/pcecd/play.ts';
import { objectTypes } from '../theronsquest/pcecd/objects.ts';

const DUNGEONS = 7;
const STEP_COOLDOWN_MS = 175;
/** One pass of the game's loop (door quarter steps and switch delays count these). */
const PASS_MS = 166;

const levelId = (dungeon: number, map: number): number => dungeon * 16 + map;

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

interface Drawer {
  block: Uint8Array;
  /** The maps as a new game leaves them. */
  maps: QuestMap[];
  colours: number[][];
}

async function loadDrawer(assetBase: string, q: number): Promise<Drawer> {
  const base = `${assetBase}/view/quest${q + 1}`;
  const [data, bin] = await Promise.all([
    fetchJSON<{ colours: number[][]; maps: QuestMap[] }>(`${base}.json`),
    fetch(`${base}.bin`),
  ]);
  if (!bin.ok) throw new Error(`GET ${base}.bin -> ${bin.status} ${bin.statusText}`);
  const block = new Uint8Array(await bin.arrayBuffer());
  return { block, maps: data.maps, colours: data.colours };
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
  private clock = 0;
  /** Counts changes to the dungeon, to know when to draw again. */
  private changes = 0;
  private noclip = false;
  private pending: Pose | null = null;
  private message: string | null = null;
  private readonly session: Session;
  private readonly play: Play;
  private drawn: { key: string; image: ImageData } | null = null;
  private readonly quest: number;
  /** The map this view was loaded for; the walker loads again for another. */
  private shownMap: number;

  constructor(quest: number, session: Session) {
    this.quest = quest;
    this.session = session;
    this.play = session.play;
    this.shownMap = session.play.pose.map;
  }

  private get at(): Position {
    return this.play.pose;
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
    this.clock = Math.min(this.clock + dtMs, 8 * PASS_MS);
    const before = JSON.stringify(this.at);
    for (; this.clock >= PASS_MS; this.clock -= PASS_MS) {
      const busy = this.play.events.length;
      this.play.tick();
      if (busy) this.changes++;
    }
    this.cooldown = Math.max(0, this.cooldown - dtMs);
    if (this.cooldown <= 0) this.act(keys);
    if (JSON.stringify(this.at) === before) return null;
    if (this.at.map !== this.shownMap) {
      this.shownMap = this.at.map;
      this.pending = this.pose;
    }
    return this.pose;
  }

  private act(keys: KeyStateLike): void {
    const down = (...codes: string[]) => codes.some((k) => keys.isDown(k));
    const command = down('KeyQ', 'ArrowLeft') ? COMMANDS.left
      : down('KeyE', 'ArrowRight') ? COMMANDS.right
        : down('KeyW', 'ArrowUp') ? COMMANDS.forward
          : down('KeyS', 'ArrowDown') ? COMMANDS.back
            : down('KeyD') ? COMMANDS.sidestepRight
              : down('KeyA') ? COMMANDS.sidestepLeft : 0;
    if (!command) return;
    this.cooldown = STEP_COOLDOWN_MS;
    this.changes++;
    if (this.noclip && command >= COMMANDS.forward) return this.glide((this.at.direction + command - COMMANDS.forward) & 3);
    const { map, x, y, direction } = this.at;
    this.play.command(command);
    const still = this.at.map === map && this.at.x === x && this.at.y === y && this.at.direction === direction;
    if (still && command >= COMMANDS.forward) this.message = 'Blocked.';
  }

  /** One square through anything, without its effects (noclip). */
  private glide(way: number): void {
    const x = this.at.x + [0, 1, 0, -1][way]!;
    const y = this.at.y + [-1, 0, 1, 0][way]!;
    if (this.play.maps[this.at.map]!.columns[x]?.[y] !== undefined) this.play.pose = { ...this.at, x, y };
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
    this.play.pose = { map: pose.level % 16, x: pose.x, y: pose.y, direction: pose.facing };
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
  pick(): void {
    const facing = this.at.direction;
    const map = this.play.maps[this.at.map]!;
    const v = map.columns[this.at.x + [0, 1, 0, -1][facing]!]?.[this.at.y + [-1, 0, 1, 0][facing]!];
    if (v !== undefined && v >> 5 === 4) this.play.pressDoorButton();
    else this.play.clickWall();
    this.changes++;
  }

  renderCanvas(ctx: CanvasRenderingContext2D): void {
    const key = `${this.at.map},${this.at.x},${this.at.y},${this.at.direction},${this.changes}`;
    // Drawn once per change: the teleporter field steps with every drawing.
    if (this.drawn?.key !== key) {
      const { pixels } = this.session.view.render(this.at);
      const image = new ImageData(WINDOW_WIDTH, WINDOW_HEIGHT);
      pixels.forEach((c, i) => image.data.set([...this.session.colours[c]!, 255], i * 4));
      this.drawn = { key, image };
    }
    ctx.canvas.width = WINDOW_WIDTH;
    ctx.canvas.height = WINDOW_HEIGHT;
    ctx.putImageData(this.drawn.image, 0, 0);
  }
}

/** The dungeon in play; it survives the reload for another of its maps. */
interface Session {
  quest: number;
  play: Play;
  view: ViewRenderer;
  colours: number[][];
}
let session: Session | null = null;

export async function loadTheronsQuestView(assetBase: string, level: number, startPose: Pose | null): Promise<GameView> {
  const quest = Math.min(DUNGEONS - 1, Math.floor(level / 16));
  // A level picked by hand (no pose) starts the dungeon afresh.
  if (startPose && session?.quest === quest) return new TheronsQuestView(quest, session);
  const data = await loadDungeon(assetBase, quest);
  const drawer = await loadDrawer(assetBase, quest);
  const m = drawer.maps[level % 16] ? level % 16 : 0;
  const open = () => {
    const map = drawer.maps[m]!;
    for (let x = 0; x < map.width; x++) for (let y = 0; y < map.height; y++) if (map.columns[x]![y]! >> 5 === 1) return { x, y };
    return { x: 0, y: 0 };
  };
  let at: Position;
  if (startPose) at = { map: m, x: startPose.x, y: startPose.y, direction: startPose.facing };
  else if (m === data.start.map) at = data.start;
  else at = { map: m, ...open(), direction: 0 };
  const play = new Play(drawer.maps, at, objectTypes(drawer.block));
  // A new game arrives on its square, a teleporter that moves the party at once.
  if (!startPose && m === data.start.map) {
    play.arrive();
    play.tick();
  }
  session = { quest, play, view: new ViewRenderer(drawer.block, { maps: play.maps }), colours: drawer.colours };
  return new TheronsQuestView(quest, session);
}
