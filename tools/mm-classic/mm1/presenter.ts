/**
 * MM1 original mode, the DOM-free part (the shell surface `view.ts` and tests): the game's own 320 x 200 EGA screen as the engine's run-time drew it
 * (`Mm1State.video`: the game's `draw` -> `plot` -> `setgraph` for the view from WALLPIX.DTA, `pcomand` for the command list, `pnames` / `pnames2` for the
 * party lines, `puts` for every message; tools/mm1/remake/video.ts, harness `rtscreen`). Round 4: the encounter and the battle run from the image too, so their
 * screens (monster picture from MONPIX.DTA, monster list, option lines, round messages) are the game's own (harness `rtbattle`). Only the end of the game
 * (the party dead: the engine stops at `alldead`) shows a remake panel (**hyp**), lettered with the game's own 8 x 8 EGA font (DS:0x4D0C, 65 glyphs) read
 * from the running image; no retail text or art is in this file.
 *
 * Input: keys go through the adapter's action list (`Mm1Classic`); a click on a row of the command list (cells 30-39 x rows 2-15) resolves to that row's action.
 *
 * Round 5 (`mm1-remake-delays`): the engine is turn based and the game's timed delays pass at once inside a command, but the engine keeps the screen as it
 * stood at each delay (`Mm1State.frames`: the battle's messages one by one, the victory pause, a slide's squares). `advance(st, dtMs)` plays them on real time
 * before the picture as it stands: each frame for its `machdelay` units x `msPerUnit` (**hyp**: the game's unit is calibrated to the machine at start-up,
 * `mach_set_` CODE+0x61A, so the real length is not in the code; the reference PC/XT's unit, `delay-clock.ts`); a key during a delay frame ends that delay only
 * and is dropped, as the game's delay loop reads it; a key during an engine hold waits for the game's next poll (`keyDuring`, game-rules 12.2). Round 5 also drops the end-of-game panel for the party's death: `alldead` runs from the image (`mm1-remake-alldead`).
 */
import type { Mm1State, Mm1View } from '../../mm1/remake/engine';
import { Mm1Engine } from '../../mm1/remake/engine';
import { EGA_RGB, W, H, PLANE } from '../../mm1/remake/video';
import type { RtFrame } from '../../mm1/remake/runtime';
import { calibrate, PC_XT, REF } from '../../mm1/remake/delay-clock';
import { Mm1Classic, commandRows } from './adapter';
import type { MmAction } from '../model';

/** the 3D view window: the back buffer region `scrn` CODE+0x120D clears (30 bytes x 128 lines = 240 x 128 pixels at (0, 0)) */
export const VIEW = { x: 0, y: 0, w: 240, h: 128 };
/** the command list (`pcomand`: column 30, rows 0-15) */
export const COMMANDS = { col: 30, cols: 10 };

/** milliseconds per `machdelay` unit in the playback: the unit `mach_set_` calibrates, on the reference PC/XT (`delay-clock.ts`, game-rules 12.1: the arithmetic
 *  is the game's, the DOS poll's cost is **hyp**; about 1.8 ms). The battle's message delay at the default setting 5 is 5 x 64 = 320 units, the victory pause 0x700 */
export const MS_PER_UNIT = calibrate(PC_XT).unitMs;

/** a frame's length in units: its polls on the reference machine when the engine counted them (each `machdelay` call rounds on its own, game-rules 13.4) */
export const frameUnits = (f: RtFrame): number => (f.polls !== undefined ? f.polls / REF.pollsPerUnit : f.units);

/** frames the engine holds itself (a chained arrival's squares, the loading message; the title's rings and page loads, `mm1-remake-title-intro`): the game
 *  does not poll the keyboard there */
const HOLDS = new Set(['slide', 'load', 'title']);
/** `mm1-remake-sound-edges` (game-rules 14.6, code): 'sound' = `dosound` waiting for the playing sound to end. Its poll (`mykbhit` 0x1AEB) finds a key: the
 *  wait ends, the new sound is not started (0x1B06) and the key stays in the game's one-key buffer (DS:0x60 / 0x61), so it also ends every later `dosound`
 *  wait of the command (dropping those sounds) until a delay's poll reads it or the next key wait does */
const KEEPS = new Set(['sound']);
/** frames where a key does nothing (`mm1-remake-sound`): the battle won's wait for the sound before the victory tune 0xA1C1 does not poll, and `clearkey`
 *  0xA1D2 flushes what was typed (code) */
