/**
 * Lands of Lore (DOS CD) rules, ported from the user's own `MAIN.EXE` (never from another reimplementation): dice,
 * block arithmetic, passability, the party's steps and turns, doors, wall clicks and the wall-table loader. Every
 * function works on byte images of two of the program's data segments at the program's own offsets and is checked
 * against the original code under Unicorn (`rules_oracle/`, `__tests__/rules.test.ts`): same memory, same calls out,
 * same result. Calls into code that is not ported (scripts, sound, drawing, animation) go to the `Host`.
 */

/** offsets in the default data segment (`ds`) and in the far data segment (`fs`, the program's segment 0x2803) */
export const L = {
  blocks: 0x8203,       // ds: 1024 x 10: walls[4], assigned objects u16, draw objects u16, direction u8, flags u8
  wallFlags: 0x531e,    // ds: per wall number
  wallShape: 0x536e,    // ds: decoration index per wall number
  wallVmp: 0x53be,      // ds
  wallSpecial: 0x56,    // fs: what a click on the wall does
  wallAutomap: 0x3835,  // fs
  party: 0x7fd0, partyX: 0x7fd2, partyY: 0x7fd4, lastDir: 0x7fd8, dir: 0x7fdf, redraw: 0x7fdc,
  partyFlags: 0x7fda, updateFlags: 0x8094, quiet: 0x7fd6, mapDirty: 0x7fb6, doorHandled: 0x4be0,
  doors: 0x4ed0,        // ds: 3 x {block u16, side s8, step s8}
  seed: 0x3e0c,         // ds: the C library's random seed
  monsters: 0x15fa, monsterSize: 0x2e, items: 0x1cfd, itemSize: 16, // fs
} as const;

/** DGROUP and the far data segment, relative to the load module */
export const DGROUP = 0x2e2d;
const FARSEG = 0x2803, MZ_HEADER = 0x3800;

/** the two segments as the program starts with them, from the user's file */
export function loadSegments(exe: Uint8Array): { ds: Uint8Array; fs: Uint8Array } {
  if ((exe[8]! | (exe[9]! << 8)) * 16 !== MZ_HEADER) throw new Error('loadSegments: not the expected MAIN.EXE');
  const seg = (s: number) => {
    const out = new Uint8Array(0x10000);
    out.set(exe.subarray(MZ_HEADER + s * 16, MZ_HEADER + s * 16 + 0x10000));
    return out;
  };
  return { ds: seg(DGROUP), fs: seg(FARSEG) };
}

/** calls into code that is not ported: a name and the 16-bit arguments the original pushes; the result is AX */
export interface Host { call(name: string, args: number[]): number }

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;

export interface Button { flags: number; needsMember: number }

export class LolRules {
  readonly host: Host;
  readonly ds: Uint8Array;                 // the default data segment
  readonly fs: Uint8Array;                 // the far data segment
  constructor(host: Host, ds: Uint8Array = new Uint8Array(0x10000), fs: Uint8Array = new Uint8Array(0x10000)) {
    this.host = host; this.ds = ds; this.fs = fs;
  }

  u8(a: number) { return this.ds[a & 0xffff]!; }
  u16(a: number) { return this.u8(a) | (this.u8(a + 1) << 8); }
  w8(a: number, v: number) { this.ds[a & 0xffff] = v & 0xff; }
  w16(a: number, v: number) { this.w8(a, v); this.w8(a + 1, v >> 8); }
  f8(a: number) { return this.fs[a & 0xffff]!; }
  f16(a: number) { return this.f8(a) | (this.f8(a + 1) << 8); }
  fw8(a: number, v: number) { this.fs[a & 0xffff] = v & 0xff; }
  call(name: string, ...args: number[]) { return this.host.call(name, args.map(v => v & 0xffff)) & 0xffff; }

  // ---- dice ----
  /** 0000:0a6a, the C library's generator */
  rand(): number {
    const s = (Math.imul((this.u16(L.seed) | (this.u16(L.seed + 2) << 16)), 0x015a4e35) + 1) >>> 0;
    this.w16(L.seed, s); this.w16(L.seed + 2, s >>> 16);
    return (s >>> 16) & 0x7fff;
  }
  /** 0845:0636: the sum of `times` rolls of a die with `pips` sides */
  roll(times: number, pips: number): number {
    times = s16(times); pips = s16(pips);
    let sum = 0;
    if (pips > 0 && times > 0) for (let i = 0; i < times; i++) {
      let r = (Math.trunc(this.rand() * pips / 0x8000) + 1) & 0xffff;
      if (s16(r) > pips) r = (r - pips) & 0xffff;
      sum = (sum + r) & 0xffff;
    }
    return sum;
  }

