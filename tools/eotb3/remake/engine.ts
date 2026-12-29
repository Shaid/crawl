/**
 * The EOB3 engine for the shell: the game's own bytecode on the host and screen of this folder. One command is a
 * pointer state, a key or a timer tick; the program runs until it waits for the next event.
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine.ts';
import { Gfx, newGfx, type GfxState } from './gfx.ts';
import { Host } from './host.ts';
import { newSound, stopMusic, type Played, type SoundState } from './sound.ts';
import { moveMouse, pressKey, setButton, tick, type Mouse } from './input.ts';
import { screenFunctions, type Pointer, type Screen } from './runtime-gfx.ts';
import type { World } from './pack.ts';
import type { EventState } from './events.ts';
import { DS } from './chargen.ts';
import { makerInput, makerScreen, openMaker, restoreMaker, saveMaker, type Making, type SavedMaking } from './maker-flow.ts';
import { drawMaker } from './maker-render.ts';

export type Eotb3Cmd =
  | { kind: 'mouse'; x: number; y: number; button?: 'left' | 'right'; down?: boolean }
  | { kind: 'key'; code: number }
  /** the game's own saved files as the shell kept them from an earlier visit (`Eotb3View.disk`) */
  | { kind: 'disk'; files: Record<string, string> }
  /** the second game's saved party that the menu's fourth line is to take over, in base64 */
  | { kind: 'party-file'; file: string };
export type Eotb3Event =
  | { type: 'missing'; name: string }
  | { type: 'program'; name: string }
  | { type: 'error'; text: string }
  /** the remake's own word to the player */
  | { type: 'note'; text: string };

export interface State extends Screen {
  world: World;
  host: Host;
  ticks: number;
  /** restored from a save with no sound tables; said once */
  silentSave: boolean;
  /** functions already reported */
  told: Set<string>;
  stopped: string | null;
  /** the character maker while it runs; the game's program waits behind it */
  making: Making | null;
}

export interface Eotb3View {
  /** 320x200 colour numbers and the 768 palette bytes (6 bits each), the pointer already on top */
  pixels: Uint8Array;
  dac: Uint8Array;
  /** the character maker is up; it draws no pointer, so the page shows its own */
  maker: boolean;
  missing: [string, number][];
  stopped: string | null;
  /** how often the game has saved, and the files of its saved games as they are now */
  saved: number;
  disk: () => Record<string, string>;
  /** the latest sound requests and the samples they name (unsigned 8-bit, 8000 Hz) */
  sounds: Played[];
  sample: (id: number) => Uint8Array;
  /** the music that should be playing */
  music?: { seq: number; id: number };
  /** the second game's party file as it is on the disk now */
  partyFile: Uint8Array | null;
}

/** instructions one command may take before the machine is left to go on at the next one */
const BUDGET = 3_000_000;

function makeHost(world: World, screen: Screen, from?: Host): Host {
  const host = new Host(world.classes, screenFunctions(screen));
  for (const [n, b] of from?.disk ?? world.saves) host.disk.set(n, b.slice());
  from?.memory.forEach((v, k) => host.memory.set(k, v));
  if (from) { host.rng = from.rng; from.missing.forEach((v, k) => host.missing.set(k, v)); }
  host.tables = world.transfer;
  host.onFree = index => screen.gfx.releaseOwned(index);
  return host;
}

/**
 * Run until the program waits. `launch` replaces it by another program. The character maker is our port of it, run in
 * the program's place; the introduction the remake does not have, so the game is started again, as DOS would after it.
 */
