/**
 * Gateway to the Savage Frontier (Amiga): the script machine.
 *
 * Operand loader (image 0x1BC16 / 0x1C2D8) and the command handlers
 * (dispatcher 0x2E71C). Commands that only compute, branch or move values are
 * ported and checked against the game's handlers under Unicorn
 * (oracle/vm.py, vectors/vm.json.gz); for the rest the machine decodes the
 * operands and calls the host. Command names are ours. Evidence:
 * docs/gatewaytothesavagefrontier/amiga/data-structure.md, section 8.
 */
import { scriptRead, scriptReadString, scriptWrite, scriptWriteString, type ScriptMemory } from './script-mem.ts';

/** our names, by command byte; null: the game has no handler (it would hang) */
export const COMMANDS: readonly (string | null)[] = [
  'stop', 'goto', 'gosub', 'compare', 'add', 'subtract', 'divide', 'multiply',
  'random', 'store', 'pickMember', 'addMonsters', 'showEncounter', null, 'picture', 'inputNumber',
  'inputString', 'print', 'printPage', 'return', 'compareBoth', 'menuDown', 'ifEqual', 'ifNotEqual',
  'ifLess', 'ifGreater', 'ifAtMost', 'ifAtLeast', 'clearMonsters', null, null, null,
  'loadScript', 'loadMap', null, null, 'encounter', 'onGoto', 'onGosub', 'treasure',
  null, null, 'readIndexed', 'menuAcross', null, 'engineCall', 'damage', 'and',
  'or', null, 'findItem', 'newLine', 'passTime', 'writeIndexed', 'addCompanion', 'loadWalls',
  'program', 'askMember', 'pause', 'findSpell', 'redrawScene', 'repaintView', 'dropMember', 'findEffect',
  'destroyItems',
];

/** operand count the IF commands jump over; the variable-length commands count as 0 */
export const SKIP_OPERANDS: readonly number[] = [
  0, 1, 1, 2, 3, 3, 3, 3, 2, 2, 1, 3, 3, 0, 1, 2, 2, 1, 1, 0, 4, 0, 0, 0,
  0, 0, 0, 0, 0, 1, 6, 2, 1, 3, 2, 4, 0, 0, 0, 8, 3, 14, 3, 0, 6, 1, 5, 3,
  3, 0, 1, 0, 1, 3, 1, 3, 1, 1, 0, 3, 1, 0, 0, 1, 1,
];

/** flag order is the order of the IF commands 0x16..0x1B */
export type Flags = [boolean, boolean, boolean, boolean, boolean, boolean];

/** operands read by the commands the machine hands to the host */
const HOST_OPERANDS: Record<string, number> = {
  addMonsters: 3, showEncounter: 3, picture: 1, clearMonsters: 0, loadMap: 3, encounter: 0,
  treasure: 8, newLine: 0, passTime: 2, addCompanion: 2, loadWalls: 3, program: 1, askMember: 1,
  pause: 0, redrawScene: 1, repaintView: 0, dropMember: 0,
};

export interface VmMember {
  record: Uint8Array;
  /** item records: type at +0x2E, name codes at +0x2F.. */
  items: Uint8Array[];
  /** ids of the effects on the character */
  effects: number[];
}

export interface VmHost {
  /** 0..n-1 (0 when n <= 1); the game's generator */
  random(n: number): number;
  /** the sum of `count` dice */
  dice(count: number, sides: number): number;
  /** true when the member saves */
  save(member: VmMember, kind: number, modifier: number): boolean;
  /** true when the attack with this modifier hits */
  attack(member: VmMember, modifier: number): boolean;
  harm(member: VmMember, amount: number): void;
  removeItem(member: VmMember, item: Uint8Array): void;
  recalculate(member: VmMember): void;
  /** every command that reaches outside the machine, with its decoded operands */
  command(name: string, args: (number | number[])[]): void;
}

interface Operand { kind: number; lo: number; hi: number }

