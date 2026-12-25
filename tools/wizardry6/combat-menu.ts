/**
 * Wizardry 6 (Amiga): the party's combat order menu (game-rules section 18, pass 13). A port of Bane's LAB_0C05 (CODE+0x1d1a6), which
 * LAB_0C9F runs on the group window at the start of every round, with its callees: the option menu LAB_0B11, the input wait LAB_0B09, the
 * group pick LAB_0B22, the member pick LAB_0B45 (LAB_0B44), the member-in-group pick LAB_0B5C, the row-18 line LAB_0AC3, the name copy
 * LAB_0BD7 and the text substitution CODE+0x6ac. Checked against the game under the Unicorn harness (oracle/screen4.py, __tests__/screen4.test.ts):
 * the display and the click regions at every input wait, the members' orders (the 44-byte pseudo-records of group 0), the targeted-member
 * table A4-10534 and the generator.
 *
 * The routine is a generator: it yields at every point where the game polls for input (`MenuWait`, with the region table A4-18592 as the game
 * left it) and takes the player's key (the byte the game's getkey returns), click (pixels) or a blink frame (`tick`). The spell and item picks
 * LAB_0B92 / LAB_0BE4 are combat-picks.ts (pass 14, game-rules 19); `MenuCtx.picks = 'stub'` answers them with a given value instead (pass 13's
 * vectors, which stub them). State lives where the game keeps it (A4 displacements, the party records A4-17922, the
 * pseudo-records the combat code shares, see planner.ts), read and written through a byte memory; text comes from the caller (the user's files).
 */
import type { W6Screen, W6Win, W6PlayWindows } from './screen';
import { printMessage } from './screen';
import { groupList, type W6Bytes, type W6CombatWindows } from './combat-screen';
import { spellPick, itemPick, PD } from './combat-picks';

type Msg = (id: number) => string | undefined;
const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const trunc = Math.trunc;

/** A4 displacements the menu uses */
export const MD = {
  party: -15306, rec: -17922, members: -15266, records: -15294, groups: -15140, groupWin: -15184, cmdWin: -15188, table: -10534, regions: -18592,
  keymap: -15180, mouse: -18598, clicked: -18596, click: -18594, blink: -10596, order: -31774, grid: -15160,
} as const;
/** LAB_0C05's options (message 0xbb8 + index) as the menu's jump table runs them */
export const ORDER = { fight: 0, parry: 1, equip: 2, spell: 3, use: 4, move: 5, hide: 6, run: 7, breath: 8, backup: 9, cancel: 10 } as const;

/**
 * A key (getkey's byte), a click (screen pixels), a blink frame (`tick`: one of the wait loop's frames on which LAB_0B09 runs the blink LAB_0AFA;
 * display only, the engine never stores one), or a stubbed pick's value.
 */
export type MenuInput = { key: number } | { click: [number, number] } | { tick: true } | { pick: number };
/** what a pick shows, for a screen that offers the answers itself (view only, nothing of the game reads it): the spell pick's realm (-1 = the cancel cell), the known spells of it and the
 *  one marked, the spell taken with the power marked and the highest one; the item list with the one marked (`off`: the cursor is on the cancel entry); a skill page and its skills */
export interface PickNote { realm?: number; list?: readonly number[]; sel?: number; spell?: number; power?: number; max?: number; off?: boolean; page?: number;
  /** a menu or a target question of the order menu: what each region stands for (an option, a group, a member; -1 = none), the message it is, and the keyboard's cursor */
  items?: readonly number[]; ask?: number; at?: number;
  /** a meeting (npc.ts): the offer for the thing in row `slot`, and a number typed so far */
  amount?: number; slot?: number; typed?: string;
  /** a level-up's skill page (sheet-skill.ts): `amount` points left, and how many each listed skill has been given on this visit (those can be taken back) */
  given?: readonly number[] }
