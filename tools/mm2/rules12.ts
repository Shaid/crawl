/**
 * Might & Magic II (Amiga): town services II, the other selectors of event opcode 0x0E, ported from the retail `mm2` (game-rules 21, harness units
 * `svctavern` ... `svcctl` in `rules_oracle/rules14.py`). Each routine was run WHOLE in the oracle, from its entry to its RTS, with a scripted key
 * stream (every raw key reader is one script: CODE+0x97A2, 0x1E9CE, 0x22586, 0x3D8C; the range readers 0x42AA / 0x3E02 and the yes / no
 * prompts 0x15D9A / 0x15D3C run on top of it) and a second script for the typed number CODE+0x3EE0; the ports below are checked byte for byte
 * (read and write footprint, the keys and numbers consumed, the logged host calls) in `__tests__/rules12.test.ts`.
 *
 * Roles are described from what the routines do (their screens' words are the user's text, never quoted here):
 * - tavern (3) CODE+0x1D208: food for the whole party, six drinks, three tips, a rumour for a gold, the calendar talk, the sheet, member keys;
 * - 126 CODE+0xD576: two typed numbers move the party on the screen; 127 CODE+0xD634: a fight of one monster per member;
 * - 128 CODE+0xD6A4: ten table squares move the party and halve every member's stats; 129..131 CODE+0xD89C: a random item into the pack;
 * - 203..206 CODE+0x1445A / 0x1456E / 0x145E2 / 0x146E4: gold or gems into experience, hit points from endurance and level;
 * - 207 CODE+0x1480A: with the key bit (+0x80 bit 1) a digit picks an era and a place; 7 CODE+0xA62C: skills taken back (screen 0) or the
 *   resistances shown; 8 CODE+0x9D76: the arena (a ticket item, a fight, a prize); 226 CODE+0x18204: a text by the day; 253 CODE+0x1493C: the
 *   guardians' fight before the control room.
 * Retail text and tables are never in this file: the tables are read from the user's executable through the memory image.
 */
import { type Mem, g } from './rules-mem.ts';
import { charPtr, randRange, statBonus, syncStats, unpackMonster } from './rules.ts';
import { removePackItem } from './rules6.ts';
import { mapCross, clearFound, type MlIo } from './rules10.ts';
import { doorPrompt, svcCleanup, type SvcIo } from './rules8.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const s8 = (v: number) => ((v & 0xff) << 24) >> 24;
const ESC = 0x1b;
const WIN_LO = 0x160000, WIN_HI = 0x168000;   // the A4 window (DATA + BSS); text strings in the code hunk are outside it

export interface SvcIo2 extends SvcIo {
  /** logged host calls: goto [screen, x, y] (the map loader CODE+0x1B2A), battle [11 slot types, A4-30654, A4-31083] (CODE+0x51C2), control []
   * (the control room CODE+0x14EA4 after the guardians), sound [id] */
  calls: [string, number[]][];
  /** CODE+0x3EE0: a typed number (the services 126 ask two of up to two digits) */
  num?(): number;
  /** the outcome of a `battle` host call: 1 = won (written to A4-30653), 0 = not */
  battle?(): number;
  /** a host that acts inside the routine (the engine): after each logged call */
  onCall?(name: string, args: number[]): void;
}
export interface Svc2Opts {
  /** null controls */
  noDrinkLimit?: boolean; foodAll?: boolean; tipNoDisease?: boolean; teleNoRange?: boolean; fightNoRow?: boolean; portalNoHalve?: boolean;
  itemNoRange?: boolean; xpHirelings?: boolean; xp3Times1?: boolean; gemsX1?: boolean; hpNoGold?: boolean; eraNoYear?: boolean; skillNoGold?: boolean;
  arenaAllGold?: boolean; jokeAnyKey?: boolean; wellNoCap?: boolean; questNoReward?: boolean; ctlNoSurprise?: boolean;
}

export const SERVICE2_ENTRY = {
  tavern: 0x1d208, tele: 0xd576, fight: 0xd634, portal: 0xd6a4, item: 0xd89c, xp1: 0x1445a, xp2: 0x1456e, gems: 0x145e2, hp: 0x146e4, era: 0x1480a,
  skill: 0xa62c, arena: 0x9d76, joke: 0x18204, ctl: 0x1493c, well: 0xdf04, quest: 0x1980a,
} as const;
export type Service2Name = keyof typeof SERVICE2_ENTRY;
/** opcode 0x0E selector -> the routine (129..131 pass 0..2) */
export const SERVICE2_OF_SELECTOR: Record<number, { name: Service2Name; arg?: number }> = {
  3: { name: 'tavern' }, 7: { name: 'skill' }, 100: { name: 'well' }, 201: { name: 'quest', arg: 0 }, 202: { name: 'quest', arg: 1 }, 8: { name: 'arena' }, 126: { name: 'tele' }, 127: { name: 'fight' }, 128: { name: 'portal' },
  129: { name: 'item', arg: 0 }, 130: { name: 'item', arg: 1 }, 131: { name: 'item', arg: 2 }, 203: { name: 'xp1' }, 204: { name: 'xp2' },
  205: { name: 'gems' }, 206: { name: 'hp' }, 207: { name: 'era' }, 226: { name: 'joke' }, 253: { name: 'ctl' },
};

const key = (io: SvcIo2) => io.key() & 0xffff;
const toupper = (c: number) => { c &= 0xff; return c >= 0x61 && c <= 0x7a ? c - 32 : c; };
const party = (m: Mem) => s16(m.r16(A(-31066)));
const slotOf = (m: Mem, k: number) => s16(m.r16(A(-31082) + 2 * k));
const screen = (m: Mem) => m.r8(A(-31218));
const orFlags = (m: Mem, b: number) => m.w8(A(-31056), m.r8(A(-31056)) | b);
const call = (io: SvcIo2, name: string, args: number[] = []) => { io.calls.push([name, args]); io.onCall?.(name, args); };
const PX = -31217, PY = -31216;
/** a write into a text string: kept when the string lies in the A4 window (the retail strings are in the code hunk) */
const wText = (m: Mem, a: number, v: number) => { if (a >= WIN_LO && a < WIN_HI) m.w8(a, v); };

