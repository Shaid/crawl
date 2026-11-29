/**
 * Black Crypt (Amiga) in-dungeon sound player: original TypeScript port of the game's own request routines and its
 * vertical-blank Paula driver (decompressed bcdft S_1), diffed against the real 68k code in musashi
 * (rules_oracle/oracle_sound.c, make_vectors_sound.py -> vectors_sound.json.gz, rules-sound.test.ts). game-rules.md section 20.
 *
 *   +0x004AE  PlaySfx(id, positional, x, y): muted while A4+0x1746 == 2 (the whole party asleep); positional == 0 -> volume 64
 *             on both sides, else +0x2FE; then request(id, right, channel 1) and request(id, left, channel 0), each only when non-zero   harness
 *   +0x002FE  the positional helper: silent when the two squares' area nibbles (cell long & 0xF0000) differ, 100 / 100 / 64 on
 *             the party square, else base = distance table S_2 A4-0x7C32 [max(max+1)/2 + min - 1] (0 past index 0x40) and the side
 *             away from the source scaled by the other axis' share; facing 2 / 3 swap the sides                                  harness
 *   +0x0825C  MonsterSfx(object, x, y, kind): always positional, both channels requested even at volume 0 (2 = right, 3 = left);
 *             key = object word 0 low byte, key table +0x26D44 -> index into +0x26DAE (kind != 0, movement) / +0x26E56 (kind 0,
 *             attack); an unknown key or an entry with offset 0 requests nothing                                                harness
 *   +0x26C64  request(id, volume, channel): channel state 2, volume word, entry pointer +0x26C9A + 6 id                          harness
 *   +0x1EEF0  the driver, once per vertical blank, channels 3..0: state 2 -> DMACON off; 1 -> AUDxLC = bank + entry offset,
 *             LEN = entry words, VOL, PER = entry period, DMACON on; 0 (or >= 3) -> LEN 16 words, LC = the null buffer (the one-shot
 *             loops silence once the sample ends); then the state byte is decremented; negative = idle                            harness
 * The 6-byte sample entry: word offset into the A5+0x28 buffer (bcdfa's effect bank at 0, the current level's bank from 0x70AE),
 * word length in words, word Paula period.
 */

/** decoded tables (make_vectors_sound.py `tables`, or extractSoundTables from the user's S_1 / S_2) */
export interface SoundTables {
  /** +0x26C9A: [offset, words, period] for effect ids 0..15 (14 / 15 read past the 14 real entries into code bytes) */
  fx: number[][];
  /** +0x26D44: [key, index] pairs until a zero key */
  keys: number[][];
  /** +0x26DAE (movement, kind != 0) and +0x26E56 (attack, kind 0): 26 entries (index 25 of `move` reads code bytes, a game quirk) */
  move: number[][]; attack: number[][];
  /** S_2 A4-0x7C32: 65 bytes */
  distance: number[];
}

export const FX_TABLE = 0x26c9a, MOVE_TABLE = 0x26dae, ATTACK_TABLE = 0x26e56, KEY_TABLE = 0x26d44;
/** the level bank starts here in the A5+0x28 buffer (the loader +0x21F88 reads `sfx[level]` bytes there) */
export const LEVEL_BANK_AT = 0x70ae;

export function extractSoundTables(s1: Uint8Array, s2: Uint8Array): SoundTables {
  const W = (o: number) => (s1[o] << 8) | s1[o + 1];
  const tri = (base: number, n: number) => Array.from({ length: n }, (_, i) => [W(base + 6 * i), W(base + 6 * i + 2), W(base + 6 * i + 4)]);
  const keys: number[][] = [];
  for (let o = KEY_TABLE; W(o); o += 4) keys.push([W(o), W(o + 2)]);
  const d = 0x7ffe - 0x7c32;
  return { fx: tri(FX_TABLE, 16), keys, move: tri(MOVE_TABLE, 26), attack: tri(ATTACK_TABLE, 26), distance: Array.from(s2.subarray(d, d + 0x41)) };
}

/** what the request routines read of the game state */
export interface SoundState {
  /** party column / row / facing (A4+0x1742 / +0x1740 / +0x1744) */
  px: number; py: number; facing: number;
  /** A4+0x1746 (rest state: 2 = all asleep mutes every request) */
  rest: number;
  /** the map cell long at (x, y) (only bits 16-19, the area nibble, are compared) */
  cell(x: number, y: number): number;
}

export interface Positional { left: number; right: number; base: number }

/** +0x2FE */
export function positional(st: SoundState, x: number, y: number, distance: (i: number) => number): Positional {
  if ((st.cell(st.px, st.py) & 0xf0000) !== (st.cell(x, y) & 0xf0000)) return { left: 0, right: 0, base: 0 };
  if (x === st.px && y === st.py) return { left: 100, right: 100, base: 64 };
  const d2 = Math.abs(x - st.px) & 0xffff, d3 = Math.abs(y - st.py) & 0xffff;
  const mx = Math.max(d2, d3), mn = Math.min(d2, d3);
  const d4 = ((((((mx + 1) * mx) & 0xffff) >>> 1) + mn) - 1) & 0xffff;
  const base = d4 < 0x41 ? distance(d4) : 0;
  let left = 100, right = 100;
  const share = (a: number) => Math.floor(((a * 100) & 0xffff) / (d2 + d3)) & 0xffff;
  if (st.facing === 0 || st.facing === 2) {
    if (x > st.px) left = share(d3); else if (x < st.px) right = share(d3);
    if (st.facing === 2) [left, right] = [right, left];
  } else {
    if (y > st.py) right = share(d2); else if (y < st.py) left = share(d2);
    if (st.facing === 3) [left, right] = [right, left];
  }
  return { left, right, base };
}

