/**
 * Wizardry 6 (Amiga): what follows a won fight or a treasure spot (game-rules section 41, pass 35). Original TypeScript derived from the
 * disassembly only, diffed against the game under Unicorn (oracle/victory.py -> oracle/victory-vectors.json, __tests__/victory.test.ts):
 * the picture and the click regions at every wait, the party records, the found lists, the state words, the trigger tables, the generator,
 * the sounds.
 *
 * LAB_1B3A (CODE+0x49b78) is the handler of the game states 0xf (the fight's last monster group is gone) and 0x15 (a treasure spot). It sets the
 * state to 0x16, so the level-up screens LAB_1705 (levelup.ts) follow it every time, and runs
 *  - LAB_1DA1 (state 0xf): the message window cleared, the victory line, the experience split LAB_1D9A with its line, then the treasure step
 *    when the monsters had one (A4-15296);
 *  - LAB_1DA4 (state 0x15): the treasure step at once, then the entity cursor.
 * The treasure step LAB_1D76 reads the section-7 record. With its byte 39 set a chest comes first (LAB_1D5C, chest-screen.ts), and leaving it ends the
 * step: no gold, no items. A spot then does its after-step LAB_1D52 (its message box, its flags). The roll, a line per item, the gold and the bonus
 * lines, the shares, the hand-out screen LAB_1D2D, a last picture and a short pause.
 *
 * LAB_1D2D: the found items in the right window, the weight of the chosen one (tenths) and the exit in the left. A key moves the cursor (up past the first or
 * down past the last item = the exit), a click picks an item and a second click (or the select key) takes it; the member pick LAB_1BCD asks who.
 * Anybody can be given an item, whatever their condition. A full pack (22 items) says so; an item that must be taken keeps the party there.
 */
import { printMessage } from './screen.ts';
import type { W6Win } from './screen.ts';
import { MD } from './combat-menu.ts';
import { messageBox } from './msgwin.ts';
import { substitute } from './sheet.ts';
import { putNumber } from './camp-magic.ts';
import {
  CH, G, W, Wr, banner, blanks, chestFrame, chestInput, chestPause, chestSetup, chestScreen, cstr, gotoTile, load, memberPickChest, msgWin, pass,
  region, row18Line, sound, tctx, type ChestCtx, type ChestGen,
} from './chest-screen.ts';
import { awardTreasure, awardXp, lootEntry, rollTreasure, xpShare, type LootItem } from './endcombat.ts';
import { treasureSpotTaken } from './entities2.ts';
import { giveItem, lootBlocksExit, removeListEntry, shiftNames } from './divvy.ts';
import { regionsOf } from './combat-menu.ts';

const s16 = (v: number) => (v << 16) >> 16;
const trunc = Math.trunc;
const hex16 = (v: number) => (v & 0xffff).toString(16).padStart(4, '0');

/** A4 displacements */
export const VD = { state: -18610, after: -18608, treasure: -15296, pool: -15300, cursor: -18148, count: -3114, ids: -5446, qty: -8674, weight: -3112, kind: -8464, names: -9758, name: 18 } as const;
/** message ids */
export const VICTORY_MSG = {
  won: 0x1388, share: 0x1389, gold: 0x138a, bonus: 0x138b, found: 0x138c, name: 0x138d,
  /** by the item record's byte +60: 12, 13, 16 */
  kinds: { 12: 0x138e, 13: 0x138f, 16: 0x1390 } as Record<number, number>,
  row: 0x13ed, title: 0x13ee, exit: 0x13ef, weight: 0x13f0, who: 0x13f1, full: 0x13f4, must: 0x13f5,
} as const;

export interface VictoryCtx extends ChestCtx {
  /** LoadRecord section 7: treasure record `id` (40 bytes) */
  treasure(id: number): Uint8Array;
  /** where the chest screen reads the record (the game's local of LAB_1D76) */
  recAt: number;
}

const num = (n: number) => Uint8Array.from(String(n), (ch) => ch.charCodeAt(0));
const lootItem = (r: Uint8Array): LootItem => ({
  w20: (r[20]! << 8) | r[21]!, b22: r[22]!, b23: r[23]!, w30: (r[30]! << 8) | r[31]!, b59: r[59]!, b60: r[60]!, b61: r[61]!,
});
const nameAt = (c: ChestCtx, k: number) => G(c, VD.names) + VD.name * k;

