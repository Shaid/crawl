/**
 * MM2 remaster mode, the encounter and the battle (docs/mm-classic-ui-design.md section 4, phase A2 round 2): a layout around the game's own encounter picture
 * instead of the original frame at 2 x. Nothing here decides a rule: every clickable region is an action the adapter lists at the key wait the engine reports
 * (`view().battle.menu`: the member the party command menu CODE+0x119C2 asks and its prompt, game-rules 21), or a sequence of them (a spell picked in one click:
 * the level digit, then the spell digit, as the picker CODE+0x79C6 reads them), or presentation only (`ui:`).
 *
 * - picture pane: the encounter's 96 x 96 box (the original frame's own composition of the user's `NN.anm`, cropped from where the game places it, game-rules 26.3)
 *   at 3 x; beside it the monster rows (letter, name, HP, the reach mark for slots under the melee count A4-1316); in the target prompts the rows are the target
 *   letters; at the spell prompts the caster's book (levels 1..+0x72, the level table A4-29662 / -29653, the book bits as `spells`), at the item prompt the
 *   actor's items; the menu's own screens (character sheet, spell book page, options, protection) fall back to the original frame at 2 x;
 * - command pane: the listed actions as buttons (the round button first).
 * Words are the remake's own; names are the view's (read from the user's files at run time). Spells have no names here: the remake labels them by level and number,
 * with the user's `spells.dat` record (where it may be cast, gems) as data.
 */
import type { Mm2State, Mm2View } from '../../mm2/remake/engine';
import { Scene, THEME, textW } from '../remaster/scene';

type Rect = { x: number; y: number; w: number; h: number };
import { actionById } from '../dispatch';
import type { MmAction } from '../model';
import { bribeOffer } from './adapter';
import { MONSTER_BOX, monsterBox } from './presenter';
import { itemCategory, keyName, PANES, type Mm2Remaster } from './remaster';

/** the menu prompts the remaster lays out itself; the others (the sheet, the book page, options, protection) are the game's own screens: the frame */
const OWN_CTX = new Set(['menu', 'target', 'level', 'spell', 'cast', 'item', 'place']);
/** the battle layout applies (encounter prompt always; battle unless the menu shows one of its own screens) */
export function battleLayout(v: Mm2View): boolean {
  if (v.gameOver) return false;
  if (v.mode === 'prompt') return !!v.prompt;
  if (v.mode !== 'battle' || !v.battle) return false;
  return !v.battle.menu || OWN_CTX.has(v.battle.menu.ctx);
}

/** what the menu asks, in the remake's words */
export function askText(v: Mm2View, level: number | null): string {
  const mn = v.battle?.menu;
  if (!mn) return 'nobody to ask: play the round';
  const who = v.party[mn.member]?.name ?? `member ${mn.member + 1}`;
  const what: Record<string, string> = {
    menu: 'choose an order', target: 'choose a target: click a monster', level: 'choose a spell, or its level', spell: `choose a spell of level ${level !== null ? level + 1 : '?'}`,
    cast: 'choose whom the spell is for: a monster or a member', item: 'choose an item to use', place: 'choose a position',
  };
  return `${who}: ${what[mn.ctx] ?? mn.ctx}`;
}

/** the level the caster picked, when the picker waits for the spell number: the key after the last C (0x43) of the round's script (the menu's cast key; a target
 * letter C cannot follow it before the spell is chosen, and the picker's own keys are digits and Esc) */
export function pickedLevel(v: Mm2View): number | null {
  const log = v.battle?.keyLog ?? [];
  const i = log.lastIndexOf(0x43);
  if (i < 0 || i + 1 >= log.length) return null;
  const lv = log[i + 1] - 0x31;
  return lv >= 0 && lv < 9 ? lv : null;
}

/** the spells.dat record's data (user's file): where it may be cast (byte 0 bits 7-6) and its gems (bits 5-0; above 50 the game asks 100) */
export function spellData(spellsRaw: Uint8Array, flat: number): { where: string; gems: number } {
  const b0 = spellsRaw[flat * 2] ?? 0, g = b0 & 0x3f;
  return { where: ['anywhere', 'in combat', 'outside combat', 'never'][b0 >> 6], gems: g > 50 ? 100 : g };
}