/** CODE+0x42AA: raw keys until Esc or one in lo..hi (unsigned bytes) */
function keyRange(io: SvcIo2, lo: number, hi: number): number {
  for (;;) { const k = key(io) & 0xff; if (k === ESC || (k >= (lo & 0xff) && k <= (hi & 0xff))) return k; }
}
/** the 'press a key' loops (CODE+0x22586 / 0x1E9CE until not 0) */
const anyKey = (io: SvcIo2) => { while (key(io) === 0) { /* again */ } };
/** CODE+0x51C2 the fight as a host call: the slot types, the count and A4-31083; the outcome into A4-30653 */
function battle(m: Mem, io: SvcIo2) {
  call(io, 'battle', [...Array.from({ length: 11 }, (_, k) => m.r8(A(-4574) + k)), m.r8(A(-30654)), m.r8(A(-31083))]);
  m.w8(A(-30653), (io.battle?.() ?? 0) & 0xff);
}
/** the main-loop io the border test needs (its map loader call goes to the service's calls) */
function mlio(io: SvcIo2): MlIo { return { calls: io.calls, key: () => key(io), onCall: io.onCall }; }
const cellAt2 = (m: Mem) => A(-21690) + (m.r8(A(PY)) << 4) + m.r8(A(PX));

// ---- tavern (3) --------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x1C902 a message (two lines of the tavern's text block) and its key */
function tMsg(io: SvcIo2, n: number) { io.ui?.('msg', { n }); key(io); }
/** CODE+0x1C9C0 pay `cost` (unsigned long compare with the gold +0x66) */
function tPay(m: Mem, ch: number, cost: number): boolean {
  const gold = m.r32(ch + 0x66);
  if (gold < (cost >>> 0)) return false;
  m.w32(ch + 0x66, (gold - cost) >>> 0);
  return true;
}
/** CODE+0x1C962 the rumour by the calendar: day 180 -> 3, a multiple of 30 -> day / 30, else the inverse of its parity */
export function rumourIndex(m: Mem): number {
  const d = s16(m.r16(A(-31198) + 2 * s16(m.r16(A(-31158)))));
  if (d === 180) return 3;
  if (d % 30 === 0) return Math.trunc(d / 30);
  return (d & 1) ^ 1;
}
/** CODE+0x1D148 show member `n` (its gold) and return its record */
function tMember(m: Mem, io: SvcIo2, n: number): number {
  const ch = charPtr(m, n);
  const gold = m.r32(ch + 0x66);
  io.ui?.('tavern', { member: n, gold });
  return ch;
}
/** CODE+0x1D1E0 the six drink counters A4-22398 cleared */
function tClear(m: Mem) { for (let i = 0; i < 6; i++) m.w16(A(-22398) + 2 * i, 0); }
const DRINK_STAT = [0x6b, 0x6f, 0x6d, 0x6c, 0x71, 0x72, 0x6e];
/** CODE+0x1C7EC a drink's stat boost: + A4-26400[i], kept when it stays below the cap A4-26394[i] and did not wrap */
function tBoost(m: Mem, i: number, ch: number) {
  const p = ch + DRINK_STAT[i], add = m.r8(A(-26400) + i);
  const v = (m.r8(p) + add) & 0xff;
  if (v < m.r8(A(-26394) + i) && v >= add) m.w8(p, v);
}
/** a member key in the tavern's screens: another real member (not the one shown) */
function tPick(m: Mem, k: number, cur: number): number {
  if (k === ESC) return -1;
  const n = s16(k - 0x31);
  if (n < 0 || n >= party(m) || n === cur || slotOf(m, n) >= 0x18) return -1;
  return n;
}
/** CODE+0x1CA2E food: the town's price A4-26434[screen] from the member, then every member's food +0x25 raised to 40 */
function tFood(m: Mem, io: SvcIo2, ch: number, o: Svc2Opts) {
  const cost = s16(m.r16(A(-26434) + 2 * screen(m)));
  if (!tPay(m, ch, cost)) { tMsg(io, 2); return; }
  for (let k = 0; k < party(m); k++) {
    const p = A(-10777) + slotOf(m, k) * 130;
    if (o.foodAll || m.r8(p) < 0x28) m.w8(p, 0x28);
  }
  tMsg(io, 0);
}
/** CODE+0x1CAC4 the drinks: A-F a drink at A4-26424[i] (not with a condition); after A4-26412[i] rounds the stat boost (and speed -2), else the
 * counter goes up; then rand(1, bonus(endurance) + 10) == 2 poisons (stat sync, condition bit 3) */
function tDrinks(m: Mem, io: SvcIo2, st: { ch: number; idx: number }, o: Svc2Opts) {
  let k: number;
  do {
    io.ui?.('tavern-drinks', { member: st.idx });
    k = toupper(key(io));
    if (k >= 0x41 && k <= 0x46) {
      const ch = st.ch;
      if (m.r8(ch + 38)) { tMsg(io, 4); continue; }
      const i = k - 0x41;
      const cost = s16(m.r16(A(-26424) + 2 * i));
      if (!tPay(m, ch, cost)) { tMsg(io, 2); continue; }
      if (o.noDrinkLimit || s16(m.r16(A(-22398) + 2 * i)) >= s16(m.r16(A(-26412) + 2 * i))) {
        tBoost(m, i, ch);
        if (m.r8(ch + 110) >= 2) m.w8(ch + 110, m.r8(ch + 110) - 2);
      } else m.w16(A(-22398) + 2 * i, m.r16(A(-22398) + 2 * i) + 1);
      if (randRange(m, 1, (statBonus(m, m.r8(ch + 115)) & 0xff) + 10) === 2) {
        syncStats(m, ch);
        m.w8(ch + 38, m.r8(ch + 38) | 8);
        tMsg(io, 8);
      } else tMsg(io, 6);
    } else if (k === 0x47) { tPay(m, st.ch, 0); }
    else {
      const n = tPick(m, k, st.idx);
      if (n >= 0) { st.idx = n; tClear(m); st.ch = tMember(m, io, n); }
    }
  } while (k !== ESC);
}
/** CODE+0x1CD2E the tips: A-C at A4-26464[screen*3 + i]; rand(1, bonus(endurance) + 5) == 1 diseases (bit 2), else the party bit A4-30828[...]
 * goes into the word +0x76 */
