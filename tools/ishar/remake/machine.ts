/** The VM with its surroundings: memory, the vertical-blank work, input, files and the picture. */
import {
  G, HEAP_BASE, Mem, Vm, VmSignal, fadeStep, runFrame, startMain, type Host, type ScriptFile,
} from '../vm/index.ts';
import { loadHunks } from './image.ts';
import { Screen } from './screen.ts';

export interface StoredScript { isMain: boolean; magic: number; spec?: string; data: string }
export interface Install {
  /** the user's interpreter executable */
  exe: Uint8Array;
  /** scripts unpacked ahead of play (tools/ishar/amigaaga/vm-extract.ts), by upper-case name */
  scripts: Record<string, StoredScript>;
  /** plain data files of the game, by name */
  file(name: string): Uint8Array | undefined;
}
export const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/** `keys` are presses waiting; `held` is the one down now, with the frames it stays down */
export interface Input { x: number; y: number; buttons: number; keys: number[]; held: number; hold: number }
/** frames a press is held: long enough for scripts that poll once a pass */
const HOLD = 4;

// room above the script memory base for what Ishar's main script asks for
const MEMORY = 0x600000;
const baseName = (name: string) => name.replace(/^.*[/\\:]/, '').replace(/\.[^.]*$/, '').toUpperCase();

export class Machine {
  readonly memory = new Uint8Array(MEMORY);
  readonly vm: Vm;
  readonly screen = new Screen();
  readonly input: Input = { x: 160, y: 100, buttons: 0, keys: [], held: 0, hold: 0 };
  /** files the scripts wrote, over the user's own (never written back) */
  readonly files = new Map<string, Uint8Array>();
  /** what the scripts asked for that is not done yet, by name: count */
  readonly missing = new Map<string, number>();
  ticks = 0;
  frames = 0;
  halted: string | null = null;
  private rng: number;
  private open: { name: string; data: Uint8Array; at: number } | null = null;
  private readonly install: Install;

  constructor(install: Install, seed = 1) {
    this.install = install;
    this.rng = seed >>> 0 || 1;
    loadHunks(install.exe, this.memory);
    this.vm = new Vm(new Mem(this.memory), this.host());
    this.boot('MAIN');
  }

  private note(what: string): void { this.missing.set(what, (this.missing.get(what) ?? 0) + 1); }

  private script(name: string): ScriptFile | undefined {
    const s = this.install.scripts[baseName(name)];
    if (!s) return undefined;
    return { isMain: s.isMain, magic: s.magic, spec: s.spec ? fromBase64(s.spec) : undefined, data: fromBase64(s.data) };
  }

  /** the interpreter's start-up: its pointers, the two machine flags its entry code sets, then the main script */
  private boot(main: string): void {
    const r = this.vm.ram;
    r.w32(G.strA, G.str1);
    r.w32(G.strB, G.str2);
    r.w32(G.strC, G.str3);
    r.w32(G.palTargetPtr, G.palTarget);
    r.w32(G.palCurPtr, G.palCur);
    r.w32(G.dirtyListPtr, G.dirtyList);
    r.w32(G.resultPtr, G.results);
    r.w8(G.b4dd, 1);
    r.w8(G.b4df, 1);
    r.w8(G.mouseBusy, 0xff);
    r.w32(G.memEnd, 0);
    const file = this.script(main);
    if (!file) throw new Error(`no script ${main}`);
    startMain(this.vm, file, HEAP_BASE);
    if (r.r32(G.memEnd) > MEMORY) throw new Error('script memory larger than the VM allows');
  }