/** the caster's book as the picker sees it: per level 1..cap, the spell numbers 1..count and whether the book holds each */
export function spellBook(v: Mm2View, member: number): { level: number; spells: { n: number; flat: number; known: boolean }[] }[] {
  const m = v.party[member], tbl = v.spellTable ?? [];
  if (!m) return [];
  // the picker's school: Archer (2) and Sorcerer (4) the first 48, every other class the clerical 48 (CODE+0x79C6)
  const school = m.clsId === 2 || m.clsId === 4 ? 0 : 48, cap = Math.min(m.spellCap, 9), out = [];
  for (let lv = 0; lv < cap; lv++) {
    const t = tbl[lv];
    if (!t) continue;
    const spells = [];
    for (let j = 0; j < Math.min(t.count, 7); j++) { const flat = school + t.base + j; spells.push({ n: j + 1, flat, known: m.spells.includes(flat) }); }
    out.push({ level: lv + 1, spells });
  }
  return out;
}

export function battlePicture(rem: Mm2Remaster, s: Scene, st: Mm2State, v: Mm2View, acts: MmAction[]) {
  const P = PANES.pic;
  rem.panel(s, P);
  // the encounter picture: the original frame's box, where the game puts it, at 3 x
  const box = monsterBox(v.mode === 'battle'), S = MONSTER_BOX.size, ax = P.x + 10, ay = P.y + 10, AS = S * 3;
  s.rect(ax - 2, ay - 2, AS + 4, AS + 4, '#000000', THEME.border);
  if (typeof rem.pres.picture(st) === 'object') s.image('original', box.x, box.y, S, S, ax, ay, AS, AS);
  s.region('ui:picture', ax, ay, AS, AS, 'the encounter picture (the game\'s own, from your files)');
  // under the picture: the round and who the menu asks
  let y = ay + AS + 8;
  if (v.mode === 'battle' && v.battle) {
    s.text(ax, y, `Round ${v.battle.round + 1}`, 16, THEME.accent, { bold: true });
    s.text(ax, y + 22, askText(v, pickedLevel(v)), 12, THEME.text, { w: AS });
  } else if (v.prompt) {
    s.text(ax, y, `${v.prompt.count} monster${v.prompt.count === 1 ? '' : 's'}`, 16, THEME.accent, { bold: true });
    s.text(ax, y + 22, v.prompt.surprise ? 'they are surprised' : 'what will the party do?', 12, THEME.text, { w: AS });
    const b = bribeOffer(v);
    if (b) s.text(ax, y + 40, `offer ${b.text || '0'} ${b.what}`, 13, THEME.accent);
  }
  const R = { x: ax + AS + 16, y: ay, w: P.x + P.w - (ax + AS + 16) - 10, h: P.h - 20 };
  const mn = v.mode === 'battle' ? v.battle?.menu ?? null : null;
  if (mn && (mn.ctx === 'level' || mn.ctx === 'spell')) bookColumn(rem, s, st, v, acts, R);
  else if (mn && mn.ctx === 'item') itemColumn(rem, s, v, acts, R);
  else monsterColumn(s, v, acts, R, rem.assist);
}

