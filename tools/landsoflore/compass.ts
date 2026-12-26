/**
 * The play screen's compass: the drawer (`2cda` unit +0x1e6d) as drawing calls and the needle's swing
 * (+0x1fcb), ported from the program and checked against it (`__tests__/compass.test.ts`).
 */
export interface Compass {
  /** DS:7fe1: the needle, 0..255 (0 north, 64 east); -1: not set yet */ angle: number;
  /** DS:6d5: the picture last drawn, 0..31 */ shown: number;
  /** DS:6d7 */ speed: number;
  /** DS:6d9: nothing moves before this time */ due: number;
}
export const newCompass = (): Compass => ({ angle: -1, shown: -1, speed: 0, due: 0 });

export interface CompassWorld {
  /** DS:806a (0x4000: the party has the compass), DS:7fd6 (4: no swinging), DS:7fdf (facing) */
  flags: number; window: number; facing: number;
  /** DS:384c */ now: number;
  /** DS:20db: the language, which picks the lettering of the dial */ language: number;
  /** the table at `24dc:0104`: the needle's picture for each of 32 angles */
  needle(i: number): { shape: number; dx: number; dy: number; flags: number };
}

/** one shape drawn; `shade`: the needle's shadow, drawn through the program's darkening table */
export interface CompassOp { shape: number; x: number; y: number; flags: number; shade: boolean }

/** shapes are numbers in `GAMESHP.SHP`: the dial 22 + language, the needle 25 + the table's picture */
export function drawCompass(c: Compass, w: CompassWorld): CompassOp[] {
  if (!(w.flags & 0x4000)) return [];
  if (c.angle === -1) { c.shown = -1; c.angle = (w.facing << 6) & 0xffff; }
  const i = ((c.angle + 4) >> 3) & 0x1f;
  if (i === c.shown) return [];
  c.shown = i;
  const n = w.needle(i), s = (v: number) => (v << 16) >> 16;
  return [
    { shape: 22 + w.language, x: 294, y: 3, flags: 0, shade: false },
    { shape: 25 + n.shape, x: s(n.dx + 298), y: s(n.dy + 9), flags: n.flags, shade: true },
    { shape: 25 + n.shape, x: s(n.dx + 299), y: s(n.dy + 8), flags: n.flags, shade: false },
  ];
}

export function swingCompass(c: Compass, w: CompassWorld): CompassOp[] {
  if (!(w.flags & 0x4000) || w.window & 4) return [];
  if (c.angle === -1) { c.speed = 0; return drawCompass(c, w); }
  if (c.due >= w.now) return [];
  if (w.facing << 6 === c.angle && c.speed === 0) return [];
  c.due = w.now + 3;
  const sign = c.speed < 0 ? -1 : 1;
  if (c.speed !== 0) c.speed -= ((Math.abs(c.speed) >> 4) + 2) * sign;
  let d = (w.facing << 6) - c.angle;
  if (d <= -128) d += 256;
  if (d >= 128) d -= 256;
  c.speed = Math.max(-24, Math.min(24, c.speed + (d >> 2)));
  c.angle += c.speed;
  if (c.angle < 0) c.angle += 256;
  if (c.angle > 255) c.angle -= 256;
  if ((c.angle >> 6) === w.facing && c.speed < 2 && Math.abs(d >> 2) < 4) { c.angle = w.facing << 6; c.speed = 0; }
  return drawCompass(c, w);
}