const DEAF = new Set(['soundwait']);

export class Mm1Presenter {
  readonly adapter = new Mm1Classic();
  private sig = '';
  readonly rgba = new Uint8ClampedArray(W * H * 4);
  /** round 5: the delay playback (null = showing the state's picture) */
  play: { frames: RtFrame[]; i: number; t: number } | null = null;
  private seenTick = -1;
  /** milliseconds per `machdelay` unit; 0 = no playback (every delay passes at once, as rounds 1-4) */
  msPerUnit = MS_PER_UNIT;

  /** round 5: start a playback when the engine made frames since the last call, advance it by `dtMs`; true when the picture changed */
  advance(st: Mm1State, dtMs: number): boolean {
    if (st.frameTick !== undefined && st.frameTick !== this.seenTick) {
      this.seenTick = st.frameTick;
      this.play = this.msPerUnit > 0 && st.frames?.length ? { frames: st.frames, i: 0, t: 0 } : null;
      if (this.play) { this.showPlanes(this.play.frames[0].planes); return true; }
    }
    const p = this.play;
    if (!p) return this.update(st);
    p.t += dtMs;
    let moved = false;
    while (p.i < p.frames.length && p.t >= frameUnits(p.frames[p.i]) * this.msPerUnit) {
      p.t -= frameUnits(p.frames[p.i]) * this.msPerUnit; p.i++; moved = true;
      // a typed-ahead key ends the next delay frame at its first poll (a deaf wait flushes it; a dosound wait ends and keeps it)
      this.pendingAt(p);
    }
    if (p.i >= p.frames.length) { this.play = null; this.sig = ''; return this.update(st) || moved; }
    if (moved) this.showPlanes(p.frames[p.i].planes);
    return moved;
  }
  /** end a running playback whole (no key semantics: tests, a replaced state): true when there was one */
  skip(): boolean { if (!this.play) return false; this.play = null; this.sig = ''; this.pending = null; return true; }
  /** a key typed during the playback whose frame does not read the keyboard (an engine hold), kept for the game's next poll (game-rules 12.2) */
  pending: string | null = null;
  /** `mm1-remake-sound-edges`: the stream ms of sounds a key kept `dosound` from starting (the surface takes them for its speaker, `takeDrops`) */
  private drops: number[] = [];
  takeDrops(): number[] { const d = this.drops; this.drops = []; return d; }
  /** leave a 'sound' frame because a key ended its wait: the new sound is not started */
  private dropFrame(f: RtFrame) { if (f.soundMs !== undefined) this.drops.push(f.soundMs); }
  /**
   * A key (DOM code) or a click (null) during the playback (game-rules 12.2, code). In a frame of the game's own delay (`machdelay` and its callers) the loop polls
   * the keyboard: the key ends that delay (that frame only; the next delay runs whole) and is read and dropped (`mygetch` + `clearkey`). In a frame the engine
   * holds itself ('slide' / 'load': the game draws on without waiting there) nothing reads the keyboard: the key waits in DOS's buffer for the next poll, which
   * is the next delay frame (it ends at once and takes the key) or, when none follows, the game's next key wait (`wait_` CODE+0x4582 polls before it reads: the
   * key reaches it, `takePending`). Only the first such key survives: the read that takes it flushes the rest (`clearkey`). True when a playback was running.
   */
  keyDuring(code: string | null): boolean {
    const p = this.play;
    if (!p) return false;
    const f = p.frames[p.i];
    if (DEAF.has(f.via)) return true;
    if (HOLDS.has(f.via)) { if (code !== null && this.pending === null) this.pending = code; if (code === null) this.endFrame(); return true; }
    if (KEEPS.has(f.via)) {
      // dosound's poll sees the key: the wait ends, the new sound is not started, the key stays for the next poll (a click is no key: the frame just ends)
      if (code !== null) { if (this.pending === null) this.pending = code; this.dropFrame(f); }
      this.endFrame();
      return true;
    }
    this.endFrame();
    return true;
  }
  /** the typed-ahead key for the game's next key wait, once the playback is over (null: none, or still playing) */
  takePending(): string | null { if (this.play) return null; const k = this.pending; this.pending = null; return k; }
  private endFrame() {
    const p = this.play!;
    p.i++; p.t = 0;
    if (p.i >= p.frames.length) { this.play = null; this.sig = ''; return; }
    this.enterFrame();
  }
  /** a delay frame reached while a typed-ahead key waits: its first poll takes the key and the delay ends at once */
  private enterFrame() {
    const p = this.play!;
    this.pendingAt(p);
    if (p.i >= p.frames.length) { this.play = null; this.sig = ''; return; }
    this.showPlanes(p.frames[p.i].planes);
  }
  /** a typed-ahead key at the frame reached: a deaf wait flushes it; a dosound wait ends at its first poll and keeps it (its sound dropped); a delay ends at
   *  its first poll and takes it; an engine hold leaves it waiting */
  private pendingAt(p: { frames: RtFrame[]; i: number; t: number }) {
    while (this.pending !== null && p.i < p.frames.length) {
      const f = p.frames[p.i];
      if (DEAF.has(f.via)) { this.pending = null; break; }
      if (HOLDS.has(f.via)) break;
      if (KEEPS.has(f.via)) { this.dropFrame(f); p.i++; p.t = 0; continue; }
      this.pending = null; p.i++; p.t = 0;
    }
  }
  get playing(): boolean { return !!this.play; }

