/**
 * The party panel's and the character page's clicks in `START.EXE`: the handlers of segment 1BB3, the slot rules of
 * 1CBE (0x1D770, 0x1D897, 0x1D987), who can use what (0x1DF8F, 0x1EAEE) and the armour class (0x20247). Checked
 * against the program under Unicorn (`rules_oracle/party.py`). docs/eotb2/dosvga/game-rules.md §12.
 */
import { place, remove } from '../eotb/items.ts';
import type { Game } from '../eotb/rules.ts';
import { CH, H } from './items.ts';
import { B } from './remake/rules.ts';

/** data segment: `view` 0 the party panel, 1 a member's carried things, 2 the figures; `swap` the member whose name
 * was clicked first (-1 none) */
export const P = {
  view: 0xee3a, current: 0x9317, swap: 0xee20, classUse: 0x1f9a, slotMask: 0x2362, armorSlots: 0x5540, dexArmor: 0x32e8, handLine: 0x350c,
  nextView: 0x350a,
} as const;
/** what a refused move prints (offsets in the data segment; the member's name fills the `%s`) */
export const SAY = { cannotWear: 0x3806, cannotRelease: 0x3829, cannotPut: 0x3857 } as const;
const MAGIC_VEST = 0x4000;

export const memberAt = (c: number) => CH.records + CH.size * c;
export const slotAt = (c: number, s: number) => memberAt(c) + CH.inventory + 2 * s;
const itemAt = (i: number) => (B.items + 14 * i) & 0xffff;
const typeAt = (g: Game, i: number) => (B.itemTypes + 16 * g.s8(itemAt(i) + 4)) & 0xffff;
/** the pointer's item: DS:6DD6 (the keyboard's way of choosing is not ported) */
const held = (g: Game) => g.u16(H.hand);
export const setHand = (g: Game, item: number) => { g.w16(H.hand, item); g.call('item.picked', item); };

/** 0x1E929: bit 0: in the party; bit 1: above -10 and not turned to stone; bit 2: above 0 and not stone; bit 3: not
 * held or stone */
export function present(g: Game, c: number, ask = 1): number {
  const m = memberAt(c), hp = g.s16(m + 0x1b), stone = g.u8(m + CH.flags) & 8;
  let r = 1;
  if (ask & 1) r &= g.u8(m + CH.flags) & 1;
  if (ask & 2) r &= hp > -10 && !stone ? 1 : 0;
  if (ask & 4) r &= hp > 0 && !stone ? 1 : 0;
  if (ask & 8) r &= g.u8(m + CH.flags) & 0xc ? 0 : 1;
  if (ask & 0x10) r &= g.u8(m + CH.flags) & 2 ? 0 : 1;
  if (ask & 0x20) r &= g.u8(m + CH.flags) & 4 ? 0 : 1;
  if (ask & 0x40) r &= g.u8(m + 0x25) ? 1 : 0;
  return r;
}

/** 0x1DF8F: may this member's class use the item at all */
export function canUse(g: Game, item: number, c: number): number {
  if (!item) return 1;
  return g.u8(typeAt(g, item) + 5) & g.u8(P.classUse + g.s8(memberAt(c) + 0x22));
}

/** 0x1EAEE: is the hand (0 or 1) one the member could strike with */
export function handUsable(g: Game, c: number, hand: number): number {
  const first = g.u16(slotAt(c, 0));
  if (!hand) return !first || canUse(g, first, c) ? 1 : 0;
  const second = g.u16(slotAt(c, 1)), may = canUse(g, second, c);
  if (first && g.s8(typeAt(g, first) + 6) === 2) return 0;
  if (!second) return 1;
  const use = g.u16(typeAt(g, second) + 14) & 0x7f;
  return use && use < 4 && g.s8(typeAt(g, second) + 6) ? 0 : may;
}

/** which of a member's three classes is `want` (0x1B5DC), -1 for none */
export const classPlace = (g: Game, c: number, want: number): number => [0, 1, 2].findIndex(i => g.s8(0x3262 + 3 * g.s8(memberAt(c) + 0x22) + i) === want);
/**
 * 0x211B0 and 0x2121C: the level a spell is cast at. A thing's spell (DS:71C8) is cast at 9, nobody's (a monster's)
 * at 5 or 9 by DS:6DCE; a paladin casts a priest's spell at eight under his level
 */
export function levelOf(g: Game, c: number, priest: boolean): number {
  if (g.u16(0x71c8)) return 9;
  if (c === -1) return g.s16(0x6dce) >= 7 ? 9 : 5;
  const level = (at: number) => g.s8(memberAt(c) + 0x26 + at), own = classPlace(g, c, priest ? 2 : 1);
  if (own !== -1) return level(own);
  const paladin = priest ? classPlace(g, c, 4) : -1;
  return paladin !== -1 && level(paladin) > 8 ? level(paladin) - 8 : 1;
}

