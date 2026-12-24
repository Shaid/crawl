/**
 * The remaster's icon set (docs/mm-classic-ui-design.md 4.2): original vector glyphs drawn for this project on a 16 x 16 grid, no game art and no third-party
 * icon pack. Neither MM1 nor MM2 has item icons, command icons or character portraits in its data, so commands, item categories and class badges are all drawn
 * here. Each icon is a list of shapes both back ends draw (`canvas.ts`, `raster.ts`): filled polygons, stroked polylines and circles.
 */
export type IconId = string;
export type Shape =
  | { k: 'poly'; p: number[] }                     // filled polygon (x, y pairs)
  | { k: 'line'; p: number[]; w: number }          // stroked polyline
  | { k: 'circle'; x: number; y: number; r: number; fill: boolean; w?: number };

const poly = (...p: number[]): Shape => ({ k: 'poly', p });
const line = (w: number, ...p: number[]): Shape => ({ k: 'line', p, w });
const disc = (x: number, y: number, r: number): Shape => ({ k: 'circle', x, y, r, fill: true });
const ring = (x: number, y: number, r: number, w = 1.4): Shape => ({ k: 'circle', x, y, r, fill: false, w });
/** an n-pointed star around (8, 8) */
function star(n: number, ro: number, ri: number, rot = -Math.PI / 2): Shape {
  const p: number[] = [];
  for (let i = 0; i < 2 * n; i++) { const a = rot + (i * Math.PI) / n, r = i % 2 ? ri : ro; p.push(8 + r * Math.cos(a), 8 + r * Math.sin(a)); }
  return { k: 'poly', p };
}
/** a crescent: the outer arc and an offset inner arc back */
function crescent(): Shape {
  const p: number[] = [];
  for (let i = 0; i <= 12; i++) { const a = Math.PI * 0.35 + (i / 12) * Math.PI * 1.3; p.push(8 + 6.5 * Math.cos(a), 8 + 6.5 * Math.sin(a)); }
  for (let i = 12; i >= 0; i--) { const a = Math.PI * 0.42 + (i / 12) * Math.PI * 1.16; p.push(10 + 5 * Math.cos(a), 7 + 5 * Math.sin(a)); }
  return { k: 'poly', p };
}

const sword = [line(1.7, 4, 12, 13.5, 2.5), line(1.7, 2.5, 9, 7, 13.5), line(2, 1.5, 14.5, 4, 12)];
const axe = [line(1.5, 3, 14.5, 11, 3), poly(9, 1.5, 15, 3.5, 13.5, 8.5, 10.5, 6)];
const bow = [line(1.4, 5, 1.5, 9, 3.5, 11, 8, 9, 12.5, 5, 14.5), line(0.8, 5, 1.5, 5, 14.5), line(1, 2, 8, 12.5, 8), poly(12.5, 5.5, 15.5, 8, 12.5, 10.5)];
const shield = [{ k: 'line', p: [3, 3, 8, 1.5, 13, 3, 13, 8, 8, 14.5, 3, 8, 3, 3], w: 1.5 } as Shape, line(1.2, 8, 4, 8, 11.5)];

