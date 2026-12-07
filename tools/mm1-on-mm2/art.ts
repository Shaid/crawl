/**
 * MM1 on the MM2 engine, round R6 "art" (docs/mm1-on-mm2/design.md 6, 8 R6): the MM1 -> MM2 picture table, its candidates generator and the
 * reviewed-row gate. User decision 4: nothing draws with MM2 art until the user has reviewed the row by eye; an unreviewed row draws MM1's own EGA art.
 *
 * Rows (tables/art.ts, integers only):
 * - kind 0 `ART_MONSTER`, index = MM1's monster picture (MONPIX entry = record byte +0x1F), one row per picture some MM1 monster uses. Candidates are MM2
 *   picture ids (monsters.dat byte 0x15 & 0x7F = `NN.anm`), ranked by **structure only**: each MM1 monster that uses the picture is converted to MM2's
 *   record codes by R4's own rule (content.ts `mm2MonsterRecord`, factor 1) and compared with every MM2 record of the candidate picture (undead, ranged,
 *   special-attack effect, spell verb, tier, hit points, attacks). Names are never read.
 * - kind 1 `ART_AREA`, index = the world's area kind (world.ts `Kind`: 0 town, 1 cave, 2 castle, 3 dungeon, 4 overland). Candidates are MM2 area art codes:
 *   1..3 = the town / cave / castle picture families (MM2's indoor composer draws them with the same clip layout, checked on the user's files), 4 = MM2's own
 *   overland drawing of the world's terrain. The first candidate is the family the world's area type already loads (AREA_RANGES, rules13 `loadAreaImages`).
 *
 * R6b (NES): every row may also choose the NES version's art (MM1 NES ROM, tools/mm1/nes/). Monster rows list as `nes` the NES picture ids of the
 *   DOS monsters that use the row's DOS picture (NES monster table, same order as DOS; the groupings differ, so one row may list several). Area rows list
 *   `nes: [0]` = the NES first-person view (the game's own view routine, tools/mm1/nes/firstperson.ts) when the ROM was present at generation. A NES pick is
 *   stored as `ART_NES + id` (area rows: `ART_NES`). Table format version 2 (`ART_VERSION`); version 1 rows (no `nes`) load as rows without NES candidates.
 *
 * R6c (MM2 JP SNES): a monster row may also choose the Japanese SNES edition's art (tools/mm2/snes/jppictures.ts). The candidates are the JP pictures of the
 *   MM2 monsters whose Amiga picture id is among the row's first `JP_FROM` MM2 candidates (a JP monster record keeps the Amiga picture id; its own art is a
 *   sheet index plus a palette block), as `jp` values `asset * 16 + palette nibble`; area rows have none (the JP first-person view is not decoded). A JP pick is
 *   `ART_JP + value`. Table format 3; version 1 / 2 rows load as rows without JP candidates.
 *
 * R6d (area rows, both SNES editions): an area row may also pick the EUR SNES view (`snes`, EUR area types, pick `ART_SNES + type`: the game's own view routine,
 *   tools/mm2/snes/eurview.ts) or the JP SNES view (`jp` = `JP_VIEW + group`, tools/mm2/snes/jpview.ts), both drawn from the user's ROMs at run time on the 65816
 *   harness with the built world's walls swapped in; no ROM = MM1 EGA. Table format 4; older rows load as rows without those candidates.
 *
 * Art is presentation only (UI design 5.1): no row changes a byte of the built world, so a review never invalidates a save. The engine still loads the
 * picture of a monster record's byte 0x15 (R4 kept MM2's slot byte) for its screen palette record; this mode's view never draws it.
 *
 * Grades: the candidate ranking is a heuristic (hyp) whose only purpose is to order the review sheet; a reviewed row is the user's choice by eye.
 */
import { mm1MonsterRec, mm2MonsterRecord, MM1_MONSTERS_AT, MM1_MONSTER_SIZE, MM1_MONSTER_COUNT } from './content.ts';
import { MONSTER_SLOTS } from './tables/monsters.ts';
import { IDENTITY_BAND } from './tables/balance.ts';
import { AREA_RANGES, type Kind } from './world.ts';
import { decodeMonsterHp } from '../mm2/monsters.ts';

