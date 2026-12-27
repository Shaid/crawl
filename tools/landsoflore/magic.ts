/**
 * Magic in Lands of Lore (DOS): the panel's magic button (`0ca0:0662`), its four strength buttons (`0ca0:06cb`), the
 * cost (`0845:1280`, `122b`), the casting (`2d8a:002ad`), and the two spells the first levels give: the one a new
 * champion knows (`2d83:0000`, harm to what stands ahead) and the healing one (`2d18:0172`, with the choice of a
 * member, `2d8a:00c4`, `0184`, `00e3`). Compared with `MAIN.EXE` under Unicorn (`rules_oracle/turns.py magic`).
 * Their pictures are in `spell-picture.ts`. Later spells are in `spells.ts`; those not there yet say so.
 */
import { reach } from './attack.ts';
import { heal } from './camp.ts';
import { monsterAt } from './monsters.ts';
import { healTables, sparkPicture, type Picture, type WsaHead } from './spell-picture.ts';
import type { TurnMemory } from './monster-turn.ts';
import { afflict, changePoints, endKinds, experience, harmOne, hurt, timed } from './monster-blow.ts';
import { spell2, spell3, spell4, spell5, spell6, spell8, type SpellHost } from './spells.ts';

/** the party's memory, with the C library's dice (`0000:0a6a`) */
export type Mem = TurnMemory & { rand(): number };

const ITEMS = 0x1cfd, RECORDS = 0x362d, RECORD = 0x82, KNOWN = 0x81f2, CHOSEN = 0x7fd9, PARTY = 0x7fd0, DIR = 0x7fdf, BLOCKS = 0x8203;
/** the cast under way, where the program keeps it: spell, far pointer to its record, caster, strength, member chosen */
const CAST = 0x4d78;
/** the program's tables in its own file: a record of 28 bytes to a spell (segment `27dd`, from 0x10) */
const TABLE = 0x3800 + 0x27dd * 16 + 0x10;

export interface Spell { /** the string that names it */ name: number; magic: number[]; hp: number[]; /** which routine */ fn: number; /** it cannot be cast facing a wall */ needsRoom: boolean }

export function spellTable(exe: Uint8Array): Spell[] {
  const u16 = (p: number) => exe[p]! | (exe[p + 1]! << 8);
  return Array.from({ length: 17 }, (_, i) => {
    const r = TABLE + 28 * i;
    return { name: u16(r), magic: [0, 1, 2, 3].map(p => u16(r + 2 + 2 * p)), hp: [0, 1, 2, 3].map(p => u16(r + 14 + 2 * p)), fn: exe[r + 26]!, needsRoom: !!(exe[r + 27]! & 1) };
  });
}

export interface MagicHost extends Omit<SpellHost, 'picture'> {
  spells: Spell[];
  /** a line of the game's own, by its string number */
  message(id: number): void;
  /** the line with a member's name in it, when one is chosen for healing */
  chosen(member: number): void;
  cry(id: number): void;
  /** the four strength buttons stand over this member's panel */
  levels(member: number): void;
  /** the buttons are those of the screen again */
  restore(): void;
  /** the panels wait to be clicked: who is healed */
  pick(): void;
  /** the pictures: where the program's drawing calls go, the two animations' heads and the healing's frame tables */
  picture?: { out: Picture; heads: [WsaHead, WsaHead] | null; tables: ReturnType<typeof healTables> };
  /** a spell this port has no routine for */
  unported?(spell: number): void;
}

const at = (m: number) => RECORDS + m * RECORD;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const w = (g: Mem, a: number, v: number) => { g.fw8(a, v); g.fw8(a + 1, v >> 8); };

/** `0845:122b`: how many of a spell's four strengths the member can pay for */
export function within(g: Mem, m: number, spell: number, spells: Spell[]): number {
  let n = 0;
  for (let p = 0; p < 4; p++) if (s16(spells[spell]?.magic[p] ?? 0) <= s16(g.f16(at(m) + 0x3d)) && s16(spells[spell]?.hp[p] ?? 0) < s16(g.f16(at(m) + 0x39))) n++;
  return n;
}

/**
 * The script functions a thing's own script uses to heal (97), to change a thing (171), to cast (173), to ask whether
 * a spell can be paid (84) and for the block beside another (167); null for any other number
 */
