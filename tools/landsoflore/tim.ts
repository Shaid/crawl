/**
 * The program's timed scripts (`.TIM`): the loop `0638:01e5` and the commands of its table at DS:1dcc (segment 057f),
 * ported from the program and checked against it on made-up scripts (`__tests__/tim.test.ts`). A script has ten
 * functions that run side by side, each command with a delay in the game's ticks; what a command does outside the
 * script (a picture, a sound, a line, the answer buttons) is a call to the host.
 *
 * Not ported: what hangs on speech playing (the port has none), and command numbers from 30 up.
 */

export interface TimData { /** the AVTL chunk as words: ten function starts, then the commands */ code: Uint16Array; /** the TEXT chunk: names */ text: Uint8Array }

export function loadTim(file: Uint8Array): TimData {
  const chunk = (name: string): Uint8Array => {
    for (let at = 12; at + 8 <= file.length;) {
      const size = ((file[at + 4]! << 24) | (file[at + 5]! << 16) | (file[at + 6]! << 8) | file[at + 7]!) >>> 0;
      if (String.fromCharCode(...file.subarray(at, at + 4)) === name) return file.subarray(at + 8, at + 8 + size);
      at += 8 + size + (size & 1);
    }
    return new Uint8Array(0);
  };
  const a = chunk('AVTL');
  return { code: Uint16Array.from({ length: a.length >> 1 }, (_, i) => a[2 * i]! | (a[2 * i + 1]! << 8)), text: chunk('TEXT').slice() };
}

/** name `n` of the TEXT chunk: a table of word offsets, then 0-ended names */
export function timName(t: TimData, n: number): string {
  let out = '';
  for (let at = (t.text[2 * n] ?? 0) | ((t.text[2 * n + 1] ?? 0) << 8); t.text[at]; at++) out += String.fromCharCode(t.text[at]!);
  return out;
}

export interface TimFunc { /** word index of the next command; 0: not running */ ip: number; start: number; loop: number; next: number; last: number }
export interface TimState {
  funcs: TimFunc[];
  /** the function that set up answer buttons (-1: none), and how many */
  procFunc: number; procParam: number;
  /** DS:4bb4 (the function whose buttons were answered, -1) and DS:4bb2 (the button chosen, 0) */
  answered: number; choice: number;
  /** the function whose command waits for the reader (-1: none) */
  blocked: number;
}

export interface TimHost {
  /** the game's clock (DS:384c) */
  now(): number;
  /** `0845:093a`, the program's update between commands */
  update(): void;
  /** `13e8:06a1`: the button chosen, or 0 */
  dialogue(): number;
  /** DS:81ff: speech is switched on */
  speech?: boolean;
  /** 154c:0136: is a line still being spoken (left out: never) */
  speaking?(): boolean;
  /** `154c:000f`, after an answer */
  stopSpeech(): void;
  /** the program's `rand`, 0 to 0x7fff */
  random(): number;
  /** a command's effect outside the script: `name` is the command, `args` the words it hands on */
  call(name: string, args: number[]): void;
}

export const newTim = (d: TimData): TimState => ({
  funcs: Array.from({ length: 10 }, (_, i) => ({ ip: 0, start: i ? 0 : d.code[0] ?? 0, loop: 0, next: 0, last: 0 })),
  procFunc: -1, procParam: 0, answered: -1, choice: 0, blocked: -1,
});

const s16 = (n: number) => (n << 16) >> 16;
const AGAIN = -2, ABORT = -1, BUTTONS = -3, BLOCKED = -99;

/** `057f:07aa`: the answered function runs on to its "back to the loop start" command (or its end) */
function skipLoop(t: TimState, d: TimData, h: TimHost): void {
  const f = t.funcs[t.answered];
  if (!f || !f.ip) return;
  while (f.ip < d.code.length) {
    const op = d.code[f.ip + 2]! & 0xff;
    // at the script's end command the program writes a length into it (of no effect: the script stops there)
    if (op === 21 || op === 1 || !d.code[f.ip]) break;
    f.ip += d.code[f.ip]!;
  }
  f.next = h.now();
}

/** command 28, and what runs while buttons are up: `057f:0730` */
function dialogue(t: TimState, d: TimData, h: TimHost): number {
  const chosen = h.dialogue();
  if (!chosen || !t.procParam) return chosen;
  h.stopSpeech();
  const f = t.funcs[t.procFunc];
  if (f) f.loop = 0;
  t.answered = t.procFunc;
  t.procFunc = -1;
  t.choice = chosen;
  if (t.procParam) skipLoop(t, d, h);
  return chosen;
}