function tTips(m: Mem, io: SvcIo2, st: { ch: number; idx: number }, o: Svc2Opts) {
  let k: number;
  do {
    for (let i = 0; i < 3; i++) m.r16(A(-26464) + 2 * (screen(m) * 3 + i));
    io.ui?.('tavern-tips', { member: st.idx });
    k = toupper(key(io));
    if (k >= 0x41 && k <= 0x43) {
      const ch = st.ch;
      if (m.r8(ch + 38)) { tMsg(io, 4); continue; }
      const i = k - 0x41;
      const cost = s16(m.r16(A(-26464) + 2 * (screen(m) * 3 + i)));
      if (!tPay(m, ch, cost)) { tMsg(io, 2); continue; }
      if (!o.tipNoDisease && randRange(m, 1, (statBonus(m, m.r8(ch + 115)) & 0xff) + 5) === 1) {
        m.w8(ch + 38, m.r8(ch + 38) | 4); tMsg(io, 10);
      } else {
        m.w16(ch + 118, m.r16(ch + 118) | m.r16(A(-30828) + 2 * (screen(m) * 3 + i)));
        tMsg(io, 12);
      }
    } else if (k === 0x47) { tPay(m, st.ch, 0); }
    else {
      const n = tPick(m, k, st.idx);
      if (n >= 0) { st.idx = n; st.ch = tMember(m, io, n); }
    }
  } while (k !== ESC);
}
/** CODE+0x1CFCA a rumour for one gold: rand(1, bonus(endurance) + 5) == 1 tells it (the text by the calendar), else message 0 */
function tRumour(m: Mem, io: SvcIo2, ch: number) {
  if (m.r8(ch + 38)) { tMsg(io, 4); return; }
  if (!tPay(m, ch, 1)) { tMsg(io, 2); return; }
  if (randRange(m, 1, (statBonus(m, m.r8(ch + 115)) & 0xff) + 5) !== 1) { tMsg(io, 0); return; }
  io.ui?.('tavern-rumour', { n: rumourIndex(m) }); key(io);
}
/** CODE+0x1D0B4 the calendar talk (free) */
function tTalk(m: Mem, io: SvcIo2, ch: number) {
  if (m.r8(ch + 38)) { tMsg(io, 4); return; }
  io.ui?.('tavern-talk', { n: rumourIndex(m) }); key(io);
}
/** CODE+0x1D208 the tavern whole */
export function tavernService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  tClear(m);
  m.w8(A(-29148), 0xfd);
  let idx = 0;
  while (idx < party(m) && slotOf(m, idx) >= 0x18) idx++;
  if (!doorPrompt(m, io)) { orFlags(m, 6); svcCleanup(m); return; }
  orFlags(m, 6);
  orFlags(m, 1);
  let redraw = true, prices = true, ch = 0, k: number;
  do {
    if (redraw) { ch = tMember(m, io, idx); redraw = false; }
    if (prices) { io.ui?.('tavern', { member: idx, food: s16(m.r16(A(-26434) + 2 * screen(m))) }); }
    prices = true;
    k = toupper(key(io));
    switch (k) {
      case 0x41: tFood(m, io, ch, o); break;
      case 0x42: { const s = { ch, idx }; tDrinks(m, io, s, o); ch = s.ch; idx = s.idx; break; }
      case 0x43: { const s = { ch, idx }; tTips(m, io, s, o); ch = s.ch; idx = s.idx; break; }
      case 0x44: tRumour(m, io, ch); break;
      case 0x45: tTalk(m, io, ch); break;
      case 0x47: tPay(m, ch, 0); prices = false; break;
      default: {
        prices = false;
        const n = tPick(m, k, idx);
        if (n >= 0) { tClear(m); idx = n; redraw = true; }
      }
    }
  } while (k !== ESC);
  svcCleanup(m);
}

// ---- 126, 127, 128, 129..131 -----------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0xD576: two typed numbers (signed, up to 15) are the party's new x and y on this screen, then the border test and the cleanup */
export function teleService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  orFlags(m, 6);
  const ask = () => { let n: number; do n = (io.num?.() ?? 0) & 0xffff; while (!o.teleNoRange && s16(n) > 15); return n & 0xff; };
  const x = ask(), y = ask();
  m.w8(A(PX), x); m.w8(A(PY), y);
  mapCross(m, mlio(io));
  svcCleanup(m);
  m.w8(A(-31058), 1);
}
/** CODE+0xD634: one monster per member, type rand(1, 16) - 1 + 16 * y, A4-30654 = 0, then the fight (host call) */
export function fightService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  for (let i = 0; i < 11; i++) m.w8(A(-4574) + i, 0);
  m.w8(A(-30654), 0);
  let t = (randRange(m, 1, 16) - 1) & 0xff;
  if (!o.fightNoRow) t = (t + ((m.r8(A(PY)) << 4) & 0xff)) & 0xff;
  for (let k = 0; k < party(m); k++) m.w8(A(-4574) + k, t);
  battle(m, io);
}
const HALVE = [112, 109, 108, 115, -88, 114, 113, 106, 111, 110, 107];
/** CODE+0xD6A4: on one of the ten table squares (A4-28880 x / -28870 y) the square's event bit goes, the party moves to (A4-28860, -28850), a key,
 * and every member's stats, levels and spell points are halved */
