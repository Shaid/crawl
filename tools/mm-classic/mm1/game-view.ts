/**
 * MM1's adapter to the common game view (docs/remake-game-view-plan.md phases 2 and 5): the walked map, the party, the exploring screen and the character sheet as
 * sections the shared screens draw. View only: every action named here is one of `Mm1Classic.actions()`; `Mm1Remaster` sends them. The sheet asks by key, as MM2's does.
 *
 * The original has no map at all, and its explore screen names neither the square nor the facing. So the only map here is the remake's walked map, and only with assist on.
 * A square is drawn with the walls the 3D view shows for it now: the visual page of the maze buffer (DS:0x3CFA, `loadmaze`), read from the running game, so a door the game has
 * changed is drawn changed. Whether an edge can be passed (the other page) is not shown: that would tell more than the picture does. Outdoors the same codes are terrain, not
 * walls, so only the squares are drawn. The buffer holds the maze only while exploring (the inn reads the roster over it).
 */
import type { Mm1Member, Mm1State, Mm1View } from '../../mm1/remake/engine';
import { MAZE0, X, Y, facingOf } from '../../mm1/remake/image';
import { mm1EnvForSlug } from '../../mm1/map';
import type { CharView, ContainerView, EdgeKind, FrameButton, FrameView, ItemView, MapCell, MapView, PartyView, PictureView, SheetView } from '../../remake-ui/model';
import { pairs } from '../../remake-ui/screens/party';
import { cap, keyName } from '../remaster/widgets';
import type { IconId } from '../remaster/icons';
import { actionById, actionForKey } from '../dispatch';
import type { MmAction } from '../model';
import { condFlags, type CommandRow } from './adapter';
import { VIEW } from './presenter';
import { keyTokens } from './screen-text';
import { ALIGN_NAME, CLASS_ICON, CLASS_NAME, RACE_NAME, SEX_NAME, STAT_NAMES, itemCategory, itemInfo, usableBy, type SheetWait } from './remaster-data';
import { WALKED_EMPTY, WALKED_RULE, type WalkedMap } from '../../remake-ui/assist-map';

const EDGE: EdgeKind[] = ['open', 'wall', 'door', 'torch'];
const exploring = (st: Mm1State) => st.mode === 'explore' && !st.title;
const areaId = (st: Mm1State) => `mm1.${st.screen}`;

/** note the square the party stands on; the caller asks only with assist on */
export function mm1Record(st: Mm1State, w: WalkedMap) { if (exploring(st)) w.visit(areaId(st), 16, 16, st.mem.r8(X), st.mem.r8(Y)); }

/** the walked map of the screen the party is on; null with assist off or while the game is not exploring */
export function mm1Walked(st: Mm1State, w: WalkedMap | null, assist: boolean): MapView | null {
  if (!assist || !w || !exploring(st)) return null;
  const slug = st.world.files.slugs[st.screen], outdoor = mm1EnvForSlug(slug) === 'outside';
  const cells = w.squares(areaId(st)).map(({ x, y }): MapCell => {
    // the visual byte: W bits 0-1, S 2-3, E 4-5, N 6-7 (tools/mm1/map.ts)
    const b = st.mem.r8(MAZE0 + y * 16 + x), e = (sh: number) => EDGE[(b >> sh) & 3];
    return { x, y, kind: 'floor', ...(outdoor ? {} : { edges: [e(6), e(4), e(2), e(0)] as MapCell['edges'] }) };
  });
  return {
    area: { id: areaId(st), label: `${slug.toUpperCase()}`, w: 16, h: 16 }, geometry: 'edges', yUp: true, cells,
    party: { x: st.mem.r8(X), y: st.mem.r8(Y), facing: (facingOf(st.mem) & 3) as 0 | 1 | 2 | 3 },
    knowledge: { source: 'assist-walked', persist: 'none', recording: true, viewable: false, rule: WALKED_RULE, ...(cells.length ? {} : { empty: WALKED_EMPTY }) },
  };
}

/** a member's item lists as the sheet shows them: the filled slots in order, lettered 1-6 (equipped) and A-F (backpack) */
export function itemRows(p: Mm1Member): { eq: { id: number; mark: string }[]; pk: { id: number; mark: string }[] } {
  return { eq: p.equipped.filter(Boolean).map((id, i) => ({ id, mark: String(i + 1) })), pk: p.pack.filter(Boolean).map((id, i) => ({ id, mark: 'ABCDEF'[i] })) };
}

