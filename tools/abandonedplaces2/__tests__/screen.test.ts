/** AP2 play screen against the game's redraw (vectors: amiga/oracle/screen.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { composeScreen, handIcon, type ScreenArt, type ScreenState } from '../amiga/screen.ts';
import { screenArt } from '../amiga/screen-art.ts';
import { CHARACTER_BYTES, DESC_BYTES } from '../amiga/records.ts';
import { composeSheet, references } from '../amiga/sheet-screen.ts';
import { splitMessages } from '../amiga/messages.ts';

const CACHE = resolve('build/cache/abandonedplaces2');
const VECTORS = resolve('tools/abandonedplaces2/amiga/vectors/screen.json.gz');
const have = existsSync(VECTORS) && ['display.bpl', 'plheads.bpl', 'icons.bpl', 'pleffect.bpl', 'chrset1.bpl', 'itemdesc.dat'].every((n) => existsSync(resolve(CACHE, n)));
const read = (n: string): Uint8Array | null => (existsSync(resolve(CACHE, n)) ? new Uint8Array(readFileSync(resolve(CACHE, n))) : null);

interface Case { order: number[]; leader: number; facing: number; chars: { words: Record<string, number>; things: number[] }[]; hash: string }

describe.skipIf(!have)('AP2 play screen', () => {
  const run = (tamper: (s: ScreenState, art: ScreenArt) => void = () => undefined) => {
    const art = screenArt(read);
    const desc = read('itemdesc.dat')!;
    const descriptions: number[] = [];
    for (let i = 1; i < Math.floor(desc.length / DESC_BYTES); i++) if (desc.subarray(DESC_BYTES * i, DESC_BYTES * (i + 1)).some((b) => b)) descriptions.push(i);
    const cases: Case[] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases;
    const bad: number[] = [];
    for (const [n, c] of cases.entries()) {
      const state: ScreenState = {
        leader: -1, facing: c.facing,
        members: c.order.map((who) => {
          const { words: w, things } = c.chars[who]!;
          const icon = (hand: 0 | 1): number => {
            const d = w[hand ? 0x162 : 0x160] ? descriptions[things[hand]!]! : 0;
            return handIcon(d, (desc[DESC_BYTES * d + 2]! << 8) | desc[DESC_BYTES * d + 3]!, hand);
          };
          const g = (now: number, max: number) => ({ now: w[now]!, max: w[max]! });
          return {
            head: w[0]!, dead: !w[0x11e], hands: [icon(0), icon(1)], busy: [!!w[0x13e], !!w[0x140]],
            gauges: [g(0x126, 0x110), g(0x124, 0x10e), g(0x122, 0x10c), g(0x11e, 0x108)],
          };
        }),
      };
      tamper(state, art);
      if (createHash('sha1').update(composeScreen(art, state)).digest('hex') !== c.hash) bad.push(n);
    }
    return { cases: cases.length, bad };
  };
  it('composes the game\'s screen pixel for pixel', () => {
    const r = run();
    expect(r.cases).toBeGreaterThan(100);
    expect(r.bad).toEqual([]);
  });
  it('null controls: the next compass point, or the left hand\'s neighbour icon, differ', () => {
    expect(run((s) => { s.facing = (s.facing + 1) & 3; }).bad.length).toBeGreaterThan(100);
    expect(run((s) => { s.members[0]!.hands[0]++; }).bad.length).toBeGreaterThan(100);
  });
});

interface Sheet { words: Record<string, number>; name: string; worn: (number | null)[]; hash: string }

describe.skipIf(!have)('AP2 character sheet', () => {
  const run = (shift = 0) => {
    const art = screenArt(read);
    const desc = read('itemdesc.dat')!, main = read('main')!;
    const messages = splitMessages(read('Game_00.txt')!, read('Play_00.txt')!);
    const descriptions: number[] = [];
    for (let i = 1; i < Math.floor(desc.length / DESC_BYTES); i++) if (desc.subarray(DESC_BYTES * i, DESC_BYTES * (i + 1)).some((b) => b)) descriptions.push(i);
    const sheets: Sheet[] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).sheets;
    const bad: number[] = [];
    for (const [n, c] of sheets.entries()) {
      const record = new Uint8Array(CHARACTER_BYTES);
      for (let i = 0; i < c.name.length; i++) record[2 + i] = c.name.charCodeAt(i);
      for (const [o, v] of Object.entries(c.words)) { record[+o] = v >> 8; record[+o + 1] = v & 0xff; }
      references(main, record);
      const worn = c.worn.map((w) => ({ icon: w === null ? null : ((desc[DESC_BYTES * descriptions[w]! + 2]! << 8) | desc[DESC_BYTES * descriptions[w]! + 3]!) + 75 + shift }));
      if (createHash('sha1').update(composeSheet(art, messages, main, { record, worn })).digest('hex') !== c.hash) { bad.push(n); }
    }
    return { cases: sheets.length, bad };
  };
  it('composes the game\'s sheet pixel for pixel', () => {
    const r = run();
    expect(r.cases).toBeGreaterThanOrEqual(40);
    expect(r.bad).toEqual([]);
  });
  it('null control: the neighbouring icons differ', () => {
    expect(run(1).bad.length).toBeGreaterThan(30);
  });
});

describe.skipIf(!have)('AP2 carried places on the right panel', () => {
  const run = (turn = 0) => {
    const art = screenArt(read);
    const desc = read('itemdesc.dat')!;
    const descriptions: number[] = [];
    for (let i = 1; i < Math.floor(desc.length / DESC_BYTES); i++) if (desc.subarray(DESC_BYTES * i, DESC_BYTES * (i + 1)).some((b) => b)) descriptions.push(i);
    const packs: { carried: [number, number | null][]; hash: string }[] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).packs;
    const bad: number[] = [];
    for (const [n, c] of packs.entries()) {
      const pack: (number | null)[] = new Array(25).fill(null);
      for (const [i, w] of c.carried) pack[(i + turn) % 25] = w === null ? null : ((desc[DESC_BYTES * descriptions[w]! + 2]! << 8) | desc[DESC_BYTES * descriptions[w]! + 3]!) + 75;
      const blank = { head: 0, dead: false, hands: [15, 16] as [number, number], busy: [false, false] as [boolean, boolean], gauges: [0, 1, 2, 3].map(() => ({ now: 0, max: 1 })) as never };
      const out = composeScreen(art, { members: [blank, blank, blank, blank], leader: -1, facing: 0, pack });
      const area = new Uint8Array(128 * 135);
      for (let y = 0; y < 135; y++) area.set(out.subarray(320 * y + 192, 320 * y + 320), 128 * y);
      if (createHash('sha1').update(area).digest('hex') !== c.hash) bad.push(n);
    }
    return { cases: packs.length, bad };
  };
  it('composes the panel pixel for pixel', () => {
    const r = run();
    expect(r.cases).toBeGreaterThanOrEqual(30);
    expect(r.bad).toEqual([]);
  });
  it('null control: the things one place further on differ', () => {
    expect(run(1).bad.length).toBeGreaterThan(25);
  });
});
