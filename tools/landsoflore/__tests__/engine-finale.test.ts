/**
 * From script function 105 through the shell's own path (session, loop, view host, the title's view) to the closing
 * program's player, with keys, and what is left afterwards. The page and the network are stand-ins; the script is made
 * up; the files are the user's (`npm run lol:extract`, and `npm run lol:sound` for the sounds).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEmc } from '../emc.ts';
import { makeLolEngine, type LolState } from '../remake/engine.ts';
import { loadAssets } from '../remake/level-data.ts';
import { createLolView } from '../remake/view-factory.ts';
import type { LolMixer } from '../remake/sound.ts';
import { GameSession } from '../../remake/session.ts';
import { ViewHost } from '../../remake/viewhost.ts';
import { AUTOSAVE, memoryKV, SlotStore } from '../../remake/slots.ts';
import { memorySource } from '../../remake/detect.ts';

const ROOT = join(import.meta.dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
const ENGINE = join(ROOT, 'public/assets/landsoflore/dosvga/engine');
const SOUNDS = existsSync(join(ENGINE, 'sound/finale/index.json'));
const read = async <T>(p: string) => JSON.parse(readFileSync(join(ENGINE, p), 'utf8')) as T;

/** a made-up `.INF` whose function for one square calls `fn` with no arguments */
function made(square: number, fn: number) {
  const words = [0x4000, 0x4e00 | fn, 0x4802], order = Array<number>(1024).fill(0xffff);
  order[square] = 0;
  const bytes = (w: number[]) => w.flatMap(v => [v >> 8, v & 255]);
  const chunk = (id: string, b: number[]) => [...id].map(c => c.charCodeAt(0)).concat([0, 0, b.length >> 8, b.length & 255], b, b.length & 1 ? [0] : []);
  const body = [...chunk('TEXT', []), ...chunk('ORDR', bytes(order)), ...chunk('DATA', bytes(words))];
  return loadEmc(Uint8Array.from([...'FORM'].map(c => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'EMC2'].map(c => c.charCodeAt(0)), body)));
}

/** a canvas that takes every call */
function canvas() {
  const context: Record<string | symbol, unknown> = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * w * h), width: w, height: h }),
    measureText: () => ({ width: 0 }),
  };
  const proxy = new Proxy(context, { get: (t, k) => (k in t ? t[k] : () => undefined), set: (t, k, v) => { t[k] = v; return true; } });
  return { width: 320, height: 200, getContext: () => proxy };
}