/** row kinds */
export const ART_MONSTER = 0, ART_AREA = 1;
/** a row's pick when the user keeps MM1's EGA art */
export const ART_EGA = -1;
/** a NES pick: `ART_NES + NES picture id` (monster rows) or `ART_NES` (area rows: the NES view) */
export const ART_NES = 1000;
/** a JP pick: `ART_JP + asset * 16 + palette nibble` (monster rows only) */
export const ART_JP = 2000;
/** how many of a row's leading MM2 candidates the JP candidates are taken from (the review sheet shows the same number) */
export const JP_FROM = 3;
/** at most this many JP candidates per row */
export const JP_MAX = 8;
/** the table file's format: 1 = R6 (no `nes`), 2 = R6b, 3 = R6c (`jp`) */
export const ART_FORMAT_VERSION = 4;
/** R6d: an EUR SNES view pick (area rows): `ART_SNES + EUR area type` (the game's own tile set, tools/mm2/snes/eurview.ts) */
export const ART_SNES = 4000;
/** R6d: a JP SNES view `jp` value of an area row = `JP_VIEW + group` (below it the monster values `asset * 16 + nibble`); the pick is `ART_JP + value` */
export const JP_VIEW = 1600;
/** the JP view's tile-set groups and a screen number that loads each (the game's `$1A:8110` picks by ranges 0-4 / 5-32 / 33-54 / 55+) */
export const JP_VIEW_SCREENS: readonly number[] = [0, 5, 33, 55];
/** the EUR area types an area row offers: its world kind's type first, then the others of the same indoor / outdoor class (EUR indoor 0 1 2 5, outdoor 3 4 6) */
export function snesAreaTypes(row: number): number[] {
  const world = [0, 1, 2, 5, 3][row] ?? 1;
  return (world === 3 ? [3, 4, 6] : [world, ...[0, 1, 2, 5].filter(t => t !== world)]);
}
/** MM2 monster records (26 bytes) */
const MM2_REC = 26;

export interface ArtRow {
  kind: number;
  index: number;
  /** MM2 candidates, best first (kind 0: picture ids; kind 1: area art codes) */
  cand: readonly number[];
  /** per candidate, the reason bits (`WHY_*`) */
  why: readonly number[];
  /** NES candidates (R6b): monster rows = NES picture ids, area rows = [0] (the NES view); absent / empty = none (format 1 or no ROM) */
  nes?: readonly number[];
  /** JP SNES candidates (R6c): monster rows = `asset * 16 + palette nibble`; absent / empty = none (format < 3 or no ROM) */
  jp?: readonly number[];
  /** EUR SNES candidates (R6d): area rows = EUR area types (`snesAreaTypes`); monster rows none; absent = none (format < 4 or no ROM). Area rows' `jp` = `JP_VIEW + group` (R6d) */
  snes?: readonly number[];
  /** the user's choice: a candidate value, `ART_NES + nes value`, `ART_JP + jp value`, or `ART_EGA` */
  pick: number;
  /** a human chose the row by eye (only then is `pick` used) */
  reviewed: boolean;
}

// ---- reason bits -----------------------------------------------------------------------------------------------------------------------------------------------------------
/** monster rows: what the best (MM1 monster, MM2 record) pair of the candidate shares */
export const WHY_UNDEAD = 1, WHY_RANGED = 2, WHY_EFFECT = 4, WHY_VERB = 8, WHY_TIER = 16, WHY_HP = 32, WHY_SLOT = 64, WHY_ATTACKS = 128;
/** area rows */
export const WHY_WORLD = 1, WHY_LAYOUT = 2, WHY_TERRAIN = 4;
/** reason bits as words for the review sheet (presentation only, never stored) */
export function whyWords(kind: number, why: number): string[] {
  const t: [number, string][] = kind === ART_MONSTER
    ? [[WHY_SLOT, 'R4 default (same slot)'], [WHY_UNDEAD, 'undead flag'], [WHY_RANGED, 'ranged flag'], [WHY_EFFECT, 'same special attack'], [WHY_VERB, 'same spell'], [WHY_TIER, 'tier within 1'], [WHY_HP, 'hit points within x2'], [WHY_ATTACKS, 'same attacks']]
    : [[WHY_WORLD, 'what the world loads now'], [WHY_LAYOUT, 'same layout, other family'], [WHY_TERRAIN, 'MM2 terrain from the MM1 biomes']];
  return t.filter(([b]) => why & b).map(([, w]) => w);
}

