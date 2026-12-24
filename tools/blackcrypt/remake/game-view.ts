/**
 * Black Crypt's adapter to the common game view (docs/remake-game-view-plan.md; model `tools/remake-ui/model.ts`): `BcEngine.view()` and the input model `BcUi` in, party,
 * items, map and actions out. View and input only: no rule, no random number, no state and no save byte is touched here.
 *
 * Actions: one per region of the list the game tests a press against right now, named by screen mode, region id and button (`bc.r2.1e.left`), plus the game's own keys and
 * the press on empty space. `perform` hands the region to `BcUi.press`, which runs the harness-verified dispatcher exactly as a mouse press there does; the held whitelist,
 * busy hands, dead characters and the key gate stay the game's.
 *
 * What the original shows, and what is therefore in the model without assist (texts and thresholds: the character sheet +0x154C2, code): class, level, experience, hit
 * points as numbers, the five statistics, the status words; energy and food + water as bars only (`coarse`); armour class on the strip. An item is a picture; its name is
 * printed only when it comes into the hand (+0x4130, code: the name reference +2, 0xFFFF = none), so only the held item carries one. Weights, charges, portions, who can use an
 * item and the names of items not in hand are assist. Which of this the game's own page shows was read from the code, not harnessed.
 *
 * The map: cell bits 20-27 as recorded (game-rules 22). The game opens its overview only under Wizard Sight, so the cells are in the model only then, or with assist on.
 */
import { GAME_VIEW_VERSION, type CharView, type ContainerView, type FrameView, type GameView, type GameViewSource, type HandView, type ItemsView, type ItemView, type MapCell, type MapKnowledge, type MapView, type PartyView, type PictureView, type SlotView, type UiAction, type WaitView, type ArtRef } from '../../remake-ui/model';
import { actionById } from '../../remake-ui/actions';
import { WALKED_EMPTY, WALKED_RULE, type WalkedMap } from '../../remake-ui/assist-map';
import { BcEngine, bcItemInfo, bcMap, type BcItemInfo, type BcState, type BcView } from './engine';
import { VIEWPORT, type BcUi, type DrawnHotspot, type UiOut } from './ui';
import { AMIGA_RAW } from '../rules-input';
import { SLOT_CLASS } from '../rules-inventory';
import { revealAround } from '../rules-automap';
import { A4Mem } from '../rules-spell';
import { CELL } from '../rules-spell9';
import { iconFrame, tile as portraitTile } from './panel';
import type { AdvUiWithInv } from './panel-screens';
import { textAt, type MessageText } from './messages';

/** what the adapter reads from the user's generated assets; everything optional (no art = labels only) */
export interface BcArt {
  ui?: AdvUiWithInv | null;
  /** the auto-map tile atlas is loaded */
  automap?: boolean;
  /** S_1 strings by offset (`messages.json`) */
  texts?: MessageText | null;
  /** spell names by index (`rules-tables.json`) */
  spellNames?: readonly string[];
  /** item names by gfx number (`item-names.json`), used for the references the string export does not cover */
  itemNames?: Readonly<Record<number, readonly string[]>>;
}
export interface BcSourceOptions {
  state(): BcState;
  ui: BcUi;
  drawn(): readonly DrawnHotspot[];
  /** plays what the dispatcher asked for: the same function the original surface's clicks use */
  send(o: UiOut): void;
  /** true while the original surface drops input (an animation the game is inside of) */
  busy?(): boolean;
  /** a full screen of the title that is up outside the engine's view (menus, intro, ending) */
  screen?(): string | null;
  assist: boolean;
  /** the squares walked with assist on (kept by the remake, outside the engine) */
  walked?: WalkedMap | null;
  art?: BcArt | null;
}
export interface BcExtras {
  /** the character who does (and pays for) world actions, A4+0x1A24 */
  active: number;
  mode: number; compass: boolean; wizSight: number; light: number; resting: boolean;
  /** the memorised spells per character in line order, null = an empty line */
  memorised: (number | null)[][];
  /** the status-icon mask per character (+0xFD40) */
  status: number[];
}
type BcInput = { region: number | null; button: 'left' | 'right'; x?: number } | { key: string } | { at: { x: number; y: number }; button: 'left' };

