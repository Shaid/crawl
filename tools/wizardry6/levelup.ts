/**
 * Wizardry 6 (Amiga): the level-up screens, state 0x16 (game-rules section 34, pass 29). Original TypeScript derived from the disassembly
 * only, diffed against the game under Unicorn (oracle/sheet.py --levels -> oracle/levelup-vectors.json, __tests__/sheet.test.ts).
 *
 *  - `levelUpState`: LAB_1705 (CODE+0x3ec20): every party member, LAB_16FE while the experience reaches the class's threshold, LAB_16F9.
 *  - one level: the spell tier LAB_16F1, the sheet, the attribute raises LAB_16EA, hit points and stamina LAB_16B3, the wear of the byte +430
 *    with attacks per round and armour LAB_16C0, the skill points LAB_16AC and their spending LAB_16A4, the spell picks LAB_16D7 and LAB_13E1.
 *
 * The dice and the class arithmetic are instruction immediates, ported as code; the thresholds are the scenario's (section 0).
 */
import type { W6Win } from './screen';
import { printMessage } from './screen';
import { load } from './options-menu';
import { levelUpHpStamina } from './rules';
import { attacksPerRound } from './equip';
import { sheetSpellPick } from './sheet-magic';
import { spendScreen } from './sheet-skill';
import { SD, drawSheet, num, spellPoints, substitute, type SheetCtx, type SheetGen } from './sheet';

export interface LevelCtx extends SheetCtx {
  /** the member on the screen (view only) */
  who?: number;
  /** the 16 thresholds of a class (scenario.dbs section 0) */
  xp(cls: number): readonly number[];
}

/** message ids */
export const LEVEL_MSG = {
  keys: 300, className: 0x78, attrLabel: 0xcc, made: 0x1392, one: 0x1393, many: 0x1394, stamina: 0x1395, raised: 0x1396, attrName: 0x13ba,
  newSpell: 0x2be, choose: 0x2bf,
} as const;

const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const trunc = Math.trunc;
const P = (c: SheetCtx, i: number) => c.a4 - 17922 + s16(i) * 0x1b0;
const u8 = (c: SheetCtx, i: number, o: number) => c.m.u8(P(c, i) + o);
const u16 = (c: SheetCtx, i: number, o: number) => c.m.u16(P(c, i) + o);
const w8 = (c: SheetCtx, i: number, o: number, v: number) => c.m.w8(P(c, i) + o, v & 0xff);
const w16 = (c: SheetCtx, i: number, o: number, v: number) => c.m.w16(P(c, i) + o, v & 0xffff);
const add16 = (c: SheetCtx, i: number, o: number, v: number) => w16(c, i, o, u16(c, i, o) + v);
const hex16 = (v: number) => (v & 0xffff).toString(16).padStart(4, '0');

/** LAB_16A2(low, text, sound): a centred line under the sheet, a sound, the game's delay */
export function announce(c: SheetCtx, low: W6Win, text: Uint8Array, sound: number): void {
  const { s } = c;
  s.fill(low, 0x20, 3, 0);
  s.redraw(low);
  s.gotoxy(low, 20 - trunc((text.length + 1) / 2), 1);
  s.putsTile(low, text, 3);
  if (sound > 0) c.fx.push(['jt-32634', '0000']);
  c.fx.push(['LAB_005E', hex16(c.m.u16(c.a4 + SD.delayWord))]);
}

/** LAB_16EA: up to three draws for an attribute below 18 not raised this level; then half the time once more */
function raiseAttributes(c: LevelCtx, sheet: W6Win, low: W6Win, ch: number): void {
  const { s } = c, raised = new Set<number>();
  const open = (k: number) => u8(c, ch, 300 + k) < 18 && !raised.has(k);
  do {
    let k = 0, tries = 0;
    do { k = c.rng.random(7); tries++; } while (!open(k) && tries < 3);
    if (!open(k)) continue;
    raised.add(k);
    w8(c, ch, 300 + k, u8(c, ch, 300 + k) + 1);
    const text = substitute(load(c, LEVEL_MSG.raised), load(c, LEVEL_MSG.attrName + k), 0x24);
    const line = (colour: number, pen: number) => {
      s.gotoxy(sheet, 1, k + 5); s.putsText(sheet, load(c, LEVEL_MSG.attrLabel + k), colour);
      sheet.cx = (sheet.cx + 1) & 0xff;
      num(c, sheet, u8(c, ch, 300 + k), 2, pen);
    };
    line(-5, -1);
    announce(c, low, text, 1);
    line(5, 1);
  } while (c.rng.random(2) !== 0);
}