export function portalService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  let i = 0;
  for (; i < 10; i++) if (m.r8(A(-28880) + i) === m.r8(A(PX)) && m.r8(A(-28870) + i) === m.r8(A(PY))) break;
  if (i >= 10) return;
  const c = cellAt2(m); m.w8(c, m.r8(c) & 0x7f);
  m.w8(A(-21974), m.r8(A(-21974)) & 0x7f);
  m.w8(A(PX), m.r8(A(-28860) + i)); m.w8(A(PY), m.r8(A(-28850) + i));
  mapCross(m, mlio(io));
  m.w8(A(-31058), 1);
  orFlags(m, 5);
  io.ui?.('portal', {});
  anyKey(io);
  for (let k = 0; k < party(m); k++) {
    const ch = charPtr(m, k);
    if (o.portalNoHalve) continue;
    for (const f of HALVE) { if (f < 0) m.w16(ch - f, m.r16(ch - f) >>> 1); else m.w8(ch + f, m.r8(ch + f) >>> 1); }
  }
  svcCleanup(m);
}
/** CODE+0xD89C(n): item rand(1, A4-28840[n]) + A4-28837[n] - 1 into the first free pack slot of the party (members in order); then a key and the
 * square's event bit cleared; no free slot: only the cleanup */
export function itemService(m: Mem, io: SvcIo2, n: number, o: Svc2Opts = {}): void {
  let item = randRange(m, 1, m.r8(A(-28840) + n)) & 0xff;
  item = o.itemNoRange ? item : (item + m.r8(A(-28837) + n) - 1) & 0xff;
  let ch = 0, j = 0, found = false;
  for (let k = 0; k < party(m) && !found; k++) {
    ch = charPtr(m, k);
    for (j = 0; j < 6; j++) if (m.r8(ch + 58 + j) === 0) { found = true; break; }
  }
  if (found) {
    m.w8(ch + 58 + j, item);
    orFlags(m, 2);
    io.ui?.('item', { item });
    anyKey(io);
    const c = cellAt2(m); m.w8(c, m.r8(c) & 0x7f);
    m.w8(A(-21974), m.r8(A(-21974)) & 0x7f);
  }
  svcCleanup(m);
}

// ---- 203..207 --------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x143DE the closing message n (two lines, a key) and the cleanup; n < 0: the cleanup only */
function closing(m: Mem, io: SvcIo2, n: number) { if (n >= 0) { io.ui?.('msg', { n }); anyKey(io); } svcCleanup(m); }
/** a member digit 1..party (Esc asks again) */
function pickMember(m: Mem, io: SvcIo2): number {
  let k: number;
  do k = keyRange(io, 0x31, (m.r8(A(-31065)) + 0x30) & 0xff); while (k === ESC);
  return k - 0x31;
}
/** CODE+0x1445A (203): a member's gold becomes experience (hirelings: message 2; no gold: message 4; done: message 0) */
export function xpGoldService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  orFlags(m, 2);
  const n = pickMember(m, io), ch = charPtr(m, n);
  let msg = 0;
  if (slotOf(m, n) >= 0x18 && !o.xpHirelings) msg = 2;
  else if (m.r32(ch + 102) === 0) msg = 4;
  if (!msg) { m.w32(ch + 98, (m.r32(ch + 98) + m.r32(ch + 102)) >>> 0); m.w32(ch + 102, 0); }
  closing(m, io, msg);
}
/** CODE+0x1456E (204): every real member's gold x 3 becomes experience; message 6 */
export function xpGold3Service(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  orFlags(m, 2);
  for (let k = 0; k < party(m); k++) {
    if (slotOf(m, k) >= 0x18) continue;
    const ch = charPtr(m, k), v = Math.imul(m.r32(ch + 102), o.xp3Times1 ? 1 : 3) >>> 0;
    m.w32(ch + 102, 0); m.w32(ch + 98, (m.r32(ch + 98) + v) >>> 0);
  }
  closing(m, io, 6);
}
/** CODE+0x145E2 (205): a member's gems (+0x5C) x 10 become experience (message 8); no gems: message 10 */
export function xpGemsService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  orFlags(m, 2);
  const ch = charPtr(m, pickMember(m, io));
  let msg = 8;
  if (m.r16(ch + 92) === 0) msg = 10;
  else { m.w32(ch + 98, (m.r32(ch + 98) + m.r16(ch + 92) * (o.gemsX1 ? 1 : 10)) >>> 0); m.w16(ch + 92, 0); }
  closing(m, io, msg);
}
/** CODE+0x146E4 (206): hit points (bonus(endurance base +0x27) + A4-27884[class]) x level (+0x20), kept to 16 bits, set as +0x74 and +0x60 when above
 * the current +0x60 and the member has 0xF0000 gold or more (not paid); no message and no cleanup */
export function hpService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  orFlags(m, 2);
  let k: number;
  do k = keyRange(io, 0x31, (m.r8(A(-31065)) + 0x30) & 0xff); while (k === ESC);
  const n = k - 0x31;
  if (slotOf(m, n) >= 0x18) return;
  const ch = charPtr(m, n);
  const v = (statBonus(m, m.r8(ch + 39)) + m.r8(A(-27884) + m.r8(ch + 15))) & 0xff;
  const hp = (v * m.r8(ch + 32)) & 0xffff;
  if (hp <= m.r16(ch + 96)) return;
  if (!o.hpNoGold && m.r32(ch + 102) < 0xf0000) return;
  m.w16(ch + 116, hp); m.w16(ch + 96, hp);
}
/** CODE+0x1480A (207): when a member has the key bit (+0x80 bit 1): a digit 1..8 (Esc leaves without the cleanup); 5..8 also set the era word
 * A4-31158; then the map loader to (A4-27860[d-1], A4-27876[d-1], A4-27868[d-1]); without the key: message 16 */