function pump(s: State, events: Eotb3Event[]): void {
  if (s.stopped) return;
  try {
    for (let restarts = 0; ; restarts++) {
      s.host.run(BUDGET);
      // no frame left: the program has ended (the camp's exit), as DOS would get the machine back
      const ended = !s.host.launched && !s.host.sys.vm.frames.length;
      if (!s.host.launched && !ended) break;
      const args = ended ? ['exit'] : s.host.launched!.filter(a => a);
      events.push({ type: 'program', name: args.join(' ') });
      stopMusic(s.sound);                                       // the program that played it has ended
      if (args.some(a => /chgen/i.test(a))) { s.making = openMaker(s.world.maker, s.host.rng); return; }
      if (restarts >= 3) throw new Error('the program keeps replacing itself');
      // a program's start resets the mouse driver, which centres the pointer: the next place the shell gives is a move,
      // so a line under a pointer that has not moved since the last program still takes a click
      Object.assign(s.mouse, { x: 160, y: 100, left: false, right: false });
      s.gfx = new Gfx(s.world.res, s.world.codes, newGfx());
      s.host = makeHost(s.world, s, s.host);
      s.host.boot();
    }
  } catch (e) {
    s.stopped = e instanceof Error ? e.message : String(e);
    if (process.env.EDBG) console.log(e);
    events.push({ type: 'error', text: s.stopped });
  }
  for (const name of s.host.missing.keys()) {
    if (s.told.has(name)) continue;
    s.told.add(name);
    events.push({ type: 'missing', name });
  }
}

function fresh(world: World, seed: number): State {
  const s = {
    world, ticks: 0, silentSave: false, sound: newSound(), res: world.res, told: new Set<string>(), stopped: null, making: null,
    gfx: new Gfx(world.res, world.codes), mouse: { x: 160, y: 100, left: false, right: false } as Mouse,
    pointer: { table: -1, number: 0, hx: 0, hy: 0, hidden: 0 } as Pointer,
  } as unknown as State;
  s.host = makeHost(world, s);
  s.host.rng = seed >>> 0 || 1;
  return s;
}

interface Saved {
  /** 2: the addresses in the program's memory changed their form */
  version: 2;
  vm: ReturnType<Host['sys']['vm']['snapshot']>;
  objects: [number, number, Uint8Array][];
  events: EventState;
  gfx: GfxState;
  disk: [string, Uint8Array][];
  memory: [number, number][];
  rng: number;
  mouse: Mouse;
  pointer: Pointer;
  ticks: number;
  missing: [string, number][];
  directory: Uint8Array;
  sound?: SoundState;
  making?: SavedMaking;
}

/** bytes as (run length, value) pairs, in base64: pictures and level files are mostly runs */
function pack(v: Uint8Array): string {
  let out = '';
  for (let i = 0; i < v.length;) {
    let n = 1;
    while (n < 255 && v[i + n] === v[i] && i + n < v.length) n++;
    out += String.fromCharCode(n, v[i]!);
    i += n;
  }
  return btoa(out);
}
function unpack(s: string): Uint8Array {
  const b = atob(s), out: number[] = [];
  for (let i = 0; i < b.length; i += 2) for (let n = b.charCodeAt(i); n > 0; n--) out.push(b.charCodeAt(i + 1));
  return Uint8Array.from(out);
}
const replacer = (_k: string, v: unknown): unknown => (v instanceof Uint8Array ? { $r: pack(v) } : v);
const reviver = (_k: string, v: unknown): unknown => (v && typeof v === 'object' && '$r' in v ? unpack((v as { $r: string }).$r) : v);
const same = (a: Uint8Array, b: Uint8Array | undefined): boolean => !!b && a.length === b.length && a.every((x, i) => x === b[i]);
const SLOTS = 4096;

/**
 * Every member of the party dead, by the program's own variables (kernel `player`, PC `hpts`; -10 is what a dead one
 * holds). The game goes on to offer a saved game; the shell must not put this state over the last good one.
 */
