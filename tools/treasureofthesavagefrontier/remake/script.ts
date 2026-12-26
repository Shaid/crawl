/**
 * The scripts as the shell engine runs them.
 *
 * The wait for Return (0x1D), the yes/no question (0x22), the clear-and-stop
 * (0x23) and the colour marks are checked against the game's code
 * (oracle/text.py).
 *
 * The computing commands are the checked machine (`../vm.ts`). Text, pictures,
 * the horizontal menu, block loading and map loading are this file's own
 * (code grade: operand counts from the executable's table, goldbox-ecl-exe.ts).
 * Command numbers and names are this program's own (../commands.ts).
 * Everything else takes its operands, so that the script stays in step, and is
 * passed over (`PASSED`). Typed answers are never taken or compared: the script
 * stops there.
 */
import { OPCODE_TABLE_TSF } from '../../shared/goldbox-ecl-exe.ts';
import { newVmState, unpackString, type VmHost, type VmMember, type VmState } from '../../gatewaytothesavagefrontier/vm.ts';
import { newGlobals, scriptRead, scriptReadString, type ScriptMemory } from '../script-mem.ts';
import { CHECKED, treasureVm } from '../vm.ts';
import { TSF_COMMANDS } from '../commands.ts';
import { standInParty, type Character } from './party.ts';
import { addMonsters, type Loaded, type MonsterFiles } from '../monsters.ts';

export type Phase = 'entry' | 'step' | 'look' | 'move';
/** a menu keeps the address of its command, so that its choices can be read again after a load */
export type Wait = { kind: 'key' } | { kind: 'ask' } | { kind: 'menu'; at: number };

export interface Runner {
  block: number;
  mem: ScriptMemory;
  /** the program's own words from 0x7C00 */
  engine: Uint16Array;
  members: VmMember[];
  vm: VmState | null;
  queue: Phase[];
  wait: Wait | null;
  lines: string[];
  /** text has been added since the last key */
  unread: boolean;
  picture: number | null;
  seed: number;
  /** the colour number the last mark in the text left (10 in a new game, 0x4D816) */
  pen: number;
  /** the other side of the next fight, and the commands that made it (for saves) */
  monsters: Loaded;
  loads: Load[];
}

/** what command 0x0B was given, with the two values it reads besides */
export type Load = [id: number, count: number, picture: number, difficulty: number, state: number];

/** the difficulty that leaves hit points as stored; where the game keeps its own is not traced */
const DIFFICULTY = 2;

export function loadMonsters(r: Runner, files: MonsterFiles, load: Load): void {
  addMonsters(r.monsters, files, ...load);
  r.loads.push(load);
}

export function clearMonsters(r: Runner): void {
  r.monsters = { list: [], pictures: [] };
  r.loads = [];
}

export interface RunnerHost {
  monsters: MonsterFiles;
  /** the stored bytes of a script block */
  block(id: number): Uint8Array | undefined;
  loadMap(id: number): void;
  /** a script has loaded another block */
  entered(id: number): void;
  /** the move between the step script and the look script */
  move(): void;
  /** before and after each script: the position in and out of the script globals */
  sync(direction: 'in' | 'out'): void;
  note(text: string): void;
}

/** a run for the saved party's characters, or for the stand-ins when there are none */
export function newRunner(seed: number, party: readonly Character[] = []): Runner {
  const members: VmMember[] = (party.length ? party : standInParty())
    .map((c) => ({ record: c.record.slice(), items: c.items.map((i) => i.slice()), effects: c.effects.map((e) => e[0]) }));
  const mem: ScriptMemory = {
    words: new Uint16Array(0x800), script: new Uint8Array(0x3700), globals: newGlobals(),
    partySize: members.length, record: members[0].record, members: members.map((m) => m.record),
    effectsOf: (record) => members.find((m) => m.record === record)?.effects ?? [],
  };
  const engine = new Uint16Array(0x400);
  engine[0x33e] = members.length;
  return { block: 0, mem, engine, members, vm: null, queue: [], wait: null, lines: [], unread: false, picture: null, seed, pen: 10, monsters: { list: [], pictures: [] }, loads: [] };
}

export function loadBlock(r: Runner, host: RunnerHost, id: number): boolean {
  const stored = host.block(id);
  r.block = id;
  r.mem.script.fill(0);
  if (stored) r.mem.script.set(stored.subarray(0, r.mem.script.length));
  return !!stored;
}

const random = (r: Runner, n: number) => {
  r.seed = (Math.imul(r.seed, 1103515245) + 12345) >>> 0;
  return n <= 1 ? 0 : Math.floor((r.seed / 0x100000000) * n);
};

