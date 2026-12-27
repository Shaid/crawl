/**
 * The item screen `OV7+0x0F1C(member, mode)` with its item command `OV7+0x3FE2`. Modes: 0 the party's own (7 is 0 with the
 * member keys off), 3 looking (Detect Magic: nothing can be done), 1 buying at the smithy, 2 selling, repairing and identifying there, 4 recharge, 5 duplicate, 6 enchant,
 * 8 making room in a full pack. Equip `OV7+0x289C`, class rule `OV7+0x087A`, remove, use, discard and giving an item to
 * another member; the deals are `shopFlow` and `enchantItem` of rules5.ts. The drawing is not ported; what the screen shows
 * is read from the state handed to `key`.
 */
import { g, type Mem } from './rules-mem';
import { worstCondition, CHAR0, CHAR_SIZE } from './rules';
import { compactPack } from './loot';
import { enchantItem, shopFlow, type ShopOp } from './rules5';
import type { Call } from './rules';

export type ItemMode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
/** buying: the shelf (0..3) */
export interface Shelf { category: number }
/** what the screen waits for: a command, the row a command is about, a yes or no, or any key under a message */
export type ItemWait =
  /** `mark`: the row the page shows as chosen. The page is drawn at this wait and stands until the next one. */
  | ({ want: 'command'; member: number; page: number; selected: number; mark: number } & Partial<Shelf>)
  | { want: 'row'; member: number; page: number; command: number }
  | ({ want: 'confirm'; member: number; page: number; slot: number; deal?: ShopOp } & Partial<Shelf>)
  | { want: 'message'; member: number; page: number };
export type ItemMsg =
  /** `slot` names the item a message is about; `at` tells the program's three texts for a cursed item apart */
  (| { what: 'worn' } | { what: 'class'; item: number } | { what: 'conflict'; item: number; other: number } | { what: 'ringsFull' } | { what: 'medalsFull' }
  | { what: 'cannotEquip'; item: number } | { what: 'cursed' } | { what: 'full'; member: number } | { what: 'notHere' }
  | { what: 'condition'; condition: number } | { what: 'fromPage' } | { what: 'noPower' } | { what: 'cannotUse' } | { what: 'necessary'; item: number }
  | { what: 'noNeed'; item: number } | { what: 'notBroken' } | { what: 'identified'; item: number } | { what: 'short'; kind: number; side: number }
  | { what: 'notRechargeable' } | { what: 'tooPowerful' } | { what: 'notEnchantable' }) & { slot?: number; at?: 'give' | 'remove' | 'discard' };
export interface ItemHost {
  key(w: ItemWait): number;
  /** told before the key that dismisses it */
  note(msg: ItemMsg): void;
  /** `OV7+0x0000(power)`: the item's spell, the user in `A4+0x3270` */
  use(power: number): void;
  /** a sound a deal asks for (`R+0x971C`) */
  sound?(n: number): void;
}
/** the stand-in `shopFlow` gives for the program's "not broken" text */
const NOT_BROKEN = 0x2000000 + 7 * 0x100000 + 0x4d42;
const PARTS = [0x90, 0xa3, 0xb6, 0xc9, 0xdc, 0xef] as const;
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const index = (c: number) => (c - g(CHAR0)) / CHAR_SIZE;
/** `R+0x9CA0` */
export function necessary(m: Mem, id: number): boolean {
  for (let i = 0; i < 16; i++) if (m.r8(g(-0x55ce) + i) === id) return true;
  return false;
}
/** `OV4+0xF08A` */
export function removeItem(m: Mem, c: number, slot: number): void {
  for (const p of [0x90, 0x7d, 0xef, 0xdc, 0xc9, 0xb6, 0xa3]) m.w8(c + p + slot, 0);
}

/** `OV7+0x087A(class, item)`: may this class use it (Knight and Paladin may use anything) */
export function mayUse(m: Mem, cls: number, id: number): boolean {
  if (cls < 2) return true;
  if (cls > 9) return false;
  return (m.r8(g(-0x26ee) + id) & m.r8(g(-0x3c92) - 2 + cls)) === 0;
}