function command(t: TimState, d: TimData, h: TimHost, n: number, op: number): number {
  const f = t.funcs[n]!, a = f.ip + 3;
  const arg = (i: number) => d.code[a + i] ?? 0;
  const args = (count: number) => Array.from({ length: count }, (_, i) => arg(i));
  const all = () => args(Math.max(0, d.code[f.ip]! - 3));
  switch (op) {
    case 0: {                                            // start over: the first function and the pictures' slots
      h.call('reset', []);
      const first = t.funcs[0]!;
      first.ip = first.start; first.last = h.now();
      return 1;
    }
    case 1:                                              // the end: it waits for the reader unless answered already
      if (t.answered === -1 && !t.choice) {
        h.update();
        t.choice = h.dialogue();                         // the buttons' routine itself, not command 28
        if (!t.choice) return BLOCKED;
      }
      for (const g of t.funcs) { g.ip = 0; g.loop = 0; }
      return ABORT;
    case 2: h.call('open', args(6)); return 1;           // slot, name, x, y, ?, flags
    case 3: h.call('close', args(1)); return 1;
    case 4: {
      const g = t.funcs[arg(0)];
      if (g) { if (!g.start) g.start = d.code[arg(0)] ?? 0; g.ip = g.start; }
      return 1;
    }
    case 5: { const g = t.funcs[arg(0)]; if (g) g.ip = 0; return 1; }
    case 6: h.call('frame', args(2)); return 1;          // slot, frame
    case 14: h.call('loadSound', args(1)); return 1;
    case 15: h.call('stopMusic', []); return 1;
    case 18: h.call('playMusic', args(1)); return 1;
    case 19: h.call('fadeMusic', []); return 1;
    case 20:                                             // a loop begins; with the line already over, it is not one
      if (h.speech && !h.speaking?.()) skipLoop(t, d, h);
      else f.loop = f.ip;
      return 1;
    case 21:
      if (f.loop) {
        f.ip = f.loop;
        if (arg(0) && !h.speaking?.()) f.next = (f.next + Math.trunc((h.random() * s16(arg(0))) / 0x8000)) >>> 0;
      }
      return AGAIN;
    case 22: { const g = t.funcs[arg(0)]; if (g) g.loop = 0; return 1; }
    case 23:
      for (const g of t.funcs) if (g.ip) g.next = h.now() + 1;
      return 1;
    case 25: h.call('exec', all()); return 1;
    case 28: return dialogue(t, d, h);
    case 29:
      t.procParam = arg(0); t.choice = 0;
      h.call('buttons', [args(4).slice(1).filter(v => v !== 0xffff).length, arg(1), arg(2), arg(3)]);
      return BUTTONS;
    default: return 1;
  }
}

/**
 * One pass over the ten functions, as far as their delays allow. True: the script has ended. The program repeats the
 * pass until then; the remake calls it once a tick. A command waiting for the reader is run again on the next pass.
 */
export function timPass(t: TimState, d: TimData, h: TimHost): boolean {
  const first = t.funcs[0]!;
  if (t.blocked < 0) {
    if (!first.ip) { first.ip = first.start; first.next = first.last = h.now(); }
    h.update();
  }
  let ended = false;
  for (let n = Math.max(0, t.blocked); n < 10; n++) {
    const f = t.funcs[n]!;
    const resumed = t.blocked === n;
    t.blocked = -1;
    if (!resumed) {
      if (t.procFunc !== -1) dialogue(t, d, h);
      h.update();
    }
    // a loop that runs while somebody speaks (with two buttons or more set up) is left once the line is over
    if (t.procParam > 1 && f.loop && h.speech && !h.speaking?.()) {
      f.loop = 0;
      t.answered = n;
      skipLoop(t, d, h);
      t.answered = -1;
    }
    if (!f.ip) continue;
    let running = true, done = 0;
    while (running && f.next <= h.now()) {
      if (done++ && !resumed) {
        if (t.procFunc !== -1) dialogue(t, d, h);
        h.update();
      }
      const r = command(t, d, h, n, s16(((d.code[f.ip + 2] ?? 0) & 0xff) << 8) >> 8);
      if (r === BLOCKED) { t.blocked = n; return false; }
      if (r === BUTTONS) { t.procFunc = n; t.answered = -1; }
      else if (r === AGAIN) running = false;
      else if (r === ABORT) { ended = true; break; }
      if (!f.ip) break;                                  // the program reads on from address 0 here
      f.ip += d.code[f.ip]!;
      f.last = f.next;
      f.next = (f.next + s16(d.code[f.ip + 1] ?? 0)) >>> 0;
    }
    if (ended) break;
  }
  return ended;
}
