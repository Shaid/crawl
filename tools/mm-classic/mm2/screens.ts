/**
 * MM2 original mode: the screen for each engine mode, built on the harness-verified explore screen (`screen.ts`). What is code-read and what is provisional:
 *
 * - encounter: the status row message (CODE+0x51C2 -> 0x54F2 with the string at its call site; the prompt's options row and bribe menu, CODE+0x12F74 / 0x12FBC) and the monster list window (CODE+0x12C6E: a window at cells
 *   (22, 1)-(38, n + 2), n = min(count, 10), boxed with the popup glyphs 0x10-0x15 by CODE+0x0425A, one name per row, and "+N" with the string at CODE+0x12E5E and
 *   the eleventh group's name when more than ten groups come): **code**, not harnessed (the names are the engine's decoded `monsters.dat` names).
 * - battle: the engine's round replayed onto the screen with the game's own routines (the party command menu CODE+0x119C2, its prompts and pop-ups, the monster
 *   list CODE+0x129CC and party lines CODE+0x12848: harness, game-rules 21); the screen under it and the picture's place are hyp.
 * - event text, town services, the character sheet, game over: **hyp** layouts (a popup window over the view with the game's popup glyphs, text from the
 *   engine's view; the labels the remake adds are its own, not the game's), listed in `mm-ui-layout-capture` for the user's screenshots.
 */
import { mainScreen, messageLine, type MemR } from './screen';
import { TextScreen, type TextWindow } from './textscreen';
import type { Mm2Exe } from './exe';
import type { Mm2View } from '../../mm2/remake/engine';
import type { Mm2Ui } from './adapter';
import { GfxPages } from '../../mm2/gfx-pages';

const A4V = 0x167ffe;
const ascii = (s: string) => [...s].map(c => { const v = c.charCodeAt(0); return v < 0x80 ? v : 0x3f; });

/** CODE+0x21624 + 0x21B9A: a new window (pen 1, fill pen 0) made current and cleared (putc 0x100), then boxed with the popup glyphs in `boxPen` (CODE+0x0425A) */
export function openWindow(s: TextScreen, x0: number, y0: number, x1: number, y1: number, boxPen: number, textPen: number): TextWindow {
  const w: TextWindow = { x0, y0, x1, y1, cx: 0, cy: 0, pen: 1, bpen: 0, flags: 0 };
  s.select(w); s.putc(0x100);
  s.pen(boxPen); s.box(0x10, 0x11, 0x12, 0x13, 0x0e, 0x0f, 0x14, 0x15); s.pen(textPen);
  return w;
}

/** word-wrap `text` to `width` columns (the remake's own wrapping of engine text for the provisional popups) */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line) line = word.slice(0, width);
      else if (line.length + 1 + word.length <= width) line += ' ' + word;
      else { out.push(line); line = word.slice(0, width); }
    }
    out.push(line);
  }
  return out;
}

export interface ComposeIn { m: MemR; exe: Mm2Exe; v: Mm2View; ui: Mm2Ui; monsterName(id: number): string;
  /** battle: draw the game's battle text (the engine's round replayed onto the screen: monster list, party lines, the command menu's prompts, game-rules 21) */
  battle?(scr: TextScreen): void }