/** LAB_1B6A (CODE+0x4a02a): the message box's page wait: Return or (mouse mode) any click; the idle pass with the blinking corner mark */
function* pageWait(c: ChestCtx, box: W6Win): ChestGen<void> {
  let phase = 3;
  const clickTest = () => { if (W(c, MD.mouse) === 1) { region(c, 0, 0, 0, 0x27, 0x18); region(c, 1, 0xff, 0, 0, 0); } };
  const step = () => {
    const draws = W(c, CH.tick) === 0;
    clickTest();
    pass(c, null, 0);
    if (!draws) return;
    c.s.gotoxy(box, 0x27, 4);
    if (phase < 2) c.s.putText(box, 0x20, 1); else c.s.putTile(box, 0x7e, 1);
    phase = (phase + 1) % 4;
  };
  for (;;) {
    const inp = yield { kind: 'input', prompt: 'page', member: -1, regions: regionsOf(c.m, c.a4) };
    if ('key' in inp) { if ((inp.key & 0xff) === 13) return; continue; }
    if ('click' in inp) { if (W(c, MD.mouse) === 1) { clickTest(); return; } step(); continue; }
    if ('tick' in inp) for (let i = 0; i < (typeof inp.tick === 'number' ? inp.tick : 1); i++) step();
  }
}
/** LAB_1B83(id, 0) (CODE+0x4a256): the message box over the bottom of the screen */
function* spotMessage(c: ChestCtx, id: number): ChestGen<void> {
  const last = { missing: false };
  const msg = (i: number) => { const t = c.msg(i); last.missing = t === undefined; return t; };
  for (const st of messageBox(c.s, c.ws, id, 0, msg, { delaySetting: W(c, CH.delay), sound: { slot: -1 }, chest: true })) {
    if (st.kind === 'wait') yield* pageWait(c, st.box);
    else if (st.kind === 'delay') yield* chestPause(c, st.n);
  }
  Wr(c, -22718, last.missing ? 1 : 0);
}

/** LAB_1D9A (CODE+0x5031a): the pool A4-15300 split among the members in good condition, with its line on row 2 */
export function* splitExperience(c: ChestCtx): ChestGen<void> {
  const share = xpShare(tctx(c));
  yield* banner(c, substitute(load(c, VICTORY_MSG.share), num(share), 0x24), 0, 6, 2);
  awardXp(tctx(c), share);
}

/** the found list's name k (A4-9758): message 0x138d with the item's name in it, then its quantity */
function setName(c: ChestCtx, k: number, t: Uint8Array): void { t.forEach((x, j) => c.m.w8(nameAt(c, k) + j, x)); c.m.w8(nameAt(c, k) + t.length, 0); }
function nameStart(c: ChestCtx, k: number, it: Uint8Array): void {
  setName(c, k, load(c, VICTORY_MSG.name));
  const end = it.indexOf(0);
  setName(c, k, substitute(cstr(c, nameAt(c, k)), it.subarray(0, end < 0 ? it.length : end), 0x5e));
}
const nameEnd = (c: ChestCtx, k: number) => setName(c, k, substitute(cstr(c, nameAt(c, k)), num(s16(c.m.u16(G(c, VD.qty) + 2 * k))), 0x24));
/** the names of a found list that has none (saves from before the hand-out screen) */
export function foundNames(c: ChestCtx): void { for (let k = 0; k < W(c, VD.count); k++) { nameStart(c, k, c.item(W(c, VD.ids + 2 * k))); nameEnd(c, k); } }

