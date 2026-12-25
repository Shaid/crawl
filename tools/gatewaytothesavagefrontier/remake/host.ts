/**
 * The script commands that reach outside the machine, and the order the level's
 * scripts run in: what each does to the script words, and what it asks for.
 * Checked against the game's own handlers under Unicorn (oracle/host.py,
 * vectors/host.json); menuDown's numbering is read from the code only.
 */
import { BLOCKS, type ScriptMemory } from '../script-mem.ts';

const area = (m: ScriptMemory, a: number) => m.area[a - BLOCKS.area.first];
const setArea = (m: ScriptMemory, a: number, v: number) => { m.area[a - BLOCKS.area.first] = v; };
const setParty = (m: ScriptMemory, a: number, v: number) => { m.party[a - BLOCKS.party.first] = v; };

/** the wall sets in slots 1..3; null: nothing bound */
export type WallBindings = [number | null, number | null, number | null];

/** command 0x21: the map block to load, or null */
export function loadMapCommand(m: ScriptMemory, block: number): number | null {
  block &= 0xff;
  if (block === 0xff || block === 0x7f) return null;
  setArea(m, 0x4bc5, block);
  setParty(m, 0x7ec9, 0);
  return block;
}

/** command 0x37; returns the [set, slot] loads in order */
export function loadWallsCommand(m: ScriptMemory, walls: WallBindings, args: readonly number[]): [number, 1 | 2 | 3][] {
  const [a, b, c] = args.map((v) => v & 0xff);
  const loads: [number, 1 | 2 | 3][] = [];
  const load = (set: number, slot: 1 | 2 | 3) => { loads.push([set, slot]); walls[slot - 1] = set; };
  if (a === 0x7f) load(0, 1);
  else if (area(m, 0x4be7) && area(m, 0x4be8)) {
    if (a !== 0xff) load(a, 1);
    if (c !== 0xff) load(c, 3);
  } else {
    [a, b, c].forEach((set, i) => {
      if (set !== 0xff) load(set, (i + 1) as 1 | 2 | 3);
      else walls[i] = null;
    });
  }
  return loads;
}

/** command 0x0E */
export type Picture = { kind: 'pic' | 'big'; id: number } | { kind: 'head'; head: number; id: number };
export function pictureCommand(m: ScriptMemory, value: number): Picture | null {
  const id = value & 0xff;
  if (id === 0xff) return null;
  const head = m.party[0x7ee1 - BLOCKS.party.first];
  if (head !== 0xff) return { kind: 'head', head: head & 0xff, id };
  return { kind: id >= 0x78 ? 'big' : 'pic', id };
}

/** engine call 0x80C: the flags after the yes / no question */
export function yesNoFlags(yes: boolean): [boolean, boolean, boolean, boolean, boolean, boolean] {
  return yes ? [false, true, false, true, false, true] : [true, false, false, false, true, true];
}

/** what inputString stores: upper case, at most 40 characters, a space for nothing */
export function typedText(value: string): number[] {
  const text = value.slice(0, 40).toUpperCase() || ' ';
  return [...text].map((c) => c.charCodeAt(0) & 0xff);
}

export function typedNumber(value: string): number {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 0x7fff) : 0;
}

/** menuAcross: the number stored for a key; null: the key is not taken */
export function menuKey(options: readonly string[], key: string): number | null {
  if (key === '\r') return 0;
  const i = options.findIndex((o) => o[0]?.toUpperCase() === key.toUpperCase());
  return i < 0 ? null : i;
}

/** 0x1C36A: what loading a script block clears (`resume`: a saved game's own block) */
export function blockLoaded(m: ScriptMemory, resume: boolean): void {
  if (!resume) {
    for (let a = 0x4c00; a <= 0x4c1f; a++) setArea(m, a, 0);
    for (let a = 0x7f79; a <= 0x7f82; a++) setParty(m, a, 0);
  }
  setArea(m, 0x4be5, 0);
  setArea(m, 0x4be6, 1);
  setParty(m, 0x7ed2, 0);
  setParty(m, 0x7ed3, 0);
  setParty(m, 0x7ee1, 0xff);
}

/**
 * The run order. `entry` `step` `look` are the block's scripts, `level` records
 * the block number in word 0x4BF2, `move` is the forward step itself.
 */
export type Task = 'entry' | 'level' | 'step' | 'look' | 'move' | 'lookDone' | 'camp' | 'broken' | 'campMenu' | 'campEnd';
/** the first run of a new game */
export const bootTasks = (): Task[] => ['entry', 'level'];
/** after a command loaded another block: everything left is dropped for this */
export const blockTasks = (): Task[] => ['entry', 'level', 'step', 'look'];
export const forwardTasks = (): Task[] => ['step', 'move', 'look'];

/** the five header words of a loaded block: step, look, before camp, camp broken off, entry (each is a skipped byte, a kind byte and a word) */
export function blockHeader(script: Uint8Array): { step: number; look: number; camp: number; broken: number; entry: number } {
  const word = (i: number) => script[4 * i + 2] | (script[4 * i + 3] << 8);
  return { step: word(0), look: word(1), camp: word(2), broken: word(3), entry: word(4) };
}