// ---- area art codes --------------------------------------------------------------------------------------------------------------------------------------------------------
/** area art codes: the indoor families and MM2's overland drawing */
export const AREA_TOWN = 1, AREA_CAVE = 2, AREA_CASTLE = 3, AREA_OVERLAND = 4;
/** the world's kinds in row order (world.ts `Kind`) */
export const AREA_KINDS: readonly Kind[] = ['town', 'cave', 'castle', 'dungeon', 'overland'];
/** an indoor family's files (MM2 `.32` names: file names, not game text): base, front, top; the composer picks clips by number from each */
export const FAMILY_FILES: Readonly<Record<number, readonly string[]>> = {
  [AREA_TOWN]: ['town.32', 'townf.32', 'townt.32'],
  [AREA_CAVE]: ['cave.32', 'cavef.32', 'cavet.32'],
  [AREA_CASTLE]: ['castle.32', 'castlef.32', 'castlet.32'],
};
/** MM2 area type (rules10 `areaType`) -> art code (rules13 `AREA_CASE`: 0 town, 1 cave, 2 / 5 castle files, 3 / 4 / 6 overland) */
const ART_OF_TYPE: Readonly<Record<number, number>> = { 0: AREA_TOWN, 1: AREA_CAVE, 2: AREA_CASTLE, 5: AREA_CASTLE, 3: AREA_OVERLAND, 4: AREA_OVERLAND, 6: AREA_OVERLAND };
/** the MM2 area type the world gives screen `s` (AREA_RANGES) */
export const areaTypeOf = (s: number): number => AREA_RANGES.find(([lo, hi]) => s >= lo && s <= hi)?.[2] ?? 1;
/** the world kind index (row index) of an MM2 area type as world.ts names it */
const KIND_OF_TYPE: Readonly<Record<number, number>> = { 0: 0, 1: 1, 2: 2, 5: 3, 3: 4 };
/** the art row index of screen `s` (MM1 screens 0..54) */
export const areaRowOf = (s: number): number => KIND_OF_TYPE[areaTypeOf(s)] ?? 1;
/** the screens of an area row (MM1 screens 0..54), for the review sheet's previews */
export function screensOfRow(row: number, screens = 55): number[] { return Array.from({ length: screens }, (_, s) => s).filter(s => areaRowOf(s) === row); }

// ---- the generator ---------------------------------------------------------------------------------------------------------------------------------------------------------------
export interface ArtInputs {
  /** MM1's MM.EXE */
  mm1Exe: Uint8Array;
  /** MM2's own monsters.dat (256 x 26), not the built world's */
  mm2Monsters: Uint8Array;
  /** the MM2 picture ids whose `NN.anm` exists among the user's files */
  anm: ReadonlySet<number>;
  /** a `.32` file's clip layout as a comparable key (frame count and sizes), null when the file is missing */
  layout(file: string): string | null;
  /** R6b: per MM1 monster index, the NES monster's picture id (NES table, same order); absent = no ROM (NES candidates kept from the table) */
  nesMonsterPictures?: readonly number[];
  /** R6c: the JP edition's monsters as (Amiga picture id, jp value); absent = no ROM (JP candidates kept from the table) */
  jpMonsters?: readonly { picture: number; value: number }[];
  /** R6d: the EUR / JP ROMs are present: area rows get the EUR (`snes`) / JP (`jp`) view candidates; absent = kept from the table */
  snesViews?: boolean;
  jpViews?: boolean;
}

