/**
 * The game menu as a screen of the remake (game-rules 28): BlackCrypt's menu screen (`menu-screen.ts`, harness) driven by the game function's menu loop (`game-menu.ts`,
 * code), in real time. DOM-light like `ending-view.ts`: it draws into a 2D context the caller owns and takes the mouse buttons from the caller; the caller supplies the
 * shell's save / load and acts on the end (play on, a loaded game, quit, new party).
 * Two modes: `menu` (the main loop returned with A4+0x1E88 = 1 or 2) and `intro` (a freshly loaded game: its page and Delay, then play).
 * The executable, its configuration byte and the page texts are the user's (fetched from the dev server's `/data/`, `rules-tables.json`, `messages.json`).
 */
import { parseMenuExe, MenuMachine, type MenuExe, type MenuMsg, type MenuYield } from './menu-screen';
import { FlowClock, gameFunction, introFlow, mainMenu, type FlowEnd, type FlowState, type GameMenuTables, type LoadIntro, type MainMenuExtras } from './game-menu';
import { ConfigMenu, type CfgAnswer, type ConfigDef } from './config-menu';
import { textAt, type MessageText } from './messages';
import { parseCreation, CreationMachine, creationFlow, type CreationExe } from './creation';
import type { CharDraft } from './chargen';

/** `creation`: bcdfp's creation screen (the user's bcdfp and bcdfo); absent = the default party is saved */
export interface MenuFiles { exe: MenuExe; cfg: number; creation?: CreationExe | null }
let cached: Promise<MenuFiles | null> | null = null;
/** BlackCrypt, Configuration.Dat byte 6 (0 floppy, 1 hard disk) and bcdfp / bcdfo (the creation screen), read once per page load */
export function loadMenuFiles(fetchBytes: (name: string) => Promise<Uint8Array | null>): Promise<MenuFiles | null> {
  cached ??= Promise.all([fetchBytes('BlackCrypt'), fetchBytes('configuration.dat').then(c => c ?? fetchBytes('Configuration.Dat')), fetchBytes('bcdfp'), fetchBytes('bcdfo')]).then(([x, c, p, o]) => {
    const exe = x ? parseMenuExe(x) : null;
    return exe ? { exe, cfg: c && c.length > 6 ? c[6] : 0, creation: p && o ? parseCreation(p, o) : null } : null;
  }).catch(() => null);
  return cached;
}

/** a page's lines: NUL-ended strings from an S_1 offset until an empty one (LAB_008A's loop), as bytes */
export function pageLines(texts: MessageText | null, off: number): Uint8Array[] {
  if (!texts) return [];
  const out: Uint8Array[] = []; const enc = new TextEncoder();
  for (let i = 0, o = off; i < 24; i++) { const s = textAt(texts, o); if (!s) break; out.push(enc.encode(s)); o += s.length + 1; }
  return out;
}

export interface GameMenuHooks {
  /** load the shell slot of `letter`; 0 = loaded (the session now runs it), 1 = could not */
  load(letter: string, page: number, delay: number, work: Uint16Array, st: FlowState): Promise<number>;
  /** save the running game (`fresh`: a new game with `party`, the one the creation screen returned (absent: the default party)) as the shell slot of `letter`; 0 = saved */
  save(letter: string, fresh?: boolean, party?: CharDraft[]): number;
  status(text: string): void;
  /** the configuration menu (main menu item 3): its strings, the running 8 configuration bytes (changed in place) and the Configuration.dat Write / Read */
  config?: { def: ConfigDef; bytes: Uint8Array; write(b: Uint8Array): CfgAnswer; read(): CfgAnswer };
  /** the note when the creation screen cannot be shown (bcdfp / bcdfo missing: the default party is saved) */
  creation?: string;
}
/** `menu`: the game menu (A4+0x1E88 = 1) or the party-dead menus (2); `intro`: a freshly loaded game's page and Delay; `main`: BlackCrypt's main menu (start-up, after the intro) */
export type GameMenuMode = { kind: 'menu'; exit: 1 | 2; eb0: number } | { kind: 'intro'; intro: LoadIntro } | { kind: 'main' };

