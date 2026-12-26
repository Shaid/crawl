/**
 * Eye of the Beholder II (DOS): the rules "walk a level" needs, from the user's own `START.EXE` (addresses are places
 * in the unpacked program). The first game's `Game` does the work where the two programs agree, with this game's
 * addresses and record sizes as its profile; what differs is here. Checked against the original under Unicorn
 * (`../rules_oracle/`, `../__tests__/rules.test.ts`). Scripts, monsters, items, characters and decorations are not
 * ported.
 */
import { Game, type Host, type Profile } from '../../eotb/rules.ts';
import { present } from '../party.ts';

/** places in START.EXE's data segment */
export const B = {
  blocks: 0xa360,          // 1024 x 10: walls[4], flags u16, items u16, script offset u16
  dirStep: 0x20e9, wallVmp: 0x2178, wallShape: 0x21c8, wallSpecial: 0x2218, wallFlags: 0x2268, wallCount: 80,
  level: 0x6dce, sub: 0x6dd0, party: 0x6dd2, dir: 0x6dd4, seed: 0x6962,
  items: 0x71ca,           // 600 x 14, the first game's record
  itemTypes: 0x946e,       // 16 bytes each
  itemNameCount: 0xe5a0,   // the names are in a far segment of their own, 35 bytes each
  redraw: 0xd0aa, redrawView: 0xdf24, turned: 0xdf2c, clickFlags: 0xdf4c, footstep: 0x5a28, steps: 0xe5c8,
  visibleBlocks: 0x9446,
  doors: 0x929c,           // 3 x { block u16, direction s8 }
  doorMask: 0x5a2b,        // [-1] closed bit, [1] open bit
  force: 0x9346,           // 5 x { block u16, ... } : the party's walls of force (wall 0x4A)
} as const;

export const EOB2_PROFILE: Profile = {
  blocks: B.blocks, blockSize: 10, dirStep: B.dirStep, dirSide: null, wallFlags: B.wallFlags,
  party: B.party, dir: B.dir, seed: B.seed, diceDivisor: 0x8000, redraw: B.redraw, redrawView: B.redrawView,
  items: B.items, blockItems: 6, level: B.level,
};

type Run = (block: number, flags: number) => void;

export class Game2 extends Game {
  constructor(host: Host, d: Uint8Array = new Uint8Array(0x10000)) { super(host, d, EOB2_PROFILE); }
  /** set by a front end: a script that reaches something not ported ends there and says what (else it throws) */
  onStop?: (what: string) => void;
  /** for comparing play with the program: told before a script run or a hit on a wall, and again when it has ended */
  tap?: (kind: 'script' | 'wall', block: number, arg: number) => () => void;
  /** the program's image past its data segment (segment as in the file): the spell table, for what flies */
  far?: (segment: number, offset: number) => number;
  /** the number of the spell taking effect: a register the area routine reads without setting it */
  effectNumber = 0;
  /** ITEM.DAT's names, by the name numbers in the records; scripts compare them (`items.ts` `loadItems`) */
  names: string[] = [];

  /**
   * 0x1E2D1. Besides the first game's test: stepping from the party's square into wall 0x4A that is in the party's
   * list of walls of force takes that wall away, and the square then counts as wall 0.
   */
  override passable(block: number, dir: number): number {
    const t = this.step(block, dir);
    const w = this.s8(this.block(t) + this.sideMet(dir));
    let flags = this.s8(B.wallFlags + w);
    if (w === 0x4a && block === this.u16(B.party)) {
      for (let i = 0; i < 5; i++) if (this.u16(B.force + 6 * i) === t) { this.removeForce(i); flags = this.s8(B.wallFlags); }
    }
    if (!(flags & 1)) return 0xffff;
    if (this.u16(this.block(t) + 4) & 7) return 0xffff;
    return t;
  }
  /** 0x243FC */
  removeForce(i: number): void {
    const at = this.block(this.u16(B.force + 6 * i));
    for (let k = 0; k < 4; k++) this.w8(at + k, 0);
    this.w16(B.force + 6 * i, 0);
    this.w8(B.redraw, 1);
  }
  /** 0x1BB3F */
  override blocked(): void { this.call('print', 0x35ae, this.dsSeg); this.call('sound', 0x1d); this.call('screen'); }

