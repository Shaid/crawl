/**
 * Ishar (Amiga) on the shell contract: the game's own scripts run on the ALIS VM, one `step` per video frame.
 * The state is the VM's memory and the picture, so a save is the difference from a fresh start.
 */
import type { CoverageRow, Detection, Engine, FileSet } from '../../remake/engine.ts';
import { G } from '../vm/index.ts';
import { Machine, type Install, type StoredScript } from './machine.ts';

export interface World { install: Install; base: Uint8Array | null }
export interface State { machine: Machine; world: World; halted: string | null }
export type Cmd =
  | { t: 'mouse'; x: number; y: number; buttons: number }
  /** `code`: the character the keyboard routine returns; without `down` it is a whole stroke */
  | { t: 'key'; code: number; down?: boolean }
  /** modifier keys held: 1 right shift, 2 left shift, 4 control, 8 alternate */
  | { t: 'shift'; bits: number }
  /** the game's own disk: files it wrote, kept by the shell between sessions */
  | { t: 'disk'; files: [string, string][] };
export type Ev = { t: 'halted'; why: string };
export interface View {
  rgba(): Uint8ClampedArray;
  halted: string | null;
  /** the game waits for typed input */
  waiting: boolean;
  /** changes when the game has written a file */
  disk: number;
  /** the sound made since the last call, one pair of channel buffers a frame; nothing is kept until it is asked for */
  sound(): [Float32Array, Float32Array][];
  files(): [string, string][];
  /** the character the interpreter's own table gives for an Amiga raw key code */
  key(raw: number): number;
}
/** the keyboard routine's table from raw key code to character */
const KEY_TABLE = 0x3c06;

export const VARIANT = 'ishar-amiga-aga';

const lookup = (files: FileSet, name: string) =>
  files.read(name) ?? files.read(name.toUpperCase()) ?? files.read(name.toLowerCase());

/**
 * The files the scripts may open (they also open the script files themselves, to see which disk is in). All are read
 * at load because the shell fetches on demand only while loading.
 */
const DATA_FILES = ['blanc.snd', 'EN1.FIC', 'TAB1.FIC', ...[1, 2, 3, 4, 5, 6].map(n => `CONT${n}.FIC`)];

export function installFrom(files: FileSet, scripts: Record<string, StoredScript>): Install {
  const exe = lookup(files, 'T.X');
  if (!exe) throw new Error('T.X is missing');
  const data = new Map<string, Uint8Array>();
  for (const name of [...DATA_FILES, ...Object.keys(scripts).map(n => `${n}.DO`)]) {
    const bytes = lookup(files, name);
    if (bytes) data.set(name.toUpperCase(), bytes);
  }
  return { exe, scripts, file: name => data.get(name.toUpperCase()) };
}

const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const bytesOf = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/** runs of bytes that differ from the fresh start: [offset, length, bytes]..., gaps under 8 joined */
function delta(now: Uint8Array, base: Uint8Array): Uint8Array {
  const out: number[] = [];
  const word = (v: number) => out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  for (let i = 0; i < now.length;) {
    if (now[i] === base[i]) { i++; continue; }
    let end = i + 1;
    for (let j = end; j < now.length && j < end + 8; j++) if (now[j] !== base[j]) end = j + 1;
    word(i); word(end - i);
    for (let j = i; j < end; j++) out.push(now[j]!);
    i = end;
  }
  return Uint8Array.from(out);
}
function patch(target: Uint8Array, runs: Uint8Array): void {
  const view = new DataView(runs.buffer, runs.byteOffset, runs.byteLength);
  for (let p = 0; p < runs.length;) {
    const at = view.getUint32(p), n = view.getUint32(p + 4);
    target.set(runs.subarray(p + 8, p + 8 + n), at);
    p += 8 + n;
  }
}

/**
 * A save is the difference from a fresh start in which the scripts now loaded already sit at their places (their
 * copies are most of what a game holds in memory). `at`: [address, script id] pairs.
 */
function baseWith(world: World, at: [number, number][]): Uint8Array {
  const byId = new Map<number, string>();
  for (const s of Object.values(world.install.scripts)) {
    const head = atob(s.data.slice(0, 4));
    byId.set((head.charCodeAt(0) << 8) | head.charCodeAt(1), s.data);
  }
  const base = world.base!.slice();
  for (const [address, id] of at) {
    const data = byId.get(id);
    if (data) base.set(bytesOf(data).subarray(0, base.length - address), address);
  }
  return base;
}
function loadedScripts(m: Machine): [number, number][] {
  const r = m.vm.ram, table = r.r32(G.scriptTable);
  return Array.from({ length: r.r16(G.scriptCount) }, (_, i) => {
    const at = r.r32(table + i * 4);
    return [at, r.r16(at)];
  });
}
/** runs of equal bytes as [count - 1, value] pairs */