/** the whole text screen for the current engine mode */
export function composeScreen(i: ComposeIn): TextScreen {
  const { m, exe, v, ui } = i;
  const framePen = m.r8(A4V - 31313), textPen = m.r8(A4V - 31314), boxPen = m.r8(A4V - 31312);
  const { scr } = mainScreen(m, exe, { mode: ui.panel === 'protect' ? 1 : 0 });
  const main = scr.win;
  const msg = (t: string) => { const c = { scr, m, exe, mode: 0 }; messageLine(c, ascii(t.slice(0, 38))); };
  void framePen;
  const popupText = (lines: string[], x0 = 1, y0 = 1, x1 = 26) => {
    const h = Math.min(lines.length, 13);
    openWindow(scr, x0, y0, x1, y0 + h + 1, boxPen, textPen);
    lines.slice(0, 13).forEach((l, k) => { scr.gotoxy(1, k + 1); scr.puts(ascii(l.slice(0, x1 - x0 - 1))); });
    scr.select(main);
  };

  if (v.mode === 'prompt' && v.prompt) {
    // CODE+0x12C6E: the options row (the string at CODE+0x12F74) while the prompt waits; B opens the bribe menu (CODE+0x12FBC); the amount: the question at
    // CODE+0x12FF6, printed the same way, then the game's reader CODE+0x3EE0 echoes the digits after it (game-rules 28; the echo's place: code)
    const ask = v.prompt.ask ?? 'menu';
    if (ask === 'menu') messageLine({ scr, m, exe, mode: 0 }, exe.peaString(0x12f74));
    else if (ask === 'bribe') messageLine({ scr, m, exe, mode: 0 }, exe.peaString(0x12fbc));
    else messageLine({ scr, m, exe, mode: 0 }, [...exe.peaString(0x12ff6), ...ascii(v.prompt.amount?.text ?? '')]);
    encounterList(scr, exe, v.prompt.monsters.map(q => q.name), v.prompt.count, boxPen, textPen);
    scr.select(main);
  } else if (v.mode === 'battle' && v.battle) {
    if (i.battle) {
      // the game's own drawing (harness, rules11) on the whole-screen window the routines address; where the battle screen sits over the picture is hyp (mm-ui-layout-capture)
      scr.select({ x0: 0, y0: 0, x1: 39, y1: 23, cx: 0, cy: 0, pen: textPen, bpen: 0, flags: 0 });
      i.battle(scr);
      scr.select(main);
    } else {
      encounterList(scr, exe, v.battle.monsters.map(q => q.name), v.battle.monsters.length + v.battle.queued, boxPen, textPen);
      scr.select(main);
      if (!v.battle.menu) msg(`round ${v.battle.round}: space`);
    }
  } else if (ui.sheet !== null && v.party[ui.sheet] && v.mode === 'explore') {
    const p = v.party[ui.sheet];
    const st = ['MGT', 'INT', 'PER', 'END', 'SPD', 'ACY', 'LCK'];
    popupText([`${ui.sheet + 1} ${p.name.trim()}`, `${p.cls} L${p.level} age ${p.age}`, `HP ${p.hp}/${p.maxHp} SP ${p.sp}/${p.maxSp}`, `AC ${p.ac} XP ${p.xp}`,
      `gold ${p.gold} gems ${p.gems}`, `food ${p.food} ${p.conds.join(' ') || 'good'}`, ...[0, 2, 4, 6].map(k => `${st[k]} ${p.stats.cur[k]}${k < 6 ? `  ${st[k + 1]} ${p.stats.cur[k + 1]}` : ''}`)]);
  } else if (v.mode === 'event' && v.event?.hazard) {
    // the water hazard (game-rules 20.2): CODE+0x54F2 with the string at CODE+0x121C on the status row, then the key wait
    messageLine({ scr, m, exe, mode: 0 }, exe.peaString(0x121c));
  } else if ((v.mode === 'event' || v.mode === 'explore') && v.event?.text.length) {
    // the event script's text (opcodes 1-6 print into the game's text window: which window and where is open, mm-ui-layout-capture)
    const lines = v.event.text.flatMap(t => wrap(t, 24));
    if (lines.length) popupText(lines);
  } else if (v.mode === 'chest' && v.chest) {
    // the chest screen CODE+0x1B19C (game-rules 20.5): its text and the four options are the game's own strings (pointers A4-27220 / A4-26878 into the code
    // hunk, read from the user's executable); where the game puts them and the chest picture (picture number by area type) are open (mm-ui-layout-capture)
    const c = v.chest, lines: string[] = [];
    const str = (p: number) => { const off = p - 0x100000; return off >= 0 && off < exe.code.length ? Array.from(exe.cstr(off), b => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ' ')).join('') : ''; };
    if (c.screen === 'chest-pick') lines.push('which member? (1-6, Esc)');
    else if (c.screen === 'chest-open') lines.push(...wrap(`taken: ${v.found.gold} gold, ${v.found.gems} gems left`, 24), '', 'any key');
    else {
      if (c.textPtr) lines.push(...wrap(str(c.textPtr), 24));
      if (c.magic !== undefined) lines.push(c.trapped ? 'trapped' : 'no trap', c.magic ? 'magic inside' : 'nothing magic');
      const opts = (c.optionPtrs ?? []).map(p => str(p).trim()).filter(Boolean);
      lines.push('', ...(opts.length ? opts.map(o => o.slice(0, 24)) : ['1 open', '2 disarm', '3 detect', '4 leave']));
    }
    popupText(lines);
  } else if (v.mode === 'command' && v.command?.gfx) {
    // an explore command's routine (game-rules 24.3), drawn over this screen as the game draws it
    new GfxPages(scr.pages).replay(v.command.gfx);
  } else if (v.mode === 'service' && v.service?.gfx) {
    // the service's own screen (game-rules 24): its routine run on the 68000 interpreter, its drawing replayed over this screen on the game's two pages
    new GfxPages(scr.pages).replay(v.service.gfx);
    // the typed number: the routine's picture runs the game's reader with the keys so far (game-rules 28), which echoes the digits itself
  } else if (v.mode === 'service' && v.service) {
    const s = v.service, lines: string[] = [];
    if (s.message) lines.push(...wrap(s.message.text, 24));
    if (s.training) lines.push(s.training.eligible ? `level ${s.training.level + 1}: ${s.training.cost} gold` : `needs ${s.training.need} xp`);
    if (s.temple && 'heal' in s.temple) lines.push(`A heal ${s.temple.heal}`, `B align ${s.temple.align}`, `C donate ${s.temple.donate}`);
    if (s.shop?.list) s.shop.stock.forEach((q, j) => { if (q.id) lines.push(`${'ABCDEF'[j]} ${q.name.trim().slice(0, 16)} ${q.price}`); });
    if (s.guild?.isMember) s.guild.spells.forEach((x, j) => lines.push(`${'ABCD'[j]} spell ${x.spell} ${x.cost}`));
    // a typed number (service 126 asks two in turn), without the routine's picture: the digits the game's reader holds (game-rules 28)
    if (s.need === 'line') lines.push('number, Enter:', `${s.line?.text ?? ''}_`);
    else lines.push('', s.keys.map(k => k.key).join(' '));
    popupText(lines);
  }
  if (v.gameOver && v.gameOverGfx) {
    // the game-over routine CODE+0x14106 run on the 68000 interpreter up to its wait for Enter (harness `gameover`, game-rules 29.3): its own window and lines
    new GfxPages(scr.pages).replay(v.gameOverGfx);
  } else if (v.gameOver) {
    // without the routine's picture (code): a window (7, 6)-(33, 17), the ten lines of the pointer table A4-28000 (strings in the user's executable) at
    // (2, 1 + i), then the wait for Enter; the window's pens and the line cursor's origin are as the other popups draw them (hyp)
    openWindow(scr, 7, 6, 0x21, 0x11, boxPen, textPen);
    for (let k = 0; k < 10; k++) {
      const off = m.r32(A4V - 28000 + 4 * k) - 0x100000;
      if (off < 0 || off >= exe.code.length) continue;
      scr.gotoxy(2, k + 1); scr.puts(ascii(Array.from(exe.cstr(off), b => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ' ')).join('').slice(0, 0x21 - 7 - 2)));
    }
    scr.select(main);
  }
  else if (ui.note && v.mode === 'explore') msg(`${ui.note}: not in the remake yet`);
  else if (v.mode === 'explore' && v.loot.length) msg(`L takes ${v.loot.length} item${v.loot.length > 1 ? 's' : ''}`);
  // the main loop's message (a blocked step, the water hazard, search, rest) as the game's routine draws it, while its redraw flag stands (game-rules 24.4, 25.2): the
  // routine is replayed over a copy of the screen and only the message line (row 17) is taken, since the rest command's own full redraw (the party panel) is the
  // engine's to draw from its state
  if (v.line && !v.gameOver) {
    const tmp = new GfxPages(scr.pages.map(pg => pg.map(r => r.slice())));
    tmp.replay(v.line);
    scr.pages[0][MSG_ROW] = tmp.pages[0][MSG_ROW];
  }
  return scr;
}

/** the main loop's message line on the screen (CODE+0x54F2 / 0x5918 / 0x4800 draw at text row 17) */
export const MSG_ROW = 17;

/** CODE+0x12C6E's monster list window (code-read): (22, 1)-(38, n + 2 + 3 * (count > 10)), one name per row, "+N" and the eleventh name when count > 10 */
export function encounterList(scr: TextScreen, exe: Mm2Exe, names: string[], count: number, boxPen: number, textPen: number) {
  const n = Math.min(names.length, 10), more = count > 10;
  openWindow(scr, 0x16, 1, 0x26, n + 2 + (more ? 3 : 0), boxPen, textPen);
  for (let k = 0; k < n; k++) { scr.gotoxy(1, k + 1); scr.puts(ascii(names[k] ?? '')); }
  if (more) {
    scr.gotoxy(4, 0x0c); scr.putc(0x2b); scr.number(count - 10, 1, 0x20); scr.puts(exe.peaString(0x12e5e));
    if (names[10] !== undefined) { scr.gotoxy(1, 0x0d); scr.puts(ascii(names[10])); }
  }
}