function partyDead(s: State): boolean {
  const byName = (name: string) => s.world.classes.find(c => c.name === name);
  const kernel = byName('kernel'), pc = byName('PC');
  const own = s.host.sys.staticsOf(0);
  if (!kernel || !pc || !own) return false;
  const at = s.host.sys.staticBase(kernel.number) + kernel.exportedVars.get('W:player')!;
  let members = 0;
  for (let i = 0; i < 6; i++) {
    const id = own[at + 2 * i]! | (own[at + 2 * i + 1]! << 8);
    if (s.host.sys.classOf(id) !== pc.number) continue;
    const st = s.host.sys.staticsOf(id)!, hp = s.host.sys.staticBase(pc.number) + pc.exportedVars.get('W:hpts')!;
    if (new DataView(st.buffer, st.byteOffset + hp, 2).getInt16(0, true) > -10) return false;
    members++;
  }
  return members > 0;
}

/**
 * The game started as after the character maker (which CHGEN.EXE does itself): the party file on its disk and the
 * maker's word in low memory, from which the game's scripts build the four and go to the first level.
 */
export function startWithParty(s: State, file: Uint8Array): Eotb3Event[] {
  const events: Eotb3Event[] = [];
  s.host.disk.set('CREATE.SAV', file);
  s.host.memory.set(1264, 0x4348474e);
  s.host.launched = ['sop.exe'];
  pump(s, events);
  return events;
}

/** one command while the maker is up: keys and button presses are its own, the pointer only moves */
function making(s: State, c: Eotb3Cmd, events: Eotb3Event[]): void {
  const m = s.making!;
  if (c.kind === 'mouse') {
    Object.assign(s.mouse, { x: c.x, y: c.y, left: false, right: false });
    if (!c.button || !c.down) return;
  } else if (c.kind !== 'key') return;
  const done = makerInput(m, c.kind === 'key' ? { key: c.code } : { press: [c.x, c.y], right: c.button === 'right' });
  if (!done) return;
  s.host.rng = m.g.u32(DS.seed) || 1;
  s.making = null;
  if (done === 'quit') {
    // the word CHGEN leaves when no party is made: the game goes to its menu
    s.host.memory.set(1264, 0x494e5452);
    s.host.launched = ['sop.exe'];
    pump(s, events);
  } else events.push(...startWithParty(s, done.file));
}