const CLASS_LABEL = ['Fighter', 'Cleric', 'Magic User', 'Druid'];
const STAT = [['str', 'Strength'], ['wis', 'Wisdom'], ['int', 'Intelligence'], ['con', 'Constitution'], ['dex', 'Dexterity']] as const;
/** remake words for what an item's picture shows, by record class +5 */
const CATEGORY: Record<number, string> = {
  0x01: 'weapon', 0x02: 'weapon', 0x04: 'scroll', 0x05: 'drink', 0x06: 'key', 0x07: 'helmet', 0x08: 'shield', 0x09: 'body armour', 0x0a: 'leg armour', 0x0b: 'boots', 0x0c: 'spell page', 0x0e: 'food',
  0x13: 'container', 0x15: 'ring', 0x18: 'scroll', 0x19: 'belt', 0x1a: 'amulet', 0x1b: 'shirt', 0x1c: 'trousers', 0x23: 'chest', 0x24: 'bow', 0x25: 'arrow', 0x29: 'magic item', 0x2a: 'bracers', 0x2c: 'statue', 0x2d: 'crown', 0x30: 'tablet',
};
const PAGE_LABEL = ['Armour', 'Clothing', 'Jewels'];
/** the six boxes of an equipment page: role by screen position (regions 0xA..0xF) and the label per page */
const BOX_ROLE = ['feet', 'legs', 'hand.right', 'hand.left', 'head', 'body'];
const BOX_LABEL = [
  ['feet', 'legs', 'right hand', 'left hand', 'head', 'body'],
  ['', 'legs', 'right wrist', 'left wrist', '', 'body'],
  ['', 'waist', 'right finger', 'left finger', 'crown', 'neck'],
];
/** the five container boxes (+0x12128): the wide fifth one takes chests (gfx 0x1A / 0xAA) and nothing else does */
const BAG_LABEL = ['container 1', 'container 2', 'container 3', 'container 4', 'chest'];
/** S_1 offset of the item-name block (a name reference with bit 15 clear counts from here) */
const ITEM_NAMES = 0x1c4e2;
/** the spell whose name the closed map mentions (spell table index) */
const SIGHT_SPELL = 12;
/** region 0x41-0x44: icons 9 columns apart; icon 4 opens the overview (`BcUi` statusIcon) */
const SIGHT_ICON_X = 3 * 9 + 4;

/** the arrow highlights +0x23230(n) by number (rules-input KEY_ACTIONS) */
const FLASH = ['forward', 'right', 'back', 'left', 'turnLeft', 'turnRight'] as const;
/** the part of the right stone panel a plaque's text is written on (`messages.ts` plaqueOps) */
const PLAQUE_BOX = { x: 217, y: 28, w: 92, h: 52 };

/** auto-map tile -> what it is, for the renderer without art and for the tooltip (rules-automap.ts header) */
const TILE: Record<number, [MapCell['kind'], string]> = {
  0: ['wall', 'wall'], 1: ['stairs', 'stairs up'], 2: ['stairs', 'stairs down'], 3: ['door', 'open door'], 4: ['door', 'closed door'], 5: ['door', 'open door'], 6: ['door', 'closed door'], 7: ['feature', 'pillar'], 8: ['feature', 'pit'],
  9: ['feature', 'teleporter'], 0x0a: ['feature', 'magic field'], 0x0b: ['feature', 'glyph'], 0x0c: ['feature', 'fountain'], 0x0d: ['feature', 'floor plate'], 0x0e: ['feature', 'trap'], 0x0f: ['floor', 'floor'], 0x10: ['dark', 'darkness'],
  0x15: ['wall', 'false wall'], 0x16: ['feature', 'spinner'], 0x17: ['feature', 'panel'],
};