  // ---- blocks ----
  block(b: number) { return (L.blocks + 10 * b) & 0xffff; }
  wall(b: number, side: number) { return this.u8(this.block(b) + side); }
  setWall(b: number, side: number, v: number) { this.w8(this.block(b) + side, v); }
  objects(b: number) { return this.u16(this.block(b) + 4); }
  /** wall numbers are read as signed bytes by the program */
  flagsOf(wall: number) { return this.u8(L.wallFlags + s8(wall)); }
  /** 09aa:0183: the neighbouring block on the 32 x 32 torus */
  newBlock(b: number, dir: number) { return (b + this.u16(0x2236 + 2 * dir)) & 0x3ff; }
  /** 0845:0cf7: does the block's wall (facing a party moving in `dir`; -1: any wall) have one of the flag bits */
  testWall(b: number, dir: number, mask: number): boolean {
    if (this.u8(this.block(b) + 9) & 0x10) return true;
    if (s16(dir) !== -1) return (this.flagsOf(this.wall(b, (dir ^ 2) & 0xffff)) & mask) !== 0;
    for (let side = 0; side < 4; side++) if (this.flagsOf(this.wall(b, side)) & mask) return true;
    return false;
  }
  /** 09aa:0404: may the party enter the block: no blocking wall, no monster in its object chain */
  passable(b: number, dir: number): boolean {
    if (this.testWall(b, dir, 1)) return false;
    let id = this.objects(b);
    for (let n = 0; id && n < 0x1000; n++) {
      if (id & 0x8000) return false;
      id = this.f16(L.items + id * L.itemSize);
    }
    return true;
  }
  /** 1aff:030e: map coordinates of a block and an offset inside it */
  coords(b: number, xOff: number, yOff: number): [number, number] {
    return [(((b & 0x1f) << 8) | xOff) & 0xffff, (((b & 0xffe0) << 3) | yOff) & 0xffff];
  }

  // ---- steps and turns ----
  /** 09aa:0458: one step. `anim` 0 forward, 1 back, 2 left, 3 right; `button` is the pad button to light (0: none) */
  move(dir: number, flag: number, anim: number, button: number): void {
    void flag;
    if (button) this.call('highlight', button, 1);
    const cur = this.u16(L.party);
    const next = this.newBlock(cur, dir);
    if (!this.passable(next, dir)) {
      this.call('blocked', anim === 0 ? 1 : 0);
      this.call('highlight', button, 0);
      return;
    }
    this.w8(L.lastDir, dir);
    this.w16(L.party, next);
    this.w8(L.redraw, 1);
    const [x, y] = this.coords(next, 0x80, 0x80);
    this.w16(L.partyX, x); this.w16(L.partyY, y);
    this.w16(L.updateFlags, this.u16(L.updateFlags) & 0xfdff);
    this.call('script', cur, 4);
    this.call('script', next, 1);
    if (!(this.u16(L.updateFlags) & 0x200)) {
      this.call('environment', 2);
      if (this.u8(L.redraw)) {
        if (anim === 0) this.call('animForward', 2);
        else if (anim === 1) this.call('animBack', 2);
        else if (anim === 2) this.call('animLeft', 1);
        else if (anim === 3) this.call('animRight', 1);
      } else this.call('draw', 0);
      this.call('highlight', button, 0);
      if (this.u16(L.party) === next) {
        this.call('script', cur, 8);
        this.call('script', next, 2);
        // a wall of this kind closes behind the party
        if (this.wall(next, 0) === 0x1a) for (let i = 0; i < 4; i++) this.setWall(next, i, 0);
      }
    }
    this.call('mapBlock', this.u16(L.party));
  }
  private refused(b: Button) { return b.needsMember !== 0 && !(this.u16(L.partyFlags) & 4); }
  /** the four step buttons: 09aa:0197, 01e4, 0219, 026a */
  step(which: 'forward' | 'back' | 'left' | 'right', b: Button): number {
    if (this.refused(b)) return 0;
    const d = this.u8(L.dir) | (this.u8(L.dir + 1) << 8);
    const run = (b.flags & 0x1080) === 0x1080 ? 1 : 0;
    if (which === 'forward') this.move(d, run, 0, 0x50);
    else if (which === 'back') this.move(d ^ 2, 0, 1, 0x53);
    else if (which === 'left') this.move((d - 1) & 3, run, 2, 0x52);
    else this.move((d + 1) & 3, run, 3, 0x54);
    return 1;
  }
  /** 09aa:02bb (left) and 09aa:033f (right) */
  turn(which: 'left' | 'right', b: Button): number {
    if (this.refused(b)) return 0;
    const light = which === 'left' ? 0x4f : 0x51;
    this.call('highlight', light, 1);
    this.w16(L.dir, (this.u16(L.dir) + (which === 'left' ? -1 : 1)) & 3);
    this.w8(L.redraw, 1);
    this.call('script', this.u16(L.party), 0x4000);
    this.call('environment', 2);
    // the right turn puts its button out before the animation, the left turn after it
    if (which === 'right') this.call('highlight', light, 0);
    if (this.u8(L.redraw)) this.call(which === 'left' ? 'animTurnLeft' : 'animTurnRight', 1);
    else this.call('draw', 0);
    if (which === 'left') this.call('highlight', light, 0);
    this.call('script', this.u16(L.party), 0x10);
    return 1;
  }

