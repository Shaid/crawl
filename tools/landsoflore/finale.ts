/**
 * The closing program (`FINALE.EXE`) as a stream of requests: what it loads, shows, prints, plays and waits for, in the
 * order the program asks for it. Ported from the program and compared with it under Unicorn on made-up files and, by
 * digest, on the user's (`rules_oracle/finale.py`, `__tests__/finale.test.ts`; dosvga/game-rules.md 4.25).
 * Addresses in comments are offsets in the program's load image.
 *
 * It holds no file name, text or table of the program's: those are `FinaleData`, read from the user's executable.
 *
 * The program's clock is an interrupt's; here it moves only where the program waits (`tick`, `delay`).
 *
 * Not ported: the MT-32 start-up (`5af1`, another sound card), a second script the program's code cannot reach, the
 * timed scripts' answer buttons (commands 28 to 30, not used by the closing script) and a champion number above 3.
 */
import { loadTim, timName, type TimData } from './tim';

export type Arg = number | string | number[];
export type Req = [op: string, ...args: Arg[]];
/** the program's requests; a few of them are answered (see `answerOf`) */
export type Run<T = void> = Generator<Req, T, number>;

/** tables and names out of the user's `FINALE.EXE` */
export interface FinaleData {
  /** file names the program names itself */
  files: {
    font: string; texts: string; script: string; score: string; picture: string; palette: string; backdrop: string;
    credits: string; door: string; wsaExt: string; cpsExt: string; pictureExt: string; speech: string;
    /** by champion 0 to 3: the last picture and the line spoken in the script */
    champions: string[]; voices: string[];
    /** the 28 shape files the text scrolls past */
    shapes: string[];
  };
  /** which letter of `speech` is replaced, and with what by champion */
  speechAt: number; speechLetters: number[];
  /** the characters that end a line of the scrolling text */
  lineBreaks: number[];
  /** 24 steps of the figure beside the scrolling text */
  frameShape: number[]; near: [number, number][]; far: [number, number][]; near2: [number, number][]; far2: [number, number][];
  scaleX: number[]; scaleY: number[];
  /** the two 8-entry tables the cross fade is called with */
  blendA: number[]; blendB: number[];
}

export interface FinaleSetup {
  /** 0 to 3, the champion who leads (the game passes it on the command line) */
  champion: number;
  /** the game's difficulty setting; 2 brings one more line */
  difficulty: number;
  /** digital sound is on (DS:23a9): speech plays, and the script's subtitles are not printed */
  digital: boolean;
}

export interface FinaleEnv extends FinaleSetup {
  data: FinaleData;
  /** a file of the three archives or the game's folder, for the ones the program asks about */
  exists(name: string): boolean;
  /** the timed script's file */
  script(name: string): Uint8Array;
  /** the scrolling text's file */
  text(name: string): Uint8Array;
  /** subtitle `n` of the texts file, unpacked */
  string(n: number): Uint8Array;
  /** height in lines of the font now set (DS:2289) */
  fontHeight(): number;
  /** the program's clock (DS:255e) */
  now: number;
}

/** what a request answers with; requests not listed here take no answer */
export const ANSWERED = new Set(['textWidth', 'window', 'openAnim', 'animX', 'animY', 'animW', 'animH',
  'bump', 'bumpRate', 'random', 'key', 'checkKey']);

const s16 = (n: number) => (n << 16) >> 16;
const s8 = (n: number) => (n << 24) >> 24;

interface Slot { anim: number; x: number; y: number; mode: number; flags: number }
interface Anim { handle: number; x: number; y: number; flags: number }
interface Func { ip: number; start: number; next: number; loop: number }

interface State {
  env: FinaleEnv;
  tim: TimData;
  funcs: Func[];
  slots: Slot[];
  anims: Anim[];
  /** DS:6a8: the script has ended */
  done: boolean;
  /** DS:c0, c2, c4, d6: the palette that moves a step at a time */
  bumpRate: number; bumpTick: number; bumpAccum: number; bumpAt: number;
  samples: boolean[];
  /** the function now running (DS:36f0) */
  current: number;
}

const emptySlot = (): Slot => ({ anim: 0, x: 0, y: 0, mode: 0, flags: 0 });
const emptyAnim = (): Anim => ({ handle: 0, x: 0, y: 0, flags: 0 });

