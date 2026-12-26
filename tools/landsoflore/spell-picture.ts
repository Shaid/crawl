/**
 * The pictures of the first two spells, as `MAIN.EXE` makes them: the list of its drawing calls, in its order
 * (`2d83:0020` the thrown spell, `2d18:0172` the healing one, and `0845:0d5e`, the routine that plays a run of a
 * picture animation at one place), and the three pixel routines those calls need that the view does not: a picture
 * animation's frame with see-through colours (`1ddc:0026`, flags 5), the tinting of a rectangle (`19c9:1100`) and the
 * table it uses (`2ce1:0043`). Compared with the program under Unicorn (`rules_oracle/pictures.py`).
 *
 * The calls name screen pages as the program does: 0 is what is seen, 2 the one drawn on, and `keep` / `back` copy the
 * whole screen to and from a kept picture. `['wait', n]` is n ticks of the 60 Hz clock.
 */

export type PicCall = (string | number)[];
export type Picture = (call: PicCall) => void;
/** what a picture animation's head gives the routines */
export interface WsaHead { count: number; x: number; y: number; w: number; h: number }

export const wsaHead = (file: Uint8Array): WsaHead => {
  const u16 = (at: number) => file[at]! | (file[at + 1]! << 8);
  return { count: u16(0), x: u16(2), y: u16(4), w: u16(6), h: u16(8) };
};

/** `0845:0d5e` as a spell uses it (no hook, no callback): frames `from` to `to` (which is left out going up) */
export function playRange(out: Picture, n: number, head: WsaHead, x: number, y: number, from: number, to: number, ticks: number): void {
  const up = from <= to;
  for (let frame = from; ;) {
    out(['back', 2]);
    out(['wsa', n, (frame & 0xffff) % head.count, x, y]);
    out(['copy', x, y, x, y, head.w, head.h, 2, 0]);
    out(['wait', ticks]);
    if (up ? ++frame >= to : --frame < to) return;
  }
}

/**
 * `2d83:0020`: the thrown spell. First a run of the first animation over the caster's panel, then `strike` (what the
 * spell does; how far ahead the look went and whether it hit), then one to four sparks of the second animation, placed
 * with two draws of the C library's generator each (six places are drawn, whatever the strength)
 */
export function sparkPicture(out: Picture, rand: () => number, heads: [WsaHead, WsaHead] | null, panelX: number,
  power: number, sound: (id: number) => void, strike: () => { depth: number; struck: boolean }): void {
  const [first, second] = heads ?? [{ count: 7, x: 0, y: 0, w: 0, h: 0 }, { count: 48, x: 0, y: 0, w: 0, h: 0 }];
  out(['keep']);
  sound(0x48);
  playRange(out, 1, first, panelX - 2, 0x8a, 0, 7, 4);
  out(['back', 0]);
  const { depth, struck } = strike();
  if (struck) { out(['view']); out(['keep']); }
  const sparks = Array.from({ length: 6 }, (_, i) => {
    // 16-bit words: a picture wider than the view wraps the place round
    const x = (((rand() % 0x40) - 0x20 + (((0xb0 - second.w) & 0xffff) >> 1) + 0x70) << 16) >> 16;
    const y = (((rand() % 0x20) - 0x10 + (((0x78 - second.h) & 0xffff) >> 1)) << 16) >> 16;
    return { x, y, start: 2 * i };
  });
  for (let t = 0; t < 2 * power + 12; t++) {
    out(['back', 2]);
    for (let i = 0; i <= power; i++) {
      const s = sparks[i]!;
      if (t <= s.start || t >= s.start + 13) continue;
      // the program says it as the spark sets out
      if (t - s.start === 1) sound(0xa2);
      out(['wsa', 2, (((t - s.start) + (depth << 4)) & 0xffff) % second.count, s.x, s.y]);
      out(['copy', s.x, s.y, s.x, s.y, second.w, second.h, 2, 0]);
    }
    if (t < 2 * power + 11) out(['wait', 4]);
  }
  out(['back', 2]);
  out(['view']);
}

/** the program's tables of the healing picture: which of the 4 large and of the 16 small shapes each of the 16 frames
 *  takes, by strength (read from the user's program at load) */
export interface HealTables { large(power: number): ArrayLike<number>; small(power: number): ArrayLike<number> }

/** the program's image of segment `35fd`, from the start of its file (load segment 0, header 0x3800) */
export function healTables(exe: Uint8Array): HealTables {
  const at = 0x3800 + 0x25fd * 16;
  const row = (o: number) => exe.subarray(at + o, at + o + 16);
  return { large: power => row(power === 0 ? 0 : 0x10), small: power => row(power === 0 ? 0x20 : power === 1 ? 0x30 : 0x40) };
}