/** where an item of this number is worn (the code in `+0x7D`), what it may not be worn with, and whether the class rule is asked */
const PLACES: ReadonlyArray<readonly [last: number, code: number, clash: number[], classRule: boolean]> = [
  [0x11, 1, [13, 1], true], [0x1d, 13, [1, 2, 13], true], [0x21, 4, [4], true], [0x29, 3, [3], true], [0x2a, 2, [2, 13], true],
  [0x2d, 5, [5], false], [0x2e, 6, [6], false], [0x2f, 8, [], false], [0x30, 9, [9], false], [0x33, 10, [10], false], [0x34, 12, [12], false],
  [0x39, 7, [], false], [0x3c, 11, [11], false], [0xff, 2, [2, 13], false],
];

/** `OV7+0x289C(member, slot)` with its refusals; `wait` is the key each message takes, `say` the one shown in mode 0xFF */
function equip(m: Mem, c: number, slot: number, wait: (msg: ItemMsg) => void, say: (msg: ItemMsg) => void): void {
  const id = m.r8(c + 0xdc + slot);
  for (let j = 0; j < 18; j++) {
    if ([0xa3, 0xb6, 0xc9, 0xdc, 0xef].some(p => m.r8(c + p + slot) !== m.r8(c + p + j))) continue;
    if (j !== slot && m.r8(c + 0x7d + j)) { say({ what: 'worn' }); return; }
  }
  const [, code, clash, classRule] = PLACES.find(p => id <= p[0])!;
  if (classRule && !mayUse(m, m.r8(c + 0x13), id)) { wait({ what: 'class', item: id }); return; }
  const worn = (n: number) => Array.from({ length: 18 }, (_, j) => m.r8(c + 0x7d + j)).filter(v => v === n).length;
  if (code === 8 && worn(8) > 9) { wait({ what: 'medalsFull' }); return; }
  if (code === 7 && worn(7) > 3) { wait({ what: 'ringsFull' }); return; }
  for (let j = 0; j < 18; j++) {
    if (!clash.includes(m.r8(c + 0x7d + j))) continue;
    // the item itself already there: nothing is said and nothing changes
    if (j !== slot) wait({ what: 'conflict', item: id, other: m.r8(c + 0xdc + j) });
    return;
  }
  m.w8(c + 0x7d + slot, code);
}

/** the shop's shelves lie in the party block, per town and kind; the screen shows one through a record at A4-0x2F8 */
const SHELF = g(-0x2f8);
const SHELVES = [[-0x165b, 0x90], [-0x15d4, 0xa3], [-0x154d, 0xb6], [-0x14c6, 0xc9], [-0x143f, 0xdc], [-0x13b8, 0xef]] as const;
/** `OV7+0x54DE` (out) and `OV7+0x53E8` (back) */
function shelf(m: Mem, category: number, back: boolean): void {
  for (let i = 0; i < 9; i++) {
    for (const [table, part] of SHELVES) {
      const at = g(table) - 0x1b + category * 9 + m.r8(g(0xdb8)) * 0x1b + i, to = SHELF + part + i;
      if (back) m.w8(at, m.r8(to));
      else m.w8(to, m.r8(at));
    }
  }
}
/** `A4` scratch for the frame the item command keeps its own values in (not part of the game's data) */
const FRAME = 0x7fe00000;
export interface ItemOpts { noRestock?: boolean }

/**
 * `OV7+0x0F1C(member, mode)`. Returns `used: true` when an item was used (the screen closes and, in a fight, the turn is spent)
 * and the member shown when it closed otherwise (buying: the buyer).
 */
