/**
 * The MM2 play screen against the game (game-rules 18): the `uiscreen` vectors run the game's frame, status line, party lines and right-panel routines in Unicorn with
 * the graphics calls recorded as a 40 x 24 cell picture (`rules_oracle/rules10.py`); the port composes the same picture from the same bytes. The vectors hold only
 * synthetic inputs and hashes / pens, so the strings come from the user's executable: these tests need `data/mm2/amiga/data/mm2` and skip without it.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { load } from '../../mm2/__tests__/vectors';
import { dataImage, FlatMem } from '../../mm2/remake/image';
import { Mm2Exe } from './exe';
import { mainScreen, frame, statusLine, partyLines, optionsPanel, protectPanel, messageLine, type Ctx } from './screen';
import { TextScreen } from './textscreen';
import { rowsOf } from './grid-hash';
import { RETAIL_DIR } from '../../mm2/remake/node-files';

const EXE = resolve(RETAIL_DIR, 'mm2');
const have = existsSync(EXE);
const A4V = 0x167ffe;

describe.skipIf(!have)('MM2 play screen (uiscreen vectors)', () => {
  const exeBytes = have ? new Uint8Array(readFileSync(EXE)) : new Uint8Array(0);
  const exe = have ? new Mm2Exe(exeBytes) : (null as unknown as Mm2Exe);
  const img = have ? dataImage(exeBytes) : new Uint8Array(0);
  const memOf = (v: any) => { const m = FlatMem.fresh(img); for (const [d, b] of Object.entries(v.w)) m.w8(A4V + Number(d), b as number); return m; };
  const V = load('uiscreen');

  it('every vector: the composed screen equals the game\'s cell for cell (characters, pens, draw modes) and the mode byte after', () => {
    expect(V.length).toBeGreaterThan(100);
    let n = 0;
    for (const v of V) {
      const r = mainScreen(memOf(v), exe, v.msg ? { message: v.msg } : {});
      expect(rowsOf(r.scr)).toEqual(v.rows);
      expect(r.mode).toBe(v.mode_after);
      n++;
    }
    expect(n).toBe(V.length);
    expect(V.some((v: any) => v.seq[3] === 0x5e28) && V.some((v: any) => v.seq[3] === 0x5d54) && V.some((v: any) => v.msg)).toBe(true);
  }, 120_000);

  it('null controls: party lines without the condition highlight, or the options panel one column off, disagree', () => {
    const variant = (v: any, f: (c: Ctx) => void) => {
      const c: Ctx = { scr: new TextScreen(), m: memOf(v), exe, mode: memOf(v).r8(A4V - 31154) };
      frame(c); statusLine(c); f(c);
      if (c.mode === 1) protectPanel(c); else optionsPanel(c);
      if (v.msg) messageLine(c, v.msg);
      return JSON.stringify(rowsOf(c.scr)) === JSON.stringify(v.rows);
    };
    const noInverse = (c: Ctx) => { const inv = c.scr.inverse.bind(c.scr); c.scr.inverse = () => inv(false); partyLines(c); };
    const shifted = (c: Ctx) => { const g = c.scr.gotoxy.bind(c.scr); c.scr.gotoxy = (x, y) => g(x === 0x14 ? 0x15 : x, y); partyLines(c); };
    expect(V.filter((v: any) => variant(v, partyLines)).length).toBe(V.length);
    expect(V.filter((v: any) => !variant(v, noInverse)).length).toBeGreaterThan(V.length / 3);
    expect(V.filter((v: any) => !variant(v, shifted)).length).toBeGreaterThan(V.length / 2);
  }, 120_000);
});
