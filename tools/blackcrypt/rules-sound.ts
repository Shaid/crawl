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

/**
 * The sound a spell handler requests (game-rules 20.6). HARNESS: every spell id 0..59 through the real CastSpell +0x7044 with PlaySfx hooked
 * (make_vectors_spellsfx.py -> vectors_spellsfx.json.gz, 2,400 cases, rules-sound-spell.test.ts). All are PlaySfx(id, 0, 0, 0) (not positional).
 *   - antimagic party square (cell bit 30): the dispatcher's own SPELL FAILED (+0x717E) before any handler: no sound (the slot is spent anyway).
 *   - rays (`ray`: `+0x6D9A`, `RAY_SPELLS`): sfx 0xC for QUAKE (59, pre-effect 0x66), else 0, at the ray's start (a kill adds the death routine's own sfx 0).
 *   - sfx 7 when the cast succeeds: HEALING I / II (3, 9), CURE WOUNDS (53), RESTORE (7), CURE POISON (5, 54), CURE DISEASE (6), SHIELD / PROTECTION (15, 27),
 *     STRENGTH (20), RAISE DEAD (4: return 2 only, code: the success branch +0x6044; no success case is reachable in the synthetic worlds);
 *     always: POISON PURGE (42), SUSTENANCE (40), REFRESH (46), HASTE (48), ETHEREAL / SHADOW SHIELD (45, 56).
 *   - sfx 0 always: LIGHT (1, 32), REVEAL TRUTH / DISPEL ILLUSION (2, 51), CREATE FOOD (10), WIZARD SIGHT (12), COMPASS (13), DETECT TRAP (19),
 *     REMOVE GLYPH (21), DISPEL MAGIC (22, 24), DISMISS (34), REMOVE TRAP (41), BINDING (43); READ RUNE (26) also when the rune reader opens
 *     and the cast is not spent yet; CREATE WALL (44) only when the wall is built (not on an occupied square, not facing a wall: there it
 *     returns the caller's uninitialised d3, spent or not, silently).
 *   - none: TELEPORT (18).
 * `ret` = the handler's result (> 0 spent, < 0 failed); `built` = CREATE WALL scheduled its expiry event 0x22.
 */
export const SPELL_SFX_ON_SUCCESS: Record<number, number> = { 3: 7, 9: 7, 53: 7, 7: 7, 5: 7, 54: 7, 6: 7, 15: 7, 27: 7, 20: 7 };
export const SPELL_SFX_ALWAYS: Record<number, number> = { 42: 7, 40: 7, 46: 7, 48: 7, 45: 7, 56: 7,
  1: 0, 32: 0, 2: 0, 51: 0, 10: 0, 12: 0, 13: 0, 19: 0, 21: 0, 22: 0, 24: 0, 34: 0, 41: 0, 43: 0, 26: 0 };
export function spellSfx(spell: number, o: { anti: boolean; ret: number; ray?: boolean; built?: boolean }): number | null {
  if (o.anti) return null;
  if (o.ray) return spell === 59 ? 0xc : 0;
  if (spell === 4) return o.ret === 2 ? 7 : null;
  if (spell === 44) return o.built ? 0 : null;
  if (SPELL_SFX_ON_SUCCESS[spell] !== undefined) return o.ret > 0 ? SPELL_SFX_ON_SUCCESS[spell] : null;
  return SPELL_SFX_ALWAYS[spell] ?? null;
}

/**
 * The sounds of using an item, `+0x12FEA` (game-rules 20.6). HARNESS: the item-use dispatcher with every effect routine it calls running for real
 * (make_vectors_spellsfx.py family `item`, 480 cases). The shell itself: effects 0x96..0xA9 except 0x9E (water) sfx 7 before the effect (`+0x13082`), FEAST 0x8A sfx 7 (`+0x131DC`);
 * the anti-magic square stops everything first. The routines the effects 0x80..0x90 call sound as the spells do: LIGHT 0x80 and DISPEL 0x81 sfx 0; the rays sfx 0xC for
 * pre-effect 0x66 (0x89), else 0 (not when a 0x67 fire ray fizzles); HEALING 0x84 / 0x86 and RAISE DEAD 0x8B sfx 7 on success (return 2); PROTECTOR 0x8D sfx 0 when the Ram-boss
 * stage A4+0x1A1E != 0, SOULFREEZER 0x8E when it is 2, VORTEX 0x8F when 3, FORCEHAMMER 0x90 when 4 (each before its other tests). `e` = the effect after the 0x95 draw.
 */
export const ITEM_RAY_PRE: Record<number, number> = { 0x82: 0x67, 0x83: 0x67, 0x85: 0x67, 0x87: 1, 0x88: 1, 0x89: 0x66, 0x8c: 0x64 };
export function itemSfx(e: number, o: { anti: boolean; ret?: number; stage?: number; fizzled?: boolean }): number[] {
  if (o.anti) return [];
  if (e >= 0x96 && e <= 0xa9 && e !== 0x9e) return [7];
  if (e === 0x8a) return [7];
  if (e === 0x80 || e === 0x81) return [0];
  if (ITEM_RAY_PRE[e] !== undefined) return o.fizzled ? [] : [ITEM_RAY_PRE[e] === 0x66 ? 0xc : 0];
  if (e === 0x84 || e === 0x86 || e === 0x8b) return o.ret === 2 ? [7] : [];
  const st = o.stage ?? 0;
  if (e === 0x8d) return st !== 0 ? [0] : [];
  if (e === 0x8e) return st === 2 ? [0] : [];
  if (e === 0x8f) return st === 3 ? [0] : [];
  if (e === 0x90) return st === 4 ? [0] : [];
  return [];
}
