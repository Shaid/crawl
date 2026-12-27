/**
 * The party's attack in Lands of Lore: the click on a member's weapon (`0ca0:0012`), whom it can reach (`070c:027a`)
 * and the functions the items' own scripts (`ITEM.INF`) strike with (64, 65, 92, 108, 109, 113). Compared with the
 * program in whole fights (`rules_oracle/turns.py fights`), made-up weapon scripts included.
 */
import type { EmcState } from './emc.ts';
import { harm, harmOne, hurt, recovery, timed, toHit, wears, type BlowHost } from './monster-blow.ts';
import { monsterAt } from './monsters.ts';
import type { TurnMemory } from './monster-turn.ts';

export interface AttackHost extends BlowHost {
  /** `07bc:047f`: an item's own script (the hand's, with item 0) told of a blow */
  attackScript(member: number, item: number, target: number, wait: number): void;
  /** `0845:1343`: the script of the party's block, told of the blow */
  blockBlow(block: number, member: number, item: number, target: number, wait: number): void;
  /** `2d1b:0052` +0x0a2b: the mark on the square ahead takes the blow instead (`breakIce`) */
  barrier?(): void;
}

const RECORDS = 0x362d, RECORD = 0x82;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const at = (m: number) => RECORDS + m * RECORD;
const w = (g: TurnMemory, a: number, v: number) => { g.fw8(a, v); g.fw8(a + 1, v >> 8); };

/** `070c:0253`, `027a`: the nearest monster in the block ahead that is not dying, as a fighter's id, or 0xffff */
export function reach(g: TurnMemory, block: number, member: number): number {
  let count = 0;
  for (let m = 0; m < 4; m++) if (g.f16(at(m)) & 1) count++;
  let px = g.u8(0x1f12 + 4 * count + member), py = 0x80;
  const dir = g.u16(0x7fdf);
  if (dir) {
    if (dir & 1) [px, py] = [py, px];
    if (dir !== 1) py = (0x100 - py) & 0xffff;
    if (dir !== 3) px = (0x100 - px) & 0xffff;
  }
  px |= g.u16(0x7fd2) & 0xff00; py |= g.u16(0x7fd4) & 0xff00;
  let id = g.u16(0x8207 + 10 * block), best = 0x7fff, found = 0xffff;
  for (let n = 0; id & 0x8000 && n < 30; n++) {
    const a = monsterAt(id & 0x7fff);
    if (s8(g.f8(a + 0x14)) < 13) {
      const d = s16((Math.abs(s16(px - g.f16(a + 7))) + Math.abs(s16(py - g.f16(a + 9)))) & 0xffff);
      if (d < best) { best = d; found = id; }
    }
    id = g.f16(a);
  }
  return found;
}

/** `0ca0:0012`: member `m` strikes with what is in the hands (places 0 to 3), or with the bare hand */
export function attack(g: TurnMemory, m: number, h: AttackHost): void {
  if (g.f16(at(m)) & 0x314c) return;
  // (the block ahead: `09aa:0183`, offsets at DS:2236)
  const ahead = (g.u16(0x7fd0) + g.u16(0x2236 + 2 * g.u16(0x7fdf))) & 0x3ff;
  if (g.u8(0x820c + 10 * ahead) & 0x10) { h.barrier?.(); return; }
  const target = reach(g, ahead, m);
  let wait = 0;
  for (let i = 0; i < 4; i++) {
    const item = g.f16(at(m) + 0x50 + 2 * i);
    if (!item) continue;
    h.attackScript(m, item, target, wait);
    // (the place is read again: the blow may have cost the member the thing)
    h.blockBlow(g.u16(0x7fd0), m, g.f16(at(m) + 0x50 + 2 * i), target, wait);
    wait -= 10;
  }
  if (!wait) {
    h.attackScript(m, 0, target, 0);
    h.blockBlow(g.u16(0x7fd0), m, 0, target, 0);
  }
  let time = g.f16(at(m) + 0x44) ? 4 : (recovery(g, m, 8, h) + 4) & 0xffff;
  if (wears(g, m, 0xe6)) time = (s16(time) >> 1) & 0xffff;
  w(g, at(m), g.f16(at(m)) | 4);
  g.ds[0x7fe3] = m;                                      // `070c:009f`: the member is the one shown
  timed(g, m, 1, time & 0xff, true);
}

/** script function 92 (`0fbe:1c17`): a monster's field */
export function monsterField(g: TurnMemory, id: number, field: number): number {
  if (id === 0xffff) return 0;
  const a = monsterAt(id & 0x7fff), k = g.f16(a + 0x21), byte = (o: number) => s8(g.f8(o)) & 0xffff;
  switch (field) {
    case 0: return byte(a + 0x14);
    case 1: return g.f16(a + 0x1d);
    case 2: return g.f16(a + 5);
    case 3: return byte(a + 0x18);
    case 4: return byte(a + 0x20);
    case 5: return g.f16(k + 0x3a);
    case 6: return g.f16(a + 0x19);
    case 7: return g.f16(k + 0x3e);
    case 8: return byte(0x53 + s8(g.f8(k)));
    default: return 0xffff;
  }
}

/** script functions 64, 65, 92, 108, 109 and 113; null for any other */
export function attackNative(g: TurnMemory, k: number, e: EmcState, h: AttackHost): number | null {
  const a = (n: number) => e.arg(n);
  switch (k) {
    case 64: return toHit(g, a(0), a(1), e.sarg(2), h);
    case 65: {
      if (a(0) !== 0xffff) return hurt(g, a(0), a(1), a(2), e.sarg(3), a(4), h);
      let done = 0;
      for (let m = 0; m < 4; m++) done = hurt(g, m, a(1), a(2), e.sarg(3), a(4), h);
      return done;
    }
    case 92: return monsterField(g, a(0), a(1));
    case 108: return harm(g, a(0), a(1), a(2), h);
    case 109: return g.roll(2, a(0));
    case 113: return harmOne(g, a(0), a(1), a(2), e.sarg(3), a(4), h);
    default: return null;
  }
}

