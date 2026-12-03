/**
 * The adventure screen's combat feedback, as the game draws it (game-rules 25): the hurt face and number on a portrait, the hit splat and number in a hand box, the dead
 * character's tombstone, the gem slide that swaps the arrow pad and the options panel, and the flight of a thrown or shot item across the viewport. Ported from the draw
 * routines of S_1 and checked against them call by call (`rules_oracle/make_vectors_feedback.py` -> `vectors_feedback.json.gz`, `rules-feedback.test.ts`).
 *
 * Pure: the port returns the calls the game makes (blits by descriptor, fills, text, presents) in the game's order; `remake/feedback-view.ts` turns them into draw operations.
 * The tables it walks (the gem's y bytes, the flight path, the hot spots, the tombstone positions, the floor-item LUT) are read from the user's S_1 by `extractFeedbackTables`
 * (into the generated rules-tables.json); nothing here carries retail data. Descriptor numbers are S_1 offsets (the atlas names of the generated adventure-ui sheet).
 */

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const s8 = (v: number) => ((v & 0xff) << 24) >> 24;

/** `LEA d16(PC),An` at `at` (opcode 0x41FA | An << 9): the target */
function leaPc(s1: Uint8Array, at: number): number {
  const op = u16(s1, at);
  if ((op & 0xf1ff) !== 0x41fa) throw new Error(`S_1 +0x${at.toString(16)}: not LEA d16(PC),An (0x${op.toString(16)})`);
  return at + 2 + s16(s1, at + 2);
}
/** `LEA d8(PC,Dn.W),An` at `at` (0x41FB | An << 9, brief extension): the base */
function leaPcIdx(s1: Uint8Array, at: number): number {
  const op = u16(s1, at);
  if ((op & 0xf1ff) !== 0x41fb) throw new Error(`S_1 +0x${at.toString(16)}: not LEA d8(PC,Xn),An (0x${op.toString(16)})`);
  return at + 2 + s8(s1[at + 3]);
}
/** `MOVE.W #imm,Dn` (0x303C | Dn << 9) */
function movewImm(s1: Uint8Array, at: number): number {
  const op = u16(s1, at);
  if ((op & 0xf1ff) !== 0x303c) throw new Error(`S_1 +0x${at.toString(16)}: not MOVE.W #imm,Dn (0x${op.toString(16)})`);
  return u16(s1, at + 2);
}
/** `MOVEQ #imm,Dn` (0x7000 | Dn << 9 | imm) */
function moveq(s1: Uint8Array, at: number): number {
  const op = u16(s1, at);
  if ((op & 0xf100) !== 0x7000) throw new Error(`S_1 +0x${at.toString(16)}: not MOVEQ (0x${op.toString(16)})`);
  return s8(op);
}

/** a 28-byte blit descriptor's own dest (+0x12 / +0x14), width (+0x18), height (+0x1A), bytes per plane (+6 long) and source (+2 long) */
const desc28 = (s1: Uint8Array, d: number) => ({ src: (u16(s1, d + 2) << 16) | u16(s1, d + 4), x: s16(s1, d + 0x12), y: s16(s1, d + 0x14), w: u16(s1, d + 0x18), h: u16(s1, d + 0x1a), bltsize: u16(s1, d + 0xe) });

