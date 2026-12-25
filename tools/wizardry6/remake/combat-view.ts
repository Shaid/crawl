/**
 * The combat screen's moving part for the shell view: the monsters in the 3D view window, drawn by the ported scene routines (combat-screen.ts) from
 * the user's MON<NN>.PIC files. Pure (no DOM).
 *
 * The scene works on a copy-on-write layer over the engine's memory (`OverlayBytes`): the frames write the animation table, jitter, scene list and
 * frame state there, never into the engine state, so a save and a replay are unaffected by how long a fight was on screen. The game runs these frames
 * from its input-wait loops, so they draw on the game's generator at a rate set by the player's timing; the remake gives the view its own generator
 * (engine choice) and paces a whole frame every `FRAME_MS` (hyp: the game's rate was not measured).
 */
import { W6Rng } from '../rules';
import { D, SLOT_OFFSETS, W6PicBank, entrySteps, frame, type W6Bytes, type W6MonsterSkin, type W6SceneCtx } from '../combat-screen';
import { PLANE, type W6Screen, type W6PlayWindows } from '../screen';
import { centred } from '../msgwin';
import { A4 } from './image';
import { frontRows, seedToRng, type W6State } from './engine';

export const FRAME_MS = 120;
/** the view window's drawing-BitMap rectangle (cells (9, 4), 22 x 14) */
export const VIEW_RECT = { x: 72, y: 32, w: 176, h: 112 } as const;

/** reads fall through to `base`, writes stay here */
export class OverlayBytes implements W6Bytes {
  readonly over = new Map<number, number>();
  base: W6Bytes;
  constructor(base: W6Bytes) { this.base = base; }
  u8(a: number): number { const v = this.over.get(a); return v === undefined ? this.base.u8(a) : v; }
  w8(a: number, v: number): void { this.over.set(a, v & 0xff); }
  u16(a: number): number { return (this.u8(a) << 8) | this.u8(a + 1); }
  w16(a: number, v: number): void { this.w8(a, v >> 8); this.w8(a + 1, v); }
  u32(a: number): number { return ((this.u16(a) << 16) | this.u16(a + 2)) >>> 0; }
}

/** the picture slots 0..9 as the engine's slot table (A4-15096 / -15086) names them, loaded from the user's files as LAB_097E does (record +4 bytes) */
export function bankFor(st: W6State, m: W6Bytes = st.m): { bank: W6PicBank; key: string } {
  const bank = new W6PicBank(), pics = st.world.screenFiles?.pics;
  let key = '';
  for (let s = 0; s < SLOT_OFFSETS.length; s++) {
    if (!m.u8(A4 + D.slotUsed + s)) continue;
    const p = m.u8(A4 + D.slotPic + s), f = pics?.[p];
    key += `${s}:${p},`;
    if (!f) continue;
    // a two-slot picture is loaded once, into its first slot (the next slot carries the same number)
    if (s > 0 && m.u8(A4 + D.slotUsed + s - 1) && m.u8(A4 + D.slotPic + s - 1) === p) continue;
    const len = m.u32(A4 + D.slotRec + s * 314 + 4), off = SLOT_OFFSETS[s]!;
    bank.buf.set(f.subarray(0, Math.min(len, f.length, bank.buf.length - off)), off);
  }
  return { bank, key };
}

export class W6CombatScene {
  readonly mem: OverlayBytes;
  private readonly rng: W6Rng;
  private bank: W6PicBank;
  private bankKey: string;
  private entry: Generator<number, void, void> | null;
  private acc = 0;
  private round = 0;
  /** the screen the frames draw into and present to, and the 3D view's indices (176 x 112) for the redraw */
  target: { screen: W6Screen; windows: W6PlayWindows } | null = null;
  viewPixels: (() => Uint8Array | null) | null = null;
  /** sounds the frames asked for (in order; the shell plays them through `onSound`) */
  readonly sounds: number[] = [];
  onSound: ((n: number) => void) | null = null;
  /** another picture set for the monsters (monster-art.ts); null = the game's own */
  readonly skin: W6MonsterSkin | null;
  /** the fight's sample: group 1's section-8 record byte 210 (CODE+0x1607a: LAB_0979 loads it into slot 14 when above 0; the entry plays it as sound 14) */
  sample(): number { const r = this.mem.u32(A4 + D.records + 4); return r ? this.mem.u8(r + 210) : 0; }
  entryDone = false;