export const ICONS: Record<IconId, Shape[]> = {
  up: [poly(8, 1.5, 14.5, 8.5, 10.5, 8.5, 10.5, 14.5, 5.5, 14.5, 5.5, 8.5, 1.5, 8.5)],
  down: [poly(8, 14.5, 14.5, 7.5, 10.5, 7.5, 10.5, 1.5, 5.5, 1.5, 5.5, 7.5, 1.5, 7.5)],
  left: [poly(1.5, 8, 8.5, 1.5, 8.5, 5.5, 14.5, 5.5, 14.5, 10.5, 8.5, 10.5, 8.5, 14.5)],
  right: [poly(14.5, 8, 7.5, 1.5, 7.5, 5.5, 1.5, 5.5, 1.5, 10.5, 7.5, 10.5, 7.5, 14.5)],
  turnLeft: [line(1.8, 12, 14.5, 12, 7, 10, 5, 5, 5), poly(6, 1, 1, 5, 6, 9)],
  turnRight: [line(1.8, 4, 14.5, 4, 7, 6, 5, 11, 5), poly(10, 1, 15, 5, 10, 9)],
  sword, axe, bow, shield,
  armour: [poly(4, 2, 6, 2, 8, 4, 10, 2, 12, 2, 15, 5, 13, 7.5, 12, 6.5, 12, 14.5, 4, 14.5, 4, 6.5, 3, 7.5, 1, 5)],
  helm: [poly(3, 11, 3, 6, 5, 3, 11, 3, 13, 6, 13, 11, 10, 11, 10, 7, 6, 7, 6, 11)],
  pouch: [poly(5.5, 5, 10.5, 5, 14, 10.5, 12, 14.5, 4, 14.5, 2, 10.5), line(1.3, 5, 3, 8, 5, 11, 3)],
  gem: [poly(4, 6, 6, 3, 10, 3, 12, 6, 8, 14)],
  coin: [disc(8, 8, 6), { k: 'circle', x: 8, y: 8, r: 3.5, fill: false, w: 1 }],
  food: [poly(1.5, 11, 2.5, 7, 6, 4.5, 10, 4.5, 13.5, 7, 14.5, 11)],
  bash: [star(8, 7, 3.2, 0.2)],
  rest: [crescent()],
  key: [ring(4.5, 8, 3, 1.6), line(1.6, 7.5, 8, 15, 8), line(1.4, 12, 8, 12, 11), line(1.4, 14.5, 8, 14.5, 10.5)],
  search: [ring(6.5, 6.5, 4.5, 1.6), line(2.2, 10, 10, 14.5, 14.5)],
  map: [line(1.2, 1, 4, 5.5, 2, 10.5, 4, 15, 2, 15, 12, 10.5, 14, 5.5, 12, 1, 14, 1, 4), line(1, 5.5, 2, 5.5, 12), line(1, 10.5, 4, 10.5, 14)],
  list: [line(1.6, 3, 4, 13, 4), line(1.6, 3, 8, 13, 8), line(1.6, 3, 12, 13, 12)],
  gear: [ring(8, 8, 3.6, 1.8), ...Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return line(2, 8 + 5 * Math.cos(a), 8 + 5 * Math.sin(a), 8 + 7.2 * Math.cos(a), 8 + 7.2 * Math.sin(a)); })],
  person: [disc(8, 4.5, 3), poly(2.5, 15, 3.5, 9, 12.5, 9, 13.5, 15)],
  dismiss: [disc(6.5, 4.5, 2.6), poly(1.5, 15, 2.5, 9, 10.5, 9, 11.5, 15), line(1.6, 10.5, 4.5, 15, 4.5)],
  exchange: [line(1.4, 2, 5, 12, 5), poly(11, 2, 15, 5, 11, 8), line(1.4, 4, 11, 14, 11), poly(5, 8, 1, 11, 5, 14)],
  eye: [line(1.3, 1, 8, 4, 4.5, 8, 3.5, 12, 4.5, 15, 8, 12, 11.5, 8, 12.5, 4, 11.5, 1, 8), disc(8, 8, 2.3)],
  star: [star(5, 7, 3)],
  flask: [poly(6, 1.5, 10, 1.5, 10, 5.5, 14, 12.5, 12.5, 14.5, 3.5, 14.5, 2, 12.5, 6, 5.5)],
  run: [line(1.2, 2, 2, 2, 14.5, 8, 14.5, 8, 2, 2, 2), line(1.6, 5, 8, 12.5, 8), poly(11, 4.5, 15.5, 8, 11, 11.5)],
  fight: [line(1.6, 2.5, 13.5, 13.5, 2.5), line(1.6, 2.5, 2.5, 13.5, 13.5), line(1.6, 1.5, 10, 6, 14.5), line(1.6, 14.5, 10, 10, 14.5)],
  x: [line(2.2, 3, 3, 13, 13), line(2.2, 13, 3, 3, 13)],
  check: [line(2.2, 2, 8.5, 6, 12.5, 14, 3)],
  drop: [poly(8, 12, 13, 6.5, 10, 6.5, 10, 1.5, 6, 1.5, 6, 6.5, 3, 6.5), line(1.6, 2, 14.5, 14, 14.5)],
  equip: [line(1.6, 1.5, 8, 10, 8), poly(8.5, 4, 13, 8, 8.5, 12), line(1.4, 15, 2, 15, 14)],
  remove: [line(1.6, 14.5, 8, 6, 8), poly(7.5, 4, 3, 8, 7.5, 12), line(1.4, 1, 2, 1, 14)],
  share: [line(1.4, 8, 1.5, 8, 7, 3, 13), line(1.4, 8, 7, 13, 13), poly(1, 15, 1.5, 11, 5, 13.5), poly(15, 15, 14.5, 11, 11, 13.5)],
  gather: [line(1.4, 3, 14.5, 8, 9, 13, 14.5), line(1.4, 8, 9, 8, 3), poly(5, 4.5, 8, 0.5, 11, 4.5)],
  sliders: [line(1, 2, 4, 14, 4), line(1, 2, 8, 14, 8), line(1, 2, 12, 14, 12), poly(4, 2.5, 7, 2.5, 7, 5.5, 4, 5.5), poly(9, 6.5, 12, 6.5, 12, 9.5, 9, 9.5), poly(5, 10.5, 8, 10.5, 8, 13.5, 5, 13.5)],
  bolt: [poly(9.5, 1, 3, 9, 7, 9, 5, 15, 13, 6, 9, 6, 11, 1)],
  play: [poly(4, 2, 13, 8, 4, 14)],
  screen: [line(1.3, 1, 2, 15, 2, 15, 11, 1, 11, 1, 2), line(1.3, 8, 11, 8, 14), line(1.3, 5, 14, 11, 14)],
  coins: [disc(6, 9, 4.5), disc(10.5, 6, 4)],
  chest: [poly(2, 7, 14, 7, 14, 14, 2, 14), line(1.4, 2, 7, 3, 3, 13, 3, 14, 7), disc(8, 9.5, 1.2)],
  cross: [line(2.4, 8, 1.5, 8, 14.5), line(2.4, 3, 6, 13, 6)],
  ankh: [ring(8, 4.5, 3, 1.5), line(2, 8, 7.5, 8, 15), line(1.8, 3.5, 10, 12.5, 10)],
  shuriken: [star(4, 7.5, 2.2, Math.PI / 4)],
  dagger: [line(1.5, 5, 11, 12, 4), line(1.5, 3, 9, 7, 13), line(1.8, 2, 14, 4.5, 11.5)],
  tome: [poly(3, 2, 13, 2, 13, 14, 3, 14), line(1, 5, 2, 5, 14)],
  question: [line(1.8, 4.5, 5, 6, 2.5, 10, 2.5, 11.5, 5, 8, 8.5, 8, 11), disc(8, 14, 1.2)],
};

/** class badges (MM2 class numbers 0-7: knight, paladin, archer, cleric, sorcerer, robber, ninja, barbarian) */
export const CLASS_ICON: IconId[] = ['sword', 'cross', 'bow', 'ankh', 'star', 'dagger', 'shuriken', 'axe'];
