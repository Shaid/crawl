/**
 * The ending film `OV2+0x2BA` with its three helpers (`+0x0`, `+0xCA`, `+0x152`, `+0x190`) as the list of requests it
 * makes, in order. Equal to the program on made-up numbers, tables and keys (`rules_oracle/rules23.py`,
 * `__tests__/finale.test.ts`).
 *
 * Every number the routine is written with is read by its place in the overlay (`FilmData.k`), and file names, captions
 * and pages are named by their places too: nothing of the film's content is written here.
 */

/** the film's numbers and tables, from the user's executable */
export interface FilmData {
  /** the constant of the instruction at this place in the overlay */
  k(at: number): number;
  /** the three picture layers as the DATA hunk holds them */
  list: Layer[];
  /** seven speeches of 27 steps: how long each step lasts (a word) and which mouth it shows (a byte) */
  mouthTime: number[]; mouth: number[];
  sampleLength: number[];
  /** picture orders and places */
  spin: number[]; dropY: number[]; dropX: number[]; goneX: number[]; goneY: number[]; goneFlags: number[];
  powers: number[];
  /** five palettes of 32 colour words */
  palettes: number[][];
  /** the machine's frame rate (the program asks the graphics library) */
  pal: boolean;
}

/** a picture layer: handle 0 ends the list */
export interface Layer { picture: number; x: number; y: number; flags: number; frame: number }
export type Shown = [picture: number, x: number, y: number, flags: number, frame: number];

/** where the program holds what it has loaded (offsets from `A4`); `free` names these */
const VAR = { a: 0x31de, b: 0x31da, c: 0x31d6, d: 0x31b6, e: 0x31b2, f: 0x31ae, g: 0x31aa, samples: 0x31ba, page: 0x31e2, save: -0x1ca4 } as const;
/** handles of what the film loads, so that a layer names its picture */
export const HANDLE = { sample: 0x20000, page: 0x30000 } as const;

export type Rect = [x: number, y: number, w: number, h: number];
export type Request =
  | ['disk', number, number] | ['fade', number, number, number] | ['screen', number] | ['flip'] | ['copy']
  | ['load', number] | ['free', number | 'last'] | ['song', number]
  /** draw the layers on the page, show it, and copy it to the other page */
  | ['draw', Shown[]]
  /** restore the kept rectangle, draw the layers, show the page */
  | ['compose', ...Rect, Shown[]]
  | ['save', 'page' | 'other' | 'view', ...Rect] | ['restore', ...Rect]
  /** print (show and copy): a caption of the overlay (`o`), of the data table (`c`), or a loaded page (`p`) */
  | ['text', string, number]
  | ['window', number, number, number, number, number, number, number, number, number] | ['close', number]
  | ['sound', number] | ['note', number, number, number, number, number]
  | ['sample', number, number, number, number, number]
  /** the answer: is it still sounding */
  | ['playing', number]
  /** the answer: a number in the range */
  | ['rand', number, number]
  /** the answer: a key, 0 for none */
  | ['key']
  | ['delay', number] | ['flush'] | ['loadSample', number | string, number] | ['loadText', number]
  | ['pen', number] | ['fill', number, number, number, number]
  /** one turn of an empty wait */
  | ['idle'];

/** the requests during which the frame clock runs on; the caller adds the time to `clock.ticks` */
export const TAKES_TIME: ReadonlySet<Request[0]> = new Set(['flip', 'draw', 'compose', 'text', 'idle']);

const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;

/** what the film and its caller share besides the requests */
export interface FilmClock {
  /** frames since the program last cleared its counter (`A4+0x7220`); the caller adds to it */
  ticks: number;
  /** set by the film: the palette a fade goes to, and whether the keys now read are the console's */
  palette?: readonly number[]; console?: boolean;
}

