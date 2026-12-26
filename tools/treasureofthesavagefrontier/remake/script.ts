/**
 * The scripts as the shell engine runs them.
 *
 * The computing commands are the checked machine (`../vm.ts`). Text, pictures,
 * the horizontal menu, block loading and map loading are this file's own
 * (code grade: operand counts from the executable's table, goldbox-ecl-exe.ts).
 * Everything else takes its operands, so that the script stays in step, and is
 * passed over (`PASSED`). Typed answers are never taken or compared: the script
 * stops there.
 */
import { OPCODE_TABLE_TSF } from '../../shared/goldbox-ecl-exe.ts';
import { newVmState, unpackString, type VmHost, type VmMember, type VmState } from '../../gatewaytothesavagefrontier/vm.ts';
import { newGlobals, scriptRead, scriptReadString, scriptWrite, type ScriptMemory } from '../script-mem.ts';
import { CHECKED, treasureVm } from '../vm.ts';

export type Phase = 'entry' | 'step' | 'look' | 'move';
/** a menu keeps the address of its command, so that its choices can be read again after a load */
export type Wait = { kind: 'key' } | { kind: 'menu'; at: number };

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
}

export interface RunnerHost {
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

export const STAND_IN = 6;

export function newRunner(seed: number): Runner {
  const members: VmMember[] = Array.from({ length: STAND_IN }, (_, i) => {
    const record = new Uint8Array(0x1b2);
    [...`STAND-IN ${i + 1}`].forEach((c, k) => { record[k] = c.charCodeAt(0); });
    record[0x19b] = 1;
    return { record, items: [], effects: [] };
  });
  const mem: ScriptMemory = {
    words: new Uint16Array(0x800), script: new Uint8Array(0x3700), globals: newGlobals(),
    partySize: STAND_IN, record: members[0].record, members: members.map((m) => m.record), effectsOf: () => [],
  };
  const engine = new Uint16Array(0x400);
  engine[0x33e] = STAND_IN;
  return { block: 0, mem, engine, members, vm: null, queue: [], wait: null, lines: [], unread: false, picture: null, seed };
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

function say(r: Runner, text: string): void {
  if (!r.lines.length) r.lines.push('');
  // `%` and a letter are marks in the stored text, taken to be colour changes (hyp): not shown
  r.lines[r.lines.length - 1] += text.replace(/%[A-Z]/g, '');
  r.unread = true;
}

/** commands passed over, and what the player is told (our words; '' says nothing) */
export const PASSED: Record<number, string> = {
  0x0b: '', 0x0c: 'An encounter belongs here; passed over.', 0x0d: '', 0x1c: '', 0x1d: '', 0x21: '',
  0x22: '', 0x23: '', 0x24: 'A fight belongs here; passed over.', 0x27: 'Treasure; not taken.',
  0x2c: 'A parley belongs here; passed over.', 0x2d: '', 0x2e: 'Damage; not applied.', 0x34: '', 0x36: 'Someone would join; passed over.',
  0x37: '', 0x38: 'A part of the program (training, camp or the like) belongs here; passed over.', 0x39: '', 0x3c: '', 0x3d: '',
  0x3e: '', 0x41: '', 0x43: '',
};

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
  if (op === 0x2b) {
    const menu = menuAt(r, at);
    vm.pc = menu.next;
    r.wait = { kind: 'menu', at };
    return false;
  }
  if (!info || info.dynamicTailHeadCount !== undefined) {
    host.note(`The script stops here: command ${op} is not in the remake.`);
    vm.stopped = true;
    return false;
  }
  const { ops, next } = operands(r, at, info.n);
  vm.pc = next;
  switch (op) {
    case 0x11:
      say(r, shown(r, ops[0]));
      return true;
    case 0x12:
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
    case 0x33:
      r.lines.push('');
      return true;
    case 0x0e: {
      const id = value(r, ops[0]) & 0xff;
      r.picture = id === 0xff ? null : id;
      return true;
    }
    case 0x3a:
      r.unread = false;
      r.wait = { kind: 'key' };
      return false;
    case 0x42:
      host.loadMap(value(r, ops[0]) & 0xff);
      return true;
    case 0x20: {
      const id = value(r, ops[0]) & 0xff;
      r.mem.words[0x16] = id;
      r.picture = null;
      if (!loadBlock(r, host, id)) host.note(`There is no script block ${id}.`);
      r.vm = null;
      r.queue = ['entry', 'step', 'look'];
      host.entered(id);
      return false;
    }
    case 0x0f:
    case 0x10:
      host.note('A typed answer is asked here; the remake does not take one.');
      vm.stopped = true;
      return false;
    default:
      // party strength reads as nothing; surprise answers no
      if (op === 0x1d && ops[0]) scriptWrite(r.mem, ops[0].word, 0);
      if (PASSED[op]) host.note(PASSED[op]);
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
