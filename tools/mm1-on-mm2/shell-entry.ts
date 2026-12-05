/**
 * MM1 on the MM2 engine (non-canonical, rebalanced): the dev-only shell entry of round R1 (docs/mm1-on-mm2/design.md 7.3). It needs **both** titles' files: it
 * looks in the data root for MM1 DOS under `mm1/dosega/` (or `mm1/`) and MM2 Amiga under `mm2/amiga/data/` (or `mm2/`), and in a combined `mm1-on-mm2/`
 * directory with `mm1/` and `mm2/` links. Load = the MM2 engine's own load, then `buildWorld` (world.ts). The engine is MM2's, unchanged, with the world's
 * optional hooks. Round R2 adds MM1's special-cell events translated at load into MM2 scripts (translate/, ext.ts); MM2's monsters / items / roster, and
 * MM1's EGA walker picture (no MM2 art before the art review).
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
  { area: 'MM1 events: fixed fights, party loops, member fields, statues, gates (R3)', grade: 'open', note: 'untranslated this round (inert with a log line); gates are never lifted' },
  { area: 'MM1 monsters, items, services, balance, art', grade: 'open', note: 'rounds R4-R6: MM2 content for now' },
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
};

const flag = (name: string) => typeof location !== 'undefined' && new URLSearchParams(location.search).has(name);

export const m1m2Entry: EngineEntry = {
  id: 'mm1-on-mm2',
  title: 'Might and Magic I on the MM2 engine (non-canonical, rebalanced; dev)',
  dataDirs: ['', 'mm1-on-mm2'],
  engine: M1m2Engine,
  hints: {
    keymap: MM2_KEYMAP,
    help: 'Dev build (round R2, events core): MM1\'s 55 screens on the MM2 engine; MM2 rules, monsters and party; MM1 special cells run translated scripts (about half of them; the rest do nothing and log). Cursor keys / W S Q E move and turn. The picture is MM1\'s own EGA walker view. ?hud=1 shows the MM2 debug HUD.',
    describeEvent: (e: Mm2Event) => { const t = describeEvent(e); return t ? `${e.tick} ${t}` : null; },
    hud: (v: Mm2View) => (flag('hud') ? hudLines(v, new Mm2Keys(), []).filter(l => !l.startsWith('W/S move')).slice(0, 18) : []),
    newGameOptions: { front: false, screen: 0 },
    viewFactory: async ctx => (await import('./view')).createM1m2View(ctx),
  },
};