/** the whole program after its start-up (`4a9f`), to the key that leaves it */
export function* finale(env: FinaleEnv): Run {
  const f = env.data.files;
  const s: State = {
    env, tim: { code: new Uint16Array(0), text: new Uint8Array(0) }, funcs: [], slots: Array.from({ length: 10 }, emptySlot),
    anims: Array.from({ length: 10 }, emptyAnim), done: false, bumpRate: 0, bumpTick: 0, bumpAccum: 0, bumpAt: 0,
    samples: [], current: 0,
  };
  yield ['sampleBuffers', 0xfa00];
  yield ['font', f.font];
  yield ['clearKeys'];
  yield ['palette', 'black'];
  yield ['clearPage', 0];
  yield ['load', f.texts];
  yield ['setFont', 'intro'];
  yield ['fontColours', 'intro'];
  yield ['shapeBuffer', 10000];
  for (;;) {
    yield ['clearKeys'];
    yield ['palette', 'black'];
    s.done = false;
    load(s, f.script);
    while (!s.done) {
      yield ['longStatus'];
      yield ['tick'];
      env.now++;
      yield* timPass(s);
      if (s.bumpRate && env.now >= s.bumpAt) {
        s.bumpAccum = (s.bumpAccum + s.bumpTick) & 0xffff;
        s.bumpAt = (env.now + (s16(s.bumpAccum) >> 8)) >>> 0;
        s.bumpAccum &= 0xff;
        if (!(yield ['bump', s.bumpRate])) s.bumpRate = 0;
      }
    }
    for (let i = 0; i < 10; i++) {
      const slot = s.slots[i]!;
      if (!slot.anim) continue;
      if (slot.mode) { s.anims[i]!.handle = 0; slot.anim = 0; continue; }
      yield* closeAnim(s, i);
      s.slots[i] = emptySlot();
    }
    yield ['fadeScore'];
    yield ['stopSpeech'];
    yield ['fade', 'black', 30];
    yield* credits(s);
    const picture = f.champions[env.champion];
    if (picture !== undefined) {
      yield ['picture', picture, 3, 3, 'screen'];
      yield ['copyPage', 0, 0, 0, 0, 40, 200, 2, 0];
    }
    if (env.difficulty === 2) yield* print(s, 0x8000, 0, 0xdc);
    yield ['fade', 'screen', 30];
    yield ['clearKeys'];
    if ((yield ['key']) === 0x1b) return;
  }
}

/** `7e22`: the script's functions and names */
function load(s: State, name: string): void {
  s.tim = loadTim(s.env.script(name));
  s.funcs = Array.from({ length: 10 }, (_, i) => ({ ip: 0, start: s.tim.code[i] ?? 0, next: 0, loop: 0 }));
}

/** `80ef`: one pass over the ten functions, as far as their delays allow */
function* timPass(s: State): Run {
  const code = s.tim.code, env = s.env;
  const first = s.funcs[0]!;
  if (!first.ip) { first.ip = first.start; first.next = env.now; }
  for (s.current = 0; s.current < 10; s.current++) {
    const fn = s.funcs[s.current]!;
    while (fn.ip && fn.next <= env.now) {
      const at = fn.ip;
      const r = yield* command(s, s.current, s8(code[at + 2] ?? 0), at + 3);
      let go = true;
      if (r === -3) go = false;                          // answer buttons: not used
      else if (r === -2) go = false;
      else if (r === -1) { s.current = 11; go = false; }
      else if (r === 22) fn.loop = 0;
      // `8099`: on to the next command, its delay counted from this one's time
      if (fn.ip) {
        fn.ip += code[fn.ip] ?? 0;
        fn.next = (fn.next + s16(code[fn.ip + 1] ?? 0)) >>> 0;
      }
      if (!go) break;
    }
  }
}

