/**
 * MM1 on the MM2 engine, round R4 `m1m2-services` / `m1m2-items` (docs/mm1-on-mm2/design.md 4.2, 5, 8 R4): the rows of MM2's data image the builder
 * rewrites so MM2's own service and treasure routines (rules3 / rules8, harness) serve MM1's content. All values come from the user's MM.EXE at load
 * (`townTables`, town-tables.ts: the reader of tools/mm1/export-events.ts) through the integer tables of tables/items.ts; the rows are MM2's own (addresses cited, game-rules 17).
 *
 * - Blacksmith (opcode 0x0E selector 6): list 1 = MM1 weapons list A, list 2 = the same list (MM1 has one weapons list; MM2's calendar plus applies),
 *   list 3 = MM1 armour list B, list 4 = MM1 misc list C. Plus bytes = the item's MM2 instance flags; list 4's counts (charges) = MM1's maximum charges.
 * - Temple rate word A4-26388[town] = MM1's heal price / the lowest MM1 heal price (MM2 multiplies its own prices by it); spells kept.
 * - Tavern food word A4-26434[town] = MM1's food price per member x 6; rumours stay MM2's (accepted oddity, design 5).
 * - Hall: MM2 halls have no level limit (eligibility = XP only, game-rules 17.2); the rows are kept (corrects design 5's "hall level limits").
 * - Loot (CODE+0x12206): each class row's ranges scaled to the ids MM1 fills (`lootRows`); the helm / gauntlet row E (no MM1 items) is never picked.
 * - Fly (A4-28976, region * 4 + spot): MM1's overland sector of that letter and number. Nature's Gate (A4-28930 screens, A4-28917 squares): MM1's overland
 *   arrivals in screen order. Town Portal needs nothing (screen = town key - 1 = MM1's town screens). Travel bits stay blocked (tables/overland.ts).
 */
import { g } from '../mm2/rules-mem.ts';
import { DATA_BASE } from '../mm2/remake/image.ts';
import type { Mm2World } from '../mm2/remake/engine.ts';
import { townTables } from './town-tables.ts';
import { MM1_STARTS } from '../mm1/starts.ts';
import { MM2_CLASS, MM1_ITEM_TO_MM2 } from './tables/items.ts';
import { mm1ItemRec } from './content.ts';
import type { Mm1Data } from './world.ts';

const rd = (img: Uint8Array, off: number) => img[g(off) - DATA_BASE];
const wr = (img: Uint8Array, off: number, v: number) => { img[g(off) - DATA_BASE] = v & 0xff; };
const wr16 = (img: Uint8Array, off: number, v: number) => { wr(img, off, v >> 8); wr(img, off + 1, v); };

/** MM2 blacksmith lists (rules8 `STOCK`): ids, plus / counts */
export const SHOP_LISTS = { L1: [-26862, -26832], L2: [-26682, -26682], L3: [-26802, -26772], L4: [-26742, -26712] } as const;
/** the loot rows' classes in MM2's order (A4-28108: base, range at tier 0, 1, 2) */
export const LOOT_CLASSES = ['A', 'B', 'R', 'C', 'D', 'E', 'M'] as const;
export const MM1_TOWNS = ['sorpigal', 'portsmit', 'algary', 'dusk', 'erliquin'];

/** the number of MM2 ids of class `c` an MM1 item owns */
export function filled(c: keyof typeof MM2_CLASS): number {
  const [lo, hi] = MM2_CLASS[c], ids = new Set(MM1_ITEM_TO_MM2.map(v => v & 0xff));
  let n = 0; for (let i = lo; i <= hi; i++) if (ids.has(i)) n++;
  return n;
}
/** a loot row's ranges scaled from MM2's class size to the ids MM1 fills (at least 1, at most the filled count); row E is closed by its threshold */
export function lootRow(c: keyof typeof MM2_CLASS, ranges: number[]): number[] {
  const [lo, hi] = MM2_CLASS[c], cap = hi - lo + 1 + (c === 'M' ? 1 : 0), n = filled(c);
  return ranges.map(r => (n ? Math.max(1, Math.min(n, Math.round((r * n) / cap))) : r));
}

export interface ContentInfo { townScreens: number[]; loot: number[][]; fly: number[]; gate: [number, number][] }

export function patchContent(img: Uint8Array, mm1: Mm1Data, mm2: Mm2World): ContentInfo {
  void mm2;
  const tt = townTables(mm1.exe.subarray(0x200));
  const townScreens = MM1_TOWNS.map(n => mm1.slugs.indexOf(n));
  // ---- blacksmith ----
  const [A, B, C] = tt.shopStock;
  townScreens.forEach((s, t) => {
    if (s < 0 || s > 4) return;
    const put = (l: keyof typeof SHOP_LISTS, ids: number[], count: (id: number) => number) => ids.forEach((id, i) => {
      const v = MM1_ITEM_TO_MM2[id] ?? 0;
      wr(img, SHOP_LISTS[l][0] + s * 6 + i, v & 0xff);
      if (l !== 'L2') wr(img, SHOP_LISTS[l][1] + s * 6 + i, count(id));
    });
    const flags = (id: number) => { const f = (MM1_ITEM_TO_MM2[id] ?? 0) >> 8; return f === 0xff ? 0 : f; };
    put('L1', A.towns[t], flags); put('L2', A.towns[t], flags); put('L3', B.towns[t], flags);
    put('L4', C.towns[t], id => mm1ItemRec(mm1.exe, id).charges);
    // temple rate and food price
    const heal = tt.temple.healInjuredOrAiling, low = Math.min(...heal.filter(Boolean));
    wr16(img, -26388 + 2 * s, Math.max(1, Math.round(heal[t] / low)));
    wr16(img, -26434 + 2 * s, tt.foodPricePerMember[t] * 6);
  });
  // ---- loot rows ----
  const loot: number[][] = [];
  LOOT_CLASSES.forEach((c, k) => {
    const at = -28108 + 4 * k, ranges = [1, 2, 3].map(i => rd(img, at + i));
    const row = lootRow(c, ranges);
    row.forEach((v, i) => wr(img, at + 1 + i, v));
    loot.push([rd(img, at), ...row]);
  });
  wr(img, -28118 + 5, rd(img, -28118 + 4));   // row E: threshold equal to row D's, never chosen
  // ---- travel ----
  const fly: number[] = [];
  for (let r = 0; r < 5; r++) for (let k = 0; k < 4; k++) {
    const sc = mm1.slugs.indexOf(`area${'abcde'[r]}${k + 1}`);
    if (sc >= 0) wr(img, -28976 + r * 4 + k, sc);
    fly.push(rd(img, -28976 + r * 4 + k));
  }
  const arrivals = Object.entries(MM1_STARTS).map(([s, v]) => [Number(s), v.x, v.y] as const).filter(([s]) => s >= 14 && s <= 33).sort((a, b) => a[0] - b[0]);
  const gate: [number, number][] = [];
  for (let i = 0; i < 13; i++) {
    const a = arrivals[i % Math.max(1, arrivals.length)];
    if (a) { wr(img, -28930 + i, a[0]); wr(img, -28917 + i, (a[2] << 4) | a[1]); }
    gate.push([rd(img, -28930 + i), rd(img, -28917 + i)]);
  }
  return { townScreens, loot, fly, gate };
}
