/**
 * The pieces of the creature rules that are ported so far: the program's random
 * numbers and its test of whether a creature can move a square. Our own code,
 * browser safe, compared with the program by verify-creature-rules.ts. Nothing
 * here moves a creature yet; the behaviour events are not ported.
 */
import type { QuestMap } from './dungeon.ts';

const BANK = 0x2000;

/** The program's generator: two bytes of state. */
export class Random {
  a: number;
  b: number;

  constructor(a: number, b: number) {
    this.a = a & 0xff;
    this.b = b & 0xff;
  }

  next(): number {
    const carry = this.a >> 7;
    const sum = (((this.a << 1) | carry) & 0xff) + 0x4e + carry;
    this.a = (sum ^ 0x3a) & 0xff;
    this.b = ((this.a ^ this.b) + 0xc3 + (sum >> 8)) & 0xff;
    return this.b;
  }

  /** 0 to n - 1. */
  below(n: number): number {
    return this.next() % n;
  }
}

/** What the movement test reads of a creature kind. */
export interface Kind {
  kind: number;
  /** Loop passes a move; 255 for one that never moves. */
  ticks: number;
  attributes: number;
  /** 10 and more: looks where a teleporter leads before stepping in. */
  wariness: number;
}

/** A kind's information record in one dungeon (its program block). */
export function creatureKind(block: Uint8Array, kind: number): Kind {
  // The table bank and address are operands of the fixed bank at $4000.
  const fixed = (address: number): number => block[address - 0x4000]!;
  const bank = fixed(0x5478) * BANK - 0x8000;
  const data = (address: number): number => block[bank + address]!;
  const offsets = fixed(0x547d) | (fixed(0x547e) << 8);
  const info = (fixed(0x5481) | (fixed(0x5486) << 8)) + data(offsets + kind);
  return {
    kind,
    ticks: data(info + 6),
    attributes: data(info + 2) | (data(info + 3) << 8),
    wariness: data(info + 17) >> 4,
  };
}

export interface Step {
  possible: boolean;
  /** Stopped by a wall, stairs or a pit; by a door; by the party. */
  wall: boolean;
  door: boolean;
  party: boolean;
}

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const ATTRIBUTE_PASSES_DOORS = 0x40;
const ATTRIBUTE_LEVITATES = 0x20;

/**
 * Can a creature of this kind on `map` at x, y move one square in `direction`?
 * With `imaginary`, pits and walls that are only pictures count as open.
 */
export function canMove(
  maps: readonly QuestMap[],
  party: { map: number; x: number; y: number },
  kind: Kind,
  map: number,
  x: number,
  y: number,
  direction: number,
  imaginary: boolean,
): Step {
  const step: Step = { possible: false, wall: false, door: false, party: false };
  if (kind.ticks === 255) return step;
  const tx = x + DX[direction]!;
  const ty = y + DY[direction]!;
  const m = maps[map]!;
  const v = m.columns[tx]?.[ty] ?? 0;
  const type = v >> 5;
  const things = m.squares.find((s) => s.x === tx && s.y === ty)?.things ?? [];
  const wall = (): Step => ({ ...step, wall: true });
  if (type === 0 || type === 3) return wall();
  if (type === 2 && !(v & 1 && imaginary) && v & 8 && !(kind.attributes & ATTRIBUTE_LEVITATES)) return wall();
  if (type === 6 && !(v & 4) && !(v & 1 && imaginary)) return wall();
  if (type === 5 && v & 8 && kind.wariness >= 10) {
    const t = things[0];
    // A teleporter for creatures only, into a map where this kind does not live.
    if (t && ((t.words[0]! >> 13) & 3) === 1 && !maps[t.words[1]! >> 8]!.creatureTypes.includes(kind.kind)) return wall();
  }
  if (party.map === map && party.x === tx && party.y === ty) return { ...step, party: true };
  if (type === 4) {
    const door = things.find((t) => t.type === 0);
    // How far the door must have risen for this creature to pass under it.
    const height = door && door.words[0]! & 0x20 ? ((kind.attributes >> 7) & 3) + 1 : 2;
    const state = v & 7;
    if (state >= height && state !== 5 && !(kind.attributes & ATTRIBUTE_PASSES_DOORS)) return { ...step, door: true };
  }
  if (things.some((t) => t.type === 4)) return step;
  return { ...step, possible: true };
}

/** The whole twenty-six byte record of a kind (see `creatureKind`). */
export function kindInfo(block: Uint8Array, kind: number): Uint8Array {
  const fixed = (address: number): number => block[address - 0x4000]!;
  const bank = fixed(0x5478) * BANK - 0x8000;
  const offsets = fixed(0x547d) | (fixed(0x547e) << 8);
  const at = bank + (fixed(0x5481) | (fixed(0x5486) << 8)) + block[bank + offsets + kind]!;
  return block.slice(at, at + 26);
}