/** one channel request as +0x26C64 / +0x26CEE / +0x26E44 store it: the entry's S_1 offset and its decoded words */
export interface ChannelRequest { ch: number; vol: number; ptr: number; off: number; words: number; period: number }

const scale = (base: number, pct: number) => Math.floor(((base * pct) & 0xffff) / 100) & 0xffff;

export class SoundRules {
  readonly t: SoundTables;
  private dist: (i: number) => number;
  /** `distance` overrides the table lookup (null controls) */
  constructor(t: SoundTables, distance?: (i: number) => number) { this.t = t; this.dist = distance ?? (i => t.distance[i] ?? 0); }
  /** +0x26C64 */
  request(id: number, vol: number, ch: number): ChannelRequest {
    const e = this.t.fx[id] ?? [0, 0, 0];
    return { ch, vol: vol & 0xffff, ptr: FX_TABLE + 6 * id, off: e[0], words: e[1], period: e[2] };
  }
  /** +0x26CEE (kind != 0, movement) / +0x26E44 (kind 0, attack); null when the key is unknown or the entry's offset is 0 */
  monsterRequest(key: number, vol: number, ch: number, kind: number): ChannelRequest | null {
    const k = this.t.keys.find(p => p[0] === (key & 0xffff)); if (!k) return null;
    const tab = kind === 0 ? this.t.attack : this.t.move, base = kind === 0 ? ATTACK_TABLE : MOVE_TABLE;
    const e = tab[k[1]] ?? [0, 0, 0];
    if (e[0] === 0) return null;
    return { ch, vol: vol & 0xffff, ptr: base + 6 * k[1], off: e[0], words: e[1], period: e[2] };
  }
  /** +0x4AE: the channel requests in call order (right / channel 1 first) */
  playSfx(s: SoundState, id: number, flag: number, x: number, y: number): ChannelRequest[] {
    if (s.rest === 2) return [];
    let left = 100, right = 100, base = 0x40;
    if (flag & 0xffff) ({ left, right, base } = positional(s, x, y, this.dist));
    const vr = scale(base, right), vl = scale(base, left);
    const out: ChannelRequest[] = [];
    if (vr) out.push(this.request(id, vr, 1));
    if (vl) out.push(this.request(id, vl, 0));
    return out;
  }
  /** +0x825C: `gfx` = the object's word 0 (the key is its low byte) */
  monsterSfx(s: SoundState, gfx: number, x: number, y: number, kind: number): ChannelRequest[] {
    if (s.rest === 2) return [];
    const p = positional(s, x, y, this.dist);
    const out: ChannelRequest[] = [];
    for (const [ch, pct] of [[2, p.right], [3, p.left]] as const) { const r = this.monsterRequest(gfx & 0xff, scale(p.base, pct), ch, kind & 0xffff); if (r) out.push(r); }
    return out;
  }
}

/** one custom-chip write of the driver: register offset from $DFF000, value; LC values name the buffer (`bank` = A5+0x28 + n, `null` = A5+0x74) */
export type ChipWrite = { reg: number; v: number } | { reg: number; buf: 'bank' | 'null'; at: number };

/** the driver's channel tables (+0x1EF80 state bytes, +0x1EF84 entry pointers, +0x1EF94 volumes) and its per-vblank step */
export class PaulaDriver {
  st = [0xff, 0xff, 0xff, 0xff]; vol = [0, 0, 0, 0]; ptr = [0, 0, 0, 0];
  /** the entry words the pointer names (the driver reads them at start time, so a request made later is what plays) */
  entry: number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  apply(r: ChannelRequest) { this.st[r.ch] = 2; this.vol[r.ch] = r.vol; this.ptr[r.ch] = r.ptr; this.entry[r.ch] = [r.off, r.words, r.period]; }
  /** +0x1EEF0: returns the writes in order and the channels that started a sample this vblank */
  vblank(): { writes: ChipWrite[]; started: { ch: number; off: number; words: number; period: number; vol: number }[] } {
    const writes: ChipWrite[] = [], started: { ch: number; off: number; words: number; period: number; vol: number }[] = [];
    for (let ch = 3; ch >= 0; ch--) {
      const s = this.st[ch], r = 0xa0 + 16 * ch;
      if (s & 0x80) continue;
      if (s === 2) writes.push({ reg: 0x96, v: 1 << ch });
      else if (s === 1) {
        const [off, words, period] = this.ptr[ch] ? this.entry[ch] : [0, 0, 0];
        writes.push({ reg: r, buf: 'bank', at: off }, { reg: r + 4, v: words }, { reg: r + 8, v: this.vol[ch] }, { reg: r + 6, v: period }, { reg: 0x96, v: 0x8000 | (1 << ch) });
        started.push({ ch, off, words, period, vol: this.vol[ch] });
      } else writes.push({ reg: r + 4, v: 0x10 }, { reg: r, buf: 'null', at: 0 });
      this.st[ch] = (s - 1) & 0xff;
    }
    return { writes, started };
  }
}

/** Paula clocks (Hz); sample rate = clock / period */
export const PAULA_CLOCK = { pal: 3546895, ntsc: 3579545 } as const;