const vmHost = (r: Runner): VmHost => ({
  random: (n) => random(r, n),
  dice: (count, sides) => Array.from({ length: count }, () => 1 + random(r, sides)).reduce((a, b) => a + b, 0),
  save: () => false,
  attack: () => false,
  harm: () => {},
  removeItem: () => {},
  recalculate: () => {},
  command: () => {},
});

interface Operand { kind: number; word: number; lo: number; text?: number[] }

/** `n` operands after the byte at `pc`; returns them with the next command's address */
function operands(r: Runner, pc: number, n: number): { ops: Operand[]; next: number } {
  const byte = () => r.mem.script[(++pc - 0x8000) & 0xffff] ?? 0;
  const ops: Operand[] = [];
  for (let i = 0; i < n; i++) {
    const kind = byte();
    const lo = byte();
    const op: Operand = { kind, lo, word: lo };
    if ((kind >= 1 && kind <= 3) || kind === 0x81) op.word = lo | (byte() << 8);
    if (kind === 0x80) op.text = unpackString(Array.from({ length: lo }, byte));
    if (kind === 0x81) op.text = scriptReadString(r.mem, op.word);
    ops.push(op);
  }
  return { ops, next: (pc + 1) & 0xffff };
}

function value(r: Runner, op: Operand): number {
  if (op.kind === 0) return op.lo;
  if (op.kind === 2 || op.kind === 0x81) return op.word;
  const word = scriptRead(r.mem, op.word) ?? 0;
  return op.kind === 1 ? word & 0xff : word;
}

const shown = (r: Runner, op: Operand) => (op.text ? String.fromCharCode(...op.text) : String(value(r, op)));

/** the horizontal menu at `pc`: where the choice goes, the choices, and the next command */
export function menuAt(r: Runner, pc: number): { to: number; choices: string[]; next: number } {
  const head = operands(r, pc, 2);
  const tail = operands(r, (head.next - 1) & 0xffff, value(r, head.ops[1]) & 0xff);
  return { to: head.ops[0].word, choices: tail.ops.map((o) => shown(r, o)), next: tail.next };
}

/** the screen colour for a mark's number (0x277A6) */
export const penColour = (n: number) => (n === 0 ? 8 : n === 6 || n === 7 ? 15 : n === 11 ? 3 : n);
/** in `Runner.lines` a character from here on sets the colour of what follows */
export const PEN_MARK = 0xe000;

/** `%` and a digit 0-9 or A-F in stored text changes the colour and is not shown (0x276B2) */
export function marked(text: string, pen: number): { text: string; pen: number } {
  let out = String.fromCharCode(PEN_MARK + penColour(pen));
  for (let i = 0; i < text.length; i++) {
    const digit = text[i] === '%' ? '0123456789ABCDEF'.indexOf(text[i + 1] || ' ') : -1;
    if (digit < 0) out += text[i];
    else {
      pen = digit;
      out += String.fromCharCode(PEN_MARK + penColour(pen));
      i++;
    }
  }
  return { text: out, pen };
}

function say(r: Runner, text: string): void {
  if (!r.lines.length) r.lines.push('');
  const next = marked(text, r.pen);
  r.pen = next.pen;
  r.lines[r.lines.length - 1] += next.text;
  r.unread = true;
}

/** what the player is told of a command that is passed over; the others are silent (our words) */
export const PASSED: Record<string, string> = {
  treasure: 'Treasure; not taken.',
  damage: 'Damage; not applied.',
  addCompanion: 'Someone would join; passed over.',
  shop: 'A shop, temple or vault belongs here; passed over.',
  program: 'A part of the program (camp, exit or the like) belongs here; passed over.',
  awardExperience: 'Experience would be given; passed over.',
};

/** the flags a comparison of two numbers leaves (0x1BD74) */
export const flagsOf = (a: number, b: number): VmState['flags'] => [a === b, a !== b, a < b, a > b, a <= b, a >= b];