const words = (s: string) => s.toLowerCase().replace(/(^|[\s(-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
const codeOf = (raw: number) => Object.keys(AMIGA_RAW).find(k => AMIGA_RAW[k] === raw) ?? null;

/** the game's memory with writes kept aside: a verified routine can be asked for its answer without changing the game */
class Aside extends A4Mem {
  private readonly under: A4Mem;
  constructor(under: A4Mem) { super(); this.under = under; }
  override b(o: number): number { return this.m.get(o) ?? this.under.b(o); }
}
/** the auto-map tile the game's own reveal (+0x382A) would give the square now, as if the party stood there under Wizard Sight; the game's memory is not written */
export function tileNow(a: A4Mem, x: number, y: number): number {
  const m = new Aside(a); m.setW(0x1e2a, 1); m.setW(0x1742, x); m.setW(0x1740, y); revealAround(m);
  return (m.w(CELL(x, y)) >> 4) & 0xff;
}

export class BcGameSource implements GameViewSource<BcExtras> {
  readonly version = GAME_VIEW_VERSION;
  /** the assist switch may be flipped while the source lives */
  assist: boolean;
  art: BcArt | null;
  private readonly o: BcSourceOptions;
  constructor(o: BcSourceOptions) { this.o = o; this.assist = o.assist; this.art = o.art ?? null; }

  /** within `during`: the engine view of the frame being drawn and the action list for it (both are asked for many times while a screen is composed) */
  private cached: { v: BcView; actions: UiAction[] | null } | null = null;
  /** run `f` with the engine view `v` the shell already has; the state must not change meanwhile (engine ticks never run inside a frame) */
  during<T>(v: BcView, f: () => T): T { const was = this.cached; this.cached = { v, actions: null }; try { return f(); } finally { this.cached = was; } }
  private v(): BcView { return this.cached?.v ?? BcEngine.view(this.o.state()); }
  /** the view and the input state words brought in step with it, as every press of the original does first */
  private synced(): BcView { const v = this.v(); this.o.ui.sync(v); return v; }
  busy(): boolean { return this.o.busy?.() ?? false; }
  /** the panel regions are known (the asset pipeline has run): without them there is nothing to press, and a shared screen stays off */
  get ready(): boolean { return this.o.ui.hasRegions; }

  party(): PartyView {
    const v = this.synced(), st = this.o.ui.st;
    const members = v.party.map((p, k): CharView => {
      const conditions: CharView['conditions'] = [];
      const cond = (on: boolean, key: string) => { if (on) conditions.push({ key, label: key }); };
      cond(!p.alive, 'dead');
      if (p.alive) { cond(p.poison !== 0, 'poisoned'); cond(p.disease !== 0, 'diseased'); cond(p.energy < 1000, 'tired'); cond(p.food < 2000, 'hungry'); cond(p.water < 2000, 'thirsty'); }
      const gauges: CharView['gauges'] = [{ key: 'energy', label: 'energy', cur: Math.trunc(p.energy / 100), max: 100, coarse: true }, { key: 'food', label: 'food and water', cur: Math.trunc((p.food + p.water) / 100), max: 100, coarse: true }];
      const select = st.mode === 2 ? (p.alive && k !== st.cur ? this.id(2, k, 'left') : undefined) : p.alive ? `bc.char.${k}` : undefined;
      return {
        id: k, pos: v.order.indexOf(k), name: p.name, cls: { id: p.cls, text: CLASS_LABEL[p.cls] ?? null }, level: p.level, xp: p.xp,
        hp: { key: 'hp', label: 'hit points', cur: p.hp, max: p.maxHp }, gauges,
        // the sheet colours a statistic that is under or over its maximum (+0x15970, +0x15986: the same index of both rows) and does not print the maximum
        stats: STAT.map(([key, label], i) => ({ key, label, cur: p.stats[i], ...(this.assist ? { max: p.statsMax[i] } : {}), ...(p.stats[i] < p.statsMax[i] ? { shift: 'low' as const } : p.stats[i] > p.statsMax[i] ? { shift: 'high' as const } : {}) })),
        ac: p.ac, conditions, alive: p.alive, able: p.alive && v.held === 0,
        portrait: { atlas: 'portraits', frame: portraitTile(p.portrait), w: 30, h: 24 },   // the last two columns are the strip's own border line
        hands: [0, 1].map(h => this.hand(v, k, h)),
        ...(st.mode === 1 ? this.onStrip(v, k) : {}),
        ...(select && this.has(select) ? { select } : {}),
        ...(this.assist ? { extras: { weight: p.weight, food: p.food, water: p.water, energy: p.energy } } : {}),
      };
    });
    return { members, selected: st.mode === 2 || st.mode === 3 ? st.cur : null };
  }

  /** a hand as the adventure screen's strip has it: its box (0x14 + 10 position + hand: swaps with the item in hand) and the weapon box (0x3C + position). The box's
   *  buttons are not the hands (`+0x13768`, `+0x12BE0`, harness, game-rules 20.6): left = attack, with the right hand (+0x1A) first and then, the Fighter only, the left; right = the magic of the weapon in the right hand */
  private hand(v: BcView, k: number, h: number): HandView {
    const p = v.party[k], busy = (p.busy & (2 - h)) !== 0 || v.held > 0, out: HandView = { slot: h ? 'p0.s2' : 'p0.s3', busy };
    if (this.o.ui.st.mode !== 1 || !p.alive) return out;
    const pos = v.order.indexOf(k), it = this.item(p.hands[h], false), drop = this.id(1, 0x14 + 10 * pos + h, 'left'), use = this.id(1, 0x3c + pos, 'left'), power = this.id(1, 0x3c + pos, 'right'), ok = this.has(drop);
    out.item = it; out.on = { ...(ok ? { drop } : {}), ...(ok && it && !busy && v.cursor === 0 ? { take: drop } : {}), ...(this.has(use) ? { use } : {}), ...(h && this.has(power) ? { power } : {}) };
    if (this.art?.ui) out.empty = { atlas: 'items', frame: 'item175', w: 24, h: 24 };
    if (p.hits[h]) out.hit = p.hits[h];
    return out;
  }
  /** the rest of a character's part of the strip: who acts (0x0F-0x12), the name bar (0x0A-0x0D), the hurt display, the status icons (0x41-0x44) */
  private onStrip(v: BcView, k: number): Partial<CharView> {
    const p = v.party[k], pos = v.order.indexOf(k), ui = this.art?.ui, move = this.id(1, 0x0a + pos, 'left'), activate = this.id(1, 0x0f + pos, 'left'), sight = `bc.sight.${k}`;
    const face = p.hurt ? ui?.faces[p.hurtKind & 7] : undefined;
    return {
      active: this.o.ui.st.active === k, ...(this.has(activate) && p.alive ? { activate } : {}), ...(this.has(move) ? { move } : {}), ...(this.o.ui.pendingReorder === pos ? { moving: true } : {}),
      ...(p.alive && p.hurt ? { hurt: { amount: p.hurtDmg, ...(face ? { art: { atlas: 'ui', frame: face, w: 30, h: 24 } } : {}) } } : {}),
      badges: !p.alive ? [] : [0, 1, 2, 3, 4, 5].filter(i => p.status & (1 << i)).map(i => ({ key: `s${i}`, label: i === 3 ? 'Magical sight: open the map' : 'A spell is at work', ...(ui?.status.icons[i] ? { icon: { atlas: 'ui', frame: ui.status.icons[i], w: 9, h: 8 } } : {}), ...(i === 3 && this.has(sight) ? { action: sight } : {}) })),
    };
  }

  /** an item as the game shows it: its picture; its name when it is in hand; the rest with assist */
  private item(id: number, held: boolean): ItemView | null {
    const i = bcItemInfo(this.o.state(), id); if (!i) return null;
    const ui = this.art?.ui;
    const out: ItemView = { ref: `obj:${id}`, kind: i.cls, name: held || this.assist ? this.itemName(i) : null };
    if (CATEGORY[i.cls]) out.category = CATEGORY[i.cls];
    if (ui) out.icon = { atlas: 'items', frame: iconFrame(ui, i.gfx), w: 24, h: 24 };
    if (this.assist) {
      out.weight = i.weight;
      out.usableBy = this.v().party.flatMap((p, k) => (i.usable & (1 << (p.cls & 15)) ? [k] : []));   // +0x12B8C, `canUse`
      if (i.cls === 0x0e) out.count = i.w10; else if (i.cls === 0x05 || i.cls === 0x29) out.charges = i.b7;
    }
    return out;
  }
  private itemName(i: BcItemInfo): string | null {
    const t = this.art?.texts;
    if (i.nameRef === 0xffff) return null;
    if (!(i.nameRef & 0x8000) && t) { const s = textAt(t, ITEM_NAMES + i.nameRef); if (s) return words(s); }
    const known = this.art?.itemNames?.[i.gfx];   // a reference into the 19-entry table of S_2, which the string export does not cover: only when one name fits the picture
    return known?.length === 1 ? words(known[0]) : null;
  }

  items(): ItemsView | null {
    const v = this.synced(), st = this.o.ui.st, c = v.party[st.cur];
    const held = this.item(v.cursor, true);
    if (st.mode !== 2 || !c || !this.ready) return { containers: [], held };
    const list = this.actions(), ui = this.art?.ui ?? null, inv = ui?.inv, idle = c.busy === 0, empty = v.cursor === 0;
    const act = (region: number) => { const id = this.id(2, region, 'left'); return actionById(list, id) ? id : undefined; };
    const on = (region: number, takes: boolean): SlotView['on'] => { const id = act(region); return id ? { primary: id, drop: id, ...(takes ? { take: id } : {}) } : {}; };
    const bank1 = (n: number): ArtRef | undefined => (ui ? { atlas: 'items', frame: `item${String(n).padStart(3, '0')}`, w: 24, h: 24 } : undefined);
    const busyWhy = idle ? undefined : 'busy: this character has just acted';
    // the equipment page shown (+0x45): six boxes, the words at +0x16 + 12 page + 2 i
    const page = Math.min(2, c.invPage);
    // the empty boxes' silhouettes, matched to the boxes by the regions' places
    const sil = (region: number): ArtRef | undefined => {
      if (!inv) return undefined;
      const r = this.o.ui.regionsNow([]).find(q => q.id === region), s = r && inv.silhouettes[page === 2 ? 1 : 0].find(([, x, y]) => Math.abs(x - r.x) <= 2 && Math.abs(y - r.y) <= 2);
      return s ? bank1(s[0]) : undefined;
    };
    const doll: ContainerView = {
      id: 'doll', owner: st.cur, label: PAGE_LABEL[page], layout: { kind: 'doll', page, pages: 3 }, flip: act(6),
      slots: BOX_ROLE.map((role, i): SlotView => {
        const id = c.pack[6 * page + i], it = this.item(id, false), none = SLOT_CLASS[6 * page + i] === 255;
        const s: SlotView = { id: `p${page}.s${i}`, role, item: it, on: on(0x0a + i, idle && empty && !!it) };
        const label = BOX_LABEL[page][i]; if (label) s.label = label;
        // the chest box draws the armour art of its own table (32 x 29), as the game does on pages 0 and 1
        if (i === 5 && page !== 2 && inv) {
          const n = it ? inv.armourLut[c.packGfx[6 * page + i]] ?? 0 : 0, art = (k: number): ArtRef => ({ atlas: 'armour', frame: `armour${String(k).padStart(2, '0')}`, w: 32, h: 29 });
          if (it && n) it.icon = art(n);
          s.empty = art(0);
        } else { const e = page === 0 && i === 2 ? bank1(175) : sil(0x0a + i); if (e && !none) s.empty = e; }
        if (none && !it) s.blocked = 'nothing is worn here on this page'; else if (busyWhy) s.blocked = busyWhy;
        return s;
      }),
    };
    // the five container boxes (+0x3A) and the open one's cells: a press on a closed one opens it, on the open one takes it
    const bags: ContainerView = {
      id: 'bags', owner: st.cur, label: 'Carried', layout: { kind: 'list' },
      slots: [0, 1, 2, 3, 4].map((k): SlotView => {
        const it = this.item(c.boxes[k], false), open = c.openBox === k && !!it;
        const wide = (n: 0 | 1): ArtRef | undefined => { const f = inv?.chest.frames[n]; return f ? { atlas: 'ui', frame: f, w: 48, h: 24 } : undefined; }, e = k < 4 ? bank1(176 + k) : wide(0);
        if (k === 4 && it) { const w = wide(1); if (w) it.icon = w; }
        return { id: `box${k}`, role: k < 4 ? 'bag' : 'chest', label: BAG_LABEL[k], item: it, on: on(0x14 + k, idle && empty && open), ...(open ? { open } : {}), ...(e ? { empty: e } : {}), ...(busyWhy ? { blocked: busyWhy } : {}) };
      }),
    };
    const containers = [doll, bags];
    if (c.openBox < 5 && c.boxes[c.openBox]) containers.push({
      id: 'cells', owner: st.cur, label: `In ${BAG_LABEL[c.openBox]}`, layout: { kind: 'grid', cols: 8 },
      slots: Array.from({ length: 16 }, (_, i): SlotView => {
        const q = c.boxItems.find(b => b.cell === i), it = q ? this.item(q.id, false) : null, out = (i & 7) >= c.boxCap;   // cellClick +0x11D04: the column against the capacity
        const why = out ? 'this container ends here' : busyWhy;
        return { id: `c${i}`, role: 'cell', item: it, on: out ? {} : on(0x1e + i, idle && empty && !!it), ...(why ? { blocked: why } : {}) };
      }),
    });
    // the portrait is the mouth (region 0x11, +0xECF0); the spell book (region 5, +0xF122: opens the book, learns a spell page in hand; the Fighter has none)
    const special: SlotView[] = [{ id: 'mouth', role: 'mouth', label: 'eat or drink', item: null, on: on(0x11, false) }];
    if (st.cur !== 0) special.push({ id: 'book', role: 'book', label: 'spell book', item: null, on: on(0x05, false), ...(inv && ui?.frames[inv.book] ? { empty: { atlas: 'ui', frame: inv.book, w: 38, h: ui.frames[inv.book].h } } : {}) });
    containers.push({ id: 'use', owner: st.cur, layout: { kind: 'list' }, slots: special });
    const close = actionById(list, 'bc.back') ? { close: 'bc.back' } : {};
    return { containers, held, ...close };
  }

  /** the overview is up for its own sake (not TELEPORT's question, routine 0x6AF0) */
  private overview(v: BcView) { return v.picker?.kind === 'map' && v.picker.routine === 0x3b94; }
  /** the map rule now (game-rules 22), without reading the map; `empty` only when no map may be looked at */
  knowledge(): MapKnowledge {
    const v = this.synced(), sight = v.wizSight !== 0, viewable = this.overview(v) || sight || v.party.some(p => (p.status & 8) !== 0);
    const spell = this.art?.spellNames?.[SIGHT_SPELL], by = spell ? `the spell ${words(spell)}` : 'the spell of magical sight';
    const list = this.actions(), open = actionById(list, 'bc.map') ? 'bc.map' : list.find(a => a.id.startsWith('bc.sight.'))?.id;
    const text = `Squares are recorded, and the map may be opened, only while ${by} is active. Each step records the party's square and the four around it.`;
    return { source: 'game', persist: 'stored', recording: sight, viewable, ...(open ? { open } : {}), rule: { id: 'bc.wizard-sight', text }, ...(viewable || this.assist ? {} : { empty: `The map is closed. The party can record squares and look at its map only while ${by} is active.` }) };
  }
  private cell(x: number, y: number, tile: number): MapCell {
    const [kind, tip] = TILE[tile] ?? ['unknown', 'unknown'];
    return { x, y, kind, tile, tip, ...(this.art?.automap && tile < 0x18 ? { art: { atlas: 'automap', frame: `tile${String(tile).padStart(2, '0')}`, w: 8, h: 8 } } : {}) };
  }
  map(): MapView | null {
    const v = this.synced(), k = this.knowledge(), show = k.viewable || this.assist, m = show ? bcMap(this.o.state()) : null;
    const cells = (m?.tiles ?? []).map(({ x, y, tile }) => this.cell(x, y, tile));
    if (show && !cells.length) k.empty = k.recording ? 'Nothing is recorded here yet. The party records the squares around it as it walks.' : `Nothing is recorded here. ${k.rule.text}`;
    return {
      area: { id: `bc.${v.map}${m ? `.${m.area}` : ''}`, label: this.assist ? `Level ${v.map}` : null, w: 64, h: 64 }, geometry: 'cells', yUp: true, cells,
      party: m ? { x: m.party.x, y: m.party.y, facing: m.party.facing as 0 | 1 | 2 | 3 } : null, knowledge: k, ...(this.overview(v) ? { close: 'bc.map.close' } : {}),
    };
  }

  /** with assist on: note the square the party stands on in the picture drawn now (a jump notes where it lands, nothing between) */
  record(): void {
    const w = this.o.walked; if (!w || !this.assist || this.o.screen?.()) return;
    const v = this.v(); w.visit(`bc.${v.map}`, 64, 64, v.pose.x, v.pose.y);
  }
  /** the walked map (assist): the squares the party stood on, each as it is now; nothing about the squares beside them. Never the game's tiles, which TELEPORT's check +0x6B4A reads */
  walked(): MapView | null {
    const w = this.o.walked; if (!w || !this.assist) return null;
    const v = this.v(), a = this.o.state().sim.a, id = `bc.${v.map}`, cells = w.squares(id).map(({ x, y }) => this.cell(x, y, tileNow(a, x, y)));
    return {
      area: { id, label: `Level ${v.map}`, w: 64, h: 64 }, geometry: 'cells', yUp: true, cells, party: { x: v.pose.x, y: v.pose.y, facing: (v.pose.facing & 3) as 0 | 1 | 2 | 3 },
      knowledge: { source: 'assist-walked', persist: 'stored', recording: true, viewable: false, rule: WALKED_RULE, ...(cells.length ? {} : { empty: WALKED_EMPTY }) },
    };
  }

  picture(): PictureView {
    this.synced();
    const st = this.o.ui.st, zones: PictureView['zones'] = [];
    for (const r of this.o.ui.regionsNow(this.o.drawn())) {
      if (r.id < 0x64 || r.id > 0x6f || !(r.mask & 0x20) || r.x >= VIEWPORT.w || r.y >= VIEWPORT.h) continue;
      const action = this.id(st.mode, r.id, 'left'); if (!this.has(action)) continue;
      zones.push({ x: r.x, y: r.y, w: Math.min(r.w, VIEWPORT.w - r.x), h: Math.min(r.h, VIEWPORT.h - r.y), action, tip: this.label(r.id) });
    }
    return { src: 'original', x: 0, y: 0, w: VIEWPORT.w, h: VIEWPORT.h, zones };
  }

  /** the adventure screen (mode 1): the arrow pad or the options panel in its place, the compass, the open caster's memorised lines, a plaque's text */
  frame(): FrameView | null {
    const v = this.synced(), st = this.o.ui.st, w = this.wait(), plaque = !!v.plaque;
    if (st.mode !== 1 || !this.ready || (w && !(w.id === 'plaque' && plaque))) return null;
    const act = (region: number) => { const id = this.id(1, region, 'left'); return this.has(id) ? id : undefined; }, btn = (label: string, region: number, tip?: string) => ({ label, action: act(region), ...(tip ? { tip } : {}) });
    const o = v.order, out: FrameView = { rows: [[o[0], o[1]], [o[3], o[2]]], facing: v.compass ? (v.pose.facing & 3) as 0 | 1 | 2 | 3 : null };   // positions run clockwise from the front left
    if (plaque) out.notice = { src: 'original', ...PLAQUE_BOX, close: this.has('bc.dismiss') ? 'bc.dismiss' : undefined };
    if (st.options) out.choices = [btn('Rest', 0x5a, 'The party rests until it is woken'), btn('Game menu', 0x5b, 'Save, load or leave (Esc)'), btn('Arrows', 9, 'Back to the movement arrows')];
    else {
      const flash = this.o.ui.flash === null ? undefined : FLASH[this.o.ui.flash];
      out.pad = { on: { forward: act(2), back: act(1), left: act(3), right: act(4), turnLeft: act(5), turnRight: act(6) }, ...(flash ? { pressed: flash } : {}) };
      out.menu = btn('Camp', 8, 'Rest, or the game menu');
    }
    if (st.options) out.menu = btn('Camp', 9, 'Back to the movement arrows');
    const names = this.art?.spellNames, who = v.party[st.sel];
    out.list = {
      tabs: [1, 2, 3].map(k => ({ label: words(v.party[k]?.name ?? ''), on: st.sel === k, tip: `Memorised spells of ${words(v.party[k]?.name ?? '')}`, ...(v.party[k]?.alive ? { action: act(0x46 + k) } : {}) })),
      rows: (st.sel && who ? who.slots : [255, 255, 255, 255, 255]).map((sp, i) => (sp === 0xff ? { label: null } : { label: words(names?.[sp] ?? `spell ${sp}`), tip: 'Cast it', ...(who?.alive ? { action: act(0x50 + i) } : {}) })),
      open: btn('Spell book', 0x0e),
    };
    if (this.has('bc.inventory')) out.inventory = 'bc.inventory';
    return out;
  }

  private id(mode: number, region: number, button: string) { return `bc.r${mode}.${region.toString(16).padStart(2, '0')}.${button}`; }
  private has(id: string) { return !!actionById(this.actions(), id); }

  /** a region's remake label in the screen mode now */
  private label(r: number, button = 'left'): string {
    const v = this.v(), st = this.o.ui.st, who = (k: number) => words(v.party[k]?.name ?? '');
    if (r >= 0x64) return ({ 0x64: 'the door', 0x65: 'floor, near left', 0x66: 'floor, near right', 0x67: 'floor, far left', 0x68: 'floor, far right', 0x69: 'the alcove', 0x6a: 'the plaque', 0x6b: 'the lock', 0x6d: 'the switch', 0x6e: 'the fountain or panel', 0x6f: 'the plaque' } as Record<number, string>)[r] ?? 'the view';
    if (st.mode === 1) {
      if (r >= 1 && r <= 6) return ['step back', 'step forward', 'step left', 'step right', 'turn left', 'turn right'][r - 1];
      const at = (base: number) => who(st.order[r - base]);
      if (r >= 0x0a && r <= 0x0d) return `move ${at(0x0a)}`;
      if (r >= 0x0f && r <= 0x12) return `${at(0x0f)} acts`;
      if (r >= 0x3c && r <= 0x3f) return button === 'left' ? `${at(0x3c)} attacks` : `${at(0x3c)} uses the magic of the weapon`;
      if (r >= 0x41 && r <= 0x44) return `${at(0x41)}: effects`;
      if (r >= 0x47 && r <= 0x49) return `spells of ${who(r - 0x46)}`;
      if (r >= 0x4b && r <= 0x4e) return `inventory of ${at(0x4b)}`;
      if (r >= 0x50 && r <= 0x54) return `cast line ${r - 0x4f}`;
      return ({ 8: 'options', 9: 'arrows', 0x0e: 'spell book', 0x5a: 'rest', 0x5b: 'game menu' } as Record<number, string>)[r] ?? (r >= 0x14 && r <= 0x33 ? `hand of ${who(st.order[Math.floor(r / 10) - 2])}` : `region ${r}`);
    }
    if (st.mode === 2) {
      if (r <= 3) return `show ${who(r)}`;
      if (r >= 0x0a && r <= 0x0f) return BOX_LABEL[Math.min(2, v.party[st.cur]?.invPage ?? 0)][r - 0x0a] || 'unused box';
      if (r >= 0x14 && r <= 0x18) return BAG_LABEL[r - 0x14];
      if (r >= 0x1e && r <= 0x2d) return `cell ${r - 0x1d}`;
      return ({ 5: 'spell book', 6: 'next page', 7: 'character sheet', 0x10: 'emblem', 0x11: 'mouth' } as Record<number, string>)[r] ?? `region ${r}`;
    }
    return `region ${r}`;
  }

  actions(): UiAction[] {
    if (!this.cached) return this.during(this.v(), () => this.listActions());
    return (this.cached.actions ??= this.listActions());
  }
  private listActions(): UiAction[] {
    const v = this.synced(), ui = this.o.ui, st = ui.st, out: UiAction[] = [];
    if (this.o.screen?.()) return out;
    const add = (id: string, input: BcInput, keys: string[], label: string, extra: Partial<UiAction> = {}) => { if (!out.some(a => a.id === id)) out.push({ id, cmd: null, input, keys, label, ...extra }); };
    if (this.overview(v)) {
      // the overview's own way out: any press of the left button (+0x3DEC); the square under it is not used (`mapClose`). Here the picture's corner. The game reads no key
      add('bc.map.close', { at: { x: 0, y: 0 }, button: 'left' }, [], 'close the map');
      return out;
    }
    // a plaque's text: any press takes it away (+0x15F26); the frame shows it, so it lists that press. Here a point of the picture's corner
    if (v.plaque && st.mode === 1 && !v.reader && !v.picker && !v.won && !v.gameOver) { add('bc.dismiss', { at: { x: 0, y: 0 }, button: 'left' }, [], 'close the text'); return out; }
    if (this.wait()) return out;   // a question or a dialog: the original's own screen takes it
    // the held party (17.5): only the options toggle and the game menu of the adventure screen answer
    const free = (region: number) => v.held === 0 || (st.mode === 1 && (region === 8 || region === 9 || region === 0x5b));
    if (ui.hasRegions) for (const r of ui.regionsNow(this.o.drawn())) {
      if (r.id === 0xff || !free(r.id)) continue;
      for (const [button, bit] of [['left', 0x20], ['right', 0x80]] as const) {
        if (!(r.mask & bit)) continue;
        const key = st.mode === 1 && r.id >= 1 && r.id <= 6 ? codeOf(st.keys[r.id - 1]) : null;
        add(this.id(st.mode, r.id, button), { region: r.id, button }, key ? [key] : [], this.label(r.id, button), key ? { repeat: true } : {});
      }
    }
    // a right press on empty space: back to the adventure screen, or from there the current character's inventory
    if (st.mode === 2 || st.mode === 3) add('bc.back', { region: null, button: 'right' }, [], 'back');
    else if (v.held === 0) add('bc.inventory', { region: null, button: 'right' }, [], 'inventory');
    if (v.held === 0) {
      v.party.forEach((p, k) => { if (p.alive && !(st.mode === 2 && st.cur === k)) add(`bc.char.${k}`, { key: `F${k + 1}` }, [`F${k + 1}`], `inventory of ${words(p.name)}`, { member: k }); });
      if (v.wizSight !== 0) add('bc.map', { key: 'F5' }, ['F5'], 'map');
      // the Wizard Sight icon of a character's status bar opens the overview too (+0xE120)
      if (st.mode === 1 && ui.hasRegions) v.party.forEach((p, k) => { if (p.alive && p.status & 8) add(`bc.sight.${k}`, { region: 0x41 + v.order.indexOf(k), button: 'left', x: this.iconX(0x41 + v.order.indexOf(k)) }, [], 'map', { member: k }); });
    }
    return out;
  }
  private iconX(region: number) { return (this.o.ui.regionsNow([]).find(r => r.id === region)?.x ?? 0) + SIGHT_ICON_X; }

  wait(): WaitView | null {
    const s = this.o.screen?.(); if (s) return { kind: 'modal', id: s };
    const v = this.v();
    if (v.won || v.gameOver) return { kind: 'modal', id: v.won ? 'ending' : 'game-over' };
    if (v.plate) return { kind: 'text', id: 'plate' };
    if (v.modal || v.plaque) return { kind: 'modal', id: 'plaque' };
    if (v.reader) return { kind: 'choice', id: 'scroll' };
    if (v.picker) return v.picker.kind === 'char' ? { kind: 'member', id: 'picker' } : this.overview(v) ? { kind: 'key', id: 'map' } : { kind: 'choice', id: 'teleport' };
    return null;
  }
  extras(): BcExtras {
    const v = this.synced(), st = this.o.ui.st;
    return { active: st.active, mode: st.mode, compass: v.compass, wizSight: v.wizSight, light: v.light, resting: v.resting, memorised: v.party.map(p => p.slots.map(s => (s === 0xff ? null : s))), status: v.party.map(p => p.status) };
  }
  snapshot(): GameView<BcExtras> {
    const walked = this.walked();
    return { v: GAME_VIEW_VERSION, title: 'blackcrypt', tick: this.v().tick, clock: 'realtime', party: this.party(), items: this.items(), map: this.map(), ...(walked ? { walked } : {}), picture: this.picture(), frame: this.frame(), actions: this.actions(), wait: this.wait(), extras: this.extras() };
  }

  perform(id: string): boolean {
    const a = actionById(this.actions(), id);
    if (!a || a.disabled || this.busy()) return false;
    const v = this.v(), ui = this.o.ui, i = a.input as BcInput;
    const out = 'key' in i ? ui.key(i.key, v) : 'at' in i ? ui.pointer(i.at.x, i.at.y, i.button, v, this.o.drawn()) : ui.press(i.region, i.button, v, this.o.drawn(), i.x);
    if (!out) return false;
    if (this.cached) this.cached.actions = null;   // the press may have changed the screen mode
    this.o.send(out);
    return true;
  }
}