function monsterColumn(s: Scene, v: Mm2View, acts: MmAction[], R: Rect, assist: boolean) {
  s.text(R.x, R.y, 'Monsters', 13, THEME.dim, { bold: true });
  if (v.mode === 'prompt' && v.prompt) {
    const groups = new Map<string, number>();
    for (const q of v.prompt.monsters) groups.set(q.name, (groups.get(q.name) ?? 0) + 1);
    [...groups].slice(0, 11).forEach(([name, n], i) => {
      const y = R.y + 22 + i * 30;
      s.rect(R.x, y, R.w, 26, THEME.panel2, THEME.border);
      s.text(R.x + 8, y + 6, name, 13, THEME.text, { w: R.w - 60 });
      s.text(R.x + R.w - 8, y + 6, `x${n}`, 13, THEME.accent, { align: 'right', bold: true });
      s.region('ui:monster', R.x, y, R.w, 26, `${n} x ${name}`);
    });
    const more = v.prompt.count - v.prompt.monsters.length;
    if (more > 0) s.text(R.x, R.y + 22 + Math.min(groups.size, 11) * 30 + 4, `+${more} more`, 12, THEME.dim);
    return;
  }
  const b = v.battle;
  if (!b) return;
  const mn = b.menu, pick = mn?.ctx === 'target' || mn?.ctx === 'cast';
  // the groups in a line: name x count (the list the menu letters run over), the ones waiting behind the ten
  const groups = new Map<string, number>();
  for (const q of b.monsters) groups.set(q.name, (groups.get(q.name) ?? 0) + 1);
  s.text(R.x + 84, R.y + 1, [...groups].map(([n, c]) => `${n} x${c}`).join(', ') + (b.queued ? `, +${b.queued} waiting` : ''), 11, THEME.dim, { w: R.w - 84 });
  b.monsters.slice(0, 10).forEach((q, i) => {
    const y = R.y + 22 + i * 32, a = pick ? actionById(acts, `menu.letter.${i}`) : null, reach = i < b.melee;
    s.rect(R.x, y, R.w, 28, a ? THEME.button : THEME.panel2, a ? THEME.accent : THEME.border, a ? 2 : 1);
    s.rect(R.x + 4, y + 4, 20, 20, '#15181f', THEME.border);
    s.text(R.x + 14, y + 8, String.fromCharCode(65 + i), 12, a ? THEME.accent : THEME.dim, { align: 'center', bold: true });
    if (reach) s.icon('sword', R.x + 30, y + 6, 16, THEME.warn);
    // the game's monster list: the reach mark, the letter, the name, the condition word; no hit points (CODE+0x1265E)
    s.text(R.x + 52, y + 7, q.name, 13, !assist || q.hp > 0 ? THEME.text : THEME.faint, { w: R.w - 52 - 110 });
    if (q.status) { const tw = textW('affected', 10) + 8; s.rect(R.x + R.w - 70 - tw, y + 7, tw, 14, '#3a1d1d', THEME.bad); s.text(R.x + R.w - 66 - tw, y + 9, 'affected', 10, '#f2b8b5'); }
    if (assist) s.text(R.x + R.w - 8, y + 7, `${q.hp} hp`, 12, THEME.dim, { align: 'right' });
    const tip = `${q.name}: ${assist ? `${q.hp} hp, ` : ''}${reach ? 'in reach' : 'out of reach'}${q.status ? (assist ? `, condition byte ${q.status}` : ', affected') : ''}`;
    if (a) s.region(`action:${a.id}`, R.x, y, R.w, 28, `${tip}. Click: the target letter ${keyName(a.keys[0])}`);
    else s.region('ui:monster', R.x, y, R.w, 28, tip);
  });
}

