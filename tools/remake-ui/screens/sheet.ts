/**
 * The shared character screen for a title that asks for things by key (docs/remake-game-view-plan.md phase 5): no item is held on the pointer there, a command is a key and then
 * the key of a slot, a member or a spell. The member's page is at the left, the party's cards stay where the exploring screen has them, and under the cards stand the title's
 * commands or, while it asks something, the answers it takes. `(sections of a GameView, UI state) -> Scene`; it knows no title.
 *
 * Regions: an action the title listed (`action:`), a guarded plan of its keys (`plan:`), a drag (the payload the title gave, and `drop:` targets it named: it resolves both
 * itself), or presentation (`ui:`).
 */
import type { ContainerView, FrameButton, GameView, SheetView, SlotView } from '../model';
import { regionOf } from '../actions';
import type { IconId } from '../kit/icons';
import { Scene, wrapText } from '../kit/scene';
import { cap, drawArt, drawTooltip, plate, STONE, stoneButton, stoneGauge, type Rect } from '../kit/widgets';
import { itemFacts, itemTitle } from './inventory';
import { commandButton, drawCompactCards, pairs } from './party';

export interface SheetUi {
  hover: { x: number; y: number } | null;
  drag?: { payload: string; x: number; y: number; active: boolean } | null;
  textScale?: number; assist?: boolean;
}
export type SheetSections = Pick<GameView, 'party' | 'actions'> & { sheet: SheetView };
const W = 960, H = 600, PAGE: Rect = { x: 8, y: 8, w: 632, h: 584 }, STRIP = 76, COL = [222, 430], LIST_W = 202;

