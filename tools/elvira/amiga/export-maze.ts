/**
 * Elvira: Mistress of the Dark (Amiga): the walker's map and room pictures.
 *
 * Usage: npx tsx tools/elvira/amiga/export-maze.ts [dataDir]
 * Writes public/assets/elvira/amiga/data/maze.json and maze/z<zone>.png with
 * `tools/shared/horrorsoft-maze.ts`; the formats are in docs/horrorsoft-scripts.md.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { exportMaze, type MazeOptions } from '../../shared/horrorsoft-maze.ts';
import type { MazeFile } from '../../waxworks/amiga/maze-map.ts';

export const ELVIRA_MAZE: MazeOptions = { minRooms: 2, startInFirstRoom: true };

export const exportElvira1Maze = (dataDir: string): Promise<MazeFile> => exportMaze('elvira', dataDir, ELVIRA_MAZE);

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = resolve(process.argv[2] ?? 'data/elvira/amiga/data');
  if (!existsSync(dataDir)) throw new Error(`no data dir ${dataDir}`);
  exportElvira1Maze(dataDir).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
