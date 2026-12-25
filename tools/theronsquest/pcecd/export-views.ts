/**
 * `npx tsx tools/theronsquest/pcecd/export-views.ts [dungeon...] [--map N]`
 *
 * One first-person picture per open square and direction, captured from the
 * program's own drawer, stored once per distinct picture. Writes
 * public/assets/theronsquest/pcecd/views/quest<N>/map<M>.{png,json}
 * (gitignored). About two minutes per dungeon; existing maps are skipped
 * unless a map is named.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { writePNG } from '@seer-project/pipeline';
import { openDisc } from './disc.ts';
import { QUEST_COUNT, type QuestMap } from './dungeon.ts';
import { VIEW, type Machine } from './machine.ts';
import { openMachine } from './views.ts';

const COLUMNS = 8;

export interface ViewSheet {
  width: number;
  height: number;
  columns: number;
  /** `views[y * mapWidth + x][direction]`: picture number, or -1 (wall). */
  views: number[][];
}

function exportMap(machine: Machine, map: QuestMap, m: number, dir: string): number {
  const pictures: Uint8Array[] = [];
  const seen = new Map<string, number>();
  const views: number[][] = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const open = map.columns[x]![y]! >> 5 !== 0;
      views.push([0, 1, 2, 3].map((direction) => {
        if (!open) return -1;
        machine.setPose({ map: m, x, y, direction });
        const rgba = machine.rgba(machine.view());
        const key = Buffer.from(rgba).toString('base64');
        let n = seen.get(key);
        if (n === undefined) {
          n = pictures.push(rgba) - 1;
          seen.set(key, n);
        }
        return n;
      }));
    }
  }
  const count = Math.max(1, pictures.length);
  const width = VIEW.width * Math.min(COLUMNS, count);
  const height = VIEW.height * Math.ceil(count / COLUMNS);
  const sheet = new Uint8Array(width * height * 4);
  pictures.forEach((p, n) => {
    const left = (n % COLUMNS) * VIEW.width;
    const top = Math.floor(n / COLUMNS) * VIEW.height;
    for (let row = 0; row < VIEW.height; row++) {
      sheet.set(p.subarray(row * VIEW.width * 4, (row + 1) * VIEW.width * 4), ((top + row) * width + left) * 4);
    }
  });
  writePNG(`${dir}/map${m}.png`, sheet, width, height);
  const out: ViewSheet = { width: VIEW.width, height: VIEW.height, columns: Math.min(COLUMNS, count), views };
  writeFileSync(`${dir}/map${m}.json`, JSON.stringify(out));
  return pictures.length;
}

const args = process.argv.slice(2);
const only = args.includes('--map') ? Number(args.splice(args.indexOf('--map'), 2)[1]) : undefined;
const quests = args.length ? args.map((a) => Number(a) - 1) : Array.from({ length: QUEST_COUNT }, (_, q) => q);
const disc = openDisc();
for (const q of quests) {
  const dir = `public/assets/theronsquest/pcecd/views/quest${q + 1}`;
  mkdirSync(dir, { recursive: true });
  const { machine, quest } = openMachine(disc, q);
  quest.maps.forEach((map, m) => {
    if (only !== undefined ? m !== only : existsSync(`${dir}/map${m}.json`)) return;
    const n = exportMap(machine, map, m, dir);
    console.log(`dungeon ${q + 1} map ${m}: ${n} pictures`);
  });
}
disc.close();
