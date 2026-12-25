/** The shell contract with a tiny in-test engine (no retail data, no DOM): detection, load, step, slots, coverage; with null controls. */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Engine, FileSet, Detection } from './engine';
import { Registry, type EngineEntry } from './registry';
import { detectAll, memorySource, withFiles, LazyFileSet, MAX_FETCHES, type DataSource } from './detect';
import { GameSession } from './session';
import { SlotStore, SlotError, memoryKV, importSlot, slotListKey, AUTOSAVE } from './slots';
import { loadSettings, saveSettings, titleStore } from './settings';
import { pictureScale, pictureSize } from './layout';
import { registry } from './engines';

// ---- the fake engine: files `fake.dat` ('FAKE' + 4 table bytes); state = position on a line, moved by 'right' / 'left' ----
interface FWorld { table: Uint8Array; sum: number }
interface FState { x: number; world: number; t: number }
type FCmd = 'left' | 'right'; type FEv = { what: string; x: number };
const fake: Engine<FWorld, FState, FCmd, FEv, { x: number }> = {
  id: 'fake',
  timing: { tickMs: 100 },
  detect(f: FileSet): Detection | null {
    if (f.size('fake.dat') !== 8) return null;
    const b = f.read('fake.dat')!; if (String.fromCharCode(...b.subarray(0, 4)) !== 'FAKE') return null;
    return { engine: 'fake', variant: 'v1', title: 'Fake Game', evidence: ['fake.dat 8 B'] };
  },
  load(f) { const b = f.read('fake.dat')!; return { table: b.slice(4), sum: b[4] + b[5] + b[6] + b[7] }; },
  newGame(w, seed) { return { x: seed % 10, world: w.sum, t: 0 }; },
  step(s, cmds) { s.t++; const ev: FEv[] = []; for (const c of cmds) { s.x += c === 'right' ? 1 : -1; ev.push({ what: 'moved', x: s.x }); } return ev; },
  view: s => ({ x: s.x }),
  save: s => new TextEncoder().encode(JSON.stringify(s)),
  restore(w, bytes) { const s = JSON.parse(new TextDecoder().decode(bytes)) as FState; if (s.world !== w.sum) throw new Error('save belongs to a different world'); return s; },
  coverage: () => [{ area: 'moving', grade: 'harness' }, { area: 'fighting', grade: 'open', note: 'not done' }],
};
const entry: EngineEntry = {
  id: 'fake', title: 'Fake Game', dataDirs: ['fake/v1'], engine: fake,
  hints: { keymap: { KeyD: { cmd: 'right', repeat: true }, KeyA: { cmd: 'left', repeat: true } }, describeEvent: (e: FEv, st?: FState) => `moved to ${e.x}${st ? ` at t${st.t}` : ''}`, hud: (v: { x: number }) => [`x=${v.x}`], regions: { PAL: 100, NTSC: 120 } },
};
const dat = (table: number[]) => new Uint8Array([70, 65, 75, 69, ...table]);
const src = (table = [1, 2, 3, 4]) => memorySource({ 'fake/v1/fake.dat': dat(table), 'other/readme.txt': new Uint8Array(3) });
const assets = { json: async () => null };

async function open(s: DataSource, kv = memoryKV(), o = {}) {
  const rep = await detectAll(s, [entry]);
  expect(rep.found.length).toBe(1);
  const session = await GameSession.open(rep.found[0], s, assets, new SlotStore(kv), o);
  session.newGame(3);
  return { session, kv };
}

describe('registry', () => {
  it('registering is one entry; a duplicate or a mismatched engine id is refused', () => {
    const r = new Registry([entry]); expect(r.all().map(e => e.id)).toEqual(['fake']);
    expect(() => r.register(entry)).toThrow(/twice/);
    expect(() => new Registry([{ ...entry, id: 'other' }])).toThrow(/wraps/);
  });
  it('the shipped registry lists Black Crypt', () => { expect(registry.get('blackcrypt')?.dataDirs).toContain('blackcrypt/amiga'); });
});

