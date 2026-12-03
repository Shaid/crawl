/**
 * BlackCrypt's start-up as a screen of the remake (game-rules 31): the intro (bcdfq's entry, `intro.ts`, harness) with the title song (`music.ts`), then BlackCrypt's main
 * menu LAB_001C and everything it reaches (`game-menu.ts` `mainMenu`: load game, create a new party (bcdfp's creation screen, `creation.ts`), the configuration menu
 * `config-menu.ts`, exit), on the menu screen.
 * DOM-light like `ending-view.ts`: it draws into a 2D context the caller owns, takes the mouse buttons and keys from the caller; the caller supplies the shell's save / load
 * and the configuration store and acts on the end (a loaded game: the session now runs it; quit: a black picture).
 *
 * The order is BlackCrypt's: `LAB_0043(bcdfq)` runs the intro to its return (the window's IDCMP flags are cleared meanwhile: presses made during the intro are not queued
 * for the menu), then the flags are set and `LAB_001C` shows menu 1 (BltClear, its lines, the border, the fade in from the menu screen's working palette). Sprite DMA is off
 * during the intro (no mouse pointer): the remake hides the browser's pointer over the picture then.
 * Without the user's bcdfq / bcdfr the intro is skipped (status line); without BlackCrypt there is no menu screen and the caller starts play at once.
 * The files are fetched from the dev server's `/data/` middleware; nothing of the game is in this file.
 */
import { parseIntro, IntroMachine, IntroClock, type IntroExe } from './intro';
import { BcMusic } from './music';
import { GameMenuScreen, type MenuFiles, type GameMenuHooks } from './game-menu-view';
import type { GameMenuTables, FlowEnd } from './game-menu';
import type { MessageText } from './messages';
import type { ShellAudio, StreamHandle } from '../../remake/audio';

export interface IntroFiles { exe: IntroExe; bcdfr: Uint8Array }
let cachedIntro: Promise<IntroFiles | null> | null = null;
/** bcdfq and bcdfr, read once per page load */
export function loadIntroFiles(fetchBytes: (name: string) => Promise<Uint8Array | null>): Promise<IntroFiles | null> {
  cachedIntro ??= Promise.all([fetchBytes('bcdfq'), fetchBytes('bcdfr')]).then(([q, r]) => {
    const exe = q ? parseIntro(q) : null;
    return exe && r ? { exe, bcdfr: r } : null;
  }).catch(() => null);
  return cachedIntro;
}

/** the shipped Configuration.Dat's movement keys (game-rules 17.6) and the remake's defaults for the two other bytes when there is no file at all (hyp) */
export const DEFAULT_CONFIG = [0x4d, 0x4c, 0x4f, 0x4e, 0x46, 0x5f, 0x01, 0x00];
const STORE_KEY = 'Configuration.Dat';
export const cfgHex = (b: Uint8Array) => [...b].map(v => v.toString(16).padStart(2, '0')).join('');
export function cfgFromHex(h: string | null | undefined): Uint8Array | null {
  if (!h || !/^[0-9a-f]{16}$/i.test(h)) return null;
  return Uint8Array.from(h.match(/../g)!.map(x => parseInt(x, 16)));
}
/** the configuration the game runs with: the one the configuration menu saved (the shell's per-title store), else the user's Configuration.Dat, else the defaults */
export function effectiveConfig(store: { get(k: string): string | null } | undefined, file: Uint8Array | null): Uint8Array {
  return cfgFromHex(store?.get(STORE_KEY)) ?? (file && file.length >= 8 ? file.slice(0, 8) : Uint8Array.from(DEFAULT_CONFIG));
}
/** the configuration menu's Configuration.dat for the remake: Write = the shell's per-title store; Read = that, else the user's file (the "disk" holds one of them) */
export function configFile(store: { get(k: string): string | null; set(k: string, v: string): void } | undefined, file: Uint8Array | null) {
  return {
    write: (b: Uint8Array) => { if (!store) return { open: false }; store.set(STORE_KEY, cfgHex(b)); return { open: true }; },
    read: () => { const b = cfgFromHex(store?.get(STORE_KEY)) ?? (file && file.length >= 8 ? file.slice(0, 8) : null); return b ? { open: true, bytes: b } : { open: false }; },
  };
}