  /** 0x24F36: leave (script flag 2), a footfall every fourth step, enter (flag 1); wall 0x1A vanishes behind the party */
  override moveTo(block: number, run: Run): void {
    this.call('monsters.update');
    const old = this.u16(B.party);
    this.w16(B.party, block);
    run(old, 2);
    this.w16(B.footstep, this.u16(B.footstep) + 1);
    if (this.s16(B.footstep) > 3) { this.call('print', 0x5b29, this.dsSeg); this.w16(B.footstep, 0); }
    run(block, 1);
    if (this.wall(block, 0) === 0x1a) for (let k = 0; k < 4; k++) this.w8(this.block(block) + k, 0);
    this.call('monsters.update');
    this.w16(B.steps, this.u16(B.steps) + 1);
    this.w8(B.redrawView, 0xff);
    this.w8(B.redraw, 1);
    this.call('screen.compass');
  }
  /** the four step routines, 0x1BFE0..0x1C0ED: a step that is taken says so (a script's moves do not) */
  override move(how: 'forward' | 'back' | 'left' | 'right', run: Run): boolean {
    const moved = super.move(how, run);
    if (moved) this.w8(B.turned, 1);
    return moved;
  }
  /** 0x1C05F / 0x1C082 */
  override turn(how: 'left' | 'right'): void {
    this.w16(B.dir, (this.u16(B.dir) + (how === 'left' ? -1 : 1)) & 3);
    this.w8(B.redrawView, 0xff);
    this.w8(B.turned, 1);
    this.w8(B.redraw, 1);
  }

  // ---- doors: up to three move at once ----
  /** which side of a door block carries the door */
  doorSideOf(b: number): number { return this.flagsOf(this.wall(b, 0)) & 8 ? 0 : 1; }
  private wallAt(b: number, side: number) { return this.s8(this.block(b) + side); }
  private slot(i: number) { return B.doors + 3 * i; }
  private bump(a: number, d: number) { this.w8(a, this.u8(a) + d); }
  /** 0x1E245: redraw if the square is in view */
  seen(b: number) { for (let i = 0; i < 15; i++) if (this.u16(B.visibleBlocks + 2 * i) === b) { this.w8(B.redraw, 1); break; } }
  private doorSound(flags: number, dir: number) { this.call('sound.door', flags & 0x20 ? 5 : dir === -1 ? 4 : 3); }

  /** 0x250C9: start a door moving towards `dir` (1 open, -1 closed) */
  moveDoor(block: number, dir: number): void {
    const side = this.doorSideOf(block);
    let w = this.wallAt(block, side);
    if (this.s8(B.doorMask + dir) & this.s8(B.wallFlags + w)) return;
    let have = -1, free = -1;
    for (let i = 0; i < 3 && have < 0; i++) {
      const b = this.u16(this.slot(i));
      if (b === block) have = i; else if (!b && free < 0) free = i;
    }
    const at = this.block(block);
    if (have < 0 && free < 0) {                                  // no slot left: the door is there at once
      const mask = this.s8(B.doorMask + dir);
      do w = ((w + dir) << 24) >> 24; while (!(mask & this.s8(B.wallFlags + w)));
      this.w8(at + side, w);
      this.w8(at + (side ^ 2), w);
      this.seen(block);
      return;
    }
    const s = this.slot(have < 0 ? free : have);
    this.w16(s, block);
    this.w8(s + 2, dir);
    if (this.s8(B.doorMask - dir) & this.s8(B.wallFlags + w)) {    // at the far end; else it only turns under way
      this.bump(at + side, dir);
      this.bump(at + (side ^ 2), dir);
      this.doorSound(0, dir);
    }
    this.call('timer.on', 0xc, 1);
  }
  /** 0x27F68: the door timer, one step of every door in the three slots */
  doorStep(): void {
    for (let i = 0; i < 3; i++) {
      const s = this.slot(i), block = this.u16(s), dir = this.s8(s + 2);
      if (!block) continue;
      const side = this.doorSideOf(block), at = this.block(block) + side;
      this.bump(at, dir);
      this.bump(at + 2, dir);
      const flags = this.s8(B.wallFlags + this.s8(at));
      this.seen(block);
      this.doorSound(flags, dir);
      if (flags & 0x30) this.w16(s, 0);
    }
  }
  /** 0x252E6 */
  override openDoor(block: number): void { this.moveDoor(block, 1); }
  /** 0x252F9: not on a monster, nor on the party */
  override closeDoor(block: number): void {
    if (this.u16(this.block(block) + 4) & 7 || this.u16(B.party) === block) return;
    this.moveDoor(block, -1);
  }
  /** 0x25326 */
  override toggleDoor(block: number): void {
    if (this.u16(this.block(block) + 4) & 7 || this.u16(B.party) === block) return;
    let dir = 0;
    for (let i = 0; i < 3; i++) if (this.u16(this.slot(i)) === block) dir = -this.s8(this.slot(i) + 2);
    if (!dir) dir = this.flagsOf(this.wallAt(block, this.doorSideOf(block))) & 1 ? -1 : 1;
    this.moveDoor(block, dir);
  }

