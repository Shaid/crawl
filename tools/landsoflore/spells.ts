/**
 * The later spells of Lands of Lore (the program's routines beyond the two of `magic.ts`). Compared with `MAIN.EXE`
 * under Unicorn inside whole made-up fights (`rules_oracle/turns.py spells`, `__tests__/spells.test.ts`), together with
 * the program's own calls for their pictures (file asked for, runs of the animations and palette fades). Spells are
 * named here by their numbers. Their numbers for harm are read from the program's tables at load.
 */
import { dropCarried, moveMonster, monsterAt, setState } from './monsters.ts';
import { ahead as movedOn, fall } from './monster-turn.ts';
import { experience, harmOne, hurt, timed } from './monster-blow.ts';
import type { FlyHost } from './flying.ts';
import type { Mem } from './magic.ts';
import type { Picture } from './spell-picture.ts';

export interface SpellHost extends FlyHost {
  /** the pictures' calls: `load` a file, `anim` from, to, ticks, x, y, restore (of the file loaded last), `fade` ticks,
   *  and ours, for the player of the pictures: `tone` (which palette the fade goes to), `view` (draw it again),
   *  `keep` and `back` (the screen as it was), `sound`. Also `frame` number, x: one frame of the file loaded last */
  picture?: { out: Picture };
  /** frames of an animation file, as its head says */
  frames?(name: string): number;
}

const PARTY = 0x7fd0, DIR = 0x7fdf, LEVEL = 0x7fe5, BLOCKS = 0x8203, MARKS = 0x8080;
/** a mark on a square (+9 of its record): it stops spells, and a blow of the party breaks it instead of striking */
const ICE = 0x10;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const w = (g: Mem, a: number, v: number) => { g.fw8(a, v); g.fw8(a + 1, v >> 8); };

const ahead = (g: Mem) => (g.u16(PARTY) + g.u16(0x2236 + 2 * g.u16(DIR))) & 0x3ff;
const first = (g: Mem, block: number) => g.u16(BLOCKS + 10 * block + 4);
const out = (h: SpellHost, ...call: (string | number)[]) => h.picture?.out(call);
const fade = (h: SpellHost, ticks: number, tone: 'blue' | 'normal') => { out(h, 'tone', tone); out(h, 'fade', ticks); };

/** `2d8a:0047`: one kind of harm, of one size, to the monsters of a block: to the first only when it is large (its
 *  flags' bit 0x20), except on one level */
function harmBlock(g: Mem, block: number, caster: number, value: number, type: number, h: SpellHost): void {
  let id = first(g, block);
  for (let n = 0; id & 0x8000 && n < 60; n++) {
    const harm = harmOne(g, caster, id, value, type, 2, h);
    const i = id & 0x7fff, at = monsterAt(i);
    id = g.f16(at);
    hurt(g, 0x8000 | i, harm, caster, 2, type, h);
    if (g.f16(at + 0x19) & 0x20 && g.u8(LEVEL) !== 0x16) return;
  }
}

/** `2d1b:0843`: dice of harm to each monster of a block; one that would die of it is taken away at once. True when one
 *  is left standing */
function freezeBlock(g: Mem, block: number, caster: number, times: number, sides: number, plus: number, type: number, h: SpellHost): boolean {
  let id = first(g, block), left = false;
  for (let n = 0; id & 0x8000 && n < 60; n++) {
    const value = (g.roll(times, sides) + plus) & 0xffff;
    const harm = harmOne(g, caster, id, value, type, 2, h);
    const at = monsterAt(id & 0x7fff), points = s16(g.f16(at + 0x1d));
    if (points <= s16(harm)) {
      experience(g, caster, 2, points, h);
      id = g.f16(at);
      if (g.f16(at + 0x19) & 0x20) {
        g.fw8(at + 0x14, 0);
        dropCarried(g, at, h);
        if (g.u8(LEVEL) !== 0x1d) setState(g, at, 14, h.far, h);
        // (the program tells the script of the next one in the list, not of this one)
        h.blockScript(0x404, 0xffff, id);
        h.redraw?.(g.f16(at + 5));
        if (g.f8(at + 0x14) === 14) moveMonster(g, at, 0, 0, h);
      } else fall(g, at, h.far, h);
    } else {
      left = true;
      hurt(g, id, harm, caster, 2, type, h);
      w(g, at + 0x1b, 0);
      id = g.f16(at);
    }
    if (g.f16(at + 0x19) & 0x20) break;
  }
  return left;
}

