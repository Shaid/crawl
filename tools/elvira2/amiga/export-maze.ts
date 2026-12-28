/**
 * Elvira II: The Jaws of Cerberus (Amiga): the walker's map and room pictures.
 *
 * Usage: npx tsx tools/elvira2/amiga/export-maze.ts [dataDir]
 * Writes public/assets/elvira2/amiga/data/maze.json and maze/z<zone>.png with
 * `tools/shared/horrorsoft-maze.ts`; the formats are in docs/horrorsoft-scripts.md.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { exportMaze, type MazeOptions } from '../../shared/horrorsoft-maze.ts';
import type { MazeFile } from '../../waxworks/amiga/maze-map.ts';

export const ELVIRA2_MAZE: MazeOptions = {
  minRooms: 2,
  // Squares at which two typed commands of the game's own script 0 put the player.
  mazeStarts: [
    { maze: 744, cell: 3240, facing: 1 },
    { maze: 760, cell: 193, facing: 2 },
  ],
  // HYPOTHESIS: no script names the square room 452 leads to.
  doorwayCells: [{ room: 452, cell: 3240 }],
};

export const exportElvira2Maze = (dataDir: string): Promise<MazeFile> => exportMaze('elvira2', dataDir, ELVIRA2_MAZE);

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = resolve(process.argv[2] ?? 'data/elvira2/amiga/data');
  if (!existsSync(dataDir)) throw new Error(`no data dir ${dataDir}`);
  exportElvira2Maze(dataDir).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
