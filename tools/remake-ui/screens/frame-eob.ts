/**
 * The exploring screen in the Eye of the Beholder arrangement (docs/remake-game-view-plan.md phase 4): the dungeon view at the top left, the party on cards in two columns at
 * the right (name on top, the face, both hands beside it, the hit point bar below), the movement pad and the compass under the view, the message line along the bottom edge.
 * The arrangement only, checked against the play field picture of that game; the drawing is this project's own.
 *
 * `(sections of a GameView, UI state) -> Scene`. It knows no title: a part whose data is absent is not drawn, and every region is an action the title listed (`action:<id>`,
 * with the right button's in `alt`), a drag of an item in a hand (two presses, `actions.ts` DragPlan) or presentation (`ui:`).
 *
 * The buttons follow that game too: left on a hand takes or puts an item, right strikes, with Shift it uses the magic of the thing held (for a pen or a finger a small blade and a star beside the hands are the same presses), a press on
 * the face opens the inventory, a press on the name changes places.
 */
import type { CharView, FrameView, GameView, ItemView, MapView } from '../model';
import { dragPayload, parseDrag, regionOf } from '../actions';
import { drawTweenView, type Tween } from '../kit/tween';
import { Scene, wrapText } from '../kit/scene';
import { cap, drawArt, drawLog, drawTooltip, plate, STONE, stoneButton, stoneGauge, type Rect } from '../kit/widgets';
import { INV_H, INV_W, itemTitle, type InventoryUi } from './inventory';
import { mapPanel } from './automap';
import { commandButton, drawCompactCards, isCompact } from './party';

export type FrameSections = Pick<GameView, 'party' | 'items' | 'picture' | 'actions'> & { frame: FrameView };
export type FrameUi = InventoryUi & { /** false = no tooltip now */ tips?: boolean; /** played with a finger or a pen: a strike button beside each hand */ touch?: boolean;
  /** the screen's height; 600 = without the message line */ h?: number;
  /** presentation switches drawn under the view (regions `ui:...`); given, they stand for the Original and Assist buttons */ tools?: { region: string; label: string; tip: string; on?: boolean }[];
  /** the step / turn animation under way */ tween?: { t: Tween | null; now?: number };
  /** the map shown beside the view while walking */ beside?: { map: MapView; outdoor?: boolean } | null };
/** the picture's place: three times Black Crypt's 208 x 140, and the largest whole scale that fits for any other */
export const FRAME_VIEW: Rect = { x: 8, y: 8, w: 632, h: 428 };
const RIGHT = 648, CARD_W = 148, CARD_H = 172, GAP = 8;
const PAD: [keyof NonNullable<FrameView['pad']>['on'], string, string][] = [
  ['turnLeft', 'turnLeft', 'Turn left'], ['forward', 'up', 'Step forward'], ['turnRight', 'turnRight', 'Turn right'], ['left', 'left', 'Step left'], ['back', 'down', 'Step back'], ['right', 'right', 'Step right'],
];

