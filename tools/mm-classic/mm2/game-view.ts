/**
 * MM2's adapter to the common game view (docs/remake-game-view-plan.md phases 1d and 5): the map, the party, the exploring screen and the character sheet as sections the
 * shared screens draw. View only: every action named here is one of `Mm2Classic.actions()`, or a guarded plan of them (`remaster-sheet.ts`); `Mm2Remaster` sends them.
 *
 * MM2 holds no item on the pointer: its sheet takes a command key, then a slot, a member or a spell. So the sheet is the shared `SheetView` (lists, commands, questions), and a drag
 * carries a payload (`pk:A`, `eq:1`) that the remaster turns into the game's own keys.
 *
 * The map is the game's own: one bit per square and screen at A4-20300, set for the party's square by the view redraw while a member has skill 3 (`titleCount(3)`, condition
 * < 0x81; `viewdraw.ts` / `rules10.ts` darkView). There is no back-fill: squares walked before that stay unmarked. M opens the game's map for any party (CODE+0x223A, game-rules
 * 25.5), so the map may always be looked at; it is just empty. Walls and doors come from the screen's visual page (A4-21946), as on the M screen, which draws a wall with a
 * torch with the tile of a plain wall: the torch is assist, and so is the screen's number.
 */
import { itemRecord, type Mm2Item, type Mm2Member, type Mm2State, type Mm2View } from '../../mm2/remake/engine';
import { titleCount } from '../../mm2/rules7';
import { equipClass } from '../../mm2/rules4';
import { g } from '../../mm2/rules-mem';
import { ROSTER_RACES } from '../../mm2/roster';
import type { CharView, ContainerView, EdgeKind, FrameButton, FrameView, ItemView, MapCell, MapView, PartyView, PictureView, SheetView } from '../../remake-ui/model';
import { pairs } from '../../remake-ui/screens/party';
import { actionById } from '../dispatch';
import type { MmAction } from '../model';
import { CLASS_ICON, type IconId } from '../remaster/icons';
import { keyName } from '../remaster/widgets';
import { VIEW } from './presenter';
import { sheetSite, amountKind } from './sheet-wait';
import { amountAsk, pickRows, sheetBook, sheetLevel, sheetQuestion } from './remaster-sheet';

export const isSeen = (v: Mm2View, x: number, y: number) => !!((v.automap?.seen[y] ?? 0) & (1 << x));
const EDGE: EdgeKind[] = ['open', 'wall', 'door', 'torch'];

/** `recording` = a member who marks squares is in the party now (`mm2Recording`); absent = not asked */
export function mm2Map(v: Mm2View, assist: boolean, recording = false): MapView {
  const am = v.automap, cells: MapCell[] = [];
  if (am) for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    if (!isSeen(v, x, y)) continue;
    const c: MapCell = { x, y, kind: 'floor' };
    if (!v.outdoor) {
      // the visual byte: W bits 0-1, S 2-3, E 4-5, N 6-7 (0 open, 1 wall, 2 door, 3 wall with a torch); the routine draws walls only indoors
      const b = am.cells[y * 16 + x] ?? 0, e = (sh: number): EdgeKind => { const k = EDGE[(b >> sh) & 3]; return k === 'torch' && !assist ? 'wall' : k; };
      c.edges = [e(6), e(4), e(2), e(0)];
    }
    cells.push(c);
  }
  return {
    area: { id: `mm2.${v.pose.screen}`, label: assist ? `Map of screen ${v.pose.screen}` : null, w: 16, h: 16 }, geometry: 'edges', yUp: true, cells,
    party: { x: v.pose.x, y: v.pose.y, facing: (v.pose.facing & 3) as 0 | 1 | 2 | 3 },
    knowledge: {
      source: 'game', persist: 'stored', recording, viewable: true, open: 'cmd.automap',
      rule: { id: 'mm2.skill3', text: 'The square the party stands on is marked only while a member able to act has the game\'s skill 3. Squares walked before that stay unmarked.' },
      ...(cells.length ? {} : { empty: 'nothing marked here: the game marks squares only while a member has its skill 3' }),
    },
  };
}
export const mm2Recording = (st: Mm2State) => titleCount(st.mem, 3) !== 0;