  // ---- the wall ahead ----
  /** 0x259E1 -> 0x25941: the wall of the block ahead that faces the party, by its special type */
  click(run: Run): number {
    this.w16(B.clickFlags, 0x40);
    const dir = this.u16(B.dir);
    return this.hitWall(this.step(this.u16(B.party), dir), dir, run);
  }
  /** 0x25941: the face of block `b` that looks back along `dir`, hit with the click flags already set (a hand, a
   * thing in flight) */
  hitWall(b: number, dir: number, run: Run): number {
    const side = dir ^ 2;
    const type = this.s8(B.wallSpecial + this.wallAt(b, side));
    if (!type) return 0;
    const mask = ((this.u16(this.block(b) + 4) & 0xf8) >> 3) | 0xe0;
    if (!(this.u16(B.clickFlags) & mask) || type < 1) return 0;
    const ended = this.tap?.('wall', b, dir);
    const r = this.handle(type, b, side, run);
    this.w16(B.clickFlags, 0);
    this.w8(B.redraw, 1);
    if (r) ended?.();                            // a press that missed the thing changes nothing: not compared
    return r;
  }
  /** 0x253DC: the strongest member able to tries a door without a button */
  private force(block: number, side: number): number {
    if (!this.call('hit.door') && this.u16(B.clickFlags) === 0x40) return 0;
    const at = (c: number) => 0xe608 + 0x159 * c, str = (c: number) => this.s8(at(c) + 0x0d), pct = (c: number) => this.s8(at(c) + 0x0f);
    let best = -1;
    for (let c = 0; c < 6; c++) {
      if (!present(this, c, 0xd)) continue;
      // as compiled the newcomer's strength is taken with the standing one's percentage
      if (best < 0 || str(best) + pct(best) <= str(c) + pct(best)) best = c;
    }
    if (best < 0) return 1;                                      // the program builds the line and does not show it
    const strength = Math.min(str(best), 18);
    if (((this.roll(1, 20, 0) << 16) >> 16) <= this.s16(0x5a2d + 2 * strength)) {
      this.call('print', 0x5b55, this.dsSeg);
      const open = this.u8(this.block(block) + side) === 0x33 ? 8 : 0x12;
      this.w8(this.block(block) + side, open);
      this.w8(this.block(block) + (side ^ 2), open);
      this.openDoor(block);
    } else this.call('print', 0x5b6c, this.dsSeg);
    return 1;
  }
  /** the handlers of the table at DS:5A75 that are ported: door button (1), switches (2-4, 8), forcing a door (5), stuck door (6), 7 and 9 */
  private handle(type: number, block: number, side: number, run: Run): number {
    const flags = this.u16(B.clickFlags);
    const script = (delta: number, ran = this.u16(B.clickFlags)) => {
      if (!this.call('hit', this.s8(B.wallShape + this.wallAt(block, side)))) return 0;   // 0x24FC8
      if (delta) { this.bump(this.block(block) + side, delta); this.w8(B.redraw, 1); }
      run(block, ran);
      return 1;
    };
    const stuck = () => {                                        // 0x258CD
      if (!this.call('hit.door') && flags === 0x40) return 0;
      if (!(this.flagsOf(this.wallAt(block, side)) & 0x20)) return 0;
      this.call('print', 0x5bd2, this.dsSeg);
      return 1;
    };
    switch (type) {
      case 1:                                                    // 0x25568
        if (!this.call('hit.button') && flags === 0x40) return stuck();
        this.toggleDoor(block);
        this.call('sound', 6);
        return 1;
      case 2: case 8: return script(0, 0x40);                    // 0x25649 hands the script 0x40, whatever hit
      case 3: return script(1);
      case 4: return script(-1);
      case 5: return this.force(block, side);
      case 6: return stuck();
      case 7: case 9: run(block, flags); return 1;              // 0x25924
      default: return this.call(`wall.special${type}`, block, side);
    }
  }
}
