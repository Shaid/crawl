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
  newGame(world: M1m2World, seed: number, opts?: unknown) { return Mm2Engine.newGame(world, seed, { difficulty: world.difficulty, ...((opts as object) ?? {}) }); },
  save(st: unknown): Uint8Array {
    const o = JSON.parse(new TextDecoder().decode(Mm2Engine.save(st as Parameters<typeof Mm2Engine.save>[0])));
    o.m1m2 = worldFingerprint((st as { world: M1m2World }).world);
    return new TextEncoder().encode(JSON.stringify(o));
  },
  restore(world: M1m2World, bytes: Uint8Array) {
    const o = JSON.parse(new TextDecoder().decode(bytes));
    if (o.m1m2 !== worldFingerprint(world)) throw new Error('mm1-on-mm2: the save was made with another world build (other files, tables or translator)');
    return Mm2Engine.restore(world, bytes);
  },
};

/** R4: the world a save belongs to: FNV-1a over every buffer the builder made (map, attrib, event file, monsters, items, the item page, data image) and the
 *  builder version (5 = R4b: the item page) */
export const WORLD_BUILD = 5;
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

export const m1m2Entry: EngineEntry = {
  id: 'mm1-on-mm2',
  title: 'Might and Magic I on the MM2 engine (non-canonical, rebalanced; dev)',
  dataDirs: ['', 'mm1-on-mm2'],
  engine: M1m2Engine,
  hints: {
    keymap: MM2_KEYMAP,
    help: 'Dev build (round R4, content): MM1\'s 55 screens, monsters, items and town services on the MM2 engine with MM2 rules. A new game starts at MM2\'s front end: make characters (MM2\'s 8 classes) from the title menu, pick them on the roster screen (Ctrl-letters) and Z sets out from Sorpigal. Beside each inn: a guild (invented); Sorpigal also has the two skill teachers. MM1 special cells run translated scripts. Cursor keys / W S Q E move and turn. The picture is MM1\'s own EGA walker view with MM1\'s monster pictures; a picture row the user reviewed (npm run m1m2:art-review) draws MM2\'s art instead. ?hud=1 shows the MM2 debug HUD; ?front=0 starts in Sorpigal with six blank roster records (debug).',
    describeEvent: (e: Mm2Event) => { const t = describeEvent(e); return t ? `${e.tick} ${t}` : null; },
    hud: (v: Mm2View) => (flag('hud') ? hudLines(v, new Mm2Keys(), []).filter(l => !l.startsWith('W/S move')).slice(0, 18) : []),
    newGameOptions: typeof location !== 'undefined' && new URLSearchParams(location.search).get('front') === '0' ? { front: false, screen: 0 } : { front: true },
    viewFactory: async ctx => (await import('./view')).createM1m2View(ctx),
  },
};
