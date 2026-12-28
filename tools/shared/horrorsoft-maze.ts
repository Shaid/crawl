/**
 * Walker maps of Elvira, Elvira II and Waxworks (Amiga): the room graph, one picture for every room
 * (or maze square) and facing, and the sheets the pictures are packed on.
 *
 * What a room is, where its exits lead and what it shows comes from `horrorsoft-world.ts` and
 * `horrorsoft-picture-script.ts`, which were compared with the games' programs
 * (docs/horrorsoft-scripts.md). This file only arranges that for `WaxworksView`.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { writeJson, writePNG } from '@seer-project/pipeline';
import { BACK_DIR, layoutRooms, type MazeFile, type MazeRoom, type MazeWorld } from '../waxworks/amiga/maze-map.ts';
import { composePicture, readPictureFile, SCENE, secondFileZone, type PictureEnv, type PictureFile } from './horrorsoft-picture-script.ts';
import { discoverZones, unpackPkd, type RGB } from './horrorsoft-vga.ts';
import { loadWorld, type HorrorsoftGame, type View, type World } from './horrorsoft-world.ts';

const SHEET_COLS = 8;

/** Squares of a grid maze are numbered `maze * CELL_ID_BASE + square`; room numbers stay below it. */
export const CELL_ID_BASE = 10000;
export const cellId = (maze: number, cell: number): number => maze * CELL_ID_BASE + cell;

export interface MazeOptions {
  /** Smallest connected set of rooms that becomes a world. */
  minRooms: number;
  /** Start the walker in the room the new-game script names, facing north. */
  startInFirstRoom?: boolean;
  /** Where the walker starts in a grid maze. */
  mazeStarts?: { maze: number; cell: number; facing: number }[];
  /** Squares for doorways no script names (guesses). */
  doorwayCells?: { room: number; cell: number }[];
}

export interface Sheet {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface BuiltMaze {
  maze: MazeFile;
  /** By zone. */
  sheets: Map<number, Sheet>;
}

/** The user's files of one game, read and unpacked. */
export function openGame(game: HorrorsoftGame, dataDir: string): { world: World; zone: PictureEnv['zone'] } {
  const names = readdirSync(dataDir);
  const read = (name: string): Uint8Array => new Uint8Array(readFileSync(resolve(dataDir, name)));
  const database = read('gameamiga');
  const world = loadWorld(game, {
    program: read('runit'),
    database: game === 'waxworks' ? unpackPkd(database) : database,
    scriptFiles: new Map(names.filter((n) => /^(x?tables?\d\d|x?tbllist)$/i.test(n)).map((n) => [n, read(n)])),
  });

  const files = new Map(discoverZones(names, game === 'waxworks' ? 'waxworks' : 'elvira').map((z) => [z.zone, z]));
  const seconds = new Map<string, Uint8Array>();
  const zones = new Map<number, { first: PictureFile; second: Uint8Array } | undefined>();
  const open = (n: number): { first: PictureFile; second: Uint8Array } | undefined => {
    const own = files.get(n);
    const name = own?.type2 ?? files.get(secondFileZone(game, n, own?.type2 !== undefined))?.type2;
    if (!own?.type1 || !name) return undefined;
    let second = seconds.get(name);
    if (!second) seconds.set(name, (second = unpackPkd(read(name))));
    return { first: readPictureFile(game, unpackPkd(read(own.type1))), second };
  };
  return {
    world,
    zone: (n) => {
      if (!zones.has(n)) zones.set(n, open(n));
      return zones.get(n);
    },
  };
}

/** Every different picture once. Handles count from 1; 0 = nothing was drawn. */
class Pictures {
  readonly zone: PictureEnv['zone'];
  readonly list: { zone: number; script: number; indices: Uint8Array; palette: RGB[] }[] = [];
  private readonly handles = new Map<string, number>();
  asked = 0;
  drawn = 0;
  /** Pictures whose script sets no colours: they show the zone's first ones, a guess. */
  guessedColours = 0;

  constructor(zone: PictureEnv['zone']) {
    this.zone = zone;
  }

  handle(view: View): number {
    if (view.picture === null) return 0;
    this.asked++;
    const c = composePicture(view.picture, { zone: this.zone, ...view });
    if (c.draws === 0) return 0;
    this.drawn++;
    const colours = Uint8Array.from(c.palette.flatMap((p) => [p.r, p.g, p.b]));
    const key = `${view.picture} ${createHash('sha256').update(c.indices).update(colours).digest('hex')}`;
    let handle = this.handles.get(key);
    if (handle === undefined) {
      if (!c.ownPalette) this.guessedColours++;
      handle = this.list.push({
        zone: Math.trunc(view.picture / 100), script: view.picture, indices: c.indices, palette: c.palette,
      });
      this.handles.set(key, handle);
    }
    return handle;
  }