  private st: W6State;
  private readonly msg: (id: number) => string | undefined;

  constructor(st: W6State, msg: (id: number) => string | undefined = () => undefined, skin: W6MonsterSkin | null = null) {
    this.skin = skin; this.st = st; this.msg = msg; this.round = st.fight?.round ?? 0;
    this.mem = new OverlayBytes(st.m);
    this.rng = new W6Rng(seedToRng((st.seed ^ 0x5f3759df) >>> 0));
    ({ bank: this.bank, key: this.bankKey } = bankFor(st, this.mem));
    this.entry = entrySteps(this.ctx(), 0);
  }

  private ctx(): W6SceneCtx {
    const self = this;
    return {
      m: this.mem, a4: A4, bank: this.bank, get draw() { return self.target?.screen.draw ?? new Uint8Array(4 * PLANE); }, plane: PLANE, ...(this.skin ? { skin: this.skin } : {}),
      io: {
        random: n => this.rng.random(n),
        redraw: () => {
          const t = this.target, px = this.viewPixels?.();
          if (t && px) {
            const d = t.screen.draw, R = VIEW_RECT;
            for (let p = 0; p < 4; p++) for (let y = 0; y < R.h; y++) for (let xb = 0; xb < R.w / 8; xb++) {
              let v = 0;
              for (let b = 0; b < 8; b++) if ((px[y * R.w + xb * 8 + b]! >> p) & 1) v |= 0x80 >> b;
              d[p * PLANE + (R.y + y) * 40 + (R.x >> 3) + xb] = v;
            }
            t.screen.uncover(R.x, R.y, R.w, R.h);
          }
          this.mem.w16(A4 + D.rows, frontRows(this.st));
        },
        present: () => { const t = this.target; if (t) t.screen.present(t.windows.view); },
        sound: n => { this.sounds.push(n); this.onSound?.(n); },
        wait: () => {},
        section8: () => undefined,
        picFile: () => undefined,
        entryLine: id => {
          const t = this.target;
          if (!t) return;
          t.screen.fillDivider(t.windows.row18, t.windows.row18, 1);
          centred(t.screen, t.windows.row18, this.msg(id) ?? '', 0, 0x12);
        },
      },
    };
  }

  /** follow the engine state (a new state object after a command); the pictures reload when the slot table changes. A new round (LAB_0A9E) starts from
   * the engine's formation with the entry animation LAB_0A89 again: the monsters that took a new place slide in */
  update(st: W6State): void {
    this.st = st; this.mem.base = st.m;
    const n = st.fight?.round ?? 0;
    if (n !== this.round) {
      this.round = n;
      this.mem.over.clear();
      ({ bank: this.bank, key: this.bankKey } = bankFor(st, this.mem));
      this.entry = entrySteps(this.ctx(), 0); this.entryDone = false;
      return;
    }
    const b = bankFor(st, this.mem);
    if (b.key !== this.bankKey) { this.bank = b.bank; this.bankKey = b.key; this.entry = null; this.entryDone = true; }
  }

  /** round `n` has been shown from its recording: take the formation as it stands, without the entry animation again */
  skipEntry(n: number): void {
    this.round = n; this.entry = null; this.entryDone = true;
    this.mem.over.clear();
    ({ bank: this.bank, key: this.bankKey } = bankFor(this.st, this.mem));
  }

  /** one whole frame now (after the screen was rebuilt) */
  draw(): void { if (this.target) frame(this.ctx()); }

  /** advance by `dtMs`: the entry animation's steps, then whole frames; true when the picture changed */
  tick(dtMs: number): boolean {
    if (!this.target) return false;
    this.acc += dtMs;
    if (this.acc < FRAME_MS) return false;
    this.acc = 0;
    if (this.entry) {
      if (this.entry.next().done) { this.entry = null; this.entryDone = true; }
      return true;
    }
    frame(this.ctx());
    return true;
  }
}
