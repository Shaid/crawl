/**
 * The party as small cards, for a title whose members have no hands to show: up to eight, two in a row, at the same place on every screen that uses them (`frame-eob.ts`,
 * `sheet.ts`), so the party does not jump when a screen opens. A card is one press (`CharView.select`) and may be a drop target. Also the small command button both share.
 */
import type { CharView, FrameButton, PartyView } from '../model';
import { regionOf } from '../actions';
import type { IconId } from '../kit/icons';
import type { Scene } from '../kit/scene';
import { drawArt, plate, STONE, stoneGauge, type Rect } from '../kit/widgets';

export const CARDS_X = 648, COMPACT = { w: 148, h: 92, gapX: 8, gapY: 6 };
export const isCompact = (members: readonly CharView[]) => members.length > 0 && !members.some(m => m.hands);
/** where the space under `rows` rows of cards begins */
export const compactEnd = (rows: number) => 8 + Math.max(1, rows) * (COMPACT.h + COMPACT.gapY);
/** the members two in a row, in their order */
export const pairs = (members: readonly CharView[]): number[][] => { const out: number[][] = []; [...members].sort((a, b) => a.pos - b.pos).forEach((m, i) => { if (i % 2) out[out.length - 1].push(m.id); else out.push([m.id]); }); return out; };

export interface CardsUi { hover: { x: number; y: number } | null; drag?: { x: number; y: number; active: boolean } | null }
/** draw the cards; returns where the space under them begins */
export function drawCompactCards(s: Scene, party: PartyView, rows: number[][], has: (id: string | undefined) => id is string, ui: CardsUi): number {
  const at = (p: { x: number; y: number } | null | undefined, r: Rect) => !!p && p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;
  rows.forEach((row, y) => row.forEach((id, x) => {
    const m = party.members.find(q => q.id === id); if (!m) return;
    const r = { x: CARDS_X + x * (COMPACT.w + COMPACT.gapX), y: 8 + y * (COMPACT.h + COMPACT.gapY), w: COMPACT.w, h: COMPACT.h }, mine = party.selected === m.id, act = has(m.select) ? m.select : null, hot = !!act && !ui.drag?.active && at(ui.hover, r);
    plate(s, r, mine ? '#5a5d66' : STONE.face);
    s.rect(r.x + 4, r.y + 4, r.w - 8, 18, STONE.slot, STONE.dark);
    s.text(r.x + 8, r.y + 6, `${m.pos + 1} ${m.name}`, 13, mine ? STONE.gold : m.alive ? STONE.text : STONE.faint, { bold: true, w: r.w - 16 });
    const e = { x: r.x + 6, y: r.y + 27, w: 42, h: 42 }; plate(s, e, STONE.slot, true);
    if (m.portrait) drawArt(s, m.portrait, e, 1); else s.icon((m.emblem ?? 'person') as IconId, e.x + 7, e.y + 7, 28, m.alive ? STONE.gold : STONE.faint);
    const tx = r.x + 54, tw = r.w - 60, bar = (g: { label: string; cur: number; max?: number; pct?: boolean }, yy: number, color: string) => {
      s.text(tx, yy, g.label, 11, STONE.dim); s.text(tx + tw, yy, g.pct ? `${g.cur}%` : g.max !== undefined ? `${g.cur}/${g.max}` : String(g.cur), 11, STONE.text, { align: 'right' });
      if (g.max) stoneGauge(s, { x: tx, y: yy + 12, w: tw, h: 6 }, g.cur, g.max, color);
    };
    s.text(tx, r.y + 24, `L${m.level} ${m.cls.text ?? ''}`, 11, STONE.dim, { w: tw });
    bar(m.hp, r.y + 39, m.hp.max && m.hp.cur * 4 <= m.hp.max ? STONE.hp : STONE.food);
    if (m.gauges[0]) bar(m.gauges[0], r.y + 58, '#4a86d9');
    const words = m.conditions.map(c => c.label).join(', ');
    s.text(r.x + 7, r.y + 78, words || (typeof m.ac === 'number' ? `AC ${m.ac}` : ''), 11, words ? STONE.bad : STONE.faint, { w: r.w - 14 });
    if (m.note) { const w = m.note.length * 7 + 10; s.rect(r.x + r.w - w - 5, r.y + 76, w, 13, STONE.gold); s.text(r.x + r.w - 5 - w / 2, r.y + 77, m.note, 11, '#17181b', { align: 'center', bold: true }); }
    (m.badges ?? []).slice(0, 4).forEach((b, i, all) => { if (b.icon) drawArt(s, b.icon, { x: r.x + r.w - 6 - (all.length - i) * 18, y: r.y + 74, w: 16, h: 16 }, 2); });
    if (m.asked) s.rect(r.x, r.y, r.w, r.h, undefined, m.on ? STONE.gold : STONE.good, 3); else if (mine) s.rect(r.x, r.y, r.w, r.h, undefined, STONE.gold, 2); else if (hot) s.rect(r.x, r.y, r.w, r.h, undefined, STONE.text, 2);
    if (m.drop) { if (ui.drag?.active) s.rect(r.x, r.y, r.w, r.h, undefined, at(ui.drag, r) ? STONE.gold : STONE.light, at(ui.drag, r) ? 3 : 2); s.region(`drop:${m.drop}`, r.x, r.y, r.w, r.h); }
    s.region(act ? regionOf(act) : 'ui:member', r.x, r.y, r.w, r.h, m.tip);
  }));
  return compactEnd(rows.length);
}

/** a small button with an icon, a word and the title's key; greyed and without a press when `action` is null */
export function commandButton(s: Scene, r: Rect, action: string | null, b: FrameButton, hover: boolean) {
  plate(s, r, (hover || b.on) && action ? '#62656d' : STONE.face); if (b.on && action) s.rect(r.x, r.y, r.w, r.h, undefined, STONE.gold, 2);
  const small = r.w < 110, size = small ? 11 : 13, ink = action ? STONE.text : STONE.faint; let x = r.x + 6;
  if (b.icon) { const q = small ? 15 : 20; s.icon(b.icon as IconId, x - 1, r.y + (r.h - q) / 2, q, action ? STONE.gold : STONE.faint); x += q + 2; }
  const hint = small ? '' : b.hint ?? '';
  s.text(x, r.y + (r.h - size) / 2, b.label, size, ink, { w: r.x + r.w - x - (hint ? hint.length * 7 + 10 : 3) });
  if (hint) s.text(r.x + r.w - 7, r.y + (r.h - 11) / 2, hint, 11, action ? STONE.dim : STONE.faint, { align: 'right' });
  if (action) s.region(regionOf(action), r.x, r.y, r.w, r.h, b.tip ?? (b.hint ? `${b.label} (${b.hint})` : b.label));
}