/** item categories from the game's own equip classes (rules4 `equipClass`, harness 13.6 / 12.1); the words are the remake's */
const CATEGORY: Record<string, [IconId, string]> = {
  A: ['sword', 'one-handed weapon'], B: ['axe', 'two-handed weapon'], R: ['bow', 'missile weapon'], C: ['shield', 'shield'], D: ['armour', 'body armour'], E: ['helm', 'helm'],
};
export function itemCategory(id: number): { icon: IconId; label: string } {
  const c = equipClass(id);
  return c ? { icon: CATEGORY[c][0], label: CATEGORY[c][1] } : { icon: 'pouch', label: 'other item' };
}
/** items.dat +0x0D: a set bit = the class cannot use it (K P A C S R N B = 0x80..0x01; data-structure 3); data, shown as a tint, never a refusal */
export function usableBy(itemsRaw: Uint8Array, id: number, cls: number): boolean { return cls > 7 || !(itemsRaw[id * 20 + 0x0d] & (0x80 >> cls)); }
/** as `usableBy` for one record's bytes (engine `itemRecord`: the remake-only item page's record of a paged (id, flags) pair) */
export const usableRec = (rec: Uint8Array, cls: number): boolean => usableBy(rec, 0, cls);

const STATS = ['Might', 'Intellect', 'Personality', 'Endurance', 'Speed', 'Accuracy', 'Luck'];
const SEX = ['male', 'female'];
/** alignment +0x6A: 1 neutral is seen on the start party's sheet; 0 good / 2 evil are hyp */
const ALIGN = ['good', 'neutral', 'evil'];
const FACING = 'NESW';

/** the squares' dark test of the view redraw CODE+0x53A0 (no light A4-31147, and the map's dark flag A4-22016 or the party cell's bit 5), read without running it */
export const darkHere = (st: Mm2State) => !st.mem.r8(g(-31147)) && (st.mem.r8(g(-22016)) >= 0x80 || !!(st.mem.r8(g(-21974)) & 0x20));

function mm2Char(m: Mm2Member, i: number, assist: boolean): CharView {
  return {
    id: i, pos: i, name: m.name, cls: { id: m.clsId, text: m.cls }, race: { id: m.race, text: `${SEX[m.sex] ?? '?'} ${ALIGN[m.align] ?? '?'} ${ROSTER_RACES[m.race] ?? '?'}` },
    level: m.level, xp: m.xp, ac: m.ac, alive: m.alive, able: m.able, emblem: CLASS_ICON[m.clsId] ?? 'person',
    hp: { key: 'hp', label: 'HP', cur: m.hp, max: m.maxHp }, gauges: [{ key: 'sp', label: 'SP', cur: m.sp, max: m.maxSp }],
    // the game's sheet prints the working value only; the base behind it is assist
    stats: STATS.map((label, k) => { const cur = m.stats.cur[k], base = m.stats.base[k]; return { key: label.toLowerCase(), label, cur, ...(assist && cur !== base ? { base, shift: cur < base ? 'low' as const : 'high' as const } : {}) }; }),
    conditions: m.conds.map(c => ({ key: c, label: c })),
    facts: ([['Spell level', m.spellLevel], ['Thievery', `${m.thievery}%`], ['Age', m.age], ['Gold', m.gold], ['Gems', m.gems], ['Food', m.food]] as const).map(([label, value]) => ({ label, value: String(value) })),
    tip: `${m.name}: level ${m.level} ${ROSTER_RACES[m.race] ?? ''} ${m.cls}, HP ${m.hp}/${m.maxHp}, SP ${m.sp}/${m.maxSp}, AC ${m.ac}, ${m.conds.length ? m.conds.join(', ') : 'good'}`,
  };
}
/** the party as it stands (`v.command.party` while the sheet routine works on its copy); `select` gives a member's press and what it does */
export function mm2Party(v: Mm2View, acts: MmAction[], selected: number | null, assist: boolean, select: (i: number) => { id: string; what: string; asked?: boolean } | null): PartyView {
  const members = (v.command?.party ?? v.party).map((m, i) => {
    const c = mm2Char(m, i, assist), q = select(i), a = q && actionById(acts, q.id);
    return a ? { ...c, select: a.id, asked: q.asked, tip: `${c.tip}. Press: ${q.what} (${keyName(a.keys[0])})` } : c;
  });
  return { members, selected };
}