  /** `mm1-remake-title-intro`: the time spent at a timed wait since the playback ended (the tick it belongs to) and whether its `wait` went out */
  private timed = { tick: -1, ms: 0, sent: false };
  /**
   * A wait the game leaves by itself (the view's `timed`: the title's `mykbhit` poll, 0 units; a demo page's `machdelay(1000)`): once the playback is over and
   * `timed` units have passed with no key, the command `wait` (no key there) for the surface to send; once per engine tick. With the playback off
   * (`msPerUnit` 0) only the title's first step goes out (the tune and its first picture), so the title does not spin.
   */
  due(st: Mm1State, dtMs: number): { kind: 'wait' } | null {
    if (this.play || this.pending !== null) return null;
    const v = Mm1Engine.view(st);
    if (v.timed === undefined) return null;
    if (this.timed.tick !== st.tick) { this.timed = { tick: st.tick, ms: 0, sent: false }; dtMs = 0; }
    if (this.timed.sent) return null;
    if (this.msPerUnit <= 0 && st.title?.phase !== 'start') return null;
    this.timed.ms += dtMs;
    if (this.timed.ms < v.timed * this.msPerUnit) return null;
    this.timed.sent = true;
    return { kind: 'wait' };
  }

  private showPlanes(pl: Uint8Array) {
    for (let y = 0; y < H; y++) for (let xb = 0; xb < 40; xb++) {
      const o = y * 40 + xb, b0 = pl[o], b1 = pl[PLANE + o], b2 = pl[2 * PLANE + o], b3 = pl[3 * PLANE + o];
      for (let k = 0; k < 8; k++) {
        const s = 7 - k, c = EGA_RGB[((b0 >> s) & 1) | (((b1 >> s) & 1) << 1) | (((b2 >> s) & 1) << 2) | (((b3 >> s) & 1) << 3)];
        const i = 4 * (y * W + xb * 8 + k); this.rgba[i] = c[0]; this.rgba[i + 1] = c[1]; this.rgba[i + 2] = c[2]; this.rgba[i + 3] = 255;
      }
    }
  }

  /** sync the adapter with the state (the command list rows from the image) */
  private sync(st: Mm1State) {
    if (!this.adapter.commands.length) this.adapter.commands = commandRows(a => st.mem.r8(a), a => st.mem.r16(a), this.adapter.ui.selected);
  }
  view(st: Mm1State): Mm1View { this.sync(st); return Mm1Engine.view(st); }
  actions(st: Mm1State): MmAction[] { return this.adapter.actions(this.view(st)); }
  keyAction(st: Mm1State, code: string): MmAction | null { return this.adapter.keyAction(this.view(st), code); }
  apply(st: Mm1State, id: string) { return this.adapter.apply(this.view(st), id); }

  /** the action under a point of the picture: a command-list row while exploring */
  clickAction(st: Mm1State, x: number, y: number): MmAction | null {
    const id = this.pick(st, x, y);
    return id ? this.actions(st).find(a => a.id === id) ?? null : null;
  }
  pick(st: Mm1State, x: number, y: number): string | null {
    const v = this.view(st);
    if (v.mode !== 'explore' || x < COMMANDS.col * 8 || x >= 320 || y < 0 || y >= 128) return null;
    const row = y >> 3;
    return this.adapter.commands.some(c => c.row === row) ? `cmd.${row}` : null;
  }