  // ---- doors ----
  private door(i: number) { const a = L.doors + 4 * i; return { a, block: this.u16(a), side: s8(this.u8(a + 2)), step: s8(this.u8(a + 3)) }; }
  /** the flag a door's wall reaches at the end of a movement with this step (0x10 open, 0x20 shut: the program's table) */
  private doorEnd(step: number) { return s8(this.u8(0x2849 + step)) & 0xffff; }
  private nudge(b: number, side: number, step: number) {
    this.setWall(b, side, this.wall(b, side) + step);
    this.setWall(b, side ^ 2, this.wall(b, side ^ 2) + step);
  }
  /** 13e8:0358: open a shut door, shut an open one, reverse a moving one. `want` 0: decide here */
  doorSwitch(b: number, want: number): void {
    if (this.u16(L.party) === b || this.objects(b) & 0x8000) return;
    let step = s16(want);
    if (!step) for (let i = 0; i < 3; i++) if (this.door(i).block === b) { step = -this.door(i).step; break; }
    if (!step) {
      const k = this.flagsOf(this.wall(b, 0)) & 8 ? 0 : 1;
      step = this.flagsOf(this.wall(b, k)) & 1 ? 1 : -1;
    }
    this.doorStart(b, step);
  }
  /** 13e8:03e9 */
  doorStart(b: number, step: number): void {
    step = s16(step);
    const side = this.flagsOf(this.wall(b, 0)) & 8 ? 0 : 1;
    let wall = this.wall(b, side);
    if (this.flagsOf(wall) & this.doorEnd(step)) return;
    let found = -1, free = -1;
    for (let i = 0; i < 3 && found < 0; i++) {
      if (this.door(i).block === b) found = i;
      else if (this.door(i).block === 0 && free < 0) free = i;
    }
    if (found < 0 && free < 0) {
      // no free mover: the door jumps to its end
      for (let n = 0; !(this.flagsOf(wall) & this.doorEnd(step)) && n < 256; n++) wall = (wall + step) & 0xff;
      this.setWall(b, side, wall); this.setWall(b, side ^ 2, wall);
      this.call('visible', b);
      return;
    }
    const a = L.doors + 4 * (found < 0 ? free : found);
    this.w16(a, b); this.w8(a + 3, step); this.w8(a + 2, side);
    if (this.flagsOf(wall) & this.doorEnd(-step)) {
      this.nudge(b, side, step);
      const sound = step === -1 ? 0x20 : 0x1f;
      if (this.call('visible', b)) this.call('soundAt', sound, b);
      else { this.call('soundAt', sound, b); this.call('redraw', 0); }
    }
    this.call('timer', 0, 1);
  }
  /** 0bbc:004a: one tick of the moving doors */
  doorTimer(): void {
    for (let i = 0; i < 3; i++) {
      const d = this.door(i);
      if (!d.block) continue;
      this.nudge(d.block, d.side, d.step);
      const flags = this.flagsOf(this.wall(d.block, d.side));
      const sound = flags & 0x20 ? 0x21 : d.step === -1 ? 0x20 : 0x1f;
      if (!(this.u16(L.quiet) & 1)) {
        if (this.call('visible', d.block)) this.call('soundAt', sound, d.block);
        else { this.call('soundAt', sound, d.block); this.call('redraw', 0); }
      }
      if (flags & 0x30) this.w16(d.a, 0);
    }
  }