/** returns 1 when the console was left three times unanswered, else 0; the program's caller ignores it */
export function* finale(d: FilmData, score: number, clock: FilmClock): Generator<Request, number, number> {
  const k = (at: number) => d.k(at);
  const list = d.list.map(l => ({ ...l }));
  const [a, b, c] = list as [Layer, Layer, Layer];
  let palette = new Array<number>(32).fill(0), count = 0, textFlag = 0;
  const layers = (): Shown[] => {
    const out: Shown[] = [];
    for (const l of list) {
      if (!l.picture) break;
      out.push([l.picture, s16(l.x), s16(l.y), l.flags & 0xffff, l.frame & 0xffff]);
    }
    return out;
  };
  const fade = (mode: number, speed: number): Request => ['fade', mode, speed, palette.reduce((s, w) => s + w, 0)];
  const colours = (i: number) => { palette = d.palettes[i]!.slice(); clock.palette = palette; };
  const draw = (): Request => ['draw', layers()];
  /** the four arguments as the program pushes them: height first */
  const rect = (atH: number, atW: number, atY: number | null, atX: number | null): Rect => {
    const h = k(atH), w = k(atW);
    return [atX === null ? 0 : k(atX), atY === null ? 0 : k(atY), w, h];
  };
  const compose = (r: Rect): Request => ['compose', ...r, layers()];
  const text = (id: string): Request => ['text', id, textFlag];
  const spinFrame = (atDivisor: number) => { const f = s16(count) % k(atDivisor); count = (count + 1) & 0xffff; return f; };

  // `+0x152`: the picture turns for so many frames
  function* spin(frames: number): Generator<Request, void, number> {
    clock.ticks = 0;
    do {
      a.frame = spinFrame(0x168);
      b.frame = k(0x172);
      yield draw();
    } while (clock.ticks < frames);
  }
  // `+0x190`: a speech sample with the mouth moving in step
  function* talk(n: number): Generator<Request, void, number> {
    yield ['sample', HANDLE.sample + n, d.sampleLength[n]!, k(0x1a0), k(0x19c), k(0x198)];
    clock.ticks = 0;
    for (let i = 0; i < k(0x2ac); i++) {
      const at = k(0x274) * n + i, time = d.mouthTime[at]!;
      const until = Math.floor(time * (d.pal ? 50 : 60) / k(d.pal ? 0x206 : 0x232)) & 0xffff;
      if (!time) continue;
      for (;;) {
        a.frame = spinFrame(0x25a);
        b.frame = yield ['rand', 0, k(0x264)];
        c.frame = d.mouth[at]!;
        yield draw();
        if (until <= clock.ticks) break;
        if (!(yield ['playing', HANDLE.sample + n])) break;
      }
    }
  }
  // `+0xCA`: clear the caption's strip and print into it
  function* caption(id: string | null): Generator<Request, void, number> {
    yield ['pen', k(0xd2)];
    yield ['fill', k(0xf2), k(0xec), k(0xe6), k(0xe0)];
    yield ['flip'];
    yield ['copy'];
    if (id === null) return;
    yield ['copy'];
    yield text(id);
  }
  // `+0x0`: the room, going round
  function* room(fading: boolean): Generator<Request, void, number> {
    yield ['screen', 0xb8];
    if (fading) {
      yield fade(0, k(0x16));
      colours(0);
    }
    yield ['flip'];
    yield ['copy'];
    if (fading) yield fade(k(0x54), k(0x50));
    yield ['load', 0xc1];
    a.picture = 0xc1;
    a.x = k(0x70);
    a.y = k(0x76);
    clock.ticks = 0;
    for (let i = 0; clock.ticks < k(0x84); i++) {
      a.frame = i % k(0x92);
      yield draw();
    }
    yield ['free', VAR.a];
  }
  const free = (...what: number[]) => what.map((w): Request => ['free', w]);
  const samples = (atCount: number) => free(...Array.from({ length: k(atCount) }, (_, i) => VAR.samples + 4 * i));

  let tries = k(0x2c6), result = 0;
  const { save } = VAR;
  yield ['disk', k(0x34e), k(0x34a)];
  yield fade(0, k(0x356));
  colours(0);
  yield ['screen', 0x171a];
  yield ['flip'];
  yield ['copy'];
  yield ['load', 0x1724];
  yield fade(k(0x3aa), k(0x3a6));
  yield ['song', 0x172e];
  a.picture = 0x1724;
  a.x = k(0x3c0);
  a.y = k(0x3c6);
  for (let i = 0; i < k(0x3e4); i++) { a.frame = i; yield draw(); }
  clock.ticks = 0;
  while (clock.ticks < k(0x3ee)) {
    a.frame = k(0x3f8);
    yield draw();
    a.frame = k(0x406);
    yield draw();
  }
  yield* free(VAR.a);
  yield* room(false);

  // the console
  yield fade(0, k(0x426));
  yield ['load', 0x1738];
  yield ['load', 0x1741];
  yield ['load', 0x174c];
  yield ['load', 0x1757];
  yield ['screen', 0x1763];
  colours(1);
  yield ['flip'];
  yield ['copy'];
  yield ['save', 'page', ...rect(0x49a, 0x49e, null, 0x4a4)];
  yield fade(k(0x4c4), k(0x4c0));
  a.picture = 0x1738;
  a.x = k(0x4d2);
  a.y = k(0x4d8);
  a.frame = 0;
  yield draw();
  count = 0;
  for (let i = 0; i < k(0x53e); i++) {
    a.frame = spinFrame(0x500);
    yield ['loadSample', (i + k(0x50e)) & 0xff, i];
    yield draw();
  }
  a.frame = spinFrame(0x54e);
  yield draw();
  a.frame = spinFrame(0x56a);
  yield draw();
  clock.ticks = 0;
  while (clock.ticks < k(0x582)) { a.frame = spinFrame(0x596); yield draw(); }
  b.picture = 0x1741;
  b.x = k(0x5b2);
  b.y = k(0x5b8);
  b.frame = k(0x5be);
  c.picture = 0x174c;
  c.x = k(0x5ca);
  c.y = k(0x5d0);
  for (let i = 0; i < k(0x62c); i++) {
    clock.ticks = 0;
    do {
      a.frame = spinFrame(0x5e8);
      c.frame = i;
      yield compose(rect(0x5f6, 0x5fa, null, 0x600));
      if (i === k(0x60c)) yield ['sound', k(0x616)];
    } while (clock.ticks < k(0x620));
  }
  yield ['load', 0x1770];
  yield ['load', 0x177a];

  const entered = [0, 0, 0, 0, 0, 0];
  for (;;) {
    c.picture = 0x1770;
    c.x = k(0x652);
    c.y = k(0x658);
    yield* caption('o1785');
    yield* talk(0);
    yield* free(save);
    yield ['save', 'view', ...rect(0x674, 0x678, 0x67c, null)];
    c.frame = 0;
    yield ['flush'];
    clock.console = true;
    for (let i = 0; i < k(0x762);) {
      const key = s8(yield ['key']);
      if (!key) { yield* spin(k(0x6b2)); continue; }
      if (key < k(0x6be) || key > k(0x6c4)) continue;
      const note = yield ['rand', k(0x6de), k(0x6da)];
      yield ['note', s16(note), k(0x6d6), k(0x6d2), k(0x6ce), k(0x6ca)];
      entered[i] = key;
      c.frame = key - k(0x708);
      c.x = 0;
      c.y = k(0x714);
      for (let j = 0; j < k(0x758); j++) {
        c.picture = 0x177a;
        yield* spin(k(0x728));
        yield ['restore', ...rect(0x730, 0x734, 0x738, null)];
        c.picture = 0;
        yield* spin(k(0x74a));
      }
      i++;
    }
    clock.console = false;
    yield* caption(null);
    yield* free(save);
    yield ['screen', 0x1794];
    // the same rectangle as at the console's start, its numbers written again
    yield ['save', 'page', ...rect(0x782, 0x786, null, 0x78c)];
    c.picture = 0x174c;
    c.x = k(0x7ae);
    c.y = k(0x7b4);
    for (let i = k(0x7ba); i > k(0x80a); i--) {
      clock.ticks = 0;
      do {
        c.frame = i;
        a.frame = spinFrame(0x7d4);
        b.frame = k(0x7de);
        yield compose(rect(0x7e4, 0x7e8, null, 0x7ee));
      } while (clock.ticks < k(0x7fe));
    }
    clock.ticks = 0;
    do {
      c.frame = k(0x814);
      a.frame = spinFrame(0x824);
      b.frame = k(0x82e);
      yield compose(rect(0x834, 0x838, null, 0x83e));
    } while (clock.ticks < k(0x84e));
    for (let i = k(0x858); i < k(0x8a4); i++) {
      clock.ticks = 0;
      do {
        c.frame = i;
        a.frame = spinFrame(0x86e);
        b.frame = k(0x878);
        yield compose(rect(0x87e, 0x882, null, 0x888));
      } while (clock.ticks < k(0x898));
    }
    c.picture = 0x1770;
    c.x = k(0x8b0);
    c.y = k(0x8b6);
    yield ['copy'];
    yield* talk(k(0x8c0));
    if ([0x8c8, 0x8d2, 0x8da, 0x8e2, 0x8ea, 0x8f2].every((at, i) => s16(entered[i]!) === k(at))) break;
    c.frame = 0;
    yield* spin(k(0x900));
    yield* caption('o17a1');
    yield* talk(k(0x910));
    c.frame = 0;
    yield* spin(k(0x91c));
    tries = s16(tries - 1);
    if (tries) continue;
    result = 1;
    yield* free(save, VAR.f, VAR.e, VAR.d);
    yield* samples(0x974);
    yield* free(VAR.c, VAR.b, VAR.g);
    textFlag = 0;
    yield fade(0, k(0x16c6));
    return result;
  }

  // the console answered
  c.frame = 0;
  yield* spin(k(0x99e));
  yield* caption('o17af');
  yield* talk(k(0x9ae));
  c.frame = 0;
  yield* spin(k(0x9ba));
  yield* talk(k(0x9c2));
  c.frame = 0;
  yield* spin(k(0x9ce));
  yield* caption('o17bd');
  yield* talk(k(0x9de));
  c.frame = 0;
  yield* spin(k(0x9ea));
  yield* free(VAR.g);
  c.picture = 0x174c;
  c.x = k(0xa00);
  c.y = k(0xa06);
  c.frame = k(0xa0c);
  for (let i = 0; i < k(0xa52); i++) {
    c.flags = (i << 8) & 0xffff;
    yield ['restore', ...rect(0xa22, 0xa26, null, 0xa2c)];
    yield draw();
    c.x = s16(c.x + k(0xa40));
    c.y = s16(c.y + k(0xa46));
  }
  c.picture = 0x1757;
  c.x = k(0xa5e);
  c.y = k(0xa64);
  c.frame = 0;
  for (let i = 0; i < k(0xaaa); i++) {
    c.flags = (i << 8) & 0xffff;
    yield ['restore', ...rect(0xa7a, 0xa7e, null, 0xa84)];
    yield draw();
    c.x = s16(c.x + k(0xa98));
    c.y = s16(c.y + k(0xa9e));
  }
  yield* caption(null);
  c.picture = 0;
  textFlag = k(0xaba);
  for (let i = 0; i < k(0xb80); i++) {
    yield ['loadText', (i + k(0xacc)) & 0xff];
    yield* caption(`c${i}`);
    yield ['window', k(0xb14), 0, k(0xb0e), k(0xb0a), k(0xb06), k(0xb02), k(0xafe), k(0xafa), 0];
    yield ['restore', ...rect(0xb1c, 0xb20, null, 0xb26)];
    yield text(`p${i}`);
    yield ['close', k(0xb3a)];
    yield* spin(k(0xb42));
    yield ['flush'];
    yield* caption('o17cf');
    do yield* spin(k(0xb5a)); while (!((yield ['key']) & 0xff));
    yield ['sound', k(0xb6c)];
    yield* free(VAR.page);
  }
  c.picture = 0x1757;
  c.x = k(0xb8e);
  c.y = k(0xb94);
  c.frame = 0;
  for (let i = k(0xb9e); i >= 0; i--) {
    c.flags = (i << 8) & 0xffff;
    yield ['restore', ...rect(0xbaa, 0xbae, null, 0xbb4)];
    yield draw();
    c.x = s16(c.x - k(0xbc8));
    c.y = s16(c.y - k(0xbce));
  }
  c.picture = 0x174c;
  c.x = k(0xbe4);
  c.y = k(0xbea);
  c.frame = k(0xbf0);
  for (let i = k(0xbf6); i >= 0; i--) {
    c.flags = (i << 8) & 0xffff;
    yield ['restore', ...rect(0xc02, 0xc06, null, 0xc0c)];
    yield draw();
    c.x = s16(c.x - k(0xc20));
    c.y = s16(c.y - k(0xc26));
  }
  c.picture = 0x1770;
  c.x = k(0xc3c);
  c.y = k(0xc42);
  yield* caption('o17e7');
  yield* talk(k(0xc50));
  c.frame = 0;
  yield* spin(k(0xc5c));
  yield* free(save, VAR.f, VAR.e, VAR.d);
  yield* samples(0xca2);
  yield* free(VAR.c, VAR.b);
  b.picture = 0;
  c.picture = 0;

  yield* room(true);

  // two pictures going round over a screen
  yield ['load', 0x17f9];
  a.picture = 0x17f9;
  a.x = k(0xcda);
  a.y = k(0xce0);
  a.frame = 0;
  a.flags = 0;
  yield ['load', 0x1803];
  b.picture = 0x1803;
  b.x = k(0xd00);
  b.y = k(0xd06);
  b.frame = 0;
  b.flags = 0;
  yield ['screen', 0x180c];
  yield ['save', 'page', ...rect(0xd1c, 0xd20, 0xd24, 0xd28)];
  yield fade(0, k(0xd44));
  colours(2);
  yield draw();
  yield ['flip'];
  yield fade(k(0xd88), k(0xd84));
  for (let i = 0; i < k(0xe04); i++) {
    a.frame = i % k(0xd9a);
    b.frame = i % k(0xda8);
    yield compose(rect(0xdb2, 0xdb6, 0xdba, 0xdbe));
    yield ['delay', k(0xdca)];
    if (i % k(0xdd8) === 0) yield ['note', k(0xdf6), k(0xdf2), k(0xdee), k(0xdea), k(0xde6)];
  }
  yield* free(VAR.d, VAR.f, save);
  b.picture = 0;

  yield ['load', 0x1816];
  a.picture = 0x1816;
  a.x = k(0xe38);
  a.y = k(0xe3e);
  a.frame = 0;
  a.flags = 0;
  yield ['screen', 0x1823];
  yield ['save', 'page', ...rect(0xe54, 0xe58, null, null)];
  yield compose(rect(0xe78, 0xe7c, null, null));
  for (let i = 0; i < k(0xec0); i++) {
    clock.ticks = 0;
    do {
      a.frame = i;
      yield compose(rect(0xe9c, 0xea0, null, null));
    } while (clock.ticks < k(0xeb4));
  }
  yield* free(VAR.d);
  yield ['load', 0x182c];
  a.picture = 0x182c;
  a.frame = 0;
  clock.ticks = 0;
  do {
    yield compose(rect(0xeea, 0xeee, null, null));
    a.frame ^= 1;
  } while (clock.ticks < k(0xf08));
  while (s16(a.x) < k(0xf12)) {
    yield compose(rect(0xf1a, 0xf1e, null, null));
    a.frame ^= 1;
    a.x = s16(a.x + k(0xf34));
    a.y = s16(a.y - k(0xf38));
  }
  yield ['restore', ...rect(0xf42, 0xf46, null, null)];
  yield ['flip'];
  yield* free(VAR.d, save);

  // the sea
  yield ['load', 0x1838];
  yield ['load', 0x1840];
  yield ['load', 0x184c];
  yield ['screen', 0x185b];
  yield fade(0, k(0xf96));
  colours(3);
  yield ['flip'];
  yield ['copy'];
  yield fade(k(0xfd6), k(0xfd2));
  yield ['save', 'page', ...rect(0xfde, 0xfe2, null, null)];
  a.picture = 0x1838;
  a.x = 0;
  a.y = k(0x100c);
  a.frame = 0;
  clock.ticks = 0;
  do {
    a.frame = d.spin[spinFrame(0x1028)]!;
    yield compose(rect(0x103a, 0x103e, null, null));
  } while (clock.ticks < k(0x1052));
  b.picture = 0x1840;
  b.x = k(0x1062);
  b.y = k(0x1068);
  b.frame = 0;
  for (let i = 0; i < k(0x10be); i++) {
    clock.ticks = 0;
    do {
      a.frame = d.spin[spinFrame(0x1084)]!;
      b.frame = i;
      yield compose(rect(0x109a, 0x109e, null, null));
    } while (clock.ticks < k(0x10b2));
  }
  yield* free(VAR.d);
  b.picture = 0x184c;
  b.x = k(0x10d2);
  b.y = k(0x10d8);
  b.frame = 0;
  for (let i = 0; i < k(0x116e); i++) {
    yield compose(rect(0x10ea, 0x10ee, null, null));
    a.frame = d.spin[spinFrame(0x1108)]!;
    b.y = d.dropY[i]!;
    b.x = s16(d.dropX[i]! - k(0x1138));
    if (i === k(0x1140)) yield ['sound', k(0x114a)];
    if (i > k(0x1154)) b.frame = yield ['rand', k(0x115e), k(0x115a)];
  }
  b.picture = 0;
  clock.ticks = 0;
  do {
    yield compose(rect(0x117e, 0x1182, null, null));
    a.frame = d.spin[spinFrame(0x119c)]!;
  } while (clock.ticks < k(0x11b2));
  yield* free(VAR.a, VAR.f, save);

  yield ['load', 0x1867];
  a.picture = 0x1867;
  a.frame = 0;
  a.flags = 0;
  a.y = 0;
  a.x = 0;
  b.picture = 0;
  yield ['screen', 0x1871];
  yield fade(0, k(0x1202));
  colours(4);
  yield draw();
  yield fade(k(0x1242), k(0x123e));
  for (let i = 0; i < k(0x1260); i++) { a.frame = i; yield draw(); }
  yield* free(VAR.d);
  yield ['save', 'view', ...rect(0x126e, 0x1272, null, null)];

  yield ['load', 0x187b];
  yield ['load', 0x1885];
  yield ['load', 0x188f];
  yield ['load', 0x1899];
  yield ['load', 0x18a3];
  yield ['loadSample', 'o18ad', -1];
  const whoosh = HANDLE.sample + 0xff;
  a.picture = 0x187b;
  a.x = k(0x12dc);
  a.y = k(0x12e2);
  a.frame = 0;
  a.flags = 0;
  for (let i = 0; i < k(0x132e); i++) {
    a.frame = i;
    yield compose(rect(0x12fc, 0x1300, null, null));
    a.frame = i;
    yield compose(rect(0x1314, 0x1318, null, null));
  }
  yield* free(VAR.d);
  a.picture = 0x1885;
  a.x = k(0x1342);
  a.y = k(0x1348);
  a.frame = 0;
  a.flags = 0;
  for (let i = 0; i < k(0x1392); i++) {
    a.frame = i;
    yield compose(rect(0x1360, 0x1364, null, null));
    a.frame = i;
    yield compose(rect(0x1378, 0x137c, null, null));
  }
  yield* free(VAR.a);
  a.picture = 0x188f;
  a.x = k(0x13a6);
  a.y = k(0x13ac);
  a.frame = 0;
  for (let i = 0; i < k(0x1422); i++) {
    a.frame = i;
    yield compose(rect(0x13c0, 0x13c4, null, null));
    a.frame = i;
    yield compose(rect(0x13d8, 0x13dc, null, null));
    if (i === k(0x13ec)) yield ['sample', whoosh, k(0x1402), k(0x13fe), k(0x13fa), k(0x13f6)];
    if (i === 0) yield ['delay', k(0x1416)];
  }
  for (let i = k(0x1428); i < k(0x148e); i++) {
    a.x = d.goneX[i]!;
    a.y = d.goneY[i]!;
    a.flags = d.goneFlags[i]! & 0xffff;
    if (i === k(0x145c)) {
      a.picture = 0x1899;
      a.frame = 0;
    }
    yield ['restore', ...rect(0x146c, 0x1470, null, null)];
    yield draw();
  }
  yield* free(VAR.c);
  a.picture = 0x18a3;
  a.x = k(0x14a2);
  a.flags = 0;
  a.y = 0;
  for (let i = 0; i < k(0x1500); i++) {
    a.frame = i;
    yield compose(rect(0x14ba, 0x14be, null, null));
    if (i === k(0x14ce)) yield ['sound', k(0x14d8)];
    a.frame = i;
    yield compose(rect(0x14e6, 0x14ea, null, null));
  }
  yield ['restore', ...rect(0x1506, 0x150a, null, null)];
  yield ['flip'];
  yield ['copy'];
  yield ['free', 'last'];
  clock.ticks = 0;
  yield* free(VAR.b, save);
  yield ['load', 0x18b8];
  while (clock.ticks < k(0x154e)) yield ['idle'];

  // the score
  yield fade(0, k(0x155a));
  yield ['screen', 0x18c4];
  yield ['flip'];
  yield ['copy'];
  yield fade(k(0x1578), k(0x1574));
  const digits: number[] = new Array(16).fill(0);
  let left = score >>> 0;
  for (let i = 0; i < k(0x15c8); i++) {
    const power = d.powers[i]! >>> 0;
    digits[i] = 0;
    while (power <= left) { left = (left - power) >>> 0; digits[i] = (digits[i]! + 1) & 0xffff; }
  }
  a.picture = 0x18b8;
  a.x = 0;
  a.y = k(0x15d8);
  a.frame = 0;
  a.flags = 0;
  for (let i = 0; i < k(0x1690); i++) {
    yield ['save', 'other', ...rect(0x15ec, 0x15f0, 0x15f4, null)];
    let n = 0;
    do {
      a.x = s16(i * k(0x161e) + k(0x1622));
      a.frame = n;
      yield ['restore', ...rect(0x1630, 0x1634, 0x1638, null)];
      yield draw();
      n++;
    } while (s16(digits[i]!) >= n);
    yield ['note', 2 * i + k(0x167a), k(0x1672), k(0x166e), k(0x166a), k(0x1666)];
    yield* free(save);
  }
  yield* free(save, VAR.d, VAR.c);
  while (!((yield ['key']) & 0xff)) { /* until a key */ }
  textFlag = 0;
  yield fade(0, k(0x16c6));
  return result;
}

