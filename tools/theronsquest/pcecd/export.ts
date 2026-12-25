/**
 * `npx tsx tools/theronsquest/pcecd/export.ts`
 *
 * Reads data/theronsquest/pcecd/tq.cue (from `chdman extractcd`), writes one
 * JSON per dungeon to public/assets/theronsquest/pcecd/dungeons/ and one
 * top-down picture per map to build/theronsquest/maps/ (both gitignored).
 * Also writes what the view renderer draws from, per dungeon, to
 * public/assets/theronsquest/pcecd/view/: the dungeon's program block (read as
 * data; none of it is run in the browser), its maps and colours. The remake
 * shell gets the same with the start position as JSON in remake/.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { writePNG } from '@seer-project/pipeline';
import { openDisc } from './disc.ts';
import { newGameDungeon } from './views.ts';
import { blockLba } from './oracle.ts';
import { BANK_SECTORS, bankLba, parseQuest, pitCheck, QUEST_COUNT, startPosition, teleporterCheck, type QuestMap } from './dungeon.ts';

const CELL = 8;
const COLOURS: [number, number, number][] = [
  [40, 40, 48], [176, 160, 128], [20, 20, 20], [80, 140, 220],
  [150, 90, 40], [190, 80, 200], [110, 110, 90], [0, 0, 0],
];

function render(map: QuestMap): { rgba: Uint8Array; width: number; height: number } {
  const width = map.width * CELL;
  const height = map.height * CELL;
  const rgba = new Uint8Array(width * height * 4);
  const put = (px: number, py: number, [r, g, b]: [number, number, number]) => rgba.set([r, g, b, 255], (py * width + px) * 4);
  map.columns.forEach((cells, x) => {
    cells.forEach((v, y) => {
      for (let dy = 0; dy < CELL; dy++) {
        for (let dx = 0; dx < CELL; dx++) {
          const edge = dx === CELL - 1 || dy === CELL - 1;
          const [r, g, b] = COLOURS[v >> 5]!;
          put(x * CELL + dx, y * CELL + dy, edge ? [r >> 1, g >> 1, b >> 1] : [r, g, b]);
        }
      }
      if (v & 0x10) for (let dy = 2; dy < 5; dy++) for (let dx = 2; dx < 5; dx++) put(x * CELL + dx, y * CELL + dy, [255, 220, 60]);
    });
  });
  return { rgba, width, height };
}

/** All maps of a dungeon on one sheet, three pixels of margin apart. */
function sheet(images: { rgba: Uint8Array; width: number; height: number }[]) {
  const width = images.reduce((s, i) => s + i.width + CELL, CELL);
  const height = Math.max(...images.map((i) => i.height)) + 2 * CELL;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  let x = CELL;
  for (const im of images) {
    for (let y = 0; y < im.height; y++) rgba.set(im.rgba.subarray(y * im.width * 4, (y + 1) * im.width * 4), ((y + CELL) * width + x) * 4);
    x += im.width + CELL;
  }
  return { rgba, width, height };
}

const OUT = 'public/assets/theronsquest/pcecd/dungeons';
const PICS = 'build/theronsquest/maps';
const VIEW_OUT = 'public/assets/theronsquest/pcecd/view';
const REMAKE_OUT = 'public/assets/theronsquest/pcecd/remake';
mkdirSync(REMAKE_OUT, { recursive: true });
mkdirSync(OUT, { recursive: true });
mkdirSync(PICS, { recursive: true });
mkdirSync(VIEW_OUT, { recursive: true });
const disc = openDisc();
for (let q = 0; q < QUEST_COUNT; q++) {
  const quest = parseQuest(disc.read(bankLba(q), BANK_SECTORS));
  const start = startPosition(disc.read(blockLba(q), 4));
  writeFileSync(`${OUT}/quest${q + 1}.json`, JSON.stringify({ start, counts: quest.counts, maps: quest.maps }));
  const images = quest.maps.map(render);
  images.forEach((im, m) => writePNG(`${PICS}/quest${q + 1}-map${m}.png`, im.rgba, im.width, im.height));
  const all = sheet(images);
  writePNG(`${PICS}/quest${q + 1}.png`, all.rgba, all.width, all.height);
  // What the walker's renderer draws from: the dungeon as a new game leaves it.
  const live = newGameDungeon(disc, q, true);
  writeFileSync(`${VIEW_OUT}/quest${q + 1}.bin`, live.block);
  writeFileSync(`${VIEW_OUT}/quest${q + 1}.json`, JSON.stringify({ colours: live.colours, maps: live.quest.maps }));
  // The remake's copy: the same, with the start, in one file the shell can fetch.
  writeFileSync(
    `${REMAKE_OUT}/quest${q + 1}.json`,
    JSON.stringify({ start, colours: live.colours, maps: live.quest.maps, block: Buffer.from(live.block).toString('base64') }),
  );
  const c = quest.closure;
  const tp = teleporterCheck(quest);
  const pit = pitCheck(quest);
  console.log(
    `quest ${q + 1}: ${quest.maps.length} maps ${quest.maps.map((m) => `${m.width}x${m.height}@${m.level}`).join(' ')}\n` +
      `  lists ${c.listed}, things ${c.reached}, dup ${c.duplicates}, bad ${c.badRefs}, unreached free ${c.unreachedFree} other ${c.unreachedOther}\n` +
      `  teleporters ${tp.good}/${tp.total} (x/y swapped ${teleporterCheck(quest, true).good}); ` +
      `pits ${pit.good}/${pit.total} (no offsets ${pitCheck(quest, false).good})`,
  );
}
disc.close();