describe('detection', () => {
  it('finds the game from names, sizes and a structural check; reports its coverage', async () => {
    const rep = await detectAll(src(), [entry]);
    expect(rep.missing).toEqual([]);
    expect(rep.found[0].detection).toMatchObject({ engine: 'fake', variant: 'v1', title: 'Fake Game' });
    expect(entry.engine.coverage().map(c => c.grade)).toEqual(['harness', 'open']);
  });
  it('null: a missing file, a wrong size, a wrong magic, an empty directory -> not detected', async () => {
    for (const files of [{ 'fake/v1/other.dat': dat([1, 2, 3, 4]) }, { 'fake/v1/fake.dat': new Uint8Array(9) }, { 'fake/v1/fake.dat': new Uint8Array(8) }, {}]) {
      const rep = await detectAll(memorySource(files as Record<string, Uint8Array>), [entry]);
      expect(rep.found).toEqual([]); expect(rep.missing.map(m => m.entry.id)).toEqual(['fake']);
    }
  });
  it('a throwing detect() counts as not detected and is reported', async () => {
    const bad: EngineEntry = { ...entry, engine: { ...fake, detect: () => { throw new Error('boom'); } } };
    const rep = await detectAll(src(), [bad]); expect(rep.found).toEqual([]); expect(rep.missing[0].error).toMatch(/boom/);
  });
  it('bytes are fetched only for files the engine reads (sizes alone answer a size-only detect)', async () => {
    const reads: string[] = []; const s = src(); const spy: DataSource = { list: () => s.list(), read: p => { reads.push(p); return s.read(p); } };
    const sizeOnly: EngineEntry = { ...entry, engine: { ...fake, detect: f => (f.size('fake.dat') === 8 ? { engine: 'fake', variant: 'v1', title: 'Fake Game', evidence: ['x'] } : null) } };
    await detectAll(spy, [sizeOnly]); expect(reads).toEqual([]);
    await detectAll(spy, [entry]); expect(reads).toEqual(['fake/v1/fake.dat']);
  });
});

describe('session: loop, regions, key map', () => {
  it('loads the world, steps on the engine clock with keys, logs events, honours the region', async () => {
    const { session } = await open(src());
    expect(session.hudLines()).toEqual(['x=3']);
    expect(session.update(99)).toBe(0); session.loop.keyDown('KeyD');
    expect(session.update(1)).toBe(1); expect(session.view().x).toBe(4);
    expect(session.logLines).toEqual(['moved to 4 at t1']);   // the entry reads the state after the tick (BC: the party's names)
    session.loop.keyUp('KeyD');
    session.setRegion('NTSC'); expect(session.tickMs).toBe(120);
    expect(session.update(119)).toBe(0); expect(session.update(1)).toBe(1);
  });
  it('null: an unmapped key does nothing', async () => {
    const { session } = await open(src()); session.loop.keyDown('KeyZ'); session.update(500); expect(session.view().x).toBe(3);
  });
});