/** the command table at DS:e80; -2: the function rests until the next pass */
function* command(s: State, n: number, op: number, a: number): Run<number> {
  const code = s.tim.code, env = s.env;
  const fn = s.funcs[n]!;
  const arg = (i: number) => code[a + i] ?? 0;
  const name = (i: number) => timName(s.tim, arg(i));
  switch (op) {
    case 0:                                              // start over
      for (let i = 1; i < 10; i++) s.slots[i] = emptySlot();
      s.funcs[0]!.ip = s.funcs[0]!.start;
      return 1;
    case 1:                                              // this function ends; the first one ends the script
      fn.ip = 0;
      if (n === 0) s.done = true;
      return -2;
    case 2: {                                            // open: slot, name, x, y, mode, flags
      const i = arg(0), slot = s.slots[i];
      if (!slot) return 1;
      slot.x = arg(2); slot.y = arg(3); slot.mode = arg(4); slot.flags = arg(5);
      slot.anim = yield* openAnim(s, i, name(1), s16(slot.x), s16(slot.y), slot.mode, slot.flags);
      return 1;
    }
    case 3: {
      const i = arg(0), slot = s.slots[i];
      if (!slot || !slot.anim) return 0;
      if (slot.mode) { s.anims[i]!.handle = 0; slot.anim = 0; return 1; }
      yield* closeAnim(s, i);
      s.slots[i] = emptySlot();
      return 1;
    }
    case 4: { const g = s.funcs[arg(0)]; if (g) g.ip = g.start; return 1; }
    case 5: { const g = s.funcs[arg(0)]; if (g) g.ip = 0; return 1; }
    case 6: {                                            // a picture of an animation
      const anim = s.anims[arg(0)] ?? emptyAnim();
      yield ['animFrame', anim.handle, arg(1), anim.x, anim.y, anim.flags & 0x4000 ? 2 : 0, anim.flags & 0xf0ff];
      return 1;
    }
    case 7: yield* print(s, arg(0), arg(1), 0xf2); return 1;
    case 8: {                                            // load a sound: name, slot
      const slot = arg(1);
      let file = name(0);
      if (slot === 2) {
        const letter = env.data.speechLetters[env.champion], base = env.data.files.speech;
        file = letter === undefined ? base : base.slice(0, env.data.speechAt) + String.fromCharCode(letter) + base.slice(env.data.speechAt + 1);
      }
      yield* loadSample(s, slot, file);
      return 1;
    }
    case 9: {
      const slot = arg(0);
      if (s.samples[slot]) yield ['freeSample', slot];
      s.samples[slot] = false;
      return 1;
    }
    case 10: {                                           // play: slot, volume in percent
      if (!env.digital) return 1;
      const slot = arg(0), volume = Math.trunc(s16(s16(arg(1)) * 0xff) / 100) & 0xffff;
      if (s.samples[slot]) yield ['playSample', slot, 0xff, volume];
      else yield ['playSound', slot, volume];
      return 1;
    }
    case 11: yield ['stopSample']; return 1;
    case 12: yield ['loadScore', name(0)]; yield ['loadSounds', name(0)]; return 1;
    case 14: yield ['playScore', arg(0)]; return 1;
    case 15: yield ['stopScore']; return 1;
    case 18: yield ['effect', arg(0)]; return 1;
    case 19: yield ['stopEffect']; return 1;
    case 20: fn.loop = fn.ip; return 1;
    case 21: {
      if (!fn.loop) return -2;
      fn.ip = fn.loop;
      if (arg(0)) {
        const roll = (yield ['random']) & 0xffff;
        fn.next = (fn.next + s16(Math.trunc(Math.imul(s16(roll), s16(arg(0))) / 0x8000))) >>> 0;
      }
      return 1;
    }
    case 22: { const g = s.funcs[arg(0)]; if (g) g.loop = 0; return 1; }
    case 23: for (const g of s.funcs) if (g.ip) g.next = env.now; return 1;
    case 25: return yield* custom(s, arg(0), a + 1);
    case 26: { const g = s.funcs[arg(0)]; if (g) { g.ip = g.start; g.next = env.now; } return 1; }
    case 27: { const g = s.funcs[arg(0)]; if (g) { g.ip = 0; g.next = 0; } return 1; }
    default: return 1;
  }
}

