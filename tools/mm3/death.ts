/**
 * The scene of a lost party (`OV4+0x7D9E..0x7FDC`, the end of the play loop) as the list of requests it makes, in order:
 * two layers of one picture close on the party while notes of a song's instruments sound. Equal to the program on made-up
 * numbers (`rules_oracle/rules27.py`, `__tests__/title.test.ts`).
 *
 * The program plays it when the play loop ends with the party lost and the last square script did not return 1
 * (read, not run); the program then goes back to its title.
 */
import { constantAt, type Layer, type Rect, type Request, type Shown } from './finale.ts';

export type DeathRequest =
  | Extract<Request, ['save' | 'compose' | 'load' | 'rand' | 'note' | 'flush' | 'fade' | 'delay' | 'free' | 'close' | 'flip' | 'copy', ...unknown[]]>
  /** the song that plays is faded out and nothing follows it */
  | ['hush']
  /** a song file is loaded for its instruments only */
  | ['bank', number] | ['stop'] | ['settle'] | ['noAreas']
  /** the current song's name becomes this one */
  | ['theme', number];

/** the two layers' places, flags and frames as the data segment holds them (`A4-0x3EFC`, `A4-0x3EEE`) */
export interface DeathData { k(at: number): number; layers: [Layer, Layer] }
export const DEATH_PICTURE = 0x801e;

/** the scene's numbers and layers out of the user's overlay and DATA hunk (`data` as loaded: offset 0 = `A4 - 0x7FFE`) */
export function deathData(overlay: Uint8Array, data: Uint8Array): DeathData {
  const word = (o: number) => ((data[o] ?? 0) << 8) | (data[o + 1] ?? 0), s16 = (v: number) => (v << 16) >> 16;
  const layer = (disp: number): Layer => {
    const o = 0x7ffe + disp;
    return { picture: 0, x: s16(word(o + 6)), y: s16(word(o + 8)), flags: word(o + 10), frame: word(o + 12) };
  };
  return { k: at => constantAt(overlay, at), layers: [layer(-0x3efc), layer(-0x3eee)] };
}

export function* deathScene(d: DeathData): Generator<DeathRequest, void, number> {
  const k = (at: number) => d.k(at), s16 = (v: number) => (v << 16) >> 16;
  // the play loop sets both rows before the party sets out
  const top: Layer = { ...d.layers[0], y: k(0x724c) }, bottom: Layer = { ...d.layers[1], y: k(0x7252) };
  const shown = (): Shown[] => [top, bottom].map((l): Shown => [l.picture, s16(l.x), s16(l.y), l.flags & 0xffff, l.frame & 0xffff]);
  const window: Rect = [k(0x7da8), 0, k(0x7da2), k(0x7d9e)];
  yield ['save', 'other', ...window];
  yield ['load', DEATH_PICTURE];
  top.picture = bottom.picture = DEATH_PICTURE;
  yield ['hush'];
  yield ['bank', 0x8028];
  yield ['stop'];
  yield ['settle'];
  yield ['flush'];
  let count = 0;
  const note = function* (at: number[]): Generator<DeathRequest, void, number> {
    // note and instrument, length, loudness and side, as the program pushes them
    const n = yield ['rand', k(at[0]!), k(at[1]!)];
    yield ['note', s16(n), k(at[2]!), k(at[3]!), k(at[4]!), k(at[5]!)];
  };
  const every = [
    [0x7e2e, 0x7e34, 0x7e56, 0x7e52, 0x7e4e, 0x7e4a, 0x7e46, 0x7e42], [0x7e6c, 0x7e72, 0x7e90, 0x7e8c, 0x7e88, 0x7e84, 0x7e80, 0x7e7c],
    [0x7ea6, 0x7eac, 0x7eca, 0x7ec6, 0x7ec2, 0x7ebe, 0x7eba, 0x7eb6], [0x7ee0, 0x7ee6, 0x7f04, 0x7f00, 0x7efc, 0x7ef8, 0x7ef4, 0x7ef0],
  ];
  do {
    yield ['compose', k(0x7e1a), 0, k(0x7e14), k(0x7e10), shown()];
    bottom.y = s16(bottom.y + k(0x7e26));
    top.y = s16(top.y - k(0x7e2a));
    for (const [step, divisor, ...args] of every) {
      count = s16(count + k(step!));
      if (count % k(divisor!) === 0) yield* note(args);
    }
  } while (bottom.y < 0);
  yield ['note', k(0x7f32), k(0x7f2e), k(0x7f2a), k(0x7f26), k(0x7f22)];
  yield ['note', k(0x7f4a), k(0x7f46), k(0x7f42), k(0x7f3e), k(0x7f3a)];
  bottom.y = 0;
  top.y = k(0x7f5a);
  yield ['compose', 0, 0, k(0x7f64), k(0x7f60), shown()];
  yield ['noAreas'];
  yield ['delay', k(0x7f78)];
  yield ['free', 'last'];
  yield ['free', -0x1ca4];
  yield ['fade', 0, k(0x7fa0), 0];
  yield ['close', k(0x7fae)];
  yield ['flush'];
  yield ['theme', 0x8039];
  yield ['flip'];
  yield ['copy'];
}