/** how a title reads and writes a script address (default: Gateway's, over its `ScriptMemory`) */
export interface ScriptIo {
  read(addr: number): number | undefined;
  write(addr: number, value: number): void;
  readString(addr: number): number[];
  writeString(addr: number, text: Uint8Array): void;
  /** what an operand read from memory is worth, by its kind 1 or 3 (default: the word read) */
  fromMemory?(kind: number, word: number): number;
  /** keeps a division's remainder (default: word 0x7F3F) */
  remainder?(value: number): void;
  /** operand counts the IF commands jump over (default `SKIP_OPERANDS`) */
  skip?: readonly number[];
}

/** what the machine itself touches; `party` stands for the words from 0x7C00 */
export interface VmMemory {
  script: Uint8Array;
  party: Uint16Array;
  record: Uint8Array;
  globals: { once7D00: number };
}

const gatewayIo = (m: ScriptMemory): ScriptIo => ({
  read: (addr) => scriptRead(m, addr),
  write: (addr, v) => scriptWrite(m, addr, v),
  readString: (addr) => scriptReadString(m, addr),
  writeString: (addr, text) => scriptWriteString(m, addr, text),
});

export interface VmState {
  pc: number;
  stack: number[];
  flags: Flags;
  /** operand cells keep their content between commands, as the game's do */
  operands: Operand[];
  strings: number[][];
  stopped: boolean;
  /** set by loadScript: run the new block's entry sequence */
  restart: boolean;
  /** pickMember with a member number beyond the party */
  missedMember: boolean;
}

export function newVmState(pc = 0x8000): VmState {
  return {
    pc,
    stack: [],
    flags: [false, false, false, false, false, false],
    operands: Array.from({ length: 101 }, () => ({ kind: 0, lo: 0, hi: 0 })),
    strings: Array.from({ length: 16 }, () => []),
    stopped: false,
    restart: false,
    missedMember: false,
  };
}

/**
 * The name test of findItem / destroyItems, on when their second operand is not
 * 0: item bytes +0x30..+0x32 equal the fourth, third and second operand.
 */
function nameMatches(item: Uint8Array, second: number, third: number, fourth: number): boolean {
  return item[0x30] === fourth && item[0x31] === third && item[0x32] === second;
}

/** Six-bit packed text of a literal string operand. */
export function unpackString(bytes: ArrayLike<number>): number[] {
  const out: number[] = [];
  const put = (c: number) => { if (c) out.push(c <= 0x1f ? c + 0x40 : c); };
  let phase = 1;
  let prev = 0;
  let cur = 0;
  let used = 0;
  while (used < bytes.length) {
    if (phase < 4) {
      prev = cur;
      cur = bytes[used++];
    }
    if (phase === 1) put(cur >> 2);
    else if (phase === 2) put(((prev << 4) | (cur >> 4)) & 0x3f);
    else if (phase === 3) put(((prev << 2) | (cur >> 6)) & 0x3f);
    else put(cur & 0x3f);
    phase = phase < 4 ? phase + 1 : 1;
  }
  if (phase === 4) put(cur & 0x3f);
  return out;
}

export class Vm<M extends VmMemory = ScriptMemory> {
  private slot = 0;

  readonly mem: M;
  private readonly io: ScriptIo;
  readonly host: VmHost;
  readonly members: VmMember[];
  readonly state: VmState;

  constructor(mem: M, host: VmHost, members: VmMember[], state: VmState = newVmState(), io: ScriptIo = gatewayIo(mem as unknown as ScriptMemory)) {
    this.mem = mem;
    this.io = io;
    this.host = host;
    this.members = members;
    this.state = state;
  }

  private byte(addr: number): number {
    return this.mem.script[(addr - 0x8000) & 0xffff];
  }

  private next(): number {
    this.state.pc = (this.state.pc + 1) & 0xffff;
    return this.byte(this.state.pc);
  }

