/** The view surface contract with a fake engine and a fake view factory (no DOM, no retail data): per-frame calls with the current View, disposal on exit / slot load / new game, fallback to the text HUD. */
import { describe, it, expect } from 'vitest';
import type { Engine, FileSet, Detection } from './engine';
import type { EngineEntry, ViewContext, ViewSurface } from './registry';
import { detectAll, memorySource } from './detect';
import { GameSession } from './session';
import { SlotStore, memoryKV } from './slots';
import { ViewHost, toSurface, buttonName, holdsKeys } from './viewhost';
import type { SurfacePointer, SurfaceKey } from './registry';
import { registry } from './engines';
import { ShellAudio } from './audio';

interface FState { x: number }
const fake: Engine<null, FState, 'right', { x: number }, { x: number }> = {
  id: 'fake', timing: { tickMs: 100 },
  detect(f: FileSet): Detection | null { return f.size('fake.dat') === 4 ? { engine: 'fake', variant: 'v1', title: 'Fake', evidence: ['fake.dat'] } : null; },
  load: () => null, newGame: (_w, seed) => ({ x: seed }),
  step(s, cmds) { const ev: { x: number }[] = []; for (const _c of cmds) { s.x++; ev.push({ x: s.x }); } return ev; },
  view: s => ({ x: s.x }),
  save: s => new TextEncoder().encode(JSON.stringify(s)), restore: (_w, b) => JSON.parse(new TextDecoder().decode(b)) as FState,
  coverage: () => [{ area: 'a', grade: 'harness' }],
};
const base: EngineEntry = { id: 'fake', title: 'Fake', dataDirs: ['fake/v1'], engine: fake, assetBase: '/assets/fake', hints: { keymap: { KeyD: { cmd: 'right', repeat: false } }, hud: (v: { x: number }) => [`x=${v.x}`] } };
const src = memorySource({ 'fake/v1/fake.dat': new Uint8Array(4) });

interface Log { made: { ctx: ViewContext; frames: { view: unknown; ticks: number; events: readonly unknown[] }[]; disposed: number }[] }
function withFactory(log: Log, make?: () => Promise<void>): EngineEntry {
  return { ...base, hints: { ...base.hints, viewFactory: async ctx => {
    await make?.();
    const rec = { ctx, frames: [] as Log['made'][number]['frames'], disposed: 0 }; log.made.push(rec);
    const surf: ViewSurface = { render: (view, f) => { rec.frames.push({ view, ticks: f.ticks, events: f.events }); }, dispose: () => { rec.disposed++; } };
    return surf;
  } } };
}
async function open(entry: EngineEntry) {
  const rep = await detectAll(src, [entry]); const slots = new SlotStore(memoryKV());
  const s = await GameSession.open(rep.found[0], src, { json: async () => null }, slots); s.newGame(5);
  const host = new ViewHost(s, { canvas: {} as never, side: {} as never, setStatus: () => undefined });
  return { s, host };
}
const flush = () => new Promise(r => setTimeout(r, 0));
const run = (s: GameSession, host: ViewHost, dt: number) => { const n = s.update(dt); host.frame(dt, n); return n; };

