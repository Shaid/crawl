/**
 * Waxworks (Amiga): the walker's map and room pictures.
 *
 * Usage: npx tsx tools/waxworks/amiga/export-maze.ts [dataDir]
 * Writes public/assets/waxworks/amiga/data/maze.json and maze/z<zone>.png with
 * `tools/shared/horrorsoft-maze.ts`; the formats are in docs/horrorsoft-scripts.md.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { exportMaze, type MazeOptions } from '../../shared/horrorsoft-maze.ts';
import type { MazeFile } from './maze-map.ts';

export const WAXWORKS_MAZE: MazeOptions = { minRooms: 5 };

export const exportWaxworksMaze = (dataDir: string): Promise<MazeFile> => exportMaze('waxworks', dataDir, WAXWORKS_MAZE);

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = resolve(process.argv[2] ?? 'data/waxworks/amiga/data');
  if (!existsSync(dataDir)) throw new Error(`no data dir ${dataDir}`);
  exportWaxworksMaze(dataDir).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