/** the program's own functions, the table at DS:efc */
function* custom(s: State, n: number, a: number): Run<number> {
  const code = s.tim.code, env = s.env;
  const arg = (i: number) => code[a + i] ?? 0;
  const name = (i: number) => timName(s.tim, arg(i));
  const bumpTo = function* (target: string, ticks: number): Run {
    const answer = yield ['bumpRate', target, ticks];    // rate in the low word, step in the high one
    s.bumpRate = answer & 0xffff;
    s.bumpTick = answer >>> 16;
    s.bumpAccum = 0;
  };
  switch (n) {
    case 0: yield* bumpTo('screen', arg(0)); return 1;
    case 2: yield ['loadPalette', name(0)]; return 1;
    case 3: yield ['blackScreenPalette']; yield* bumpTo('screen', arg(0)); return 1;
    case 4: {                                            // the screen shrinks over a picture: x, y, percent, mode, name
      const x = s16(arg(0)), y = s16(arg(1)), percent = s16(arg(2)) > 0 ? s16(arg(2)) : 0, mode = arg(3);
      if (mode & 0xf0) { yield ['show', 0, 200, 4, 'held']; return 1; }
      if (mode & 0xf) {
        yield ['copyPage', 0, 0, 0, 0, 40, 200, 0, 6];
        yield ['picture', name(4) + env.data.files.pictureExt, 4, 4, 'screen'];
      }
      const w = Math.trunc(s16(Math.imul(320, percent)) / 100), h = s16(percent << 1);
      yield ['copyPage', 0, 0, 0, 0, 40, 200, 4, 2];
      yield ['scale', 0, 0, s16(x - (w >> 1)), s16(y - (h >> 1)), 320, 200, w, h, 6, 2];
      yield ['show', 0, 200, 2, 'held'];
      return 1;
    }
    case 5: {                                            // cross fade to a picture through a table file: name, table
      yield ['readTable', name(1)];
      yield ['copyPage', 0, 0, 0, 0, 40, 200, 0, 2];
      yield ['picture', name(0) + env.data.files.pictureExt, 7, 5, 'screen'];
      for (let i = 0; i < 3; i++) {
        yield ['blend', env.data.blendB, env.data.blendA, 320, 200, 2];
        yield ['blit', 2, 0, 0, 320, 200];
        for (let t = 0; t < 10; t++) { yield ['tick']; env.now++; }
      }
      yield ['blit', 4, 0, 0, 320, 200];
      return 1;
    }
    case 6: yield ['resident', name(0)]; return 1;
    case 7: yield ['unresident', name(0)]; return 1;
    case 8:
      yield ['picture', name(0), 3, 3, 'work'];
      yield ['fade', 'work', arg(1)];
      return 1;
    case 9: {                                            // a picture through page 2, shown whole
      const anim = s.anims[arg(0)] ?? emptyAnim();
      if (!arg(1)) yield ['copyPage', 0, 0, 0, 0, 40, 200, 0, 2];
      else {
        yield ['animFrame', anim.handle, arg(1), anim.x, anim.y, 2, 0];
        yield ['show', 0, 200, 2, 'buffer7'];
      }
      return 1;
    }
    case 10: {
      const file = env.data.files.voices[env.champion] ?? '';
      yield* loadSample(s, arg(0), file);
      return 1;
    }
    case 11: yield ['fadeScore']; return 1;            // (its test jumps to the next instruction)
    case 12: {                                           // a picture through page 2, only its rectangle shown
      const anim = s.anims[arg(0)] ?? emptyAnim();
      if (arg(1) === 0xffff) { yield ['copyPage', 0, 0, 0, 0, 40, 200, 0, 2]; return 1; }
      yield ['animFrame', anim.handle, arg(1), anim.x, anim.y, 2, 0];
      const h = yield ['animH', anim.handle], w = yield ['animW', anim.handle];
      // (the program asks for the corner twice over, once for each pair)
      const y = yield ['animY', anim.handle], x = yield ['animX', anim.handle];
      const y2 = yield ['animY', anim.handle], x2 = yield ['animX', anim.handle];
      yield ['copyRect', x2, y2, x, y, w, h, 2, 0];
      return 1;
    }
    case 13: if (!env.digital) { yield ['delay', arg(0)]; env.now += arg(0); } return 1;
    case 14: yield* print(s, arg(0), arg(1), arg(2)); return 1;
    default: return 1;
  }
}

function* loadSample(s: State, slot: number, file: string): Run {
  if (s.samples[slot]) yield ['freeSample', slot];
  yield ['loadSample', slot, file];
  s.samples[slot] = true;
}