export interface FeedbackTables {
  /** the gem slide `+0x23D4E` */
  gem: {
    /** S_1 bytes from the skull's y table (A4 in the routine, `+0x23D92`) on; the gem's (A3, `+0x23D8E`) starts `a3` bytes later */
    bytes: number[]; a3: number;
    /** per pass flag d2: [full panel, bottom rows only] descriptors (0 = the options panel, 1 = the arrow pad), with the full one's dest and the tail's first row and height */
    panels: { full: number; tail: number; x: number; y: number; tailX: number; tailY: number; row: number; rows: number }[];
    /** the gem's y from which only the panel's bottom rows are redrawn (`CMPI.B #$6A,(A3)` `+0x23DEC`) */
    limit: number;
    gemDesc: number; gemX: number; skullBase: number; skullX: number;
  };
  /** the flight animators `+0x21A78` (arrow / dagger) and `+0x219B6` (any other item) */
  flight: {
    /** 24 (x, y) byte pairs, `+0x21A48` */
    path: number[];
    /** descriptor tables of the throwing-item bank for facing 0 / 1 (`+0x21B1C`, `+0x21BC4`; 3 depths x 28 bytes per kind) */
    throwDesc: [number, number];
    /** hot spots per kind: 3 (x, y) word pairs (`+0x21C6C`) */
    throwHot: number[];
    /** the floor-item LUT by gfx (`+0x26FDE`), its 10-byte descriptors (`+0x271B6`, 3 per group) and hot spots (`+0x27774`, 3 word pairs per group; read for all 256 LUT values,
     *  since a gfx without a floor graphic (0xFF) still indexes them) */
    lut: number[]; floorDesc: number; floorHot: number[];
    /** the viewport mirror: x' = this - x (`MOVE.W #$CF,D1` `+0x21AD8`) */
    mirror: number;
  };
  /** the tombstone `+0x233CC(slot)`: 4 x 12 words (`+0x23450`), the sarcophagus and lid descriptors */
  tomb: { pos: number[]; art: [number, number] };
  /** the hand-box splat `+0x233B6` descriptor and the face records `+0x2482A` (record k at faces + 28 k) */
  splat: number; faces: number;
}

/** read the tables from the user's S_1 (instruction-checked) */
export function extractFeedbackTables(s1: Uint8Array): FeedbackTables {
  const a3 = leaPc(s1, 0x23d8e), a4 = leaPc(s1, 0x23d92);
  if (u16(s1, 0x23dec) !== 0x0c13) throw new Error('S_1 +0x23DEC: not CMPI.B #imm,(A3)');
  const limit = s8(u16(s1, 0x23dee));
  const panel = (full: number, tail: number) => {
    const f = desc28(s1, full), t = desc28(s1, tail), bpr = f.w >> 3;
    return { full, tail, x: f.x, y: f.y, tailX: t.x, tailY: t.y, row: (t.src - f.src) / bpr, rows: t.bltsize >> 6 };
  };
  // pass flag d2 == 0: +0x23DFC / +0x23E06; d2 != 0: +0x23DE8 / +0x23DF2
  const panels = [panel(leaPc(s1, 0x23dfc), leaPc(s1, 0x23e06)), panel(leaPc(s1, 0x23de8), leaPc(s1, 0x23df2))];
  const bytes = Array.from(s1.subarray(a4, a4 + 96));
  const lut = leaPc(s1, 0x219be), floorDesc = leaPc(s1, 0x219ce), floorHot = leaPc(s1, 0x219da);
  const path = leaPc(s1, 0x21ab2), hot = leaPc(s1, 0x21aaa);
  const tomb = leaPcIdx(s1, 0x233d8);
  return {
    gem: { bytes, a3: a3 - a4, panels, limit, gemDesc: leaPc(s1, 0x23e0e), gemX: movewImm(s1, 0x23e12), skullBase: leaPc(s1, 0x23d62), skullX: movewImm(s1, 0x23e20) },
    flight: {
      path: Array.from(s1.subarray(path, path + 48)), throwDesc: [leaPc(s1, 0x21a96), leaPc(s1, 0x21a9e)],
      throwHot: Array.from({ length: 12 }, (_, i) => s16(s1, hot + 2 * i)),
      lut: Array.from(s1.subarray(lut, lut + 236)), floorDesc, floorHot: Array.from({ length: 256 * 6 }, (_, i) => s16(s1, floorHot + 2 * i)),
      mirror: movewImm(s1, 0x21ad8),
    },
    tomb: { pos: Array.from({ length: 48 }, (_, i) => s16(s1, tomb + 2 * i)), art: [leaPc(s1, 0x2340e), leaPc(s1, 0x2341a)] },
    splat: leaPc(s1, 0x233be), faces: leaPc(s1, 0x24838),
  };
}
/** the moveq constants of the arrow / dagger animator (`+0x21A80..+0x21A8E`: path skip, first and second depth step), for the test's instruction check */
export const flightSteps = (s1: Uint8Array) => ({ other: [moveq(s1, 0x21a80), moveq(s1, 0x21a82), moveq(s1, 0x21a84)], arrow: [moveq(s1, 0x21a8a), moveq(s1, 0x21a8c), moveq(s1, 0x21a8e)] });