const button = (acts: MmAction[], id: string, label: string, icon?: IconId): FrameButton => { const a = actionById(acts, id); return { label, icon, ...(a ? { action: a.id, hint: keyName(a.keys[0]) } : {}) }; };

/** the 3D view's window in the original frame, its thirds turn left, step forward, turn right (docs/mm-classic-ui-design.md 4.1) */
export const mm2Picture = (): PictureView => ({ src: 'original', x: VIEW.x, y: VIEW.y, w: VIEW.w, h: VIEW.h, zones: (['turn.left', 'move.forward', 'turn.right'] as const).map((action, i) => ({ x: (i * VIEW.w) / 3, y: 0, w: VIEW.w / 3, h: VIEW.h, action })) });

/** the exploring screen; `line` = the main loop's message as its routine drew it, `log` = the messages to show */
export function mm2Frame(st: Mm2State, v: Mm2View, acts: MmAction[], party: PartyView, o: { assist: boolean; line: string; log: string[]; panel: 'options' | 'protect' }): FrameView {
  // the original shows day, year and facing on its status line and the square on its M screen; the screen number, a locked door and what stands ahead in the dark are not shown (assist)
  const ahead = v.ahead.code === 0 ? 'open ahead' : v.ahead.code === 2 ? (v.ahead.locked && o.assist ? 'locked door ahead' : 'door ahead') : 'wall ahead', where = v.outdoor ? 'outdoors' : !o.assist && darkHere(st) ? '' : ahead;
  const cmd = (id: string, label: string, icon: IconId) => button(acts, id, label, icon);
  return {
    rows: pairs(party.members), pad: { noStrafe: true, on: { forward: 'move.forward', back: 'move.back', turnLeft: 'turn.left', turnRight: 'turn.right' } }, facing: (v.pose.facing & 3) as 0 | 1 | 2 | 3,
    status: [{ text: `${o.assist ? `Screen ${v.pose.screen}  ` : ''}(${v.pose.x}, ${v.pose.y})  facing ${FACING[v.pose.facing & 3]}   day ${v.clock.day}  year ${v.clock.year}   ${where}` }, ...(o.line ? [{ text: o.line, strong: true }] : [])],
    commands: [cmd('bash', 'Bash', 'bash'), cmd('unlock', 'Unlock', 'key'), cmd('search', 'Search', 'search'), cmd('rest', 'Rest', 'rest'), cmd('cmd.automap', 'Map', 'map'), cmd('cmd.quickref', 'Quick ref', 'list'),
      cmd('cmd.exchange', 'Exchange', 'exchange'), cmd('cmd.dismiss', 'Dismiss', 'dismiss'), cmd('cmd.controls', 'Controls', 'gear'), o.panel === 'options' ? cmd('panel.options', 'Options', 'sliders') : cmd('panel.protect', 'Protection', 'shield'),
      ...(actionById(acts, 'loot.take') ? [cmd('loot.take', 'Take loot', 'pouch')] : [])],
    log: o.log,
  };
}

/** the sheet routine's commands (CODE+0x907A's member page, game-rules 24.3; wording the remake's) */
const SHEET_CMDS: [string, IconId, string][] = [
  ['KeyE', 'equip', 'Equip'], ['KeyR', 'remove', 'Remove'], ['KeyD', 'drop', 'Drop'], ['KeyT', 'exchange', 'Trade'], ['KeyU', 'flask', 'Use'], ['KeyC', 'star', 'Cast'], ['KeyS', 'share', 'Share'], ['KeyG', 'gather', 'Gather'], ['KeyQ', 'list', 'Quick ref'],
];