/** `2d1b:0a2b`: the mark on the square ahead breaks */
export function breakIce(g: Mem, h: SpellHost): void {
  const b = ahead(g), at = BLOCKS + 10 * b + 9;
  g.w8(at, g.u8(at) & ~ICE);
  out(h, 'load', 'shatter.wsa');
  h.cry?.(0xa6);
  out(h, 'anim', 0, h.frames?.('shatter.wsa') ?? 0, 1, 0x3a, 0, 1);
}

/** `2d1b:03a5`, spell 2: cold harm to the square ahead, at the highest strength to each monster by dice, with a mark
 *  left on the square when nobody there survives. On level 11 (a swamp) it also freezes the level for a while: the palette changes to the icy one
 *  (`2d1b:0112`), and nothing else reads the bit */
export function spell2(g: Mem, caster: number, power: number, h: SpellHost): void {
  if (g.u8(LEVEL) === 0x0b && !(g.u16(MARKS) & 4)) {
    g.w16(MARKS, g.u16(MARKS) | 4);
    timed(g, caster, 8, s8(g.u8(0x0b4e + power)), true);
  }
  const file = power === 0 ? null : power === 3 ? 'ice.wsa' : 'snow.wsa';
  if (file) out(h, 'load', file);
  h.cry?.(0x47);
  fade(h, 40, 'blue');
  if (file) {
    if (power > 2) {
      const at = BLOCKS + 10 * ahead(g) + 9;
      g.w8(at, g.u8(at) | ICE);
      h.cry?.(0xa5);
    }
    out(h, 'anim', 0, h.frames?.(file) ?? 0, 2, power === 3 ? 0x88 : 0x70, power === 3 ? 0x0c : 0, power > 2 ? 0 : 1);
  }
  let left = false;
  if (power < 3) harmBlock(g, ahead(g), caster, g.u16(0x0b46 + 2 * power), 3, h);
  else left = freezeBlock(g, ahead(g), caster, s8(g.u8(0x0b53 + power)), s8(g.u8(0x0b58 + power)), s8(g.u8(0x0b5d + power)), 3, h);
  // the program draws the view again before the colours come back
  out(h, 'view');
  fade(h, 40, 'normal');
  if (left) breakIce(g, h);
}

/** `2d1b:078f`: the eighth timed effect ends and the swamp thaws */
export function thaw(g: Mem, h: SpellHost): void {
  g.w16(MARKS, g.u16(MARKS) & ~4);
  if (g.u8(LEVEL) === 0x0b) fade(h, 40, 'normal');
}

/** `2d4d:0027`, spell 5: one kind of harm to the square ahead, then its two runs of pictures */
export function spell5(g: Mem, caster: number, power: number, h: SpellHost): void {
  // (the word at DS:2144 is up while the harm is done, so that nothing is drawn of it: it is down again here)
  harmBlock(g, ahead(g), caster, g.u16(0x0ff8 + 2 * power), 0x80, h);
  h.cry?.(0x9b);
  const file = `mists${power + 1}.wsa`, row = 0x0fc4 + 10 * power;
  // the program does not draw the view again until the end: the picture plays over what was there before the harm
  out(h, 'keep');
  out(h, 'load', file);
  h.cry?.(g.u16(row + 8));
  out(h, 'anim', g.u16(row), g.u16(row + 2), 7, 0x70, 0, 0);
  out(h, 'anim', g.u16(row + 4), g.u16(row + 6), 0x0e, 0x70, 0, 0);
  out(h, 'back', 0);
}

