/**
 * Might & Magic II (Amiga): the town services that event opcode 0x0E opens, ported from the retail `mm2` (game-rules section 17, harness units
 * `svcinn` / `svctrain` / `svctemple` / `svcguild` / `svcshop` in `rules_oracle/rules9.py`). Each service is run WHOLE in the oracle, from its entry
 * to its RTS, with a scripted key stream; the ports below are written from the disassembly and checked byte for byte (read and write footprint, the
 * keys consumed, the logged host calls):
 *
 * - CODE+0x1A132 inn (selector 1): the sign-in prompt; yes marks every member's town byte and hands over to the roster save and the roster screen.
 * - CODE+0x20988 Hall of Training (2): the door prompt, then the hall loop (rules6 `hallLoop`, 15.4) with the key that ends a training.
 * - CODE+0x1E2A6 temple (4): heal, restore alignment, donate (the blessing roll), three clerical spells per town; hirelings are healed for free.
 * - CODE+0x1E3E6 mage guild (5): members only (byte +0x79 against the town's bit), four sorcerous spells per town.
 * - CODE+0x1C54A blacksmith (6): four stock lists per town (the third one's plus counts follow the calendar day), sell, paid examine.
 *
 * Keys are the host's (`SvcIo.key`: the game's one key reader CODE+0x97A2 serves the whole service, its prompts and messages). Text, windows and
 * the character sheet are UI (the optional `ui` hook reports what a screen would show). Retail text and tables are never in this file.
 */
import { type Mem, g, itemRecAt } from './rules-mem.ts';
import { charPtr, randRange, train } from './rules.ts';
import { xpNeeded, trainingCost } from './rules3.ts';
import { shopPrice, buyItem } from './rules5.ts';
import { sellItem, inspectItem } from './rules6.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const ESC = 0x1b;

export interface SvcIo {
  /** the next key (CODE+0x97A2) */
  key(): number;
  /** logged host calls: the inn's `save` (CODE+0x339C) and `roster` (CODE+0x1A1F8) */
  calls?: [string, number[]][];
  /** optional display hook (not part of the game's footprint): a message number shown and waited on, a price list, ... */
  ui?(what: string, d: Record<string, unknown>): void;
}
export interface SvcOpts {
  /** null controls */
  eligGt?: boolean; blessAlways?: boolean; noHirelingHeal?: boolean; flatStock?: boolean; guildAll?: boolean;
}

export const SERVICE_ENTRY = { inn: 0x1a132, training: 0x20988, temple: 0x1e2a6, guild: 0x1e3e6, shop: 0x1c54a } as const;
export type ServiceName = keyof typeof SERVICE_ENTRY;
/** opcode 0x0E selector -> the service ported here (the other selectors: game-rules 17.6) */
export const SERVICE_OF_SELECTOR: Record<number, ServiceName> = { 1: 'inn', 2: 'training', 4: 'temple', 5: 'guild', 6: 'shop' };

const key = (io: SvcIo) => io.key() & 0xffff;
const toupper = (c: number) => { c &= 0xffff; return c >= 0x61 && c <= 0x7a ? c - 32 : c; };
const party = (m: Mem) => s16(m.r16(A(-31066)));
const slotOf = (m: Mem, k: number) => s16(m.r16(A(-31082) + 2 * k));
const screen = (m: Mem) => m.r8(A(-31218));
const mul = (a: number, b: number) => Math.imul(a, b) >>> 0;
const orFlags = (m: Mem, b: number) => m.w8(A(-31056), m.r8(A(-31056)) | b);
function msg(_m: Mem, io: SvcIo, n: number) { io.ui?.('msg', { n }); key(io); }

