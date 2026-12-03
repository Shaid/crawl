/**
 * The ending as a screen of the remake (game-rules 24 / 26): after FORCEHAMMER (`BcView.won`) the game's warning page and save-slot menu on BlackCrypt's menu screen, then
 * the epilogue overlay (`ending.ts`) in real time, then the end. DOM-light: it draws into a 2D context the caller owns and takes the mouse buttons from the caller.
 *
 * FORCEHAMMER sends three messages to the BCMain port (game-rules 24.1, 26): **10** with the warning page (S_1 `VICTORY_TEXT`, 11 lines; message word 1, so no click prompt),
 * **7** with menu 3 (the save-slot menu), then **9** (the epilogue), whatever the menu answer. BlackCrypt draws the page and the menu on its own screen (`menu-screen.ts`,
 * harness: font, border, fades, click wait from the user's `BlackCrypt`). A slot choice saves the game as it stands (Estoroth gone, stage 5; A4+0x1E88 is set to 3 only
 * after the save): the remake hands that to the shell's save slots (`save`), named after the game's slot letter. Without the executable the page falls back to centred
 * lines on black and the menu is skipped (status line says so).
 * End: the overlay returns and BlackCrypt shows its main menu (+0x01D6 LAB_001C, code); the remake calls `onOver` once (the shell view opens the main menu there, as the
 * start-up does) and draws black until the caller takes the picture.
 * Music (game-rules 30): the overlay's songs A, C, B play through the shell's audio service (`audio`) as the overlay's script starts, fades and stops them (`EndingClock.onMusic`).
 * The files (`BlackCrypt`, `Configuration.Dat`, `bcdfu`, `bcdfv`) are fetched from the dev server's `/data/` middleware like the rest of the retail bytes; nothing of the game is in this file.
 */
import { EndingClock, endingFilesOk, type EndingFiles } from './ending';
import { textAt, type MessageText } from './messages';
import { parseMenuExe, MenuMachine, MenuClock, type MenuExe, type MenuMsg } from './menu-screen';
import { BcMusic, musicFile } from './music';
import type { ShellAudio, StreamHandle } from '../../remake/audio';

