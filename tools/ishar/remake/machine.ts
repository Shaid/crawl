/** The VM with its surroundings: memory, the vertical-blank work, input, files and the picture. */
import {
  G, HEAP_BASE, Mem, Vm, VmSignal, fadeStep, runFrame, startMain, type Host, type ScriptFile,
} from '../vm/index.ts';
import { loadHunks } from './image.ts';
import { passBlanks } from './pacing.ts';
import { NOISE, PER_FRAME, Paula, SQUARE } from './paula.ts';
import {
  effectsBlank, initChannels, musicBlank, musicFade, musicStart, musicTempo, musicVolume, sampleInterrupt,
  startBlank, startSample, stopSamples, type Chip,
} from '../vm/sound.ts';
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

/**
 * The keyboard and mouse as the interpreter sees them. A character key is the value its routine returns (the printed
 * character, or its codes for the other keys); `down` lists the keys held, newest last. `pressed` are presses no
 * blocking read has taken yet; `taps` are key strokes given without a release. `click` keeps buttons pressed and
 * released between two frames until a frame has seen them.
 */
export interface Input {
  x: number; y: number; buttons: number; click: number;
  down: { key: number; age: number; released: boolean }[]; pressed: number[]; taps: number[]; shift: number;
}
/** frames a key stays down at least, so that a script polling once a pass sees a short stroke */
const HOLD = 4;
const freshInput = (): Input => ({ x: 160, y: 100, buttons: 0, click: 0, down: [], pressed: [], taps: [], shift: 0 });
/**
 * A pass that cannot finish yet: a blocking read with nothing typed (`forKey`), or a script that spins on the
 * keyboard or mouse until they change (the original's loops do, its input moving under them).
 */
class NeedInput extends Error {
  readonly forKey: boolean;
  constructor(forKey: boolean) { super('waiting for input'); this.forKey = forKey; }
}
/** input reads in one pass before it is taken to be a wait */
const SPIN = 400;

// room above the script memory base for what Ishar's main script asks for
const MEMORY = 0x600000;
const baseName = (name: string) => name.replace(/^.*[/\\:]/, '').replace(/\.[^.]*$/, '').toUpperCase();