  /** read `n` operands after the current byte; pc ends behind them */
  private load(n: number): void {
    const s = this.state;
    this.slot = 0;
    for (let i = 1; i <= n; i++) {
      const op = s.operands[i];
      op.kind = this.next();
      op.lo = this.next();
      if (op.kind >= 1 && op.kind <= 3) op.hi = this.next();
      else if (op.kind === 0x80) {
        const bytes: number[] = [];
        for (let k = 0; k < op.lo; k++) bytes.push(this.next());
        s.strings[++this.slot] = unpackString(bytes);
      } else if (op.kind === 0x81) {
        op.hi = this.next();
        s.strings[++this.slot] = this.io.readString(this.word(i));
      }
    }
    s.pc = (s.pc + 1) & 0xffff;
  }

  /** an operand taken as an address */
  private word(i: number): number {
    const op = this.state.operands[i];
    return (op.hi << 8) | op.lo;
  }

  /** an operand taken as a value */
  private value(i: number): number {
    const op = this.state.operands[i];
    if (op.kind === 0) return op.lo;
    if (op.kind === 2 || op.kind === 0x81) return this.word(i);
    const word = this.io.read(this.word(i)) ?? 0;
    return this.io.fromMemory ? this.io.fromMemory(op.kind, word) : word;
  }

  private isText(i: number): boolean {
    return this.state.operands[i].kind >= 0x80;
  }

  private write(addr: number, v: number): void {
    this.io.write(addr, v);
  }

  private compare(a: number, b: number): void {
    this.state.flags = [a === b, a !== b, a < b, a > b, a <= b, a >= b];
  }

  private compareText(a: number[], b: number[]): void {
    // bytes compare signed; the last two flags are not "at most" / "at least" but
    // prefix tests: a starts b, b starts a
    let order = 0;
    for (let i = 0; !order && i < Math.min(a.length, b.length); i++) order = (a[i] << 24 >> 24) - (b[i] << 24 >> 24);
    order ||= a.length - b.length;
    const starts = (x: number[], y: number[]) => x.length <= y.length && x.every((c, i) => y[i] === c);
    this.state.flags = [order === 0, order !== 0, order < 0, order > 0, starts(a, b), starts(b, a)];
  }

  private current(): VmMember | undefined {
    return this.members.find((m) => m.record === this.mem.record);
  }

  private gosub(to: number): void {
    this.state.stack.push(this.state.pc);
    this.state.pc = to;
  }

  private halt(): void {
    const s = this.state;
    s.stopped = true;
    s.stack.length = 0;
    this.host.command('stop', []);
  }

  private values(from: number, to: number): number[] {
    const out: number[] = [];
    for (let i = from; i <= to; i++) out.push(this.value(i));
    return out;
  }

