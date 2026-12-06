/**
 * MM1 on the MM2 engine (non-canonical, rebalanced): the dev-only shell entry of round R1 (docs/mm1-on-mm2/design.md 7.3). It needs **both** titles' files: it
 * looks in the data root for MM1 DOS under `mm1/dosega/` (or `mm1/`) and MM2 Amiga under `mm2/amiga/data/` (or `mm2/`), and in a combined `mm1-on-mm2/`
 * directory with `mm1/` and `mm2/` links. Load = the MM2 engine's own load, then `buildWorld` (world.ts). The engine is MM2's, unchanged, with the world's
 * optional hooks. Round R2 adds MM1's special-cell events translated at load into MM2 scripts (translate/, ext.ts); R4 MM1's monsters and items as MM2
 * records, MM1's town services, an empty roster and a new game through MM2's front end (creation with MM2's 8 classes) into Sorpigal; saves carry a world
 * fingerprint. The picture is MM1's EGA walker view in play and MM2's front end in front mode; R6: the view and the encounter picture go through the art
 * table's reviewed-row gate (art.ts, tables/art.ts): MM2 art only for rows the user reviewed, MM1 EGA art otherwise.
 */
import { Mm2Engine, REQUIRED as MM2_REQUIRED, describeEvent, type Mm2View, type Mm2Event, type Mm2World } from '../mm2/remake/engine';
import { MM2_KEYMAP } from '../mm2/remake/shell-entry';
import { Mm2Keys, hudLines } from '../mm2/remake/keys';
import type { Engine, FileSet, Detection, CoverageRow } from '../remake/engine';
import type { EngineEntry } from '../remake/registry';
import { readMm1, buildWorld, mm1InputOf, subSet, MM1_PREFIXES, MM2_PREFIXES, MM1_REQUIRED, type M1m2World } from './world';
import { HP_SETTINGS, parseHpSetting, hpSettingOf, type HpSetting } from './hp-option';
import { HPOPT, STATE_LEN } from './ext';
import type { Mm2State, Mm2Cmd } from '../mm2/remake/engine';

/** R5e: the HP setting command (the view's F7 at the front end, or a new game's `hp` option): taken only while the game is still at MM2's front end (before
 *  the party sets out), so a running game's setting stays the one it was started with */
export type M1m2Cmd = Mm2Cmd | { kind: 'm1m2hp'; setting: HpSetting };
/** R5e: new-game options = the MM2 engine's plus `hp` (the HP setting, default Normal) */
export type M1m2NewGame = Parameters<typeof Mm2Engine.newGame>[2] & { hp?: HpSetting };


/** the first pair of prefixes under which both file sets are complete (sizes only), or null */
export function findPair(fs: FileSet): { mm1: string; mm2: string } | null {
  const ok = (pre: string, req: Record<string, number>) => Object.entries(req).every(([n, sz]) => fs.size(pre + n) === sz);
  for (const a of MM1_PREFIXES) if (ok(a, MM1_REQUIRED) && fs.has(a + 'SORPIGAL.OVR')) for (const b of MM2_PREFIXES) if (ok(b, MM2_REQUIRED)) return { mm1: a, mm2: b };
  return null;
}

const COVERAGE: CoverageRow[] = [
  { area: 'MM2 rules (movement, map loader, battles, services, front end)', grade: 'harness', note: 'the MM2 engine unchanged (tools/mm2/remake/engine.ts); see its own coverage' },
  { area: 'World builder: MM1 map, attrib from getod bytes, area ranges, exits, entry squares, door locks, hybrid overland, solid edges, empty event file', grade: 'code', note: 'tools/mm1-on-mm2/world.ts; walk parity with MM1 Step (harness) in __tests__/world.test.ts' },
  { area: 'MM1 events: translator core (R2)', grade: 'code', note: 'tools/mm1-on-mm2/translate/: handlers lifted and emitted as MM2 scripts + extension calls at load; each translated handler graded against the MM1 interpreter (__tests__/translate.test.ts, differential); untranslated handlers log and do nothing' },
  { area: 'MM1 events: fixed fights, party loops, member fields, statues, gates by reference (R3)', grade: 'code', note: 'graded same in the differential; gates run on the user\'s overlay (gate-run.ts), never decoded' },
  { area: 'MM1 monsters and items as MM2 records; item bridge, condition bijection (R4)', grade: 'code', note: 'content.ts, tables/monsters.ts, tables/items.ts (R4b: the 21 overflow items own records 256..276 through the engine\'s optional item page H6); round trips in __tests__/content.test.ts' },
  { area: 'Town services: blacksmith, temple, tavern food, loot rows, Fly / Nature\'s Gate; invented guild and skill squares (R4)', grade: 'code', note: 'town.ts, translate/services.ts (MM2 opcodes, own texts); MM2 halls have no level limit' },
  { area: 'New game: MM2 front end into Sorpigal, empty roster; save fingerprint (R4)', grade: 'code', note: 'shell-entry.ts' },
  { area: 'Training halls by MM1 progression; HP-per-level setting (R5e)', grade: 'code', note: 'hp-option.ts: hall rows permuted in the world\'s data image (rules untouched); the setting through the engine\'s optional hook H7 (trainHp), saved in the extension state' },
  { area: 'Art: MM1 -> MM2 picture table with a reviewed-row gate (R6)', grade: 'code', note: 'art.ts, tables/art.ts (integers); candidates by structure (hyp ranking); MM1 EGA until the user reviews a row (npm run m1m2:art-review, art-apply.ts); MM1 monster pictures by the game\'s own monstpix, MM2 views by the game\'s view redraw' },
];

