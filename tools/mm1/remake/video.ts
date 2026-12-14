/**
 * MM1 (DOS/EGA) video memory for the remake runtime (`mm1-runtime-puts`, docs/mm1/remake-plan.md round 3): the segments the game's own drawing
 * code writes, so the text routines (`puts` CODE+0xBCC and the printers over it), the clears, the frame, the party lines, the command list and the
 * back-buffer copy `to_ega` run from the image exactly as they run in the game (x86.ts `segs` / `port`).
 *
 *   A000      EGA video memory, mode 0Dh (320 x 200, 16 colours): four planes of 40 bytes x 200 lines. The game programs only the sequencer's map mask
 *             (port 0x3C4 index 2, data 0x3C5; census of every `out` in MM.EXE: the EGA paths touch no other register), so a CPU write stores its
 *             byte in each plane the mask enables (write mode 0, no set / reset, bit mask 0xFF: the power-on state mode 0Dh leaves) and a read
 *             returns plane 0 (read map 0). Hardware semantics: **code** (the EGA's documented behaviour), the CPU side is harness.
 *   scrb_seg  the back buffer (DS:0x9C, allocated by `getseg_` CODE+0x5BA: 0x7D0 paragraphs for EGA): four 8000-byte planes at 0 / 0x1F40 / 0x3E80 /
 *             0x5DC0 in system RAM. The view (`scrn`, `plot`) and the right-hand command list are drawn here; `setgraph` -> `to_ega` CODE+0x98A
 *             copies lines 0-129 plane by plane and lines 130-199 of plane 0 into all four planes.
 *   shpseg    DS:0x9E / 0xA0 / 0xA2, three 0x578-paragraph shape buffers (WALLPIX / MONPIX pictures).
 * The segment values are the engine's choice (the game takes what DOS gives it); nothing depends on them but these maps.
 */
import type { SegMem } from '../x86.ts';

export const VRAM_SEG = 0xa000, BACK_SEG = 0x5000, SHP_SEGS = [0x6000, 0x6600, 0x6c00] as const;
export const PLANE = 8000, W = 320, H = 200;

/** the default EGA 16-colour palette (mode 0Dh at power-on; MM1's EGA path makes no palette call: `settext` / `colorset` return for adapter >= 2) */
export const EGA_RGB: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [0, 0, 170], [0, 170, 0], [0, 170, 170], [170, 0, 0], [170, 0, 170], [170, 85, 0], [170, 170, 170],
  [85, 85, 85], [85, 85, 255], [85, 255, 85], [85, 255, 255], [255, 85, 85], [255, 85, 255], [255, 255, 85], [255, 255, 255],
];

/** the deterministic fill both the oracle and the replay give video memory before a recorded run (so a clear or a copy is visible) */
export function lcgFill(buf: Uint8Array, seed: number, n = buf.length): void {
  let x = seed & 0x7fffffff;
  for (let i = 0; i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; buf[i] = (x >>> 16) & 255; }
}

export class Mm1Video {
  planes = [0, 1, 2, 3].map(() => new Uint8Array(0x10000));
  back = new Uint8Array(0x10000);
  shp = SHP_SEGS.map(() => new Uint8Array(0x10000));
  mapMask = 0xf;
  seqIdx = 0;
  /** null control: ignore the map mask (every write goes to all planes) */
  wrongMask = false;
  /** bytes written to A000 (statistics; a write past the 8000-byte plane is reported by `vramOver`) */
  vramWrites = 0;
  vramOver = 0;
  /** set by any write to A000 or the back buffer (the shell redraws its picture) */
  dirty = true;

  private readonly vram: SegMem = {
    r8: o => this.planes[0][o & 0xffff],
    w8: (o, v) => {
      o &= 0xffff; this.vramWrites++; if (o >= PLANE) this.vramOver++; this.dirty = true;
      const m = this.wrongMask ? 0xf : this.mapMask;
      for (let p = 0; p < 4; p++) if (m & (1 << p)) this.planes[p][o] = v & 255;
    },
  };
  private readonly backMem: SegMem = { r8: o => this.back[o & 0xffff], w8: (o, v) => { this.back[o & 0xffff] = v & 255; this.dirty = true; } };
  private readonly shpMem: SegMem[] = this.shp.map(b => ({ r8: (o: number) => b[o & 0xffff], w8: (o: number, v: number) => { b[o & 0xffff] = v & 255; } }));