/** what `19c9:12a2` picks among `count` colours: the nearest to the colour at `wants[at..]`, a later one winning a tie.
 *  Colours 0xc0 to 0xc3 are passed over, and the program's pointers then stay four places behind: from 0xc4 it compares
 *  the palette's colour four places earlier with the wanted colour of the table entry four places earlier (kept as it
 *  is). For the first four entries that reads the stack before the list; here such a colour is passed over (hyp) */
export function nearest(wants: ArrayLike<number>, at: number, palette: ArrayLike<number>, count: number, skip: boolean): number {
  let best = 0x7fff, pick = 0x101, lag = 0;
  for (let j = 0; j < count; j++) {
    if (skip && j >= 0xc0 && j <= 0xc3) { lag += 3; continue; }
    if (at - lag < 0) continue;
    let d = 0;
    for (let k = 0; k < 3; k++) { const e = ((wants[at - lag + k]! - palette[3 * j - lag + k]!) << 24) >> 24; d = (d + e * e) & 0xffff; }
    if (d <= best) { best = d; pick = j; }
  }
  return pick;
}

/** `2ce1:0043`: a table of 256 colours, each the palette's nearest to colour `i` scaled by `mul`/64 and then added to.
 *  `palette` holds the VGA's 6-bit values */
export function tintTable(palette: ArrayLike<number>, mul: number, add: readonly number[], count = 256, skip = true): Uint8Array {
  const wants = Uint8Array.from({ length: 3 * count }, (_, n) => {
    const v = (Math.trunc(((palette[n]! * mul) & 0xffff) / 0x40) + (((add[n % 3]! & 0xff) << 24) >> 24)) & 0xffff;
    return v > 0x3f ? 0x3f : v;
  });
  return Uint8Array.from({ length: count }, (_, i) => nearest(wants, 3 * i, palette, count, skip) & 0xff);
}

/** where an overlay unit's code starts in the program's file: the `FBOV` block behind the load module, at the offset the
 *  unit's stub (at load-relative segment `stub`) holds */
export function overlayFile(exe: Uint8Array, stub: number): number {
  const u16 = (at: number) => exe[at]! | (exe[at + 1]! << 8);
  let fb = (u16(4) - 1) * 512 + (u16(2) || 512);
  while (fb + 4 < exe.length && !(exe[fb] === 0x46 && exe[fb + 1] === 0x42 && exe[fb + 2] === 0x4f && exe[fb + 3] === 0x56)) fb++;
  const at = u16(8) * 16 + stub * 16 + 4;
  return fb + 16 + (u16(at) | (u16(at + 2) << 16));
}

/** the constants of the healing's tint, out of the loader's own instructions (`2d18:00c9`..: four byte pushes) */
export function healTint(exe: Uint8Array): { mul: number; add: number[] } {
  const code = overlayFile(exe, 0x2d18);
  const imm = (o: number) => { if (exe[code + o] !== 0x6a) throw new Error('not the program expected: the healing\'s tint'); return exe[code + o + 1]!; };
  return { mul: imm(0xcf), add: [imm(0xcd), imm(0xcb), imm(0xc9)] };
}

/** `19c9:1100`: where the shape has a pixel, what is under it goes through the table */
export function tintRect(screen: Uint8Array, source: Uint8Array, x: number, y: number, w: number, h: number, table: ArrayLike<number>): void {
  for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
    const at = (y + row) * 320 + x + col;
    if (source[row * w + col] && at >= 0 && at < screen.length) screen[at] = table[screen[at]!] ?? 0;
  }
}

/** `1ddc:0026` with flags 5: colour 0 is left out; a colour whose row number is not 0xff is replaced by that row's
 *  colour for what lies behind (`tlc`: the level's 256 row numbers and then the rows) */
export function blitFrame(screen: Uint8Array, frame: Uint8Array, w: number, h: number, x: number, y: number, tlc: Uint8Array | null): void {
  for (let row = 0; row < h; row++) {
    if (y + row < 0 || y + row >= 200) continue;
    for (let col = 0; col < w; col++) {
      if (x + col < 0 || x + col >= 320) continue;
      let c = frame[row * w + col]!;
      if (!c) continue;
      const at = (y + row) * 320 + x + col, r = tlc?.[c] ?? 0xff;
      if (r !== 0xff) c = tlc![256 + 256 * r + screen[at]!] ?? 0;
      screen[at] = c;
    }
  }
}