/** one command; false when the script has ended or waits */
function command(r: Runner, host: RunnerHost): boolean {
  const vm = r.vm!;
  const at = vm.pc;
  const op = r.mem.script[(at - 0x8000) & 0xffff];
  if (CHECKED.has(op)) {
    treasureVm(r.mem, r.engine, vmHost(r), r.members, vm).step();
    return !vm.stopped;
  }
  const info = OPCODE_TABLE_TSF[op];
  // the two menu commands share one handler
  if (op === 0x2b || op === 0x31) {
    const menu = menuAt(r, at);
    vm.pc = menu.next;
    r.wait = { kind: 'menu', at };
    return false;
  }
  // the vertical menu (0x15) has no handler of the usual shape
  if (!info || op === 0x15) {
    host.note(`The script stops here: command ${op} is not in the remake.`);
    vm.stopped = true;
    return false;
  }
  const head = info.dynamicTailHeadCount;
  const read = operands(r, at, head ?? info.n);
  const { ops } = read;
  // a list command: the last of the first operands counts the ones that follow
  vm.pc = head === undefined ? read.next : operands(r, (read.next - 1) & 0xffff, value(r, ops[head - 1]) & 0xff).next;
  const name = TSF_COMMANDS[op]?.name ?? '';
  switch (name) {
    case 'print':
      say(r, shown(r, ops[0]));
      return true;
    case 'printPage':
      // a new page: what has not been read yet is shown first
      if (r.unread) {
        vm.pc = at;
        r.unread = false;
        r.wait = { kind: 'key' };
        return false;
      }
      r.lines = [''];
      say(r, shown(r, ops[0]));
      return true;
    case 'newLine':
      r.lines.push('');
      return true;
    case 'picture': {
      const id = value(r, ops[0]) & 0xff;
      r.picture = id === 0xff ? null : id;
      return true;
    }
    case 'pause':
      r.unread = false;
      r.wait = { kind: 'key' };
      return false;
    // both load a map by their first operand; 0xFF and 0x7F keep the one there is
    case 'loadMap':
    case 'loadArea': {
      const id = value(r, ops[0]) & 0xff;
      if (id !== 0xff && id !== 0x7f) host.loadMap(id);
      return true;
    }
    // waits for Return
    case 'waitReturn':
      r.unread = false;
      r.wait = { kind: 'key' };
      return false;
    // asks yes or no; the flags then compare the answer with 'Y'
    case 'askYesNo':
      r.unread = false;
      r.wait = { kind: 'ask' };
      return false;
    // clears the text and ends the script
    case 'clearAndStop':
      r.lines = [];
      r.unread = false;
      r.picture = null;
      vm.stopped = true;
      return false;
    case 'loadScript': {
      const id = value(r, ops[0]) & 0xff;
      r.mem.words[0x16] = id;
      r.picture = null;
      if (!loadBlock(r, host, id)) host.note(`There is no script block ${id}.`);
      r.vm = null;
      r.queue = ['entry', 'step', 'look'];
      host.entered(id);
      return false;
    }
    case 'inputNumber':
    case 'inputString':
      host.note('A typed answer is asked here; the remake does not take one.');
      vm.stopped = true;
      return false;
    case 'addMonsters':
      // script word 0x44 puts the monsters out of action as they come in
      loadMonsters(r, host.monsters, [value(r, ops[0]) & 0xff, value(r, ops[1]) & 0xff, value(r, ops[2]) & 0xff, DIFFICULTY, r.mem.words[0x44]]);
      return true;
    case 'clearMonsters':
      clearMonsters(r);
      return true;
    case 'encounter':
      // a fight ends by comparing its outcome with 0; the remake has none, so it is not won
      if (r.monsters.list.length) vm.flags = flagsOf(1, 0);
      host.note(r.monsters.list.length ? 'No fights in the remake yet: this one counts as not won.'
        : 'A vault, temple or treasure screen belongs here; passed over.');
      clearMonsters(r);
      return true;
    case 'shop':
      clearMonsters(r);
      host.note(PASSED.shop);
      return true;
    default:
      if (PASSED[name]) host.note(PASSED[name]);
      return true;
  }
}

/** the five words at the head of a block (each with its own leading byte): step, look, two for camping, entry */
function address(r: Runner, phase: 'entry' | 'step' | 'look'): number {
  let at = 0x8000;
  for (let i = phase === 'step' ? 0 : phase === 'look' ? 1 : 4; i > 0; i--) at = operands(r, at, 1).next;
  return operands(r, at, 1).ops[0].word;
}

/** run queued phases until a key or a choice is wanted, or nothing is left */
export function pump(r: Runner, host: RunnerHost): void {
  // a script taken up after a choice or a load sees the party where it is
  if (r.vm) host.sync('in');
  for (let budget = 5000; !r.wait; budget--) {
    if (!budget) {
      host.note('The script does not end; stopped.');
      r.vm = null;
      r.queue = [];
      return;
    }
    if (!r.vm) {
      const phase = r.queue.shift();
      if (!phase) return;
      if (phase === 'move') {
        host.move();
        continue;
      }
      host.sync('in');
      r.vm = newVmState(address(r, phase));
    }
    const vm = r.vm;
    const more = command(r, host);
    host.sync('out');
    if (!more && !r.wait && r.vm === vm) r.vm = null;
  }
}