export function composeSheet(v: SheetSections, ui: SheetUi): Scene {
  const s = new Scene(W, H), q = v.sheet, me = v.party.members.find(m => m.id === v.party.selected) ?? null, drag = ui.drag?.active ? ui.drag : null;
  const has = (id: string | undefined): id is string => !!id && v.actions.some(a => a.id === id && !a.disabled);
  const at = (p: { x: number; y: number } | null, r: Rect) => !!p && p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h, inside = (r: Rect) => !drag && at(ui.hover, r);
  s.rect(0, 0, W, H, STONE.back);
  const page = q.strip || q.lines ? { ...PAGE, h: PAGE.h - STRIP } : PAGE;
  plate(s, page);

  // --- the member
  if (me) {
    const e = { x: 20, y: 20, w: 64, h: 64 }; plate(s, e, STONE.slot, true);
    if (me.portrait) drawArt(s, me.portrait, e, 2); else s.icon((me.emblem ?? 'person') as IconId, e.x + 10, e.y + 10, 44, me.alive ? STONE.gold : STONE.faint);
    s.text(96, 20, `${me.pos + 1}) ${me.name}`, 20, STONE.gold, { bold: true, w: 360 });
    s.text(96, 46, [me.race?.text, me.cls.text].filter(Boolean).join(' '), 14, STONE.text, { w: 380 });
    s.text(96, 66, `Level ${me.level}${me.xp !== undefined ? `   Experience ${me.xp}` : ''}`, 14, STONE.dim, { w: 380 });
    if (typeof me.ac === 'number') { plate(s, { x: 558, y: 20, w: 70, h: 56 }, STONE.slot, true); s.text(593, 27, 'Armour', 12, STONE.dim, { align: 'center' }); s.text(593, 46, String(me.ac), 20, STONE.text, { align: 'center', bold: true }); }
    let y = 100; const x = 20, w = 186;
    for (const [g, color] of [[me.hp, STONE.hp], ...me.gauges.map(g => [g, '#4a86d9'] as const)] as const) {
      s.text(x, y, cap(g.label), 13, STONE.dim); s.text(x + w, y, g.pct ? `${g.cur} %` : g.max !== undefined ? `${g.cur} / ${g.max}` : String(g.cur), 13, STONE.text, { align: 'right', bold: true });
      if (g.max) stoneGauge(s, { x, y: y + 16, w, h: 10 }, g.cur, g.max, color); y += 34;
    }
    for (const t of me.stats) { s.text(x, y, t.label, 14, STONE.dim); s.text(x + w, y, t.base !== undefined && t.base !== t.cur ? `${t.cur} (${t.base})` : String(t.cur), 14, t.shift === 'low' ? STONE.bad : t.shift === 'high' ? STONE.good : STONE.text, { align: 'right', bold: true }); y += 19; }
    y += 6;
    for (const f of me.facts ?? []) { s.text(x, y, f.label, 13, STONE.dim); s.text(x + w, y, f.value, 13, STONE.text, { align: 'right' }); y += 18; }
    const words = me.conditions.map(c => cap(c.label)).join(', ');
    wrapText(words || 'In good health', w, 13).slice(0, 2).forEach((l, i) => s.text(x, y + 6 + i * 16, l, 13, words ? STONE.bad : STONE.faint));
  }

  // --- what is worn and carried, or the spell book in its place
  const foot = page.y + page.h, buttons = foot - 42, wellY = buttons - 38;
  if (q.text) {
    const t = q.text, r = { x: COL[0], y: 100, w: 410, h: wellY + 26 - 100 }, k = Math.min((r.w - 8) / t.w, (r.h - 34) / t.h), w = Math.round(t.w * k), h = Math.round(t.h * k), y = r.y + Math.floor((r.h - 26 - h) / 2);
    plate(s, r, '#000000', true); s.image(t.src, t.x, t.y, t.w, t.h, r.x + Math.floor((r.w - w) / 2), y, w, h);
    if (has(t.close)) { s.text(r.x + r.w / 2, r.y + r.h - 20, 'Press to go on (Return)', 12, STONE.dim, { align: 'center' }); s.region(regionOf(t.close), r.x, r.y, r.w, r.h); }
  } else if (q.choose) choose(s, q.choose, { x: COL[0], y: 98, w: 410, h: wellY + 26 - 98 }, has, inside);
  else if (q.book) book(s, q.book, { x: COL[0], y: 100, w: 410, h: wellY + 26 - 100 }, has, inside);
  else {
    const rh = Math.min(48, Math.floor((wellY - 8 - 120) / Math.max(q.worn.slots.length, q.carried.slots.length, 1)));
    ([q.worn, q.carried] as ContainerView[]).forEach((c, k) => {
      const r = { x: COL[k], y: 98, w: LIST_W, h: 22 + c.slots.length * rh }, aim = !!drag && at(drag, r) && !c.slots.some(i => i.drag === drag.payload);
      s.text(r.x + 2, r.y + 3, c.label ?? '', 13, STONE.gold, { bold: true, w: r.w - 4 });
      if (c.drop) s.region(`drop:${c.drop}`, r.x, r.y, r.w, r.h);
      c.slots.forEach((i, n) => row(s, i, { x: r.x, y: r.y + 22 + n * rh, w: r.w, h: rh - 4 }, has, inside, !!drag && drag.payload === i.drag, v.party.members));
      if (aim && c.drop) s.rect(r.x - 3, r.y - 2, r.w + 6, r.h + 2, undefined, STONE.gold, 2);
    });
    if (q.well) {
      const r = { x: COL[0], y: wellY, w: 410, h: 30 }, over = !!drag && at(drag, r);
      plate(s, r, over ? '#5a2c28' : STONE.slotOff, true); s.icon('drop', r.x + 8, r.y + 5, 20, over ? STONE.bad : STONE.faint); s.text(r.x + 36, r.y + 9, q.well.label, 13, STONE.dim, { w: r.w - 44 });
      s.region(`drop:${q.well.drop}`, r.x, r.y, r.w, r.h);
    }
  }
  const row3: [string | null, string, string, boolean?][] = [[has(q.close) ? regionOf(q.close) : null, 'Back', 'Leave this screen (Esc)'], ['ui:original', 'Original', 'Show the original screen (F9)'],
    ['ui:assist', ui.assist ? 'Assist on' : 'Assist off', ui.assist ? 'Assist shows what the original game hides. Press to hide it.' : 'The screen shows what the original game shows. Press to also show what it hides, such as who can use an item.', ui.assist]];
  row3[0][3] = q.closeOn;
  row3.forEach(([region, label, tip, on], i) => { const r = { x: COL[0] + i * 138, y: buttons, w: 134, h: 34 }; stoneButton(s, r, region, label, tip, { hover: inside(r), on }); });
  if (q.lines) { plate(s, { x: 8, y: 592 - STRIP + 6, w: 632, h: STRIP - 6 }, '#000000', true); q.lines.slice(-4).forEach((l, i) => s.text(20, 592 - STRIP + 12 + i * 15, l, 13, q.ask ? STONE.gold : STONE.text, { w: 608 })); }
  else if (q.strip) { const t = q.strip, k = Math.min(616 / t.w, (STRIP - 12) / t.h); plate(s, { x: 8, y: 592 - STRIP + 6, w: 632, h: STRIP - 6 }, '#000000', true); s.image(t.src, t.x, t.y, t.w, t.h, 8 + Math.floor((632 - t.w * k) / 2), 592 - STRIP + 9, Math.round(t.w * k), Math.round(t.h * k)); }

  // --- the party, and under it the commands or the question
  const top = drawCompactCards(s, v.party, pairs(v.party.members), has, { hover: ui.hover, drag: ui.drag }), low: Rect = { x: 648, y: top, w: 304, h: 592 - top };
  plate(s, low);
  const grid = (list: FrameButton[], y: number, cols: number, h: number) => list.forEach((b, i) => {
    const w = Math.floor((low.w - 16 - (cols - 1) * 4) / cols), r = { x: low.x + 8 + (i % cols) * (w + 4), y: y + Math.floor(i / cols) * (h + 4), w, h }; commandButton(s, r, has(b.action) ? b.action : null, b, inside(r));
  });
  const ask = q.ask;
  if (!ask) grid(q.commands, low.y + 10, 2, Math.min(34, Math.floor((low.h - 16) / Math.max(1, Math.ceil(q.commands.length / 2))) - 4));
  else {
    let y = low.y + 9; for (const l of wrapText(ask.text, low.w - 20, 14).slice(0, 3)) { s.text(low.x + 10, y, l, 14, STONE.gold, { bold: true }); y += 17; }
    y += 4;
    if (ask.entry) {
      const typed = ask.entry.text; s.rect(low.x + 8, y, 130, 26, '#000000', STONE.light); s.text(low.x + 16, y + 6, typed || '0', 16, typed ? STONE.text : STONE.faint, { bold: true });
      if (ask.entry.note) s.text(low.x + 148, y + 8, ask.entry.note, 12, STONE.dim, { w: low.w - 156 });
      grid(ask.buttons.slice(0, 10), y + 32, 5, 26); grid(ask.buttons.slice(10), y + 94, 3, 30);
    } else {
      grid(ask.buttons, y, ask.buttons.length > 8 ? 3 : 2, ask.buttons.length > 6 ? 26 : 32);
      if (ask.note) wrapText(ask.note, low.w - 20, 12).slice(0, 2).forEach((l, i) => s.text(low.x + 10, low.y + low.h - 36 + i * 15, l, 12, STONE.dim));
    }
  }

  s.scaleText(ui.textScale ?? 1);
  const moved = drag ? [...q.worn.slots, ...q.carried.slots].find(i => i.drag === drag.payload)?.item : null;
  if (drag && moved) { if (moved.icon) drawArt(s, moved.icon, { x: drag.x - 24, y: drag.y - 24, w: 48, h: 48 }, 2); else { plate(s, { x: drag.x - 17, y: drag.y - 17, w: 34, h: 34 }, STONE.slot); s.icon((moved.glyph ?? 'pouch') as IconId, drag.x - 13, drag.y - 13, 26, STONE.gold); } }
  else if (!drag) drawTooltip(s, ui.hover, ui.textScale ?? 1, 13);
  return s;
}

