/**
 * The camp (`2d7a:0020`): who needs rest, a pass of the resting loop and the waking. Compared with the program as
 * whole rests in `rules_oracle/camp.py`. The program's loop runs as fast as the machine does; how many passes go to a
 * tick is the caller's choice.
 */
import { face } from './monster-blow.ts';
import type { TurnMemory } from './monster-turn.ts';

const RECORDS = 0x362d, RECORD = 0x82, WAKE = 0x20d3, QUIET = 0x7fd6, FAST = 0x1f3a;
const at = (m: number) => RECORDS + RECORD * m;
const s16 = (v: number) => (v << 16) >> 16;

export interface CampHost {
  /** the program's 60 Hz tick count */
  now(): number;
  /** the two records of the monsters' turn (`0bbc:000a`), the doors (`004a`) and the flying things (`040b`) */
  turn(half: 0 | 1): void;
  doors(): void;
  flying(): void;
  /** the player did something: it breaks the rest off */
  stirred(): boolean;
  /** `070c:07f5`: a poisoned sleeper loses a point */
  poison(member: number): void;
  cry(member: number): void;
  /** a line of the program's by its string number */
  message(id: number): void;
}

export interface CampState {
  /** bits by member: short of hit points, short of magic, poisoned */
  hurt: number; drained: number; poisoned: number;
  /** ticks between gains of hit points, of magic, and between the poison's bites */
  every: [number, number, number];
  due: [number, number, number];
  /** the passes of the monsters before anybody gains: still to come */
  settling: boolean;
}

/** `0a21:0674` for every member present (`06b8`) */
function faces(g: TurnMemory, frame: number, time: number): void {
  for (let m = 0; m < 4; m++) if (g.f16(at(m)) & 1) face(g, m, frame, time);
}

/** `070c:0a8f`: a member gains hit points; one at none comes round only if `evenDown` (resting passes it clear) */
export function heal(g: TurnMemory, m: number, amount: number, evenDown = false): void {
  const a = at(m);
  if (s16(g.f16(a + 0x39)) <= 0 && !evenDown) return;
  let hp = s16(g.f16(a + 0x39)) + Math.max(1, amount);
  hp = Math.max(1, Math.min(hp, s16(g.f16(a + 0x3b))));
  g.fw8(a + 0x39, hp); g.fw8(a + 0x3a, hp >> 8);
  if (g.f16(a) & 8) g.fw8(a, g.f8(a) & 0xf7);
}

/** the button is pressed: a rest, or nothing to rest for (then the line saying so has been said) */
export function campStart(g: TurnMemory, h: CampHost): CampState | null {
  let most = -1, mostMagic = -1, mostPoisoned = -1, hurt = 0, drained = 0, poisoned = 0;
  for (let m = 0; m < 4; m++) {
    const a = at(m), flags = g.f16(a);
    if (!(flags & 1) || flags & 8) continue;
    const hp = s16(g.f16(a + 0x39)), max = s16(g.f16(a + 0x3b)), magic = s16(g.f16(a + 0x3d)), maxMagic = s16(g.f16(a + 0x3f));
    most = Math.max(most, max); mostMagic = Math.max(mostMagic, maxMagic);
    if (flags & 0x80) { poisoned |= 1 << m; mostPoisoned = Math.max(mostPoisoned, hp); }
    else if (hp < max) hurt |= 1 << m;
    if (magic < maxMagic) drained |= 1 << m;
    g.fw8(a + 1, g.f8(a + 1) | 0x10);
  }
  if (!hurt && !drained) {
    for (let m = 0; m < 4; m++) g.fw8(at(m) + 1, g.f8(at(m) + 1) & 0xef);
    if (poisoned) {
      faces(g, 0, 0);
      for (let m = 0; m < 4; m++) if (poisoned & (1 << m)) face(g, m, 3, 8);
      h.message(0x405a);
    } else {
      faces(g, 2, 4);
      h.message(0x4058);
    }
    return null;
  }
  h.message(0x4057);
  const share = (n: number) => (n ? Math.trunc(600 / n) + 1 : 1);
  const every: [number, number, number] = [Math.min(share(most), 30), Math.min(share(mostMagic), 30), Math.min(share(mostPoisoned) >> 1, 15)];
  const now = h.now();
  g.w16(WAKE, 0);
  g.w16(QUIET, g.u16(QUIET) | 1);
  return { hurt, drained, poisoned, every, due: [now + every[0], now + every[1], now + every[2]], settling: true };
}