/** CODE+0x15D9A the door's yes / no (A4-29148 = 0xFD, then keys until Y or N, case folded): the condition byte A4-31057 */
export function doorPrompt(m: Mem, io: SvcIo): boolean {
  m.w8(A(-29148), 0xfd);
  m.w8(A(-31057), 0);
  let k: number;
  do k = toupper(key(io)); while (k !== 0x59 && k !== 0x4e);
  if (k === 0x59) m.w8(A(-31057), m.r8(A(-31057)) + 1);
  return m.r8(A(-31057)) !== 0;
}
/** CODE+0x171AC the end-of-script cleanup the services leave through (sign off, redraws by A4-31056, which it clears) */
export function svcCleanup(m: Mem) {
  m.w8(A(-21960), 0xff);
  if (m.r8(A(-31056)) & 4) m.w8(A(-30046), 0);
  m.w8(A(-31056), 0);
}
/** CODE+0x1D90C / 0x1BDD6 pay: gold (+0x66, unsigned long) >= cost pays it */
function pay(m: Mem, ch: number, cost: number): boolean {
  const gold = m.r32(ch + 0x66);
  if (gold < (cost >>> 0)) return false;
  m.w32(ch + 0x66, (gold - cost) >>> 0);
  return true;
}

// ---- inn ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x1A132 the inn: yes = every member's town byte (+0x0B) := screen + 1, A4-31148 := screen, the roster save and the roster screen (host calls); no = cleanup */
export function innService(m: Mem, io: SvcIo): boolean {
  m.w8(A(-31056), 6);
  if (!doorPrompt(m, io)) { svcCleanup(m); return false; }
  for (let k = 0; k < party(m); k++) m.w8(A(-10803) + slotOf(m, k) * 130, screen(m) + 1);
  m.w8(A(-31148), m.r8(A(-31218)));
  io.calls?.push(['save', []]);
  io.calls?.push(['roster', []]);
  return true;
}

// ---- Hall of Training --------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x20988 the Hall of Training whole: the door prompt, then the hall loop (15.4) from member 0; a training (rules `train`) ends on a key */
export function trainingService(m: Mem, io: SvcIo, o: SvcOpts = {}): void {
  m.w8(A(-29148), 0xfd);
  orFlags(m, 6);
  if (!doorPrompt(m, io)) { svcCleanup(m); return; }
  orFlags(m, 1);
  let idx = 0, redraw = true, eligible = false, cost = 0;
  for (;;) {
    if (redraw) {
      redraw = false;
      const ch = charPtr(m, idx), need = xpNeeded(m, ch);
      eligible = o.eligGt ? m.r32(ch + 0x62) > need : m.r32(ch + 0x62) >= need;
      if (eligible) cost = trainingCost(m, ch, idx);
      io.ui?.('training', { member: idx, eligible, cost: eligible ? cost : null, need });
    }
    const k = toupper(key(io));
    if (k === 0x47 && slotOf(m, idx) < 0x18) { /* character sheet (UI) */ }
    else if (k === 0x54 && eligible) { train(m, idx, cost); key(io); redraw = true; }
    else if (k !== ESC) { const n = k - 0x31; if (n >= 0 && n < party(m)) { redraw = true; idx = n; } }
    if (k === ESC) break;
  }
  svcCleanup(m);
}