export class GameMenuScreen {
  readonly machine: MenuMachine;
  readonly flow: FlowState;
  private readonly clock: FlowClock<FlowEnd | void>;
  private readonly queue: MenuMsg[] = [];
  private img: ImageData | null = null; private rev = -1;
  /** bcdfp's creation screen while it runs (it owns the picture then), and the vertical blanks its copper effect has seen */
  creation: CreationMachine | null = null; private blankAcc = 0; private crev = -1; private readonly blankMs: number;
  /** set when the flow has ended: what the caller does next */
  end: FlowEnd | null = null;
  constructor(files: MenuFiles, tables: GameMenuTables, texts: MessageText | null, mode: GameMenuMode, hooks: GameMenuHooks, blankMs = 20) {
    this.machine = new MenuMachine(files.exe); this.blankMs = blankMs;
    for (let i = 0; i < 32; i++) this.machine.shown[i] = 0;
    const lines = (off: number) => pageLines(texts, off);
    if (mode.kind === 'intro') {
      this.machine.work.set(mode.intro.work);
      this.flow = { eb0: mode.intro.eb0 };
      this.clock = new FlowClock<FlowEnd | void>(introFlow(this.machine, lines(mode.intro.page), mode.intro.delay), this.queue, blankMs,
        { load: async () => 1, save: () => 1 });
    } else {
      this.flow = { eb0: mode.kind === 'menu' ? mode.eb0 : 0 };
      const cfg = hooks.config, machine = this.machine;
      const cx = files.creation ?? null, showing = (m: CreationMachine | null) => { this.creation = m; };
      const extras: MainMenuExtras = {
        creation: hooks.creation, config: cfg ? function* () { yield* new ConfigMenu(machine, cfg.def, cfg.bytes).run(); } : undefined,
        create: cx ? function* () {
          const m = new CreationMachine(cx); showing(m);
          try { return (yield* (creationFlow(m) as Generator<MenuYield, CharDraft[], unknown>)) as CharDraft[]; } finally { showing(null); }
        } : undefined,
      };
      const gen = mode.kind === 'menu' ? gameFunction(machine, files.cfg, tables, lines, this.flow, mode.exit, extras) : mainMenu(machine, files.cfg, tables, lines, this.flow, extras);
      this.clock = new FlowClock<FlowEnd | void>(gen, this.queue, blankMs, {
        load: (letter, page, delay) => hooks.load(letter, page, delay, this.machine.work.slice(), this.flow),
        save: (letter, fresh, party) => hooks.save(letter, fresh, party),
        note: hooks.status,
        cfgWrite: cfg ? b => cfg.write(b) : undefined,
        cfgRead: cfg ? () => cfg.read() : undefined,
      });
    }
  }
  get done() { return this.clock.done; }
  /** a mouse button at (x, y) of the 320 x 200 picture (IDCMP MOUSEBUTTONS: 0x68 left press, 0x69 right press, | 0x80 release) */
  button(down: boolean, x: number, y: number, which: 'left' | 'right') { if (!this.clock.done) this.clock.press({ x, y, code: (which === 'left' ? 0x68 : 0x69) | (down ? 0 : 0x80) }); }
  /** a key (Amiga raw code) went down / up: IDCMP RAWKEY, queued like the buttons (the configuration menu's key screen and the creation screen read it); `qual` = the
   *  qualifier the creation screen tests (bit 0 / 1 = a shift key; the remake sets bit 0 for either shift, hyp) */
  key(raw: number, down: boolean, qual = 0) { if (!this.clock.done) this.clock.press({ x: 0, y: 0, code: (raw & 0x7f) | (down ? 0 : 0x80), cls: 0x400, qual }); }
  draw(ctx: CanvasRenderingContext2D, dtMs: number) {
    if (!this.clock.done) { this.clock.advance(dtMs); if (this.clock.done) this.end = (this.clock.result as FlowEnd | undefined) ?? { kind: 'play' }; }
    if (!this.img) this.img = ctx.createImageData(320, 200);
    const cm = this.creation;
    if (cm) {
      // the creation screen's vertical blank runs on its own (the copper effect: the band, the cursor's blink), whatever the routines wait for
      this.blankAcc += Math.min(dtMs, 500); while (this.blankAcc >= this.blankMs) { this.blankAcc -= this.blankMs; cm.vblank(); }
      if (cm.rev !== this.crev) { this.crev = cm.rev; this.rev = -1; cm.rgba(this.img.data); }
    } else if (this.machine.rev !== this.rev) { this.crev = -1; this.rev = this.machine.rev; this.machine.rgba(this.img.data); }
    ctx.putImageData(this.img, 0, 0);
    const W = ctx.canvas.width, H = ctx.canvas.height;
    if (H > 200) { ctx.fillStyle = '#000'; ctx.fillRect(0, 200, W, H - 200); }
  }
}