export function eraService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  orFlags(m, 3);
  let has = false;
  for (let k = 0; k < party(m) && !has; k++) if (m.r8(charPtr(m, k) + 128) & 2) has = true;
  if (!has) { closing(m, io, 16); return; }
  const k = keyRange(io, 0x31, 0x38);
  if (k === ESC) return;
  const d = k - 0x30;
  if (d >= 5 && !o.eraNoYear) m.w16(A(-31158), d & 0xff);
  m.w8(A(PX), m.r8(A(-27876) + d - 1)); m.w8(A(PY), m.r8(A(-27868) + d - 1));
  call(io, 'goto', [m.r8(A(-27860) + d - 1), m.r8(A(PX)), m.r8(A(PY))]);
  m.w8(A(-31056), 0);
  svcCleanup(m);
}

// ---- 7, 8 ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x452C a saturating subtract */
function satSub(m: Mem, p: number, n: number) { const v = m.r8(p); m.w8(p, v < n ? 0 : v - n); }
/** CODE+0xA3AE a skill's stat bonuses taken back (the 16 skills by their number; 0, 3, 4, 10..13 change nothing) */
const SKILL_TAKE: Record<number, [number, number][]> = {
  1: [[20, 5], [111, 5]], 2: [[19, 5], [110, 5]], 5: [[18, 5], [109, 5]], 6: [[21, 5], [112, 5]], 7: [[16, 5], [107, 5]],
  8: [16, 17, 18, 19, 20, 21, 30, 39, 107, 110, 111, 115, 108, 109, 112].map(f => [f, 1] as [number, number]),
  9: [[17, 5], [108, 5]], 14: [[30, 15]], 15: [[39, 5], [115, 5]],
};
export function skillTake(m: Mem, ch: number, s: number) { for (const [f, n] of SKILL_TAKE[s & 15] ?? []) satSub(m, ch + f, n); }
/** CODE+0x3E02: keys until Esc or one in lo..hi (unsigned bytes) */
const keyIn = keyRange;
/** CODE+0xA62C (7): on screen 0 a Y / N, a member, and (a hireling, or 100 gold and more, not paid) both skills of +0x50 taken back and the byte
 * cleared; on other screens a member's resistances +0x16..+0x1D shown (CODE+0xA118); the cleanup */
export function skillService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  if (screen(m) !== 0) {
    orFlags(m, 1);
    const p = m.r32(A(-29070)); const hi = (party(m) + 0x30) & 0xff; wText(m, p + 30, hi);
    const k = keyIn(io, 0x31, s8(hi) & 0xffff);
    if (k !== ESC) {
      const ch = charPtr(m, k - 0x31);
      orFlags(m, 2);
      const r = [22, 26, 23, 27, 24, 28, 25, 29].map(f => m.r8(ch + f));
      io.ui?.('resistances', { member: k - 0x31, r });
      while (key(io) === 0) { /* again */ }
    }
    svcCleanup(m);
    return;
  }
  orFlags(m, 2);
  let k: number;
  do k = toupper(key(io)); while (k !== 0x59 && k !== 0x4e);
  if (k === 0x59) {
    const p = m.r32(A(-29090)); const hi = (party(m) + 0x30) & 0xff; wText(m, p + 24, hi);
    const d = keyIn(io, 0x31, s8(hi) & 0xffff);
    if (d !== ESC) {
      const n = d - 0x31, ch = charPtr(m, n);
      let ok = true;
      if (!o.skillNoGold && slotOf(m, n) < 0x18 && m.r32(ch + 102) < 100) ok = false;
      if (ok) { skillTake(m, ch, m.r8(ch + 80) & 15); skillTake(m, ch, m.r8(ch + 80) >> 4); m.w8(ch + 80, 0); }
      while (key(io) === 0) { /* again */ }
    }
  }
  svcCleanup(m);
}
/** CODE+0x9D76 (8): the arena. The first pack item 0xD0..0xD3 of the party is the ticket (A4-31057 = its number, the item removed); one monster per member of
 * type ((t * 3 + A4-29066[screen]) * 16 + rand(1, 16)) & 0xFF, A4-31083 = 0x80, the fight; won: the found buffer cleared, the prize A4-29060[t][min(screen, 2)]
 * to the first real member and every member's bit A4-29000 at the record offset 121 + A4-29012; lost: A4-31210 = 1 (no key, no cleanup). Without a
 * ticket a message. The square's event bit is set again on the way out. */
export function arenaService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  orFlags(m, 2);
  let ch = 0, j = 0, item = 0, found = false;
  for (let k = 0; k < party(m) && !found; k++) {
    ch = charPtr(m, k);
    for (j = 0; j < 6; j++) { item = m.r8(ch + 58 + j); if (item >= 0xd0 && item <= 0xd3) { found = true; break; } }
  }
  if (found) {
    const t = (item - 0xd0) & 0xff;
    m.w8(A(-31057), t);
    removePackItem(m, ch, j);
    let type = (Math.imul(m.r8(A(-31057)), 3) & 0xff) + m.r8(A(-29066) + screen(m));
    type = (Math.imul(type & 0xff, 16) & 0xff);
    type = (type + randRange(m, 1, 16)) & 0xff;
    for (let i = 0; i < 11; i++) m.w8(A(-4574) + i, 0);
    for (let k = 0; k < party(m); k++) m.w8(A(-4574) + k, type);
    m.w8(A(-31083), 0x80);
    battle(m, io);
    arenaAfter(m, io, o);
    return;
  }
  io.ui?.('arena-no-ticket', {});
  arenaOut(m, io);
}
/** the arena after its fight (the engine resumes here when the fight was played interactively): the outcome A4-30653, the ticket A4-31057 */
export function arenaAfter(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  if (m.r8(A(-30653)) === 0) m.w8(A(-31210), 1);
  else {
    m.w8(A(-30653), 0);
    clearFound(m);
    const t = m.r8(A(-31057));
    const s = Math.min(screen(m), 2);
    let prize = m.r32(A(-29060) + t * 12 + s * 4);
    for (let k = 0; k < party(m); k++) {
      const c = charPtr(m, k);
      if (slotOf(m, k) < 0x18) { m.w32(c + 102, (m.r32(c + 102) + prize) >>> 0); if (!o.arenaAllGold) prize = 0; }
      const p = c + m.r8(A(-29012) + t * 3 + s) + 121;
      m.w8(p, m.r8(p) | m.r8(A(-29000) + t * 3 + s));
    }
    io.ui?.('arena-prize', { gold: m.r32(A(-29060) + t * 12 + s * 4) });
  }
  arenaOut(m, io);
}
function arenaOut(m: Mem, io: SvcIo2) {
  if (m.r8(A(-31210)) === 0) { anyKey(io); svcCleanup(m); }
  m.w8(A(-21974), m.r8(A(-21974)) | 0x80);
  const c = cellAt2(m); m.w8(c, m.r8(c) | 0x80);
}