export interface MenuWait {
  kind: 'input' | 'pick';
  /**
   * which routine waits: the option menus (LAB_0B11), the group pick (LAB_0B22), the member pick (LAB_0B45), the spell pick's realm / spell list / power
   * stages and the item pick (LAB_0B92 / LAB_0BE4); 'spell' / 'use' = a stubbed pick (`picks: 'stub'`)
   */
  prompt: 'menu' | 'target' | 'move' | 'realm' | 'list' | 'power' | 'item' | 'spell' | 'use';
  /** the party member whose order is being given (-1 at the confirm menu) */
  member: number;
  /** the region table A4-18592 up to its terminator: [x0, y0, x1, y1] in cells, inclusive */
  regions: [number, number, number, number][];
  pick?: PickNote;
}
export interface MenuCtx {
  s: W6Screen; ws: W6PlayWindows; cw: W6CombatWindows; m: W6Bytes; a4: number; msg: Msg;
  /** Random(n) (CODE+0xb9c) on the game's generator */
  random(n: number): number;
  /** the sound player CODE+0xc86 */
  sound?(n: number): void;
  /** LoadRecord section 1 (CODE+0x9fc): item record `id` (74 bytes), for the item pick */
  item?(id: number): Uint8Array | undefined;
  /** 'stub': the spell and item picks yield a 'pick' wait and take the given value (pass 13's harness stubs them) */
  picks?: 'game' | 'stub';
}

const bytesOf = (t: string | undefined): Uint8Array => { const s = t ?? ''; const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff; const z = b.indexOf(0); return z < 0 ? b : b.subarray(0, z); };
function cstr(m: W6Bytes, a: number, max = 432): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < max; i++) { const v = m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}
/** CODE+0x6ac: the first `ch` in dst replaced by src */
export function substitute(dst: Uint8Array, src: Uint8Array, ch: number): Uint8Array {
  const out: number[] = [];
  let c = ch & 0xff;
  for (const b of dst) { if (c && b === c) { out.push(...src); c = 0; } else out.push(b); }
  return Uint8Array.from(out);
}
/** LAB_0BD7: the name with A..Z lowered */
const lowerName = (b: Uint8Array): Uint8Array => b.map(x => (x >= 0x41 && x <= 0x5a ? x + 0x20 : x));

/** the region table as the game left it */
export function regionsOf(m: W6Bytes, a4: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (let k = 0; k < 40; k++) {
    const a = a4 + MD.regions + 4 * k;
    if (m.u8(a) === 0xff) break;
    out.push([m.u8(a), m.u8(a + 1), m.u8(a + 2), m.u8(a + 3)]);
  }
  return out;
}
/** LAB_029F's walk: the first region holding the click (pixels), or -1 */
export function hitRegion(m: W6Bytes, a4: number, px: number, py: number): number {
  const x = (px >>> 3) & 0xff, y = (py >>> 3) & 0xff;
  for (let k = 0; k < 64; k++) {
    const a = a4 + MD.regions + 4 * k;
    if (m.u8(a) === 0xff) return -1;
    if (x >= m.u8(a) && y >= m.u8(a + 1) && x <= m.u8(a + 2) && y <= m.u8(a + 3)) return k;
  }
  return -1;
}

export class Run {
  readonly c: MenuCtx;
  member = -1;
  /** the window the blink draws in (A4-10594 holds its address in the game) */
  blinkWin: W6Win | undefined;
  constructor(c: MenuCtx) { this.c = c; }
  get m(): W6Bytes { return this.c.m; }
  g(d: number): number { return this.c.a4 + d; }
  w(d: number): number { return s16(this.m.u16(this.g(d))); }
  R(i: number): number { return this.g(MD.rec) + i * 0x1b0; }
  A(i: number): number { return this.m.u32(this.g(MD.members)) + 44 * i; }
  text(id: number): Uint8Array { return bytesOf(this.c.msg(id)); }
  mouse(): number { return this.w(MD.mouse); }
  /** LAB_0089 */
  region(k: number, x0: number, y0: number, x1: number, y1: number): void {
    const a = this.g(MD.regions) + 4 * k;
    this.m.w8(a, x0); this.m.w8(a + 1, y0); this.m.w8(a + 2, x1); this.m.w8(a + 3, y1);
  }