interface Feat { tier: number; hp: number; undead: boolean; ranged: boolean; effect: number; spell: boolean; verb: number; attacks: number }
function feat(b: Uint8Array, tier: number): Feat {
  return { tier, hp: decodeMonsterHp(b[0x0e]), undead: (b[0x12] & 0x80) !== 0, ranged: (b[0x12] & 0x40) !== 0, effect: b[0x12] & 0x1f, spell: b[0x11] !== 0, verb: b[0x11] & 0x1f, attacks: b[0x14] & 15 };
}
/** a pair's distance (lower = closer) and the reason bits it earns */
function pair(a: Feat, b: Feat): { d: number; why: number } {
  let d = 0, why = 0;
  if (a.undead === b.undead) why |= a.undead ? WHY_UNDEAD : 0; else d += 8;
  if (a.ranged === b.ranged) why |= a.ranged ? WHY_RANGED : 0; else d += 4;
  if (a.spell !== b.spell) d += 3; else if (a.spell && a.verb === b.verb) { d -= 3; why |= WHY_VERB; }
  if (a.effect && a.effect === b.effect) { d -= 3; why |= WHY_EFFECT; } else if (a.effect !== b.effect) d += 2;
  const dt = Math.abs(a.tier - b.tier); d += 2 * dt; if (dt <= 1) why |= WHY_TIER;
  const r = Math.abs(Math.log2(Math.max(1, a.hp) / Math.max(1, b.hp))); d += Math.round(3 * r); if (r <= 1) why |= WHY_HP;
  d += Math.abs(a.attacks - b.attacks); if (a.attacks === b.attacks) why |= WHY_ATTACKS;
  return { d, why };
}
/** the MM1 picture of MM1 record `idx` */
export const mm1PictureOf = (exe: Uint8Array, idx: number): number => exe[MM1_MONSTERS_AT + idx * MM1_MONSTER_SIZE + 0x1f];
/** candidates per row */
export const ART_CANDIDATES = 5;

/** R6c: the JP values of the monsters using the row's first `JP_FROM` MM2 pictures, in candidate order, no repeats, at most `JP_MAX` */
export function jpCandidates(jp: readonly { picture: number; value: number }[], cand: readonly number[]): number[] {
  const out: number[] = [];
  for (const p of cand.slice(0, JP_FROM)) for (const m of jp) if (m.picture === p && !out.includes(m.value)) out.push(m.value);
  return out.slice(0, JP_MAX);
}

/** the monster rows: one per MM1 picture in use, candidates = MM2 pictures ranked by structure */
export function monsterRows(inp: ArtInputs): ArtRow[] {
  const zero = new Uint8Array(MM2_REC);
  const users = new Map<number, number[]>();
  for (let i = 0; i < MM1_MONSTER_COUNT; i++) { const p = mm1PictureOf(inp.mm1Exe, i); users.set(p, [...(users.get(p) ?? []), i]); }
  const mm1F = new Map<number, Feat>();
  for (let i = 0; i < MM1_MONSTER_COUNT; i++) mm1F.set(i, feat(mm2MonsterRecord(mm1MonsterRec(inp.mm1Exe, i), i >> 4, zero, IDENTITY_BAND), i >> 4));
  // MM2 records by picture (the tiers 0..14 MM2's random roll reaches and the rest alike: a picture is a picture)
  const byPic = new Map<number, Feat[]>(), slotPic: number[] = [];
  for (let s = 0; s < 256; s++) {
    const b = inp.mm2Monsters.subarray(s * MM2_REC, s * MM2_REC + MM2_REC), p = b[0x15] & 0x7f;
    slotPic.push(p);
    if (!inp.anm.has(p)) continue;
    byPic.set(p, [...(byPic.get(p) ?? []), feat(b, s >> 4)]);
  }
  const rows: ArtRow[] = [];
  for (const pic of [...users.keys()].sort((a, b) => a - b)) {
    const members = users.get(pic)!;
    // R4's default: the MM2 picture of the slots these records sit in (MONSTER_SLOTS: slot = MM1 index)
    const r4 = new Set(MONSTER_SLOTS.map((idx, s) => (members.includes(idx) ? slotPic[s] : -1)).filter(p => p >= 0));
    const scored = [...byPic.entries()].map(([p, fs]) => {
      let sum = 0, why = ~0;
      for (const i of members) { let best = { d: Infinity, why: 0 }; for (const f of fs) { const q = pair(mm1F.get(i)!, f); if (q.d < best.d) best = q; } sum += best.d; why &= best.why; }
      return { p, d: Math.round((4 * sum) / members.length), why: (why & 0xff) | (r4.has(p) ? WHY_SLOT : 0) };
    }).sort((a, b) => a.d - b.d || a.p - b.p).slice(0, ART_CANDIDATES);
    const row: ArtRow = { kind: ART_MONSTER, index: pic, cand: scored.map(s => s.p), why: scored.map(s => s.why), pick: ART_EGA, reviewed: false };
    if (inp.nesMonsterPictures) row.nes = [...new Set(members.map(i => inp.nesMonsterPictures![i]))].sort((a, b) => a - b);
    if (inp.jpMonsters) row.jp = jpCandidates(inp.jpMonsters, row.cand);
    rows.push(row);
  }
  return rows;
}