export const M1m2Engine: Engine<M1m2World, unknown, unknown, Mm2Event, Mm2View> = {
  ...(Mm2Engine as unknown as Engine<M1m2World, unknown, unknown, Mm2Event, Mm2View>),
  id: 'mm1-on-mm2',
  detect(files: FileSet): Detection | null {
    const p = findPair(files);
    if (!p) return null;
    const exe = files.read(p.mm2 + 'mm2');
    if (exe && (exe[0] !== 0 || exe[1] !== 0 || exe[2] !== 3 || exe[3] !== 0xf3)) return null;
    return { engine: 'mm1-on-mm2', variant: 'dosega+amiga', title: 'Might and Magic I on the MM2 engine (non-canonical, rebalanced; dev)',
      evidence: [...Object.entries(MM1_REQUIRED).map(([n, s]) => `${p.mm1}${n} ${s} bytes`), ...Object.entries(MM2_REQUIRED).map(([n, s]) => `${p.mm2}${n} ${s} bytes`)] };
  },
  load(files: FileSet, variant: string): M1m2World {
    if (variant !== 'dosega+amiga') throw new Error(`mm1-on-mm2: unknown variant ${variant}`);
    const p = findPair(files);
    if (!p) throw new Error('mm1-on-mm2: needs MM1 (DOS) and MM2 (Amiga) files');
    const mm2 = Mm2Engine.load(subSet(files, p.mm2), 'amiga') as Mm2World;
    return buildWorld(readMm1(mm1InputOf(subSet(files, p.mm1))), mm2);
  },
  coverage(): CoverageRow[] { return COVERAGE; },
  /** R5c: a new game starts at the calibration's encounter difficulty (tables/balance.ts `difficulty`, the world's `difficulty`); an explicit option wins */
  newGame(world: M1m2World, seed: number, opts?: unknown) {
    const o = (opts ?? {}) as M1m2NewGame;
    const st = Mm2Engine.newGame(world, seed, { difficulty: world.difficulty, ...o }) as Mm2State;
    if (o.hp && st.ext) st.ext[HPOPT] = o.hp;   // R5e
    return st;
  },
  step(st: unknown, cmds: unknown) {
    const s = st as Mm2State, rest: Mm2Cmd[] = [], ev: Mm2Event[] = [];
    const flush = () => { if (rest.length) ev.push(...Mm2Engine.step(s, rest.splice(0))); };
    for (const c of cmds as M1m2Cmd[]) {
      if (c.kind !== 'm1m2hp') { rest.push(c); continue; }
      flush();
      const ok = s.mode === 'front' && !!s.ext && s.ext.length > HPOPT && c.setting >= 0 && c.setting < HP_SETTINGS.length;
      if (ok) s.ext![HPOPT] = c.setting;
      ev.push({ tick: s.tick, what: ok ? 'm1m2-hp' : 'refused', ...(ok ? { setting: c.setting } : { cmd: 'm1m2hp', why: s.mode }) } as Mm2Event);
    }
    flush();
    return ev;
  },
  save(st: unknown): Uint8Array {
    const o = JSON.parse(new TextDecoder().decode(Mm2Engine.save(st as Parameters<typeof Mm2Engine.save>[0])));
    o.m1m2 = worldFingerprint((st as { world: M1m2World }).world);
    return new TextEncoder().encode(JSON.stringify(o));
  },
  restore(world: M1m2World, bytes: Uint8Array) {
    const o = JSON.parse(new TextDecoder().decode(bytes));
    if (o.m1m2 !== worldFingerprint(world)) throw new Error('mm1-on-mm2: the save was made with another world build (other files, tables or translator)');
    const st = Mm2Engine.restore(world, bytes) as Mm2State;
    // R5e: a state saved before the HP setting is one byte short: it loads as Normal
    if (st.ext && st.ext.length < STATE_LEN) { const x = new Uint8Array(STATE_LEN); x.set(st.ext); st.ext = x; }
    return st;
  },
};