/** LAB_1D28(win, k): line k of the found list */
function lootLine(c: ChestCtx, win: W6Win, k: number): void {
  c.s.gotoxy(win, 1, k); c.s.putsTile(win, cstr(c, nameAt(c, k)), 3);
  gotoTile(c, win, 0x12, k, c.m.u16(G(c, VD.kind) + 2 * k) + 1, 4);
}
/** LAB_1D2D (CODE+0x4ef44): the hand-out screen */
export function* handOut(c: ChestCtx): ChestGen<void> {
  const { s, ws, m } = c;
  s.end(ws.row18); s.end(ws.row24); s.dividerMark(ws.row24, ws.row18, 0);
  const a = s.create(0, 0x13, 0x13, 5, 0x14, -4, 0, 0);
  s.fill(a, 0x20, 3, 0);
  const b = s.create(0x14, 0x13, 0x14, 5, 0x15, -5, 0, 0);
  s.fill(b, 0x20, 3, 0);
  s.begin(a);
  s.gotoxy(a, 2, 1); printMessage(s, VICTORY_MSG.title, a, 0x12, c.msg);
  a.cx = (a.cx + 1) & 0xff;
  const ex = a.cx, ey = a.cy;
  const exit = load(c, VICTORY_MSG.exit);
  s.putsTile(a, exit, 3);
  gotoTile(c, a, 1, 2, 0x11, 1); gotoTile(c, a, 0x12, 2, 0x13, 1); gotoTile(c, a, 1, 4, 6, 1); gotoTile(c, a, 0x12, 4, 8, 1);
  for (let x = 2; x < 0x12; x++) { gotoTile(c, a, x, 2, 0x12, 1); gotoTile(c, a, x, 4, 7, 1); }
  gotoTile(c, a, 1, 3, 4, 1); gotoTile(c, a, 0x12, 3, 5, 1);
  blanks(c, a, 2, 3, 0x11, 3);
  s.end(a);
  const count = () => W(c, VD.count);
  c.fx.push(['LAB_1D2D', hex16(count())]);
  const label = () => { s.gotoxy(a, ex, ey); s.putsTile(a, exit, 3); };
  let sel = 0, blocked = false;
  for (;;) {
    while (sel >= count()) sel--;
    row18Line(c, VICTORY_MSG.row, 2);
    s.begin(b); s.fill(b, 0x20, 3, 0);
    let k = 0;
    for (; k < count(); k++) { lootLine(c, b, k); region(c, k, b.x + 1, b.y + k, b.x + 0x13, b.y + k); }
    s.end(b);
    region(c, k, a.x + ex, a.y + ey, a.x + ex + exit.length - 1, a.y + ey);
    region(c, k + 1, 0xff, 0, 0, 0);
    s.flush();
    do {
      if (sel === -1) {
        if (W(c, MD.mouse) === 0) { s.gotoxy(a, ex, ey); s.putsText(a, exit, -3); }
        blanks(c, a, 2, 3, 0x11, 3);
      } else {
        s.gotoxy(b, 0x15, sel); s.putsText(b, cstr(c, nameAt(c, sel)), -3);
        s.gotoxy(a, 2, 3); printMessage(s, VICTORY_MSG.weight, a, 0xb, c.msg);
        const v = s16(m.u16(G(c, VD.weight) + 2 * sel));
        s.gotoxy(a, 12, 3); putNumber(c, a, trunc(v / 10), 4, 3); s.putText(a, 0x2e, 3); putNumber(c, a, v % 10, 1, 3);
      }
      const r = yield* chestInput(c, null, 'loot', -1, { list: Array.from({ length: count() }, (_, i) => i), sel, off: sel === -1 });
      k = r.v;
      if (W(c, MD.clicked) === 1) {
        if (k === sel) k = 5;
        else {
          if (sel !== -1) lootLine(c, b, sel);
          sel = k < count() ? k : -1;
          k = sel === -1 ? 5 : 0;
        }
      } else if (k === 1) { if (sel !== -1) { lootLine(c, b, sel); sel = -1; } }
      else if (k === 2) { if (sel === -1) { label(); sel = 0; } else { lootLine(c, b, sel); sel = sel > 0 ? sel - 1 : -1; } }
      else if (k === 3) { if (sel === -1) { label(); sel = 0; } }
      else if (k === 4) { if (sel === -1) { label(); sel = 0; } else { lootLine(c, b, sel); sel = sel + 1 < count() ? sel + 1 : -1; } }
    } while (k !== 5);
    const refuse = function* (id: number, col: number): ChestGen<void> {
      row18Line(c, id, col); s.redraw(ws.row18); sound(c, 0);
      yield* chestPause(c, W(c, CH.delay));
    };
    if (sel !== -1) {
      const who = yield* memberPickChest(c, VICTORY_MSG.who);
      if (who !== -1 && s16(m.u16(G(c, VD.ids) + 2 * sel)) > 0) {
        const id = m.u16(G(c, VD.ids) + 2 * sel);
        if (giveItem(tctx(c), who, sel, (n) => lootItem(c.item(n))) !== -1) { c.fx.push(['LAB_1D12', hex16(who) + hex16(id)]); removeListEntry(tctx(c), sel); shiftNames(tctx(c), sel); }
        else yield* refuse(VICTORY_MSG.full, 6);
      }
    }
    if (sel === -1) {
      blocked = lootBlocksExit(tctx(c));
      if (blocked) yield* refuse(VICTORY_MSG.must, 1);
    }
    if (count() <= 0 || (sel === -1 && !blocked)) break;
  }
  s.destroy(b, 0); s.destroy(a, 0);
  s.begin(ws.row18); s.begin(ws.row24);
}