describe('save slots', () => {
  it('the slot list key changes only with the list (the page rebuilds its buttons then, not on every tick); null control: playing on leaves it alone', async () => {
    const { session, kv } = await open(src()); const store = new SlotStore(kv);
    const k0 = slotListKey(store.list('fake'));
    session.loop.command('right'); session.update(100);
    expect(slotListKey(store.list('fake'))).toBe(k0);                       // ticks alone: same list
    session.saveSlot('one'); const k1 = slotListKey(store.list('fake'));
    expect(k1).not.toBe(k0);
    session.loop.command('right'); session.update(100); expect(slotListKey(store.list('fake'))).toBe(k1);
    session.saveSlot('one'); expect(slotListKey(store.list('fake'))).not.toBe(k1);   // overwritten: tick / time differ
    store.remove('fake', 'one'); expect(slotListKey(store.list('fake'))).toBe(k0);
  });
  it('save, move on, load: state and the re-loaded world come back; autosave and export / import too', async () => {
    const { session, kv } = await open(src()); const store = new SlotStore(kv);
    session.loop.command('right'); session.update(100);
    const rec = session.saveSlot('one'); expect(rec).toMatchObject({ engine: 'fake', variant: 'v1', name: 'one' });
    session.loop.command('right'); session.update(100); expect(session.view().x).toBe(5);
    const w0 = session.world; await session.loadSlot('one');
    expect(session.view().x).toBe(4); expect(session.world).not.toBe(w0);   // the world is re-read from the files
    expect(store.list('fake').map(r => r.name)).toEqual(['one']);
    const bytes = session.exportSlot('portable');
    session.loop.command('left'); session.update(100); expect(session.view().x).toBe(3);
    await session.importFile(bytes); expect(session.view().x).toBe(4);
    const auto = await open(src(), memoryKV(), { autosaveSec: 1 }); auto.session.update(1000); auto.session.update(1000);
    expect(new SlotStore(auto.kv).get('fake', AUTOSAVE)).toBeNull();      // nobody has touched it: it must not take an older autosave's place
    auto.session.loop.command('right'); auto.session.update(1000);
    expect(new SlotStore(auto.kv).get('fake', AUTOSAVE)).not.toBeNull();
    store.remove('fake', 'one'); expect(store.get('fake', 'one')).toBeNull();
  });
  it('a lost game does not take the place of the last autosave', async () => {
    const { session, kv } = await open(src(), memoryKV(), { autosaveSec: 1 }), kept = () => new SlotStore(kv).get('fake', AUTOSAVE)!.data;
    session.engine = { ...fake, over: (s: FState) => s.x > 100 };
    session.loop.command('right'); session.update(1000);
    const good = kept();
    (session.state as FState).x = 101; session.update(1000); session.update(1000);
    expect(kept()).toBe(good);
    (session.state as FState).x = 7; session.update(1000);        // control: a game that goes on is saved
    expect(kept()).not.toBe(good);
  });
  it('every save of a game carries that game\'s id in the slot, not in the engine\'s bytes; a new game and a fresh state saved for later get their own; an old slot gets a steady one', async () => {
    const { session, kv } = await open(src()), store = new SlotStore(kv), g1 = session.gameId; expect(g1).not.toBe('');
    const a = session.saveSlot('a'); session.loop.command('right'); session.update(100); session.saveSlot('b'); session.saveSlot('fresh', session.state, true);
    expect(a.game).toBe(g1); expect(atob(a.data)).not.toContain(g1);
    session.newGame(3); const g2 = session.gameId; expect(g2).not.toBe(g1);
    for (const n of ['a', 'b']) { await session.loadSlot(n); expect(session.gameId).toBe(g1); }
    await session.loadSlot('fresh'); expect([g1, g2]).not.toContain(session.gameId);
    const { game: _g, ...old } = store.get('fake', 'a')!; await session.restoreRecord(old); const o1 = session.gameId; expect([g1, g2, '']).not.toContain(o1); session.newGame(3); await session.restoreRecord(old); expect(session.gameId).toBe(o1);
    await expect(session.restoreRecord({ ...old, engine: 'other', game: 'x' })).rejects.toThrow(SlotError); expect(session.gameId).toBe(o1);   // null control: a refused load changes nothing
  });
  it('null: restoring a save made against a different world fails cleanly and leaves the game alone', async () => {
    const a = await open(src([1, 2, 3, 4])); a.session.loop.command('right'); a.session.update(100);
    const bytes = a.session.exportSlot();
    const b = await open(src([9, 9, 9, 9])); const before = b.session.view().x;   // same files, different content: same name/size evidence
    await expect(b.session.importFile(bytes)).rejects.toThrow(SlotError);
    expect(b.session.lastError).toMatch(/different world|restored/);
    expect(b.session.view().x).toBe(before);
  });
  it('null: wrong engine, wrong variant, wrong install, garbage and a missing slot are refused', async () => {
    const { session } = await open(src()); const rec = importSlot(session.exportSlot());
    for (const bad of [{ ...rec, engine: 'other' }, { ...rec, variant: 'v2' }, { ...rec, fingerprint: 'fake/v1/other' }]) await expect(session.restoreRecord(bad)).rejects.toThrow(SlotError);
    await expect(session.importFile(new TextEncoder().encode('not json'))).rejects.toThrow(SlotError);
    await expect(session.importFile(new TextEncoder().encode('{"format":"x"}'))).rejects.toThrow(SlotError);
    await expect(session.loadSlot('nope')).rejects.toThrow(/no slot/);
    await expect(session.restoreRecord({ ...rec, data: btoa('{{') })).rejects.toThrow(/could not be restored/);
  });
});

describe('picture scaling (layout.ts)', () => {
  it('fit: the largest aspect-correct size; integer: the largest whole multiple, fit below 1x; the narrower side decides', () => {
    expect(pictureScale(1000, 2000, 320, 200, 'fit')).toBeCloseTo(3.125); expect(pictureScale(1000, 2000, 320, 200, 'integer')).toBe(3);
    expect(pictureScale(2000, 450, 320, 200, 'fit')).toBeCloseTo(2.25); expect(pictureScale(2000, 450, 320, 200, 'integer')).toBe(2);
    expect(pictureScale(200, 900, 320, 200, 'integer')).toBeCloseTo(0.625);
    expect(pictureScale(1000, Infinity, 320, 210, 'fit')).toBeCloseTo(3.125);
    expect(pictureScale(0, 0, 320, 200, 'fit')).toBe(1);
    expect(pictureSize(320, 210, 2.5)).toEqual({ width: 800, height: 525 });
  });
});