/** LAB_16B3: the gains (rules.ts) added and shown */
function gainHpStamina(c: LevelCtx, sheet: W6Win, low: W6Win, ch: number): void {
  const { s } = c;
  const g = levelUpHpStamina(c.rng, u8(c, ch, 415), u8(c, ch, 300), u8(c, ch, 303), s16(u16(c, ch, 36)), u8(c, ch, 431));
  add16(c, ch, 24, g.hp); add16(c, ch, 26, g.hp); add16(c, ch, 28, g.stamina); add16(c, ch, 30, g.stamina);
  const title = load(c, LEVEL_MSG.stamina);
  const st = s16(u16(c, ch, 28));
  let pct = s16(trunc(s16(st * 100) / s16(u16(c, ch, 30))));
  if (pct < 1 && st > 0) pct = 1;
  s.gotoxy(sheet, 15, 8); num(c, sheet, pct, 3, -6);
  announce(c, low, title, 1);
  s.gotoxy(sheet, 15, 8); num(c, sheet, pct, 3, 6);
  const text = substitute(load(c, g.hp === 1 ? LEVEL_MSG.one : LEVEL_MSG.many), Uint8Array.from(String(g.hp), (x) => x.charCodeAt(0)), 0x24);
  const hp = (pen: number) => {
    s.gotoxy(sheet, 14, 5); num(c, sheet, s16(u16(c, ch, 24)), 4, pen);
    s.gotoxy(sheet, 14, 6); num(c, sheet, s16(u16(c, ch, 26)), 4, pen);
  };
  hp(-6);
  announce(c, low, text, 1);
  hp(6);
}

/** LAB_16C0 (only up to level 20): a per-class roll off the byte +430, LAB_15AF's attacks per round, the armour from speed (and class 12 / 13) */
function wearAndSwings(c: LevelCtx, ch: number): void {
  const level = s16(u16(c, ch, 36));
  if (level > 20) return;
  const cls = u8(c, ch, 415);
  const [n, add] = [0, 4, 8, 10, 12].includes(cls) ? [4, 2] : [1, 5, 7, 9].includes(cls) ? [3, 1] : [2, 3, 6].includes(cls) ? [4, 1] : [4, 3];
  let d = cls < 14 ? c.rng.random(n!) + add! : 0;
  if (u8(c, ch, 304) < 8) d--;
  if ((level & 0xffff) < u8(c, ch, 431)) d = 0;
  w8(c, ch, 430, u8(c, ch, 430) - d);
  if (s8(u8(c, ch, 430)) < 0) w8(c, ch, 430, 0);
  if (cls < 14) {
    const [cap, a, b, x, y] = [1, 5, 7, 9].includes(cls) ? [2, 12, 12, 7, 7] : [2, 3, 6].includes(cls) ? [3, 10, 8, 7, 5] : [4, 7, 5, 6, 3];
    attacksPerRound({ m: c.m as never, a4: c.a4, rng: c.rng }, ch, cap!, a!, b!, x!, y!);
  }
  let ac = 10;
  if (u8(c, ch, 305) > 15) ac--;
  if (u8(c, ch, 305) > 17) ac--;
  if (u8(c, ch, 413) === 5) ac -= 2;
  if (cls === 13 || cls === 12) ac -= (level > 20 ? 20 : trunc(level / 2)) + trunc(u8(c, ch, 324) / 10);
  const diff = s16(ac - s8(u8(c, ch, 352)));
  if (diff !== 0) {
    w8(c, ch, 352, ac);
    for (let k = 3; k < 8; k++) w8(c, ch, 352 + k, u8(c, ch, 352 + k) + diff);
  }
}

/** LAB_16AC's table per class: [attributes averaged, divisor, die, skill] (attributes are record offsets) */
const AUTO: Readonly<Record<number, ReadonlyArray<readonly [readonly number[], number, number, number]>>> = {
  1: [[[301], 3, 3, 28]], 2: [[[302], 3, 3, 26]], 3: [[[301, 304], 4, 3, 15], [[304, 305], 4, 2, 14]], 4: [[[304, 305], 4, 2, 7], [[301, 303], 4, 2, 11]],
  5: [[[301], 3, 3, 25]], 6: [[[301, 304], 3, 3, 12]], 7: [[[301, 302], 3, 3, 27]], 9: [[[301], 4, 2, 28], [[302], 4, 2, 26]], 11: [[[304, 305], 3, 3, 1]],
  13: [[[304, 305], 4, 3, 9], [[304, 305], 4, 2, 16]],
};
/** LAB_16AC with LAB_16A9: Random(6) + 5 points; some classes' own skills rise by themselves (up to 50) out of them */
function skillPoints(c: LevelCtx, ch: number): void {
  w8(c, ch, 424, c.rng.random(6) + 5);
  let used = 0;
  for (const [attrs, div, die, skill] of AUTO[u8(c, ch, 415)] ?? []) {
    const avg = trunc(attrs.reduce((n, o) => n + u8(c, ch, o), 0) / attrs.length);
    let v = s16(c.rng.random(die) + trunc(avg / div) - trunc(s16(u16(c, ch, 36)) / 3));
    if (v < 0 || u8(c, ch, 308 + skill) > 50) v = 0;
    w8(c, ch, 308 + skill, u8(c, ch, 308 + skill) + v);
    used += v;
  }
  w8(c, ch, 424, (used & 0xffff) < u8(c, ch, 424) ? u8(c, ch, 424) - used : 0);
}