/** LAB_1D76 (CODE+0x4fdd0): the treasure A4-15296: the chest, the spot's after-step, the roll and its lines, the shares, the hand-out */
export function* treasureStep(c: VictoryCtx): ChestGen<void> {
  const { m, s } = c;
  const rec = c.treasure(W(c, VD.treasure));
  for (let k = 0; k < 40; k++) m.w8(c.recAt + k, rec[k] ?? 0);
  Wr(c, VD.treasure, -1);
  if (rec[39]! > 0) {
    Wr(c, CH.row, 1);
    if ((yield* chestScreen(c, c.recAt)) === -1) return;
    c.fx.push(['chest-opened', '']);
    s.clear(msgWin(c), 0);
  }
  if (W(c, VD.after) === 0x15) {
    const w1 = s16(m.u16(m.u32(G(c, -18458)) + 288 + 2 * W(c, VD.cursor)));
    if (w1 > 0) yield* spotMessage(c, w1);
    treasureSpotTaken(tctx(c), []);
    c.fx.push(['LAB_1D52', '']);
  }
  s.flush();
  const got = rollTreasure(tctx(c), rec);
  if (!got) return;
  const count = W(c, VD.count);
  for (let k = 0; k < count; k++) {
    let line = load(c, VICTORY_MSG.found);
    // the list holds the ids the roll kept (above 0)
    const it = c.item(W(c, VD.ids + 2 * k));
    nameStart(c, k, it);
    lootEntry(tctx(c), k, lootItem(it));
    const kind = VICTORY_MSG.kinds[it[60]!];
    const suffix = kind === undefined ? new Uint8Array(0) : load(c, kind);
    nameEnd(c, k);
    line = substitute(substitute(line, cstr(c, nameAt(c, k)), 0x25), suffix, 0x40);
    let n = line.length;
    while (n > 0 && line[n - 1] === 0x20) n--;
    yield* banner(c, line.subarray(0, n), 1, 1);
  }
  if (got.gold > 0) yield* banner(c, substitute(load(c, VICTORY_MSG.gold), num(got.gold), 0x24), 0, 5);
  if (got.bonus > 0) yield* banner(c, substitute(load(c, VICTORY_MSG.bonus), num(got.bonus), 0x24), 1, 4);
  awardTreasure(tctx(c), got);
  if (W(c, VD.count) > 0) yield* handOut(c);
  Wr(c, CH.open, 0);
  chestFrame(c);
  yield* chestPause(c, 2);
}

/** LAB_1B3A (CODE+0x49b78) from the state A4-18610 (0xf or 0x15) */
export function* victoryScreen(c: VictoryCtx): ChestGen<void> {
  const { s } = c, from = W(c, VD.state);
  Wr(c, VD.state, 0x16);
  if (from === 0xf) {
    const won = load(c, VICTORY_MSG.won);
    chestSetup(c);
    Wr(c, CH.row, 2);
    s.flush();
    yield* banner(c, won, 1, 3, 0);
    if ((c.m.u32(G(c, VD.pool)) | 0) > 0) yield* splitExperience(c);
    if (W(c, VD.treasure) !== -1) { Wr(c, VD.after, 0xf); yield* treasureStep(c); }
  } else if (from === 0x15) {
    chestSetup(c);
    if (W(c, VD.treasure) !== -1) { Wr(c, VD.after, 0x15); yield* treasureStep(c); }
    Wr(c, VD.cursor, W(c, VD.cursor) + 1);
  }
}