// ---- temple and guild: costs ---------------------------------------------------------------------------------------------------------------------------------------------------------
/** the temple's price word per town A4-26388[screen] */
const templeRate = (m: Mem) => m.r16(A(-26388) + 2 * screen(m));
/** CODE+0x1DCA2 heal cost: eradicated (0xFF) 1000, dead / stone (>= 0x80) 100, any other condition or HP below the base 10, else 0; times the level byte +0x71 (when not 0) and the town's rate */
export function healCost(m: Mem, ch: number): number {
  const c = m.r8(ch + 38);
  let v = 0;
  if (c === 0xff) v = 1000;
  else if (c >= 0x80) v = 100;
  else if (c !== 0 || m.r16(ch + 96) !== m.r16(ch + 94)) v = 10;
  if (m.r8(ch + 113)) v = mul(v, m.r8(ch + 113));
  return mul(v, templeRate(m));
}
/** CODE+0x1DC3A restore alignment: 0 when +0x6A already equals the original +0x0D, else 100 times the level byte (when not 0) and the town's rate */
export function alignCost(m: Mem, ch: number): number {
  if (m.r8(ch + 13) === m.r8(ch + 106)) return 0;
  let v = 100;
  if (m.r8(ch + 113)) v = mul(v, m.r8(ch + 113));
  return mul(v, templeRate(m));
}
/** CODE+0x1DC1A donation: the town's rate times 100, kept to 16 bits (MULU then a word move) */
export function donateCost(m: Mem): number {
  return (templeRate(m) * 100) & 0xffff;
}
/** CODE+0x6484 a spell's level: the first l of 1..8 with spell < A4-29662[l], else 9 */
export function spellLevelOf(m: Mem, sp: number): number {
  let l = 1;
  while (l < 9) { if (sp < m.r8(A(-29662) + l)) break; l++; }
  return l;
}
/** CODE+0x458A the spell book bit (a spell id of 48 or more counts from 48: one book per school) */
export function knowsSpell(m: Mem, ch: number, sp: number): boolean {
  const s = sp >= 0x30 ? sp - 0x30 : sp;
  return (m.r8(ch + 81 + (s >> 3)) & m.r8(A(-29644) + (s & 7))) !== 0;
}
const priceCode = (c: number) => { let v = c & 0x1f; if (c & 0x20) v *= 10; if (c & 0x40) v *= 100; if (c & 0x80) v *= 1000; return v; };
/**
 * CODE+0x1DAC6 (temple, clerical: tables A4-26378 / -26358, the id stored as spell + 0x30, classes 3 and 1) and CODE+0x1D97A (guild, sorcerous: A4-26338 / -26318,
 * classes 4 and 2): spell `i` of the town's list (screen*4 + i); its price is 0 unless the class may learn it, the level cap +0x23 reaches its level and the book lacks it;
 * else the price code: low 5 bits, x10 (bit 5), x100 (bit 6), x1000 (bit 7).
 */
export function spellOffer(m: Mem, ch: number, i: number, school: 'cleric' | 'sorcerer'): { spell: number; cost: number; level: number } {
  const o = screen(m) * 4 + i;
  const sp = school === 'cleric' ? (m.r8(A(-26378) + o) - 0x30) & 0xff : m.r8(A(-26338) + o);
  const code = m.r8(A(school === 'cleric' ? -26358 : -26318) + o);
  const level = spellLevelOf(m, sp);
  const cls = m.r8(ch + 15);
  const ok = school === 'cleric' ? cls === 3 || cls === 1 : cls === 4 || cls === 2;
  let cost = 0;
  if (ok && m.r8(ch + 35) >= level && !knowsSpell(m, ch, sp)) cost = priceCode(code);
  return { spell: sp, cost, level };
}
/** CODE+0x1D872 buy spell `sp` at the price A4-22206[idx]: no price = message 24, a condition = 8, too poor = 12, else the book bit (table A4-26289) and message 4 */
function buySpell(m: Mem, io: SvcIo, ch: number, sp: number, idx: number) {
  const cost = m.r32(A(-22206) + 4 * idx);
  if (cost === 0) return msg(m, io, 0x18);
  if (m.r8(ch + 38) !== 0) return msg(m, io, 8);
  if (!pay(m, ch, cost)) return msg(m, io, 12);
  const b = ch + 81 + (sp >> 3);
  m.w8(b, m.r8(b) | m.r8(A(-26289) + (sp & 7)));
  msg(m, io, 4);
}
/** CODE+0x1DD48 HP back to the base (+0x60) when below it (+0x5E and the current maximum +0x74) */
function restoreHp(m: Mem, ch: number): boolean {
  const base = m.r16(ch + 96);
  const low = m.r16(ch + 94) < base;
  if (low) { m.w16(ch + 94, base); m.w16(ch + 116, base); }
  return low;
}