/** LAB_16D7's table per class: [attributes averaged, pick group, skill, lowest level] */
const CASTER: Readonly<Record<number, readonly [readonly [number, number], number, number, number]>> = {
  1: [[301, 302], 0, 28, 1], 2: [[302, 303], 1, 26, 1], 4: [[301, 302], 2, 25, 3], 5: [[301, 302], 2, 25, 1], 6: [[301, 302], 0, 28, 3],
  7: [[301, 302], 3, 27, 1], 8: [[302, 303], 1, 26, 3], 9: [[301, 302], -1, 0, 1], 10: [[306, 302], 1, 26, 3], 11: [[301, 302], 0, 28, 3],
  12: [[301, 302], 3, 27, 3], 13: [[301, 302], 2, 25, 5],
};
/** LAB_16D7: one spell pick for the class's group (class 9 alternates by level), and the point pools of the realms with a known spell grow */
function spellGains(c: LevelCtx, ch: number): void {
  const row = CASTER[u8(c, ch, 415)];
  if (!row) return;
  const level = s16(u16(c, ch, 36));
  const [[a, b], g, sk, min] = row;
  if (level < min) return;
  const avg = trunc((u8(c, ch, a) + u8(c, ch, b)) / 2);
  const group = g >= 0 ? g : level % 2, skill = g >= 0 ? sk : level % 2 === 0 ? 28 : 26;
  w8(c, ch, 280 + group, u8(c, ch, 280 + group) + 1);
  for (let realm = 0; realm < 6; realm++) {
    const max = 42 + 4 * realm;
    if (s16(u16(c, ch, max)) <= 0) continue;
    let known = 0;
    for (let s = 0; s < 82; s++) if (c.m.u8(c.a4 - 31698 + 6 * s) === realm && ((u8(c, ch, 392 + (s >> 3)) >> (s & 7)) & 1)) known++;
    if (known <= 0) continue;
    const bonus = (avg > 13 ? 1 : 0) + (avg > 16 ? 1 : 0);
    if ((level & 0xffff) < u8(c, ch, 431)) add16(c, ch, max, 1);
    else add16(c, ch, max, c.rng.random(trunc(u8(c, ch, 308 + skill) / 20)) + u8(c, ch, 284 + realm) + known * 2 + bonus);
  }
}

/**
 * LAB_13E1(sheet, low, member, group): one new spell. The sheet's pick (LAB_139E, browse mode) runs with the known bits replaced by the group's
 * spells the member does not know and every pool shown full; it cannot be left. A group with nothing to offer loses all its picks.
 */
function* learnSpell(c: LevelCtx, sheet: W6Win, low: W6Win, ch: number, group: number): SheetGen<void> {
  const { s, m } = c;
  const mask = [8, 4, 1, 2][group]!, skill = u8(c, ch, 308 + [28, 26, 25, 27][group]!);
  const known = Array.from({ length: 12 }, (_, k) => u8(c, ch, 392 + k));
  const restore = () => known.forEach((b, k) => w8(c, ch, 392 + k, b));
  for (let k = 0; k < 12; k++) w8(c, ch, 392 + k, 0);
  const top = skill >= 98 ? 7 : trunc(skill / 18) + 1;
  const spell = (k: number, o: number) => m.u8(c.a4 - 31698 + 6 * k + o);
  const learn = (k: number) => w8(c, ch, 392 + (k >> 3), u8(c, ch, 392 + (k >> 3)) | (1 << (k & 7)));
  let n = 0;
  for (let k = 0; k < 82; k++) {
    if (!(spell(k, 5) & mask) || spell(k, 1) > top || ((known[k >> 3]! >> (k & 7)) & 1)) continue;
    learn(k);
    n++;
  }
  if (!n) { w8(c, ch, 280 + group, 0); restore(); return; }
  s.fill(low, 0x20, 3, 0);
  s.redraw(low);
  announce(c, low, substitute(load(c, LEVEL_MSG.newSpell), load(c, LEVEL_MSG.className + u8(c, ch, 415)), 0x24), 1);
  s.fill(low, 0x20, 3, 0);
  s.begin(low);
  s.gotoxy(low, 1, 1);
  printMessage(s, LEVEL_MSG.choose, low, 0x12, c.msg);
  s.end(low);
  const pools = Array.from({ length: 6 }, (_, k) => u16(c, ch, 40 + 4 * k));
  for (let k = 0; k < 6; k++) w16(c, ch, 40 + 4 * k, 999);
  let pick = -1;
  while (pick === -1) pick = yield* sheetSpellPick(c, sheet, low, ch, 0);
  m.w16(c.a4 + SD.blink, 0xffff);
  restore();
  pools.forEach((v, k) => w16(c, ch, 40 + 4 * k, v));
  learn(pick);
  const realm = spell(pick, 0), least = spell(pick, 2);
  let v = spell(pick, 1) * 2 + c.rng.random(trunc(skill / 20)) + 1;
  if (((u16(c, ch, 42 + 4 * realm) + v) & 0xffff) < least) v = least - u16(c, ch, 42 + 4 * realm);
  add16(c, ch, 42 + 4 * realm, v);
  add16(c, ch, 40 + 4 * realm, v);
  w8(c, ch, 280 + group, u8(c, ch, 280 + group) - 1);
  spellPoints(c, sheet, ch);
}