/** one call of a draw routine, in the game's order */
export type FxCall =
  /** a blit of a 28-byte descriptor (`+0x24C6E` at x, y; `+0x24C76` at the descriptor's dest: x, y given here) */
  | { f: 'blit'; d: number; x: number; y: number; /** a descriptor that blits only rows `row` .. `row + rows` of descriptor `of`'s image (the gem slide's tail blits) */ crop?: { of: number; row: number; rows: number } }
  /** a 10-byte floor-item descriptor (`+0x24BAE`) */
  | { f: 'floor'; d: number; x: number; y: number }
  /** a rectangle fill `+0x2139E` in palette index c */
  | { f: 'fill'; x: number; y: number; w: number; h: number; c: number }
  /** the double-buffer flip `+0x203A0`: the frame is shown at the next vertical blank */
  | { f: 'present' }
  /** `+0x249DA` / `+0x24A1A`: the shown buffer copied into the other one (no visible change) */
  | { f: 'copy' };

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// the gem slide +0x23D4E(d0)

/**
 * `+0x23D4E(arg)`, called by the options toggle (`+0xE1C8` with 1 when the options panel opens, `+0xE1F2` with 0 when it closes): two passes over the gem's y bytes. Each frame
 * redraws the stone behind (a blitter copy, not a call here), then the panel of the pass (pass flag d2 starts at `arg`: 1 = the arrow pad, 0 = the options panel; the full
 * panel while the gem's y is below `limit`, else only its bottom rows), the gem at (gemX, y) and the skull at (skullX, y') with y' one of the lagging skull bytes (a 0 byte is
 * skipped) plus 3 unless the skull shows the plain skull (state 4), and flips. After the first pass's 0 byte d2 flips and the second pass runs. Then the gem and the skull are
 * drawn once more at their last positions (between two buffer copies), the skull one row higher (its descriptor's dest y is decremented in place), and the frame flips.
 */