  sheets(): { sheets: Map<number, Sheet>; refs: MazeFile['pictures'] } {
    const byZone = new Map<number, number[]>();
    this.list.forEach(({ zone }, i) => {
      const handles = byZone.get(zone) ?? [];
      handles.push(i + 1);
      byZone.set(zone, handles);
    });
    const sheets = new Map<number, Sheet>();
    const refs: MazeFile['pictures'] = {};
    for (const [zone, handles] of [...byZone].sort(([a], [b]) => a - b)) {
      const width = SHEET_COLS * SCENE.w;
      const height = Math.ceil(handles.length / SHEET_COLS) * SCENE.h;
      const rgba = new Uint8Array(width * height * 4);
      handles.forEach((handle, index) => {
        const { script, indices, palette } = this.list[handle - 1];
        const left = (index % SHEET_COLS) * SCENE.w;
        const top = Math.trunc(index / SHEET_COLS) * SCENE.h;
        for (let y = 0; y < SCENE.h; y++) {
          let at = ((top + y) * width + left) * 4;
          for (let i = y * SCENE.w; i < (y + 1) * SCENE.w; i++) {
            const colour = palette[indices[i]];
            rgba[at++] = colour.r;
            rgba[at++] = colour.g;
            rgba[at++] = colour.b;
            rgba[at++] = 255;
          }
        }
        refs[String(handle)] = { zone, index, script };
      });
      sheets.set(zone, { width, height, rgba });
    }
    return { sheets, refs };
  }
}

/** Sets of rooms that hang together, the largest first. */
function connectedRooms(world: World): number[][] {
  const rooms = new Set(world.rooms());
  const beside = new Map<number, Set<number>>();
  const join = (a: number, b: number): void => void (beside.get(a) ?? beside.set(a, new Set()).get(a))?.add(b);
  for (const room of rooms) {
    for (const { to } of world.exits(room)) {
      if (!rooms.has(to)) continue;
      join(room, to);
      join(to, room);
    }
  }
  const seen = new Set<number>();
  const sets: number[][] = [];
  for (const room of rooms) {
    if (seen.has(room) || !beside.has(room)) continue;
    const set = [room];
    seen.add(room);
    for (const at of set) {
      for (const next of beside.get(at) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        set.push(next);
      }
    }
    sets.push(set.sort((a, b) => a - b));
  }
  return sets.sort((a, b) => b.length - a.length);
}

const withSide = (sides: number, dir: number, state: number): number => (sides & ~(3 << (2 * dir))) | (state << (2 * dir));

/** The map of a game from the user's files in `dataDir`. */
export function buildMaze(game: HorrorsoftGame, dataDir: string, options: MazeOptions): BuiltMaze {
  const { world, zone } = openGame(game, dataDir);
  const pictures = new Pictures(zone);
  const known = new Set(world.rooms());
  const stats: Record<string, number> = { rooms: 0, roomsUncertain: 0 };

  const doorways = world.doorways().flatMap((d) => {
    const cell = d.cell || options.doorwayCells?.find((c) => c.room === d.room)?.cell;
    return cell ? [{ ...d, cell }] : [];
  });

  /** The four pictures of a place, noted in the world's zones. */
  const look = (zones: Record<string, number>, view: (facing: number) => View): Pick<MazeRoom, 'pics' | 'uncertain'> => {
    const views = [0, 1, 2, 3].map(view);
    const pics = views.map((v) => pictures.handle(v));
    for (const pic of pics) {
      if (pic === 0) continue;
      const name = String(pictures.list[pic - 1].zone);
      zones[name] = (zones[name] ?? 0) + 1;
    }
    return { pics, uncertain: views.some((v) => v.gated || v.endless) };
  };

  const worlds: MazeWorld[] = [];
  const sets = connectedRooms(world);
  // Rooms that lead into a maze only hang together with nothing: they share a world.
  const placed = new Set(sets.flat());
  const alone = doorways.map((d) => d.room).filter((room) => !placed.has(room)).sort((a, b) => a - b);
  for (const set of [...sets.filter((s) => s.length >= options.minRooms), ...(alone.length ? [alone] : [])]) {
    const { pos } = layoutRooms(set, (room) => world.exits(room).map((e) => (known.has(e.to) ? e.to : 0)));
    const zones: Record<string, number> = {};
    const rooms = set.map((room): MazeRoom => {
      const exits = [0, 0, 0, 0, 0, 0];
      let doorStates = 0;
      world.exits(room).forEach(({ to, state }, dir) => {
        const doorway = doorways.find((d) => d.room === room && d.direction === dir);
        if (doorway) {
          // Shut when the game starts; the walker has no way to open it, so it stands open here.
          exits[dir] = cellId(doorway.maze, doorway.cell);
          doorStates = withSide(doorStates, dir, 1);
        } else if (known.has(to)) {
          exits[dir] = to;
          doorStates = withSide(doorStates, dir, state);
        }
      });
      const [x, y, z] = pos.get(room) ?? [0, 0, 0];
      const seen = look(zones, (facing) => world.roomView(room, facing));
      if (seen.uncertain) stats.roomsUncertain++;
      return { id: room, x, y, z, exits, doorStates, ...seen };
    });
    stats.rooms += rooms.length;
    const top = Object.entries(zones).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name]) => name);
    const full = Math.round((100 * rooms.filter((r) => r.pics.every(Boolean)).length) / rooms.length);
    const made: MazeWorld = {
      id: worlds.length, zones, rooms,
      label: `World ${worlds.length + 1}: ${rooms.length} rooms, ${full}% fully pictured (zones ${top.join(', ')})`,
    };
    if (options.startInFirstRoom && set.includes(world.firstRoom)) made.start = { id: world.firstRoom, facing: 0 };
    worlds.push(made);
  }
  stats.roomPictures = pictures.asked;
  stats.roomPicturesRendered = pictures.drawn;

  for (const { item: maze, width, height, levels, cells } of world.gridMazes()) {
    Object.assign(stats, { mazeCells: stats.mazeCells ?? 0, mazeUncertainCells: stats.mazeUncertainCells ?? 0, mazePits: stats.mazePits ?? 0 });
    const own = doorways.filter((d) => d.maze === maze);
    const used = (cell: number): boolean => cell > 0 && (cells[cell - 1] !== 0 || own.some((d) => d.cell === cell));
    const start = options.mazeStarts?.find((s) => s.maze === maze);
    for (let level = 0; level < levels; level++) {
      const zones: Record<string, number> = {};
      const rooms: MazeRoom[] = [];
      for (let i = 0; i < width * height; i++) {
        const cell = level * width * height + i + 1;
        if (!used(cell)) continue;
        const exits = [0, 0, 0, 0, 0, 0];
        let doorStates = 0;
        for (let dir = 0; dir < 6; dir++) {
          const state = world.mazeSide(maze, cell, dir);
          const next = world.mazeStep(maze, cell, dir);
          if (state === 0 || !used(next)) continue;
          // A locked way down is a hole in the floor (the scripts ask for it when the party stands there).
          if (dir === 5 && state === 3) {
            stats.mazePits++;
            continue;
          }
          exits[dir] = cellId(maze, next);
          doorStates = withSide(doorStates, dir, state);
        }
        for (const doorway of own) {
          if (doorway.cell !== cell) continue;
          exits[BACK_DIR[doorway.direction]] = doorway.room;
          doorStates = withSide(doorStates, BACK_DIR[doorway.direction], 1);
        }
        const seen = look(zones, (facing) => world.mazeView(maze, cell, facing));
        if (seen.uncertain) stats.mazeUncertainCells++;
        stats.mazeCells++;
        rooms.push({ id: cellId(maze, cell), x: i % width, y: Math.trunc(i / width), z: level, exits, doorStates, ...seen });
      }
      const made: MazeWorld = {
        id: worlds.length, zones, rooms,
        label: `Maze ${maze} (${width}x${height}x${levels}) level ${level + 1} of ${levels}: ${rooms.length} cells`,
      };
      if (start && Math.trunc((start.cell - 1) / (width * height)) === level) {
        made.start = { id: cellId(maze, start.cell), facing: start.facing };
      }
      worlds.push(made);
    }
  }
  if (stats.mazeCells !== undefined) {
    stats.mazePictures = pictures.asked - stats.roomPictures;
    stats.mazeRendered = pictures.drawn - stats.roomPicturesRendered;
  }
  stats.picturesWithGuessedColours = pictures.guessedColours;

  const { sheets, refs } = pictures.sheets();
  return {
    maze: { version: 1, picWidth: SCENE.w, picHeight: SCENE.h, sheetCols: SHEET_COLS, worlds, pictures: refs, stats },
    sheets,
  };
}

/** Writes `data/maze.json` and `maze/z<zone>.png` of a game under public/assets/. */
export async function exportMaze(game: HorrorsoftGame, dataDir: string, options: MazeOptions): Promise<MazeFile> {
  const { maze, sheets } = buildMaze(game, dataDir, options);
  const out = resolve('public/assets', game, 'amiga');
  mkdirSync(resolve(out, 'maze'), { recursive: true });
  mkdirSync(resolve(out, 'data'), { recursive: true });
  for (const [zone, s] of sheets) await writePNG(resolve(out, 'maze', `z${zone}.png`), s.rgba, s.width, s.height);
  await writeJson(resolve(out, 'data', 'maze.json'), maze);
  const { stats } = maze;
  console.log(
    `${game}/amiga maze: ${maze.worlds.length} worlds, ${stats.rooms} rooms, ${Object.keys(maze.pictures).length} pictures in ` +
      `${sheets.size} sheets, ${stats.roomPicturesRendered}/${stats.roomPictures} room pictures drawn, ${stats.roomsUncertain} rooms unsure`,
  );
  return maze;
}