// ---- 226, 253 ----------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x18204 (226): the text of the day (day % 22, signed) until Space */
export function jokeService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  orFlags(m, 6);
  const d = s16(m.r16(A(-31198) + 2 * s16(m.r16(A(-31158)))));
  io.ui?.('joke', { n: d % 22 });
  if (o.jokeAnyKey) key(io); else while (key(io) !== 0x20) { /* again */ }
  svcCleanup(m);
}
/** CODE+0x1493C (253): a key, then the guardians (slot types 0xFF 0xE1 0xC2 0xC1 0xE0, A4-31083 = 0x83) in a fight; won: the control room (host
 * call), lost: A4-31210 = 1. No cleanup. */
export function controlService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  m.w8(A(-29148), 0xfd);
  for (let i = 0; i < 11; i++) m.w8(A(-4574) + i, 0);
  io.ui?.('guardians', {});
  key(io);
  [0xff, 0xe1, 0xc2, 0xc1, 0xe0].forEach((v, i) => m.w8(A(-4574) + i, v));
  m.w8(A(-31083), o.ctlNoSurprise ? 0 : 0x83);
  for (let i = 5; i < 11; i++) m.w8(A(-4574) + i, 0);
  battle(m, io);
  controlAfter(m, io);
}
/** service 253 after its fight: won, the control room (host call); lost, A4-31210 = 1 */
export function controlAfter(m: Mem, io: SvcIo2): void {
  if (m.r8(A(-30653))) call(io, 'control', []);
  else m.w8(A(-31210), 1);
}
/** a service that stopped at its fight (the engine played it): the rest of the routine (fight 127 has none) */
export function serviceAfterBattle(m: Mem, name: Service2Name, io: SvcIo2, o: Svc2Opts = {}): void {
  if (name === 'arena') arenaAfter(m, io, o);
  else if (name === 'ctl') controlAfter(m, io);
}

// ---- 100 ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x15D3C(0): Y / N (the reader depends on the overland flag A4-31202; all are the one key script here): A4-31057 = 1 on Y */
function yesNo(m: Mem, io: SvcIo2): boolean {
  m.w8(A(-31057), 0);
  m.r8(A(-31202));
  let k: number;
  do k = toupper(key(io)); while (k !== 0x59 && k !== 0x4e);
  if (k === 0x59) m.w8(A(-31057), 1);
  return k === 0x59;
}
const WELL_STAT = [0x10, 0x12, 0x14, 0x27, 0x13, 0x15, 0x11];
/** CODE+0xDF04 (100): Y / N, then digits 1..7 until Esc. While a member carries the bit +0x7D bit 1 (re-scanned before each digit, kept once found),
 * the next digit d raises a base stat of every such member by 10 (above 0x5A: 100; CODE+0xDD18) and clears their bits; otherwise (CODE+0xDE2C)
 * rand(1, 254) > 0x7F gives nothing, else item 0xDA goes into the first free pack slot of the party (message 14, or d + 7 when there is none). */
export function wellService(m: Mem, io: SvcIo2, o: Svc2Opts = {}): void {
  let flag = 0;
  orFlags(m, 2);
  if (!yesNo(m, io)) { svcCleanup(m); return; }
  orFlags(m, 1);
  let k: number;
  do {
    for (let i = 0; i < party(m) && !flag; i++) if (m.r8(charPtr(m, i) + 125) & 2) flag = 1;
    io.ui?.('well', {});
    k = keyRange(io, 0x31, 0x37);
    if (k === ESC) break;
    const d = k - 0x31;
    if (flag) {
      for (let i = 0; i < party(m); i++) {
        const ch = charPtr(m, i);
        if (!(m.r8(ch + 125) & 2)) continue;
        m.w8(ch + 125, m.r8(ch + 125) & 0xfd);
        const p = ch + (WELL_STAT[d] ?? 0x11), v = m.r8(p);
        m.w8(p, !o.wellNoCap && v > 0x5a ? 100 : (v + 10) & 0xff);
      }
      io.ui?.('msg', { n: d }); anyKey(io);
      flag = 0;
    } else {
      let done = false;
      if (s16(randRange(m, 1, 0xfe)) <= 0x7f) {
        for (let i = 0; i < party(m) && !done; i++) {
          const ch = charPtr(m, i);
          for (let j = 0; j < 6; j++) if (m.r8(ch + 58 + j) === 0) { m.w8(ch + 58 + j, 0xda); m.w8(ch + 64 + j, 0); m.w8(ch + 70 + j, 0); done = true; break; }
        }
      }
      io.ui?.('msg', { n: done ? 14 : d + 7 }); anyKey(io);
    }
  } while (k !== ESC);
  svcCleanup(m);
}