/** LAB_16F9(sheet, low, member): one level */
function* oneLevel(c: LevelCtx, sheet: W6Win, low: W6Win, ch: number, colours: number[]): SheetGen<void> {
  const { s } = c;
  add16(c, ch, 36, 1);
  if (u16(c, ch, 36) >= u8(c, ch, 431)) w8(c, ch, 431, 0);
  const level = s16(u16(c, ch, 36));
  const tier = [2, 4, 7, 10, 14, 18, 24].filter((l) => level >= l).length;      // LAB_16F1
  if (u8(c, ch, 416) < tier) w8(c, ch, 416, tier);
  drawSheet(c, sheet, low, ch, colours);
  s.fill(low, 0x20, 3, 0);
  s.redraw(low);
  const name: number[] = [];
  for (let k = 0; k < 8 && u8(c, ch, k); k++) name.push(u8(c, ch, k));
  const text = substitute(substitute(load(c, LEVEL_MSG.made), Uint8Array.from(name), 0x5e), load(c, LEVEL_MSG.className + u8(c, ch, 415)), 0x24);
  announce(c, low, text, 1);
  raiseAttributes(c, sheet, low, ch);
  gainHpStamina(c, sheet, low, ch);
  wearAndSwings(c, ch);
  skillPoints(c, ch);
  if (u8(c, ch, 424) > 0) yield* spendScreen(c, low, ch);
  spellGains(c, ch);
  for (let g = 0; g < 4; g++) while (u8(c, ch, 280 + g) > 0) yield* learnSpell(c, sheet, low, ch, g);
}

/** LAB_16FE: whether the member's experience reaches the threshold of their level (32-bit, signed) */
export function levelDue(table: readonly number[], level: number, xp: number): boolean {
  const need = level < 16 ? table[level - 1]! : (table[15]! + Math.imul(level - 16, table[15]! - table[14]!)) | 0;
  return (xp | 0) >= (need | 0);
}

/** LAB_1705: the whole party; afterwards the play screen's bottom is put back */
export function* levelUpState(c: LevelCtx): SheetGen<void> {
  const { s, m, ws } = c;
  m.w16(c.a4 + SD.state2, 5);
  m.w16(c.a4 + SD.state, 5);
  const keys = load(c, LEVEL_MSG.keys);
  keys.forEach((b, k) => m.w8(c.a4 + SD.keys + k, b));
  m.w8(c.a4 + SD.keys + keys.length, 0);
  const colours: number[] = [];
  for (let ch = 0; ch < s16(m.u16(c.a4 + SD.party)); ch++) {
    c.who = ch;
    const sheet = s.create(0, 0, 0x28, 0x14, 0x14, -1, 0, 0);
    const low = s.create(0, 0x14, 0x28, 4, 0x0f, -1, 0, 0);
    s.end(ws.row24);
    s.fillDivider(ws.row24, ws.row18);
    const table = c.xp(u8(c, ch, 415));
    m.w16(c.a4 + SD.named, 0);
    while (levelDue(table, s16(u16(c, ch, 36)), m.u32(P(c, ch) + 12))) yield* oneLevel(c, sheet, low, ch, colours);
    s.destroy(low, 0);
    s.destroy(sheet, 0);
  }
  if (ws.cmd) s.end(ws.cmd);
  s.end(ws.row18);
  s.end(ws.row24);
  s.fillDivider(ws.row18, ws.row18);
  s.fill(ws.msg, 0x1a, 3, 0);
  s.begin(ws.msg);
  for (let y = 0; y < 5; y++) { s.gotoxy(ws.msg, 0x13, y); s.putTile(ws.msg, 0x1b, 3); }
  s.end(ws.msg);
  s.dividerMark(ws.row24, ws.row18);
}