export function composeFrame(v: FrameSections, ui: FrameUi): Scene {
  const H = ui.h ?? INV_H, s = new Scene(INV_W, H), f = v.frame, hover = ui.hover, held = v.items?.held ?? null;
  const at = (p: { x: number; y: number } | null | undefined, r: Rect) => !!p && p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;
  const inside = (r: Rect) => !ui.drag?.active && at(hover, r), over = (r: Rect) => at(ui.drag?.active ? ui.drag : held ? hover : null, r);
  const has = (id: string | undefined): id is string => !!id && v.actions.some(a => a.id === id && !a.disabled);
  const from = ui.drag?.active ? parseDrag(ui.drag.payload) : null;
  let carried: ItemView | null = null, row: NonNullable<FrameView['panel']>['rows'][number] | null = null;
  s.rect(0, 0, INV_W, H, STONE.back);

  // --- the dungeon view, live and clickable as the title has it
  plate(s, FRAME_VIEW, '#000000', true, 4);
  const pic = v.picture;
  if (pic) {
    // with a map beside it the view is what is left; with lines under it, it stands at the top
    const above = f.strip ? 38 : 0, below = f.line !== undefined ? 46 : 0;
    const place = above || below ? { ...FRAME_VIEW, y: FRAME_VIEW.y + above, h: FRAME_VIEW.h - above - below } : ui.beside ? { x: FRAME_VIEW.x + 378, y: FRAME_VIEW.y, w: FRAME_VIEW.w - 378, h: 368 } : f.status ? { ...FRAME_VIEW, h: 368 } : FRAME_VIEW, fit = Math.min((place.w - 8) / pic.w, (place.h - 8) / pic.h), k = ui.beside || f.status ? fit : Math.max(1, Math.floor(fit));
    const x0 = place.x + Math.floor((place.w - pic.w * k) / 2), y0 = f.status ? place.y + 4 : place.y + Math.floor((place.h - pic.h * k) / 2);
    if (ui.beside) { mapPanel(s, ui.beside.map, { x: FRAME_VIEW.x + 6, y: FRAME_VIEW.y + 4, w: 366, h: 356 }, { outdoor: ui.beside.outdoor }); }
    if (ui.tween) drawTweenView(s, ui.tween.t, ui.tween.now, pic, { x: x0, y: y0, w: pic.w * k, h: pic.h * k }); else s.image(pic.src, pic.x, pic.y, pic.w, pic.h, x0, y0, pic.w * k, pic.h * k);
    // no tooltips here: they would cover what the player looks at
    for (const z of [...pic.zones].reverse()) if (has(z.action)) { const r = [x0 + z.x * k, y0 + z.y * k, z.w * k, z.h * k] as const; s.region(`action:${z.action}`, ...r); s.region(`drop:${z.action}`, ...r); }
  }

  if (f.strip) { const t = f.strip, k = 36 / t.h; s.image(t.src, t.x, t.y, t.w, t.h, FRAME_VIEW.x + Math.floor((FRAME_VIEW.w - t.w * k) / 2), FRAME_VIEW.y + 4, t.w * k, 36); }
  if (f.line) { const t = f.line, k = Math.min((FRAME_VIEW.w - 8) / t.w, 16 / t.h); s.image(t.src, t.x, t.y, t.w, t.h, FRAME_VIEW.x + Math.floor((FRAME_VIEW.w - t.w * k) / 2), FRAME_VIEW.y + 383, t.w * k, t.h * k); }
  else if (f.caption) s.text(FRAME_VIEW.x + FRAME_VIEW.w / 2, FRAME_VIEW.y + 384, f.caption, 13, STONE.dim, { align: 'center', w: FRAME_VIEW.w - 20 });
  (f.status ?? []).slice(0, 2).forEach((l, i) => s.text(FRAME_VIEW.x + 10, FRAME_VIEW.y + 368 + i * 16, l.text, 13, l.strong ? STONE.gold : STONE.dim, { w: FRAME_VIEW.w - 20 }));
  if (ui.tools) {
    const n = ui.tools.length, w = Math.min(120, Math.floor((FRAME_VIEW.w - 16 - (n - 1) * 6) / Math.max(1, n)));
    ui.tools.forEach((t, i) => { const r = { x: FRAME_VIEW.x + 8 + i * (w + 6), y: FRAME_VIEW.y + 402, w, h: 22 }; plate(s, r, inside(r) ? '#62656d' : t.on ? STONE.slot : STONE.face, !!t.on); s.text(r.x + r.w / 2, r.y + 5, t.label, 11, t.on ? STONE.gold : STONE.text, { align: 'center', w: r.w - 6 }); s.region(t.region, r.x, r.y, r.w, r.h, t.tip); });
  }

  // --- the party
  const compact = isCompact(v.party.members);
  const card = (m: CharView, r: Rect) => {
    const select = has(m.select) ? m.select : undefined;
    plate(s, r, m.active ? '#5a5d66' : STONE.face);
    if (select) s.region(`action:${select}`, r.x, r.y, r.w, r.h, undefined, undefined, select);
    // the name bar: a press picks it for changing places; the stud at its end marks who acts
    const bar = { x: r.x + 4, y: r.y + 4, w: r.w - 8, h: 22 }, stud = { x: bar.x + bar.w - 22, y: bar.y, w: 22, h: 22 };
    s.rect(bar.x, bar.y, bar.w, bar.h, m.moving ? '#6d5a2a' : STONE.slot, m.moving || (has(m.move) && inside(bar)) ? STONE.gold : STONE.dark);
    s.text(bar.x + 6, bar.y + 4, m.name, 14, m.active ? STONE.gold : STONE.text, { bold: true, w: bar.w - (m.activate ? 30 : 8) });
    if (has(m.move)) s.region(`action:${m.move}`, bar.x, bar.y, bar.w, bar.h, m.moving ? 'Press another name to change places, or this one again to leave it' : 'Change places: press this name, then another', undefined, select);
    if (m.active !== undefined && m.alive) {
      s.icon('person', stud.x + 4, stud.y + 4, 14, m.active ? STONE.gold : STONE.faint);
      if (has(m.activate)) s.region(`action:${m.activate}`, stud.x, stud.y, stud.w, stud.h, m.active ? `${m.name} opens doors and picks things up` : `Let ${m.name} open doors and pick things up`, undefined, select);
    }
    // the face: the inventory; an item let go here goes along in the hand
    const face = { x: r.x + 6, y: r.y + 32, w: 64, h: 52 };
    plate(s, face, '#000000', true); const art = m.hurt?.art ?? m.portrait, fit = { x: face.x + 2, y: face.y + 2, w: 60, h: 48 };
    if (art) drawArt(s, art, fit, 2);
    if (!m.alive) { s.rect(fit.x, fit.y, fit.w, fit.h, '#000000b0'); s.text(face.x + 32, face.y + 19, 'dead', 14, STONE.bad, { align: 'center', bold: true }); }
    else if (m.hurt) { s.rect(fit.x, fit.y + 28, fit.w, 20, '#000000a0'); s.text(face.x + 32, face.y + 32, String(m.hurt.amount), 16, STONE.bad, { align: 'center', bold: true }); }
    if (select) { if (inside(face) || over(face)) s.rect(face.x, face.y, face.w, face.h, undefined, over(face) ? STONE.gold : STONE.text, 2); s.region(`action:${select}`, face.x, face.y, face.w, face.h, `Inventory of ${m.name}`, undefined, select); s.region(`drop:${select}`, face.x, face.y, face.w, face.h); }
    s.text(face.x + 2, r.y + 90, `Level ${m.level}`, 12, STONE.dim, { w: 62 });
    if (typeof m.ac === 'number') s.text(face.x + 2, r.y + 105, `AC ${m.ac}`, 12, STONE.dim, { w: 62 });
    (m.badges ?? []).slice(0, 6).forEach((b, i) => {
      const q = { x: face.x + (i % 3) * 21, y: r.y + 121 + Math.floor(i / 3) * 14, w: 20, h: 13 };
      if (b.icon) drawArt(s, b.icon, q, 1); else s.icon('star', q.x + 3, q.y, 12, STONE.gold);
      if (has(b.action)) s.region(`action:${b.action}`, q.x, q.y, q.w, q.h, cap(b.label), undefined, select);
    });
    // both hands, the right (weapon) hand above the left
    (m.hands ?? []).slice(0, 2).forEach((h, i, both) => {
      const q = { x: r.x + 74, y: r.y + 32 + (both.length - 1 - i) * 57, w: ui.touch ? 50 : 70, h: 54 }, u = { x: q.x + 51, y: q.y, w: 19, h: 54 }, use = has(h.on?.use) ? h.on!.use! : null, power = has(h.on?.power) ? h.on!.power! : null, it = h.item ?? null, gone = !!from && it?.ref === from.ref;
      const put = has(h.on?.drop) ? h.on!.drop! : null, take = has(h.on?.take) ? h.on!.take! : null, side = i ? 'Right hand' : 'Left hand';
      plate(s, q, STONE.slot, true);
      const inner = { x: q.x + (q.w - 48) / 2, y: q.y + 3, w: 48, h: 48 }, mid = q.x + q.w / 2;
      if (it && !gone) { if (it.icon) drawArt(s, it.icon, inner, 2); else s.text(mid, q.y + 20, itemTitle(it), 10, STONE.text, { align: 'center', w: 46 }); } else if (h.empty) drawArt(s, h.empty, inner, 2);
      if (it && gone) carried = it;
      if (h.busy) s.rect(q.x + 2, q.y + 2, q.w - 4, q.h - 4, '#101114b0');
      if (h.hit) { s.icon('bash', mid - 20, q.y + 7, 40, '#b3261e'); s.text(mid, q.y + 20, String(h.hit), 15, '#ffffff', { align: 'center', bold: true }); }
      if (put && (over(q) || inside(q))) s.rect(q.x, q.y, q.w, q.h, undefined, over(q) ? STONE.gold : STONE.text, 2);
      const tip = h.busy ? `${side}: busy` : `${side}${it ? `: ${itemTitle(it)}` : ''}. Left button takes or puts, right button strikes${power ? ', Shift and right button uses its magic' : ''}`;
      if (put) { s.region(`action:${put}`, q.x, q.y, q.w, q.h, tip, take && it ? dragPayload(take, it.ref) : undefined, use ?? select); if (power) s.regions[s.regions.length - 1].altShift = power; s.region(`drop:${put}`, q.x, q.y, q.w, q.h); }
      if (h.on && ui.touch) {
        // one attack press for both hands: the blade stands beside the weapon hand, and the other hand's place is for the magic in the weapon
        const one = both.length === 2 && !!use && both[0].on?.use === both[1].on?.use, magic = one && i === 0, act = magic ? (has(both[1].on?.power) ? both[1].on!.power! : null) : use;
        plate(s, u, inside(u) && act ? '#62656d' : STONE.face); s.icon(magic ? 'star' : 'sword', u.x + 3, u.y + 20, 13, act && !h.busy ? STONE.gold : STONE.faint);
        if (act) s.region(`action:${act}`, u.x, u.y, u.w, u.h, magic ? 'Use the magic of the weapon' : one ? 'Strike' : `Strike: ${side.toLowerCase()}`, undefined, act);
      }
    });
    if (m.hp.max) stoneGauge(s, { x: r.x + 6, y: r.y + r.h - 18, w: r.w - 12, h: 12 }, m.alive ? m.hp.cur : 0, m.hp.max, m.hp.cur * 4 <= m.hp.max ? STONE.hp : m.hp.cur * 2 <= m.hp.max ? STONE.energy : STONE.food);
  };
  const cardsEnd = compact ? drawCompactCards(s, v.party, f.rows, has, ui) : 8 + Math.max(1, f.rows.length) * (CARD_H + GAP);
  if (!compact) f.rows.forEach((row, y) => row.forEach((id, x) => { const m = v.party.members.find(q => q.id === id); if (m) card(m, { x: RIGHT + x * (CARD_W + GAP), y: 8 + y * (CARD_H + GAP), w: CARD_W, h: CARD_H }); }));

  // --- under the cards: a text the title puts up, else its quick list (memorised spells)
  const low: Rect = { x: RIGHT, y: cardsEnd, w: 304, h: 0 }; low.h = 592 - low.y;
  plate(s, low);
  const list = f.list;
  if (f.log && (!f.notice || f.notice.wide) && !list) { s.text(low.x + 8, low.y + 7, 'Messages', 12, STONE.dim, { bold: true }); drawLog(s, low, f.log, ui.textScale ?? 1); }
  if (f.notice && !f.notice.wide) {
    const n = f.notice, k = Math.min((low.w - 16) / n.w, (low.h - 60) / n.h);
    plate(s, { x: low.x + 4, y: low.y + 4, w: low.w - 8, h: low.h - 50 }, STONE.face, true);
    s.image(n.src, n.x, n.y, n.w, n.h, low.x + Math.floor((low.w - n.w * k) / 2), low.y + 8, Math.round(n.w * k), Math.round(n.h * k));
    const r = { x: low.x + 92, y: low.y + low.h - 40, w: 120, h: 32 }; stoneButton(s, r, has(n.close) ? `action:${n.close}` : null, 'Close', undefined, { hover: inside(r) });
  } else if (list) {
    const n = list.tabs.length, tw = n ? Math.floor((low.w - 16 - (n - 1) * 4) / n) : 0;
    list.tabs.forEach((t, i) => {
      const r = { x: low.x + 8 + i * (tw + 4), y: low.y + 8, w: tw, h: 28 }, act = has(t.action) ? t.action : null;
      plate(s, r, t.on ? STONE.slot : inside(r) && act ? '#62656d' : STONE.face, t.on); s.text(r.x + r.w / 2, r.y + 8, t.label, 12, t.on ? STONE.gold : act ? STONE.text : STONE.faint, { align: 'center', w: r.w - 6 });
      if (act) s.region(`action:${act}`, r.x, r.y, r.w, r.h, t.tip);
    });
    const top = low.y + (n ? 42 : 8), foot = list.open ? 40 : 8, rh = Math.min(28, Math.floor((low.y + low.h - foot - top) / Math.max(1, list.rows.length)));
    list.rows.forEach((q, i) => {
      const r = { x: low.x + 8, y: top + i * rh, w: low.w - 16, h: rh - 3 }, act = has(q.action) ? q.action : null;
      s.rect(r.x, r.y, r.w, r.h, act && inside(r) ? '#3a3c42' : STONE.slot, act && inside(r) ? STONE.gold : STONE.dark);
      s.text(r.x + 10, r.y + Math.floor((r.h - 14) / 2), q.label ?? '-', 14, act ? STONE.text : STONE.faint, { w: r.w - 20 });
      if (act) s.region(`action:${act}`, r.x, r.y, r.w, r.h, q.tip);
    });
    if (list.open) { const r = { x: low.x + 8, y: low.y + low.h - 36, w: low.w - 16, h: 28 }; stoneButton(s, r, has(list.open.action) ? `action:${list.open.action}` : null, list.open.label, undefined, { hover: inside(r) }); }
  }

  // --- under the view: the movement pad (or what the title puts in its place), the compass, the buttons
  const py = 444, ph = 148;
  plate(s, { x: 8, y: py, w: 632, h: ph });
  if (f.pad) PAD.forEach(([key, icon, label], i) => {
    if (f.pad!.noStrafe && (key === 'left' || key === 'right')) return;
    const r = { x: 16 + (i % 3) * 64, y: py + 10 + Math.floor(i / 3) * 65, w: 61, h: 62 }, act = has(f.pad!.on[key]) ? f.pad!.on[key]! : null, down = f.pad!.pressed === key;
    plate(s, r, down ? STONE.slot : inside(r) && act ? '#62656d' : STONE.face, down); s.icon(icon, r.x + 14, r.y + 15, 32, act ? STONE.gold : STONE.faint);
    if (act) s.region(`action:${act}`, r.x, r.y, r.w, r.h, label);
  });
  else if (f.panel) {
    // one column, or two of smaller rows for a long list
    const q = { x: 16, y: py + 10, w: 301, h: 127 }, rows = f.panel.rows, cols = rows.length > 6 ? 2 : 1, deep = Math.ceil(rows.length / cols), rh = Math.min(26, Math.floor((q.h - 18) / Math.max(1, deep))), w = Math.floor((q.w - (cols - 1) * 4) / cols), size = Math.min(13, rh - 2);
    s.text(q.x + 2, q.y, f.panel.label, 12, STONE.gold, { bold: true, w: 180 }); if (f.panel.note) s.text(q.x + q.w - 4, q.y, f.panel.note, 12, STONE.dim, { align: 'right' });
    if (f.panel.picture) { const n = f.panel.picture, k = Math.min((q.w - 4) / n.w, (q.h - 22) / n.h); plate(s, { x: q.x, y: q.y + 18, w: q.w, h: q.h - 18 }, '#000000', true); s.image(n.src, n.x, n.y, n.w, n.h, q.x + (q.w - n.w * k) / 2, q.y + 18 + (q.h - 18 - n.h * k) / 2, n.w * k, n.h * k); }
    rows.forEach((g, i) => {
      const r = { x: q.x + Math.floor(i / deep) * (w + 4), y: q.y + 18 + (i % deep) * rh, w, h: rh - (rh > 16 ? 3 : 1) }, act = has(g.action) ? g.action : null, hot = !!act && inside(r), ty = r.y + Math.floor((r.h - size) / 2), gone = !!g.drag && ui.drag?.active && ui.drag.payload === g.drag, tx = r.x + (g.icon ? 28 : 8);
      if (gone) row = g;
      plate(s, r, g.asked && act ? '#3a3c42' : STONE.slot, true); if (g.on || hot || (g.asked && act)) s.rect(r.x, r.y, r.w, r.h, undefined, g.on || hot ? STONE.gold : STONE.good, rh > 16 ? 2 : 1);
      if (g.icon && !gone) drawArt(s, g.icon, { x: r.x + 7, y: r.y + Math.floor((r.h - 16) / 2), w: 16, h: 16 }, 2);
      s.text(tx, ty, g.label, size, gone ? STONE.faint : act || !g.asked ? STONE.text : STONE.faint, { w: r.x + r.w - tx - 12 - (g.note ? 7 * g.note.length : 0) }); if (g.note) s.text(r.x + r.w - 8, ty, g.note, size, STONE.dim, { align: 'right' });
      if (act) s.region(regionOf(act), r.x, r.y, r.w, r.h, g.tip, g.drag, act); else s.region('ui:row', r.x, r.y, r.w, r.h, g.tip);
    });
  }
  else (f.choices ?? []).slice(0, 3).forEach((c, i) => { const r = { x: 16, y: py + 10 + i * 43, w: 189, h: 40 }; stoneButton(s, r, has(c.action) ? `action:${c.action}` : null, c.label, c.tip, { hover: inside(r) }); });
  if (f.facing !== undefined) {
    const r = { x: f.commands ? 211 : 222, y: py + 10, w: f.commands ? 106 : 128, h: 127 }, cx = r.x + r.w / 2, cy = r.y + 64;
    plate(s, r, STONE.slot, true); s.icon('star', cx - 13, cy - 13, 26, STONE.face);
    (['N', 'E', 'S', 'W'] as const).forEach((l, i) => {
      const on = f.facing === i, [dx, dy] = [[0, -44], [r.w / 2 - 16, 0], [0, 44], [16 - r.w / 2, 0]][i];
      s.text(cx + dx, cy + dy - (on ? 12 : 8), l, on ? 24 : 16, on ? STONE.gold : f.facing === null ? '#3c3e44' : STONE.faint, { align: 'center', bold: true });
    });
    s.region('ui:why', r.x, r.y, r.w, r.h, f.facing === null ? 'The compass shows nothing now' : `You face ${['north', 'east', 'south', 'west'][f.facing]}`);
  }
  const assistTip = ui.assist ? 'Assist shows what the original game hides. Press to hide it.' : 'The screen shows what the original game shows. Press to also show what it hides.';
  const buttons: [string | null, string, string, boolean?][] = [
    ...(f.menu ? [[has(f.menu.action) ? `action:${f.menu.action}` : null, f.menu.label, f.menu.tip ?? f.menu.label] as [string | null, string, string]] : []), ...(ui.map ? [[ui.map.region, 'Map', ui.map.tip] as [string | null, string, string]] : []),
    ['ui:original', 'Original', 'Show the original screen (F9)'], ['ui:assist', ui.assist ? 'Assist on' : 'Assist off', assistTip, ui.assist]];
  if (f.ask) {
    const x0 = f.facing === undefined && !f.panel ? 214 : 325, w = Math.floor((634 - x0) / 3), many = f.ask.buttons.length > 6;
    wrapText(f.ask.text, 634 - x0 - 6, 14).slice(0, many ? 1 : 2).forEach((l, i) => s.text(x0 + 2, py + 16 + i * 18, l, 14, STONE.gold, { bold: true }));
    f.ask.buttons.slice(0, many ? 9 : 6).forEach((c, i) => { const r = { x: x0 + (i % 3) * w, y: py + (many ? 42 : 64) + Math.floor(i / 3) * 32, w: w - 3, h: 29 }; commandButton(s, r, has(c.action) ? c.action : null, c, inside(r)); });
  } else if (f.commands) f.commands.slice(0, 12).forEach((c, i) => { const x0 = f.facing === undefined && !f.panel ? 214 : 325, w = Math.floor((634 - x0) / 3), r = { x: x0 + (i % 3) * w, y: py + 10 + Math.floor(i / 3) * 32, w: w - 3, h: 29 }; commandButton(s, r, has(c.action) ? c.action : null, c, inside(r)); });
  else buttons.forEach(([region, label, tip, on], i) => {
    const r = { x: 366 + (i % 2) * 134, y: py + 10 + Math.floor(i / 2) * 65, w: 130, h: 62 };
    stoneButton(s, r, region, label, tip, { hover: inside(r), on }); if (!region) s.region('ui:why', r.x, r.y, r.w, r.h, tip);
  });

  // --- a broad text of the title, over the pad and the buttons: a press anywhere on it takes it away
  if (f.notice?.wide) {
    const n = f.notice, r = { x: 8, y: py, w: 632, h: ph }, keys = n.keys ?? [], k = Math.min((r.w - 8) / n.w, (r.h - (keys.length ? 66 : 24)) / n.h);
    plate(s, r, '#000000', true); s.image(n.src, n.x, n.y, n.w, n.h, r.x + Math.floor((r.w - n.w * k) / 2), r.y + (keys.length ? 3 : 6), n.w * k, n.h * k);
    s.regions.splice(0, s.regions.length, ...s.regions.filter(q => q.y < py || q.x >= 640));
    keys.forEach((c, i) => {
      const q = { x: r.x + 6 + (i % 20) * 31, y: r.y + r.h - 60 + Math.floor(i / 20) * 29, w: 30, h: 27 }, act = has(c.action) ? c.action : null;
      plate(s, q, inside(q) && act ? '#62656d' : STONE.face); if (c.icon) s.icon(c.icon, q.x + 8, q.y + 7, 14, act ? STONE.gold : STONE.faint); else s.text(q.x + 15, q.y + 6, c.label, 14, act ? STONE.text : STONE.faint, { align: 'center' });
      if (act) s.region(regionOf(act), q.x, q.y, q.w, q.h, c.tip);
    });
    if (has(n.close)) { s.text(r.x + r.w / 2, r.y + r.h - 18, 'Press to go on (Return)', 12, STONE.dim, { align: 'center' }); s.region(regionOf(n.close), r.x, r.y, r.w, r.h); }
  }

  // --- the title's own message line
  if (H > 600) s.rect(0, 600, INV_W, 30, '#000000');
  const msg = ui.message; if (msg && H > 600) s.image(msg.src, msg.x, msg.y, msg.w, msg.h, 0, 603, INV_W, Math.round((msg.h * INV_W) / msg.w));

  s.scaleText(ui.textScale ?? 1);
  const p = ui.drag?.active ? ui.drag : hover, moving: ItemView | null = ui.drag?.active ? carried ?? held : held;
  const r0 = row as NonNullable<FrameView['panel']>['rows'][number] | null;
  if (r0 && p) { if (r0.icon) drawArt(s, r0.icon, { x: p.x - 16, y: p.y - 16, w: 32, h: 32 }); s.text(p.x + 20, p.y - 6, r0.label, 13, STONE.gold); }
  else if (moving && p) {
    if (moving.icon) drawArt(s, moving.icon, { x: p.x - moving.icon.w, y: p.y - moving.icon.h, w: moving.icon.w * 2, h: moving.icon.h * 2 }, 2);
    else { const t = wrapText(itemTitle(moving), 160, 13)[0]; s.text(p.x + 8, p.y - 6, t, 13, STONE.gold); }
  } else if (ui.tips !== false) drawTooltip(s, hover, ui.textScale ?? 1, 13);
  return s;
}