/** places whose constant the film reads, for the reader of the user's program */
export type Constants = (at: number) => number;

/** the constant an instruction of the overlay is written with (the forms the film uses) */
export function constantAt(code: Uint8Array, at: number): number {
  const w = (p: number) => ((code[p] ?? 0) << 8) | (code[p + 1] ?? 0);
  const long = (p: number) => ((w(p) << 16) | w(p + 2)) | 0;
  const op = w(at);
  if ((op & 0xf100) === 0x7000) return s8(op);                                      // moveq
  if ((op & 0xf000) === 0x5000 && (op & 0xc0) !== 0xc0) return ((op >> 9) & 7) || 8; // addq / subq
  if (op === 0x4878 || op === 0x4868) return s16(w(at + 2));                        // pea x.w / pea x(a0)
  if ((op & 0xf1ff) === 0x81fc || (op & 0xf1ff) === 0xc1fc) return s16(w(at + 2));  // divs.w / muls.w #
  if ([0x0c00, 0x0600, 0x0400].includes(op & 0xff00)) {                             // cmpi / addi / subi
    const size = (op >> 6) & 3;
    return size === 0 ? s8(w(at + 2)) : size === 1 ? s16(w(at + 2)) : long(at + 2);
  }
  if ((op & 0xf03f) === 0x303c) return s16(w(at + 2));                              // move.w #
  if ((op & 0xf03f) === 0x203c) return long(at + 2);                                // move.l #
  if ((op & 0xf03f) === 0x103c) return s8(w(at + 2));                               // move.b #
  throw new Error(`MM3 film: no constant at ${at.toString(16)}`);
}