  /** LAB_0B09: wait for a mapped key (its index in the key map A4-15180) or, in mouse mode (A4-18598 = 1), a click in a region (its number) */
  *input(prompt: MenuWait['prompt'], pick?: PickNote): Generator<MenuWait, { v: number; click: boolean }, MenuInput> {
    const m = this.m;
    if (this.w(PD.blink) !== -1) this.blinkStep();
    m.w16(this.g(MD.clicked), 0);
    for (;;) {
      const inp = yield { kind: 'input', prompt, member: this.member, regions: regionsOf(m, this.c.a4), ...(pick ? { pick } : {}) };
      if ('tick' in inp) { if (this.w(PD.blink) !== -1) this.blinkStep(); continue; }
      if ('key' in inp) {
        let k = inp.key & 0xff;
        if (k >= 0x61 && k < 0x80) k &= 0xdf;   // getkey: a..z (signed byte compare) upper-cased
        for (let j = 0; j < 64; j++) {
          const b = m.u8(this.g(MD.keymap) + j);
          if (!b) break;
          if (b === k) return { v: j, click: false };
        }
        continue;
      }
      if ('click' in inp) {
        m.w16(this.g(MD.click), 0);
        if (this.mouse() !== 1) continue;           // LAB_0083 reads the pointer only in mouse mode
        const k = hitRegion(m, this.c.a4, inp.click[0], inp.click[1]);
        if (k < 0) continue;
        m.w16(this.g(MD.click), 1); m.w16(this.g(MD.clicked), 1);
        return { v: k, click: true };
      }
    }
  }

  /** LAB_0AFA (CODE+0x1a440): the blink: string A4-10582 + 24 i in pen A4-10586 + 2 i at (A4-10590, A4-10588) of the blink window, i = A4-10596, which then flips */
  blinkStep(): void {
    const { s } = this.c, m = this.m, win = this.blinkWin;
    const i = this.w(PD.blink);
    if (win) {
      s.gotoxy(win, this.w(PD.blinkX), this.w(PD.blinkY));
      const pen = s16(m.u16(this.g(PD.blinkPen) + 2 * i)), str = cstr(m, this.g(PD.blinkStr) + 24 * i);
      if (pen >= 16) s.putsTile(win, str, pen - 15); else s.putsText(win, str, pen);
    }
    m.w16(this.g(PD.blink), (i + 1) % 2);
  }

  *pick(prompt: 'spell' | 'use'): Generator<MenuWait, number, MenuInput> {
    const inp = yield { kind: 'pick', prompt, member: this.member, regions: [] };
    return 'pick' in inp ? s16(inp.pick) : -1;
  }

  /** LAB_0B11 (CODE+0x1a662): the offered options of `opts` (1 = offered, -1 ends) as messages msgBase + index in columns of `rows`; the index chosen */
  *menu(win: W6Win, msgBase: number, opts: number[], x0: number, y0: number, xstep: number, rows: number, hi: number, sel0: number): Generator<MenuWait, number, MenuInput> {
    const { s } = this.c;
    let sel = sel0, count = 0;
    const map: number[] = [], buf: Uint8Array[] = [];
    const pos = (k: number) => ({ x: trunc(k / rows) * xstep + x0, y: (k % rows) + y0 });
    for (let j = 0; opts[j] !== -1; j++) {
      if (opts[j] !== 1) continue;
      const { x, y } = pos(count);
      s.gotoxy(win, x, y);
      buf[count] = this.text(msgBase + j);
      if (this.mouse() === 0 && sel === count) s.putsText(win, buf[count]!, -hi); else s.putsTile(win, buf[count]!, 3);
      map[count] = j;
      this.region(count, win.x + x, win.y + y, buf[count]!.length + win.x + x - 1, win.y + y);
      count++;
    }
    this.region(count, 0xff, 0, 0, 0);
    const normal = () => { const { x, y } = pos(sel); s.gotoxy(win, x, y); s.putsTile(win, buf[sel] ?? new Uint8Array(0), 3); };
    for (;;) {
      if (this.mouse() === 0) { const { x, y } = pos(sel); s.gotoxy(win, x, y); s.putsText(win, buf[sel] ?? new Uint8Array(0), -hi); }
      const r = yield* this.input('menu', { items: map, ask: msgBase, at: this.mouse() === 0 ? map[sel] : undefined });
      if (r.click) { sel = r.v; break; }
      if (r.v === 1) { if (sel - rows >= 0) { normal(); sel -= rows; } }
      else if (r.v === 2) { if (sel % rows > 0) { normal(); sel--; } }
      else if (r.v === 3) { if (sel + rows < count) { normal(); sel += rows; } }
      else if (r.v === 4) { if (sel % rows < rows - 1 && sel + 1 < count) { normal(); sel++; } }
      else if (r.v === 5) break;
    }
    return map[sel] ?? -1;
  }

