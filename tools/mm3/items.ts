/**
 * The item screen `OV7+0x0F1C(member, mode)` with its item command `OV7+0x3FE2` (the party's own modes: 0, and 7 which is
 * mode 0 with the member keys off). Equip `OV7+0x289C`, class rule `OV7+0x087A`, remove, use, discard and giving an item
 * to another member. The drawing is not ported; what the screen shows is read from the state handed to `key`.
 */
import { g, type Mem } from './rules-mem';
import { worstCondition, CHAR0, CHAR_SIZE } from './rules';
import { compactPack } from './loot';

/** what the screen waits for: a command, the row a command is about, a yes or no, or any key under a message */
export type ItemWait =
  | { want: 'command'; member: number; page: number; selected: number }
  | { want: 'row'; member: number; page: number; command: number }
  | { want: 'confirm'; member: number; page: number; slot: number }
  | { want: 'message'; member: number; page: number };
export type ItemMsg =
  | { what: 'worn' } | { what: 'class'; item: number } | { what: 'conflict'; item: number; other: number } | { what: 'ringsFull' } | { what: 'medalsFull' }
  | { what: 'cannotEquip'; item: number } | { what: 'cursed' } | { what: 'full'; member: number } | { what: 'notHere' }
  | { what: 'condition'; condition: number } | { what: 'fromPage' } | { what: 'noPower' } | { what: 'cannotUse' } | { what: 'necessary'; item: number };
export interface ItemHost {
  key(w: ItemWait): number;
  /** told before the key that dismisses it */
  note(msg: ItemMsg): void;
  /** `OV7+0x0000(power)`: the item's spell, the user in `A4+0x3270` */
  use(power: number): void;
}
const PARTS = [0x90, 0xa3, 0xb6, 0xc9, 0xdc, 0xef] as const;
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const index = (c: number) => (c - g(CHAR0)) / CHAR_SIZE;
/** `R+0x9CA0` */
function necessary(m: Mem, id: number): boolean {
  for (let i = 0; i < 16; i++) if (m.r8(g(-0x55ce) + i) === id) return true;
  return false;
}
/** `OV4+0xF08A` */
function removeItem(m: Mem, c: number, slot: number): void {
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

/**
 * `OV7+0x0F1C(member, mode)`. Returns `used: true` when an item was used (the screen closes and, in a fight, the turn is spent)
 * and the member shown when it closed otherwise.
 */
export function itemScreen(m: Mem, ch: number, mode: 0 | 7, host: ItemHost): { used: boolean; member: number } {
  const battle = () => m.r8(g(-0x104a)) === 2;
  let c = ch, page = 0, selected = -1;
  const at = () => ({ member: index(c), page });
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
  function command(cmd: number, slot: number): boolean {
    if (m.r8(c + 0xdc) === 0) return false;
    if (slot < 0 || slot > 17) {
      for (;;) {
        let k = host.key({ want: 'row', ...at(), command: cmd });
        if (k === 0 || k === 27) return false;
        if (k >= 49 && k <= 57) k -= 0x2a;
        if (k < 7 || k > 15) continue;
        slot = k + page - 7;
        if (m.r8(c + 0xdc + slot) === 0) continue;
        break;
      }
    }
    if (m.r8(c + 0xdc + slot) === 0) return false;
    const id = () => m.r8(c + 0xdc + slot);
    if (cmd === 0) {
      if (id() > 0x47) say({ what: 'cannotEquip', item: id() });
      else equip(m, c, slot, wait, say);
    } else if (cmd === 1) {
      if (m.r8(c + 0x90 + slot) & 0x40) say({ what: 'cursed' });
      else m.w8(c + 0x7d + slot, 0);
    } else if (cmd === 2) return use(slot);
    else if (cmd === 3) {
      const cursed = (m.r8(c + 0x90 + slot) & 0x40) !== 0;
      if (!necessary(m, id()) && !cursed) {
        // `R+0x8A40`: Y (or its button) or N and Esc; every other key is ignored
        let k: number;
        do k = host.key({ want: 'confirm', ...at(), slot }); while (![0, 89, 1, 27, 78].includes(k));
        if (k === 0 || k === 89) { removeItem(m, c, slot); compactPack(m, c); }
      } else say(cursed ? { what: 'cursed' } : { what: 'necessary', item: id() });
    }
    return false;
  }
  function use(slot: number): boolean {
    if (m.r8(g(-0x1665)) === 0) { say({ what: 'notHere' }); return false; }
    const cond = worstCondition(m, c);
    if (cond === 8 || (cond >= 11 && cond < 16)) { say({ what: 'condition', condition: cond }); return false; }
    // the member page in a fight bars using: the battle's own command (mode 7) does not
    if (m.r8(g(-0x33a5))) { say({ what: 'fromPage' }); return false; }
    const id = m.r8(c + 0xdc + slot);
    if (!(m.r8(c + 0x7d + slot) || id === 0x63 || (id >= 0x46 && id <= 0x48) || id === 0x64)) { say({ what: 'cannotUse' }); return false; }
    const flags = m.r8(c + 0x90 + slot);
    if (flags & 0xc0) { say({ what: 'cannotUse' }); return false; }
    if (!m.r8(c + 0xef + slot) && id !== 0x48 && id !== 0x64 && id !== 0x63) { say({ what: 'noPower' }); return false; }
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
  const buttons: Record<number, number> = { 69: 0, 82: 1, 85: 2, 68: 3, 0: 0, 1: 1, 2: 2, 3: 3 };
  for (;;) {
    let k = host.key({ want: 'command', ...at(), selected });
    // Esc, or the fourth button
    if (k === 27 || k === 4) return { used: false, member: index(c) };
    if (k === 5 || k === 242) { if (page) page -= 9; continue; }
    if (k === 6 || k === 243) { if (m.r8(c + 0xe5) && page < 9) page += 9; continue; }
    if (k >= 201 && k <= 208) {
      if (mode === 7) continue;
      const n = m.r8(g(battle() ? 0x1f74 : -0x1672)), i = k - 201;
      if (i >= n) continue;
      if (selected < 0) { c = chr(battle() ? m.r8(g(-0xc81) + i) : i); page = 0; continue; }
      if (m.r8(c + 0x90 + selected) & 0x40) { say({ what: 'cursed' }); continue; }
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
      selected = -1;
      continue;
    }
    if (k >= 49 && k <= 57) k -= 0x2a;
    if (k >= 7 && k <= 15) {
      // a digit or a click on a row chooses it, again lets it go; an empty row does nothing
      const slot = page + k - 7;
      if (slot === selected) selected = -1;
      else if (m.r8(c + 0xdc + slot)) selected = slot;
      continue;
    }
    const cmd = buttons[k];
    if (cmd === undefined) continue;
    if (command(cmd, selected)) return { used: true, member: index(c) };
    if (m.r8(c + 0xe5) === 0) page = 0;
    selected = -1;
  }
}