/** the area rows: the family the world loads first, then the other indoor families of the same clip layout; the overland: MM2's own drawing */
export function areaRows(inp: ArtInputs): ArtRow[] {
  const sig = (code: number) => FAMILY_FILES[code].map(f => inp.layout(f));
  const ok = (code: number) => sig(code).every(s => s !== null);
  const rows: ArtRow[] = [];
  AREA_KINDS.forEach((_, row) => {
    const types = new Set(screensOfRow(row).map(areaTypeOf)), world = ART_OF_TYPE[[...types][0]];
    if (world === AREA_OVERLAND) { rows.push({ kind: ART_AREA, index: row, cand: [AREA_OVERLAND], why: [WHY_WORLD | WHY_TERRAIN], pick: ART_EGA, reviewed: false }); return; }
    const cand: number[] = [], why: number[] = [];
    if (ok(world)) { cand.push(world); why.push(WHY_WORLD); }
    for (const c of [AREA_TOWN, AREA_CAVE, AREA_CASTLE]) if (c !== world && ok(c) && ok(world) && sig(c).join('|') === sig(world).join('|')) { cand.push(c); why.push(WHY_LAYOUT); }
    rows.push({ kind: ART_AREA, index: row, cand, why, pick: ART_EGA, reviewed: false });
  });
  return rows;
}

export function generateArt(inp: ArtInputs): ArtRow[] {
  const area = areaRows(inp);
  if (inp.nesMonsterPictures) for (const r of area) r.nes = [0];
  if (inp.snesViews) for (const r of area) r.snes = snesAreaTypes(r.index);
  if (inp.jpViews) for (const r of area) r.jp = JP_VIEW_SCREENS.map((_, g) => JP_VIEW + g);
  return [...monsterRows(inp), ...area];
}
/** a row's NES candidates (none for a format-1 row) */
export const nesOf = (r: Pick<ArtRow, 'nes'>): readonly number[] => r.nes ?? [];
/** is `pick` one of the row's choices (EGA, an MM2 candidate or a NES candidate) */
export const isChoice = (r: Pick<ArtRow, 'cand' | 'nes' | 'jp' | 'snes'>, pick: number): boolean =>
  pick === ART_EGA || (pick >= ART_SNES ? snesOf(r).includes(pick - ART_SNES) : pick >= ART_JP ? jpOf(r).includes(pick - ART_JP) : pick >= ART_NES ? nesOf(r).includes(pick - ART_NES) : r.cand.includes(pick));
/** a row's EUR SNES candidates (none for a format < 4 row) */
export const snesOf = (r: Pick<ArtRow, 'snes'>): readonly number[] => r.snes ?? [];
/** a row's JP candidates (none for a format < 3 row) */
export const jpOf = (r: Pick<ArtRow, 'jp'>): readonly number[] => r.jp ?? [];

