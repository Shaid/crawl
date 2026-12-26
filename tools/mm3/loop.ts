/**
 * The routines the main loop runs around the map loader, over the game's own memory: what a command does to held
 * monsters and to the party's effects at dawn, which maps swap their sky, and the object on the party's square.
 * Verified under Unicorn (rules_oracle/rules9.py, __tests__/loop.test.ts).
 */
import { g, type Mem } from './rules-mem';
import { type Call, randRange, CHAR0, CHAR_SIZE } from './rules.ts';

const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;

/** `OV4+0x14AB4`: each monster with a held state may shake it off (`OV4+0x82B0`: `rand(1, type + 50) <= type`) */
export function recoverMonsters(m: Mem): void {
  for (let i = 0; i < m.r8(g(0x1f72)); i++) {
    if (!m.r16(g(0x188e) + 2 * i)) continue;
    const type = m.r16(g(0x173a) + 2 * i);
    if (!(s16(randRange(m, 1, (type + 50) & 0xffff)) > s16(type))) m.w16(g(0x188e) + 2 * i, 0);
  }
}

/** the effect bytes of a character record that end */
const EFFECTS = [0x112, 0x110, 0x10e, 0x10c, 0x10a, 0x108, 0x105, 0x104, 0x103, 0x102, 0x22, 0x24, 0x21, 0x1f, 0x1d, 0x1b, 0x19, 0x17, 0x15];

/** `OV4+0xB64A(keep)`: end the lasting effects. With `keep` 0 a picture that was up (`A4-0x21FC`) is taken down too. */
export function endEffects(m: Mem, keep: number): Call[] {
  const calls: Call[] = [];
  for (let i = 0; i < m.r8(g(-0x1672)); i++) for (const off of EFFECTS) m.w8(g(CHAR0) + i * CHAR_SIZE + off, 0);
  if (m.r8(g(0x21fc)) && !keep) { calls.push(['f1b50', [1]]); m.w8(g(0x21fc), 0); }
  for (const d of [-0x131c, -0x131e, -0x1320, -0x1322, -0x1324]) m.w16(g(d), 0);
  for (const d of [-0x165e, -0x1660, -0x165d]) m.w8(g(d), 0);
  return calls;
}

/** `OV4+0x10346`: whether the current map (`A4-0x1665`) has a sky that changes with the hour */
export function skyMap(m: Mem): boolean {
  const map = m.r8(g(-0x1665));
  if (map < 6) return true;
  if (map > 0x17 && map < 0x1d) return true;
  return map > 0x28 && map !== 0x69 && map !== 0x6a;
}

/**
 * The part of `OV4+0x8460` that names the object on the party's own square (`A4-0x1044`, index + 1, 0 = none), which a
 * square's "lock" event reads, with the sound it starts or stops. The rest of the routine (what stands ahead) is not ported.
 */
export function objectHere(m: Mem): Call[] {
  const calls: Call[] = [];
  const x = m.r8(g(-0x1667)), y = m.r8(g(-0x1666)), at = m.r8(g(-0x1668)) * 0x2e + 2;
  m.w8(g(-0x1044), 0);
  for (let i = 0; i < m.r8(g(0x3344)); i++) {
    const rec = g(-0x1042) + 12 * i;
    // the x table is read only for an object on the right row, as the program does
    if (((y + s8(m.r8(g(-0x252c) + at))) >>> 0) !== m.r16(rec)) continue;
    if (((x + s8(m.r8(g(-0x25e4) + at))) >>> 0) !== m.r16(rec + 2) || m.r8(g(-0x1044))) continue;
    m.w8(g(-0x1044), i + 1);
    if (!m.r8(g(-0x32e1))) continue;
    const kind = m.r16(rec + 8);
    if (kind === 0x15 || kind === 0x38) { calls.push(['cue', [0x2e]]); m.w8(g(-0x339f), 1); }
    else if (m.r8(g(-0x339f))) { calls.push(['cue', [0]]); m.w8(g(-0x339f), 0); }
  }
  return calls;
}
