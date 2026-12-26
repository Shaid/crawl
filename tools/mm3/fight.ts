/**
 * A fight as the program runs it (`R+0x11502`, entered by the redraw `OV4+0x0000` when a monster is engaged): the wait
 * for a command, the dispatcher `R+0x118C6` with fight, attack, block, run, choosing the target and turning, the end of
 * a round and the way out. The rules it calls are the harnessed ports; the join is compared under Unicorn
 * (rules_oracle/rules12.py, __tests__/fight.test.ts). Casting, items and the information screens are not ported.
 */
import { g, type Mem } from './rules-mem';
import { monsterAttack, meleeRound, damageChar, worstCondition, CHAR0, CHAR_SIZE } from './rules';
import { monsterTurn, initiative, monsterDamage, generateItem } from './rules2';
import { roundLoop, roundOver, wipeCheck } from './rules3';
import { runCommand } from './rules4';
import { encounterVolley } from './rules5';
import { monstersMove, wallAt, type Shot } from './monsters-move';
import { recoverMonsters } from './loop';

const s8 = (v: number) => (v << 24) >> 24;
const u8 = (m: Mem, d: number) => m.r8(g(d));
const w8 = (m: Mem, d: number, v: number) => m.w8(g(d), v & 0xff);
const fill = (m: Mem, d: number, n: number, v = 0) => { for (let i = 0; i < n; i++) m.w8(g(d + i), v); };

export type FightEvent =
  | { e: 'attack'; member: number; monster: number; type: number; damage: number; killed: boolean }
  | { e: 'struck'; member: number; monster: number; type: number; damage: number }
  | { e: 'ran'; member: number; got: boolean }
  | { e: 'block'; member: number }
  | { e: 'shot'; type: number }
  /** the program aimed at a place nobody holds (a quirk after some ran): what it then reads and writes is unknown */
  | { e: 'astray' }
  | { e: 'absent'; what: string };

export interface FightHost {
  /** the program's redraw: the view flags again, then which monsters are seen and engaged */
  redraw(): void;
  /** `OV4+0x10386(1)`: a minute goes by */
  time(): void;
  /** `OV4+0x13E14`: hand over what was found */
  finds(): void;
  /** the comparison leaves the volley out (`+0xC5FA` is compared on its own) */
  noVolley?: boolean;
  note?(e: FightEvent): void;
}

/** the addresses of characters, by roster index */
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const actor = (m: Mem) => chr(u8(m, -0xc81 + s8(u8(m, -0x3309))));
export const engaged = (m: Mem) => !!(u8(m, 0x1f73) || u8(m, -0x1ba) || u8(m, -0x1b9));

/** `R+0x9E02` with what it applies (`+0xECE8`) */
function struck(m: Mem, host: FightHost, ch: number, slot: number, mon: number) {
  for (const [what, args] of monsterAttack(m, ch, slot, mon)) {
    if (what !== 'applyECE8') continue;
    host.note?.({ e: 'struck', member: (ch - g(CHAR0)) / CHAR_SIZE, monster: -1, type: mon, damage: args[1]! });
    damageChar(m, ch, args[1]!);
  }
}
/** `R+0xA1DC`: one monster's turn (`id` is read only in an opening volley) */
function theirTurn(m: Mem, host: FightHost, id: number) {
  monsterTurn(m, id, { onHit: (ch, slot, mon) => struck(m, host, ch, slot, mon), outside: () => host.note?.({ e: 'astray' }) });
}
/** `R+0x11FA0`: on to the next member who needs a command; monsters act on the way */
function advance(m: Mem, host: FightHost) {
  roundLoop(m, { wipe: [], turn: () => theirTurn(m, host, 0) });
}

/** `CODE+0xC3EA`: how a shot flies from the party's square to `dx`, `dy` (0 = a wall is in the way) */
function shotPath(m: Mem, dx: number, dy: number): number {
  const x = u8(m, -0x1667), y = u8(m, -0x1666), f = u8(m, -0x1668);
  if (dx > 0) { for (let i = 1; i <= dx; i++) if (wallAt(m, x + i, y, 8)) return 0; return f === 2 ? dx + 1 : 1; }
  if (dx < 0) { for (let i = dx; i !== 0; i++) if (wallAt(m, x + i, y, 0x800)) return 0; return f === 3 ? 1 - dx : 1; }
  if (dy > 0) { for (let i = 1; i <= dy; i++) if (wallAt(m, x, y + i, 0x80)) return 0; return f === 0 ? dy + 1 : 1; }
  for (let i = dy; i !== 0; i++) if (wallAt(m, x, y + i, 0x8000)) return 0;
  return f === 1 ? 1 - dy : 1;
}
/** `CODE+0xC522`: put a monster's shot on the list of the volley, and its missile into the view */
export function shoot(m: Mem, s: Shot): void {
  for (let i = 0; i < 0x24; i++) {
    if (u8(m, 0x1f4e + i) !== 0xff) continue;
    const dir = shotPath(m, (((s.x - u8(m, -0x1667)) << 16) >> 16), (((s.y - u8(m, -0x1666)) << 16) >> 16));
    if (!dir) return;
    w8(m, -0x33a9, 1);
    w8(m, 0x1f4e + i, s.type);
    if (dir === 1) return;
    for (let j = 0; j < 8; j++) if (!u8(m, 0x21e8 + j)) { w8(m, 0x21e8 + j, u8(m, -0x53ba + dir - 1)); w8(m, 0x21f0 + j, s.type); return; }
    return;
  }
}

