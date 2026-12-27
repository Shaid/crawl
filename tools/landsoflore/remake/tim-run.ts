/**
 * The level scripts' timed scripts in the engine (script functions 78 to 80 and 135): the loaded `.TIM` files, their
 * run state (plain data, saved with the game) and what their commands do in the remake. One pass of a script is made
 * each engine tick; the level script waits meanwhile (`engine.ts`).
 */
import { loadTim, newTim, timName, timPass, type TimData, type TimState } from '../tim.ts';

/** the game's ticks (60 a second) that pass in one engine tick of 50 ms */
export const TIM_TICKS = 3;

export interface Picture { name: string; frame: number; x: number; y: number; /** colour 0 lets the view through */ clear: boolean }
/** a part of the scene picture `name` shown at `x`, `y` */
export interface Part { name: string; sx: number; sy: number; x: number; y: number; w: number; h: number }
export interface TimRun {
  /** the scene picture the hidden page (2 or 3) holds, none when it holds the view again; whose palette is in use */
  page: string | null; palette: string | null;
  parts: Part[];
  /** which of the program's three places function 98's button is in */
  label: number | null;
  slots: Record<number, { name: string; t: TimState }>;
  pics: Record<number, Picture>;
  now: number;
  /** DS:4bb4 and DS:4bb2, one for all scripts */
  answered: number; choice: number;
  /** the reader's answer waiting to be taken: a button's number, or 1 for "read on" */
  input: number;
  /** the reader has read on since the last spoken line began: it counts as over */
  said?: boolean;
}
export const emptyTimRun = (): TimRun => ({ page: null, palette: null, parts: [], label: null, slots: {}, pics: {}, now: 0, answered: -1, choice: 0, input: 0 });

/**
 * `1dbc:0004` as the scripts use it (function 55, timed-script action 6): source x, y, target x, y, width, height,
 * source page, target page. The remake keeps no pixels: a copy from the hidden page to the screen shows that part of
 * the scene picture, and one from the saved view (page 6) takes it away again (hyp, not compared as pixels).
 */
export function copyRegion(r: TimRun, a: number[]): void {
  const [sx, sy, x, y, w, h, from, to] = a as [number, number, number, number, number, number, number, number];
  const shown = () => r.parts.filter(p => !(p.x >= x && p.y >= y && p.x + p.w <= x + w && p.y + p.h <= y + h));
  if (from === 6 && (to === 2 || to === 3)) r.page = null;
  else if (from === 6 && to === 0) r.parts = shown();
  else if ((from === 2 || from === 3) && to === 0) r.parts = r.page ? [...shown(), { name: r.page, sx, sy, x, y, w, h }] : shown();
}

export interface TimPorts {
  /** the `.TIM` file of that name, or nothing */
  file(name: string): Uint8Array | undefined;
  say(string: number, args?: number[]): void;
  clearText(): void;
  /** the labels of the answer buttons, by string number */
  buttons(strings: number[]): void;
  buttonCount(): number;
  sound(id: number): void;
  /** actions 11 and 12: a music number's file is loaded; it is played */
  music(id: number, play: boolean): void;
  /** a recorded line, of a script's speaker or (null) the first member; false when that character is not there */
  voice(speaker: number | null, string: number): boolean;
  /** the conversation starts or ends */
  scene(on: boolean): void;
  random(): number;
  /** action 5: which fade of the colours (not shown) */
  fade(what: number): void;
  /** something the remake does not do yet */
  skipped(what: string): void;
  /** action 3: a new item for the pack */
  give(kind: number, flags: number, more: number): void;
  /** action 4: the party moved (0: square) or turned (1) */
  party(what: number, value: number): void;
}

const parsed = new WeakMap<Uint8Array, TimData>();
function data(p: TimPorts, name: string): TimData | null {
  const file = p.file(name);
  if (!file) return null;
  return parsed.get(file) ?? (parsed.set(file, loadTim(file)), parsed.get(file)!);
}