export function itemFunction(g: Mem, k: number, a: (i: number) => number, h: MagicHost): number | null {
  if (k === 97) {
    if (a(3)) healing(g, s16(a(0)), a(1), h);
    else heal(g, a(0), s16(a(1)), true);
    return 1;
  }
  if (k === 171) {
    const i = s16(a(0)), field = a(1);
    let v = a(2);
    if (i < 1) return 0;
    const item = ITEMS + 16 * i;
    if (field === 4) w(g, item + 0x0c, v);
    else if (field === 15) { v &= 0x1fff; w(g, item + 0x0e, (g.f16(item + 0x0e) & 0xe000) | v); }
    else return 0xffff;
    return v;
  }
  if (k === 173) return cast(g, s16(a(0)), a(1), s16(a(2)), h) ? 1 : 0;
  if (k === 84) return cannot(g, a(0), s16(a(1)), a(2), h) ? 1 : 0;
  if (k === 167) return neighbour(g, a(0), a(1));
  if (k === 62) return 0;                                  // `0fbe:1515` answers nothing
  if (k === 115) { endKinds(g, a(0), s16(a(1)), s16(a(2))); return 1; }
  if (k === 150) return monsterAfter(g, a(0), a(1));
  if (k === 158) {
    const m = a(0), kind = a(1), took = afflict(g, m, kind, a(2), a(3), a(4));
    // (the line for poison: flags tell it took when the answer is 0 because of the redraw)
    if (kind === 0x80 && g.f16(at(m)) & 0x80 && (took || a(4) & 1)) h.message(0x4021);
    return took;
  }
  if (k === 170) {                                         // `2cef:02ef`: all hit points back, and the poison ends
    const m = a(1), p = at(m);
    h.cry?.(0x49);
    if (g.f16(p) & 1) { heal(g, m, 1, true); w(g, p + 0x39, g.f16(p + 0x3b)); }
    endKinds(g, m, 4, 4);
    return 1;
  }
  return null;
}

/** `0fbe:2a1f`: the first monster of a square after `before` (-1: from the start of the square), or -1 */
function monsterAfter(g: Mem, block: number, before: number): number {
  const next = (id: number) => g.f16(id & 0x8000 ? monsterAt(id & 0x7fff) : ITEMS + 16 * id);
  let id = s16(before) === -1 ? g.u16(BLOCKS + 10 * block + 4) : next(before | 0x8000);
  for (let n = 0; id && n < 1000; n++) {
    if (id & 0x8000) return id & 0x7fff;
    id = next(id);
  }
  return 0xffff;
}

/** `0845:1280`: true, with the line said, when the member cannot pay */
function cannot(g: Mem, m: number, spell: number, power: number, h: MagicHost): boolean {
  const r = h.spells[spell]!;
  if (s16(r.magic[power]!) > s16(g.f16(at(m) + 0x3d))) { h.message(0x4043); return true; }
  if (s16(r.hp[power]!) >= s16(g.f16(at(m) + 0x39))) { h.message(0x4179); return true; }
  return false;
}

/** the spell chosen in the party's list */
export const chosenSpell = (g: Mem) => s8(g.u8((KNOWN + s8(g.u8(CHOSEN))) & 0xffff));

/** `0ca0:0662`: the magic button of a member's panel */
export function magicButton(g: Mem, m: number, h: MagicHost): void {
  if (g.f16(at(m)) & 0x314c) return;
  if (cannot(g, m, chosenSpell(g), 0, h)) return;
  w(g, at(m), g.f16(at(m)) ^ 0x10);
  h.levels(m);
  g.w16(0x23ba, m);
}

/** `0ca0:079a`: a click elsewhere while the strength buttons stand: they go (the click then counts as usual) */
export function closeList(g: Mem): void {
  const m = g.u16(0x23ba);
  w(g, at(m), g.f16(at(m)) & ~0x10);
  g.w16(0x23ba, 0xffff);
}

/** `2d86:0647` (script function 120 passes its first two values): the party learns a spell. False when it knows it
 *  already. With all seven places taken the first is written over, as in the program */
export function learnSpell(g: Mem, spell: number, message: (id: number) => void): boolean {
  let free = -1;
  for (let i = 0; i < 7; i++) {
    const have = s8(g.u8(KNOWN + i));
    if (free < 0 && have === -1) free = i;
    if (have === s16(spell)) { message(0x42d0); return false; }
  }
  g.w8(KNOWN + Math.max(0, free), spell);
  return true;
}