/** `scripts`: the output of the offline extractor; without it the engine can only detect */
export function makeEngine(scripts?: Record<string, StoredScript>, { pacing = true } = {}): Engine<World, State, Cmd, Ev, View> {
  return {
    id: 'ishar',
    timing: { tickMs: 20 },
    detect(files: FileSet): Detection | null {
      if (!lookup(files, 'T.X') || !lookup(files, 'MAIN.DO') || !lookup(files, 'FORET.DO')) return null;
      return { engine: 'ishar', variant: VARIANT, title: 'Ishar: Legend of the Fortress (Amiga AGA)', evidence: ['T.X', 'MAIN.DO', 'FORET.DO'] };
    },
    load(files: FileSet): World {
      if (!scripts) throw new Error('unpack the scripts first: npx tsx tools/ishar/amigaaga/vm-extract.ts');
      return { install: installFrom(files, scripts), base: null };
    },
    newGame(world: World, seed: number): State {
      const machine = new Machine(world.install, seed);
      machine.pacing = pacing;
      world.base ??= machine.memory.slice();
      return { machine, world, halted: null };
    },
    step(state: State, cmds: Cmd[]): Ev[] {
      const m = state.machine;
      for (const c of cmds) {
        if (c.t === 'mouse') m.pointer(c.x, c.y, c.buttons);
        else if (c.t === 'shift') m.input.shift = c.bits;
        else if (c.t === 'disk') for (const [name, data] of c.files) m.files.set(name, bytesOf(data));
        else if (c.down === undefined) m.tap(c.code);
        else if (c.down) m.keyDown(c.code);
        else m.keyUp(c.code);
      }
      m.tick();
      if (m.halted && !state.halted) {
        state.halted = m.halted;
        return [{ t: 'halted', why: m.halted }];
      }
      return [];
    },
    view(state: State): View {
      const m = state.machine;
      return {
        rgba: () => m.rgba(), halted: state.halted, waiting: !!m.waiting, disk: m.disk,
        files: () => [...m.files].map(([k, v]) => [k, toBase64(v)] as [string, string]),
        key: raw => m.memory[KEY_TABLE + raw] ?? 0,
        sound: () => { m.listening = true; return m.heard.splice(0); },
      };
    },
    save(state: State): Uint8Array {
      const m = state.machine;
      const scripts = loadedScripts(m);
      return new TextEncoder().encode(JSON.stringify({
        v: 3,
        machine: m.snapshot(),
        scripts,
        memory: toBase64(delta(m.memory, baseWith(state.world, scripts))),
        picture: toBase64(m.screen.pixels),
        files: [...m.files].map(([k, v]) => [k, toBase64(v)]),
      }));
    },
    restore(world: World, bytes: Uint8Array): State {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as {
        v: number; machine: ReturnType<Machine['snapshot']>; scripts: [number, number][]; memory: string; picture: string;
        files: [string, string][];
      };
      if (s.v !== 3) throw new Error('unknown save version');
      const machine = new Machine(world.install);
      machine.pacing = pacing;
      world.base ??= machine.memory.slice();
      machine.memory.set(baseWith(world, s.scripts));
      patch(machine.memory, bytesOf(s.memory));
      machine.screen.pixels.set(bytesOf(s.picture));
      machine.files.clear();
      for (const [k, v] of s.files) machine.files.set(k, bytesOf(v));
      machine.resume(s.machine);
      return { machine, world, halted: machine.halted };
    },
    coverage(): CoverageRow[] {
      return [
        { area: 'ALIS VM opcodes and operands', grade: 'harness', note: '229 of 230; script load is checked by whole frames only; the film opcodes with constant operands only' },
        { area: 'Screen redraw, sprite projection', grade: 'harness' },
        { area: 'Whole frames of the scripts (intro, menu, first steps)', grade: 'harness', note: 'only as far as they were played' },
        { area: 'Vertical blank, mouse and key input', grade: 'code' },
        { area: 'Frame pacing (processor time of the original)', grade: 'hyp', note: 'measured instruction and blitter counts, assumed A1200 speed' },
        { area: 'Bitmap drawing', grade: 'harness', note: 'every bitmap of the extracted scripts, five placements each' },
        { area: 'Saved games and other files', grade: 'harness', note: 'the game\'s own save and load; the disk is emulated in the shell store' },
        { area: 'Typed input (name entry)', grade: 'code', note: 'played; the keyboard layout for printable keys is the remake choice' },
        { area: 'Sound driver: effects, samples, music', grade: 'harness', note: 'register writes and variables on made-up data' },
        { area: 'Sound output (chip mixing, channel timing)', grade: 'hyp', note: 'no output filter; not compared with a recording' },
      ];
    },
  };
}