// ---- temple ------------------------------------------------------------------------------------------------------------------------------------------------------------------------
function heal(m: Mem, io: SvcIo, ch: number) {
  if (!pay(m, ch, m.r32(A(-22206)))) return msg(m, io, 12);
  restoreHp(m, ch); m.w8(ch + 38, 0); msg(m, io, 0x10);
}
function realign(m: Mem, io: SvcIo, ch: number) {
  if (!pay(m, ch, m.r32(A(-22202)))) return msg(m, io, 12);
  m.w8(ch + 106, m.r8(ch + 13)); msg(m, io, 0x14);
}
/** CODE+0x1D796 donate: the town's bit into A4-31134; rand(1,100) > 90 blesses the party (the 13 effect bytes A4-31147..-31135, A4-22384 += 1); all five bits = a found item 0xD4 */
function donate(m: Mem, io: SvcIo, ch: number, o: SvcOpts) {
  if (!pay(m, ch, m.r32(A(-22198)))) return msg(m, io, 12);
  m.w8(A(-31134), m.r8(A(-31134)) | m.r8(A(-26289) + screen(m)));
  const lucky = s16(randRange(m, 1, 100)) > 0x5a || !!o.blessAlways;
  if (m.r8(A(-31134)) === 0x1f) { m.w8(A(-31052), 0xfe); m.w8(A(-16156), 0xd4); m.w8(A(-31134), 0); }
  if (!lucky) return msg(m, io, 4);
  msg(m, io, 0);
  const set: [number, number][] = [[-31147, 0xc8], [-31146, 0x3c], [-31145, 0x3c], [-31144, 1], [-31143, 1], [-31142, 1], [-31141, 0], [-31137, 1], [-31138, 1],
    [-31139, 1], [-31140, 1], [-31136, 0xc8], [-31135, 0xc8]];
  for (const [d, v] of set) m.w8(A(d), v);
  m.w16(A(-22384), m.r16(A(-22384)) + 1);
  io.ui?.('blessed', {});
}
/** the temple's screen for a real member (CODE+0x1DD8E): returns the next member to show or ESC */
function templeMember(m: Mem, io: SvcIo, k: number, o: SvcOpts): number {
  const ch = charPtr(m, k);
  m.w16(A(-22386), k);
  pay(m, ch, 0);
  m.w32(A(-22206), healCost(m, ch));
  m.w32(A(-22202), alignCost(m, ch));
  m.w32(A(-22198), donateCost(m));
  const sp: number[] = [];
  for (let i = 0; i < 3; i++) { const s = spellOffer(m, ch, i, 'cleric'); sp.push(s.spell); m.w32(A(-22206) + 4 * (3 + i), s.cost); }
  io.ui?.('temple', { member: k, heal: m.r32(A(-22206)), align: m.r32(A(-22202)), donate: m.r32(A(-22198)), spells: sp.map((s, i) => ({ spell: s, cost: m.r32(A(-22206) + 4 * (3 + i)) })) });
  for (;;) {
    let ret = toupper(key(io)), exit = false;
    switch (ret) {
      case ESC: exit = true; break;
      case 0x41: if (m.r32(A(-22206))) { heal(m, io, ch); m.w16(A(-22386), 0xffff); exit = true; } break;
      case 0x42: if (m.r32(A(-22202))) { realign(m, io, ch); m.w16(A(-22386), 0xffff); exit = true; } break;
      case 0x43: if (m.r32(A(-22198))) { donate(m, io, ch, o); m.w16(A(-22386), 0xffff); exit = true; } break;
      case 0x44: case 0x45: case 0x46: { const j = ret - 0x44; buySpell(m, io, ch, sp[j], 3 + j); m.w16(A(-22386), 0xffff); exit = true; break; }
      case 0x47: pay(m, ch, 0); break;   // the character sheet (UI), then the gold line
      default: { const n = s16(ret - 0x31); ret = n; exit = n >= 0 && n < party(m) && n !== k; }
    }
    if (!exit) continue;
    if (s16(m.r16(A(-22386))) === -1) { ret = k; m.w16(A(-22386), k); }
    return ret;
  }
}
/** a hireling at the temple (CODE+0x1E116): condition cleared, HP restored, alignment restored, free; then ESC or a member digit */
function templeHireling(m: Mem, io: SvcIo, k: number, o: SvcOpts): number {
  m.w16(A(-22386), k);
  const ch = charPtr(m, k);
  if (!o.noHirelingHeal) {
    if (m.r8(ch + 38)) m.w8(ch + 38, 0);
    restoreHp(m, ch);
    if (m.r8(ch + 106) !== m.r8(ch + 13)) m.w8(ch + 106, m.r8(ch + 13));
  }
  io.ui?.('temple-hireling', { member: k });
  for (;;) {
    const kk = key(io);
    if (kk === ESC) return ESC;
    const n = s16(kk - 0x31);
    if (n >= 0 && n < party(m)) return n;
  }
}
/** CODE+0x1E2A6 the temple whole */
export function templeService(m: Mem, io: SvcIo, o: SvcOpts = {}): void {
  m.w16(A(-22386), 0xffff);
  m.w8(A(-29148), 0xfd);
  orFlags(m, 6);
  m.w16(A(-22384), 0);
  if (doorPrompt(m, io)) {
    orFlags(m, 1);
    let k = 0;
    while (k < party(m) && slotOf(m, k) >= 0x18) k++;
    do k = slotOf(m, k) >= 0x18 ? templeHireling(m, io, k, o) : templeMember(m, io, k, o); while (k !== ESC);
  }
  svcCleanup(m);
  if (m.r16(A(-22384)) !== 0) m.w8(A(-31154), 0);
}