function bookColumn(rem: Mm2Remaster, s: Scene, st: Mm2State, v: Mm2View, acts: MmAction[], R: Rect) {
  const mn = v.battle!.menu!, book = spellBook(v, mn.member), lvSel = mn.ctx === 'spell' ? pickedLevel(v) : null;
  s.text(R.x, R.y, `Spells of ${v.party[mn.member]?.name ?? ''}`, 13, THEME.dim, { bold: true, w: R.w });
  if (!book.length) { s.text(R.x, R.y + 24, 'no spell levels', 12, THEME.faint); return; }
  const bw = Math.min(40, Math.floor((R.w - 72) / 7) - 4), rh = Math.min(46, Math.floor((R.h - 40) / book.length));
  book.forEach((row, k) => {
    const y = R.y + 22 + k * rh, active = mn.ctx === 'level' || lvSel === row.level - 1, th = rh - 6;
    s.text(R.x, y + th / 2 - 6, `Level ${row.level}`, 12, active ? THEME.text : THEME.faint);
    row.spells.forEach(sp => {
      const x = R.x + 64 + (sp.n - 1) * (bw + 4);
      // level prompt: one click plays the level digit, then the spell digit; spell prompt: the spell digit of the level chosen
      const id = !sp.known || !active ? null : mn.ctx === 'level' ? `seq:menu.digit.${row.level}|menu.digit.${sp.n}` : `action:menu.digit.${sp.n}`;
      const ok = id ? (id.startsWith('seq:') ? id.slice(4).split('|') : [id.slice(7)]).every(q => actionById(acts, q)) : false;
      const d = spellData(st.world.spellsRaw, sp.flat);
      s.rect(x, y, bw, th, ok ? THEME.button : THEME.panel, ok ? THEME.border : '#2a2e38');
      s.icon('star', x + 3, y + 3, 12, ok ? THEME.accent : sp.known ? THEME.faint : '#2f3440');
      s.text(x + bw / 2 + 4, y + 5, String(sp.n), 12, ok ? THEME.text : THEME.disabled, { align: 'center', bold: ok });
      // the record's data as a short tag: where it may be cast, gems
      if (rem.assist && th >= 34) s.text(x + bw / 2, y + 21, { anywhere: 'any', 'in combat': 'fight', 'outside combat': 'out', never: '-' }[d.where] ?? '', 9, ok ? THEME.dim : THEME.disabled, { align: 'center' });
      if (rem.assist && th >= 34 && d.gems) s.text(x + bw / 2, y + 31, `${d.gems}g`, 9, ok ? THEME.warn : THEME.disabled, { align: 'center' });
      const what = `level ${row.level} spell ${sp.n}${rem.assist ? `: cast ${d.where}${d.gems ? `, ${d.gems} gems` : ''}` : ''}`;
      if (ok && id) s.region(id, x, y, bw, th, `${what}. Click: the keys ${mn.ctx === 'level' ? `${row.level} then ${sp.n}` : sp.n}`);
      else if (sp.known) s.region('ui:spell', x, y, bw, th, `${what}${active ? '' : ' (another level is chosen)'}`);
    });
  });
  s.text(R.x, R.y + 22 + book.length * rh + 4, rem.assist ? 'dim = not in the book; tag = where (any / fight / out), gems' : 'dim = not in the book', 11, THEME.faint, { w: R.w });
}

function itemColumn(rem: Mm2Remaster, s: Scene, v: Mm2View, acts: MmAction[], R: Rect) {
  const mn = v.battle!.menu!, m = v.party[mn.member];
  s.text(R.x, R.y, `Items of ${m?.name ?? ''}`, 13, THEME.dim, { bold: true, w: R.w });
  if (!m) return;
  // the use command CODE+0x1394A: A-F the backpack, 1-6 the equipped (an empty slot is not taken, so it has no button)
  const lists: [string, typeof m.equippedItems, (slot: number) => string, (slot: number) => string][] = [
    ['Equipped', m.equippedItems, q => `menu.digit.${q + 1}`, q => String(q + 1)], ['Backpack', m.packItems, q => `menu.letter.${q}`, q => 'ABCDEF'[q]]];
  let y = R.y + 22;
  for (const [title, items, id, mark] of lists) {
    s.text(R.x, y, title, 12, THEME.faint, { bold: true }); y += 16;
    if (!items.length) { s.text(R.x + 8, y, 'none', 11, THEME.faint); y += 18; }
    for (const it of items) {
      const slot = it.slot ?? items.indexOf(it), a = actionById(acts, id(slot));
      s.rect(R.x, y, R.w, 26, a ? THEME.button : THEME.panel, a ? THEME.border : '#2a2e38');
      s.text(R.x + 6, y + 7, mark(slot), 12, THEME.faint, { bold: true });
      s.icon(itemCategory(it.id).icon, R.x + 22, y + 3, 20, a ? THEME.accent : THEME.disabled);
      s.text(R.x + 48, y + 7, it.name.trim(), 12, a ? THEME.text : THEME.disabled, { w: R.w - 54 });
      if (a) s.region(`action:${a.id}`, R.x, y, R.w, 26, `use ${it.name.trim()} (${keyName(a.keys[0])})`);
      y += 30;
    }
    y += 6;
  }
  void rem;
}