export type EndingPhase = 'loading' | 'warning' | 'menu' | 'epilogue' | 'over' | 'missing';
export type EndingFile = 'bcdfu' | 'bcdfv' | 'BlackCrypt' | 'configuration.dat' | 'Configuration.Dat';
export interface EndingScreenOpts {
  fetchBytes(name: EndingFile): Promise<Uint8Array | null>;
  texts: MessageText | null;
  region?: 'PAL' | 'NTSC';
  /** the fallback page's line drawer (no executable): default canvas text */
  line?(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void;
  status?(text: string): void;
  /** the save-slot menu's choice: save the game as it stood at FORCEHAMMER under the game's slot letter; returns a status line (null = no slots here) */
  save?(letter: string): string | null;
  /** the shell's audio service: the epilogue's music (music.ts, the overlay's MED player ported) plays through it as a stream; none = silent */
  audio?: ShellAudio | null;
  /** the epilogue is over (called once): BlackCrypt goes back to its main menu */
  onOver?(): void;
}

/** what FORCEHAMMER does with menu 3's answer (+0x7E5E..+0x7E92, code): with the configuration byte 0 items 1 / 2 save, 3 cancels; with 1 items 1..5 save, 6 cancels */
export function menuSaves(answer: number, cfg: number): boolean {
  if (answer === 3) return cfg === 1;
  if (cfg === 0) return true;
  return answer !== 6 && cfg === 1;
}
/** the slot character written to config word +0x60: (answer << 8) + 0x4000, i.e. 'A' + answer - 1 */
export const slotLetter = (answer: number) => String.fromCharCode(0x40 + answer);

export class EndingScreen {
  phase: EndingPhase = 'loading';
  clock: EndingClock | null = null;
  menuClock: MenuClock | null = null;
  /** the menu's answer and whether a save was made (for the debug hook / tests) */
  answer = 0; saved: string | null = null;
  private img: ImageData | null = null;
  private rev = -1; private erev = -1;
  private files: EndingFiles | null = null;
  private exe: MenuExe | null = null; private cfg = 0; private machine: MenuMachine | null = null;
  private readonly queue: MenuMsg[] = [];
  /** the epilogue's music: the player and its stream (null without audio or a recognised bcdfu) */
  music: BcMusic | null = null; private stream: StreamHandle | null = null;
  private readonly o: EndingScreenOpts;
  private readonly victoryOff: number;
  constructor(o: EndingScreenOpts, victoryOff: number) {
    this.o = o; this.victoryOff = victoryOff;
    void Promise.all([o.fetchBytes('bcdfu'), o.fetchBytes('bcdfv'), o.fetchBytes('BlackCrypt'), o.fetchBytes('configuration.dat').then(c => c ?? o.fetchBytes('Configuration.Dat'))]).then(([u, v, x, c]) => {
      const f = { bcdfu: u ?? undefined, bcdfv: v ?? undefined };
      if (x) this.exe = parseMenuExe(x);
      this.cfg = c && c.length > 6 ? c[6] : 0;
      if (!this.exe) o.status?.('ending: BlackCrypt not found or not recognised: the warning page is drawn plainly and the save menu is skipped');
      if (endingFilesOk(f)) { this.files = f; if (this.phase === 'loading') this.startWarning(); }
      else { this.phase = 'missing'; o.status?.('ending: bcdfu / bcdfv not found or not recognised (the epilogue is read from your own files)'); }
    }).catch(() => { this.phase = 'missing'; });
  }
  private get blankMs() { return this.o.region === 'NTSC' ? 1000 / 60 : 20; }
  /** the page's lines: NUL-ended strings from the offset until an empty one (LAB_008A's loop) */
  lines(): string[] {
    if (!this.o.texts) return [];
    const out: string[] = []; let off = this.victoryOff;
    for (let i = 0; i < 24; i++) { const s = textAt(this.o.texts, off); if (!s) break; out.push(s); off += s.length + 1; }
    return out;
  }
  private startWarning() {
    this.phase = 'warning';
    if (!this.exe) return;
    this.machine = new MenuMachine(this.exe);
    const enc = new TextEncoder();
    this.menuClock = new MenuClock(this.machine, this.machine.page(this.lines().map(s => enc.encode(s)), 1, true), this.queue, this.blankMs);
  }
  private startEpilogue() {
    if (!this.files) return;
    this.phase = 'epilogue'; this.menuClock = null; this.clock = new EndingClock(this.files, this.o.region ?? 'PAL');
    this.startMusic(this.clock);
    this.o.status?.(`${this.saved ? `${this.saved}; ` : ''}the epilogue (bcdfu): a mouse click skips a page`);
  }
  /** the overlay's three songs from the user's bcdfu (game-rules 30): 'm1' / 'm3' / 'm4' start song A / B / C, 'm5' stops, the fade frames lower the track volumes, each at
   *  the vertical blank the overlay's script reaches it; the stream follows the epilogue's clock (`syncTo`) so the crypt's cues stay on the music */
  private startMusic(clock: EndingClock) {
    const mf = this.files && this.o.audio ? musicFile(this.files.bcdfu, 'bcdfu') : null;
    if (!mf || !this.o.audio) return;
    const m = new BcMusic(mf.chip, this.o.region === 'NTSC' ? 60 : 50);
    const song = { m1: mf.songs.A, m3: mf.songs.B, m4: mf.songs.C } as const;
    clock.onMusic = (ev, vb) => {
      if (ev === 'fade') m.post({ at: vb, op: 'fade' });
      else if (ev === 'm5') m.post({ at: vb, op: 'stop' });
      else m.post({ at: vb, op: 'start', off: song[ev] });
    };
    this.music = m;
    this.stream = this.o.audio.stream(m, { tag: 'bc epilogue music' });
  }
  /** stop the music stream (the view is going away) */
  dispose() { this.stream?.stop(); this.stream = null; }
  /** a mouse button went down (true) or up (false) at (x, y) of the 320 x 200 picture */
  button(down: boolean, x = 0, y = 0, which: 'left' | 'right' = 'left') {
    if ((this.phase === 'warning' || this.phase === 'menu') && this.menuClock) { this.menuClock.press({ x, y, code: (which === 'left' ? 0x68 : 0x69) | (down ? 0 : 0x80) }); return; }
    if (this.phase === 'warning' && down && this.files && !this.exe) { this.startEpilogue(); return; }
    if (this.clock) this.clock.held = down;
  }
  private menuStep(dtMs: number) {
    const mc = this.menuClock; if (!mc) return;
    mc.advance(dtMs);
    if (!mc.done) return;
    if (this.phase === 'warning') {
      // message 7, menu 3, on the same screen (the working palette carries over)
      this.phase = 'menu';
      this.menuClock = new MenuClock(this.machine!, this.machine!.menu(3, this.cfg), this.queue, this.blankMs);
      return;
    }
    this.answer = mc.result;
    if (menuSaves(mc.result, this.cfg)) {
      const letter = slotLetter(mc.result);
      this.saved = this.o.save?.(letter) ?? `game ${letter}: no save slots in this front end`;
    }
    this.startEpilogue();   // message 9, whatever the answer
  }
  /** advance by real time (no drawing): the menu screen's waits, the epilogue's clock, the end */
  advance(dtMs: number) {
    if (this.phase === 'warning' || this.phase === 'menu') this.menuStep(dtMs);
    if (this.phase === 'epilogue' && this.clock) {
      this.clock.advance(Math.min(dtMs, 1000));
      this.music?.syncTo(this.clock.frames);
      if (this.clock.done) { this.phase = 'over'; this.dispose(); this.o.status?.('the end: the game returns to its main menu'); this.o.onOver?.(); }
    }
  }
  /** advance by real time and draw (the picture is 320 x 200 at the top of the context) */
  draw(ctx: CanvasRenderingContext2D, dtMs: number) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    this.advance(dtMs);
    if ((this.phase === 'warning' || this.phase === 'menu') && this.machine) {
      if (!this.img) this.img = ctx.createImageData(320, 200);
      if (this.machine.rev !== this.rev) { this.rev = this.machine.rev; this.machine.rgba(this.img.data); }
      ctx.putImageData(this.img, 0, 0);
      if (H > 200) { ctx.fillStyle = '#000'; ctx.fillRect(0, 200, W, H - 200); }
      return;
    }
    if (this.phase !== 'epilogue' || !this.clock) {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      if (this.phase === 'warning') {   // no executable: the plain fallback
        this.lines().forEach((s, i) => { const x = Math.max(0, Math.floor((40 - s.length) / 2)) * 8, y = 8 * (8 + i); if (this.o.line) this.o.line(ctx, s, x, y); else { ctx.fillStyle = '#ddd'; ctx.font = '8px monospace'; ctx.textBaseline = 'top'; ctx.fillText(s, x, y); } });
      }
      return;
    }
    const p = this.clock.player;
    if (!this.img) this.img = ctx.createImageData(320, 200);
    if (p.rev !== this.erev) { this.erev = p.rev; p.rgba(this.img.data); }
    ctx.putImageData(this.img, 0, 0);
    if (H > 200) { ctx.fillStyle = '#000'; ctx.fillRect(0, 200, W, H - 200); }
  }
}