// ---- mage guild --------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** a party member belongs to this town's guild: byte +0x79 against A4-26281[screen] (the first member found ends the scan) */
export function guildMember(m: Mem, o: SvcOpts = {}): boolean {
  if (o.guildAll) return true;
  for (let k = 0; k < party(m); k++) if (m.r8(charPtr(m, k) + 121) & m.r8(A(-26281) + screen(m))) return true;
  return false;
}
/** CODE+0x1E3E6 the mage guild whole: members buy the town's four sorcerous spells (A..D), G the sheet, digits pick a real member, ESC leaves */
export function guildService(m: Mem, io: SvcIo, o: SvcOpts = {}): void {
  const member = guildMember(m, o);
  m.w16(A(-22386), 0xffff);
  m.w8(A(-29148), 0xfd);
  orFlags(m, 6);
  if (!doorPrompt(m, io)) { svcCleanup(m); return; }
  let redraw = s16(m.r16(A(-22386))) === -1;
  orFlags(m, 1);
  let cur = 0;
  while (cur < party(m) && slotOf(m, cur) >= 0x18) cur++;
  const sp = [0, 0, 0, 0];
  let k: number;
  do {
    const ch = charPtr(m, cur);
    if (redraw) {
      redraw = false;
      if (member) for (let i = 0; i < 4; i++) { const s = spellOffer(m, ch, i, 'sorcerer'); sp[i] = s.spell; m.w32(A(-22206) + 4 * i, s.cost); }
      io.ui?.('guild', { member: cur, isMember: member, spells: member ? sp.map((s, i) => ({ spell: s, cost: m.r32(A(-22206) + 4 * i) })) : [] });
    }
    if (s16(m.r16(A(-22386))) !== cur) { m.w16(A(-22386), cur); pay(m, ch, 0); }
    k = toupper(key(io));
    if (k >= 0x41 && k <= 0x44) {
      if (member) { buySpell(m, io, ch, sp[k - 0x41], k - 0x41); if (k !== 0x44) m.w16(A(-22386), 0xffff); redraw = true; }   // D does not reset the shown member (the game's own omission)
    } else if (k === 0x47) pay(m, ch, 0);
    else {
      const n = s16(k - 0x31);
      if (n >= 0 && n < party(m) && n !== cur && slotOf(m, n) < 0x18) { cur = n; redraw = true; }
    }
  } while (k !== ESC);
  svcCleanup(m);
}

