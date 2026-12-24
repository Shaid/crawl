/**
 * The shared inventory (docs/remake-game-view-plan.md phase 1c): the dungeon view, the party, the shown character's portrait, body slots and pack on one screen, in the manner
 * of the early nineties' dungeon crawlers. `(sections of a GameView, UI state) -> Scene`. It knows no title: containers are laid out by `layout.kind` and slot `role`,
 * anything it does not know becomes a list row, and a part whose data is absent is not drawn.
 *
 * Every region is an action the title listed (`action:<id>`), a drag (its payload and the `drop:<id>` targets, two presses, `actions.ts` DragPlan) or presentation
 * (`ui:`), which never sends anything to the game.
 */
import type { CharView, ContainerView, GameView, ItemView, SlotView } from '../model';
import { dragPayload, parseDrag } from '../actions';
import { Scene, wrapText } from '../kit/scene';
import { cap, drawArt, drawTooltip, plate, STONE, stoneButton, type Rect } from '../kit/widgets';

export const INV_W = 960, INV_H = 630;
export type InventoryView = Pick<GameView, 'party' | 'items' | 'picture' | 'actions'>;
export interface InventoryUi {
  hover: { x: number; y: number } | null;
  /** a drag under way (`PointerCore.drag`) */
  drag?: { payload: string; x: number; y: number; active: boolean } | null;
  textScale?: number;
  assist?: boolean;
  /** the title's own message line: a rectangle of a picture the back end resolves, drawn along the bottom edge */
  message?: { src: string; x: number; y: number; w: number; h: number } | null;
  /** the map button: what a press does (null = it cannot be opened now) and the reason or hint shown for it; absent = the title has no map */
  map?: { region: string | null; tip: string } | null;
}

/** what an item is called on this screen: its name when the title gives one, else the word for its picture */
export const itemTitle = (i: ItemView) => i.name ?? (i.category ? cap(i.category) : 'Item');
/** the item's facts the title gives, one short line each */
export function itemFacts(i: ItemView, party: readonly CharView[] = []): string[] {
  const out: string[] = [];
  if (i.name && i.category) out.push(cap(i.category));
  if (i.count !== undefined) out.push(`Portions: ${i.count}`);
  if (i.charges !== undefined) out.push(`Charges: ${i.charges}`);
  if (i.weight !== undefined) out.push(`Weight: ${i.weight}`);
  if (i.cursed) out.push('Cursed');
  if (i.usableBy) { const n = i.usableBy.map(k => party.find(p => p.id === k)?.name).filter(Boolean); out.push(n.length === party.length ? 'Anyone can use it' : n.length ? `For ${n.join(', ')}` : 'Nobody can use it'); }
  return out;
}

const SLOT = 64;
/** the body's slots in human shape, by role: column (0 left, 1 middle, 2 right) and row */
const BODY: Record<string, [number, number]> = { head: [1, 0], 'hand.left': [0, 1], body: [1, 1], 'hand.right': [2, 1], legs: [1, 2], feet: [1, 3] };

