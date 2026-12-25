/**
 * Ishar (Amiga) on the shell contract: the game's own scripts run on the ALIS VM, one `step` per video frame.
 * The state is the VM's memory and the picture, so a save is the difference from a fresh start.
 */
import type { CoverageRow, Detection, Engine, FileSet } from '../../remake/engine.ts';
import { Machine, type Install, type StoredScript } from './machine.ts';

export interface World { install: Install; base: Uint8Array | null }
export interface State { machine: Machine; world: World; halted: string | null }
export type Cmd =
  | { t: 'mouse'; x: number; y: number; buttons: number }
  | { t: 'key'; code: number };
export type Ev = { t: 'halted'; why: string };
export interface View { rgba(): Uint8ClampedArray; halted: string | null }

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

/** `scripts`: the output of the offline extractor; without it the engine can only detect */
export function makeEngine(scripts?: Record<string, StoredScript>): Engine<World, State, Cmd, Ev, View> {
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
      world.base ??= machine.memory.slice();
      return { machine, world, halted: null };
    },
    step(state: State, cmds: Cmd[]): Ev[] {
      const m = state.machine;
      for (const c of cmds) {
        if (c.t === 'key') m.input.keys.push(c.code);
        else m.pointer(c.x, c.y, c.buttons);
      }
      m.tick();
      if (m.halted && !state.halted) {
        state.halted = m.halted;
        return [{ t: 'halted', why: m.halted }];
      }
      return [];
    },
    view(state: State): View {
      return { rgba: () => state.machine.screen.rgba(state.machine.vm.ram), halted: state.halted };
    },
    save(state: State): Uint8Array {
      const m = state.machine;
      return new TextEncoder().encode(JSON.stringify({
        v: 1,
        machine: m.snapshot(),
        memory: toBase64(delta(m.memory, state.world.base!)),
        picture: toBase64(m.screen.pixels),
        files: [...m.files].map(([k, v]) => [k, toBase64(v)]),
      }));
    },
    restore(world: World, bytes: Uint8Array): State {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as {
        v: number; machine: ReturnType<Machine['snapshot']>; memory: string; picture: string; files: [string, string][];
      };
      if (s.v !== 1) throw new Error('unknown save version');
      const machine = new Machine(world.install);
      world.base ??= machine.memory.slice();
      machine.memory.set(world.base);
      patch(machine.memory, bytesOf(s.memory));
      machine.screen.pixels.set(bytesOf(s.picture));
      machine.files.clear();
      for (const [k, v] of s.files) machine.files.set(k, bytesOf(v));
      machine.resume(s.machine);
      return { machine, world, halted: machine.halted };
    },
    coverage(): CoverageRow[] {
      return [
        { area: 'ALIS VM opcodes and operands', grade: 'harness', note: '223 of 230; file load/open/create/delete and three film effects are not covered' },
        { area: 'Screen redraw, sprite projection', grade: 'harness' },
        { area: 'Whole frames of the scripts (intro, menu, first steps)', grade: 'harness', note: 'only as far as they were played' },
        { area: 'Main loop timing, vertical blank, mouse and key input', grade: 'hyp' },
        { area: 'Bitmap drawing', grade: 'code', note: 'own renderer, not compared with the machine pixel for pixel' },
        { area: 'Saved games and other files', grade: 'hyp' },
        { area: 'Typed input (blocking keys)', grade: 'stub' },
        { area: 'Sound and music', grade: 'open' },
      ];
    },
  };
}