/** the generated rows with the committed rows' reviews kept (a review is kept only when its pick is still a candidate, or EGA); `drift` lists rows whose
 *  candidates changed */
export function mergeReviews(gen: readonly ArtRow[], old: readonly ArtRow[]): { rows: ArtRow[]; drift: string[] } {
  const drift: string[] = [];
  const rows = gen.map(g => {
    const o = old.find(q => q.kind === g.kind && q.index === g.index);
    if (!o) { drift.push(`${g.kind}:${g.index} new`); return g; }
    // a generation without the NES ROM keeps the table's NES candidates
    let r: ArtRow = g.nes === undefined && o.nes !== undefined ? { ...g, nes: o.nes } : g;
    if (r.jp === undefined && o.jp !== undefined) r = { ...r, jp: o.jp };   // likewise without the JP ROM
    if (r.snes === undefined && o.snes !== undefined) r = { ...r, snes: o.snes };   // and the EUR ROM
    if (o.cand.join() !== r.cand.join() || o.why.join() !== r.why.join()) drift.push(`${r.kind}:${r.index} candidates`);
    if (nesOf(o).join() !== nesOf(r).join()) drift.push(`${r.kind}:${r.index} nes candidates`);
    if (jpOf(o).join() !== jpOf(r).join() && !(o.jp === undefined)) drift.push(`${r.kind}:${r.index} jp candidates`);
    if (snesOf(o).join() !== snesOf(r).join() && !(o.snes === undefined)) drift.push(`${r.kind}:${r.index} snes candidates`);
    const keep = o.reviewed && isChoice(r, o.pick);
    if (o.reviewed && !keep) drift.push(`${r.kind}:${r.index} review dropped (pick no longer a candidate)`);
    return keep ? { ...r, pick: o.pick, reviewed: true } : r;
  });
  for (const o of old) if (!gen.some(r => r.kind === o.kind && r.index === o.index)) drift.push(`${o.kind}:${o.index} gone`);
  return { rows, drift };
}

// ---- the table file ---------------------------------------------------------------------------------------------------------------------------------------------------------------
/** tables/art.ts as text: integers and booleans only, no string literal anywhere (the no-names guard reads the file) */
export function formatArtTable(rows: readonly ArtRow[], fp: ArtFingerprint): string {
  const L = [
    '/**',
    ' * MM1 on the MM2 engine, round R6 (docs/mm1-on-mm2/design.md 6): the MM1 -> MM2 picture table. Generated by tools/mm1-on-mm2/art-review.ts from the',
    ' * user files (candidates ranked by structure, never by name); picks recorded by art-apply.ts from the review sheet. Integers and booleans only.',
    ' * kind 0 = MM1 monster picture (MONPIX entry), kind 1 = world area kind (0 town, 1 cave, 2 castle, 3 dungeon, 4 overland); cand = MM2 picture ids',
    ' * (kind 0) or area art codes (kind 1: 1 town, 2 cave, 3 castle files, 4 MM2 overland drawing); why = reason bits (art.ts WHY_*); pick -1 = MM1 EGA.',
    ' * nes (format 2, R6b) = NES candidates: kind 0 NES picture ids, kind 1 [0] = the NES view; pick 1000 + value = that NES choice.',
    ' * jp (format 3, R6c) = JP SNES candidates: kind 0 asset * 16 + palette nibble, kind 1 none; pick 2000 + value = that JP choice.',
    ' * snes (format 4, R6d) = EUR SNES view candidates: kind 1 EUR area types; pick 4000 + type. Kind 1 jp = 1600 + JP tile-set group (the JP view); pick 2000 + value.',
    ' * A row draws MM2 art only when reviewed is true (user decision 4). Do not edit by hand: run the review sheet, then art-apply.ts.',
    ' */',
    '',
    `export const ART_FINGERPRINT = { mm1Monsters: ${fp.mm1Monsters}, mm1Pictures: ${fp.mm1Pictures}, mm2Pictures: ${fp.mm2Pictures}, areaRows: ${fp.areaRows} };`,
    '',
    `export const ART_VERSION = ${ART_FORMAT_VERSION};`,
    '',
    'export const ART_ROWS = [',
    ...rows.map(r => `  { kind: ${r.kind}, index: ${r.index}, cand: [${r.cand.join(', ')}], why: [${r.why.join(', ')}], nes: [${nesOf(r).join(', ')}], jp: [${jpOf(r).join(', ')}], snes: [${snesOf(r).join(', ')}], pick: ${r.pick}, reviewed: ${r.reviewed} },`),
    '];',
    '',
  ];
  return L.join('\n');
}
/** counts only: no hashes or sizes of retail content */
export interface ArtFingerprint { mm1Monsters: number; mm1Pictures: number; mm2Pictures: number; areaRows: number }
export function artFingerprint(inp: ArtInputs, rows: readonly ArtRow[]): ArtFingerprint {
  return { mm1Monsters: MM1_MONSTER_COUNT, mm1Pictures: rows.filter(r => r.kind === ART_MONSTER).length, mm2Pictures: inp.anm.size, areaRows: rows.filter(r => r.kind === ART_AREA).length };
}