// ---- blacksmith -------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** the four stock lists: item-id table and plus-count table, 6 bytes per town (screen * 6) */
const STOCK: Record<number, [number, number]> = { 1: [-26862, -26832], 2: [-26682, -26682], 3: [-26802, -26772], 4: [-26742, -26712] };
const pay0 = (m: Mem) => pay(m, m.r32(A(-23102)), 0);
/** CODE+0x1C3DE the shown member: A4-23102 = charPtr(A4-23098), the gold line, A4-23096 = 0 */
function shopSelect(m: Mem) {
  m.w32(A(-23102), charPtr(m, s16(m.r16(A(-23098)))));
  pay0(m);
  m.w16(A(-23096), 0);
}
/** CODE+0x1C39C a key names another real party member */
function shopMemberKey(m: Mem, k: number): boolean {
  const n = s16(k - 0x31);
  if (n === s16(m.r16(A(-23098))) || n < 0 || n >= party(m)) return false;
  return slotOf(m, n) < 0x18;
}
/**
 * CODE+0x1C00E (re)stock the six slots for the mode A4-23248: 5 (sell) and 6 (examine) mirror the buyer's pack (CODE+0x1B646); 1..4 copy the town's stock list
 * (ids, item record pointers, plus counts); list 2's plus counts are one byte for all six picked by the calendar day (day % 30, day 29 of a month by the month);
 * list 4 moves the counts into the charge bytes (town 1: slots 2 and 4 get 5 and 2). Then the price of each slot (rules5 `shopPrice`) and its class mask (record +13).
 */