describe('view surface', () => {
  it('a surface\'s own switches are read and pressed through the host; a surface without them shows none', async () => {
    const pressed: string[] = [];
    const entry: EngineEntry = { ...base, hints: { ...base.hints, viewFactory: async () => ({ render: () => undefined, dispose: () => undefined, switches: () => [{ id: 'art', label: 'Pictures', on: pressed.length > 0 }], toggle: id => { pressed.push(id); } }) } };
    const { host } = await open(entry);
    expect(host.switches()).toEqual([]);                   // no surface yet
    host.frame(0, 0); await flush();
    host.toggle('art');
    expect(pressed).toEqual(['art']); expect(host.switches()).toEqual([{ id: 'art', label: 'Pictures', on: true }]);
    host.dispose(); expect(host.switches()).toEqual([]);
    const plain = await open(withFactory({ made: [] })); plain.host.frame(0, 0); await flush();
    expect(plain.host.switches()).toEqual([]); plain.host.toggle('art');
  });
  it('is built once with the entry asset base, then called every frame with the current View; events arrive on tick frames only', async () => {
    const log: Log = { made: [] }; const { s, host } = await open(withFactory(log));
    expect(host.wanted).toBe(true);
    host.frame(16, 0); await flush();                      // first frame builds the surface (async)
    expect(log.made.length).toBe(1); expect(log.made[0].ctx.assetBase).toBe('/assets/fake'); expect(host.ready).toBe(true);
    run(s, host, 16); run(s, host, 16);                    // no tick yet (100 ms period): still a frame each
    expect(log.made[0].frames.map(f => [f.ticks, (f.view as { x: number }).x])).toEqual([[0, 5], [0, 5]]);
    s.loop.command('right' as never); run(s, host, 120);   // one tick with a command: the View changed and the events came with it
    const last = log.made[0].frames.at(-1)!; expect(last.ticks).toBe(1); expect((last.view as { x: number }).x).toBe(6); expect(last.events).toEqual([{ x: 6 }]);
    expect(log.made.length).toBe(1);
  });
  it('the host context reads the live state and queues commands on the session loop', async () => {
    const log: Log = { made: [] }; const { s, host } = await open(withFactory(log));
    host.frame(0, 0); await flush();
    const c = log.made[0].ctx; expect(c.state()).toBe(s.state); c.command('right'); run(s, host, 100); expect((s.state as FState).x).toBe(6);
  });
  it('a title saves a state of its own choosing into the shell slots through the context (the live state when none is given)', async () => {
    const log: Log = { made: [] }; const { s, host } = await open(withFactory(log));
    host.frame(0, 0); await flush();
    const c = log.made[0].ctx; c.saveSlot!('game A', { x: 42 }); c.saveSlot!('live');
    await s.loadSlot('game A'); expect((s.state as FState).x).toBe(42);
    await s.loadSlot('live'); expect((s.state as FState).x).toBe(5);
  });
  it('the surface is told which game it shows: the same after loading its own save, another for a fresh state saved for later', async () => {
    const log: Log = { made: [] }; const { s, host } = await open(withFactory(log));
    host.frame(0, 0); await flush(); const c = log.made[0].ctx, g = c.gameId!(); c.saveSlot!('mine'); c.saveSlot!('other', { x: 1 }, true);
    await s.loadSlot('mine'); host.frame(0, 0); await flush(); expect(log.made[1].ctx.gameId!()).toBe(g);
    await s.loadSlot('other'); host.frame(0, 0); await flush(); expect(log.made[2].ctx.gameId!()).not.toBe(g);
  });
  it('a title loads a shell slot through the context: true and the surface is rebuilt for the loaded state; false for a missing slot, the running game untouched (null control)', async () => {
    const log: Log = { made: [] }; const { s, host } = await open(withFactory(log));
    host.frame(0, 0); await flush();
    const c = log.made[0].ctx; c.saveSlot!('game B', { x: 77 });
    const before = s.state;
    expect(await c.loadSlot!('game C')).toBe(false); expect(s.state).toBe(before); expect(s.lastError).toMatch(/no slot/);
    expect(await c.loadSlot!('game B')).toBe(true); expect((s.state as FState).x).toBe(77);
    host.frame(16, 0); await flush();
    expect(log.made.length).toBe(2); expect(log.made[0].disposed).toBe(1);
    host.frame(16, 0); expect((log.made[1].frames.at(-1)!.view as { x: number }).x).toBe(77);
    expect(log.made[1].ctx.state()).toBe(s.state);
  });
  it('a rebuilt surface starts with a clear status line (the old surface\'s last text is not left over a loaded game); the first build leaves it alone (null control)', async () => {
    const log: Log = { made: [] };
    const rep = await detectAll(src, [withFactory(log)]); const s = await GameSession.open(rep.found[0], src, { json: async () => null }, new SlotStore(memoryKV())); s.newGame(5);
    const status: string[] = [];
    const host = new ViewHost(s, { canvas: {} as never, side: {} as never, setStatus: t => { status.push(t); } });
    host.frame(0, 0); await flush(); expect(status).toEqual([]);
    log.made[0].ctx.setStatus('the end'); log.made[0].ctx.saveSlot!('game A', { x: 9 });
    await s.loadSlot('game A'); host.frame(16, 0); await flush();
    expect(status).toEqual(['the end', '']); expect(log.made.length).toBe(2);
  });
  it('the shell audio service reaches the factory through the context; without one the member is absent (null control)', async () => {
    const log: Log = { made: [] }; const { host } = await open(withFactory(log)); host.frame(0, 0); await flush();
    expect(log.made[0].ctx.audio).toBeUndefined();
    const rep = await detectAll(src, [withFactory(log)]); const s2 = await GameSession.open(rep.found[0], src, { json: async () => null }, new SlotStore(memoryKV())); s2.newGame(5);
    const audio = new ShellAudio(() => null);
    const h2 = new ViewHost(s2, { canvas: {} as never, side: {} as never, setStatus: () => undefined, audio }); h2.frame(0, 0); await flush();
    expect(log.made.at(-1)!.ctx.audio).toBe(audio);
  });
  it('is disposed exactly once on exit, and no frame reaches it afterwards', async () => {
    const log: Log = { made: [] }; const { s, host } = await open(withFactory(log));
    host.frame(0, 0); await flush(); host.dispose(); host.dispose();
    expect(log.made[0].disposed).toBe(1); const n = log.made[0].frames.length; run(s, host, 16); expect(log.made[0].frames.length).toBe(n);
  });
  it('is disposed and rebuilt when a slot is loaded, an import runs or a new game starts (the state was replaced)', async () => {
    const log: Log = { made: [] }; const { s, host } = await open(withFactory(log));
    host.frame(0, 0); await flush(); s.saveSlot('a');
    await s.loadSlot('a'); host.frame(16, 0); await flush();
    expect(log.made.length).toBe(2); expect(log.made[0].disposed).toBe(1); expect(log.made[1].disposed).toBe(0);
    s.newGame(9); host.frame(16, 0); await flush();
    expect(log.made.length).toBe(3); expect(log.made[1].disposed).toBe(1);
    host.frame(16, 0); expect((log.made[2].frames.at(-1)!.view as { x: number }).x).toBe(9);   // the new state, not the old one
    host.dispose(); expect(log.made[2].disposed).toBe(1);
  });
  it('a surface still being built when the state is replaced or the session ends is disposed as soon as it arrives', async () => {
    const log: Log = { made: [] }; let gate!: () => void; const slow = new Promise<void>(r => { gate = r; });
    const { s, host } = await open(withFactory(log, () => slow));
    host.frame(0, 0); s.newGame(1); host.frame(0, 0); gate(); await flush();
    expect(log.made.length).toBe(2);   // the second build was started by the second frame; the first finished late
    expect(log.made.filter(m => m.disposed === 1).length).toBe(1);
    host.dispose(); expect(log.made.every(m => m.disposed === 1)).toBe(true);
  });
  it('NULL CONTROL: an entry without a viewFactory has no surface and the text HUD keeps working', async () => {
    const { s, host } = await open(base);
    expect(host.wanted).toBe(false); host.frame(16, 0); run(s, host, 100); expect(host.ready).toBe(false); expect(host.error).toBeNull();
    expect(s.hudLines()).toEqual(['x=5']); host.dispose();
  });
  it('a factory that throws, or a render that throws, falls back to the text HUD with the reason', async () => {
    const bad: EngineEntry = { ...base, hints: { ...base.hints, viewFactory: async () => { throw new Error('no art'); } } };
    const a = await open(bad); a.host.frame(0, 0); await flush(); expect(a.host.error).toBe('no art'); expect(a.host.ready).toBe(false); a.host.frame(16, 0); expect(a.s.hudLines()).toEqual(['x=5']);
    let d = 0;
    const bad2: EngineEntry = { ...base, hints: { ...base.hints, viewFactory: async () => ({ render() { throw new Error('boom'); }, dispose() { d++; } }) } };
    const b = await open(bad2); b.host.frame(0, 0); await flush(); b.host.frame(16, 0);
    expect(b.host.error).toBe('boom'); expect(d).toBe(1); expect(b.host.ready).toBe(false);
  });
  it('pointer and key events reach the surface untouched (title-blind); a consumed key is reported, pick asks the surface', async () => {
    const got: { p: SurfacePointer[]; k: SurfaceKey[] } = { p: [], k: [] };
    const entry: EngineEntry = { ...base, hints: { ...base.hints, viewFactory: async ctx => ({
      render() {}, dispose() {},
      pointer: e => { got.p.push(e); if (e.button === 'right') ctx.command('right'); },
      key: e => { got.k.push(e); return e.code === 'ArrowLeft'; },
      pick: (x, y) => (x < 10 && y < 10 ? 0x64 : null),
    }) } };
    const { s, host } = await open(entry);
    const ptr: SurfacePointer = { type: 'down', x: 5, y: 7, button: 'right', shift: true, ctrl: false, alt: false, meta: false };
    host.pointer(ptr); expect(got.p).toEqual([]);                          // no surface yet: dropped, not queued
    host.frame(0, 0); await flush();
    host.pointer(ptr); expect(got.p).toEqual([ptr]);
    run(s, host, 100); expect((s.state as FState).x).toBe(6);              // the surface turned it into a command through the context
    const k = (code: string): SurfaceKey => ({ type: 'down', code, repeat: false, shift: false, ctrl: false, alt: false, meta: false });
    expect(host.key(k('ArrowLeft'))).toBe(true); expect(host.key(k('KeyD'))).toBe(false); expect(got.k.map(e => e.code)).toEqual(['ArrowLeft', 'KeyD']);
    expect(host.pick(3, 3)).toBe(0x64); expect(host.pick(50, 50)).toBeNull();
    host.dispose(); host.pointer(ptr); expect(got.p).toHaveLength(1); expect(host.key(k('ArrowLeft'))).toBe(false);
  });
  it('NULL CONTROL: a surface without pointer / key / pick hooks takes nothing and the shell keeps its key map', async () => {
    const log: Log = { made: [] }; const { host } = await open(withFactory(log)); host.frame(0, 0); await flush();
    host.pointer({ type: 'down', x: 1, y: 1, button: 'left', shift: false, ctrl: false, alt: false, meta: false });
    expect(host.key({ type: 'down', code: 'KeyD', repeat: false, shift: false, ctrl: false, alt: false, meta: false })).toBe(false);
    expect(host.pick(1, 1)).toBeNull(); expect(host.error).toBeNull();
  });
  it('a throwing pointer hook is reported, not fatal', async () => {
    const entry: EngineEntry = { ...base, hints: { ...base.hints, viewFactory: async () => ({ render() {}, dispose() {}, pointer() { throw new Error('bad click'); } }) } };
    const { host } = await open(entry); host.frame(0, 0); await flush();
    host.pointer({ type: 'down', x: 1, y: 1, button: 'left', shift: false, ctrl: false, alt: false, meta: false });
    expect(host.error).toBe('bad click'); expect(host.ready).toBe(true);
  });
  it('client pixels map to the 320x200 picture space whatever the CSS scale; DOM buttons get names', () => {
    expect(toSurface({ left: 100, top: 50, width: 960, height: 600 }, 100, 50)).toEqual({ x: 0, y: 0 });
    expect(toSurface({ left: 100, top: 50, width: 960, height: 600 }, 100 + 480, 50 + 300)).toEqual({ x: 160, y: 100 });
    expect(toSurface({ left: 0, top: 0, width: 640, height: 400 }, 639, 399)).toEqual({ x: 319, y: 199 });
    expect([0, 1, 2].map(buttonName)).toEqual(['left', 'middle', 'right']);
  });
  it('the shipped registry: Black Crypt and Might and Magic II opt in', () => {
    expect(typeof registry.get('blackcrypt')?.hints.viewFactory).toBe('function'); expect(typeof registry.get('mm2')?.hints.viewFactory).toBe('function');
  });
});

describe('focus (shell page)', () => {
  it('a press on the picture takes the keys back from a form control (slider, checkbox, select, slot name, button); null control: the body and the canvas keep nothing', () => {
    for (const t of ['INPUT', 'input', 'SELECT', 'TEXTAREA', 'BUTTON']) expect(holdsKeys(t)).toBe(true);
    for (const t of ['BODY', 'CANVAS', 'DIV', '', null, undefined]) expect(holdsKeys(t)).toBe(false);
  });
});
