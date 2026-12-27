/**
 * A fight as the program runs it (`R+0x11502`, entered by the redraw `OV4+0x0000` when a monster is engaged): the wait
 * for a command, the dispatcher `R+0x118C6` with fight, attack, block, run, choosing the target and turning, the end of
 * a round and the way out. The rules it calls are the harnessed ports; the join is compared under Unicorn
 * (rules_oracle/rules12.py, __tests__/fight.test.ts). Casting, items and the information screens are not ported.
 */
import { g, type Mem } from './rules-mem';
import { monsterAttack, meleeRound, damageChar, worstCondition, CHAR0, CHAR_SIZE } from './rules';
import { spellCost, monsterTurn, initiative, monsterDamage, generateItem } from './rules2';
import { roundLoop, roundOver, wipeCheck, castCommand, combatEngine, spellHit, itemSpell, itemPowerSpell, type CastIo } from './rules3';
import { itemScreen, type ItemHost, type ItemMode, type ItemMsg, type ItemWait } from './items';
import { memberPage } from './member';
import { handOut, type LootView } from './loot';
import { knownSpells, schoolOf, spellOfSchool } from './spellbook';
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
  | { e: 'absent'; what: string }
  | { e: 'failed' }
  | { e: 'item'; msg: ItemMsg } | { e: 'used'; member: number; spell: number } | { e: 'cast'; member: number; spell: number }
  | { e: 'unpaid'; member: number; spell: number; why: 'sp' | 'gems' | 'blocked' | 'combat' }
  | { e: 'found'; member: number; item: number; slot: number }
  | { e: 'gold'; gold: number; gems: number };

export type SubScreen =
  | { screen: 'spell'; member: number }
  | { screen: 'book'; member: number; spells: number[]; page: number; chosen: number; under?: Under | undefined }
  | { screen: 'member'; under?: Under | undefined } | { screen: 'element'; under?: Under | undefined }
  | { screen: 'quick'; member: number }
  | { screen: 'message'; note?: CastNote | undefined; under?: Under | undefined }
  /** the number of Teleport (45) or Town Portal (53), with what has stood in the entry after each key */
  | { screen: 'number'; spell: number; typed: string[]; under?: Under | undefined }
  /** Lloyd's Beacon's window (spell 33) */
  | { screen: 'beacon'; under?: Under | undefined }
  /** the windows of spells 24 and 37 */
  | { screen: 'identify'; under?: Under | undefined } | { screen: 'detect'; under?: Under | undefined } | { screen: 'stat'; member: number; box: number; place?: number }
  /** the item screen of the fight's own use command (`OV7+0x0F1C(member, 7)`) */
  | { screen: 'items'; wait: ItemWait; mode?: ItemMode }
  | { screen: 'page'; member: number; place?: number; index?: number }
  | { screen: 'exchange'; member: number; place?: number }
  /** the information screen and the quick reference wait for a key; `page`: asked for from a member's page */
  | { screen: 'info' } | { screen: 'reference'; page?: boolean }
  /** a wait for any key over the program's windows: the hand-out and its warnings (`OV4+0x13E14`) */
  | { screen: 'key' };

/** the casting screen standing under a spell's own windows: whose, and the spell points it was printed with */
export interface Under { member: number; sp: number }
/** what a notice of the casting screen says */
export type CastNote = { what: 'short'; spell: number; which: 1 | 2 } | { what: 'engaged'; spell: number } | { what: 'failed' } | { what: 'blocked'; member: number };