export function restock(m: Mem, o: SvcOpts = {}) {
  for (let i = 0; i < 6; i++) { m.w8(A(-23070) + i, 0); m.w8(A(-23064) + i, 0); }
  const mode = s16(m.r16(A(-23248)));
  if (mode === 5 || mode === 6) {
    const who = m.r32(A(-23102));
    for (let i = 0; i < 6; i++) {
      m.w8(A(-23052) + i, m.r8(who + 58 + i)); m.w8(A(-23064) + i, m.r8(who + 64 + i)); m.w8(A(-23070) + i, m.r8(who + 70 + i));
      m.w32(A(-23046) + 4 * i, itemRecAt(m, m.r8(who + 58 + i), who + 70 + i) >>> 0);   // MM2: A4-16126 + 20 * id (item page: rules-mem)
    }
  } else {
    const t = STOCK[mode];
    if (!t) throw new Error(`shop mode ${mode}: the game reads uninitialised locals`);
    const off = screen(m) * 6;
    for (let i = 0; i < 6; i++) {
      const id = m.r8(A(t[0]) + off + i);
      m.w8(A(-23052) + i, id);
      // MM2: A4-16126 + 20 * id; the item page keys lists 1 and 3 by their plus bytes (list 2's are the day's plus, list 4's are counts: MM2's own record)
      m.w32(A(-23046) + 4 * i, itemRecAt(m, id, mode === 1 || mode === 3 ? A(t[1]) + off + i : undefined) >>> 0);
      m.w8(A(-23070) + i, m.r8(A(t[1]) + off + i));
    }
    if (mode === 2 && !o.flatStock) {
      const day = s16(m.r16(A(-31198) + 2 * s16(m.r16(A(-31158)))));
      const rem = s16(day % 30), q = s16(Math.trunc(day / 30));
      const v = rem === 29 ? m.r8(A(-26652) + q) : m.r8(A(-26646) + rem);
      for (let i = 0; i < 6; i++) m.w8(A(-23070) + i, v);
    }
    if (mode === 4) {
      for (let i = 0; i < 6; i++) { m.w8(A(-23064) + i, m.r8(A(-23070) + i)); m.w8(A(-23070) + i, 0); }
      if (screen(m) === 1) { m.w8(A(-23068), 5); m.w8(A(-23066), 2); }
    }
  }
  for (let i = 0; i < 6; i++) {
    m.w32(A(-23094) + 4 * i, shopPrice(m, i));
    m.w8(A(-23058) + i, m.r8(m.r32(A(-23046) + 4 * i) + 13));
  }
}
/** the six slots as a shop screen shows them (stock id, charges, plus count, price) */
export function shopSlots(m: Mem): { id: number; charges: number; plus: number; price: number }[] {
  return Array.from({ length: 6 }, (_, i) => ({ id: m.r8(A(-23052) + i), charges: m.r8(A(-23064) + i), plus: m.r8(A(-23070) + i) & 0x3f, price: m.r32(A(-23094) + 4 * i) }));
}
/** CODE+0x1C25A one list (mode 1..6): A..F act on a slot (buy / sell / examine), G the sheet, digits switch the member, ESC back to the shop's menu */
function shopList(m: Mem, io: SvcIo, mode: number, o: SvcOpts) {
  m.w16(A(-23248), mode);
  let redraw = true, k: number;
  do {
    if (redraw) { restock(m, o); io.ui?.('shop-list', { mode, slots: shopSlots(m), buyer: s16(m.r16(A(-23098))) }); }
    redraw = true;
    k = toupper(key(io));
    if (k >= 0x41 && k <= 0x46) {
      const s = k - 0x41;
      if (mode === 5) for (const n of sellItem(m, s)) msg(m, io, n);
      else if (mode === 6) {
        const r = inspectItem(m, s);
        for (const n of r) msg(m, io, n);
        if (!r.length) { io.ui?.('examine', { slot: s, id: m.r8(A(-23052) + s) }); while (key(io) !== ESC) { /* the item's page until ESC */ } shopSelect(m); }
      } else for (const n of buyItem(m, s)) msg(m, io, n);
      k = s;
    } else if (k === 0x47) { pay0(m); redraw = false; }
    else if (shopMemberKey(m, k)) { m.w16(A(-23098), k - 0x31); shopSelect(m); }
    else redraw = false;
  } while (k !== ESC);
}
/** CODE+0x1C54A the blacksmith whole: A..D the four stock lists, E sell, F examine, G the sheet, digits pick a real member, ESC leaves */
export function shopService(m: Mem, io: SvcIo, o: SvcOpts = {}): void {
  m.w8(A(-29148), 0xfd);
  orFlags(m, 6);
  m.w16(A(-23098), 0);
  while (s16(m.r16(A(-23098))) < party(m) && slotOf(m, s16(m.r16(A(-23098)))) >= 0x18) m.w16(A(-23098), m.r16(A(-23098)) + 1);
  if (!doorPrompt(m, io)) { svcCleanup(m); return; }
  orFlags(m, 1);
  m.w16(A(-23096), 1);
  let k: number;
  do {
    m.w16(A(-23248), 0);
    if (m.r16(A(-23096))) shopSelect(m);
    io.ui?.('shop', { buyer: s16(m.r16(A(-23098))) });
    k = toupper(key(io));
    if (k >= 0x41 && k <= 0x46) shopList(m, io, k - 0x40, o);
    else if (k === 0x47) pay0(m);
    else { const ok = shopMemberKey(m, k); m.w16(A(-23096), ok ? 1 : 0); if (ok) m.w16(A(-23098), k - 0x31); }
  } while (k !== ESC);
  svcCleanup(m);
}

/** run service `name` (the engine and the tests use this one entry) */
export function runService(m: Mem, name: ServiceName, io: SvcIo, o: SvcOpts = {}): void {
  switch (name) {
    case 'inn': innService(m, io); break;
    case 'training': trainingService(m, io, o); break;
    case 'temple': templeService(m, io, o); break;
    case 'guild': guildService(m, io, o); break;
    case 'shop': shopService(m, io, o); break;
  }
}