/** `2d28:0027`, spell 6: its picture four times over, then one kind of harm to the square ahead. The program also
 *  leaves the word of a thrown thing set */
export function spell6(g: Mem, caster: number, power: number, h: SpellHost): void {
  const file = `litning${power + 1}.wsa`;
  out(h, 'keep');
  out(h, 'load', file);
  out(h, 'sound', g.u16(0x0c72 + 4 * power));
  for (let i = 0; i < 4; i++) out(h, 'anim', 0, s8(g.u8(0x0c70 + 4 * power)), 3, 0x5d, 0, 0);
  out(h, 'back', 0);
  harmBlock(g, ahead(g), caster, g.u16(0x0c8a + 2 * power), 5, h);
  g.w16(0x7fb6, 1);
}

/** `0845:0cf7` with a side and a mask: a marked square, or a wall on that side of one of those kinds */
const sideBlocks = (g: Mem, block: number, dir: number, mask: number) =>
  !!(g.u8(BLOCKS + 10 * block + 9) & ICE) || !!(g.u8((0x531e + s8(g.u8(BLOCKS + 10 * block + (dir ^ 2)))) & 0xffff) & mask);

/** `2d15:0027`, spell 4. The two lower strengths push the monsters of the square ahead one square on, when nothing
 *  stands there; the two higher ones harm them, with no caster */
export function spell4(g: Mem, power: number, h: SpellHost): void {
  const row = 0x0a54 + 4 * power;
  out(h, 'keep');
  out(h, 'load', 'hand.wsa');
  h.cry?.(0xad);
  out(h, 'anim', 0, 10, 3, 0x70, 0, 0);
  h.cry?.(0x97);
  out(h, 'anim', g.u16(row), g.u16(row + 2), 3, 0x70, 0, 0);
  h.cry?.(0x12);
  out(h, 'anim', 10, 0, 3, 0x70, 0, 0);
  out(h, 'back', 0);
  const near = ahead(g);
  if (power < 2) {
    const beyond = (near + g.u16(0x2236 + 2 * g.u16(DIR))) & 0x3ff;
    if (sideBlocks(g, beyond, 0, 4) || first(g, beyond) & 0x8000) return;
    h.redraw?.(near);
    let id = first(g, near);
    for (let n = 0; id & 0x8000 && n < 60; n++) {
      const at = monsterAt(id & 0x7fff), next = g.f16(at), eight = (g.u16(DIR) << 1) & 0xffff;
      let x = g.f16(at + 7), y = g.f16(at + 9);
      for (let step = 0; step < 8; step++) [x, y] = movedOn(g, x, y, eight);
      moveMonster(g, at, x, y, h);
      h.blockScript(beyond, 0x800, id);
      id = next;
    }
  } else {
    h.redraw?.(near);
    let id = first(g, near);
    for (let n = 0; id & 0x8000 && n < 60; n++) {
      const next = g.f16(monsterAt(id & 0x7fff));
      hurt(g, id, harmOne(g, 0xffff, id, g.u16(0x0a62 + 2 * power), 0x80, 1, h), 0xffff, 2, 0x80, h);
      id = next;
    }
  }
}

/** `2d07:0008`, spells 8 and 9: a cloud over the view, then a small harm of kind 6 to each monster ahead */
export function spell8(g: Mem, h: SpellHost): void {
  out(h, 'keep');
  out(h, 'load', 'fog.wsa');
  h.cry?.(0x91);
  // (not through `0845:0d5e`: the frames are drawn one by one, three ticks each)
  const count = h.frames?.('fog.wsa') ?? 0;
  for (let f = 0; f < Math.max(1, count); f++) out(h, 'frame', f, 0x70);
  out(h, 'back', 0);
  let id = first(g, ahead(g));
  for (let n = 0; id & 0x8000 && n < 60; n++) {
    hurt(g, id, harmOne(g, 0xffff, id, 15, 6, 2, h), 0xffff, 2, 6, h);
    id = g.f16(monsterAt(id & 0x7fff));
  }
}