function monsters(h: CampHost): void {
  h.turn(0); h.turn(1); h.doors(); h.flying();
}

/** `2d1b:0be7`: what resting does to the marks of the squares. A mark that stops a spell (0x10) goes, and leaves
 *  another (0x40) when both of the first two sides are clear; that one goes at the next rest, as does 0x80 alone */
export function ageMarks(g: TurnMemory): void {
  for (let b = 0; b < 1024; b++) {
    const at = 0x8203 + 10 * b, mark = g.u8(at + 9);
    const clear = (side: number) => {
      const wall = (g.u8(at + side) << 24) >> 24;
      return !g.u8((0x53be + wall) & 0xffff) && !g.u8((0x536e + wall) & 0xffff);
    };
    if (mark & 0x10) g.w8(at + 9, mark & 0xef | (clear(0) && !(mark & 0x80) && clear(1) ? 0x40 : 0));
    else if (mark & 0x40) g.w8(at + 9, mark & 0xbf);
    else if (mark & 0x80) g.w8(at + 9, mark & 0x7f);
  }
}

/** one pass of the loop; true when the rest is over (`campEnd` then) */
export function campPass(g: TurnMemory, c: CampState, h: CampHost): boolean {
  const fast = g.u8(FAST) !== 0;
  if (c.settling) {
    c.settling = false;
    for (let i = 0; i < (fast ? 0x20 : 0x10); i++) {
      monsters(h);
      if (g.u16(WAKE)) break;
    }
    ageMarks(g);
  } else {
    for (let i = 0; i < (fast ? 8 : 4); i++) {
      monsters(h);
      if (g.u16(WAKE)) break;
    }
    if (h.stirred() || g.u16(WAKE)) return true;
    if (h.now() > c.due[2]) {
      for (let m = 0; m < 4; m++) {
        if (!(c.poisoned & (1 << m))) continue;
        h.poison(m);
        if (g.f16(at(m)) & 8) c.poisoned &= ~(1 << m);
      }
      c.due[2] = h.now() + c.every[2];
    }
    if (h.now() > c.due[0]) {
      for (let m = 0; m < 4; m++) {
        if (!(c.hurt & (1 << m))) continue;
        heal(g, m, 1);
        if (g.f16(at(m) + 0x39) === g.f16(at(m) + 0x3b)) c.hurt &= ~(1 << m);
      }
      c.due[0] = h.now() + c.every[0];
    }
    if (h.now() > c.due[1]) {
      for (let m = 0; m < 4; m++) {
        if (!(c.drained & (1 << m))) continue;
        const a = at(m), magic = (g.f16(a + 0x3d) + 1) & 0xffff;
        g.fw8(a + 0x3d, magic); g.fw8(a + 0x3e, magic >> 8);
        if (magic === g.f16(a + 0x3f)) c.drained &= ~(1 << m);
      }
      c.due[1] = h.now() + c.every[1];
    }
  }
  return (!c.drained && !c.hurt) || g.u16(WAKE) !== 0;
}

/** the party gets up */
export function campEnd(g: TurnMemory, h: CampHost): void {
  for (let m = 0; m < 4; m++) {
    const a = at(m), struck = g.f16(a + 0x42) !== 0;
    if (g.f16(a) & 0x1000) {
      g.fw8(a + 1, g.f8(a + 1) & 0xef);
      if (g.u16(WAKE)) {
        if (struck) h.cry(m);
        face(g, m, struck ? 5 : 4, 6);
      } else face(g, m, 0, 0);
    } else if (!struck) face(g, m, 4, 0);
  }
  g.w16(QUIET, g.u16(QUIET) & 0xfffe);
  g.w16(WAKE, 1);
  h.message(0x4059);
}