  /** LAB_0AC4 on the combat command window */
  list(flag: number): void { const c = this.c; groupList(c.s, c.ws, c.cw.cmd, flag, this.m, c.a4, c.msg); }

  /** LAB_0B22 (CODE+0x1aa62): pick a monster group within reach (1..n); -1 = cancel. One group: 1 without asking */
  *target(win: W6Win, msgId: number, reach: number, sel0: number): Generator<MenuWait, number, MenuInput> {
    const { s } = this.c, m = this.m, cmd = this.c.cw.cmd;
    const groups = this.w(MD.groups);
    if (groups === 1) return 1;
    s.fill(win, 0x20, 3, 0);
    s.flush();
    const head = substitute(this.text(0xe10), this.text(msgId), 0x24);
    s.gotoxy(win, 10 - trunc((head.length + 1) / 2), 1); s.putsTile(win, head, 3);
    const cancel = this.text(0xe16);
    s.gotoxy(win, 7, 3); s.putsTile(win, cancel, 3);
    let n = ({ 0: 2, 1: 2, 2: 3, 3: 5 } as Record<number, number>)[reach] ?? 5;
    if (n > groups) n = groups;
    for (let k = 0; k < n; k++) this.region(k, cmd.x, cmd.y + k, cmd.x + 0x13, cmd.y + k);
    this.region(n, win.x + 7, win.y + 3, cancel.length + win.x + 6, win.y + 3);
    this.region(n + 1, 0xff, 0, 0, 0);
    let sel = sel0;
    const cancelNormal = () => { s.gotoxy(win, 7, 3); s.putsTile(win, cancel, 3); };
    for (;;) {
      if (this.mouse() === 0) {
        if (sel === -1) { s.gotoxy(win, 7, 3); s.putsText(win, cancel, -7); }
        else {
          const G = m.u32(this.g(MD.members) + 4 * (sel + 1)), Rr = m.u32(this.g(MD.records) + 4 * (sel + 1));
          s.gotoxy(cmd, 0, sel);
          s.putText(cmd, (m.u8(G + 413) + 0x30) & 0xff, -7);
          s.putText(cmd, 0x20, -7);
          s.putsText(cmd, cstr(m, Rr + 32 * m.u8(G + 412) + (m.u8(G + 413) === 1 ? 0 : 16)), -7);
          while (cmd.cx < 0x13) s.putText(cmd, 0x20, -7);
          s.putText(cmd, (m.u8(G + 414) + 0x30) & 0xff, -7);
        }
      }
      const r = yield* this.input('target', { items: [...Array.from({ length: n }, (_, k) => k + 1), -1], ask: msgId, at: this.mouse() === 0 ? (sel === -1 ? -1 : sel + 1) : undefined });
      if (r.click) { sel = r.v < n ? r.v : -1; break; }
      if (r.v === 1) { if (sel !== -1) { this.list(1); sel = -1; } }
      else if (r.v === 2) { if (sel === -1) { cancelNormal(); sel = 0; } else { this.list(1); sel = sel - 1 >= 0 ? sel - 1 : -1; } }
      else if (r.v === 3) { if (sel === -1) { cancelNormal(); sel = 0; } }
      else if (r.v === 4) { if (sel === -1) { cancelNormal(); sel = 0; } else { this.list(1); sel = sel + 1 < n ? sel + 1 : -1; } }
      else if (r.v === 5) break;
    }
    return sel === -1 ? -1 : sel + 1;
  }