/** `4e45`: open an animation, or fall back to the still picture of its name; returns the animation's handle */
function* openAnim(s: State, i: number, name: string, x: number, y: number, mode: number, flags: number): Run<number> {
  const env = s.env, f = env.data.files;
  const anim = s.anims[i]!;
  // the handle is left as it was when there is no animation file: the program then goes on with the one before
  anim.x = x & 0xffff; anim.y = y & 0xffff; anim.flags = flags;
  const buffer = mode === 2 || flags & 0x20 ? 1 : 0;
  const how = buffer ? 1 : flags & 0x10 ? 2 : 0;
  const file = name + f.wsaExt;
  if (env.exists(file)) {
    anim.handle = yield ['openAnim', file, i === 1 ? 1 : 0, how, flags & 8 && !buffer ? 1 : 0, buffer];
  }
  const still = function* (): Run {
    const cps = name + f.cpsExt;
    if (!env.exists(cps)) return;
    yield ['picture', cps, 3, 3, 'screen'];
    yield ['copyPage', 0, 0, 0, 0, 40, 200, 2, 0];
  };
  const fadeOut = function* (): Run {
    yield ['fade', 'black', 5];
    yield ['clearPage', 0];
  };
  if (anim.handle) {
    if ((anim.x & 0xffff) === 0xffff) anim.x = Math.trunc((320 - (yield ['animW', anim.handle])) / 2) & 0xffff;
    if ((anim.y & 0xffff) === 0xffff) anim.y = Math.trunc((200 - (yield ['animH', anim.handle])) / 2) & 0xffff;
    if (flags & 2) yield* fadeOut();
    // the first frame is drawn here only with flag 4, over the still picture if there is one
    if (flags & 4) { yield* still(); yield ['animFrame', anim.handle, 0, anim.x, anim.y, 0, 0]; }
    if (flags & 2) yield ['fade', 'screen', 5];
  } else {
    if (flags & 2) yield* fadeOut();
    yield* still();
    if (flags & 2) yield ['fade', 'screen', 5];
    else yield ['palette', 'screen'];
  }
  return anim.handle;
}

function* closeAnim(s: State, i: number): Run {
  const anim = s.anims[i]!;
  if (!anim.handle) return;
  yield ['closeAnim', anim.handle];
  s.anims[i] = emptyAnim();
}

/** `5b88`: a subtitle from the script's text file, at the top of the screen */
function* print(s: State, index: number, keep: number, colour: number): Run {
  const env = s.env;
  if (env.digital && !(index & 0x8000)) return;
  yield ['string', index & 0x7fff];
  const words = env.string(index & 0x7fff);
  const flag = s16(keep);
  // above 0 the top of the screen is put back as it was saved; 0 saves it first, so the next line can take its place
  if (flag > 0) yield ['restoreTop'];
  if (flag === 0xff) return;
  yield ['setFont', 'intro'];
  yield ['fontColours', 'intro'];
  if (flag === 0) yield ['saveTop'];
  let y = 0;
  for (let at = 0; at < words.length && words[at];) {
    let end = at;
    while (end < words.length && words[end] && words[end] !== 13) end++;
    const line = Array.from(words.slice(at, end));
    const width = yield ['textWidth', line];
    yield ['print', line, flag < 0 ? 0 : Math.trunc(s16(320 - width) / 2) & 0xffff, y & 0xffff, colour, 0];
    y += s8(env.fontHeight()) - 4;
    at = words[end] === 13 ? end + 1 : end;
  }
}

/** `6d98`: the scrolling text */
function* credits(s: State): Run {
  const env = s.env, f = env.data.files;
  for (let slot = 0; slot < 0x78; slot++) if (s.samples[slot]) yield ['freeSample', slot];
  s.samples = [];
  yield ['loadScore', f.score];
  yield ['playScore', 4];
  yield ['load', f.palette];
  yield ['fontColours', 'credits'];
  yield ['picture', f.backdrop, 2, 2, 'screen'];
  yield ['lastColourBlack'];
  yield ['fade', 'zero', 30];
  yield ['copyPage', 0, 0, 0, 0, 40, 200, 2, 0];
  yield ['clearKeys'];
  yield ['load', f.credits];
  yield* scroll(s, env.text(f.credits));
  for (let t = 0x78; t; t--) {
    const key = yield ['checkKey'];
    yield ['tick'];
    env.now++;
    if (key) break;
  }
  yield ['fade', 'zero', 30];
  yield ['fadeScore'];
}

interface Line { x: number; y: number; end: number; height: number; text: number[] }

const WINDOW = 2, PAGE = 4, STEP = 5;