  /** one command; `pc` points at its byte */
  step(): void {
    const s = this.state;
    const op = this.byte(s.pc);
    const name = COMMANDS[op] ?? null;
    if (name === null) return; // no handler: the game loops here
    switch (name) {
      case 'stop':
        s.pc = (s.pc + 1) & 0xffff;
        this.halt();
        return;
      case 'goto':
        this.load(1);
        s.pc = this.word(1);
        return;
      case 'gosub':
        this.load(1);
        this.gosub(this.word(1));
        return;
      case 'return': {
        s.pc = (s.pc + 1) & 0xffff;
        const back = s.stack.pop();
        if (back === undefined) {
          s.pc = (s.pc + 1) & 0xffff; // the stop handler steps once more
          this.halt();
        } else s.pc = back;
        return;
      }
      case 'compare':
        this.load(2);
        if (this.isText(1) || this.isText(2)) this.compareText(s.strings[1], s.strings[2]);
        else this.compare(this.value(1), this.value(2));
        return;
      case 'add':
      case 'subtract':
      case 'divide':
      case 'multiply': {
        this.load(3);
        const a = this.value(1);
        const b = this.value(2);
        let r: number;
        if (name === 'add') r = a + b;
        else if (name === 'subtract') r = b - a;
        else if (name === 'multiply') r = a * b;
        else {
          if (b === 0) throw new Error('division by zero (the game would trap)');
          r = Math.floor(a / b);
          if (this.io.remainder) this.io.remainder(a % b);
          else this.mem.party[0x33f] = a % b;
        }
        this.write(this.word(3), r & 0xffff);
        return;
      }
      case 'random': {
        this.load(2);
        let n = this.value(1) & 0xff;
        if (n < 0xff) n++;
        this.write(this.word(2), this.host.random(n) & 0xff);
        return;
      }
      case 'store':
        this.load(2);
        if (this.isText(1)) this.io.writeString(this.word(2), Uint8Array.from(s.strings[1]));
        else this.write(this.word(2), this.value(1));
        return;
      case 'pickMember': {
        this.load(1);
        const v = this.value(1) & 0xff;
        const index = v & 0x7f;
        const picked = this.members[index];
        if (picked) this.mem.record = picked.record;
        s.missedMember = !picked;
        this.mem.globals.once7D00 = picked ? 0 : 1;
        this.host.command(name, [index, v & 0x80 ? 1 : 0]);
        return;
      }
      case 'ifEqual':
      case 'ifNotEqual':
      case 'ifLess':
      case 'ifGreater':
      case 'ifAtMost':
      case 'ifAtLeast':
        s.pc = (s.pc + 1) & 0xffff;
        if (!s.flags[op - 0x16]) this.skip();
        return;
      case 'compareBoth': {
        this.load(4);
        const [a, b, c, d] = this.values(1, 4);
        const same = a === b && c === d;
        s.flags = [same, !same, false, false, false, false];
        return;
      }
      case 'onGoto':
      case 'onGosub': {
        this.load(2);
        const index = this.value(1) & 0xff;
        const count = this.value(2) & 0xff;
        s.pc = (s.pc - 1) & 0xffff;
        this.load(count);
        if (index < count) {
          if (name === 'onGoto') s.pc = this.word(index + 1);
          else this.gosub(this.word(index + 1));
        }
        return;
      }
      case 'readIndexed': {
        this.load(3);
        const from = (this.word(1) + (this.value(2) & 0xff)) & 0xffff;
        this.write(this.word(3), this.io.read(from) ?? 0);
        return;
      }
      case 'writeIndexed':
        this.load(3);
        this.write((this.word(2) + this.value(3)) & 0xffff, this.value(1));
        return;
      case 'and':
      case 'or': {
        this.load(3);
        const a = this.value(1);
        const b = this.value(2);
        const r = (name === 'and' ? a & b : a | b) & 0xff;
        this.compare(0, r);
        this.write(this.word(3), r);
        return;
      }
      case 'findSpell': {
        this.load(3);
        const spell = this.value(1) & 0xff;
        let slot = 0xff;
        let member = 0;
        for (const m of this.members) {
          const at = m.record.subarray(0x1e, 0x1e + 0x54).indexOf(spell);
          if (at >= 0) { slot = at; break; }
          if (m !== this.members[this.members.length - 1]) member++;
        }
        this.write(this.word(2), slot);
        this.write(this.word(3), member);
        return;
      }
      case 'findItem': {
        this.load(4);
        const [type, named, x, y] = [this.value(1), this.value(2), this.value(3), this.value(4)].map((v) => v & 0xff);
        const hit = this.members.some((m) => m.items.some((it) => (!type || it[0x2e] === type)
          && (!named || nameMatches(it, named, x, y))));
        s.flags = [hit, !hit, false, false, false, false];
        return;
      }
      case 'findEffect': {
        this.load(1);
        const has = this.current()?.effects.includes(this.value(1) & 0xff) ?? false;
        s.flags = [has, !has, false, false, false, false];
        return;
      }
      case 'destroyItems': {
        this.load(4);
        const [type, named, x, y] = [this.value(1), this.value(2), this.value(3), this.value(4)].map((v) => v & 0xff);
        for (const m of this.members) {
          for (const it of [...m.items]) {
            if ((!type || it[0x2e] === type) && (!named || nameMatches(it, named, x, y))) {
              this.host.removeItem(m, it);
            }
          }
          this.host.recalculate(m);
        }
        return;
      }
      case 'damage':
        this.damage();
        return;
      case 'inputNumber':
      case 'inputString':
        this.load(2);
        this.host.command(name, [this.word(2)]);
        return;
      case 'print':
      case 'printPage': {
        this.load(1);
        if (!this.isText(1)) s.strings[1] = [...String(this.value(1))].map((c) => c.charCodeAt(0));
        this.host.command(name, [s.strings[1]]);
        return;
      }
      case 'menuDown': {
        this.load(3);
        const to = this.word(1);
        const title = s.strings[1];
        const count = this.value(3) & 0xff;
        s.pc = (s.pc - 1) & 0xffff;
        this.load(count);
        this.host.command(name, [to, title, ...s.strings.slice(1, this.slot + 1)]);
        return;
      }
      case 'menuAcross': {
        this.load(2);
        const to = this.word(1);
        const count = this.value(2) & 0xff;
        s.pc = (s.pc - 1) & 0xffff;
        this.load(count);
        this.host.command(name, [to, ...s.strings.slice(1, this.slot + 1)]);
        return;
      }
      case 'loadScript':
        this.load(1);
        s.stopped = true;
        s.restart = true;
        this.host.command(name, [this.value(1) & 0xff]);
        return;
      case 'engineCall':
        this.load(1);
        this.host.command(name, [this.word(1)]);
        return;
      default: {
        const count = HOST_OPERANDS[name];
        if (count === 0) s.pc = (s.pc + 1) & 0xffff; // only the command byte
        else this.load(count);
        const args: (number | number[])[] = [];
        for (let i = 1; i <= count; i++) args.push(this.isText(i) ? [...s.strings[this.slot]] : this.value(i));
        this.host.command(name, args);
      }
    }
  }