export interface FightHost {
  /** the spell-failed notice waits for a key; a host that answers it apart from the script of keys leaves this off */
  failedWaits?: boolean;
  /** in place of the hits of a combat spell (`OV4+0xE6EA`), where the program's was left out of a comparison */
  hitEngine?: (anim: number) => void;
  /** in place of the walls a jump or teleport looks at (`OV4+0x3DA`), likewise */
  walkAt?: (x: number, y: number, mask: number) => number;
  /** the hand-out's window and waits; absent, the finds go without them */
  view?: LootView | undefined;
  /** the program's redraw: the view flags again, then which monsters are seen and engaged */
  redraw(): void;
  /** the live game's: what stands for the loaded `pow<n>.icn`. With it the program's waits for a flight really redraw; without it the harness's stubs are followed */
  load?: (n: number) => number;
  /** `OV4+0x10386(1)`: a minute goes by */
  time(): void;
  /** a key inside one of the sub-screens (spells, a member or element, the quick action) */
  nextKey(screen: SubScreen): number;
  /** `OV7+0x0F1C(char, 8)`: every pack is full and a needed item was found; false = leave the finds where they are */
  discard(): boolean;
  /** the comparison leaves the volley out (`+0xC5FA` is compared on its own) */
  noVolley?: boolean;
  note?(e: FightEvent): void;
  /** Super Shelter rests the party */
  rest?(): void;
  /** what a spell asked of the rest of the program (map change, rest, redraws), in the order it asked */
  calls?(calls: ReadonlyArray<readonly [string, number[]]>): void;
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

/** the main screen's key S */
export const SHOOT_KEY = 83;
/** `R+0x114E4`: everyone who can shoot does, outside a fight; the ranks ahead are struck as the arrows reach them */
export function partyShoot(m: Mem, host: FightHost): void {
  m.w16(g(0x332c), 2);
  m.w16(g(0x332e), 0);
  spellEngine(m, host)(0xb);
}

/** `CODE+0x98CA` whole: the monsters step, those that shoot do, and the volley falls (`+0xC5FA`) */
export function monstersAct(m: Mem, host: FightHost): void {
  const shots = monstersMove(m);
  if (!shots.length) return;
  for (const s of shots) shoot(m, s);
  if (!u8(m, -0x33a9) || host.noVolley) return;
  for (const s of shots) host.note?.({ e: 'shot', type: s.type });
  encounterVolley(m, { resource: [], load: host.load, redraw: host.load && (() => host.redraw()), turn: id => theirTurn(m, host, id) });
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
export function toEntrance(m: Mem) {
  const b = s8(u8(m, 0x6fdd)), v = b & 0xffff;
  const at = u8(m, -0xde + b * 0x340 + 0x313);
  w8(m, -0x1667, (at & 15) + (v === 0 || v === 2 ? 0 : 16));
  w8(m, -0x1666, (at >> 4) + (v === 0 || v === 1 ? 0 : 16));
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
  handOut(m, host);
  w8(m, -0x104a, 1);
  w8(m, -0x32e1, 1);
  w8(m, 0x1f74, u8(m, -0x1672));
  for (let i = 0; i < u8(m, -0x1672); i++) w8(m, -0xc81 + i, i);
  w8(m, -0x3f2b, 0xff);
}

const chrIndex = (ch: number) => (ch - g(CHAR0)) / CHAR_SIZE;

/** `OV8+0x0472` and its like: a message that waits for a key, in a mode of its own */
function message(m: Mem, host: FightHost, note?: CastNote, under?: Under) {
  const mode = u8(m, -0x104a);
  w8(m, -0x104a, 0xff);
  host.nextKey({ screen: 'message', note, under });
  w8(m, -0x104a, mode);
}
/** `OV8+0x252E` once the spell is chosen: pay, run the handler, and the combat engine with its hits */
/** the fight's side of a spell's engine run, for a cast and for a used item alike */
function spellEngine(m: Mem, host: FightHost): (anim: number) => void {
  // `OV4+0xE6EA` keeps "a monster has been struck" in the register the resolver passes on as damage when it sets none
  // (a disintegrate turned into plain harm hurts every later target by 1)
  let struckOne = 0;
  const hit = () => {
    const t = u8(m, -0x3f2b), caster = m.r32(g(0x3270));
    const blows = spellHit(m, caster, 1, { stale: struckOne });
    struckOne = 1;
    for (const [what, args] of blows) {
      if (what === 'call1307C') initiative(m);
      if (what !== 'apply136E2') continue;
      // read only when a blow lands: a resisted spell leaves them untouched
      // a blow of nothing leaves the hit points unread, as the program does
      const type = m.r16(g(0x173a) + 2 * t), before = args[1]! & 0xffff ? m.r16(g(0x1492) + 2 * t) : 0;
      let left = before, killed = false;
      monsterDamage(m, caster, args[1]!, args[2]!, (kind, buf) => generateItem(m, kind, buf, 0), {
        redraw: () => {
          if (m.r16(g(0xf42) + 2 * t) === 0x80) killed = true; else left = m.r16(g(0x1492) + 2 * t);
          host.redraw();
        },
      });
      host.note?.({ e: 'attack', member: chrIndex(caster), monster: t, type, damage: killed ? before : before - left, killed });
    }
  };
  return anim => { combatEngine(m, anim, [], { hit, redraw: () => host.redraw(), load: host.load, walkAt: (x, y, mask) => wallAt(m, x, y, mask), done: () => handOut(m, host) }); };
}

/** what the item screen needs of its caller; `who` is the member whose screen was opened */
export function itemHost(m: Mem, host: FightHost, engine: (anim: number) => void, mode?: ItemMode): ItemHost {
  return {
    key: wait => host.nextKey({ screen: 'items', wait, ...(mode === undefined ? {} : { mode }) }),
    note: msg => host.note?.({ e: 'item', msg }),
    use: power => {
      const spell = itemPowerSpell(m, power), user = m.r32(g(0x3270));
      host.note?.({ e: 'used', member: chrIndex(user), spell });
      const r = itemSpell(m, spellIo(m, host, spell), power, {
        engine, redraw: () => host.redraw(),
        refused: () => { host.note?.({ e: 'unpaid', member: chrIndex(user), spell, why: 'combat' }); message(m, host, { what: 'engaged', spell }); },
      });
      host.calls?.(r.calls);
      if (r.unported) host.note?.({ e: 'absent', what: 'that item' });
    },
  };
}

/** a member's page out of a fight (`OV7+0x0A96`) */
export function openMember(m: Mem, host: FightHost, who: number): void {
  memberPage(m, who, { ...itemHost(m, host, spellEngine(m, host)), page: (member, place, index) => host.nextKey({ screen: 'page', member, ...(place === undefined ? {} : { place }), ...(index === undefined ? {} : { index }) }),
    exchange: (member, place) => host.nextKey({ screen: 'exchange', member, ...(place === undefined ? {} : { place }) }),
    stat: (member, box, place) => { host.nextKey({ screen: 'stat', member, box, ...(place === undefined ? {} : { place }) }); },
    reference: () => { host.nextKey({ screen: 'reference', page: true }); } });
}

/** `R+0x1173A`: the use command. The turn is spent only when an item was used. */
function useScreen(m: Mem, host: FightHost): boolean {
  const before = m.r8(g(-0x3309)), who = actor(m);
  const { used } = itemScreen(m, who, 7, itemHost(m, host, spellEngine(m, host)));
  if (used) m.w8(g(-0x3309), before);
  return used;
}

function doCast(m: Mem, host: FightHost, screen = false, who = actor(m)): boolean {
  // the casting window stays under what the spell opens, as it was printed: before the spell was paid for
  const under = screen ? { member: chrIndex(who), sp: m.r16(who + 0x128) } : undefined;
  const spell = m.r8(who + 0x7b);
  // said only when it can be paid for, tested as `OV8+0x534` tests it
  const cost = spellCost(m, who, spell), signed = (v: number) => (v << 16) >> 16;
  if (spell < 0x4d && signed(cost.sp) <= signed(m.r16(who + 0x128)) && (signed(cost.gems) >>> 0) <= m.r32(g(-0x1304))) host.note?.({ e: 'cast', member: chrIndex(who), spell });
  const engine = host.hitEngine ?? spellEngine(m, host);
  let refused = false;
  const { ret, calls } = castCommand(m, spellIo(m, host, spell, under), {
    caster: who,
    redraw: () => host.redraw(),
    // the battle refusal is a message that waits for a key
    refused: () => { refused = true; host.note?.({ e: 'unpaid', member: chrIndex(who), spell, why: 'combat' }); if (screen) message(m, host, { what: 'engaged', spell }, under); },
    engine,
  });
  host.calls?.(calls);
  // a spell refused in battle is refunded; one not paid for never started
  if (!ret && !refused) host.note?.({ e: 'unpaid', member: chrIndex(who), spell, why: ((spellCost(m, who, spell).sp << 16) >> 16) > ((m.r16(who + 0x128) << 16) >> 16) ? 'sp' : 'gems' });
  return ret !== 0;
}
/** what a spell's handler asks for while it runs: keys, a typed number and the walk test */
const spellIo = (m: Mem, host: FightHost, spell: number, under?: Under): CastIo => ({
  keys: [], nums: [], walk: [],
  next: () => host.nextKey(spell === 33 ? { screen: 'beacon', under } : [5, 15, 49, 68].includes(spell) ? { screen: 'element', under } : { screen: 'member', under }),
  // the spells on items (Detect Magic, Recharge, Duplication, Enchant) open the item screen on the chosen member
  items: (ch, mode) => { itemScreen(m, ch, mode as ItemMode, itemHost(m, host, spellEngine(m, host), mode as ItemMode)); },
  // `R+0xB6AA(1, x)`: one digit, Backspace takes it back, Enter takes it, Esc is nothing
  number: () => {
    const typed: string[] = [];
    let text = '';
    for (;;) {
      const k = host.nextKey({ screen: 'number', spell, typed: [...typed], under });
      if (k === 27) return 0;
      if (k === 13) return Number(text || 0);
      if ((k === 8 || k === 0xf0) && text) text = text.slice(0, -1);
      else if (k >= 48 && k <= 57 && text.length < 1) text += String.fromCharCode(k);
      else continue;
      typed.push(text);
    }
  },
  walkAt: host.walkAt ?? ((x, y, mask) => wallAt(m, x, y, mask)),
  show: s => { if (s) host.nextKey({ screen: s === 24 ? 'identify' : 'detect', under }); },
  failed: () => { host.note?.({ e: 'failed' }); if (host.failedWaits) message(m, host, { what: 'failed' }, under); },
  rest: () => host.rest?.(),
});

/**
 * The casting screen `OV8+0x252E(0)` out of a fight (code grade; the fight's screen is compared): the last caster chosen
 * (`A4-0x33A4`), else the last member who can cast; 1-8 changes member, and a spell cast closes the screen.
 */
/** which of the two is missing when a spell is not paid for (`OV8+0x534`'s answer) */
const short = (m: Mem, who: number, spell: number): CastNote =>
  ({ what: 'short', spell, which: ((spellCost(m, who, spell).sp << 16) >> 16) > ((m.r16(who + 0x128) << 16) >> 16) ? 1 : 2 });

export function castOutside(m: Mem, host: FightHost): boolean {
  const mode = u8(m, -0x104a), moved = u8(m, -0x32e0), n = u8(m, -0x1672);
  w8(m, -0x104a, 3); w8(m, -0x32e0, 0);
  let i = (u8(m, -0x33a4) << 24) >> 24;
  if (i < 0 || i >= n) {
    i = n - 1;
    for (let j = n - 1; j >= 0; j--) if (m.r8(chr(j) + 0x7a)) { w8(m, -0x33a4, j); i = j; break; }
  }
  let who = chr(i), cast = false;
  const standing = (): Under => ({ member: chrIndex(who), sp: m.r16(who + 0x128) });
  for (;;) {
    const k = host.nextKey({ screen: 'spell', member: chrIndex(who) });
    if (k === 2 || k === 27) break;
    if (k === 1 || k === 78) { w8(m, -0x104a, mode); who = spellBook(m, host, who, true); w8(m, -0x104a, 3); continue; }
    if (k >= 201 && k <= 208) { if (k - 201 < n) { who = chr(k - 201); w8(m, -0x33a4, k - 201); } continue; }
    if (k !== 0 && k !== 67) continue;
    const spell = m.r8(who + 0x7b);
    if (spell >= 0x4d) continue;
    const c = (worstCondition(m, who) & 0xff) - 8;
    if (c === 0 || (c >= 3 && c < 8)) { host.note?.({ e: 'unpaid', member: chrIndex(who), spell, why: 'blocked' }); message(m, host, { what: 'blocked', member: chrIndex(who) }, standing()); continue; }
    w8(m, -0x104a, mode);
    let said = false;
    const before = standing();
    cast = doCast(m, { ...host, note: e => { if (e.e === 'absent' || (e.e === 'unpaid' && e.why === 'combat')) said = true; host.note?.(e); } }, true, who);
    if (!cast && !said) message(m, host, short(m, who, spell), before);
    w8(m, -0x104a, 3);
    if (cast) break;
  }
  w8(m, -0x104a, mode); w8(m, -0x32e0, moved);
  if (cast && u8(m, -0x33a0)) w8(m, -0x33a0, 0);
  return cast;
}


/**
 * `OV4+0xF5B6` in the mode that chooses the spell to cast: keys only, its drawing is not ported. The program runs it in
 * the game's own mode, so in a fight the party's number keys, which would show another member's book, do nothing.
 */
function spellBook(m: Mem, host: FightHost, who: number, members = false): number {
  // the casting screen under the list keeps the member it was printed for until the list is left
  const under = { member: chrIndex(who), sp: m.r16(who + 0x128) };
  let spells = knownSpells(m, who);
  let page = 0, chosen = -1;
  const clamp = () => { if (page > spells.length - 10) page = spells.length - 10; if (page < 1) page = 0; };
  for (;;) {
    const n = spells.length;
    const k = host.nextKey({ screen: 'book', member: chrIndex(who), spells: spells.map(i => spellOfSchool(m, schoolOf(m, who), i)), page, chosen, under });
    if (k === 12 || k === 27) return who;
    // out of a fight the party's number keys show another's list (`+0xFB02`)
    if (members && k >= 201 && k <= 208) {
      if (k - 201 < u8(m, -0x1672)) {
        who = chr(k - 201); w8(m, -0x33a4, k - 201); chosen = -1;
        spells = knownSpells(m, who);
        clamp();
      }
      continue;
    }
    // with the shift flag the take keys but one page back instead (`+0xFACC`); the engine never sets it
    if ((k === 13 || k === 83) && u8(m, -0x1c4)) page = Math.max(0, page - 10);
    else if (k === 13 || k === 15 || k === 83) { if (chosen >= 0) break; }
    else if (k === 0 || k === 242) { page = Math.max(0, page - 1); }
    else if (k === 1 || k === 243) { page++; clamp(); }
    else if (k === 14 || k === 223) { page += 10; clamp(); }
    else if (k === 222) { page = Math.max(0, page - 10); }
    else {
      const row = k >= 2 && k <= 11 ? k - 2 : k >= 49 && k <= 57 ? k - 49 : k === 48 ? 9 : -1;
      if (row < 0 || row + 1 > n) continue;
      const at = row + page;
      chosen = at === chosen ? -1 : at;
    }
  }
  // a row past the end of the list reads the cleared bytes after it: the school's first spell
  m.w8(who + 0x7b, spellOfSchool(m, schoolOf(m, who), spells[chosen] ?? 0));
  return who;
}

/** `OV8+0x252E(0)`: the casting screen: cast the chosen spell, choose another, or leave; true when a spell was cast */
export function castScreen(m: Mem, host: FightHost): boolean {
  const mode = u8(m, -0x104a), moved = u8(m, -0x32e0);
  w8(m, -0x104a, 3); w8(m, -0x32e0, 0);
  let cast = false;
  const who = actor(m);
  for (;;) {
    const k = host.nextKey({ screen: 'spell', member: chrIndex(who) });
    if (k === 2 || k === 27) break;
    if (k === 1 || k === 78) {
      w8(m, -0x104a, mode); spellBook(m, host, who); w8(m, -0x104a, 3);
      continue;
    }
    if (k !== 0 && k !== 67) continue;
    const spell = m.r8(who + 0x7b);
    if (spell >= 0x4d) continue;
    // `OV4+0xB840`: asleep, paralysed and worse cannot cast
    const c = (worstCondition(m, who) & 0xff) - 8;
    const before = { member: chrIndex(who), sp: m.r16(who + 0x128) };
    if (c === 0 || (c >= 3 && c < 8)) { host.note?.({ e: 'unpaid', member: chrIndex(who), spell, why: 'blocked' }); message(m, host, { what: 'blocked', member: chrIndex(who) }, before); continue; }
    w8(m, -0x104a, mode);
    let refused = false;
    cast = doCast(m, { ...host, note: e => { if ((e.e === 'unpaid' && e.why === 'combat') || e.e === 'absent') refused = true; host.note?.(e); } }, true);
    // not paid for: the program says so and waits for a key
    if (!cast && !refused) message(m, host, short(m, who, spell), before);
    w8(m, -0x104a, 3);
    if (cast) break;
  }
  w8(m, -0x104a, mode); w8(m, -0x32e0, moved);
  if (cast && u8(m, -0x33a0)) w8(m, -0x33a0, 0);
  return cast;
}

/** `R+0x1235C`: choose what the quick action does */
export function quickScreen(m: Mem, host: FightHost, start?: number) {
  let who = start === undefined ? actor(m) : chr(start);
  for (;;) {
    const k = host.nextKey({ screen: 'quick', member: chrIndex(who) });
    if (k === 1 || k === 78) m.w8(who + 0x7c, ((m.r8(who + 0x7c) + 1) & 0xff) % 4);
    else if (k === 0 || k === 13 || k === 27) return;
    else if (k >= 201 && k <= 208 && k - 201 < u8(m, 0x1f74)) who = chr(k - 201);
  }
}

/** the codes of the dispatcher that are ported */
export const FIGHT = { fight: 0, cast: 1, attack: 2, run: 4, block: 5, quick: 6, target: [10, 11, 12], left: 240, right: 241 } as const;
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
  // A fight can open with its round used up (everyone able to act was asleep at their turn and then woken): the turn
  // then stands on a monster's place, whose order byte names no member. The program takes the command all the same and
  // reads a record far past its data; what it finds there we cannot know, so the member's part of it is left out (ours)
  const nobody = u8(m, -0xc81 + s8(u8(m, -0x3309))) >= u8(m, -0x1672);
  if (nobody && [0, 70, 2, 65, 1, 67, 3, 85, 6, 79].includes(code)) {
    if (code !== 6 && code !== 79) advance(m, host);
  } else if (code === 0 || code === 70) {
    const quick = m.r8(actor(m) + 0x7c);
    if (quick === 0) attack(m, host); else if (quick === 2) block(); else if (quick === 3) run();
    else if (quick === 1 && !doCast(m, host)) attack(m, host);
    advance(m, host);
  } else if (code === 2 || code === 65) { attack(m, host); advance(m, host); }
  else if (code === 1 || code === 67) { if (castScreen(m, host)) advance(m, host); }
  else if (code === 3 || code === 85) { if (useScreen(m, host)) advance(m, host); }
  else if (code === 6 || code === 79) quickScreen(m, host);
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
  return endCommand(m, host);
}

/** `R+0x119BE` on: the round may be over, the fight may be */
export function endCommand(m: Mem, host: FightHost): FightStep {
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