  /** x86.ts `segs` */
  seg = (s: number): SegMem | undefined => {
    if (s === VRAM_SEG) return this.vram;
    if (s === BACK_SEG) return this.backMem;
    const i = (SHP_SEGS as readonly number[]).indexOf(s);
    return i >= 0 ? this.shpMem[i] : undefined;
  };
  /** x86.ts `port`: the sequencer index / data pair (other ports are logged by the caller and have no effect here) */
  out = (port: number, v: number): void => {
    if (port === 0x3c4) this.seqIdx = v & 0xff;
    else if (port === 0x3c5 && this.seqIdx === 2) this.mapMask = v & 0xf;
  };

  clone(): Mm1Video {
    const c = new Mm1Video();
    this.planes.forEach((p, i) => c.planes[i].set(p)); c.back.set(this.back); this.shp.forEach((p, i) => c.shp[i].set(p));
    c.mapMask = this.mapMask; c.seqIdx = this.seqIdx;
    return c;
  }

  /** the screen as colour indices (row-major 320 x 200): bit 7 - (x & 7) of byte (y * 40 + x / 8) of plane p is colour bit p */
  indices(): Uint8Array {
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let xb = 0; xb < 40; xb++) {
      const o = y * 40 + xb;
      const b0 = this.planes[0][o], b1 = this.planes[1][o], b2 = this.planes[2][o], b3 = this.planes[3][o];
      for (let k = 0; k < 8; k++) {
        const s = 7 - k;
        out[y * W + xb * 8 + k] = ((b0 >> s) & 1) | (((b1 >> s) & 1) << 1) | (((b2 >> s) & 1) << 2) | (((b3 >> s) & 1) << 3);
      }
    }
    return out;
  }
  /** the back buffer as colour indices (same layout, planes at 0x1F40 steps): what `to_ega` would copy */
  backIndices(): Uint8Array {
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let xb = 0; xb < 40; xb++) {
      const o = y * 40 + xb;
      const b = [0, 1, 2, 3].map(p => this.back[o + p * 0x1f40]);
      for (let k = 0; k < 8; k++) { const s = 7 - k; out[y * W + xb * 8 + k] = b.reduce((a, v, p) => a | (((v >> s) & 1) << p), 0); }
    }
    return out;
  }
  /** RGBA for a canvas */
  rgba(idx = this.indices()): Uint8ClampedArray {
    const out = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < idx.length; i++) { const c = EGA_RGB[idx[i] & 15]; out[4 * i] = c[0]; out[4 * i + 1] = c[1]; out[4 * i + 2] = c[2]; out[4 * i + 3] = 255; }
    return out;
  }

  /** save: the four planes, the back buffer and the shape buffers (the parts the game uses), base64 */
  save(): VideoSave {
    const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
    return { planes: this.planes.map(p => b64(p.subarray(0, planeEnd(p)))), back: b64(this.back.subarray(0, 4 * 0x1f40)), shp: this.shp.map((p, i) => b64(p.subarray(0, i === 0 ? SHP0_SAVE : SHP_SIZE))), mask: this.mapMask };
  }
  static restore(o: VideoSave | undefined): Mm1Video {
    const v = new Mm1Video();
    if (!o) return v;
    const un = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    o.planes.forEach((p, i) => v.planes[i].set(un(p)));
    v.back.set(un(o.back)); o.shp?.forEach((p, i) => v.shp[i].set(un(p))); v.mapMask = o.mask;
    return v;
  }
}

/** a shape buffer's size: 0x578 paragraphs (`getseg_` EGA) */
export const SHP_SIZE = 0x5780;
/** what a save keeps of the first shape buffer: the title's two pictures (`gettitle`: 0x3E80 bytes each after 0x500 cleared, at 0 and 0x3E80) reach 0x8200. In the
 *  game they run on into the next buffer (the three are adjacent); the remake's buffers are separate, so the first one holds them whole */
export const SHP0_SAVE = 0x8200;
/** what a save keeps of a plane: the screen, and past it up to the last byte written there. `titlescr`'s rings write off the screen (0x944F..0x9F17 of each
 *  plane, `mm1-remake-title-intro`); the game never shows those bytes, but they are state */
function planeEnd(p: Uint8Array): number {
  let e = p.length;
  while (e > PLANE && p[e - 1] === 0) e--;
  return e;
}
export interface VideoSave { planes: string[]; back: string; shp?: string[]; mask: number }