/** 0x20247 */
export function recalcArmor(g: Game, c: number): void {
  const m = memberAt(c), ac = m + 0x1f, dex = g.u16(P.dexArmor + 2 * g.s8(m + 0x15));
  g.w8(ac, dex + 10);
  for (let k = 0; k < 4; k++) {
    const slot = g.u8(P.armorSlots + k), item = g.u16(slotAt(c, slot));
    if (!item || (k === 2 && !handUsable(g, c, 1))) continue;
    const type = typeAt(g, item), index = g.s8(itemAt(item) + 4), may = canUse(g, item, c);
    if (g.u16(type + 14) & 0x7f || !may) continue;
    if (k >= 1 && k <= 2 && index !== 0x1b && index !== 0x39) continue;
    g.w8(ac, g.u8(ac) + g.u8(type + 4) - g.u8(itemAt(item) + 13));
  }
  // the two rings count only when the armour itself has no bonus, and then only the better one
  if (!g.u8(itemAt(g.u16(slotAt(c, 17))) + 13)) {
    const ring = (s: number) => {
      const i = g.u16(slotAt(c, s));
      return i && !(g.u16(typeAt(g, i) + 14) & 0x7f) ? g.s8(itemAt(i) + 13) : 0;
    };
    g.w8(ac, g.u8(ac) - Math.max(ring(25), ring(26)));
  }
  if (g.s8(m + 0x145) > 0) {
    const shielded = ((dex + 6) << 16) >> 16;                   // the shield's armour, when it is the better one
    if (g.s8(ac) > shielded) g.w8(ac, shielded);
    else g.w8(m + 0x145, 0);
  }
  if (g.u16(m + 0x149) & 8 && g.s8(ac) > 4) g.w8(ac, 4);
  // the vestment effect holds the armour class at 5, plus a third of the priest's level beyond five (as the program adds)
  if (g.u16(m + 0x149) & MAGIC_VEST) {
    const level = levelOf(g, c, true), most = 5 + (level > 5 ? Math.trunc((level - 5) / 3) : 0);
    if (g.s8(ac) > most) g.w8(ac, most);
  }
  if (g.s8(ac) < -10) g.w8(ac, 0xf6);
}

/** 0x1D770: may `item` go into slot `slot` of member `c`, whose current item would come out */
export function canPlace(g: Game, c: number, item: number, slot: number): boolean {
  if (slot === 17 && item && !canUse(g, item, c)) { g.call('say', SAY.cannotWear, c); return false; }
  if (slot < 2) {
    const there = g.u16(slotAt(c, slot));
    if (g.u8(itemAt(there) + 2) & 0x20) {                         // a cursed thing stays
      const use = g.u16(typeAt(g, there) + 14) & 0x7f;
      if (use >= 1 && use <= 3) g.call('say', SAY.cannotRelease, c);
      return false;
    }
  }
  const mask = item ? g.u16(typeAt(g, item)) : 0xffff;
  if (!(g.u16(P.slotMask + 2 * slot) & mask)) { g.call('say', SAY.cannotPut, c); return false; }
  return true;
}

/** 0x1D897: a click on one of the 27 places of the current member's page */
export function slotClick(g: Game, slot: number): void {
  const c = g.s8(P.current), at = slotAt(c, slot), there = g.u16(at), hand = held(g);
  if (!canPlace(g, c, hand, slot)) return;
  if (slot !== CH.quiver) {
    setHand(g, there);
    g.w16(at, hand);
    recalcArmor(g, c);
  } else if (!hand) setHand(g, remove(g, at, 0, 0xffff));
  else {
    place(g, at, 0xfffe, hand, 0);
    setHand(g, 0);
  }
}

/** 0x1D987: the left button on a hand of the party panel */
export function handClick(g: Game, c: number, hand: number): void {
  const at = slotAt(c, hand), there = g.u16(at);
  if (g.u8(itemAt(there) + 2) & 0x20) return;
  const mine = held(g), mask = mine ? g.u8(typeAt(g, mine)) : 0xff;
  if (mask & g.u16(P.slotMask + 2 * hand)) {
    setHand(g, there);
    g.w16(at, mine);
  }
  recalcArmor(g, c);                                             // also when the item will not go there
}

/** which of the two hands a click at height `y` in member `c`'s box means (1BB3:03CA) */
export const handAt = (g: Game, c: number, y: number) => (y >= g.u16(P.handLine + 2 * c) ? 1 : 0);

/** 1BB3:003D: a portrait opens that member's page */
export function openPage(g: Game, c: number): void {
  if (!present(g, c)) return;
  g.w8(P.view, 1);
  g.w8(P.current, c);
}
export const closePage = (g: Game) => g.w8(P.view, 0);
/** 1BB3:00C9 and 010E: the previous or next member who is there */
export function stepMember(g: Game, by: 1 | -1): void {
  let c = g.s8(P.current);
  for (let n = 0; n < 7; n++) {
    c += by;
    if (c < 0) c = 5;
    if (c > 5) c = 0;
    if (present(g, c)) { g.w8(P.current, c); return; }
  }
}
/** 1BB3:0195: between carried things and figures */
export const turnPage = (g: Game) => g.w8(P.view, g.u8(P.nextView + (g.u8(P.view) === 2 ? 1 : 0)));

/** 1BB3:026C: a click on a name; a second name changes the two records over */
export function nameClick(g: Game, c: number): void {
  if (!present(g, c)) return;
  if (g.s8(P.swap) === -1) { g.w8(P.swap, c); return; }
  const other = g.s8(P.swap), a = g.d.slice(memberAt(c), memberAt(c) + CH.size);
  g.w8(P.swap, 0xff);
  g.d.copyWithin(memberAt(c), memberAt(other), memberAt(other) + CH.size);
  g.d.set(a, memberAt(other));
}