/** an animation in a slot (timed-script command 2, script function 25: both end in `2d5f:0998`) */
export function openPicture(r: TimRun, p: Pick<TimPorts, 'file'>, slot: number, name: string, x: number, y: number, flags: number): void {
  r.pics[slot] = { name, frame: flags & 7 ? 0 : -1, x, y, clear: !!(flags & 4) };
  // an animation that brings colours sets them for the screen (the loader copies them out: code)
  if ((p.file(name)?.[12] ?? 0) & 1) r.palette = name;
}

/** function 78 */
export function timLoad(r: TimRun, p: TimPorts, slot: number, name: string): void {
  if (r.slots[slot]) return;
  const d = data(p, name);
  if (!d) p.skipped(`Timed script ${name} is missing`);
  else r.slots[slot] = { name, t: newTim(d) };
}

/** function 135 (`0fbe:28cc`): the script waits for one of the buttons set up by the level script */
export function timArm(r: TimRun, p: TimPorts, slot: number): void {
  const s = r.slots[slot];
  if (!s) return;
  s.t.procFunc = 0;
  s.t.procParam = p.buttonCount() || 1;
  r.choice = 0;
  r.answered = -1;
}

/** one pass of the script in `slot` (function 79): its answer, and whether it has ended */
export function timStep(r: TimRun, p: TimPorts, slot: number): { ended: boolean; choice: number } {
  const s = r.slots[slot], d = s && data(p, s.name);
  if (!s || !d) return { ended: true, choice: 0 };
  s.t.answered = r.answered;
  if (r.input && s.t.procFunc === -1) r.said = true;
  // a face that talks with no button to press: the program's own way out of its loop is not known for a line that
  // counts one button or none, so here reading on leaves it (the remake's rule, hyp)
  if (r.said && s.t.procFunc === -1) for (const f of s.t.funcs) f.loop = 0;
  s.t.choice = r.choice;
  const ended = timPass(s.t, d, {
    now: () => r.now,
    update: () => {},
    dialogue: () => { const v = r.input; r.input = 0; return v; },
    stopSpeech: () => {},
    // no speech is played: a line counts as being spoken until the reader reads on (ours), and then the program's
    // own rules for a line that has ended apply (a talking face stops, the script goes on)
    speech: true,
    speaking: () => !r.said,
    random: () => p.random(),
    call(name, a) {
      if (name === 'open') openPicture(r, p, a[0]!, `${timName(d, a[1]!).toUpperCase()}.WSA`, a[2]!, a[3]!, a[5]!);
      else if (name === 'frame') { const pic = r.pics[a[0]!]; if (pic) pic.frame = a[1]!; }
      // 'close' frees the animation; what it drew stays on the program's screen until the view is drawn again (hyp:
      // when the level script is done, `engine.ts`)
      else if (name === 'buttons') p.buttons(a.slice(1).filter(v => v !== 0xffff));
      else if (name === 'exec') exec(r, p, a);
    },
  });
  r.answered = s.t.answered;
  r.choice = s.t.choice;
  r.input = 0;
  return { ended, choice: r.choice };
}

/** command 25: the program's table of actions at DS:1e48 */
function exec(r: TimRun, p: TimPorts, a: number[]): void {
  const n = a[0]!;
  if (n === 0 || n === 1) p.scene(n === 0);
  else if (n === 3) p.give(a[1]!, a[2]!, a[3]!);
  else if (n === 4) p.party(a[1]!, a[2]!);
  else if (n === 6) copyRegion(r, a.slice(1, 9).map(v => (v << 16) >> 16));
  else if (n === 7) { if (p.voice((a[1]! << 16) >> 16, a[3]!)) p.say(a[3]!); }   // a character's line, as function 94 has it
  else if (n === 13) { p.voice(null, a[1]!); p.say(a[1]!); }        // a line with its text, as function 122 has it
  else if (n === 10) p.clearText();
  else if (n === 11 || n === 12) p.music(a[1]!, n === 12);
  else if (n === 14) p.sound(a[1]!);
  // 5 fades the colours (its word is kept), 2 does nothing; 8 (view drawn again), 9 (screen upkeep), 15 and 16
  // (a portrait moves or stops) are pictures the remake does not show
  else if (n === 5) p.fade(a[1]!);
  else if (n !== 2 && n !== 8 && n !== 9 && n !== 15 && n !== 16) p.skipped(`Timed-script action ${n} is not ported yet`);
}