// ---- 201 / 202: the quest givers ---------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x18C74: the first pack slot (party order) holding `item`: the record of the member searched last and the slot (-1 when none) */
function findItem(m: Mem, item: number): { ch: number; slot: number } {
  let ch = 0, j = 6;
  for (let k = 0; k < party(m); k++) {
    ch = charPtr(m, k);
    for (j = 0; j < 6; j++) if (m.r8(ch + 58 + j) === (item & 0xff)) break;
    if (j !== 6) break;
  }
  return { ch, slot: j === 6 ? -1 : j };
}
/** CODE+0x18D06: remove `item` from the party's packs (the first one found) */
function takeItem(m: Mem, item: number) { const f = findItem(m, item); if (f.slot !== -1) removePackItem(m, f.ch, f.slot); }
const QUEST_MON = -23253, QUEST_ITEM = -23254, QUEST_MODE = -23252, QUEST_PAY = -27320;
/** CODE+0x18D3A (202) a member's monster quest: bit 1 of +0x7C set (the kill was made), the same monster as the first one turned in, alive:
 * the reward A4-27360[i] (i = the first of ten where the monster index is below A4-27370[i]) into the experience; +0x78 and the bit cleared */
function turnInMonster(m: Mem, ch: number, o: Svc2Opts): number {
  if (!(m.r8(ch + 124) & 2)) return 0;
  const x = m.r8(ch + 120);
  if (m.r8(A(QUEST_MON)) === 0) m.w8(A(QUEST_MON), x);
  if (x !== m.r8(A(QUEST_MON)) || m.r8(ch + 38) >= 0x80) return 0;
  let i = 0;
  while (i < 10 && !(x < m.r8(A(-27370) + i))) i++;
  m.w32(A(QUEST_PAY), m.r32(A(-27360) + 4 * i));
  if (!o.questNoReward) m.w32(ch + 98, (m.r32(ch + 98) + m.r32(A(QUEST_PAY))) >>> 0);
  m.w8(ch + 120, 0);
  m.w8(ch + 124, m.r8(ch + 124) & 0xfd);
  return 1;
}
/** CODE+0x18DE0 (201) a member's item quest: the first holder of a quest item brings it (the item is taken), the others sharing the same item are
 * paid with it; alive members get (the item's gold word x 8) as experience and +0x78 cleared */
function turnInItem(m: Mem, ch: number, o: Svc2Opts): number {
  const x = m.r8(ch + 120);
  if (!x) return 0;
  const first = m.r8(A(QUEST_ITEM)) === 0;
  if (m.r8(A(QUEST_ITEM)) !== x && !first) return 0;
  let ok = !first;
  if (first) {
    const f = findItem(m, x);
    if (f.slot + 1) { ok = true; m.w8(A(QUEST_ITEM), x); takeItem(m, x); }
  }
  if (!ok || m.r8(ch + 38) >= 0x80) return 0;
  m.w8(ch + 120, 0);
  m.w32(A(QUEST_PAY), (m.r16(A(-16108) + x * 20) << 3) >>> 0);
  if (!o.questNoReward) m.w32(ch + 98, (m.r32(ch + 98) + m.r32(A(QUEST_PAY))) >>> 0);
  return 1;
}
/** CODE+0x18FBA: the three items 0xE2..0xE4 all in the party's packs: taken, 1 */
function threeItems(m: Mem): number {
  const have = [0xe2, 0xe3, 0xe4].map(it => findItem(m, it).slot + 1);
  if (!have.every(Boolean)) return 0;
  for (const it of [0xe2, 0xe3, 0xe4]) takeItem(m, it);
  return 1;
}
/** CODE+0x193AC the quests finished: per member with +0x7C bit 2 and bit 0 = the giver's kind; 202: bits 5-7 all set (cleared; counts unless bit 4);
 * 201: unless bit 3, the three items (once). From the first that counts on (the count is never reset), each such member gets bit 3 (201) or 4 (202),
 * loses bit 2 and gains 100,000 / 1,000,000 experience. Then every member's own quest is turned in. Returns how many things happened. */
function questsDone(m: Mem, io: SvcIo2, o: Svc2Opts): number {
  const mode = m.r8(A(QUEST_MODE));
  let cnt = 0, done = 0;
  for (let k = 0; k < party(m); k++) {
    const ch = charPtr(m, k), b = m.r8(ch + 124);
    if (!(b & 4) || (b & 1) !== mode) continue;
    if (mode === 1) {
      if ((b & 0xe0) === 0xe0) { m.w8(ch + 124, m.r8(ch + 124) & 0x1f); if (!(b & 0x10)) cnt++; }
    } else if (!(b & 8)) {
      if (!done) done = threeItems(m);
      if (done) cnt++;
    }
    if (cnt) {
      done++;
      m.w8(ch + 124, (m.r8(ch + 124) & 0xfb) | (mode ? 0x10 : 8));
      if (!o.questNoReward) m.w32(ch + 98, (m.r32(ch + 98) + (mode === 1 ? 1000000 : 100000)) >>> 0);
    }
  }
  if (done) io.ui?.('quest-done', {});
  for (let k = 0; k < party(m); k++) {
    const ch = charPtr(m, k);
    m.w8(A(QUEST_ITEM), 0); m.w8(A(QUEST_MON), 0);
    if (!(mode === 0 ? turnInItem(m, ch, o) : turnInMonster(m, ch, o))) continue;
    for (let j = 0; j < party(m); j++) { const c = charPtr(m, j); if (mode === 1) turnInMonster(m, c, o); else turnInItem(m, c, o); }
    if (mode === 0) { m.r32(A(QUEST_PAY)); io.ui?.('quest-item-paid', { item: m.r8(A(QUEST_ITEM)) }); }
    else { m.w8(A(-4574), m.r8(A(QUEST_MON))); unpackMonster(m, 0); m.r32(A(QUEST_PAY)); io.ui?.('quest-monster-paid', { monster: m.r8(A(QUEST_MON)) }); }
    done++;
  }
  return done;
}
/** CODE+0x1961E the quest under way: the first member with bit 2 (a finished task is shown) or a target +0x78 (monster: unpacked for its name) */
function questShown(m: Mem): number {
  for (let k = 0; k < party(m); k++) {
    const ch = charPtr(m, k), b = m.r8(ch + 124);
    if (b & 4) return 1;
    const x = m.r8(ch + 120);
    if (!x) continue;
    if (b & 1) { m.w8(A(QUEST_MON), x); m.w8(A(-4574), x); unpackMonster(m, 0); }
    else m.w8(A(QUEST_ITEM), x);
    return 1;
  }
  return 0;
}
/** CODE+0x18EC0 an item quest's target for choice `i`: a weighted pick over the table A4-27400[i*8] (quirk: compared with entry n, reduced by entry
 * n + 1) plus the base A4-27418[i*6 + n - 1] */
