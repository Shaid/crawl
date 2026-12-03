/**
 * The ending as a screen of the remake (game-rules 24): after FORCEHAMMER (`BcView.won`) the game's victory page, then the epilogue overlay (`ending.ts`) in real time, then the
 * end. DOM-light: it draws into a 2D context the caller owns and takes the mouse buttons from the caller (the original reads only the two mouse buttons, never the keyboard).
 *
 * Victory page: the 11 lines FORCEHAMMER sends to the BCMain port (message 10, S_1 `VICTORY_TEXT`, from the user's `messages.json`); BlackCrypt prints them from text row 8 on its menu
 * screen and waits for a button (+0x1692 LAB_008A, code). Hyp for the look: the menu screen is not ported, the lines are drawn centred in the message font, 9 px apart, on black.
 * The save offer that follows in the game (menu 3, the in-game save slots) is left to the shell's own save slots (open: `bc-remake-ending-save`).
 * End: the overlay returns and BlackCrypt shows its main menu (+0x01D6 LAB_001C, code); the remake shows a black screen and says so in the status line.
 * The epilogue's files (`bcdfu`, `bcdfv`) are fetched from the dev server's `/data/` middleware like the rest of the retail bytes; nothing of the game is in this file.
 */
import { EndingClock, endingFilesOk, type EndingFiles } from './ending';
import { textAt, type MessageText } from './messages';

export type EndingPhase = 'loading' | 'victory' | 'epilogue' | 'over' | 'missing';
export interface EndingScreenOpts {
  fetchBytes(name: 'bcdfu' | 'bcdfv'): Promise<Uint8Array | null>;
  texts: MessageText | null;
  region?: 'PAL' | 'NTSC';
  /** draw one line of the victory page (the message font when the panel art is there); default: canvas text */
  line?(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void;
  status?(text: string): void;
}

export class EndingScreen {
  phase: EndingPhase = 'loading';
  clock: EndingClock | null = null;
  private img: ImageData | null = null;
  private rev = -1;
  private files: EndingFiles | null = null;
  private readonly o: EndingScreenOpts;
  private readonly victoryOff: number;
  constructor(o: EndingScreenOpts, victoryOff: number) {
    this.o = o; this.victoryOff = victoryOff;
    void Promise.all([o.fetchBytes('bcdfu'), o.fetchBytes('bcdfv')]).then(([u, v]) => {
      const f = { bcdfu: u ?? undefined, bcdfv: v ?? undefined };
      if (endingFilesOk(f)) { this.files = f; if (this.phase === 'loading') this.phase = 'victory'; }
      else { this.phase = 'missing'; o.status?.('ending: bcdfu / bcdfv not found or not recognised (the epilogue is read from your own files)'); }
    }).catch(() => { this.phase = 'missing'; });
  }
  /** victory page lines: NUL-ended strings from the offset until an empty one (LAB_008A's loop) */
  lines(): string[] {
    if (!this.o.texts) return [];
    const out: string[] = []; let off = this.victoryOff;
    for (let i = 0; i < 24; i++) { const s = textAt(this.o.texts, off); if (!s) break; out.push(s); off += s.length + 1; }
    return out;
  }
  /** a mouse button went down (true) or up (false) */
  button(down: boolean) {
    if (this.phase === 'victory' && down && this.files) { this.phase = 'epilogue'; this.clock = new EndingClock(this.files, this.o.region ?? 'PAL'); this.o.status?.('the epilogue (bcdfu): a mouse click skips a page'); }
    if (this.clock) this.clock.held = down;
  }
  /** advance by real time and draw (the picture is 320 x 200 at the top of the context) */
  draw(ctx: CanvasRenderingContext2D, dtMs: number) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    if (this.phase === 'epilogue' && this.clock) {
      this.clock.advance(Math.min(dtMs, 1000));
      if (this.clock.done) { this.phase = 'over'; this.o.status?.('the end: the game returns to its main menu (in the remake: back to the launcher)'); }
    }
    if (this.phase !== 'epilogue' || !this.clock) {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      if (this.phase === 'victory') {
        const ls = this.lines();
        ls.forEach((s, i) => { const x = Math.max(0, Math.floor((40 - s.length) / 2)) * 8, y = 8 * 8 + 9 * i - 16; if (this.o.line) this.o.line(ctx, s, x, y); else { ctx.fillStyle = '#ddd'; ctx.font = '8px monospace'; ctx.textBaseline = 'top'; ctx.fillText(s, x, y); } });
      }
      return;
    }
    const p = this.clock.player;
    if (!this.img) this.img = ctx.createImageData(320, 200);
    if (p.rev !== this.rev) { this.rev = p.rev; p.rgba(this.img.data); }
    ctx.putImageData(this.img, 0, 0);
    if (H > 200) { ctx.fillStyle = '#000'; ctx.fillRect(0, 200, W, H - 200); }
  }
}