function mm1Char(m: Mm1Member, i: number, assist: boolean): CharView {
  const conds = condFlags(m.cond), alive = !(m.cond & 0xc0), cls = CLASS_NAME[m.cls] ?? '?', race = RACE_NAME[m.race] ?? '?';
  return {
    id: i, pos: i, name: m.name, cls: { id: m.cls, text: cls }, race: { id: m.race, text: `${SEX_NAME[m.sex] ?? '?'} ${ALIGN_NAME[m.align] ?? '?'} ${race}` }, level: m.level, xp: m.xp, ac: m.ac, alive, emblem: CLASS_ICON[m.cls] ?? 'person',
    hp: { key: 'hp', label: 'HP', cur: m.hp, max: m.maxHp }, gauges: [{ key: 'sp', label: 'SP', cur: m.sp, max: m.maxSp }],
    // the game's sheet prints the working value only; the base behind it is assist
    stats: STAT_NAMES.map((label, k) => { const cur = m.stats[k], base = m.base[k]; return { key: label.toLowerCase(), label, cur, ...(assist && cur !== base ? { base, shift: cur < base ? 'low' as const : 'high' as const } : {}) }; }),
    conditions: conds.map(c => ({ key: c, label: c })),
    facts: ([['Spell level', m.spellLevel], ['Age', m.age], ['Gold', m.gold], ['Gems', m.gems], ['Food', m.food]] as const).map(([label, value]) => ({ label, value: String(value) })),
    tip: `${m.name}: level ${m.level} ${race} ${cls}, HP ${m.hp}/${m.maxHp}, SP ${m.sp}/${m.maxSp}, AC ${m.ac}, ${conds.length ? conds.join(', ') : 'good'}`,
  };
}
/** the party; `what` = what a member's digit does at this wait (null = the game reads none here), `asked` = the game asks for a member now */
export function mm1Party(v: Mm1View, acts: readonly MmAction[], selected: number | null, assist: boolean, what: string | null, asked = false): PartyView {
  return { selected, members: v.party.map((m, i) => {
    const c = mm1Char(m, i, assist), a = what ? actionById(acts, `key.${i + 1}`) : null;
    return a ? { ...c, select: a.id, asked, tip: `${c.tip}. Press: ${what} (${keyName(a.keys[0])})` } : c;
  }) };
}

/** the game's view window in the original frame, its thirds turn left, step forward, turn right */
export const mm1Picture = (): PictureView => ({ src: 'original', x: VIEW.x, y: VIEW.y, w: VIEW.w, h: VIEW.h, zones: (['turn.left', 'move.forward', 'turn.right'] as const).map((action, i) => ({ x: (i * VIEW.w) / 3, y: 0, w: VIEW.w / 3, h: VIEW.h, action })) });