export function gemSlide(T: FeedbackTables, arg: number, skull: number): FxCall[] {
  const g = T.gem, B = g.bytes, out: FxCall[] = [];
  let d2 = arg & 0xff, a3 = g.a3, a4 = 0, gx = g.gemX, gy = 0, sx = g.skullX, sy = 0;
  const skullDesc = g.skullBase + 28 * skull;
  for (let d3 = 1; ; ) {
    do {
      const p = g.panels[d2 ? 1 : 0];
      out.push(s8(B[a3]) < g.limit ? { f: 'blit', d: p.full, x: p.x, y: p.y } : { f: 'blit', d: p.tail, x: p.tailX, y: p.tailY, crop: { of: p.full, row: p.row, rows: p.rows } });
      gy = s8(B[a3++]); out.push({ f: 'blit', d: g.gemDesc, x: gx, y: gy });
      let d1 = B[a4++]; if (d1 === 0) d1 = B[a4++];
      sy = s8(d1) + (skull !== 4 ? 3 : 0); out.push({ f: 'blit', d: skullDesc, x: sx, y: sy });
      out.push({ f: 'present' });
    } while (B[a3] !== 0);
    a3++; d2 ^= 1; d3 = (d3 - 1) & 0xff;
    if (d3 !== 0) break;
  }
  out.push({ f: 'copy' }, { f: 'blit', d: g.gemDesc, x: gx, y: gy }, { f: 'blit', d: skullDesc, x: sx, y: sy - 1 }, { f: 'present' }, { f: 'copy' });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// the flight: +0x21A78(kind, depth, side) and +0x219B6(gfx, depth, side)

/**
 * The flight `+0x13F10` calls (after sfx 11, only when the view word A4+0x1E5E is set and the party square is lit; rules-missile.ts emits the `flight` UI note) `+0x21A78` for
 * an arrow (kind 0) or a type-0x28 item with word +0xE == 1 (kind 1, the dagger), else `+0x219B6` with the item's gfx. `depth` is the port's `MissileOut.depth` (1..6), `side` its
 * mode (0 = slots 0 / 3, the path mirrored to the left half; 1 = slots 1 / 2). The viewport is saved first (`+0x26482`, inline rect 0, 0, 208, 140) and restored after every
 * flip (`+0x26538`), so each frame shows the item alone over the scene.
 *  - arrow: 2 x depth frames, every second path point (the path pointer skips 2 more bytes a frame), the next smaller sprite after frames 2 and 6;
 *  - dagger and any other item: 4 x depth frames on consecutive points, the next depth after frames 4 and 12.
 * Position: path point (x mirrored to `mirror - x` for side 0) minus the depth's hot spot. Ends with one more flip (the item gone) and the buffer copy.
 */
export function flight(T: FeedbackTables, item: { kind: 0 | 1 } | { gfx: number }, depth: number, side: number): FxCall[] {
  const F = T.flight, out: FxCall[] = [];
  const thrown = 'kind' in item;
  let skip = 0, step1 = 4, step2 = 12, desc: number, hot: number, dstep: number;
  if (thrown) {
    if (item.kind === 0) { skip = 2; step1 = 2; step2 = 6; }
    desc = F.throwDesc[side & 0xff ? 1 : 0] + 0x54 * item.kind; hot = 6 * item.kind; dstep = 28;
  } else {
    const g = F.lut[item.gfx & 0xffff] ?? 0;
    desc = F.floorDesc + 30 * g; hot = 6 * g; dstep = 10;
  }
  const hots = thrown ? F.throwHot : F.floorHot;
  let d3 = ((depth << 2) - 1) & 0xffff; if (skip) d3 >>>= 1;
  let a3 = 0, d4 = 0;
  for (; ; ) {
    let x = F.path[a3++] ?? 0; if (!(side & 0xff)) x = F.mirror - x;
    x = ((x - (hots[hot] ?? 0)) << 16) >> 16;
    const y = (((F.path[a3++] ?? 0) - (hots[hot + 1] ?? 0)) << 16) >> 16;
    out.push(thrown ? { f: 'blit', d: desc, x, y } : { f: 'floor', d: desc, x, y }, { f: 'present' });
    d4++;
    if (d4 === step1 || d4 === step2) { hot += 2; desc += dstep; }
    a3 += skip;
    if (--d3 < 0) break;
  }
  out.push({ f: 'present' }, { f: 'copy' });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// the bottom strip's feedback pieces (adventure-screen redraw +0x148C8, DamageCharacter +0x17686)

/** `+0x233CC(slot)`: the tombstone over a dead character's name plate and hand boxes */
export function tombstone(T: FeedbackTables, slot: number): FxCall[] {
  const p = T.tomb.pos.slice(12 * slot, 12 * slot + 12);
  return [
    { f: 'fill', x: p[0], y: p[1], w: 0x77, h: 0x1a, c: 0 },
    { f: 'fill', x: p[2], y: p[3], w: 0x75, h: 0x18, c: 0x1a },
    { f: 'blit', d: T.tomb.art[0], x: p[4], y: p[5] },
    { f: 'blit', d: T.tomb.art[1], x: p[6], y: p[7] },
    { f: 'fill', x: p[8], y: p[9], w: 16, h: 1, c: 0x14 },
    { f: 'fill', x: p[10], y: p[11], w: 16, h: 1, c: 0x34 },
  ];
}
/** `+0x233B6(x, y)` / `+0x2482A(x, y, k)` */
export const splatBlit = (T: FeedbackTables, x: number, y: number): FxCall => ({ f: 'blit', d: T.splat, x, y });
export const faceBlit = (T: FeedbackTables, x: number, y: number, k: number): FxCall => ({ f: 'blit', d: T.faces + 28 * k, x, y });

/** what the strip reads of one character record */
export interface StripChar {
  name: string;
  /** word +0x4E (the redraw tests it for zero: a negative value is drawn as alive) */ hp: number;
  /** hand words +0x1C (box 0) and +0x1A (box 1) */ hands: [number, number];
  /** busy-hand byte +0x5F (bit 1 = box 0, bit 0 = box 1) */ busy: number;
  /** the hurt display: byte +0x60 (count of pending hurt events 0x16), byte +0x61 (the damage kind = the face record shown), word +0x5C (the damage) */ hurt: number; kind: number; dmg: number;
  /** hit words +0x58 (box 0) / +0x5A (box 1): the damage of the last hit, until the hit-ready event 0x15 clears it */ hits: [number, number];
  /** level byte +0x5E, AC byte +0x62 (signed) */ level: number; ac: number;
}
/** one call of the strip redraw, as the harness logs them (positions are screen pixels) */
export type StripCall =
  | { f: 'status'; ch: number; slot: number }                       // +0xFD40(ch, slot): the status icons (panel.ts statusOps)
  | { f: 'marker'; slot: number }                                   // +0x234C8(slot, 1): the active character's marker
  | { f: 'face'; x: number; y: number; k: number }                  // +0x2482A
  | { f: 'icon'; item: number; x: number; y: number; busy: boolean; ch: number; h: number } // +0x3EBE / +0x3FF2 (busy: the icon, then the stipple)
  | { f: 'empty'; x: number; y: number }                            // +0x2062C(0, x, y): the empty second hand
  | { f: 'ghost'; x: number; y: number }                            // +0x23E9C: the stipple over a busy or held hand
  | { f: 'splat'; x: number; y: number }                            // +0x233B6
  | { f: 'text'; text: string; x: number; y: number; c: number }    // +0x20010 then +0x20082, or +0x20110(text, x, y, c) (micro font, colour c)
  | { f: 'hp'; ch: number }                                         // +0x170A8(ch, 0): the HP bar (panel.ts)
  | { f: 'dead'; slot: number; v: number }                          // +0x234BA(slot, v): the slot's dead flag (A5 +0x49E)
  | { f: 'tomb'; slot: number };                                    // +0x233CC(slot)

/**
 * The number formatter `+0x28012(width d0, value d1)`: seven places by the weights 1,000,000 .. 1 (`+0x2809A`), each digit = '0' + how often the weight fits (the first place
 * counts past 9 for a value of 10,000,000 or more, so a negative AC, sign-extended, prints the low digits of 2^32 - n), leading zeros as spaces except the last place. Width 0:
 * the significant places only; else the last `width` places, right-aligned in a field of spaces.
 */
export function fmt28012(width: number, value: number): string {
  let v = value >>> 0, d4 = 0; const s: number[] = [];
  for (const w of [1000000, 100000, 10000, 1000, 100, 10, 1]) {
    let c = 0x30; while (v >= w) { c++; v -= w; }
    if (d4 === 0 && (c & 0xff) === 0x30 && s.length !== 6) c = 0x20; else d4++;
    s.push(c & 0xff);
  }
  const n = width || d4, out = new Array<number>(n).fill(0x20);
  for (let d0 = n - 1, d2 = 6; d0 >= 0 && d2 >= 0; d0--, d2--) out[d0] = s[d2];
  return String.fromCharCode(...out);
}
/** the strip's damage numbers (width 0, word value) */
export const num = (v: number) => fmt28012(0, v & 0xffff);

/**
 * The per-slot part of the adventure-screen redraw `+0x148C8` (loop `+0x14918..+0x14D78`), for screen slots 0..3 (`order[slot]` = character). `rect(i)` = mode-1 region record i
 * (A4-0x7652 + 14 i): portrait 0x11 + slot, hand box 9 + 2 slot + box.
 *  - alive (hp word != 0): status; the marker when the character is the active one; the portrait face record (= the character) or, while the hurt count is set, face record
 *    `kind` with the damage at (x + 1, y + 17) in colour 15 for kind 6, else 5; per hand box: the item icon (through `+0x3FF2`, which adds the stipple, while the box's busy bit is set), or
 *    for an empty box the empty hand (box 1 only) and the stipple when busy; the stipple again when the party is held; the splat and the hit number at (x + 9, y + 9) in colour 5 when the box's hit word is set;
 *    then the HP bar, the name centred on the name plate (record 4 + slot: x + 0x1C - 2 len, y + 1, colour 0x13), the dead flag 0, LV (+0x5E, width 2) at (x + 0xF, y + 0x12)
 *    and AC (+0x62 sign-extended, width 3) at (x + 0x25, y + 0x12) in 0x17;
 *  - dead (hp word 0): the tombstone, the name at the portrait + (0x28 - 2 len) + 0x2C (slots 1 / 2) or - 0x57 (slots 0 / 3), y + 14 in colour 0x14, again one pixel left
 *    and one lower in 0x17, the dead flag 1 and face record 7.
 */
export function stripCalls(chars: StripChar[], order: number[], active: number, held: boolean, rect: (i: number) => { x: number; y: number }): StripCall[] {
  const out: StripCall[] = [];
  for (let slot = 0; slot < 4; slot++) {
    const ch = order[slot], c = chars[ch], P = rect(0x11 + slot);
    if ((c.hp & 0xffff) !== 0) {
      out.push({ f: 'status', ch, slot });
      if (ch === active) out.push({ f: 'marker', slot });
      if ((c.hurt & 0xff) === 0) out.push({ f: 'face', x: P.x, y: P.y, k: ch });
      else {
        out.push({ f: 'face', x: P.x, y: P.y, k: c.kind & 0xff });
        out.push({ f: 'text', text: num(c.dmg), x: P.x + 1, y: P.y + 0x11, c: (c.kind & 0xff) === 6 ? 0xf : 5 });
      }
      for (let h = 0; h < 2; h++) {
        const H = rect(9 + 2 * slot + h), bit = 2 - h, busy = (c.busy & bit) !== 0;
        if (c.hands[h]) out.push({ f: 'icon', item: c.hands[h], x: H.x, y: H.y, busy, ch, h });
        else {
          if (h === 1) out.push({ f: 'empty', x: H.x, y: H.y });
          if (busy) out.push({ f: 'ghost', x: H.x, y: H.y });
        }
        if (held) out.push({ f: 'ghost', x: H.x, y: H.y });
        if (c.hits[h] & 0xffff) out.push({ f: 'splat', x: H.x, y: H.y }, { f: 'text', text: num(c.hits[h]), x: H.x + 9, y: H.y + 9, c: 5 });
      }
      const N = rect(4 + slot);
      out.push({ f: 'hp', ch }, { f: 'text', text: c.name, x: N.x + 0x1c - 2 * c.name.length, y: N.y + 1, c: 0x13 }, { f: 'dead', slot, v: 0 });
      out.push({ f: 'text', text: fmt28012(2, c.level & 0xff), x: N.x + 0xf, y: N.y + 0x12, c: 0x17 }, { f: 'text', text: fmt28012(3, s8(c.ac)), x: N.x + 0x25, y: N.y + 0x12, c: 0x17 });
    } else {
      out.push({ f: 'tomb', slot });
      const d6 = 0x28 - 2 * c.name.length, right = slot === 1 || slot === 2;
      out.push({ f: 'text', text: c.name, x: P.x + d6 + (right ? 0x2c : -0x57), y: P.y + 0xe, c: 0x14 });
      out.push({ f: 'text', text: c.name, x: P.x + d6 + (right ? 0x2b : -0x58), y: P.y + 0xf, c: 0x17 });
      out.push({ f: 'dead', slot, v: 1 }, { f: 'face', x: P.x, y: P.y, k: 7 });
    }
  }
  return out;
}

/**
 * What DamageCharacter `+0x17686` draws at once in screen mode 1 or 10 (the state is the harnessed port, rules-death.ts): a survivable hit redraws the HP bar, the face record
 * `kind` and the damage at (x + 1, y + 17) (colour 15 for kind 6, else 5) on the character's portrait (mode 3: the spell-book face A4-0x728C when the character is the book's,
 * not drawn here); a fatal one the marker of the active character as the death left it (`markerSlot` = its screen slot), the tombstone, the name (as the redraw), the dead
 * flag 1 and face record 7.
 */
export function hurtCalls(c: StripChar, ch: number, slot: number, kind: number, dmg: number, fatal: boolean, rect: (i: number) => { x: number; y: number }, markerSlot = 0): StripCall[] {
  const P = rect(0x11 + slot);
  if (!fatal) return [{ f: 'hp', ch }, { f: 'face', x: P.x, y: P.y, k: kind }, { f: 'text', text: num(dmg), x: P.x + 1, y: P.y + 0x11, c: kind === 6 ? 0xf : 5 }];
  const d6 = 0x28 - 2 * c.name.length, right = slot === 1 || slot === 2;
  return [
    { f: 'marker', slot: markerSlot },
    { f: 'tomb', slot },
    { f: 'text', text: c.name, x: P.x + d6 + (right ? 0x2c : -0x57), y: P.y + 0xe, c: 0x14 },
    { f: 'text', text: c.name, x: P.x + d6 + (right ? 0x2b : -0x58), y: P.y + 0xf, c: 0x17 },
    { f: 'dead', slot, v: 1 }, { f: 'face', x: P.x, y: P.y, k: 7 },
  ];
}