export function makeEotb3Engine(world: World | null): Engine<World, State, Eotb3Cmd, Eotb3Event, Eotb3View> {
  return {
    id: 'eotb3',
    timing: { tickMs: 33 },
    detect: (files: FileSet) => (files.has('EYE.RES') ? { engine: 'eotb3', variant: 'dosvga', title: 'Eye of the Beholder III (DOS)', evidence: ['EYE.RES'] } : null),
    load: () => {
      if (!world) throw new Error('run `npm run eotb3:extract` first');
      return world;
    },
    newGame(w, seed) {
      const s = fresh(w, seed);
      s.host.boot();
      pump(s, []);
      return s;
    },
    step(s, cmds) {
      // one step is one count of the program's timer (about 30 a second), after this step's input
      const events: Eotb3Event[] = [];
      if (s.silentSave) {
        s.silentSave = false;
        events.push({ type: 'note', text: 'This saved game was made before the remake had sound and will stay silent. To hear it: save with the game\'s own camp menu, start a new game, and restore that save from the menu.' });
      }
      for (const c of cmds) {
        if (s.stopped) break;
        if (c.kind === 'disk') {
          for (const [n, b] of Object.entries(c.files)) s.host.disk.set(n, unpack(b));
          continue;
        }
        if (c.kind === 'party-file') {
          s.host.disk.set('TRANSFER.SAV', Uint8Array.from(atob(c.file), x => x.charCodeAt(0)));
          continue;
        }
        if (s.making) { making(s, c, events); continue; }        // the program is not run while the maker is up
        if (c.kind === 'key') pressKey(s.host.events, c.code);
        else {
          moveMouse(s.host.events, s.gfx, s.mouse, c.x, c.y);
          if (c.button) setButton(s.host.events, s.gfx, s.mouse, c.button, !!c.down);
        }
        pump(s, events);
      }
      if (s.making) s.ticks++;                                   // the game's program and its timer wait
      else if (!s.stopped) { tick(s.host.events, ++s.ticks); pump(s, events); }
      return events;
    },
    view(s) {
      const art = s.world.makerArt;
      const screen = s.making ? drawMaker(art, s.world.maker, makerScreen(s.making), s.ticks >> 2) : s.gfx.s.windows[0]!.pixels.slice();
      const p = s.pointer;
      if (!s.making && p.table >= 0 && p.hidden <= 0) s.gfx.drawPointer(screen, p.table, p.number, s.mouse.x - p.hx, s.mouse.y - p.hy);
      const disk = (): Record<string, string> => Object.fromEntries([...s.host.disk]
        .filter(([n, b]) => /\.(BIN|DIR)$/.test(n) && !same(b, s.world.saves.get(n))).map(([n, b]) => [n, pack(b)]));
      return { pixels: screen, maker: !!s.making, dac: s.making ? art.palette : s.gfx.s.dac, missing: [...s.host.missing], stopped: s.stopped, saved: s.host.saved, disk, sounds: s.sound.played, sample: s.world.res, music: s.sound.music, partyFile: s.host.disk.get('TRANSFER.SAV') ?? null };
    },
    save(s) {
      const objects: Saved['objects'] = [];
      for (let i = 0; i < SLOTS; i++) if (s.host.sys.classOf(i) !== -1) objects.push([i, s.host.sys.classOf(i), s.host.sys.staticsOf(i)!]);
      const saved: Saved = {
        version: 2, vm: s.host.sys.vm.snapshot(), objects, events: s.host.events.s, gfx: s.gfx.s, disk: [...s.host.disk].filter(([n, b]) => !same(b, s.world.saves.get(n))), memory: [...s.host.memory],
        making: s.making ? saveMaker(s.world.maker, s.making) : undefined, sound: s.sound, rng: s.host.rng, mouse: s.mouse, pointer: s.pointer, ticks: s.ticks, missing: [...s.host.missing], directory: s.host.directory,
      };
      return new TextEncoder().encode(JSON.stringify(saved, replacer));
    },
    restore(w, bytes) {
      const d = JSON.parse(new TextDecoder().decode(bytes), reviver) as Saved;
      if (d.version !== 2) throw new Error('this saved state is from an older build of the remake');
      const s = fresh(w, d.rng);
      s.gfx = new Gfx(w.res, w.codes, d.gfx);
      d.disk.forEach(([n, b]) => s.host.disk.set(n, b));
      d.memory.forEach(([k, v]) => s.host.memory.set(k, v));
      d.missing.forEach(([k, v]) => { s.host.missing.set(k, v); s.told.add(k); });
      for (const [i, cls, statics] of d.objects) {
        s.host.sys.allocAt(i, cls);
        s.host.sys.staticsOf(i)!.set(statics);
      }
      s.host.directory.set(d.directory);
      if (d.sound) s.sound = d.sound; else s.silentSave = true;
      s.host.events.s = d.events;
      s.host.sys.vm.load(d.vm);
      if (d.making) s.making = restoreMaker(w.maker, d.making);
      Object.assign(s, { mouse: d.mouse, pointer: d.pointer, ticks: d.ticks });
      return s;
    },
    over: partyDead,
    coverage: (): CoverageRow[] => [
      { area: 'script interpreter and events', grade: 'harness' },
      { area: 'windows, pictures, palette, text', grade: 'harness' },
      { area: 'objects, level files, grid steps, input', grade: 'code' },
      { area: 'sound effects', grade: 'harness' },
      { area: 'party creation (screens and rules; order of steps)', grade: 'code' },
      { area: 'music (clips from the user\'s own driver, npm run eotb3:sound)', grade: 'code' },
      { area: 'introduction', grade: 'open' },
    ],
  };
}