export interface FrontOpts {
  menu: MenuFiles; tables: GameMenuTables; texts: MessageText | null;
  /** null = no intro (files missing or not wanted) */
  intro: IntroFiles | null;
  region?: 'PAL' | 'NTSC';
  audio?: ShellAudio | null;
  hooks: GameMenuHooks;
  /** the canvas, to hide the pointer during the intro (sprite DMA off) */
  canvas?: HTMLCanvasElement;
}

export class FrontScreen {
  phase: 'intro' | 'menu' = 'intro';
  intro: IntroClock | null = null;
  menu: GameMenuScreen | null = null;
  music: BcMusic | null = null; private stream: StreamHandle | null = null;
  end: FlowEnd | null = null;
  private img: ImageData | null = null; private rev = -1;
  private readonly o: FrontOpts;
  constructor(o: FrontOpts) {
    this.o = o;
    const hz = o.region === 'NTSC' ? 60 : 50;
    if (o.intro) {
      this.intro = new IntroClock(new IntroMachine(o.intro.exe, o.intro.bcdfr), hz);
      if (o.audio) {
        const m = new BcMusic(o.intro.exe.chip, hz), song = o.intro.exe.song;
        this.intro.onMusic = (op, vb) => m.post(op === 'start' ? { at: vb, op: 'start', off: song } : { at: vb, op });
        this.music = m; this.stream = o.audio.stream(m, { tag: 'bc title music' });
      }
      if (o.canvas) o.canvas.style.cursor = 'none';
    } else this.startMenu();
  }
  private get blankMs() { return this.o.region === 'NTSC' ? 1000 / 60 : 20; }
  private startMenu() {
    this.phase = 'menu';
    if (this.o.canvas) this.o.canvas.style.cursor = '';
    this.menu = new GameMenuScreen(this.o.menu, this.o.tables, this.o.texts, { kind: 'main' }, this.o.hooks, this.blankMs);
  }
  get done() { return !!this.end; }
  /** a mouse button at (x, y) of the picture: the intro samples the left one at its ticks; the menu screen queues them on its port */
  button(down: boolean, x: number, y: number, which: 'left' | 'right') {
    if (this.phase === 'intro') { if (which === 'left') this.intro?.press(down); return; }
    this.menu?.button(down, x, y, which);
  }
  /** a key as an Amiga raw code: the menu screen's port queues it (the configuration menu's key screen and the creation screen read it); the intro does not read keys */
  key(raw: number, down: boolean, qual = 0) { if (this.phase === 'menu') this.menu?.key(raw, down, qual); }
  draw(ctx: CanvasRenderingContext2D, dtMs: number) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    if (this.phase === 'intro' && this.intro) {
      this.intro.advance(dtMs);
      this.music?.syncTo(this.intro.vb);
      const m = this.intro.m;
      if (!this.img) this.img = ctx.createImageData(320, 200);
      if (m.rev !== this.rev) { this.rev = m.rev; m.rgba(this.img.data); }
      ctx.putImageData(this.img, 0, 0);
      if (H > 200) { ctx.fillStyle = '#000'; ctx.fillRect(0, 200, W, H - 200); }
      if (this.intro.done) { this.stopMusic(); this.startMenu(); }
      return;
    }
    if (this.menu) { this.menu.draw(ctx, dtMs); if (this.menu.end) this.end = this.menu.end; }
  }
  private stopMusic() { this.stream?.stop(); this.stream = null; }
  dispose() { this.stopMusic(); if (this.o.canvas) this.o.canvas.style.cursor = ''; }
}