describe('settings', () => {
  it('round trip and clamping; junk falls back to defaults', () => {
    const kv = memoryKV(); expect(loadSettings(kv)).toMatchObject({ region: 'PAL', volume: 0.8 });
    expect(loadSettings(kv).scale).toBe('fit');
    const display = { global: { profile: 'none' as const, knobs: {} }, byTitle: {} };
    saveSettings(kv, { region: 'NTSC', volume: 2, muted: false, autosaveSec: 30, scale: 'integer', textSize: 125 as const, display }); expect(loadSettings(kv)).toEqual({ region: 'NTSC', volume: 1, muted: false, autosaveSec: 30, scale: 'integer', textSize: 125, display });
    kv.set('crawl.shell.settings', JSON.stringify({ scale: 'huge' })); expect(loadSettings(kv).scale).toBe('fit');
    kv.set('crawl.shell.settings', JSON.stringify({ textSize: 110 })); expect(loadSettings(kv).textSize).toBe(100);
    kv.set('crawl.shell.settings', '{{'); expect(loadSettings(kv).region).toBe('PAL');
  });
  it('a title store keeps its own keys apart from other titles and from the slots', () => {
    const kv = memoryKV(), a = titleStore(kv, 'blackcrypt'), b = titleStore(kv, 'mm2');
    a.set('config', '4d4c'); expect(a.get('config')).toBe('4d4c'); expect(b.get('config')).toBeNull();
    expect(new SlotStore(kv).list('blackcrypt')).toEqual([]);
    a.remove('config'); expect(a.get('config')).toBeNull();
  });
});

// retail check, only when the user's files are present in data/ (never committed)
const BC = 'data/blackcrypt/amiga';
describe.skipIf(!existsSync(join(BC, 'bcdfs')))('Black Crypt through the shell (retail files present)', () => {
  it('is detected by size and structure, and loads through the registry entry', async () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? [] : [p]; });
    const listing = walk(BC).map(p => ({ path: relative('data', p), size: statSync(p).size }));
    const s: DataSource = { list: async () => listing, read: async p => new Uint8Array(readFileSync(join('data', p))) };
    const rep = await detectAll(s, registry.all());
    expect(rep.found.map(f => f.entry.id)).toEqual(['blackcrypt']);
    const assetsFs = { json: async <T>(p: string) => { const f = join('public/assets/blackcrypt/amiga', p); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as T : null; } };
    const session = await GameSession.open(rep.found[0], s, assetsFs, new SlotStore(memoryKV()));
    session.newGame(1); session.loop.command({ kind: 'turn', by: 1 }); session.update(session.tickMs);
    expect(session.hudLines()[0]).toMatch(/^map 1 /);
    const bytes = session.exportSlot(); await session.importFile(bytes);
    expect(session.hudLines()[0]).toMatch(/^map 1 /);
  }, 60000);
});

describe('withFiles: an engine that reads many files (R7 MM1-on-MM2 play audit: 67 files)', () => {
  const files: Record<string, Uint8Array> = {};
  for (let i = 0; i < 100; i++) files[`d/f${i}`] = Uint8Array.of(i);
  const src = memorySource(files);
  it('a load reading 100 files gets all of them', async () => {
    const fs = new LazyFileSet('d', Object.entries(files).map(([path, b]) => ({ path, size: b.length })));
    const sum = await withFiles(src, fs, f => { let s = 0; for (let i = 0; i < 100; i++) s += f.read(`f${i}`)![0]; return s; });
    expect(sum).toBe(4950);
  });
  it('null control: a load reading more than the bound still fails cleanly', async () => {
    const many: Record<string, Uint8Array> = {};
    for (let i = 0; i <= MAX_FETCHES; i++) many[`d/g${i}`] = Uint8Array.of(1);
    const fs = new LazyFileSet('d', Object.keys(many).map(path => ({ path, size: 1 })));
    await expect(withFiles(memorySource(many), fs, f => { for (let i = 0; i <= MAX_FETCHES; i++) f.read(`g${i}`); return 0; })).rejects.toThrow(/more than/);
  });
});