  private host(): Host {
    const ram = () => this.vm.ram;
    const findFile = (name: string) => {
      const n = name.replace(/^.*[/\\:]/, '').toUpperCase();
      return this.files.get(n) ?? this.install.file(n);
    };
    return {
      blit: elem => this.screen.blit(ram(), elem),
      clearRect: () => {
        const r = ram();
        this.screen.fill(r.r16s(G.rect), r.r16s(G.rect + 2), r.r16s(G.rect + 4), r.r16s(G.rect + 6), 0);
      },
      // one buffer: presenting and copying between the two screens have nothing to do
      presentRect: () => {},
      call: name => {
        const silent = ['frameWait', 'driverPoll', 'copyRect', 'flip', 'waitBeam', 'vsync', 'setPalette', 'scriptLoaded',
          'scriptMoved', 'entityMoved', 'cursorSave', 'cursorErase', 'cursorDraw', 'cursorShape', 'linePalette'];
        if (!silent.includes(name)) this.note(name);
      },
      query: name => {
        switch (name) {
          case 'mouseX': return this.input.x;
          case 'mouseY': return this.input.y;
          case 'mouseButtons': return this.input.buttons;
          // the original reads the keyboard matrix: the character stays as long as the key is down
          case 'inkey': return this.input.held;
          case 'getKey': case 'waitKey': {
            const k = this.input.held || this.input.keys.shift();
            this.input.held = 0;
            // a blocking read with nothing typed: answered with Enter for now
            if (k === undefined) { this.note('blockingKey'); return 13; }
            return k;
          }
          case 'randomSeed': this.rng = (Math.imul(this.rng, 0x41c64e6d) + 12345) >>> 0; return this.rng >>> 16;
          case 'fileExists': return findFile(this.vm.cstring(this.vm.strA)) ? 0 : 1;
          case 'hours': case 'minutes': case 'seconds': return 0;
          default: this.note(name); return 0;
        }
      },
      script: name => this.script(name),
      fileOpen: (name, mode) => {
        const n = name.replace(/^.*[/\\:]/, '').toUpperCase();
        let data = findFile(name);
        if (mode & 0x100) data = new Uint8Array(0);
        if (!data) { if (mode & 0x200) data = new Uint8Array(0); else { this.note(`open ${n}`); return -1; } }
        this.open = { name: n, data: data.slice(), at: 0 };
        return 1;
      },
      fileRead: (_, length) => {
        const f = this.open;
        if (!f) return new Uint8Array(0);
        const out = f.data.slice(f.at, f.at + length);
        f.at += out.length;
        return out;
      },
      fileWrite: (_, data) => {
        const f = this.open;
        if (!f) return;
        const next = new Uint8Array(Math.max(f.data.length, f.at + data.length));
        next.set(f.data);
        next.set(data, f.at);
        f.data = next;
        f.at += data.length;
        this.files.set(f.name, next);
      },
      fileClose: () => { this.open = null; },
      fileSeek: (_, offset) => { if (this.open) this.open.at = offset; },
    };
  }

  /** the mouse, in picture coordinates */
  pointer(x: number, y: number, buttons: number): void {
    const i = this.input;
    i.x = Math.max(0, Math.min(319, Math.round(x)));
    i.y = Math.max(0, Math.min(199, Math.round(y)));
    i.buttons = buttons;
  }

  /** everything outside memory and the picture that a save needs */
  snapshot() {
    const { d5, d6, d7 } = this.vm;
    return { d5, d6, d7, rng: this.rng, ticks: this.ticks, frames: this.frames, halted: this.halted,
      input: { ...this.input, keys: [...this.input.keys] } };
  }
  resume(s: ReturnType<Machine['snapshot']>): void {
    this.vm.d5 = s.d5;
    this.vm.d6 = s.d6;
    this.vm.d7 = s.d7;
    this.rng = s.rng;
    this.ticks = s.ticks;
    this.frames = s.frames;
    this.halted = s.halted;
    Object.assign(this.input, s.input, { keys: [...s.input.keys] });
    this.open = null;
  }

  /** one video frame (1/50 s): the interrupt's work, then a pass of the script loop when its wait is over */
  tick(): void {
    if (this.halted) return;
    const r = this.vm.ram;
    this.ticks++;
    // one frame up between two presses
    const i = this.input;
    if (i.hold > 0) { if (--i.hold === 0) i.held = 0; }
    else if (i.keys.length) { i.held = i.keys.shift()!; i.hold = HOLD; }
    if (r.r8(G.tickCount) < 0xff) r.w8(G.tickCount, r.r8(G.tickCount) + 1);
    this.interrupt();
    if (r.r8(G.tickCount) < r.r8(G.frameTicks)) return;
    try {
      this.frame();
      this.frames++;
    } catch (e) {
      if (e instanceof VmSignal && e.kind === 'restart') { this.boot('MAIN'); return; }
      if (e instanceof VmSignal) { this.halted = e.kind; return; }
      this.halted = `${(e as Error).message} (entity ${this.vm.d5}, code ${this.vm.a3.toString(16)})`;
    }
  }

  /** one pass of the script loop (the comparison tool wraps this) */
  protected frame(): void { runFrame(this.vm); }

  private interrupt(): void {
    const r = this.vm.ram;
    if (r.r8(G.palSpeed) !== 0) {
      r.w8(0xb5f3, r.r8(0xb5f3) - 1);
      if (r.r8(0xb5f3) === 0) {
        r.w8(0xb5f3, r.r8(0xb5f2));
        fadeStep(this.vm);
        r.w8(G.palSpeed, r.r8(G.palSpeed) - 1);
      }
    }
    // the interrupt redraws the pointer and frees the two locks the frame end takes on it
    r.w8(G.mouseBusy, 0xff);
    r.w8(G.mouseLock, 0);
    // the mouse pointer: switched on it is shown from the next frame; a click stays latched for a while
    const state = r.r8s(G.mouseState);
    if (state < 0 || state === 0) return;
    if (state === 2) r.w8(G.mouseState, 1);
    if (this.input.buttons) { r.w8(G.mouseKey, this.input.buttons); r.w8(G.mouseKeyTimer, 0x28); }
    const t = r.r8(G.mouseKeyTimer);
    if (t) {
      r.w8(G.mouseKeyTimer, t - 1);
      if (t === 1) r.w8(G.mouseKey, 0);
    }
  }
}