function pickItemQuest(m: Mem, i: number): number {
  let r = (randRange(m, 1, m.r8(A(-27400) + i * 8)) - 1) & 0xff;
  let n = 1;
  for (; n < 7; n++) {
    if (r < m.r8(A(-27400) + i * 8 + n)) break;
    r = (r - m.r8(A(-27400) + i * 8 + n + 1)) & 0xff;
  }
  n--;
  r = (r + m.r8(A(-27418) + i * 6 + n)) & 0xff;
  m.w8(A(QUEST_ITEM), r);
  return r;
}
/** CODE+0x18F78 a monster quest's target: rand(1, A4-27376[i]) + A4-27373[i] */
function pickMonsterQuest(m: Mem, i: number): number {
  const r = (randRange(m, 1, m.r8(A(-27376) + i)) + m.r8(A(-27373) + i)) & 0xff;
  m.w8(A(QUEST_MON), r);
  return r;
}
/** CODE+0x19030 accept quest `i` (A..C): every member gets the target in +0x78 and bit 0 of +0x7C = the kind */
function acceptQuest(m: Mem, io: SvcIo2, i: number) {
  const mode = m.r8(A(QUEST_MODE));
  const v = mode === 0 ? pickItemQuest(m, i) : pickMonsterQuest(m, i);
  const bit = mode === 0 ? 0 : 1;
  for (let k = 0; k < party(m); k++) { const ch = charPtr(m, k); m.w8(ch + 120, v); m.w8(ch + 124, (m.r8(ch + 124) & 0xfe) | bit); }
  if (mode === 1) { m.w8(A(-4574), v); unpackMonster(m, 0); }
  io.ui?.('quest-given', { kind: mode, target: v });
}
/** CODE+0x191A6 (D) the giver's great task: members without its done bit (0x08 / 0x10) get bit 2 and the kind; 1 when any did, else -1 (ask again) */
function greatQuest(m: Mem, io: SvcIo2): number {
  const mode = m.r8(A(QUEST_MODE)), mask = mode ? 0x10 : 8;
  let n = 0;
  for (let k = 0; k < party(m); k++) {
    const ch = charPtr(m, k), b = m.r8(ch + 124);
    if (b & mask) continue;
    n++;
    m.w8(ch + 124, (b & 0xfe) | 4 | (mode ? 1 : 0));
  }
  if (n) io.ui?.('quest-great', {});
  return n ? 1 : -1;
}
/** CODE+0x1980A(kind) (201 kind 0: items, 202 kind 1: monsters): finished quests paid first; a quest under way shown; else Y / N and A..C a quest,
 * D the great task (Esc or N: the party is put out at (9, 10) / (3, 5) through the border test) */
export function questService(m: Mem, io: SvcIo2, kind: number, o: Svc2Opts = {}): void {
  let out = 0;
  m.w8(A(-29148), 0xfd);
  m.w8(A(-31056), 7);
  m.w8(A(QUEST_MODE), kind);
  run: {
    if (questsDone(m, io, o)) break run;
    if (questShown(m)) break run;
    let k: number;
    do k = toupper(key(io)); while (k !== 0x59 && k !== 0x4e);
    if (k !== 0x59) { out++; break run; }
    for (;;) {
      do k = toupper(key(io)); while (!(k === ESC || (k >= 0x41 && k <= 0x44)));
      let r = k === ESC ? ESC : k - 0x41;
      if (r < 3) acceptQuest(m, io, r);
      if (r === 3) r = greatQuest(m, io);
      if (r === ESC) out++;
      if (r !== -1) break;
    }
  }
  if (out) {
    m.w8(A(PX), 9); m.w8(A(PY), 10);
    if (m.r8(A(QUEST_MODE)) === 1) { m.w8(A(PX), 3); m.w8(A(PY), 5); }
    mapCross(m, mlio(io));
    m.w8(A(-31058), 1);
  } else while (key(io) !== 0x20) { /* again */ }
  m.w8(A(-21960), 0xff);
  svcCleanup(m);
}

/** run service `name` (129..131 pass their argument 0..2) */
export function runService2(m: Mem, name: Service2Name, io: SvcIo2, o: Svc2Opts = {}, arg = 0): void {
  switch (name) {
    case 'tavern': tavernService(m, io, o); break;
    case 'tele': teleService(m, io, o); break;
    case 'fight': fightService(m, io, o); break;
    case 'portal': portalService(m, io, o); break;
    case 'item': itemService(m, io, arg, o); break;
    case 'xp1': xpGoldService(m, io, o); break;
    case 'xp2': xpGold3Service(m, io, o); break;
    case 'gems': xpGemsService(m, io, o); break;
    case 'hp': hpService(m, io, o); break;
    case 'era': eraService(m, io, o); break;
    case 'skill': skillService(m, io, o); break;
    case 'arena': arenaService(m, io, o); break;
    case 'joke': jokeService(m, io, o); break;
    case 'ctl': controlService(m, io, o); break;
    case 'well': wellService(m, io, o); break;
    case 'quest': questService(m, io, arg, o); break;
  }
}