/** `2d2c:135f`: the list at the start of a game, the first spell alone */
export function newList(g: Mem): void {
  for (let i = 0; i < 7; i++) g.w8(KNOWN + i, i ? 0xff : 0);
}

/** `0ca0:06cb`: one of the four strength buttons */
export function strengthButton(g: Mem, m: number, power: number, h: MagicHost): void {
  h.restore();
  const spell = chosenSpell(g);
  if (cannot(g, m, spell, power, h)) w(g, at(m), g.f16(at(m)) & ~0x10);
  else {
    w(g, at(m), (g.f16(at(m)) | 4) & ~0x10);
    if (cast(g, m, spell, power, h)) { timed(g, m, 1, 8, true); experience(g, m, 2, power * power, h); }
    else w(g, at(m), g.f16(at(m)) & ~4);
  }
  g.w16(0x23ba, 0xffff);
}

/** `2d8a:02ad`: a spell is cast; false when nothing came of it and nothing was paid. A negative caster is a thing used
 *  by member -caster-1, which pays nothing */
export function cast(g: Mem, caster: number, spell: number, power: number, h: MagicHost): boolean {
  const r = h.spells[spell]!, record = TABLE - 0x3800 - 0x27dd * 16 + 28 * spell;
  g.w16(CAST + 6, caster); g.w16(CAST, spell); g.w16(CAST + 4, 0x37dd); g.w16(CAST + 2, record); g.w16(CAST + 8, Math.abs(power));
  if (r.needsRoom && walledAhead(g)) { h.message(0x4257); return false; }
  if (caster < 0) g.w16(CAST + 6, -caster - 1);
  else {
    const p = Math.abs(power);
    if (s16(r.magic[p]!) > s16(g.f16(at(caster) + 0x3d)) || s16(r.hp[p]!) >= s16(g.f16(at(caster) + 0x39))) return false;
    changePoints(g, caster, true, -r.magic[p]!, 1);
    changePoints(g, caster, false, -r.hp[p]!, 1);
  }
  const who = s16(g.u16(CAST + 6)), strength = g.u16(CAST + 8);
  if (r.fn === 0) spark(g, who, strength, h);
  else if (r.fn === 1) { if (strength < 3) { h.message(0x4040); h.pick(); } else healing(g, -1, strength, h); }
  else if (r.fn === 2) spell2(g, who, strength, h);
  else if (r.fn === 3) spell3(g, who, strength, h);
  else if (r.fn === 4) spell4(g, strength, h);
  else if (r.fn === 8) spell8(g, h);
  else if (r.fn === 5) spell5(g, who, strength, h);
  else if (r.fn === 6) spell6(g, who, strength, h);
  // (number 7 has no routine in the program's table: it is paid for and nothing happens)
  else if (r.fn !== 7) h.unported?.(spell);
  return true;
}

const neighbour = (g: Mem, block: number, dir: number) => (block + g.u16(0x2236 + 2 * dir)) & 0x3ff;
/** the wall of a block that faces a party moving in `dir` */
const wallFlags = (g: Mem, block: number, dir: number) => g.u8((0x531e + s8(g.u8(BLOCKS + 10 * block + (dir ^ 2)))) & 0xffff);

/** `0845:0cf7` on the block ahead, with the bit that stops a spell */
function walledAhead(g: Mem): boolean {
  const dir = g.u16(DIR), b = neighbour(g, g.u16(PARTY), dir);
  return !!(g.u8(BLOCKS + 10 * b + 9) & 0x10) || !!(wallFlags(g, b, dir) & 1);
}

/** `0845:0c7e`: the first block, up to four on, that holds monsters, or the wall that stops the look (0xffff if
 *  none), and how many steps the look went */
function look(g: Mem): { block: number; depth: number } {
  const dir = g.u16(DIR);
  let block = g.u16(PARTY), depth = 0;
  for (; depth < 4; depth++) {
    if (g.u16(BLOCKS + 10 * block + 4) & 0x8000) return { block, depth };
    const next = neighbour(g, block, dir);
    if (wallFlags(g, next, dir) & 7) return { block: next, depth };
    block = next;
  }
  return { block: 0xffff, depth };
}

/** the harm of each strength of the first spell (the program's own table) */
const sparkHarm = (g: Mem, power: number) => g.u16(0x1264 + 2 * power);

/** where a member's panel stands (the program's own list, 2803:3625) */
const panelX = (g: Mem, m: number) => s16(g.f16(0x3625 + 2 * m));