  private skip(): void {
    const s = this.state;
    const n = (this.io.skip ?? SKIP_OPERANDS)[this.byte(s.pc)];
    if (n) this.load(n);
    else s.pc = (s.pc + 1) & 0xffff;
  }

  private damage(): void {
    this.load(5);
    const [flags, who, sides, bonus, extra] = this.values(1, 5).map((v) => v & 0xff);
    const fromCurrent = (who & 0x80) !== 0;
    const count = who & 0x7f;
    const roll = () => (this.host.dice(count, sides) + bonus) & 0xffff;
    let amount = roll();
    const halfOnSave = (flags & 0x10) !== 0;
    const all = (flags & 0x40) !== 0;
    const size = this.mem.party[0x33e] & 0xff;
    const position = () => {
      const i = this.members.findIndex((m) => m.record === this.mem.record);
      return i < 0 ? this.members.length : i;
    };
    // the member picked when not the whole party: after the current one, or a die on the party size
    const pick = () => (all ? 0 : fromCurrent ? position() + 1 : this.host.dice(1, size));
    const at = (n: number) => this.members[Math.max(0, Math.min(n, this.members.length) - 1)];
    let target = pick();
    const save = (m: VmMember, kind: number, modifier: number) => {
      if (!this.host.save(m, kind, modifier)) this.host.harm(m, amount);
      else if (halfOnSave) this.host.harm(m, amount);
    };
    if (flags & 0x80) {
      const modifier = flags & 0x1f;
      const kind = extra & 7;
      if (all) {
        for (const m of this.members) {
          if (flags & 0x20) this.host.harm(m, amount);
          else save(m, kind, modifier);
        }
      } else if (extra & 0x80) {
        const m = this.current()!;
        if (kind === 0 || !this.host.save(m, kind - 1, modifier)) this.host.harm(m, amount);
        else if (halfOnSave) this.host.harm(m, amount);
      } else {
        save(at(target), kind, modifier);
      }
    } else {
      for (let i = 1; i <= flags; i++) {
        // picked again for every attack, the first included
        target = fromCurrent ? position() + 1 : this.host.dice(1, size);
        const m = at(target);
        if (this.host.attack(m, extra)) this.host.harm(m, amount);
        amount = roll();
      }
    }
    this.host.command('damageDone', []);
  }
}