/** R4: the world a save belongs to: FNV-1a over every buffer the builder made (map, attrib, event file, monsters, items, the item page, data image) and the
 *  builder version (5 = R4b: the item page; 6 = R5e: the hall rows; 7 = R5f: the tier-base row; 8 = R7: no weapon-immune monster records) */
export const WORLD_BUILD = 8;
const FP = new WeakMap<object, string>();
export function worldFingerprint(w: M1m2World): string {
  let f = FP.get(w);
  if (f) return f;
  let h = 0x811c9dc5 ^ WORLD_BUILD;
  for (const b of [w.map, w.attribRaw, w.evf, w.monstersRaw, w.itemsRaw, w.xitems?.raw ?? new Uint8Array(0), Uint8Array.from((w.xitems?.keys ?? []).flatMap(k => [k >> 8, k & 0xff])), w.img]) { for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193) >>> 0; h = Math.imul(h ^ b.length, 0x01000193) >>> 0; }
  f = `w${WORLD_BUILD}-${h.toString(16).padStart(8, '0')}`;
  FP.set(w, f);
  return f;
}

const flag = (name: string) => typeof location !== 'undefined' && new URLSearchParams(location.search).has(name);
const query = (name: string) => (typeof location !== 'undefined' ? new URLSearchParams(location.search).get(name) : null);
/** R5e: the HP setting a page asks for (`?m1m2hp=100|75|50`), else Normal; the view's F7 at the front end changes it and keeps it in the title store */
export const queryHp = (): HpSetting => parseHpSetting(query('m1m2hp')) ?? 0;
export { hpSettingOf };

export const m1m2Entry: EngineEntry = {
  id: 'mm1-on-mm2',
  title: 'Might and Magic I on the MM2 engine (non-canonical, rebalanced; dev)',
  dataDirs: ['', 'mm1-on-mm2'],
  engine: M1m2Engine,
  hints: {
    // R8: the surface (MM2's screen) takes the game's keys first; the old walker map stays for keys the screen does not list, without its debug M fight
    keymap: Object.fromEntries(Object.entries(MM2_KEYMAP).filter(([code]) => code !== 'KeyM')),
    help: 'Dev build (rounds R4-R5e): MM1\'s 55 screens, monsters, items and town services on the MM2 engine with MM2 rules. A new game starts at MM2\'s front end: make characters (MM2\'s 8 classes) from the title menu, pick them on the roster screen (Ctrl-letters) and Z sets out from Sorpigal. Beside each inn: a guild (invented); Sorpigal also has the two skill teachers. MM1 special cells run translated scripts. Training halls follow MM1\'s progression (Sorpigal half HP rate and 1x price, Portsmith and Algary two thirds and 2x, Erliquin three quarters and 3x, Dusk full and 5x). HP per level: F7 at the title (before setting out) cycles Normal / Hardy foes (75%) / MM1 attrition (50%), kept for later new games; ?m1m2hp=100|75|50 sets it from the page. R8: the game is played on MM2\'s own screen (options list, event text, services, the encounter prompt, battle, game over; M = the auto-map), with MM1\'s EGA walker view in its 3D window and MM1\'s monster picture in its monster box; a picture row the user reviewed (npm run m1m2:art-review) draws MM2\'s art instead. New characters start with the gold of MM2\'s first pre-made roster character (read from your roster.dat). Esc leaves a typed-word / letter gate that keeps asking (no answer is given). ?hud=1 shows the MM2 debug HUD; ?front=0 starts in Sorpigal with six blank roster records (debug).',
    describeEvent: (e: Mm2Event) => { const t = e.what === 'm1m2-hp' ? `HP per level: ${HP_SETTINGS[e.setting as number].label}` : describeEvent(e); return t ? `${e.tick} ${t}` : null; },
    hud: (v: Mm2View) => (flag('hud') ? hudLines(v, new Mm2Keys(), []).filter(l => !l.startsWith('W/S move')).slice(0, 18) : []),
    newGameOptions: { ...(query('front') === '0' ? { front: false, screen: 0 } : { front: true }), hp: queryHp() },
    viewFactory: async ctx => (await import('./view')).createM1m2View(ctx),
  },
};
