/* eslint-disable @typescript-eslint/no-explicit-any -- harness vectors are untyped JSON */
/** Missiles in the two view composers against the program (rules_oracle/rules19.py: made-up state). */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { g, StrictMem } from '../rules-mem';
import { itemSpell, type CastIo } from '../rules3';
import { ImageMem } from '../image-mem';
import { redrawIndoor, redrawOutdoor } from '../view';
import { dataHunk, EXE } from './retail';
import { load } from './vectors';

const present = existsSync(EXE);
const data = present ? dataHunk() : null;

describe.skipIf(!present)('mm3 missiles in the view against the program', () => {
  const all = (present ? load('missiles') : { indoor: [], outdoor: [] }) as any;
  for (const v of [...all.indoor, ...all.outdoor]) for (const a of v.rom ?? []) v.init[a] = data!.at(a - 0x207ffe);
  const A4 = 0x207ffe;
  /** the sounds of stopped flights; the redraw's other one belongs to what lies on the party's square (`objectHere`, loop.ts) */
  const stops = (v: any) => (v.sounds as number[]).filter(n => n !== 0);
  const same = (v: any, redraw: (m: any, o?: any) => void, patch: Record<number, number> = {}, mute = false) => {
    const init = { ...v.init };
    for (const [d, x] of Object.entries(patch)) if (A4 + Number(d) in init) init[A4 + Number(d)] = x;
    const m = new StrictMem(init, v.wpre);
    const heard: number[] = [];
    try { redraw(m, mute ? {} : { sound: (n: number) => { heard.push(n); } }); } catch { return false; }
    if (JSON.stringify(heard) !== JSON.stringify(stops(v))) return false;
    const got = m.changes() as Record<string, number>, keys = new Set([...Object.keys(got), ...Object.keys(v.fin)]);
    for (const k of keys) if (got[k] !== v.fin[k]) return false;
    return true;
  };
  for (const [name, redraw] of [['indoor', redrawIndoor], ['outdoor', redrawOutdoor]] as const) {
    it(`${name}: the same list, slots and picture`, () => {
      expect(all[name].length).toBe(120);
      expect(all[name].filter((v: any) => !same(v, redraw)).length).toBe(0);
    });
    it(`${name}: a stopped flight is heard, once each (null control: without the sound those views differ)`, () => {
      const stopped = all[name].filter((v: any) => stops(v).length);
      expect(stopped.length).toBeGreaterThan(30);
      expect(stopped.filter((v: any) => same(v, redraw, {}, true)).length).toBe(0);
    });
    it(`${name}: turning the direction of flight round differs (null control)`, () => {
      const turned = all[name].filter((v: any) => same(v, redraw, { [-0x33a9]: v.init[A4 - 0x33a9] ? 0 : 1 })).length;
      expect(turned).toBeLessThan(30);
    });
    it(`${name}: arrows taken for the other missiles differ (null control), and every outcome occurs`, () => {
      const other = all[name].filter((v: any) => same(v, redraw, { [-0x3519]: v.init[A4 - 0x3519] ? 0 : 1 })).length;
      expect(other).toBeLessThan(30);
      let drawn = 0, stepped = 0, gone = 0, freed = 0;
      for (const v of all[name]) {
        for (let i = 0; i < 8; i++) {
          const was = v.init[A4 + 0x21e8 + i] ?? v.wpre[A4 + 0x21e8 + i], now = v.fin[A4 + 0x21e8 + i];
          if (now !== undefined && was) { if (now) stepped++; else gone++; }
        }
        if (Object.keys(v.fin).some(k => Number(k) >= A4 + 0xdca && Number(k) < A4 + 0xdce)) freed++;
        drawn += Object.keys(v.fin).length ? 1 : 0;
      }
      expect({ drawn, stepped: stepped > 100, gone: gone > 50, freed: freed > 3 }).toEqual({ drawn: 120, stepped: true, gone: true, freed: true });
    });
  }
});

describe.skipIf(!present)('mm3 item power 76 against the program', () => {
  const rows = (present ? (load('missiles') as any).power : []) as { at: number; was: number; now: number }[];
  it('adds to one byte of the user', () => {
    expect(rows.length).toBe(12);
    for (const v of rows) {
      const m = new ImageMem();
      m.w32(g(0x3270), g(v.at)); m.w8(g(v.at) + 0x15, v.was);
      expect(itemSpell(m, {} as CastIo, 76).unported).toBe(false);
      expect(m.r8(g(v.at) + 0x15)).toBe(v.now);
    }
  });
});
