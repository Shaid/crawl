/**
 * What the control panel's other buttons do outside a fight: Bash `R+0x10E44`, Dismiss `R+0x10C82` and View, the notes on
 * the map and the quest things in hand, `R+0x11146` (Map is `automap.ts`); and the member picker `OV4+0xC222` that a
 * locked door and the squares ask with. Windows, prints and keys in the program's order; compared with it as whole runs
 * on made-up maps, names and strings (rules_oracle/rules42.py). Every word is read from the user's files.
 */
import { cformat } from './cformat.ts';
import { notice, type ItemWords } from './item-windows.ts';
import { CHAR0, CHAR_SIZE, damageChar, getStat, randRange, worstCondition } from './rules.ts';
import { castBlocked } from './rules2.ts';
import { wipeCheck } from './rules3.ts';
import { flagSet } from './rules4.ts';
import { leaveParty } from './rules7.ts';
import { g, type Mem } from './rules-mem.ts';
import type { ServiceWindow } from './service-windows.ts';
import { splat } from './splats.ts';
import { BLOCK, MAZE, OPPOSITE, setWall, W, wallAt } from './walk.ts';

/** `w` a window opens, `p` a print into the last one, `c` windows close */
export type WindowOp = ['w', number[], string] | ['p', string] | ['c', number];
export interface AskHost {
  words: ItemWords;
  emit(op: WindowOp): void;
  /** the key a wait gets: any key at all, a member (201 on; 27 and, at Dismiss, 6 leave) */
  key(want: 'any' | 'member'): number;
}

const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const u8 = (m: Mem, d: number) => m.r8(g(d));
const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
const PARTY = -0x1670;

/** a member's name */
export function nameOf(m: Mem, i: number): string {
  let s = '';
  for (let k = 0; k < 24; k++) { const c = m.r8(chr(i) + k); if (!c) break; s += String.fromCharCode(c); }
  return s;
}
const show = (h: AskHost, w: ServiceWindow) => {
  h.emit(['w', [...w.open], w.texts[0]!]);
  for (const t of w.texts.slice(1)) h.emit(['p', t]);
};
/** the notice `R+0xBEF6`: it stands until a key */
function tell(h: AskHost, text: string): void {
  show(h, notice(h.words, text));
  h.key('any');
  h.emit(['c', 1]);
}

// ── who shall do it ─────────────────────────────────────────────────────────────

/** the picker's window; its first line depends on the mode (`A4-0x104A`: 1 = walking) */
export function pickWindow(m: Mem, w: ItemWords): ServiceWindow {
  return { open: [0xe7, 0x4a, 0x56, 0x48, 1, 0x96, 4, 0x18], texts: [cformat(w.string(4, 0xc348), [w.string(4, u8(m, -0x104a) === 1 ? 0xc36a : 0xc37d), u8(m, W.count)])] };
}
/** `OV4+0xC222`: a member who can act, or -1; one who cannot is refused with a notice and it asks again */
export function pickMember(m: Mem, h: AskHost, cannot: (i: number) => boolean = i => castBlocked(m, chr(i)).blocked !== 0): number {
  if (u8(m, W.count) === 1) return 0;
  show(h, pickWindow(m, h.words));
  for (;;) {
    const k = h.key('member'), who = k - 201;
    if (k !== 27) {
      if (who < 0 || who > 7 || who >= u8(m, W.count)) continue;
      if (cannot(who)) { tell(h, cformat(h.words.name(-0x52aa), [nameOf(m, who)])); continue; }
    }
    h.emit(['c', 1]);
    return k === 27 ? -1 : who;
  }
}

// ── Bash ────────────────────────────────────────────────────────────────────────

/** the two routines on a member that the harness answers for itself */
export interface BashHost {
  sound(n: number): void;
  condition?(i: number): number;
  might?(i: number): number;
  hurt?(i: number, damage: number): void;
}
/**
 * The wall ahead is thrown at by the first two members who are not worse than confused: two points of damage each, then
 * their might and a throw of 1 to 30 against the map's number for a door, a grate or anything else. Won, the side is open
 * (kind 5) from both squares. Out of doors nothing happens. With nobody fit the program takes the record in front of the
 * first member's; so does this.
 */