/** `CODE+0x98CA` whole: the monsters step, those that shoot do, and the volley falls (`+0xC5FA`) */
export function monstersAct(m: Mem, host: FightHost): void {
  const shots = monstersMove(m);
  if (!shots.length) return;
  for (const s of shots) shoot(m, s);
  if (!u8(m, -0x33a9) || host.noVolley) return;
  for (const s of shots) host.note?.({ e: 'shot', type: s.type });
  encounterVolley(m, { resource: [], turn: id => theirTurn(m, host, id) });
}

/** `R+0x11502` up to its first wait for a command; false = the fight ended on the way */
export function startFight(m: Mem, host: FightHost): boolean {
  w8(m, -0x104a, 2);
  fill(m, -0xc81, 9, 0xff);
  fill(m, 0x3312, 12);
  fill(m, 0x1f76, 12);
  w8(m, 0x1e8e, 0); w8(m, 0x1e8d, 0); w8(m, 0x1e8c, 0); w8(m, 0x715c, 0);
  w8(m, -0x3f2b, u8(m, 0x1f73) - 1);
  for (let i = 0; i < u8(m, -0x1672); i++) w8(m, -0xc81 + i, i);
  w8(m, 0x1f74, u8(m, -0x1672));
  initiative(m);
  w8(m, -0x3308, 0xff); w8(m, -0x3309, 0xff); w8(m, -0x3302, 0xff);
  advance(m, host);
  if (u8(m, -0x3307)) return false;
  if (u8(m, -0x32e0)) { monstersAct(m, host); host.redraw(); }
  wait(m);
  return true;
}
/** `R+0x115F0..0x1162E`: the order again, and the target the panel marks */
function wait(m: Mem): void {
  initiative(m);
  const mark = u8(m, 0x715c);
  if (mark === 2 && u8(m, -0x1b9)) w8(m, -0x3f2b, u8(m, -0x1b9) - 1);
  else if (mark === 1 && u8(m, -0x1ba)) w8(m, -0x3f2b, u8(m, -0x1ba) - 1);
  else { w8(m, -0x3f2b, u8(m, 0x1f73) - 1); w8(m, 0x715c, 0); }
}

/** `OV4+0x0060`: back to the way in of the map */
function toEntrance(m: Mem) {
  const b = s8(u8(m, 0x6fdd)), v = b & 0xffff;
  const at = u8(m, -0xde + b * 0x340 + 0x313);
  w8(m, -0x1667, (at & 15) + (v === 0 || v === 2 ? 0 : 16));
  w8(m, -0x1666, (at >> 4) + (v === 0 || v === 1 ? 0 : 16));
}
/**
 * `OV4+0x13E14`, its purse only: the gold and gems of the finds join the party's (its items are not handed out here).
 * Code-read (`OV4+0x141B6..0x141CE`).
 */
export function takeFinds(m: Mem): void {
  if (!(u8(m, 0x709b) || m.r32(g(0x70a0)) || m.r32(g(0x709c)))) return;
  m.w32(g(-0x1308), (m.r32(g(-0x1308)) + m.r32(g(0x70a0))) >>> 0);
  m.w32(g(-0x1304), (m.r32(g(-0x1304)) + m.r32(g(0x709c))) >>> 0);
  m.w32(g(0x70a0), 0); m.w32(g(0x709c), 0); w8(m, 0x709b, 0);
}
/** `R+0x11A8C` on: those left lying when the others got away die, then the board is cleared and the finds handed over */
function leave(m: Mem, host: FightHost): void {
  if (u8(m, -0x3307)) {
    wipeCheck(m);
    if (!u8(m, -0x3307)) {
      toEntrance(m);
      for (let i = 0; i < u8(m, -0x1672); i++) {
        const k = (worstCondition(m, chr(i)) & 0xff) - 8;
        if (k === 0 || k === 3 || k === 4 || k === 6 || k === 7) m.w8(chr(i) + 0x120, 1);
      }
    }
  }
  host.redraw();
  host.finds();
  w8(m, -0x104a, 1);
  w8(m, -0x32e1, 1);
  w8(m, 0x1f74, u8(m, -0x1672));
  for (let i = 0; i < u8(m, -0x1672); i++) w8(m, -0xc81 + i, i);
  w8(m, -0x3f2b, 0xff);
}

/** the codes of the dispatcher that are ported */
export const FIGHT = { fight: 0, attack: 2, run: 4, block: 5, target: [10, 11, 12], left: 240, right: 241 } as const;
const TURN = { 240: [3, 2, 0, 1], 241: [2, 3, 1, 0] } as const;

