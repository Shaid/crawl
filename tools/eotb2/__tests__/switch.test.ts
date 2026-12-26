/** What a switch on a wall hands its square's script (START.EXE's handlers 0x25649 and 0x25693). */
import { describe, expect, it } from 'vitest';
import { B, Game2 } from '../remake/rules.ts';

/** made-up state: the face of square 100 that looks west is wall 1, of the given special type; a thing in flight hits */
function hit(type: number): number[] {
  const g = new Game2({ call: name => (name.startsWith('hit') ? 1 : 0) });
  g.w8(g.block(100) + 3, 1);
  g.w8(B.wallSpecial + 1, type);
  g.w16(g.block(100) + 4, 0xfff8);
  g.w16(B.clickFlags, 0x10);
  const ran: number[] = [];
  g.hitWall(100, 1, (_block, flags) => { ran.push(flags); });
  return ran;
}

describe('EOB2 wall switches', () => {
  it('a switch of type 2 or 8 hands its script 0x40 whatever hit it', () => {
    expect([hit(2), hit(8)]).toEqual([[0x40], [0x40]]);
  });
  it('types 3 and 7 hand on what hit them', () => {
    expect([hit(3), hit(7)]).toEqual([[0x10], [0x10]]);
  });
});