export function itemScreen(m: Mem, ch: number, mode: ItemMode, host: ItemHost, opts: ItemOpts = {}): { used: boolean; member: number } {
  const battle = () => m.r8(g(-0x104a)) === 2;
  let c = ch, buyer = ch, page = 0, selected = -1, category = 0;
  const at = () => ({ member: index(mode === 1 ? buyer : c), page });
  const shop = () => (mode === 1 ? { category } : {});
  // the row the page marks, kept apart from the chosen row: the program clears the mark on some redraws and keeps the choice
  let mark = -1;
  const scratch = new Uint8Array(0x80);
  const inFrame = (a: number) => a >= FRAME && a < FRAME + 0x80;
  const view: Mem = {
    r8: a => (inFrame(a) ? scratch[a - FRAME]! : m.r8(a)),
    r16: a => (inFrame(a) ? (view.r8(a) << 8) | view.r8(a + 1) : m.r16(a)),
    r32: a => m.r32(a),
    w8: (a, v) => { if (inFrame(a)) scratch[a - FRAME] = v & 0xff; else m.w8(a, v); },
    w16: (a, v) => { if (inFrame(a)) { view.w8(a, v >> 8); view.w8(a + 1, v); } else m.w16(a, v); },
    w32: (a, v) => m.w32(a, v),
  };
  if (mode === 1) { m.w32(g(0x3270), ch); c = SHELF; shelf(m, 0, false); }
  /** a message of `R+0xBEF6`: shown with the game mode 0xFF until a key */
  const say = (msg: ItemMsg) => {
    const prev = m.r8(g(-0x104a));
    m.w8(g(-0x104a), 0xff);
    host.note(msg);
    host.key({ want: 'message', ...at() });
    m.w8(g(-0x104a), prev);
  };
  /** a message the screen itself waits under */
  const wait = (msg: ItemMsg) => { host.note(msg); host.key({ want: 'message', ...at() }); };
  /** `OV7+0x3FE2(member, command, slot, page)`: 1 = an item was used */
  function command(cmd: number, slot: number): 0 | 1 | 2 {
    if (m.r8(c + 0xdc) === 0) return 0;
    if (slot < 0 || slot > 17) {
      for (;;) {
        let k = host.key({ want: 'row', ...at(), command: cmd });
        if (k === 0 || k === 27) return 0;
        if (k >= 49 && k <= 57) k -= 0x2a;
        if (k < 7 || k > 15) continue;
        slot = k + page - 7;
        if (m.r8(c + 0xdc + slot) === 0) continue;
        break;
      }
    }
    const id = () => m.r8(c + 0xdc + slot);
    if (mode === 1) deal('buy', slot, cmd);
    else if (mode === 2) {
      if (id() && cmd >= 0 && cmd <= 2) deal((['sell', 'repair', 'identify'] as const)[cmd]!, slot, cmd);
    } else if (mode === 4) deal('recharge', slot, cmd);
    else if (mode === 5) deal('duplicate', slot, cmd);
    else if (mode === 6) told(enchantItem(view, c, slot, frame(cmd) + 0x40), slot);
    else if (id() === 0) return 0;
    else if (cmd === 0) {
      if (id() > 0x47) say({ what: 'cannotEquip', item: id(), slot });
      else equip(m, c, slot, wait, say);
    } else if (cmd === 1) {
      if (m.r8(c + 0x90 + slot) & 0x40) say({ what: 'cursed', at: 'remove' });
      else m.w8(c + 0x7d + slot, 0);
    } else if (cmd === 2) return use(slot) ? 1 : 0;
    else if (cmd === 3) {
      const cursed = (m.r8(c + 0x90 + slot) & 0x40) !== 0;
      if (!necessary(m, id()) && !cursed) {
        // `R+0x8A40`: Y (or its button) or N and Esc; every other key is ignored
        let k: number;
        do k = host.key({ want: 'confirm', ...at(), slot }); while (![0, 89, 1, 27, 78].includes(k));
        if (k === 0 || k === 89) { removeItem(m, c, slot); compactPack(m, c); if (mode === 8) return 2; }
      } else say(cursed ? { what: 'cursed', at: 'discard' } : { what: 'necessary', item: id(), slot });
    }
    return 0;
  }
  /** the command's own frame: the price routines read the command at $C, the enchantment keeps two words below it */
  function frame(cmd: number): number {
    scratch.fill(0);
    scratch[0x40 + 0xd] = cmd & 0xff;
    return FRAME;
  }
  /** what a deal of the venue says, in the program's order (a message of `R+0xBEF6` waits for a key) */
  function told(calls: Call[], slot: number): void {
    const id = () => m.r8(c + 0xdc + slot);
    for (const [what, args] of calls) {
      if (what === 'remove') removeItem(m, c, slot);
      else if (what === 'refresh') compactPack(m, g(0) + ((args as number[])[0]! - 0x1000000));
      // `OV4+0xB6F8`: its notice waits for a key
      else if (what === 'short') { const [kind, side] = args as number[]; host.note({ what: 'short', kind: kind!, side: side! }); host.key({ want: 'message', ...at() }); }
      else if (what === 'cue') host.sound?.((args as number[])[0]!);
      else if (what === 'identify') {
        host.note({ what: 'identified', item: id(), slot });
        host.key({ want: 'message', ...at() });
      } else if (what === 'msg') {
        const text = (args as number[])[0]!;
        say(mode === 1 ? { what: 'full', member: index(buyer) } : mode === 4 ? { what: 'notRechargeable' } : mode === 6 ? { what: 'notEnchantable' }
          : mode === 5 ? (m.r8(c + 0xed) ? { what: 'full', member: index(c) } : { what: 'tooPowerful' })
            : text === NOT_BROKEN ? { what: 'notBroken' } : { what: 'noNeed', item: id(), slot });
      }
    }
  }
  function deal(op: ShopOp, slot: number, cmd: number): void {
    // the yes / no of `R+0x8A40` is asked in the middle of the deal
    const yes = () => {
      let k: number;
      do k = host.key({ want: 'confirm', ...at(), slot, deal: op, ...shop() }); while (![0, 89, 1, 27, 78].includes(k));
      return k === 0 || k === 89 ? 1 : 0;
    };
    const r = shopFlow(view, { yn: { length: 1, shift: yes } as unknown as number[] }, op, c, slot, mode, frame(cmd) + 0x40);
    told(r.calls, slot);
  }
  function use(slot: number): boolean {
    if (m.r8(g(-0x1665)) === 0) { say({ what: 'notHere' }); return false; }
    const cond = worstCondition(m, c);
    if (cond === 8 || (cond >= 11 && cond < 16)) { say({ what: 'condition', condition: cond }); return false; }
    // the member page in a fight bars using: the battle's own command (mode 7) does not
    if (m.r8(g(-0x33a5))) { say({ what: 'fromPage' }); return false; }
    const id = m.r8(c + 0xdc + slot);
    if (!(m.r8(c + 0x7d + slot) || id === 0x63 || (id >= 0x46 && id <= 0x48) || id === 0x64)) { say({ what: 'cannotUse', slot }); return false; }
    const flags = m.r8(c + 0x90 + slot);
    if (flags & 0xc0) { say({ what: 'cannotUse', slot }); return false; }
    if (!m.r8(c + 0xef + slot) && id !== 0x48 && id !== 0x64 && id !== 0x63) { say({ what: 'noPower', slot }); return false; }
    const left = (id === 0x63 ? 2 : flags & 0x3f) - 1;
    m.w8(c + 0x90 + slot, left & 0xff);
    if (left < 1) { removeItem(m, c, slot); compactPack(m, c); }
    m.w32(g(0x3270), c);
    // read after the pack has closed up: an item spent to the last charge casts the next one's power
    const power = id === 0x48 ? 1 : id === 0x64 ? 0x4c : id === 0x63 ? 0x4d : m.r8(c + 0xef + slot);
    host.use(power);
    m.w8(g(-0x3309), 0xff);
    return true;
  }
  const leave = () => {
    if (mode === 1 && !opts.noRestock) shelf(m, category, true);
    return { used: false, member: index(mode === 1 ? buyer : c) };
  };
  /** the command and what it does to the screen; a value when the screen closes */
  const act = (cmd: number): { used: boolean; member: number } | null => {
    const r = command(cmd, selected);
    if (r === 1) return { used: true, member: index(c) };
    if (r === 2 || mode === 4 || mode === 5 || mode === 6) return leave();
    if (m.r8(c + 0xe5) === 0) page = 0;
    selected = mark = -1;
    return null;
  };
  for (;;) {
    let k = host.key({ want: 'command', ...at(), selected, mark, ...shop() });
    // the fourth button leaves; Esc too, except when a pack must be made lighter
    if ((k === 27 && mode !== 8) || k === 4) return leave();
    if (k === 5 || k === 242) { if (page) page -= 9; continue; }
    if (k === 6 || k === 243) { if (m.r8(c + 0xe5) && page < 9) page += 9; continue; }
    if (k >= 201 && k <= 208) {
      if (mode === 7 || mode === 3) continue;
      const n = m.r8(g(battle() ? 0x1f74 : -0x1672)), i = k - 201;
      if (i >= n) continue;
      // buying: the member keys choose who buys
      if (mode === 1) { buyer = chr(battle() ? m.r8(g(-0xc81) + i) : i); m.w32(g(0x3270), buyer); mark = -1; continue; }
      if (selected < 0) { c = chr(battle() ? m.r8(g(-0xc81) + i) : i); page = 0; mark = -1; continue; }
      if (m.r8(c + 0x90 + selected) & 0x40) { say({ what: 'cursed', at: 'give' }); mark = -1; continue; }
      // given to the party's i-th character record, whatever the order in a fight
      const t = chr(i);
      if (m.r8(t + 0xed)) say({ what: 'full', member: i });
      else {
        for (const p of PARTS) m.w8(t + p + 17, m.r8(c + p + selected));
        m.w8(c + 0xdc + selected, 0);
        m.w8(t + 0x8e, 0);
        compactPack(m, c);
        compactPack(m, t);
      }
      selected = mark = -1;
      continue;
    }
    if (k >= 49 && k <= 57) k -= 0x2a;
    if (k >= 7 && k <= 15) {
      if (mode === 3) continue;
      // a digit or a click on a row chooses it, again lets it go; an empty row does nothing
      const slot = page + k - 7;
      if (slot === selected) selected = mark = -1;
      else if (m.r8(c + 0xdc + slot)) {
        selected = mark = slot;
        // buying and making room act on the row at once
        const done = mode === 1 ? act(category) : mode === 8 ? act(3) : null;
        if (done) return done;
      }
      continue;
    }
    const action = actionOf(mode, k);
    if (action === null) continue;
    if (mode === 1) {
      // the shelves: weapons, armour, the others
      if (action < 3) { shelf(m, category, true); category = action; shelf(m, category, false); }
      continue;
    }
    if (mode === 3 || ((mode === 4 || mode === 5 || mode === 6) && action !== 1)) continue;
    const done = act(action);
    if (done) return done;
  }
}

/** which of the screen's four commands a key is, by the mode (`OV7+0x1690..0x170E`); null: not a command here */
function actionOf(mode: ItemMode, k: number): 0 | 1 | 2 | 3 | null {
  const m = mode === 7 ? 0 : mode;
  if (k === 0) return 0;
  if (k === 1) return 1;
  if (k === 2) return 2;
  if (k === 3) return m === 2 ? null : 3;
  const letters: Partial<Record<number, [ItemMode, 0 | 1 | 2 | 3][]>> = {
    87: [[1, 0]], 65: [[1, 1]], 77: [[1, 2]],               // W A M: the shelves
    83: [[2, 0]], 70: [[2, 1]], 73: [[2, 2]],               // S F I: sell, fix, identify
    69: [[0, 0], [6, 1]], 82: [[0, 1], [4, 1]], 85: [[0, 2]], 68: [[5, 1], [0, 3]],
  };
  return letters[k]?.find(([at]) => at === m)?.[1] ?? null;
}