/** `CODE+0x122DE`: every equipped item of the first 30 kinds is marked broken (code-read) */
function spoil(m: Mem, who: number) {
  for (let i = 0; i < 18; i++) if (m.r8(who + 0xdc + i) < 0x1e && m.r8(who + 0x7d + i)) m.w8(who + 0x90 + i, m.r8(who + 0x90 + i) | 0x80);
}
/** one member's blows (`OV4+0x13282`, mode 0) with the damage put on the target (`+0x136E2`) */
function attack(m: Mem, host: FightHost) {
  const who = actor(m);
  for (const [what, args] of meleeRound(m, who)) {
    if (what !== 'apply136E2') continue;
    const t = u8(m, -0x3f2b), type = m.r16(g(0x173a) + 2 * t), hp = m.r16(g(0x1492) + 2 * t);
    let left = hp, killed = false;
    const calls = monsterDamage(m, who, args[1]!, 0, (kind, buf) => generateItem(m, kind, buf, 0), {
      redraw: () => {
        if (m.r16(g(0xf42) + 2 * t) === 0x80) killed = true; else left = m.r16(g(0x1492) + 2 * t);
        host.redraw();
      },
    });
    // `CODE+0x122DE`: the monster of type 0x19 spoils what the attacker has in hand
    if (calls.some(c => c[0] === 'call122DE')) spoil(m, who);
    host.note?.({ e: 'attack', member: (who - g(CHAR0)) / CHAR_SIZE, monster: t, type, damage: killed ? hp : hp - left, killed });
  }
  initiative(m);
}

export type FightStep = 'wait' | 'over';

/** one command at a wait; `over` when the fight has ended (the party dead: `A4-0x3307`) */
export function fightCommand(m: Mem, code: number, host: FightHost): FightStep {
  const target = [10, 13, 16, 49].includes(code) ? 0x1f73 : [11, 14, 17, 50].includes(code) ? -0x1ba : [12, 15, 18, 51].includes(code) ? -0x1b9 : null;
  const member = () => (actor(m) - g(CHAR0)) / CHAR_SIZE;
  const block = () => { w8(m, 0x1f76 + s8(u8(m, -0x3309)), 1); host.note?.({ e: 'block', member: member() }); };
  const run = () => {
    const who = member(), before = u8(m, 0x1f74);
    runCommand(m);
    host.note?.({ e: 'ran', member: who, got: u8(m, 0x1f74) !== before });
  };
  if (code === 0 || code === 70) {
    const quick = m.r8(actor(m) + 0x7c);
    // the quick action of casting (1) is not ported: the member keeps the turn
    if (quick === 1) { host.note?.({ e: 'absent', what: 'casting a quick spell' }); wait(m); return 'wait'; }
    if (quick === 0) attack(m, host); else if (quick === 2) block(); else if (quick === 3) run();
    advance(m, host);
  } else if (code === 2 || code === 65) { attack(m, host); advance(m, host); }
  else if (code === 5 || code === 66) { block(); advance(m, host); }
  else if (code === 4 || code === 82) {
    run();
    advance(m, host);
    if (u8(m, -0x104a) === 1) {
      m.w32(g(0x709c), 0); w8(m, 0x709b, 0); m.w32(g(0x70a0), 0);
      toEntrance(m);
      leave(m, host);
      return 'over';
    }
  } else if (code === 240 || code === 241) {
    const f = u8(m, -0x1668);
    if (f < 4) w8(m, -0x1668, TURN[code][f]!);
    if (u8(m, -0x32e0)) monstersAct(m, host);
    w8(m, -0x32e1, 1);
  } else if (target !== null) {
    if (u8(m, target)) { w8(m, -0x3f2b, u8(m, target) - 1); w8(m, 0x715c, target === 0x1f73 ? 0 : target === -0x1ba ? 1 : 2); }
  } else { wait(m); return 'wait'; }
  return afterCommand(m, host);
}

/** `R+0x119BE` on */
function afterCommand(m: Mem, host: FightHost): FightStep {
  if (roundOver(m)) {
    fill(m, 0x3312, 12);
    fill(m, 0x1f76, 12);
    initiative(m);
    w8(m, -0x3309, 0xff); w8(m, -0x3308, 0xff);
    advance(m, host);
    for (let i = 0; i < u8(m, 0x1f72); i++) if (m.r16(g(0x173a) + 2 * i) === 0x37) m.w16(g(0x1492) + 2 * i, m.r16(g(-0x60b2)));
    recoverMonsters(m);
    monstersAct(m, host);
    host.redraw();
    host.time();
  }
  if (!engaged(m)) {
    host.time();
    host.redraw();
    if (!engaged(m)) { leave(m, host); return 'over'; }
  }
  wipeCheck(m);
  if (u8(m, -0x3307) || u8(m, -0x104a) !== 2) { leave(m, host); return 'over'; }
  wait(m);
  return 'wait';
}