export function bash(m: Mem, h: BashHost): boolean {
  if (u8(m, W.outdoors)) return false;
  const x = u8(m, W.x), y = u8(m, W.y), facing = u8(m, W.facing);
  h.sound(0x19);
  const fit: number[] = [];
  for (let i = 0; i < u8(m, W.count) && fit.length < 2; i++) {
    const k = (h.condition ? h.condition(i) : worstCondition(m, chr(i))) - 8;
    if (!(k === 0 || (k >= 3 && k < 8))) fit.push(i);
  }
  const first = fit[0] ?? -1, second = fit[1];
  const hurt = h.hurt ?? ((i: number, d: number) => damageChar(m, chr(i), d));
  const might = h.might ?? ((i: number) => getStat(m, chr(i), 0, 0));
  hurt(first, 2);
  if (first >= 0) splat('hurt', first, 0);
  if (second !== undefined) { splat('hurt', second, 0); hurt(second, 2); }
  let open = false;
  const ahead = { x: s16(x + s8(u8(m, W.dx + facing * 0x2e + 7))), y: s16(y + s8(u8(m, W.dy + facing * 0x2e + 7))) };
  if (wallAt(m, ahead.x, ahead.y, 0x7777) !== 0x1111) {
    const strength = might(first) + (second === undefined ? 0 : might(second));
    const force = s16(strength + randRange(m, 1, 30));
    const side = wallAt(m, x, y, m.r16(g(W.mask + facing * 0x58 + 4))) >> m.r16(g(W.shift + facing * 0x58 + 4));
    const holds = u8(m, MAZE + s8(u8(m, W.block)) * BLOCK + (side === 2 ? 0x31b : side === 4 ? 0x31c : 0x31d));
    if (force >= holds) {
      setWall(m, x, y, facing, 5);
      const [dx, dy] = ([[0, 1], [0, -1], [1, 0], [-1, 0]] as const)[facing & 3]!;
      setWall(m, x + dx, y + dy, OPPOSITE[facing & 3]!, 5);
      open = true;
    }
  }
  if (!h.condition) wipeCheck(m);
  return open;
}

// ── Dismiss ─────────────────────────────────────────────────────────────────────

export function dismissWindow(w: ItemWords): ServiceWindow {
  return { open: [0x32, 0x70, 0xd8, 0x24, 1, 0x96, 4, 0x18], texts: [cformat(w.string(7, 0x274e), [w.name(-0x46b2), w.list(DISMISS_LIST)])] };
}
/** its one button is a list the program builds on its stack */
export const DISMISS_LIST = -0x14;

/** the member who left, or -1. Some maps do not allow it, and the last who is not a hireling stays */
export function dismiss(m: Mem, h: AskHost): number {
  if (!u8(m, MAZE + s8(u8(m, W.block)) * BLOCK + 0x30f)) { tell(h, h.words.string(0, 0x10dfc)); return -1; }
  show(h, dismissWindow(h.words));
  let gone = -1;
  for (;;) {
    const k = h.key('member'), count = u8(m, W.count);
    if (k >= 201 && k <= 208 && k - 201 < count) {
      const who = k - 201, id = u8(m, PARTY + who);
      const own = Array.from({ length: count }, (_, i) => u8(m, PARTY + i)).filter(i => i < 20).length;
      if (count === 1 || (own === 1 && id < 20)) tell(h, h.words.string(0, 0x10e1b));
      else { leaveParty(m, who); gone = who; }
      break;
    }
    // the seventh member's key in a smaller party counts as the button's 6: the program tests the number it has already lowered
    const left = k >= 201 && k <= 208 ? k - 201 : k;
    if (left === 27 || left === 6) break;
  }
  h.emit(['c', 1]);
  return gone;
}

// ── View ────────────────────────────────────────────────────────────────────────

/** the user's two text files, cut at their zeros */
export interface Notes { maps: readonly string[]; quests: readonly string[] }
/** the program's reading of the party's flags: which of the nineteen quest texts stand */
export function questsHeld(m: Mem): boolean[] {
  const flag = (id: number) => flagSet(m, g(-0x12fc), id);
  return Array.from({ length: 19 }, (_, i) => (i < 13 ? flag(i + 0x9d) : i === 13 ? !flag(0xaa) : flag(u8(m, -0x3c08 + i - 14)) && !flag(u8(m, -0x3c03 + i - 14))));
}
export function viewNotes(m: Mem, notes: Notes, h: AskHost): void {
  const w = h.words, root = (at: number) => w.string(0, at);
  const map = u8(m, W.map), page = map === 0x69 ? 0x40 : map - 1;
  const plain = m.r16(g(-0x35a0)) !== 0;
  show(h, { open: [0, 0, 0x140, 0x92, 1, 0x96, ...(plain ? [0xfffd, 1] : [4, 0x18])], texts: [cformat(root(0x11468), [w.name(-0x4946 + 4 * page), notes.maps[page] ?? ''])] });
  h.key('any');
  const held = questsHeld(m), clear = w.name(-0x442e);
  h.emit(['p', clear]);
  let lines = 0, turned = 0;
  for (let i = 0; i < 19; i++) {
    const n = u8(m, -0x3bfe + i), on = held[n] === true;
    if (on) lines++;
    // one not held prints the empty text behind the nineteen, at the last line's place
    h.emit(['p', cformat(root(0x114a5), [10 + 22 * (((lines - 1) & 0xffff) % 5), notes.quests[on ? n : 19] ?? ''])]);
    if (lines && lines % 5 === 0 && lines < 16 && lines !== turned) {
      h.emit(['p', root(0x114b1)]);
      h.key('any');
      h.emit(['p', clear]);
      turned = lines;
    }
  }
  h.emit(['p', root(0x114c9)]);
  h.emit(['p', root(0x114e1)]);
  h.key('any');
  h.emit(['c', 1]);
}