  // ---- clicks on walls ----
  /** was the pointer on the wall's decoration (13e8:0005, not ported: it walks the level's decoration records) */
  private onShape(b: number, side: number) {
    const shape = s8(this.u8(L.wallShape + s8(this.wall(b, side))));
    return this.call('hitTest', shape) !== 0;
  }
  /** 13e8:00d4 */
  wallScript(b: number, side: number): number {
    if (!this.onShape(b, side)) return 0;
    this.call('pointer', 1); this.call('script', b, 0x40);
    return 1;
  }
  /** 13e8:011c and 017c: the wall number steps to the pulled or the released lever */
  lever(b: number, side: number, step: 1 | -1): number {
    if (!this.onShape(b, side)) return 0;
    this.setWall(b, side, this.wall(b, side) + step);
    this.w16(L.mapDirty, 1);
    this.call('sound', step > 0 ? 0x1e : 0x1d, 0);
    this.call('script', b, 0x40);
    return 1;
  }
  /** 13e8:01dc: no hit test */
  niche(b: number): number { this.call('script', b, 0x40); return 1; }
  /** 13e8:01f1: the script may take the click over by setting a word; else the door moves */
  doorButton(b: number, side: number): number {
    if (!this.onShape(b, side)) return 0;
    this.w16(L.doorHandled, 0);
    this.call('sound', 0x4e, 0);
    this.call('script', b, 0x40);
    if (!this.u16(L.doorHandled)) { this.call('delay', 0xf); this.call('doorSwitch', b, side, 0); }
    return 1;
  }
  /** 13e8:0261: a wall that takes the thing in the hand: it comes to lie at the near edge of that square, at height 8,
   *  and the hand is empty (the host does both) */
  wallTakes(b: number, side: number): number {
    if (!this.onShape(b, side) || !this.u16(0x8048)) return 0;
    // (0x80, 0xff) within the square, turned with the party (`1aff:03b4`)
    const d = this.u16(L.dir);
    let x = 0x80, y = 0xff;
    if (d) {
      if (d & 1) [x, y] = [y, x];
      if (d !== 1) y = (0x100 - y) & 0xffff;
      if (d !== 3) x = (0x100 - x) & 0xffff;
    }
    this.call('wallTakes', b, x, y);
    return 1;
  }
  /** 13e8:02fa: a click on the wall ahead, by the wall's special type (1 to 6, the table at DS:282c) */
  clickAhead(): number {
    const d = this.u16(L.dir);
    const b = this.newBlock(this.u16(L.party), d), side = d ^ 2;
    const special = s8(this.f8(L.wallSpecial + s8(this.wall(b, side))));
    const r = special ? this.call(`special${special}`, b, side) : 0;
    return r;
  }

  // ---- the wall tables ----
  /**
   * 2d2c:14a0: a level's `.WLL` file (a shape-list number, then 12-byte records). `withShapes` also sets each wall's
   * decoration; loading a decoration record is the host's (`decoration` returns the index it was given).
   */
  loadWalls(file: Uint8Array, withShapes: number): void {
    const word = (o: number) => file[o]! | (file[o + 1]! << 8);
    for (let o = 2; o + 12 <= file.length; o += 12) {
      const n = word(o);
      this.w8(L.wallVmp + n, word(o + 2));
      if (withShapes === 1) {
        const shape = s16(word(o + 4));
        this.w8(L.wallShape + n, shape > 0 ? this.call('decoration', shape) : shape);
      }
      this.fw8(L.wallSpecial + n, word(o + 6));
      this.w8(L.wallFlags + n, word(o + 8));
      this.fw8(L.wallAutomap + n, word(o + 10));
    }
  }
}