/** the command pane in the battle layout: the listed actions as buttons (the round first); target letters are the monster rows, so they are left out there */
export function battleCommands(rem: Mm2Remaster, s: Scene, v: Mm2View, acts: MmAction[]) {
  const P = PANES.cmd, inner = { x: P.x + 10, y: P.y + 10, w: P.w - 20, h: P.h - 20 };
  rem.panel(s, P);
  const mn = v.mode === 'battle' ? v.battle?.menu ?? null : null;
  let list = acts;
  if (mn && (mn.ctx === 'target' || mn.ctx === 'cast')) list = list.filter(a => !a.id.startsWith('menu.letter.'));
  if (mn && mn.ctx === 'item') list = list.filter(a => !a.id.startsWith('menu.letter.') && !a.id.startsWith('menu.digit.'));
  if (mn && (mn.ctx === 'cast' || mn.ctx === 'place')) list = list.filter(a => !a.id.startsWith('menu.digit.') || Number(a.id.slice(11)) > v.party.length);
  list = list.slice().sort((a, b) => Number(b.id === 'battle.round') - Number(a.id === 'battle.round'));
  const hint = mn?.ctx === 'cast' || mn?.ctx === 'place' ? 'click a member card (or a monster) for its key' : mn?.ctx === 'level' || mn?.ctx === 'spell' ? 'click a spell in the book above' : '';
  if (hint) s.text(inner.x, inner.y + inner.h - 12, hint, 11, THEME.faint);
  // the digits' role at this prompt in the remake's words (the key is the hint)
  const role: Record<string, string> = { level: 'Level', spell: 'Spell', place: 'Position', cast: 'Member' };
  const label = (a: MmAction) => (a.id.startsWith('menu.digit.') && mn && role[mn.ctx] ? `${role[mn.ctx]} ${a.id.slice(11)}` : a.id === 'battle.round' ? 'Round' : a.label ? a.label[0].toUpperCase() + a.label.slice(1) : a.id);
  rem.grid(s, list, { x: inner.x, y: inner.y, w: inner.w, h: inner.h - (hint ? 16 : 0) }, bribeOffer(v) ? 6 : 5, 32, 6, label);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- the menu's own screens

/**
 * The battle menu's own screens (game-rules 23.4: the character sheet CODE+0x907A run on the round's keys, its spell book page and quick reference, the options
 * screen CODE+0x13CCE) as remaster screens where the view can describe them: which member the sheet shows is the digit its row 1 starts with (the game's own
 * drawing, read off the presenter's text screen at run time; matched, never stored), the stats and items are the view's, the options' values the live memory
 * (A4-31152 sounds, -31151 step sound, -31150 encounter difficulty 0..3, -31149 delay 0..9; rules15, harness). The protection screen (P) stays the original frame:
 * the view has nothing to describe it with. Every button is a listed action (the adapter's sheet / options keys); words are the remake's.
 */
export type BattleScreen = { kind: 'sheet' | 'book'; member: number } | { kind: 'quickref' } | { kind: 'options' } | null;
export function battleScreen(v: Mm2View, rows: () => string[]): BattleScreen {
  const ctx = v.mode === 'battle' && !v.gameOver ? v.battle?.menu?.ctx : undefined;
  if (ctx === 'options') return { kind: 'options' };
  if (ctx !== 'sheet' && ctx !== 'book') return null;
  const r = rows(), d = /^\s*(\d)\)/.exec(r[1] ?? '');
  if (d && Number(d[1]) >= 1 && Number(d[1]) <= v.party.length) return { kind: ctx, member: Number(d[1]) - 1 };
  // the sheet's quick reference: a table of every member (no member digit on row 1)
  if (ctx === 'sheet' && /^\s*1\)/.test(r[3] ?? '')) return { kind: 'quickref' };
  return null;
}

/** the options screen: the four switches with their values now, each the game's digit */
export function optionsPanel(rem: Mm2Remaster, s: Scene, st: Mm2State, acts: MmAction[]) {
  const P = PANES.pic, A4 = (off: number) => st.mem.r8(0x167ffe + off);
  rem.panel(s, P);
  s.text(P.x + 20, P.y + 16, 'Options', 18, THEME.accent, { bold: true });
  s.text(P.x + 20, P.y + 42, 'each click is the game\'s digit for that switch; the game shows the change at once', 12, THEME.dim, { w: P.w - 40 });
  const rows: [string, string, string, string][] = [
    ['options.sounds', 'sounds', 'Sounds', A4(-31152) ? 'on' : 'off'], ['options.step', 'step', 'Step sound', A4(-31151) ? 'on' : 'off'],
    ['options.difficulty', 'sliders', 'Encounter difficulty', `${A4(-31150)} of 0-3`], ['options.delay', 'clock', 'Message delay', `${A4(-31149)} of 0-9`],
  ];
  rows.forEach(([id, , label, val], i) => {
    const y = P.y + 76 + i * 62, a = actionById(acts, id);
    rem.button(s, a, P.x + 20, y, 300, 50, 'sliders', label, { hint: a ? keyName(a.keys[0]) : '' });
    s.rect(P.x + 336, y, 180, 50, THEME.panel2, THEME.border);
    s.text(P.x + 426, y + 17, val, 15, THEME.text, { align: 'center', bold: true });
  });
}

