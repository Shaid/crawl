/**
 * Dev script (R4 / R4b `m1m2-items`): computes tables/items.ts's MM1 -> MM2 item map from the user's MM.EXE and rewrites its generated blocks (integers only).
 * `npx tsx tools/mm1-on-mm2/gen-items.ts [--write]`. Placement: each MM1 class goes in MM1 order into the MM2 class range (MM2_CLASS); a class with more
 * items than ids pages its overflow: an overflow item shares a sibling's byte id (same class range, so MM2's id-range rules apply unchanged) with flags no
 * other item of that id has, and owns the extra record 256 + k the item page selects by that (id, flags) pair (tables/items.ts `ITEM_PAGE`). The pairing
 * rule is R4's fold rule, kept so that no id or flags byte moved: a sibling of the same damage die (weapons) / any armour of the class, cheapest R4 loss
 * first. Weapons: enchant = MM1's extra damage (+0x17); armour: enchant = its AC minus the sibling's AC (its own record's AC base is its AC minus that).
 * Alignment tags and the cursed flag come from MM1's record (tables/items.ts `alignTag`; constant bonus 0xFF = cursed; cursed items are never paged).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mm1ItemRec, type Mm1ItemRec } from './content.ts';
import { MM1_CLASS, MM2_CLASS, alignTag, mm2ClassMask, type ItemClass } from './tables/items.ts';
import { RETAIL_DIR } from '../mm1/remake/node-files.ts';

const exe = readFileSync(resolve(RETAIL_DIR, 'MM.EXE'));
const map = new Array<number>(256).fill(0), loss: [number, number, number][] = [];   // loss: [overflow, sibling, R4's lost-field bits] (the pairing rule only)
const armour = (c: ItemClass) => c === 'D' || c === 'C';
const cursed = (r: Mm1ItemRec) => r.cbId === 0xff;
/** the fields the overflow item `o` loses when it becomes `b`'s record: bit 0 constant bonus, 1 use power, 2 charges, 3 class mask, 4 price */
const lost = (o: Mm1ItemRec, b: Mm1ItemRec) =>
  (o.cbId !== b.cbId || o.cbVal !== b.cbVal ? 1 : 0) | (o.tbId !== b.tbId || o.tbVal !== b.tbVal ? 2 : 0) | (o.charges !== b.charges ? 4 : 0) |
  (mm2ClassMask(o.disable) !== mm2ClassMask(b.disable) ? 8 : 0) | (o.cost !== b.cost ? 16 : 0);
const weight = (l: number) => (l & 1 ? 4 : 0) + (l & 2 ? 4 : 0) + (l & 4 ? 2 : 0) + (l & 8 ? 3 : 0) + (l & 16 ? 1 : 0);

for (const cls of Object.keys(MM1_CLASS) as ItemClass[]) {
  const [lo, hi] = MM1_CLASS[cls], [mlo, mhi] = MM2_CLASS[cls];
  const recs: Mm1ItemRec[] = []; for (let i = lo; i <= hi; i++) recs.push(mm1ItemRec(exe, i));
  const cap = mhi - mlo + 1, over = Math.max(0, recs.length - cap);
  const folded = new Map<number, number>();   // overflow id -> base id
  for (let n = 0; n < over; n++) {
    let best: [number, number, number] | null = null;
    for (const o of recs) {
      if (folded.has(o.id) || [...folded.values()].includes(o.id) || cursed(o)) continue;
      for (const b of recs) {
        if (b.id === o.id || folded.has(b.id) || cursed(b)) continue;
        if (!armour(cls) && b.damage !== o.damage) continue;
        if (armour(cls) && o.acDmg < b.acDmg) continue;
        const ench = armour(cls) ? o.acDmg - b.acDmg : o.acDmg;
        if (ench > 63) continue;
        // the pair must stay unique: no other member of b's group with the same flags
        const fl = ench | alignTag(o.disable);
        const clash = [b, ...recs.filter(q => folded.get(q.id) === b.id)].some(q => (armour(cls) ? q.acDmg - b.acDmg : q.acDmg) + alignTag(q.disable) === fl);
        if (clash) continue;
        const cost = weight(lost(o, b)) * 100 + Math.abs(o.cost - b.cost) / 1000;
        if (!best || cost < best[2]) best = [o.id, b.id, cost];
      }
    }
    if (!best) throw new Error(`class ${cls}: no fold left`);
    folded.set(best[0], best[1]);
  }
  let next = mlo;
  const idOf = new Map<number, number>();
  for (const r of recs) if (!folded.has(r.id)) idOf.set(r.id, next++);
  if (next - 1 > mhi) throw new Error(`class ${cls} overflows`);
  for (const r of recs) {
    const b = folded.has(r.id) ? recs.find(q => q.id === folded.get(r.id))! : r;
    const id = idOf.get(b.id)!;
    const ench = armour(cls) ? r.acDmg - b.acDmg : Math.min(63, r.acDmg);
    const flags = cursed(r) ? 0xff : (ench & 0x3f) | alignTag(r.disable);
    map[r.id] = id | (flags << 8);
    if (folded.has(r.id)) loss.push([r.id, b.id, lost(r, b)]);
  }
}
const ok = new Set(map).size === 256;
if (!ok) throw new Error('item map is not injective');
// the item page: overflow items in MM1 id order own records 256, 257, ...
const page = loss.map(l => [l[0], l[1]] as const).sort((a, b) => a[0] - b[0]).map(([o, b], k) => [o, b, 256 + k]);
const body = (xs: number[]) => xs.reduce((a, v, i) => a + (i % 24 === 0 ? '\n  ' : ' ') + v + ',', '').trimEnd();
console.log(`paged ${page.length}: ${page.map(l => l.join(':')).join(' ')}`);
if (process.argv.includes('--write')) {
  const p = resolve(import.meta.dirname, 'tables/items.ts');
  let s = readFileSync(p, 'utf8');
  s = s.replace(/\/\/ @generated-begin[\s\S]*?\/\/ @generated-end/, `// @generated-begin${body(map)}\n  // @generated-end`);
  s = s.replace(/\/\/ @generated-page-begin[\s\S]*?\/\/ @generated-page-end/, `// @generated-page-begin\n  ${page.map(l => `[${l.join(', ')}],`).join(' ')}\n  // @generated-page-end`);
  writeFileSync(p, s);
}