/** `2d83:0000`: the first spell strikes the nearest monster of the first block ahead that has any */
function spark(g: Mem, caster: number, power: number, h: MagicHost): void {
  sparkPicture(h.picture?.out ?? (() => {}), () => g.rand(), h.picture?.heads ?? null, panelX(g, caster), power, id => h.cry(id), () => {
    const { block, depth } = look(g), target = reach(g, block, caster);
    const struck = target !== 0xffff;
    if (struck) hurt(g, target, harmOne(g, caster, target, sparkHarm(g, power), 5, 2, h), caster, 2, 5, h);
    return { depth, struck };
  });
  g.w16(0x7fb6, 1);
}

/** `2d18:0172`: healing, one member (`target`) or all (-1), over sixteen frames */
export function healing(g: Mem, target: number, power: number, h: MagicHost): void {
  const most = power === 0 ? 25 : power === 1 ? 45 : power <= 3 ? 10000 : power, cures = power === 2 || power >= 3;
  const first = target === -1 ? 0 : target, end = target === -1 ? 4 : target + 1;
  const gain: number[] = [], left = [0, 0, 0, 0];
  const out = h.picture?.out ?? (() => {});
  const present = () => [0, 1, 2, 3].filter(m => m >= first && m < end && g.f16(at(m)) & 1);
  // a panel's rectangle: where it is seen, and where it is kept on the second page while the frames play
  const place = (m: number) => ({ x: panelX(g, m) - 6, y: 0x8a, kx: m * 77, ky: 32 });
  for (const m of present()) {
    w(g, at(m) + 0x42, 0);
    const room = s16(g.f16(at(m) + 0x3b) - g.f16(at(m) + 0x39));
    gain[m] = room < s16(most) ? room : s16(most);
    const p = place(m);
    out(['copy', p.x, p.y, p.kx, p.ky, 77, 44, 0, 2]);
  }
  out(['page', 2]);
  h.cry(0x44);
  const large = h.picture?.tables.large(power), small = h.picture?.tables.small(power);
  for (let frame = 0; frame < 16; frame++) {
    for (const m of present()) {
      const p = place(m);
      out(['copy', p.kx, p.ky, p.x, p.y, 77, 44, 2, 2]);
      // (16 bits, as the program has them: a gain of 128 or more wraps, and the frames then give a point each)
      left[m] = s16((left[m]! & 0xff) + Math.trunc(s16(gain[m]! << 8) / 16));
      heal(g, m, Math.trunc(left[m]! / 256), true);
      out(['panel', m]);
      out(['shape', s8(large?.[frame] ?? 0), p.x, p.y]);
      out(['fill', 0, 0, 31, 31]);
      out(['small', s8(small?.[frame] ?? 0)]);
      out(['tint', p.x + 7, p.y + 6, 32, 32]);
      out(['copy', p.x, p.y, p.x, p.y, 77, 44, 2, 0]);
    }
    out(['wait', 4]);
  }
  for (const m of present()) {
    const p = place(m);
    out(['copy', p.kx, p.ky, p.x, p.y, 77, 44, 2, 2]);
    if (cures) endKinds(g, m, 4, 4);
    out(['panel', m]);
    out(['copy', p.x, p.y, p.x, p.y, 77, 44, 2, 0]);
  }
  out(['page', 0]);
  out(['view']);
}

/** `2d8a:0184`: a member's panel is clicked while healing waits for who */
export function pickMember(g: Mem, m: number, h: MagicHost): void {
  h.chosen(m);
  g.w16(CAST + 0xa, m);
  if (h.spells[s16(g.u16(CAST))]?.fn === 1) healing(g, m, g.u16(CAST + 8), h);
  h.restore();
}

/** `2d8a:00e3`: the choice is given up: what was paid comes back */
export function pickNone(g: Mem, h: MagicHost): void {
  const caster = g.u16(CAST + 6), r = h.spells[s16(g.u16(CAST))]!, p = g.u16(CAST + 8);
  h.message(0x4041);
  for (const [field, back] of [[0x3d, r.magic[p]!], [0x39, r.hp[p]!]] as const) {
    const sum = s16(g.f16(at(caster) + field) + back), top = s16(g.f16(at(caster) + field + 2));
    w(g, at(caster) + field, sum >= top ? top : sum);
  }
  h.restore();
}