export function composeInventory(v: InventoryView, ui: InventoryUi): Scene {
  const s = new Scene(INV_W, INV_H), hover = ui.hover, inside = (r: Rect) => !!hover && !ui.drag?.active && hover.x >= r.x && hover.y >= r.y && hover.x < r.x + r.w && hover.y < r.y + r.h;
  const items = v.items, me = v.party.members.find(m => m.id === v.party.selected) ?? null, held = items?.held ?? null;
  const has = (id: string | undefined): id is string => !!id && v.actions.some(a => a.id === id && !a.disabled);
  const from = ui.drag?.active ? parseDrag(ui.drag.payload) : null;
  /** a drag, or the item in hand, is over the rectangle */
  const over = (r: Rect) => { const p = ui.drag?.active ? ui.drag : held ? hover : null; return !!p && p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h; };
  let pointed: ItemView | null = null, carried: ItemView | null = null;
  s.rect(0, 0, INV_W, INV_H, STONE.back);

  /** one slot: its picture or silhouette, its press, its drag, its drop */
  const slot = (q: SlotView, r: Rect, max = 2) => {
    const it = q.item, act = has(q.on.primary) ? q.on.primary : null, hot = inside(r), aim = has(q.on.drop) && over(r);
    const gone = !!from && it?.ref === from.ref;
    plate(s, r, it || (act && !q.blocked) ? STONE.slot : STONE.slotOff, true);
    // large art (a suit of armour) may reach the frame, small art keeps a margin
    const art = it && !gone ? it.icon : q.empty, m = art && (art.w * max > r.w - 8 || art.h * max > r.h - 8) ? 1 : 4, inner = { x: r.x + m, y: r.y + m, w: r.w - 2 * m, h: r.h - 2 * m };
    if (it && !gone) { if (it.icon) drawArt(s, it.icon, inner, max); else s.text(r.x + r.w / 2, r.y + r.h / 2 - 7, itemTitle(it), 12, STONE.text, { align: 'center', w: r.w - 8 }); }
    else if (q.empty) drawArt(s, q.empty, inner, max);
    if (it && gone) carried = it;
    if (q.open) s.rect(r.x, r.y, r.w, r.h, undefined, STONE.gold, 3);
    else if (aim || (hot && act)) s.rect(r.x, r.y, r.w, r.h, undefined, aim ? STONE.gold : STONE.text, 2);
    if (hot && it) pointed = it;
    const what = [q.label ? cap(q.label) : '', it ? itemTitle(it) : ''].filter(Boolean).join(': '), tip = [what, q.blocked].filter(Boolean).join('. ') || undefined;
    if (act) s.region(`action:${act}`, r.x, r.y, r.w, r.h, tip, it && has(q.on.take) ? dragPayload(q.on.take, it.ref) : undefined);
    if (has(q.on.drop)) s.region(`drop:${q.on.drop}`, r.x, r.y, r.w, r.h);
  };

  // --- left: the dungeon view, live and clickable as the title has it
  const view: Rect = { x: 8, y: 8, w: 424, h: 288 };
  plate(s, view, '#000000', true, 4);
  const pic = v.picture;
  if (pic) {
    const k = Math.min((view.w - 8) / pic.w, (view.h - 8) / pic.h), x0 = view.x + 4 + (view.w - 8 - pic.w * k) / 2, y0 = view.y + 4 + (view.h - 8 - pic.h * k) / 2;
    s.image(pic.src, pic.x, pic.y, pic.w, pic.h, x0, y0, Math.round(pic.w * k), Math.round(pic.h * k));
    for (const z of [...pic.zones].reverse()) {   // the list is front-most first, a scene's later region wins
      const r = { x: x0 + z.x * k, y: y0 + z.y * k, w: z.w * k, h: z.h * k };
      if (!has(z.action)) continue;
      s.region(`action:${z.action}`, r.x, r.y, r.w, r.h, z.tip ? cap(z.tip) : undefined); s.region(`drop:${z.action}`, r.x, r.y, r.w, r.h);
    }
  }

  // --- the party: a press shows that member; an item dropped on a face goes along in the hand
  const n = Math.max(1, v.party.members.length), cw = Math.floor((424 - (n - 1) * 8) / n);
  v.party.members.forEach((m, i) => {
    const r = { x: 8 + i * (cw + 8), y: 304, w: cw, h: 108 }, mine = m.id === me?.id, act = has(m.select) ? m.select : null;
    plate(s, r, mine ? '#62656d' : inside(r) && act ? '#585b62' : STONE.face);
    const pr = { x: r.x + (r.w - 72) / 2, y: r.y + 8, w: 72, h: 54 };
    if (m.portrait) drawArt(s, m.portrait, pr, 2);
    if (!m.alive) { s.rect(pr.x + 4, pr.y + 3, 64, 48, '#000000aa'); s.text(r.x + r.w / 2, pr.y + 20, 'dead', 14, STONE.bad, { align: 'center', bold: true }); }
    s.text(r.x + r.w / 2, r.y + 68, m.name, 14, mine ? STONE.gold : STONE.text, { align: 'center', bold: true, w: r.w - 8 });
    if (m.hp.max) gauge(s, { x: r.x + 10, y: r.y + 88, w: r.w - 20, h: 10 }, m.hp.cur, m.hp.max, STONE.hp);
    if (mine) s.rect(r.x, r.y, r.w, r.h, undefined, STONE.gold, 2);
    if (act) { s.region(`action:${act}`, r.x, r.y, r.w, r.h, `Show ${m.name}`); s.region(`drop:${act}`, r.x, r.y, r.w, r.h); }
  });

  // --- right: the character
  const page: Rect = { x: 440, y: 8, w: 512, h: 584 };
  plate(s, page);
  const box = (id: string) => items?.containers.find(c => c.id === id || c.layout.kind === id) ?? null;
  const known = new Set<ContainerView>(), take = (c: ContainerView | null) => { if (c) known.add(c); return c; };
  const book = items?.containers.flatMap(c => c.slots).find(q => q.role === 'book') ?? null, mouth = items?.containers.flatMap(c => c.slots).find(q => q.role === 'mouth') ?? null;
  if (me) {
    const pr = { x: 454, y: 20, w: 104, h: 80 };
    plate(s, pr, '#000000', true); if (me.portrait) drawArt(s, me.portrait, { x: pr.x + 4, y: pr.y + 4, w: 96, h: 72 }, 3);
    // the portrait is the mouth: food and drink are given to the face
    if (mouth && has(mouth.on.primary)) {
      if (over(pr)) s.rect(pr.x, pr.y, pr.w, pr.h, undefined, STONE.gold, 3);
      if (held || ui.drag?.active) { s.rect(pr.x + 4, pr.y + 58, pr.w - 8, 18, '#000000b0'); s.text(pr.x + pr.w / 2, pr.y + 60, cap(mouth.label ?? 'eat'), 13, STONE.gold, { align: 'center', w: pr.w - 8 }); }
      s.region(`action:${mouth.on.primary}`, pr.x, pr.y, pr.w, pr.h, `${cap(mouth.label ?? 'eat')}: put food or drink on the portrait`); s.region(`drop:${mouth.on.primary}`, pr.x, pr.y, pr.w, pr.h);
    }
    s.text(572, 22, me.name, 20, STONE.gold, { bold: true, w: 240 });
    s.text(572, 48, [me.race?.text, me.cls.text].filter(Boolean).join(' '), 14, STONE.text, { w: 200 });
    s.text(572, 68, `Level ${me.level}`, 14, STONE.text);
    if (me.xp !== undefined) s.text(572, 86, `Experience ${me.xp}`, 14, STONE.dim, { w: 220 });
    if (typeof me.ac === 'number') { plate(s, { x: 868, y: 20, w: 70, h: 56 }, STONE.slot, true); s.text(903, 27, 'Armour', 12, STONE.dim, { align: 'center' }); s.text(903, 46, String(me.ac), 20, STONE.text, { align: 'center', bold: true }); }
  }

  // the body, on the left of the page
  const doll = take(box('doll')), bx = 454, by = 112, step = SLOT + 5;
  if (doll) {
    const loose: SlotView[] = [];
    for (const q of doll.slots) {
      const at = q.role ? BODY[q.role] : undefined;
      if (at) slot(q, { x: bx + at[0] * (step + 2), y: by + at[1] * step, w: SLOT + 2, h: SLOT }); else loose.push(q);
    }
    loose.forEach((q, i) => slot(q, { x: bx + (i % 3) * (step + 2), y: by + (4 + Math.floor(i / 3)) * step, w: SLOT + 2, h: SLOT }));
    if (has(doll.flip)) {
      // the page button sits in the free corner under the left hand
      const r = { x: bx, y: by + 3 * step, w: SLOT + 2, h: SLOT }, p = (doll.layout.page ?? 0) + 1, of = doll.layout.pages;
      plate(s, r, inside(r) ? '#62656d' : STONE.face); s.text(r.x + r.w / 2, r.y + 12, 'Next', 14, STONE.text, { align: 'center', bold: true }); s.text(r.x + r.w / 2, r.y + 32, of ? `${p} of ${of}` : 'page', 13, STONE.dim, { align: 'center' });
      s.region(`action:${doll.flip}`, r.x, r.y, r.w, r.h, 'What is worn is on several pages: show the next one');
    }
    if (doll.label) s.text(bx, by + 6, doll.label, 13, STONE.gold, { bold: true, w: SLOT + 4 });
  }

  // vitals, statistics and the mouth, on the right of the page
  const cx = 684, cw2 = 254;
  if (me) {
    let y = 116;
    for (const [q, color] of [[me.hp, STONE.hp], ...me.gauges.map(g => [g, g.key === 'food' ? STONE.food : g.key === 'energy' ? STONE.energy : '#4a86d9'] as const)] as const) {
      s.text(cx, y, cap(q.label), 13, STONE.dim); if (!q.coarse) s.text(cx + cw2, y, q.max !== undefined ? `${q.cur} / ${q.max}` : String(q.cur), 14, STONE.text, { align: 'right', bold: true });
      if (q.max) gauge(s, { x: cx, y: y + 17, w: cw2, h: 11 }, q.cur, q.max, color);
      y += 36;
    }
    y += 2;
    me.stats.forEach((q, i) => {
      const yy = y + i * 19;
      s.text(cx, yy, q.label, 14, STONE.dim); s.text(cx + 170, yy, q.max !== undefined && q.max !== q.cur ? `${q.cur} (${q.max})` : String(q.cur), 14, q.shift === 'low' ? STONE.bad : q.shift === 'high' ? STONE.good : STONE.text, { align: 'right', bold: true });
    });
    const words = me.conditions.map(c => cap(c.label)).join(', ');
    wrapText(words || 'In good health', cw2 - 4, 13).slice(0, 2).forEach((l, i) => s.text(cx, y + me.stats.length * 19 + 6 + i * 17, l, 13, words ? STONE.bad : STONE.faint));
  }
  if (book) {
    const r = { x: cx + 178, y: 238, w: 76, h: 64 }, act = has(book.on.primary) ? book.on.primary : null;
    plate(s, r, inside(r) && act ? '#62656d' : STONE.face);
    if (book.empty) drawArt(s, book.empty, r, 2); else s.icon('tome', r.x + 20, r.y + 12, 36, act ? STONE.gold : STONE.faint);
    if (act) { if (over(r)) s.rect(r.x, r.y, r.w, r.h, undefined, STONE.gold, 3); s.region(`action:${act}`, r.x, r.y, r.w, r.h, `${cap(book.label ?? 'spell book')}: open it, or put a spell page here to learn it`); s.region(`drop:${act}`, r.x, r.y, r.w, r.h); }
  }

  // the containers carried, then what the open one holds
  const bags = take(items?.containers.find(c => c.id === 'bags') ?? null);
  if (bags) {
    s.text(454, 396, bags.label ?? 'Carried', 13, STONE.gold, { bold: true });
    let bxx = 454;
    for (const q of bags.slots) { const w = q.role === 'chest' ? 122 : SLOT; slot(q, { x: bxx, y: 412, w, h: 60 }); bxx += w + 7; }
  }
  const grid = take(box('grid')), gy = 478;
  if (grid) {
    const cols = grid.layout.cols ?? 8, w = Math.floor(488 / cols);
    if (grid.label) s.text(940, 396, grid.label, 13, STONE.dim, { align: 'right' });
    grid.slots.forEach((q, i) => slot(q, { x: 452 + (i % cols) * w, y: gy + Math.floor(i / cols) * 55, w: w - 3, h: 53 }));
  } else if (bags) {
    plate(s, { x: 452, y: gy, w: 488, h: 108 }, STONE.slotOff, true); s.text(696, gy + 46, 'Press a container to see what is in it', 14, STONE.faint, { align: 'center' });
  }
  // containers of a kind this screen has no place for: rows, so nothing a title offers is lost
  const rest = (items?.containers ?? []).filter(c => !known.has(c)).flatMap(c => c.slots).filter(q => q.role !== 'book' && q.role !== 'mouth');
  rest.slice(0, 8).forEach((q, i) => {
    const r = { x: 454, y: 112 + i * 34, w: 220, h: 30 };
    if (doll) return;
    plate(s, r, STONE.slot, true); s.text(r.x + 8, r.y + 8, [q.label, q.item ? itemTitle(q.item) : '-'].filter(Boolean).join(': '), 14, q.item ? STONE.text : STONE.faint, { w: r.w - 16 });
    if (has(q.on.primary)) s.region(`action:${q.on.primary}`, r.x, r.y, r.w, r.h, q.blocked, q.item && has(q.on.take) ? dragPayload(q.on.take, q.item.ref) : undefined);
    if (has(q.on.drop)) s.region(`drop:${q.on.drop}`, r.x, r.y, r.w, r.h);
  });

  // --- left, below: the item in hand or under the pointer, and the way out
  const info: Rect = { x: 8, y: 420, w: 424, h: 122 }, shown: ItemView | null = held ?? carried ?? pointed;
  plate(s, info);
  const ib = { x: info.x + 12, y: info.y + 13, w: 96, h: 96 };
  plate(s, ib, STONE.slot, true);
  if (shown?.icon) drawArt(s, shown.icon, { x: ib.x + 6, y: ib.y + 6, w: 84, h: 84 }, 3);
  const tx = info.x + 122, tw = info.w - 134;
  s.text(tx, info.y + 13, held || carried ? 'In hand' : shown ? 'Here' : 'Your hand is empty', 13, STONE.dim);
  if (shown) {
    s.text(tx, info.y + 32, itemTitle(shown), 17, STONE.gold, { bold: true, w: tw });
    const facts = itemFacts(shown, v.party.members);
    (facts.length ? facts : held ? ['Press a slot to put it there'] : []).slice(0, 4).forEach((l, i) => s.text(tx, info.y + 55 + i * 16, l, 13, STONE.text, { w: tw }));
  } else wrapText('Press an item to take it, then a slot to put it there, or drag it across.', tw, 13).forEach((l, i) => s.text(tx, info.y + 34 + i * 17, l, 13, STONE.text));
  const close = has(items?.close) ? `action:${items!.close}` : null, assistTip = ui.assist ? 'Assist shows what the original game hides, such as weights and who can use an item. Press to hide it.' : 'The screen shows what the original game shows. Press to also show what it hides, such as weights and who can use an item.';
  const buttons: [string | null, string, string, boolean?][] = [[close, 'Back', 'Back to the dungeon (right button)'], ...(ui.map ? [[ui.map.region, 'Map', ui.map.tip] as [string | null, string, string]] : []),
    ['ui:original', 'Original', 'Show the original screen (F9)'], ['ui:assist', ui.assist ? 'Assist on' : 'Assist off', assistTip, ui.assist]];
  const bw = Math.floor((424 - (buttons.length - 1) * 8) / buttons.length);
  buttons.forEach(([region, label, tip, on], i) => {
    const r = { x: 8 + i * (bw + 8), y: 550, w: bw, h: 42 };
    stoneButton(s, r, region, label, tip, { hover: inside(r), on });
    if (!region) s.region('ui:why', r.x, r.y, r.w, r.h, tip);   // greyed: a press does nothing, the tooltip says why
  });

  // --- the title's own message line
  s.rect(0, 600, INV_W, 30, '#000000');
  const msg = ui.message; if (msg) s.image(msg.src, msg.x, msg.y, msg.w, msg.h, 0, 603, INV_W, Math.round((msg.h * INV_W) / msg.w));

  s.scaleText(ui.textScale ?? 1);
  const drag = ui.drag;
  // the item in hand (or dragged) is at the pointer
  const at = drag?.active ? drag : hover, moving: ItemView | null = drag?.active ? carried ?? held : held;
  if (moving?.icon && at) drawArt(s, moving.icon, { x: at.x - moving.icon.w, y: at.y - moving.icon.h, w: moving.icon.w * 2, h: moving.icon.h * 2 }, 2);
  if (!drag?.active && !held) drawTooltip(s, hover, ui.textScale ?? 1, 13);
  return s;
}

function gauge(s: Scene, r: Rect, cur: number, max: number, color: string) {
  s.rect(r.x, r.y, r.w, r.h, '#141416', STONE.dark);
  const f = Math.max(0, Math.min(1, cur / max)); if (f <= 0) return;
  const w = Math.max(1, Math.round((r.w - 2) * f)); s.rect(r.x + 1, r.y + 1, w, r.h - 2, color); s.rect(r.x + 1, r.y + 1, w, 2, '#ffffff40');
}