  /** LAB_0AC3 (CODE+0x19612): the row-18 line, centred on column 10 (less `arg / 2`), after the divider and the LAB_0AC2 header */
  row18Line(str: Uint8Array, arg: number): void {
    const { s, ws } = this.c;
    s.fillDivider(ws.row18, ws.row18, 0); s.dividerMark(ws.row18, ws.row18, 0);
    s.begin(ws.row18); s.gotoxy(ws.row18, 0x16, 0); printMessage(s, 0xdaf, ws.row18, 0x12, this.c.msg); s.end(ws.row18);
    s.begin(ws.row18); s.gotoxy(ws.row18, 10 - trunc((str.length + arg + 1) / 2), 0); s.putsTile(ws.row18, str, 3); s.end(ws.row18);
  }

  /** LAB_0B45 (CODE+0x1af74): pick a party member in its own window over the group window; -1 = cancel; 0 with fewer than two members */
  *moveTo(msgId: number): Generator<MenuWait, number, MenuInput> {
    const { s, ws } = this.c, m = this.m, np = this.w(MD.party);
    if (np < 2) return 0;
    const w = s.create(0, 0x13, 0x13, 5, 0x19, -4, 0, 0);
    s.fill(w, 0x20, 3, 0);
    const e17 = this.text(0xe17), e18 = this.text(0xe18), arg = this.text(msgId);
    this.row18Line(arg, 5);
    const r18 = ws.row18;
    r18.cx = (r18.cx + 1) & 0xff;
    const cx = r18.cx, cy = r18.cy;
    s.redraw(r18); s.redraw(w);
    s.gotoxy(r18, cx, cy);
    if (this.mouse() === 1) s.putsTile(r18, e17, 3); else s.putsText(r18, e18, -5);
    const name = (d: number) => cstr(m, this.R(d));
    const at = (d: number) => ({ x: (d % 2) * 9 + 2, y: trunc(d / 2) + 1 });
    for (let d = 0; d < np; d++) {
      const { x, y } = at(d);
      s.gotoxy(w, x, y); s.putsTile(w, name(d), 3);
      this.region(d, w.x + x, w.y + y, name(d).length + w.x + x - 1, w.y + y);
    }
    this.region(np, r18.x + cx, r18.y + cy, e18.length + r18.x + cx - 1, r18.y + cy);
    this.region(np + 1, 0xff, 0, 0, 0);
    const normal = (d: number) => { const { x, y } = at(d); s.gotoxy(w, x, y); s.putsTile(w, name(d), 3); };
    let sel = -1;
    for (;;) {
      if (this.mouse() === 0) {
        if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsText(r18, e18, -5); }
        else { const { x, y } = at(sel); s.gotoxy(w, x, y); s.putsText(w, name(sel), -5); }
      }
      const r = yield* this.input('move', { items: [...Array.from({ length: np }, (_, d) => d), -1], ask: msgId, at: this.mouse() === 0 ? sel : undefined });
      if (r.click) { sel = r.v < np ? r.v : -1; break; }
      if (r.v === 1) { if (sel !== -1 && sel % 2 > 0) { normal(sel); sel--; } }
      else if (r.v === 2) { if (sel !== -1) { normal(sel); sel = sel - 2 >= 0 ? sel - 2 : -1; } }
      else if (r.v === 3) { if (sel !== -1 && sel % 2 < 1 && sel + 1 < np) { normal(sel); sel++; } }
      else if (r.v === 4) { if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsTile(r18, e17, 3); sel = 0; } else if (sel + 2 < np) { normal(sel); sel += 2; } }
      else if (r.v === 5) break;
    }
    s.destroy(w, 0);
    return sel;
  }

  /** LAB_0B5C (CODE+0x1b3a4): which member of group g member p aims at; marks it in A4-10534 */
  memberIn(p: number, g: number): number {
    const m = this.m, G = m.u32(this.g(MD.members) + 4 * g), cnt = m.u8(G + 413), T = this.g(MD.table) + (g - 1) * 9;
    const mark = (i: number) => { m.w8(T + i, 1); return i; };
    let none = true;
    for (let i = 0; i < cnt; i++) if (m.u8(G + 44 * i + 42) !== 0xff) none = false;
    if (none) {
      let k = 0;
      if (!cnt) throw new Error('LAB_0B5C: empty group (the game loops here)');
      for (;;) for (let i = 0; i < cnt; i++) {
        if (!m.u8(T + i) || k === p) return mark(i);
        k++;
      }
    }
    let k = 0;
    for (let tries = 0; tries < 10; tries++) {
      for (let row = 0; row < 2; row++) for (let c = 0; c < 5; c++) {
        const col = m.u8(this.g(MD.order) + p * 5 + c);
        if (s16(m.u16(this.g(MD.grid) + row * 10 + col * 2)) !== g) continue;
        for (let i = 0; i < cnt; i++) {
          if (s8(m.u8(G + 44 * i + 42)) !== col + row * 10) continue;
          if (!m.u8(T + i) || k === p) return mark(i);
          k++;
        }
      }
    }
    throw new Error('LAB_0B5C: no member found (the game hangs on sound 0 here)');
  }
}