export class Machine {
  readonly memory = new Uint8Array(MEMORY);
  readonly vm: Vm;
  readonly screen = new Screen();
  readonly input: Input = freshInput();
  /** the pass is waiting for input: what it had drawn, and every input answer it has been given so far */
  waiting: { pixels: Uint8Array; palette: Uint8Array; answers: number[]; forKey: boolean; seen: string } | null = null;
  private answers: number[] = [];
  /** the sound chip; frames of output are kept only while somebody listens */
  readonly paula: Paula;
  listening = false;
  readonly heard: [Float32Array, Float32Array][] = [];
  /** register writes of the running pass: they reach the chip when the pass is over, and not if it is undone */
  private asked: Parameters<Chip['write']>[] = [];
  /** model the time the original's processor and blitter take; off for tools that count frames */
  pacing = false;
  /** the first tick at which the next pass may run */
  private busyUntil = 0;
  private at = 0;
  private fresh = 0;
  private presses: number[] = [];
  /** counts changes to `files` */
  disk = 0;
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
    // the start-up code loads 2000 bytes of BLANC.SND as the noise waveform, and builds a two-byte square
    const noise = install.file('blanc.snd')?.subarray(0, 2000) ?? new Uint8Array(2000);
    this.paula = new Paula(a => {
      if (a >= NOISE) return noise[a - NOISE] ?? 0;
      if (a >= SQUARE) return (a - SQUARE) & 1 ? 0xb0 : 0x50;
      return this.memory[a] ?? 0;
    }, c => sampleInterrupt(this.vm.ram, this.paula, c));
    this.boot('MAIN');
  }

  private note(what: string): void { this.missing.set(what, (this.missing.get(what) ?? 0) + 1); }

  /** an input answer: the recorded one while a pass is played again, else the live one */
  private read(live: () => number): number {
    if (this.at < this.answers.length) return this.answers[this.at++]!;
    if (++this.fresh > SPIN) throw new NeedInput(false);
    const v = live();
    this.answers.push(v);
    this.at++;
    return v;
  }
  private inputSeen(): string {
    const i = this.input;
    return `${i.down.at(-1)?.key ?? 0},${i.buttons | i.click},${i.x},${i.y},${i.shift}`;
  }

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
    // the start-up code's sound set-up: the four effect channels and the two waveforms it builds
    initChannels(r);
    r.w32(0x366a, SQUARE);
    r.w32(0x366e, NOISE);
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
      call: (name, ...args) => {
        if (this.soundCall(name, args)) return;
        if (name === 'fileDelete') {
          if (this.files.delete(this.vm.cstring(args[0]!).replace(/^.*[/\\:]/, '').toUpperCase())) this.disk++;
          return;
        }
        const silent = ['frameWait', 'driverPoll', 'copyRect', 'flip', 'waitBeam', 'vsync', 'setPalette', 'scriptLoaded',
          'scriptMoved', 'entityMoved', 'cursorSave', 'cursorErase', 'cursorDraw', 'cursorShape', 'linePalette'];
        if (!silent.includes(name)) this.note(name);
      },
      query: name => {
        const i = this.input;
        switch (name) {
          case 'mouseX': return this.read(() => i.x);
          case 'mouseY': return this.read(() => i.y);
          case 'mouseButtons': return this.read(() => i.buttons | i.click);
          // the original reads the keyboard matrix: the newest key still held
          case 'inkey': return this.read(() => i.down.at(-1)?.key ?? 0);
          case 'shiftKey': return this.read(() => i.shift);
          case 'joy': case 'joyKey': return 0;   // no joystick in port
          case 'drive': return 0;                  // one drive, the current one
          // routine 0x2CE0: free bytes of the disk / 1000 - 2; the emulated disk is an 880 KB floppy
          case 'driveFree': {
            let used = 0;
            for (const data of this.files.values()) used += data.length;
            return Math.max(0, Math.floor(Math.max(0, 901120 - used) / 1000) - 2);
          }
          // a blocking read: the original waits for a key to go down and come up again
          case 'getKey': case 'waitKey':
            return this.read(() => {
              const k = this.presses.shift();
              if (k === undefined) throw new NeedInput(true);
              return k;
            });
          case 'randomSeed': this.rng = (Math.imul(this.rng, 0x41c64e6d) + 12345) >>> 0; return this.rng >>> 16;
          case 'fileExists': return findFile(this.vm.cstring(this.vm.strA)) ? 0 : 1;
          case 'hours': case 'minutes': case 'seconds': return 0;
          default: this.note(name); return 0;
        }
      },
      script: name => this.script(name),
      fileOpen: (name, create) => {
        const n = name.replace(/^.*[/\\:]/, '').toUpperCase();
        let data = create ? new Uint8Array(0) : findFile(name);
        if (!data) { this.note(`open ${n}`); return -1; }
        if (create) { this.files.set(n, data); this.disk++; }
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
        this.disk++;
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
    i.click |= buttons & ~i.buttons;
    i.buttons = buttons;
  }
  keyDown(key: number): void {
    const i = this.input;
    i.down = i.down.filter(d => d.key !== key);
    i.down.push({ key, age: 0, released: false });
    i.pressed.push(key);
    if (i.pressed.length > 32) i.pressed.shift();
  }
  keyUp(key: number): void {
    for (const d of this.input.down) if (d.key === key) d.released = true;
  }
  /** a whole key stroke */
  tap(key: number): void { this.input.taps.push(key); }

  /** the file the scripts have open, for tools */
  openFile() { return this.open; }

  /** everything outside memory and the picture that a save needs */
  snapshot() {
    const { d5, d6, d7 } = this.vm;
    return { d5, d6, d7, rng: this.rng, ticks: this.ticks, frames: this.frames, halted: this.halted,
      input: structuredClone(this.input), busyUntil: this.busyUntil, sound: this.paula.snapshot(),
      open: this.open ? { name: this.open.name, at: this.open.at, data: [...this.open.data] } : null };
  }
  resume(s: ReturnType<Machine['snapshot']>): void {
    this.vm.d5 = s.d5;
    this.vm.d6 = s.d6;
    this.vm.d7 = s.d7;
    this.rng = s.rng;
    this.ticks = s.ticks;
    this.frames = s.frames;
    this.halted = s.halted;
    Object.assign(this.input, structuredClone(s.input));
    this.busyUntil = s.busyUntil ?? 0;
    if (s.sound) this.paula.restore(s.sound);
    this.open = s.open ? { name: s.open.name, at: s.open.at, data: Uint8Array.from(s.open.data) } : null;
    this.waiting = null;
  }

  /** the keys held now: strokes start one at a time, a key up between two, and short ones last `HOLD` frames */
  private keyboard(): void {
    const i = this.input;
    for (const d of i.down) d.age++;
    i.down = i.down.filter(d => !d.released || d.age <= HOLD);
    if (!i.down.length && i.taps.length) {
      const k = i.taps.shift()!;
      this.keyDown(k);
      this.keyUp(k);
    }
  }

  /** one video frame (1/50 s): the interrupt's work, then a pass of the script loop when its wait is over */
  tick(): void {
    if (this.halted) return;
    const r = this.vm.ram;
    this.ticks++;
    this.keyboard();
    if (r.r8(G.tickCount) < 0xff) r.w8(G.tickCount, r.r8(G.tickCount) + 1);
    this.interrupt();
    if (this.waiting) {
      // go on only when there is something new to give
      if (this.waiting.forKey ? !this.input.pressed.length : this.waiting.seen === this.inputSeen()) return;
    } else if (r.r8(G.tickCount) < r.r8(G.frameTicks) || (this.pacing && this.ticks < this.busyUntil)) return;
    const executed = this.vm.executed, { slots, instructions } = this.screen.work;
    this.pass();
    this.busyUntil = this.ticks + passBlanks(this.vm.executed - executed,
      { slots: this.screen.work.slots - slots, instructions: this.screen.work.instructions - instructions });
    this.input.click = 0;
  }

  /**
   * One pass of the script loop. A pass that has to wait for input is undone, and played again from the same state
   * once there is more, with the input it has already had answered as before.
   */
  private pass(): void {
    const mem = this.vm.ram.store as Mem;
    const before = {
      pixels: this.screen.pixels.slice(), d5: this.vm.d5, d6: this.vm.d6, d7: this.vm.d7, rng: this.rng, disk: this.disk,
      files: new Map(this.files), open: this.open ? { ...this.open } : null,
    };
    this.answers = this.waiting?.answers ?? [];
    this.at = 0;
    this.fresh = 0;
    // keys pressed before a blocking read started do not count
    this.presses = this.waiting ? this.input.pressed : [];
    this.input.pressed = [];
    mem.journal = [];
    this.asked = [];
    try {
      this.frame();
      this.frames++;
      mem.journal = null;
      this.waiting = null;
      for (const w of this.asked) this.paula.write(...w);
    } catch (e) {
      if (e instanceof NeedInput) {
        const palette = mem.bytes.slice(G.palCur, G.palCur + 1024), pixels = this.screen.pixels.slice();
        mem.rollback();
        this.screen.pixels.set(before.pixels);
        Object.assign(this.vm, { d5: before.d5, d6: before.d6, d7: before.d7 });
        this.rng = before.rng;
        this.disk = before.disk;
        this.files.clear();
        for (const [k, v] of before.files) this.files.set(k, v);
        this.open = before.open;
        this.waiting = { pixels, palette, answers: this.answers, forKey: e.forKey, seen: this.inputSeen() };
        return;
      }
      mem.journal = null;
      if (e instanceof VmSignal && e.kind === 'restart') { this.boot('MAIN'); return; }
      if (e instanceof VmSignal) { this.halted = e.kind; return; }
      this.halted = `${(e as Error).message} (entity ${this.vm.d5}, code ${this.vm.a3.toString(16)})`;
    }
  }

  /** the picture to show, with the palette of the moment it was drawn */
  rgba(): Uint8ClampedArray {
    return this.waiting
      ? this.screen.rgba(this.vm.ram, this.waiting)
      : this.screen.rgba(this.vm.ram);
  }

  /** wraps each pass of the script loop, for the comparison tool */
  around: ((pass: () => void) => void) | null = null;
  private frame(): void {
    if (this.around) this.around(() => runFrame(this.vm));
    else runFrame(this.vm);
  }

  /**
   * The driver routine a host call of the interpreter runs ('sound' needs none, the blank does its work); false if the
   * call is not about sound. Its memory writes are the pass's own; its register writes wait for the pass to end.
   */
  private soundCall(name: string, args: number[]): boolean {
    const r = this.vm.ram, chip: Chip = { write: (...w) => { this.asked.push(w); } };
    switch (name) {
      case 'sound': return true;
      case 'sample': startSample(r, chip, args[0]!); return true;
      case 'stopSound': stopSamples(r, chip); return true;
      case 'music': musicStart(r, chip); return true;
      case 'musicFade': musicFade(r, chip); return true;
      case 'musicVolume': musicVolume(r); return true;
      case 'musicTempo': musicTempo(r); return true;
      default: return false;
    }
  }

  /** the blank's sound work and one frame of the chip */
  private sound(): void {
    const r = this.vm.ram;
    effectsBlank(r, this.paula);
    startBlank(r, this.paula);
    musicBlank(r, this.paula);
    const left = new Float32Array(PER_FRAME), right = new Float32Array(PER_FRAME);
    this.paula.frame(left, right);
    if (!this.listening) return;
    this.heard.push([left, right]);
    if (this.heard.length > 25) this.heard.shift();
  }

  private interrupt(): void {
    const r = this.vm.ram;
    if (r.r8(G.palSpeed) !== 0) {
      r.w8(G.palCountdown, r.r8(G.palCountdown) - 1);
      if (r.r8(G.palCountdown) === 0) {
        r.w8(G.palCountdown, r.r8(G.palPeriod));
        fadeStep(this.vm);
        r.w8(G.palSpeed, r.r8(G.palSpeed) - 1);
      }
    }
    this.sound();
    // the mouse pointer (the interpreter's vertical blank routine at 0xADE6); its two locks are free between passes
    r.w8(G.mouseBusy, 0xff);
    const state = r.r8s(G.mouseState);
    if (state < 0) return;
    if (state === 0) {
      r.w8(G.mouseState, 0xff);
      r.w32(G.mouseLast, 0xffffffff);
      r.w8(G.mouseLock, 0);
      return;
    }
    const buttons = this.input.buttons | this.input.click;
    if (buttons) { r.w8(G.mouseKey, buttons); r.w8(G.mouseKeyTimer, 0x28); }
    const t = r.r8(G.mouseKeyTimer);
    if (t) {
      r.w8(G.mouseKeyTimer, t - 1);
      if (t === 1) r.w8(G.mouseKey, 0);
    }
    const at = this.input.x * 0x10000 + this.input.y;
    if (r.r8(G.mouseLock) !== 0 || at !== r.r32(G.mouseLast)) {
      r.w32(G.mouseLast, at);
      r.w8(G.mouseState, 1);
    }
    r.w8(G.mouseLock, 0);
  }
}