/** the quick reference: every member's HP and SP (the view's) */
export function quickRefPanel(rem: Mm2Remaster, s: Scene, v: Mm2View) {
  const P = PANES.pic;
  rem.panel(s, P);
  s.text(P.x + 20, P.y + 16, 'Quick reference', 18, THEME.accent, { bold: true });
  v.party.forEach((m, i) => {
    const y = P.y + 56 + i * 40;
    s.rect(P.x + 16, y, P.w - 32, 34, THEME.panel2, THEME.border);
    s.text(P.x + 26, y + 10, `${i + 1} ${m.name}`, 13, m.alive ? THEME.text : THEME.dim, { bold: true, w: 200 });
    s.bar(P.x + 236, y + 8, 160, 8, m.hp, m.maxHp, THEME.hp); s.text(P.x + 404, y + 4, `${m.hp}/${m.maxHp}`, 11, THEME.text);
    s.bar(P.x + 236, y + 20, 160, 8, m.sp, m.maxSp, THEME.sp); s.text(P.x + 404, y + 17, `${m.sp}/${m.maxSp}`, 11, THEME.dim);
    s.text(P.x + P.w - 26, y + 10, m.conds.length ? m.conds.join(', ') : 'good', 11, m.conds.length ? THEME.bad : THEME.good, { align: 'right', w: 150 });
    s.region('ui:member', P.x + 16, y, P.w - 32, 34, `${m.name}: HP ${m.hp}/${m.maxHp}, SP ${m.sp}/${m.maxSp}`);
  });
}

/** the sheet's spell book page: the member's book per level (read only: the page takes only Esc) */
export function bookPanel(rem: Mm2Remaster, s: Scene, st: Mm2State, v: Mm2View, member: number) {
  const P = PANES.pic, book = spellBook(v, member), m = v.party[member];
  rem.panel(s, P);
  s.text(P.x + 20, P.y + 16, `Spell book of ${m?.name ?? ''}`, 18, THEME.accent, { bold: true, w: P.w - 40 });
  if (!book.length) { s.text(P.x + 20, P.y + 56, 'no spell levels', 13, THEME.faint); return; }
  const bw = 56, rh = Math.min(44, Math.floor((P.h - 90) / book.length));
  book.forEach((row, k) => {
    const y = P.y + 56 + k * rh;
    s.text(P.x + 20, y + 10, `Level ${row.level}`, 13, THEME.text);
    row.spells.forEach(sp => {
      const x = P.x + 110 + (sp.n - 1) * (bw + 6), d = spellData(st.world.spellsRaw, sp.flat);
      s.rect(x, y, bw, rh - 6, sp.known ? THEME.button : THEME.panel, sp.known ? THEME.border : '#2a2e38');
      s.icon('star', x + 4, y + 4, 12, sp.known ? THEME.accent : '#2f3440');
      s.text(x + bw / 2 + 5, y + 4, String(sp.n), 12, sp.known ? THEME.text : THEME.disabled, { align: 'center' });
      if (rem.assist && rh >= 36) s.text(x + bw / 2, y + 20, { anywhere: 'any', 'in combat': 'fight', 'outside combat': 'out', never: '-' }[d.where] ?? '', 10, sp.known ? THEME.dim : THEME.disabled, { align: 'center' });
      if (sp.known) s.region('ui:spell', x, y, bw, rh - 6, `level ${row.level} spell ${sp.n}${rem.assist ? `: cast ${d.where}${d.gems ? `, ${d.gems} gems` : ''}` : ''}`);
    });
  });
  s.text(P.x + 20, P.y + P.h - 24, 'dim = not in the book. The page takes only Back (Esc)', 11, THEME.faint);
}