/** memset of the targeted-member table */
const clearTable = (r: Run) => { for (let k = 0; k < 45; k++) r.m.w8(r.g(MD.table) + k, 0); };
/** the backup / go-back re-mark: members before `upto` that aim at a group (A[31] > 0) mark (A[31] * 9 + A[32]), as the game indexes it */
function remark(r: Run, upto: number): void {
  for (let k = 0; k < upto; k++) {
    const A = r.A(k), g = r.m.u8(A + 31);
    if (g > 0) r.m.w8(r.g(MD.table) + g * 9 + r.m.u8(A + 32), 1);
  }
}

/**
 * LAB_0C05: the round's party orders. Initiative and the attack rolls first, then every able member's menu (options by state and position,
 * the follow-up prompts), backup / cancel, the confirm menu, and the last pass. Writes each member's pseudo-record: +10 (word: the action's
 * value: attack mode, spell, item, member), +12 (word: the attack kind), +24..+27 (the attack rolls), +28 / +29 / +33, +30 (the action), +31 /
 * +32 (target group and member), +37; and the table A4-10534.
 */
export function* orderMenu(c: MenuCtx): Generator<MenuWait, void, MenuInput> {
  const r = new Run(c), m = r.m, np = r.w(MD.party), win = c.cw.group;
  const rnd = (n: number) => c.random(n);
  // ---- initiative and the attack rolls
  for (let i = 0; i < np; i++) {
    const A = r.A(i), R = r.R(i);
    let roll = s16(rnd(10) + m.u8(R + 427) + s8(m.u8(A + 41)));
    if (roll < 1) roll = 1;
    const per = trunc((roll & 0xffff) / m.u8(R + 426)) & 0xffff;
    if (m.u8(A + 36)) {
      const a = rnd(trunc(roll / 2)), b = rnd(20);
      m.w8(A + 37, a + b + trunc(roll / 2));
    }
    m.w8(A + 33, 0); m.w8(A + 28, 0); m.w8(A + 29, 1);
    let n = trunc(s8(m.u8(A + 41)) / 10) + m.u8(R + 426);
    if (n < 1) n = 1;
    if (n > 4) n = 4;
    for (let k = 0; k < 4; k++) {
      if (k >= n || m.u8(R + 417) >= 2 || m.u8(R + 293) || m.u8(R + 292)) m.w8(A + 24 + k, 0);
      else { m.w8(A + 24 + k, roll); roll = s16(roll - per); }
    }
  }
  clearTable(r);
  // ---- the member loop
  const stack: number[] = [];
  const opts: number[] = new Array(12).fill(0);
  let i = 0;
  while (i < np) {
    const R = r.R(i);
    let skipAll = false;
    if (!(m.u8(R + 417) >= 2 || m.u8(R + 293) || m.u8(R + 292))) {
      stack.push(i);
      r.member = i;
      const A = r.A(i);
      for (let k = 0; k < 11; k++) opts[k] = 1;
      if (m.u8(R + 413) !== 7) opts[8] = 0;
      const cls = m.u8(R + 415);
      if (m.u8(A + 43) || (!(cls === 3 || cls === 13 || cls === 4 || cls === 6 || cls === 12) && !m.u8(R + 324))) opts[6] = 0;
      if (!m.u8(R + 428)) opts[4] = 0;
      if (stack.length < 2) { opts[9] = 0; opts[10] = 0; }
      const p = m.u8(R + 272);
      if (p !== 0xff && m.u8(R + 68 + 8 * p) === 3) {
        const q = m.u8(R + 273);
        if (q === 0xff || m.u8(R + 68 + 8 * q) !== 4) opts[0] = 0;
        else {
          const ps = m.u8(R + 69 + 8 * p), qs = m.u8(R + 69 + 8 * q);
          if ((ps === 0x0b && qs !== 0x16) || (ps === 0x0d && qs !== 0x17) || (ps === 0x0c && qs !== 0x53)) opts[0] = 0;
        }
      }
      if (i >= 3 && !m.u8(R + 253) && m.u8(A + 43) !== 1) opts[0] = 0;
      opts[11] = -1;
      const name = lowerName(cstr(m, R));
      // LAB_0C1F: the menu, again after a cancelled follow-up
      for (;;) {
        r.list(0);
        c.s.fill(win, 0x20, 3, 0);
        r.row18Line(substitute(r.text(0xdac), name, 0x24), 0);
        c.s.flush();
        let offered = 0;
        for (let k = 0; opts[k] !== -1; k++) if (opts[k] === 1) offered++;
        const sel = yield* r.menu(win, 0xbb8, opts, 1, 1, 6, offered > 9 ? 4 : 3, 5, 0);
        let val = -1, tgt = 0, redo = false, skip = false;
        m.w8(A + 31, 0xff); m.w8(A + 32, 0);
        switch (sel) {
          case ORDER.fight: {
            c.s.fill(win, 0x20, 3, 0);
            r.row18Line(substitute(r.text(0xdad), name, 0x24), 0);
            const prim = m.u8(R + 272);
            let modes = 0;
            const mo: number[] = new Array(9).fill(0);
            if (prim !== 0xff && m.u8(R + 68 + 8 * prim) === 3) { modes = 1; val = 8; }
            if (val === -1) {
              modes = 0;
              for (let k = 0; k < 8; k++) {
                mo[k] = (m.u8(R + 255 + (k >> 3)) >> (k & 7)) & 1;
                if (k !== 4 && i >= 3 && prim !== 0xff && m.u8(R + 68 + 8 * prim) === 2) mo[k] = 0;
                if (mo[k] === 1) { modes++; val = k; }
              }
              mo[8] = -1;
            }
            if (modes > 1) { c.s.flush(); val = yield* r.menu(win, 0xbea, mo, 3, 1, 8, 3, 5, 0); }
            if (val !== -1) {
              let reach = m.u8(R + 253);
              if (reach === 2 && val !== 4) reach = 0;
              if (!reach && i >= 3 && m.u8(A + 43) !== 1) { c.sound?.(0); tgt = -1; }
              else tgt = yield* r.target(win, 0xe12, reach, 0);
            }
            if (val === -1 || tgt === -1) redo = true; else m.w8(A + 31, tgt);
            break;
          }
          case ORDER.parry: {
            c.s.fill(win, 0x20, 3, 0);
            r.row18Line(substitute(r.text(0xdae), name, 0x24), 0);
            c.s.flush();
            for (let k = 0; k < 4; k++) opts[k] = 1;
            if (m.u8(R + 68 + 8 * m.u8(R + 273)) !== 0x0b) opts[0] = 0;
            opts[4] = -1;
            val = yield* r.menu(win, 0xc1c, opts, 3, 1, 9, 2, 5, 0);
            if (val === -1) redo = true;
            break;
          }
          case ORDER.spell:
            val = c.picks === 'stub' ? yield* r.pick('spell') : yield* spellPick(r, win, i);
            m.w16(r.g(MD.blink), 0xffff);
            if (val === -1) redo = true;
            break;
          case ORDER.use:
            val = c.picks === 'stub' ? yield* r.pick('use') : yield* itemPick(r, win, i);
            if (val === -1) redo = true;
            break;
          case ORDER.move:
            val = yield* r.moveTo(0xe1b);
            if (val === -1) redo = true;
            break;
          case ORDER.breath:
            tgt = yield* r.target(win, 0xe15, 1, 0);
            val = 8;
            if (tgt === -1) redo = true; else m.w8(A + 31, tgt);
            break;
          case ORDER.backup:
            clearTable(r);
            remark(r, i - 1);
            i = stack[stack.length - 2]! - 1;
            stack.length -= 2;
            skip = true;
            break;
          case ORDER.cancel:
            clearTable(r);
            i = -1;
            stack.length = 0;
            skip = true;
            break;
          default: break;   // equip, hide, run: no follow-up
        }
        if (redo) continue;
        if (skip) { skipAll = true; break; }
        // LAB_0C3F: the order
        m.w16(A + 10, val); m.w16(A + 12, 0xffff); m.w8(A + 30, sel);
        const g = m.u8(A + 31);
        if (g >= 1 && g <= 5) m.w8(A + 32, r.memberIn(i, g));
        const q = m.u8(R + 273);
        if (sel === 0) {
          if (q === 0xff && m.u8(R + 272) === 0xff) {
            const k = pickBit(r, R + 255);
            if (k !== -1) m.w16(A + 12, k);
          } else if (q !== 0xff) {
            const t = m.u8(R + 68 + 8 * q);
            if (t === 2 || t === 0x0c || t === 0x10) m.w16(A + 12, 4);
            else if (t < 2 && (m.u8(R + 269) === 1 || (i < 3 && g < 3))) {
              let k = -1, tries = 0;
              do { k = pickBit(r, R + 271); tries++; } while (k === 4 && tries < 10);
              if (k === 4) k = -1;
              if (k !== -1) m.w16(A + 12, k);
            }
          }
        }
        break;
      }
    }
    void skipAll;
    // LAB_0C49
    i++;
    if (i === np) {
      r.member = -1;
      r.list(0);
      c.s.fill(win, 0x20, 3, 0);
      r.row18Line(r.text(0xdb2), 0);
      c.s.flush();
      for (let k = 0; k < 3; k++) opts[k] = 1;
      if (!stack.length) { opts[2] = 0; opts[1] = 0; }
      opts[3] = -1;
      const k = yield* r.menu(win, 0xdb3, opts, 3, 1, 0xe, 4, 5, 0);
      if (k === 2) { clearTable(r); i = 0; stack.length = 0; }
      else if (k === 1) { clearTable(r); remark(r, np - 1); i = stack[stack.length - 1]!; stack.length -= 1; }
    }
  }
  // ---- LAB_0C51: the last pass
  for (let j = 0; j < np; j++) {
    const A = r.A(j), R = r.R(j);
    if (m.u8(A + 15) && rnd(100) > m.u8(R + 306) + 80) m.w8(A + 30, 7);
    const act = m.u8(A + 30);
    if (act === 1 || act === 5) m.w8(A + 24, 1);
    if (m.u8(A + 30) === 0) { if (s16(m.u16(A + 12)) === -1) { m.w8(A + 25, 0); m.w8(A + 27, 0); } }
    else for (let k = 1; k < 4; k++) m.w8(A + 24 + k, 0);
  }
}

/** LAB_0B92 / LAB_0BE4 on their own (as LAB_0C05 calls them, on the group window): the harness's 'spell' / 'item' vectors */
export function* pickAlone(c: MenuCtx, kind: 'spell' | 'item', member: number): Generator<MenuWait, number, MenuInput> {
  const r = new Run(c);
  r.member = member;
  return kind === 'spell' ? yield* spellPick(r, c.cw.group, member) : yield* itemPick(r, c.cw.group, member);
}

/** LAB_0C00 (CODE+0x1d142): the (Random(8)+1)-th set bit of a byte, cycling, 100 misses at most (planner.ts pickKindBit on the menu's memory) */
function pickBit(r: Run, ptr: number): number {
  let cur = -1, tries = 0, need = r.c.random(8) + 1;
  do {
    cur = (cur + 1) % 8;
    if ((r.m.u8(ptr + (cur >> 3)) >> (cur & 7)) & 1) need--;
    else tries++;
  } while (need > 0 && tries < 100);
  return cur;
}