// ---- the user's picks --------------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * The review sheet's picks: one line per reviewed row, `m<picture>=<choice>` or `a<area row>=<choice>`, choice = an MM2 candidate value, `ega`, (R6b)
 * `nes<id>` (monster rows: a NES picture id among the row's `nes`) / `nes` (area rows: the NES view), or (R6c) `jp<value>` (monster rows: a value among the row's `jp`); `#`
 * starts a comment. A line for a value that is not one of the row's candidates is refused (listed in `errors`). Rows without a line keep their state.
 */
export function applyPicks(rows: readonly ArtRow[], text: string): { rows: ArtRow[]; applied: number; errors: string[] } {
  const out = rows.map(r => ({ ...r })), errors: string[] = [];
  let applied = 0;
  for (const [n, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const m = /^([ma])\s*(\d+)\s*=\s*(ega|-1|nes\d*|jpv\d+|jp\d+|eu\d+|\d+)$/i.exec(line);
    if (!m) { errors.push(`line ${n + 1}: not row=choice`); continue; }
    const kind = m[1].toLowerCase() === 'm' ? ART_MONSTER : ART_AREA, index = Number(m[2]);
    const nes = /^nes(\d*)$/i.exec(m[3]), jpv = /^jpv(\d+)$/i.exec(m[3]), eu = /^eu(\d+)$/i.exec(m[3]), jp = /^jp(\d+)$/i.exec(m[3]) ?? (jpv ? [m[3], String(JP_VIEW + Number(jpv[1]))] : null);
    const pick = /^(ega|-1)$/i.test(m[3]) ? ART_EGA : eu ? ART_SNES + Number(eu[1]) : jp ? ART_JP + Number(jp[1]) : nes ? ART_NES + (nes[1] === '' ? 0 : Number(nes[1])) : Number(m[3]);
    const r = out.find(q => q.kind === kind && q.index === index);
    if (!r) { errors.push(`line ${n + 1}: no such row`); continue; }
    if (nes && (nes[1] === '') !== (kind === ART_AREA)) { errors.push(`line ${n + 1}: monster rows take nes<id>, area rows nes`); continue; }
    if (jp && (kind === ART_AREA) !== (Number(jp[1]) >= JP_VIEW)) { errors.push(`line ${n + 1}: monster rows take jp<value>, area rows jpv<group>`); continue; }
    if (eu && kind !== ART_AREA) { errors.push(`line ${n + 1}: only area rows have an EUR view`); continue; }
    if (!nes && !jp && !eu && pick >= ART_NES) { errors.push(`line ${n + 1}: not a choice`); continue; }
    if (!isChoice(r, pick)) { errors.push(`line ${n + 1}: ${m[3]} is not a candidate of this row`); continue; }
    r.pick = pick; r.reviewed = true; applied++;
  }
  return { rows: out, applied, errors };
}
/** a pick as the picks file writes it */
export const pickWord = (kind: number, pick: number): string => pick === ART_EGA ? 'ega' : pick >= ART_SNES ? `eu${pick - ART_SNES}` : pick >= ART_JP + JP_VIEW && kind === ART_AREA ? `jpv${pick - ART_JP - JP_VIEW}` : pick >= ART_JP ? `jp${pick - ART_JP}` : pick >= ART_NES ? (kind === ART_AREA ? 'nes' : `nes${pick - ART_NES}`) : String(pick);
/** the row id the review sheet and the picks file use */
export const rowId = (r: Pick<ArtRow, 'kind' | 'index'>): string => `${r.kind === ART_MONSTER ? 'm' : 'a'}${r.index}`;

// ---- the gate ---------------------------------------------------------------------------------------------------------------------------------------------------------------
/** what to draw for a row: MM2 / NES art only for a reviewed row with such a pick (user decision 4); else MM1's EGA art. `nes` value: the NES picture
 *  id (monster rows) or 0 (area rows: the NES view) */
export type ArtChoice = { src: 'mm2'; value: number } | { src: 'nes'; value: number } | { src: 'jp'; value: number } | { src: 'snes'; value: number } | { src: 'ega' };
export function gate(rows: readonly ArtRow[], kind: number, index: number): ArtChoice {
  const r = rows.find(q => q.kind === kind && q.index === index);
  if (!r || !r.reviewed || r.pick === ART_EGA || !isChoice(r, r.pick)) return { src: 'ega' };
  return r.pick >= ART_SNES ? { src: 'snes', value: r.pick - ART_SNES } : r.pick >= ART_JP ? { src: 'jp', value: r.pick - ART_JP } : r.pick >= ART_NES ? { src: 'nes', value: r.pick - ART_NES } : { src: 'mm2', value: r.pick };
}
/** a choice as drawn when the NES ROM is (not) available: a NES choice without the ROM falls back to MM1's EGA art (R6b) */
export const withRom = (c: ArtChoice, haveNesRom: boolean, haveJpRom = false, haveEurRom = false): ArtChoice =>
  (c.src === 'nes' && !haveNesRom) || (c.src === 'jp' && !haveJpRom) || (c.src === 'snes' && !haveEurRom) ? { src: 'ega' } : c;
/** the encounter picture of world monster `id` (opcode 0x12 / the group's slot id): MM1 picture `img` for the EGA path, the MM2 picture when the row is reviewed;
 *  null for MM2's own records past MM1's slots (no MM1 rule reaches them) */
export function monsterArt(rows: readonly ArtRow[], mm1Exe: Uint8Array, id: number): { img: number; choice: ArtChoice } | null {
  const idx = MONSTER_SLOTS[id] ?? -1;
  if (idx < 0) return null;
  const img = mm1PictureOf(mm1Exe, idx);
  return { img, choice: gate(rows, ART_MONSTER, img) };
}
/** the view of MM1 screen `s`: the MM2 family / overland drawing or the NES view when its area row is reviewed, else MM1's EGA walls */
export const areaArt = (rows: readonly ArtRow[], s: number): ArtChoice => gate(rows, ART_AREA, areaRowOf(s));
/** a `.32` name the view redraw asked for, with an indoor family substituted (presentation only: the families share the clip layout) */
export function familyFile(file: string, family: number): string {
  const to = FAMILY_FILES[family];
  if (!to) return file;
  for (const fs of Object.values(FAMILY_FILES)) { const i = fs.indexOf(file); if (i >= 0) return to[i]; }
  return file;
}
/** counts for the status line */
export function reviewedCount(rows: readonly ArtRow[]): { reviewed: number; mm2: number; nes: number; jp: number; snes: number; total: number } {
  return { reviewed: rows.filter(r => r.reviewed).length, mm2: rows.filter(r => r.reviewed && r.pick !== ART_EGA && r.pick < ART_NES).length,
    nes: rows.filter(r => r.reviewed && r.pick >= ART_NES && r.pick < ART_JP).length, jp: rows.filter(r => r.reviewed && r.pick >= ART_JP && r.pick < ART_SNES).length, snes: rows.filter(r => r.reviewed && r.pick >= ART_SNES).length, total: rows.length };
}