/** the member's page: `live` = the explore sheet routine waits (its keys, drags, questions); else the battle menu's sheet, read only. `plans` lists the guarded plans it names */
export function mm2Sheet(st: Mm2State, v: Mm2View, acts: MmAction[], m: Mm2Member, member: number, assist: boolean, live: boolean): { sheet: SheetView; plans: MmAction[] } {
  const site = live ? sheetSite(st) : null, pick = pickRows(site);
  const item = (it: Mm2Item, tag: string): ItemView => {
    const c = itemCategory(it.id), ok = !assist || usableRec(itemRecord(st.world, it.id, it.flags), m.clsId);
    return { ref: `m2:${member}:${tag}`, kind: it.id, name: it.name.trim(), category: c.label, glyph: c.icon, ...(ok ? {} : { unfit: true, tip: `A ${m.cls} cannot use it` }) };
  };
  const list = (id: 'worn' | 'carried', label: string, items: Mm2Item[], asked: boolean): ContainerView => ({
    id, owner: member, label, layout: { kind: 'list' }, ...(live ? { drop: id === 'worn' ? 'equipped' : 'pack' } : {}),
    slots: Array.from({ length: 6 }, (_, i) => {
      const it = items.find(q => (q.slot ?? items.indexOf(q)) === i), mark = id === 'worn' ? String(i + 1) : 'ABCDEF'[i], tag = `${id === 'worn' ? 'eq' : 'pk'}:${mark}`;
      return { id: tag, mark, asked, item: it ? item(it, tag) : null, on: live ? { primary: `cmd.key.${id === 'worn' ? 'Digit' : 'Key'}${mark}` } : {}, ...(live && it ? { drag: tag } : {}) };
    }),
  });
  const key = (code: string, label: string, icon?: IconId) => button(acts, `cmd.key.${code}`, label, icon), plans: MmAction[] = [];
  const sheet: SheetView = {
    worn: list('worn', 'Equipped', m.equippedItems, pick.equipped), carried: list('carried', 'Backpack', m.packItems, pick.pack), close: live ? 'cmd.key.Escape' : 'menu.esc',
    commands: live ? SHEET_CMDS.map(([code, icon, label]) => key(code, label, icon)) : [button(acts, 'sheet.book', 'Spell book', 'tome'), button(acts, 'sheet.quickref', 'Quick ref', 'list'), button(acts, 'battle.round', 'Round', 'play')],
  };
  if (!live) return { sheet, plans };
  sheet.well = { label: 'Drag an item here to drop it', drop: 'discard' };
  // the game's own prompt rows (20-23 of its sheet: the command legend, or the question it asks now)
  sheet.strip = { src: 'original', x: 8, y: 168, w: 304, h: 32 };
  if (site === 'castLevel' || site === 'castSpell') { const b = sheetBook(st, v, member, assist); sheet.book = b.book; plans.push(...b.plans); }
  if (site === 'amount') { const a = amountAsk(amountKind(st), v.command?.amount ?? null); sheet.ask = a.ask; plans.push(...a.plans); }
  else {
    const q = sheetQuestion(site, sheetLevel(st));
    if (q) sheet.ask = { text: q.ask, buttons: q.buttons.map(([code, icon, label]) => key(code, label, icon)), note: 'Back (Esc) leaves the question; the keyboard works too' };
    // a spell's own question (whom, where to): the game's words are in the strip, the keys it may take here
    else if (site === 'other') sheet.ask = { text: 'The game asks: see its line below', buttons: [...'1234567890'].map(d => key(`Digit${d}`, d)).concat(key('KeyY', 'Yes'), key('KeyN', 'No'), key('Enter', 'Enter'), key('Space', 'Go on')) };
  }
  return { sheet, plans };
}