/** one slot as a row: its key, its picture, its name; `gone` = its item is being dragged */
function row(s: Scene, q: SlotView, r: Rect, has: (id: string | undefined) => id is string, inside: (r: Rect) => boolean, gone: boolean, party: GameView['party']['members']) {
  const it = gone ? null : q.item, act = has(q.on.primary) ? q.on.primary : null, hot = inside(r) && !!act;
  plate(s, r, q.asked && q.item ? '#3a3c42' : q.item ? STONE.slot : STONE.slotOff, true);
  if (q.asked && q.item) s.rect(r.x, r.y, r.w, r.h, undefined, q.cursor || hot ? STONE.gold : STONE.good, 2); else if (hot) s.rect(r.x, r.y, r.w, r.h, undefined, STONE.text, 2);
  if (q.mark) s.text(r.x + 7, r.y + (r.h - 13) / 2, q.mark, 13, STONE.faint, { bold: true });
  if (!q.item && q.label) s.text(r.x + 22, r.y + (r.h - 13) / 2, q.label, 13, STONE.faint, { w: r.w - 28 });
  if (it) {
    if (it.icon) drawArt(s, it.icon, { x: r.x + 20, y: r.y + 2, w: 30, h: r.h - 4 }, 2); else s.icon((it.glyph ?? 'pouch') as IconId, r.x + 22, r.y + (r.h - 24) / 2, 24, it.unfit ? STONE.bad : STONE.gold);
    s.text(r.x + 54, r.y + (r.h - 13) / 2, itemTitle(it), 13, it.unfit ? STONE.dim : STONE.text, { w: r.w - 60 });
  }
  const tip = q.item ? [q.label ?? '', q.item.name ?? '', ...itemFacts(q.item, party), q.item.tip ?? ''].filter(Boolean).join('. ') : [q.label, 'Empty'].filter(Boolean).join('. ');
  s.region(act ? regionOf(act) : 'ui:item', r.x, r.y, r.w, r.h, tip, q.item && q.drag ? q.drag : undefined);
}