/** `6420`: the text runs up the window, past a figure that changes when its 24 steps have gone round */
function* scroll(s: State, text: Uint8Array): Run {
  const env = s.env, d = env.data, shapes = d.files.shapes;
  let at = 0, redraw = true, next = false, counter = 0, file = '', step = 0;
  const lines: Line[] = [];
  const byte = (i: number) => text[i] ?? 0;
  // the window: x in bytes, y, width in bytes, height (the program's window table)
  const win = yield ['window', WINDOW];
  const winX = win & 0xff, winY = (win >>> 8) & 0xff, winW = (win >>> 16) & 0xff, winH = (win >>> 24) & 0xff;
  yield ['clearPage', PAGE];
  yield ['clearPage', 6];
  yield ['shapes', d.files.door];
  const door = function* (page: number, which: number, flags: number, x = 0, y = 0): Run {
    yield ['drawDoor', page, x, y, which, flags];
  };
  const copy = function* (from: number, to: number): Run { yield ['copyPage', 0, 0, 0, 0, 40, 200, from, to]; };
  // twelve of a file's shapes are held: its 0 to 7 and 12 to 15, as figures 0 to 11
  const loadFigure = function* (k: number): Run {
    file = shapes[k] ?? '';
    yield ['shapes', file];
    for (let i = 0; i < 12; i++) yield ['takeShape', i < 8 ? i : i + 4, i];
  };
  yield* door(0, 3, 0x10);
  yield* door(0, 4, 0x11);
  yield* loadFigure(0);
  let count = 1;                                         // which shape file is next: it runs one ahead
  yield ['copyPalette', 0, 88, 40];
  yield ['fade', 'screen', 30];
  for (const file of shapes) yield ['resident', file];
  let wait = env.now;
  yield ['clearKeys'];
  for (;;) {
    while (wait > env.now) { yield ['tick']; env.now++; }
    wait = env.now + STEP;
    while (lines.length < 35 && byte(at)) {
      const prev = lines[lines.length - 1];
      let y = prev ? prev.y + prev.height + (prev.height >> 3) : winH;
      let end = at;
      while (byte(end) && !d.lineBreaks.includes(byte(end))) end++;
      const term = byte(end);
      let start = at;
      const last = end;
      at = term ? end + 1 : end;
      let align = 0;
      const lead = start < last ? byte(start) : 0;
      if (lead === 3 || lead === 4) { align = lead; start++; }
      yield ['setFont', 'credits'];
      const second = start < last ? byte(start) : 0;
      if (second === 1 || second === 2) start++;
      yield ['setFont', 'credits'];
      const height = s8(env.fontHeight());
      const words = Array.from(text.subarray(start, Math.max(start, last)));
      let x = 0;
      if (align === 4) x = (300 - (yield ['textWidth', words])) & 0xffff;
      else if (align !== 3) x = ((((winW << 3) - (yield ['textWidth', words])) & 0xffff) >> 1) + 1;
      if (prev && prev.end === 5) y -= prev.height + (prev.height >> 3);
      lines.push({ x, y: s16(y), end: term, height, text: words });
    }
    if (counter++ % 3 === 0) {
      if (!step && redraw) {
        yield* copy(2, PAGE);
        yield* door(PAGE, 3, 0x10);
        yield* door(PAGE, 4, 0x11);
        counter--;
        redraw = false;
      } else {
        if (!step) yield ['palette', 'screen'];
        yield* copy(2, PAGE);
        const shape = d.frameShape[step] ?? 0;
        const odd = (count - 1) & 1;
        const side = odd ? 4 : 3;
        const [x1, y1] = (odd ? d.near2 : d.near)[step] ?? [0, 0];
        const [x2, y2] = (odd ? d.far2 : d.far)[step] ?? [0, 0];
        yield* door(PAGE, odd ? 3 : 4, 0x10 | (odd ? 0 : 1));
        if (step >= 8) yield* door(PAGE, side, odd ? 1 : 0, x1, y1);
        yield ['drawFigure', PAGE, file, shape, x2, y2, 0x104 | (odd && step >= 20 ? 1 : 0), d.scaleX[step] ?? 0, d.scaleY[step] ?? 0];
        if (step < 8) yield* door(PAGE, side, odd ? 1 : 0, x1, y1);
        redraw = true;
        yield* copy(PAGE, 6);
        step = (step + 1) % 24;
        if (!step) next = true;
      }
    } else yield* copy(6, PAGE);
    for (const line of lines) {
      if (line.y < winH) {
        yield ['logicPage', PAGE];
        yield ['setFont', 'credits'];
        if (line.height !== s8(env.fontHeight())) yield ['setFont', 'credits'];
        yield ['print', line.text, (winX << 3) + line.x, s16(line.y + winY), 0xdc, 0];
        yield ['logicPage', 0];
      }
      line.y = s16(line.y - 1);
    }
    yield ['vsync'];
    yield ['show', winY, winH, PAGE, 'window'];
    if (lines[0] && lines[0].y < -10) lines.shift();
    if (next) {
      count++;
      if (count === 16) count += 2;
      if (count === 6) count += 2;
      count %= 28;
      yield* loadFigure(count);
      yield ['copyPalette', count * 40, 88, 40];
      yield ['palette', 'screen'];
      next = false;
    }
    if (!lines.length || (yield ['checkKey'])) return;
  }
}
