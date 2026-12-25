/**
 * `npx tsx tools/theronsquest/pcecd/verify-view.ts [dungeon...] [--mirror] [--turned] [--dump N]`
 *
 * Compose every captured view again with `view.ts` and count the pictures
 * equal pixel for pixel. The captures are `export-views.ts`'s output, from the
 * program's own drawer.
 *
 * Null controls: `--turned` composes the next facing for each capture,
 * `--mirror` draws with the wall parity exchanged.
 */
import { existsSync, readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { openDisc } from './disc.ts';
import { QUEST_COUNT } from './dungeon.ts';
import { ViewRenderer } from './view.ts';
import { newGameDungeon } from './views.ts';
import { VIEW } from './machine.ts';
import type { ViewSheet } from './export-views.ts';

const args = process.argv.slice(2);
const flag = (name: string): boolean => {
  const i = args.indexOf(name);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
const turned = flag('--turned');
const mirror = flag('--mirror');
const dumpAt = args.indexOf('--dump');
let dumps = dumpAt >= 0 ? Number(args.splice(dumpAt, 2)[1]) : 0;
const quests = args.length ? args.map((a) => Number(a) - 1) : Array.from({ length: QUEST_COUNT }, (_, q) => q);

const disc = openDisc();
let total = 0;
let equal = 0;
let fields = 0;
let text = 0;
for (const q of quests) {
  // The captures show the dungeon as a new game leaves it: the program removes
  // some things and switches off some sensors.
  const { block, quest, colours } = newGameDungeon(disc, q);
  const view = new ViewRenderer(block, quest);
  view.mirrored = mirror;
  let qTotal = 0;
  let qEqual = 0;
  quest.maps.forEach((map, m) => {
    const base = `public/assets/theronsquest/pcecd/views/quest${q + 1}/map${m}`;
    if (!existsSync(`${base}.json`)) return;
    const sheet = JSON.parse(readFileSync(`${base}.json`, 'utf8')) as ViewSheet;
    const png = PNG.sync.read(readFileSync(`${base}.png`));
    sheet.views.forEach((ways, at) => {
      ways.forEach((picture, direction) => {
        if (picture < 0) return;
        const pose = { map: m, x: at % map.width, y: Math.floor(at / map.width), direction };
        if (turned) pose.direction = (direction + 1) & 3;
        const left = (picture % sheet.columns) * VIEW.width;
        const top = Math.floor(picture / sheet.columns) * VIEW.height;
        const same = (pixels: Uint8Array): boolean => {
          for (let y = 0; y < VIEW.height; y++) {
            for (let x = 0; x < VIEW.width; x++) {
              const i = ((top + y) * png.width + left + x) * 4;
              const [r, g, b] = colours[pixels[y * VIEW.width + x]!]!;
              if (png.data[i] !== r || png.data[i + 1] !== g || png.data[i + 2] !== b) return false;
            }
          }
          return true;
        };
        qTotal++;
        // The field's animation counter at capture time is not recorded.
        let ok = false;
        let animated = false;
        for (const phase of [0, 2, 3, 1]) {
          // Two passes, as at capture: the second starts with what the first left.
          view.phase = phase;
          view.render(pose);
          view.phase = phase;
          const made = view.render(pose);
          ok = same(made.pixels);
          animated = made.fields > 0;
          if (ok || !animated) break;
        }
        if (ok) {
          qEqual++;
          if (animated) fields++;
        } else {
          view.phase = 0;
          if (view.render(pose).missing.has('wall text')) text++;
          else if (dumps-- > 0) console.log('differs', q + 1, JSON.stringify(pose));
        }
      });
    });
  });
  console.log(`dungeon ${q + 1}: ${qEqual} of ${qTotal}`);
  total += qTotal;
  equal += qEqual;
}
console.log(`equal ${equal} of ${total}; ${fields} of them hold a teleporter field (at one of its phases)`);
console.log(`not equal: ${total - equal}, of which ${text} face writing the renderer does not spell out`);
disc.close();