/** a list to choose from: its tabs in a row, then the rows, in two columns when there are many */
function choose(s: Scene, c: NonNullable<SheetView['choose']>, r: Rect, has: (id: string | undefined) => id is string, inside: (r: Rect) => boolean) {
  s.text(r.x + 2, r.y + 3, c.label, 13, STONE.gold, { bold: true, w: r.w - 4 });
  let y = r.y + 22; const tabs = c.tabs ?? [], tw = Math.floor((r.w - (tabs.length - 1) * 4) / Math.max(1, tabs.length));
  tabs.forEach((t, i) => {
    const q = { x: r.x + i * (tw + 4), y, w: tw, h: t.note !== undefined ? 36 : 26 }, act = has(t.action) ? t.action : null;
    plate(s, q, t.on ? STONE.slot : inside(q) && act ? '#62656d' : STONE.face, t.on);
    s.text(q.x + q.w / 2, q.y + 6, t.label, 12, t.on ? STONE.gold : act ? STONE.text : STONE.faint, { align: 'center', w: q.w - 4, bold: t.on });
    if (t.note !== undefined) s.text(q.x + q.w / 2, q.y + 21, t.note, 11, STONE.dim, { align: 'center', w: q.w - 4 });
    s.region(act ? regionOf(act) : 'ui:tab', q.x, q.y, q.w, q.h);
  });
  if (tabs.length) y += (tabs[0].note !== undefined ? 36 : 26) + 8;
  const foot = c.foot ? 20 : 0, cols = c.rows.length > 14 ? 2 : 1, n = Math.ceil(c.rows.length / cols), cw = Math.floor((r.w - (cols - 1) * 6) / cols), rh = Math.min(30, Math.floor((r.y + r.h - foot - y) / Math.max(1, n)));
  if (!c.rows.length && c.empty) s.text(r.x + 2, y + 8, c.empty, 14, STONE.dim, { w: r.w - 4 });
  c.rows.forEach((t, i) => {
    const q = { x: r.x + Math.floor(i / n) * (cw + 6), y: y + (i % n) * rh, w: cw, h: rh - 3 }, act = has(t.action) ? t.action : null, ty = q.y + (q.h - 13) / 2;
    plate(s, q, act && inside(q) ? '#3a3c42' : STONE.slot, true); if (t.on || (act && inside(q))) s.rect(q.x, q.y, q.w, q.h, undefined, t.on ? STONE.gold : STONE.text, 2);
    if (t.icon) drawArt(s, t.icon, { x: q.x + 5, y: q.y + 2, w: 24, h: q.h - 4 }, 2);
    s.text(q.x + (t.icon ? 34 : 10), ty, t.label, 13, act || !c.rows.some(k => k.action) ? STONE.text : STONE.faint, { w: q.w - (t.icon ? 42 : 18) - (t.step ? 64 : 0) - (t.note ? 7 * t.note.length + 8 : 0) });
    const steps = t.step ? 64 : 0; if (t.note) s.text(q.x + q.w - 8 - steps, ty, t.note, 13, STONE.dim, { align: 'right' });
    s.region(act ? regionOf(act) : 'ui:choice', q.x, q.y, q.w, q.h, t.tip);
    if (t.step) ([[t.step.less, '-', 'One less'], [t.step.more, '+', 'One more']] as const).forEach(([id, sign, tip], k) => {
      const b = { x: q.x + q.w - 62 + k * 31, y: q.y, w: 30, h: q.h }, on = has(id) ? id : null;
      plate(s, b, on && inside(b) ? '#62656d' : STONE.face); s.text(b.x + 15, ty - 1, sign, 16, on ? STONE.gold : '#5a5c63', { align: 'center', bold: true }); s.region(on ? regionOf(on) : 'ui:choice', b.x, b.y, b.w, b.h, on ? tip : undefined);
    });
  });
  if (c.foot) s.text(r.x + 2, r.y + r.h - 14, c.foot, 12, STONE.dim, { w: r.w - 4 });
}