const saved = { document: globalThis.document, fetch: globalThis.fetch, window: globalThis.window };
beforeAll(() => {
  Object.assign(globalThis, {
    document: { createElement: canvas },
    window: { setTimeout, clearTimeout },
    fetch: async (url: string) => {
      const path = join(ENGINE, url.replace(/^engine\//, ''));
      if (!existsSync(path)) return { ok: false, status: 404 };
      const b = readFileSync(path);
      return { ok: true, json: async () => JSON.parse(b.toString()), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
    },
  });
});
afterAll(() => { Object.assign(globalThis, saved); });

const settle = () => new Promise(r => setTimeout(r, 5));

async function open() {
  const a = (await loadAssets(read))!;
  const engine = makeLolEngine(a.levels, a), world = { exe: readFileSync(EXE), ...a };
  const found = {
    entry: { id: engine.id, title: 'x', dataDirs: [], assetBase: 'engine', engine: { ...engine, load: () => world }, hints: { viewFactory: createLolView } },
    detection: { engine: engine.id, variant: 'v', title: 'x', evidence: [] }, files: [],
  };
  let now = 1000;
  const slots = new SlotStore(memoryKV());
  const session = await GameSession.open(found as never, memorySource({}), { json: async () => null }, slots, { autosaveSec: 0.001, now: () => ++now });
  session.newGame(5);
  const status: string[] = [];
  let mixer: LolMixer | null = null;
  const host = new ViewHost(session, {
    canvas: canvas() as never, side: {} as never, setStatus: t => { status.push(t); },
    audio: { stream: (m: LolMixer) => { mixer = m; return { stop() {} }; } } as never,
  });
  const state = () => session.state as LolState;
  const left = new Float32Array(1024), right = new Float32Array(1024);
  /** one animation frame of the page */
  const frame = (ms: number) => { const ticks = session.update(ms); host.frame(ms, ticks); mixer?.render(left, right, 44100); };
  frame(0);
  for (let i = 0; i < 200 && !(mixer && (mixer as LolMixer).started.length); i++) { await settle(); frame(0); }
  /** the party stands where a turn runs a made-up function, with nothing else in the way */
  const arrange = (fn: number) => {
    const s = state();
    session.loop.command({ kind: 'champion', n: 0 });
    frame(session.tickMs);
    for (let i = 0; i < 40 && (s.held || s.talk.pages.length); i++) { session.loop.command(i % 2 ? { kind: 'more' } : { kind: 'answer' }); frame(session.tickMs); }
    s.held = null; s.talk.pages = []; s.g.fs[0x44] = 0; s.g.w16(0x7fd6, 0);
    const here = s.g.u16(0x7fd0), d = s.g.u16(0x7fdf);
    s.script = made(here, fn);
    s.world = { ...s.world, levels: s.world.levels.map(l => ({ ...l, inf: l.level === s.level ? new Uint8Array(0) : l.inf })) };
    return d;
  };
  const press = async (code: string) => { const taken = host.key({ type: 'down', code, repeat: false, ctrl: false, meta: false, alt: false, shift: false } as never); await settle(); return taken; };
  return { session, host, slots, status, state, frame, arrange, press, mixer: () => mixer as LolMixer | null, engine };
}

describe.skipIf(!existsSync(EXE) || !existsSync(join(ENGINE, 'finale.json')))('Lands of Lore: the closing program from the shell', () => {
  it('function 105 starts it, keys reach it, the game does not go on, an earlier save does', async () => {
    const t = await open();
    t.arrange(105);
    t.session.saveSlot('before');
    for (let i = 0; i < 3; i++) t.frame(t.session.tickMs);
    expect(t.state().finished).toBe(false);
    const autosaved = () => t.slots.get(t.engine.id, AUTOSAVE)?.savedAt;

    t.session.loop.command({ kind: 'turn', dir: 'left' });
    t.frame(t.session.tickMs);
    expect([t.state().finished, t.engine.over!(t.state())]).toEqual([true, true]);
    const kept = autosaved(), at = t.state().g.u16(0x7fd0), facing = t.state().g.u16(0x7fdf);
    for (let i = 0; i < 20; i++) { await settle(); t.frame(50); }

    // the player has the keys: nothing reaches the game, and the clock of the game no longer drives anything
    expect(await t.press('ArrowUp')).toBe(true);
    let frames = 0;
    for (; frames < 4000; frames++) {
      t.frame(250);
      if (frames % 50 === 49) await settle();
      if (frames === 400) expect(await t.press('Enter')).toBe(true);
    }
    expect([t.state().g.u16(0x7fd0), t.state().g.u16(0x7fdf), autosaved()]).toEqual([at, facing, kept]);
    expect(t.status.filter(s => s.startsWith('The game is finished'))).toEqual([]);     // it waits at its last picture
    if (SOUNDS) {
      const started = t.mixer()!.started;
      expect(started.some(f => f.startsWith('finale/m'))).toBe(true);
      expect(started.some(f => f.startsWith('finale/s'))).toBe(true);
    }
    expect(await t.press('Escape')).toBe(true);
    for (let i = 0; i < 4; i++) { await settle(); t.frame(50); }
    expect(t.status.at(-1)).toMatch(/^The game is finished/);
    expect(await t.press('ArrowUp')).toBe(true);
    for (let i = 0; i < 4; i++) t.frame(t.session.tickMs);
    expect(t.state().g.u16(0x7fd0)).toBe(at);

    // a save made after the end stays ended; the one made before loads and plays
    t.session.saveSlot('after');
    await t.session.loadSlot('after');
    expect(t.state().finished).toBe(true);
    await t.session.loadSlot('before');
    for (let i = 0; i < 10; i++) { await settle(); t.frame(0); }
    expect([t.state().finished, t.engine.over!(t.state())]).toEqual([false, false]);
    const before = t.state().g.u16(0x7fdf);
    t.session.loop.command({ kind: 'turn', dir: 'right' });
    t.frame(t.session.tickMs);
    expect(t.state().g.u16(0x7fdf)).toBe((before + 1) & 3);
    expect(await t.press('ArrowUp')).toBe(false);
    t.host.dispose();
  }, 120000);

  it('control: another function on the same turn ends nothing', async () => {
    const t = await open();
    t.arrange(154);
    t.session.loop.command({ kind: 'turn', dir: 'left' });
    for (let i = 0; i < 4; i++) { t.frame(t.session.tickMs); await settle(); }
    expect([t.state().finished, t.engine.over!(t.state())]).toEqual([false, false]);
    expect(t.status.filter(s => s.startsWith('The game is finished'))).toEqual([]);
    expect(await t.press('ArrowUp')).toBe(false);
    t.host.dispose();
  }, 120000);
});