/** where the DATA hunk holds the film's tables, as offsets from `A4` */
export const TABLES = {
  list: -0x399a, mouthTime: -0x396a, mouth: -0x37f0, sampleLength: -0x35de, powers: -0x3a2e, spin: -0x39d2, dropY: -0x39ec, dropX: -0x3a06,
  goneX: -0x39be, goneY: -0x39b2, goneFlags: -0x39a6, palettes: -0x371e, title: -0x359c, captions: -0x3732, sampleName: -0x35c2, pageName: -0x35be,
} as const;

/** the film's numbers and tables out of the user's overlay and DATA hunk (`data` as loaded: offset 0 = `A4 - 0x7FFE`) */
export function filmData(overlay: Uint8Array, data: Uint8Array, pal = true): FilmData {
  const at = (disp: number) => 0x7ffe + disp;
  const word = (o: number) => ((data[o] ?? 0) << 8) | (data[o + 1] ?? 0);
  const long = (o: number) => ((word(o) << 16) | word(o + 2)) >>> 0;
  const words = (disp: number, n: number) => Array.from({ length: n }, (_, i) => s16(word(at(disp) + 2 * i)));
  return {
    k: place => constantAt(overlay, place),
    list: [0, 1, 2].map(i => {
      const o = at(TABLES.list) + 14 * i;
      return { picture: 0, x: s16(word(o + 6)), y: s16(word(o + 8)), flags: word(o + 10), frame: word(o + 12) };
    }),
    mouthTime: words(TABLES.mouthTime, 7 * 27).map(v => v & 0xffff),
    mouth: Array.from({ length: 7 * 27 }, (_, i) => data[at(TABLES.mouth) + i] ?? 0),
    sampleLength: Array.from({ length: 7 }, (_, i) => long(at(TABLES.sampleLength) + 4 * i)),
    powers: Array.from({ length: 10 }, (_, i) => long(at(TABLES.powers) + 4 * i)),
    spin: words(TABLES.spin, 10), dropY: words(TABLES.dropY, 14), dropX: words(TABLES.dropX, 14),
    goneX: words(TABLES.goneX, 5), goneY: words(TABLES.goneY, 5), goneFlags: words(TABLES.goneFlags, 5),
    palettes: Array.from({ length: 5 }, (_, p) => words(TABLES.palettes + 0x40 * p, 32).map(v => v & 0xffff)),
    pal,
  };
}