/** explore command icons by the game's key letter */
const CMD_ICON: Record<string, IconId> = { O: 'exchange', P: 'shield', R: 'rest', S: 'search', B: 'bash', U: 'key', Q: 'list', C: 'star', V: 'sliders' };
/** the exploring screen: the game's own command list (pcomand, read from the image) as buttons */
export function mm1Frame(st: Mm1State, v: Mm1View, acts: readonly MmAction[], party: PartyView, commands: readonly CommandRow[], assist: boolean, log: string[]): FrameView {
  const seen = new Set<number>(), list: FrameButton[] = [];
  for (const c of commands) {
    if (typeof c.key !== 'number' || seen.has(c.key)) continue;
    seen.add(c.key);
    const a = actionById(acts, `cmd.${c.row}`), k = String.fromCharCode(c.key), label = cap(c.text.replace(/^[#A-Z0-9]\s+/, '').toLowerCase()) || k;
    if (a) list.push({ label, action: a.id, hint: k, icon: label.toLowerCase().startsWith('view') ? 'person' : CMD_ICON[k] });
  }
  // cast is an explore key the list does not print (game-rules 9.3)
  if (actionById(acts, 'key.C') && !seen.has(0x43)) list.push({ label: 'Cast', action: 'key.C', hint: 'C', icon: 'star' });
  const last = st.lines[st.lines.length - 1];
  return {
    rows: pairs(party.members), pad: { noStrafe: true, on: { forward: 'move.forward', back: 'move.back', turnLeft: 'turn.left', turnRight: 'turn.right' } }, commands: list, log,
    // the game's explore screen names neither the screen, the square nor the facing (assist); so there is no compass either
    status: [...(assist ? [{ text: `${v.pose.slug.toUpperCase()} (screen ${v.pose.screen})   x ${v.pose.x}  y ${v.pose.y}   facing ${'NESW'[v.pose.facing & 3]}` }] : []), ...(last ? [{ text: last.replace(/\s+/g, ' '), strong: true }] : [])],
  };
}

/** the sheet's questions, in the remake's words */
const SHEET_ASK: Partial<Record<SheetWait, string>> = {
  use: 'Use: which item? Press it in the lists', equip: 'Equip: which item? Press it in the backpack', remove: 'Remove: which item? Press it in the equipped list', discard: 'Discard: which item? Press it in the backpack',
  tradeItem: 'Trade: which item? Press it in the lists', trade: 'Trade: with whom? Press a member\'s card', share: 'Share out: what?', gather: 'Gather to this member: what?',
};
const SHEET_CMDS: [string, IconId, string][] = [['E', 'equip', 'Equip'], ['R', 'remove', 'Remove'], ['D', 'drop', 'Discard'], ['T', 'exchange', 'Trade'], ['U', 'flask', 'Use'], ['C', 'star', 'Cast'], ['S', 'share', 'Share'], ['G', 'gather', 'Gather'], ['Q', 'list', 'Quick ref']];

/** the member's page; `live` = the explore sheet routine waits (its keys, drags, questions), else the battle's member sheet `doview`, read only. `rows` = the screen's text now */
export function mm1Sheet(st: Mm1State, acts: readonly MmAction[], m: Mm1Member, member: number, wait: SheetWait, rows: string[], assist: boolean, live: boolean): SheetView {
  const { eq, pk } = itemRows(m), has = (id: string) => !!actionById(acts, id), foot = rows.slice(19).map(r => r.trimEnd()).filter(r => r.trim());
  const pick = { eq: live && (wait === 'remove' || wait === 'use' || wait === 'tradeItem'), pk: live && (wait === 'equip' || wait === 'discard' || wait === 'use' || wait === 'tradeItem') };
  const list = (id: 'worn' | 'carried', label: string, items: { id: number; mark: string }[]): ContainerView => ({
    id, owner: member, label, layout: { kind: 'list' }, ...(live ? { drop: id === 'worn' ? 'equipped' : 'pack' } : {}),
    slots: Array.from({ length: 6 }, (_, i) => {
      const it = items[i], mark = (id === 'worn' ? '123456' : 'ABCDEF')[i], tag = `${id === 'worn' ? 'eq' : 'pk'}:${mark}`, asked = id === 'worn' ? pick.eq : pick.pk;
      const info = it && itemInfo(a => st.mem.r8(a), it.id), c = it && itemCategory(it.id), ok = !it || !assist || !info || usableBy(info.restrict, m.cls);
      const item: ItemView | null = it && c ? { ref: `m1:${member}:${tag}`, kind: it.id, name: info?.name ?? `#${it.id}`, category: c.label, glyph: c.icon, ...(ok ? {} : { unfit: true, tip: `A ${CLASS_NAME[m.cls] ?? 'member'} cannot use it` }) } : null;
      // away from an item question the game reads a digit as another member and a letter as a command, so a row takes no press then: it is dragged
      return { id: tag, mark, asked, item, on: it && asked ? { primary: `key.${mark}` } : {}, ...(live && it && wait === 'command' ? { drag: tag } : {}) };
    }),
  });
  const sheet: SheetView = {
    worn: list('worn', 'Equipped', eq), carried: list('carried', 'Backpack', pk), close: 'key.Esc', lines: foot.slice(-4),
    commands: live ? SHEET_CMDS.map(([k, icon, label]) => ({ label, icon, hint: k, ...(has(`key.${k}`) ? { action: `key.${k}` } : {}) })) : [],
  };
  if (!live) return sheet;
  if (wait === 'command') sheet.well = { label: 'Drag a backpack item here to discard it', drop: 'discard' };
  const ask = SHEET_ASK[wait];
  // the answers a question prints (gold, gems, ...), read off the game's own lines
  if (ask) sheet.ask = { text: ask, note: 'Back (Esc) leaves the question; the keyboard works too', buttons: pick.eq || pick.pk || wait === 'trade' ? [] : keyTokens(foot).flatMap(q => { const a = actionForKey(acts, q.code); return a && a.id !== 'key.Esc' ? [{ label: cap((q.label || q.key).toLowerCase()), action: a.id, hint: keyName(a.keys[0]) }] : []; }).slice(0, 9) };
  return sheet;
}