  /** compose the frame; returns true when it changed */
  update(st: Mm1State): boolean {
    const v = this.view(st);
    const sig = `${st.tick}|${v.mode}|${v.site ?? ''}|${v.monsters.map(m => m.hp).join(',')}|${st.video.dirty}`;
    if (sig === this.sig) return false;
    this.sig = sig;
    st.video.dirty = false;
    this.rgba.set(st.video.rgba());
    // round 4: the encounter and the battle are drawn by the game's own display routines (run from the image); only the end of the game keeps a panel.
    // Audit 2026-12-13: not for the P3 battle driver (`st.drv`): it draws the game's own encounter and battle screens through the screen ports, and the
    // panel had covered the monster picture and list since P3; the panel is for the rounds 1-3 replays of old saves (`greet` / `battle`) only
    if (v.mode === 'over' || st.greet || st.battle) this.panel(st, v);
    return true;
  }

  /** the remake's panel in the view window (hyp layout): the end of the game; also what the rounds 1-3 greeting / battle ports wait for (old saves) */
  private panel(st: Mm1State, v: Mm1View) {
    const lines: string[] = [];
    if (v.mode === 'over') lines.push('GAME OVER', '', ...wrap(v.over ?? '', 28));
    else {
      lines.push(v.mode === 'greeting' ? 'ENCOUNTER' : `BATTLE  ${siteText(v.site)}`, '');
      v.monsters.forEach((q, i) => lines.push(`${String.fromCharCode(65 + i)}) LEVEL ${q.level}  HP ${q.hp}${q.cond ? '  C' + q.cond.toString(16).toUpperCase() : ''}`));
      if (!v.monsters.length && v.mode === 'greeting') lines.push('MONSTERS AHEAD');
      lines.push('');
      if (v.mode === 'greeting') lines.push('A ATTACK  R RETREAT', 'B BRIBE   S SURRENDER');
      else lines.push('A F S B R C U D E', 'ESC BACKS OUT');
    }
    const x0 = 8, y0 = 8, w = VIEW.w - 16, h = Math.min(VIEW.h - 16, lines.length * 9 + 8);
    fill(this.rgba, x0, y0, w, h, 0); frame(this.rgba, x0, y0, w, h, 15);
    lines.slice(0, 12).forEach((l, i) => text(this.rgba, st, x0 + 6, y0 + 5 + i * 9, l.slice(0, 26), 15));
  }
}

const siteText = (s?: string) => (s ? s.toUpperCase() : '');
function wrap(s: string, n: number): string[] { const out: string[] = []; let l = ''; for (const w of s.toUpperCase().split(' ')) { if ((l + ' ' + w).trim().length > n) { out.push(l.trim()); l = ''; } l += ' ' + w; } if (l.trim()) out.push(l.trim()); return out; }
function put(buf: Uint8ClampedArray, x: number, y: number, c: number) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = 4 * (y * W + x), rgb = EGA_RGB[c & 15]; buf[i] = rgb[0]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[2]; buf[i + 3] = 255;
}
function fill(buf: Uint8ClampedArray, x: number, y: number, w: number, h: number, c: number) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(buf, x + i, y + j, c); }
function frame(buf: Uint8ClampedArray, x: number, y: number, w: number, h: number, c: number) {
  for (let i = 0; i < w; i++) { put(buf, x + i, y, c); put(buf, x + i, y + h - 1, c); }
  for (let j = 0; j < h; j++) { put(buf, x, y + j, c); put(buf, x + w - 1, y + j, c); }
}
/** the game's EGA text font (`puts`'s narrow font DS:0x4D0C: 8 bytes per glyph, codes 0x20..0x60; lower case is drawn upper case) */
function text(buf: Uint8ClampedArray, st: Mm1State, x: number, y: number, s: string, c: number) {
  for (let k = 0; k < s.length; k++) {
    let ch = s.toUpperCase().charCodeAt(k); if (ch < 0x20 || ch > 0x60) ch = 0x3f;
    for (let r = 0; r < 8; r++) { const b = st.mem.r8(0x4d0c + (ch - 0x20) * 8 + r); for (let i = 0; i < 8; i++) if (b & (0x80 >> i)) put(buf, x + 8 * k + i, y + r, c); }
  }
}