function book(s: Scene, b: NonNullable<SheetView['book']>, r: Rect, has: (id: string | undefined) => id is string, inside: (r: Rect) => boolean) {
  s.text(r.x + 2, r.y + 1, 'Spell book', 13, STONE.gold, { bold: true });
  if (!b.rows.length) { s.text(r.x + 2, r.y + 30, b.empty ?? 'No spells', 14, STONE.dim); return; }
  const rh = Math.min(42, Math.floor((r.h - 42) / b.rows.length)), n = Math.max(...b.rows.map(q => q.spells.length)), w = Math.min(46, Math.floor((r.w - 66) / n) - 4);
  b.rows.forEach((q, k) => {
    const y = r.y + 22 + k * rh, h = rh - 5;
    s.text(r.x + 2, y + (h - 13) / 2, q.label, 13, q.on ? STONE.text : STONE.faint);
    q.spells.forEach((p, i) => {
      const c = { x: r.x + 66 + i * (w + 4), y, w, h }, act = has(p.action) ? p.action : null;
      plate(s, c, act ? (inside(c) ? '#62656d' : STONE.face) : STONE.slotOff, !act);
      s.icon('star', c.x + 4, c.y + 4, 12, act ? STONE.gold : p.known ? STONE.faint : '#46484e'); s.text(c.x + c.w / 2 + 6, c.y + 5, p.label, 13, act ? STONE.text : STONE.faint, { align: 'center', bold: !!act });
      if (p.note && h >= 32) s.text(c.x + c.w / 2, c.y + 20, p.note, 10, STONE.dim, { align: 'center' });
      if (act) s.region(regionOf(act), c.x, c.y, c.w, c.h, p.tip); else if (p.known) s.region('ui:spell', c.x, c.y, c.w, c.h, p.tip);
    });
  });
  if (b.note) s.text(r.x + 2, r.y + r.h - 14, b.note, 12, STONE.dim, { w: r.w });
}
