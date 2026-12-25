/**
 * Runs the program's own party commands on the offline harness, so that the
 * port in play.ts can be compared with them. Test oracle only.
 */
import { BANK_SECTORS, bankLba, liveQuest, parseQuest, type Quest } from './dungeon.ts';
import type { Disc } from './disc.ts';
import type { Machine, Pose } from './machine.ts';
import { openMachine } from './views.ts';

/** Entry points of dungeon 1 in bank 5 (the other programs differ only in operands). */
const TURN = 0xcd30;
const MOVE = 0xcd87;
const CLICK_WALL = 0xcfac;
const BANK5 = 0x68 + 5;
const COMPOSE_VIEW = 0xa097;
const ADD_TIMELINE_EVENT = 0x5d58;
const SET_MAP = 0x4f73;
/** In the fixed bank: queue an effect for a square (the door button's last step). */
const ADD_EVENT = 0x4f45;
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

export class PlayOracle {
  readonly machine: Machine;
  private readonly disc0: Uint8Array;
  private readonly snapshot: { pages: (Uint8Array | undefined)[]; mpr: Uint8Array; regs: number[] };

  constructor(disc: Disc, q: number) {
    this.disc0 = disc.read(bankLba(q), BANK_SECTORS).slice();
    this.machine = openMachine(disc, q).machine;
    const c = this.machine.cpu;
    // Composing the view is the bulk of a loop pass and changes no dungeon data.
    c.hooks.set(COMPOSE_VIEW, () => {});
    this.snapshot = { pages: c.pages.map((p) => p?.slice()), mpr: c.mpr.slice(), regs: [c.a, c.x, c.y, c.sp, c.p, c.pc] };
  }

  /** The dungeon as parsed from the disc, before the new game. */
  discQuest(): Quest {
    return parseQuest(this.disc0);
  }

  reset(): void {
    const c = this.machine.cpu;
    this.snapshot.pages.forEach((p, i) => p && c.pages[i]!.set(p));
    c.mpr.set(this.snapshot.mpr);
    [c.a, c.x, c.y, c.sp, c.p, c.pc] = this.snapshot.regs as [number, number, number, number, number, number];
  }

  /** The dungeon as it is now in memory. */
  quest(): Quest {
    const [a, b] = this.machine.dataBanks();
    const now = new Uint8Array(0x4000);
    now.set(a!, 0);
    now.set(b!, 0x2000);
    return liveQuest(this.disc0, now);
  }

  place(p: Pose): void {
    this.machine.setPose(p);
  }

  /**
   * The program handles input with the party's map selected; events of the
   * passes before may have left another one.
   */
  private selectPartyMap(): void {
    const c = this.machine.cpu;
    const { pc } = c;
    c.x = c.read(0x203e);
    c.call(SET_MAP);
    c.pc = pc;
  }

  private far(address: number, a = 0): void {
    this.selectPartyMap();
    const c = this.machine.cpu;
    const { pc } = c;
    const slot = c.mpr[6]!;
    c.mpr[6] = BANK5;
    c.a = a;
    c.call(address);
    c.mpr[6] = slot;
    c.pc = pc;
  }

  command(n: number): void {
    this.far(n <= 2 ? TURN : MOVE, n);
  }

  clickWall(): void {
    this.far(CLICK_WALL);
  }

  /**
   * The click handler's door button branch after its screen-position test:
   * toggle the door ahead.
   */
  pressDoorButton(): void {
    const { map, x, y, direction } = this.machine.pose;
    // The handler gets here only with a door and its button ahead.
    const [tx, ty] = [x + DX[direction]!, y + DY[direction]!];
    const at = this.quest().maps[map]!;
    const door = at.squares.find((s) => s.x === tx && s.y === ty)?.things.find((t) => t.type === 0);
    if ((at.columns[tx]?.[ty] ?? 0) >> 5 !== 4 || !door || !((door.words[0]! >> 6) & 1)) return;
    this.selectPartyMap();
    const c = this.machine.cpu;
    const { pc } = c;
    c.x = x + DX[direction]!;
    c.y = y + DY[direction]!;
    c.a = 2;
    c.call(ADD_EVENT);
    c.pc = pc;
  }

  /**
   * Drop the program's creature behaviour events (types 29 to 41 of its
   * timeline), so that a generated group stays where it was made.
   */
  holdCreatures(): void {
    const c = this.machine.cpu;
    const step = c.step.bind(c);
    c.step = () => {
      const type = c.pc === ADD_TIMELINE_EVENT ? c.read(0x2939) : 0;
      if (type >= 29 && type <= 41) c.returnFromHook();
      else step();
    };
  }

  tick(n = 1): void {
    this.machine.run(n);
  }

  get champions(): number {
    return this.machine.cpu.read(0x20da);
  }
}
