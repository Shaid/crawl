/**
 * The scroll menu's draw ops (scroll-menu.ts). The layout block and the texts are the user's own generated assets (data/adventure-ui.json `scroll`, messages.json): the tests
 * that need them skip cleanly without; the rest use synthetic tables and strings.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unrollSteps, textFrom, levelLine, scrollTexts, type ScrollData } from './scroll-menu';

const here = dirname(fileURLToPath(import.meta.url));
const ADV = resolve(here, '../../../public/assets/blackcrypt/amiga/data/adventure-ui.json');
const MSG = resolve(here, '../../../public/assets/blackcrypt/amiga/data/messages.json');
const scroll: ScrollData | null = existsSync(ADV) ? (JSON.parse(readFileSync(ADV, 'utf8')).scroll ?? null) : null;
const texts = existsSync(MSG) ? JSON.parse(readFileSync(MSG, 'utf8')) : null;
const withData = scroll && texts ? it : it.skip;

describe('scroll menu', () => {
  it('the unroll loop: table A until y >= switchAt, then table B, until its next byte is 0 (synthetic tables)', () => {
    expect(unrollSteps({ y0: 10, switchAt: 14, a: [2, 2, 2, 2], b: [1, 1] })).toEqual([12, 14, 15, 16]);
    expect(unrollSteps({ y0: 0, switchAt: 100, a: [3, 3], b: [1] })).toEqual([3, 6]);
  });
  it('the level line: digits, ST / ND / RD for 1-3 and 21-23, TH otherwise; texts inside another string', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 24].map(n => levelLine(n, '').slice(String(n).length))).toEqual(['ST', 'ND', 'RD', 'TH', 'TH', 'TH', 'TH', 'ST', 'ND', 'RD', 'TH']);
    const t = { strings: { 100: 'ABCDEF' }, ink: [] };
    expect(textFrom(t, 100)).toBe('ABCDEF'); expect(textFrom(t, 103)).toBe('DEF'); expect(textFrom(t, 200)).toBe('');
  });
  withData('the shipped layout: the parchment from (208, 29), the rollers at x 208, the unroll ends at y 111; every line id and the heading and the level-line text resolve to text', () => {
    expect(scroll!.body).toMatchObject({ x: 208, y: 29, rows: 84 });
    expect(scroll!.top).toMatchObject({ x: 208, y: 18, h: 11 });
    const ys = unrollSteps(scroll!.unroll);
    expect(ys[ys.length - 1]).toBe(111);
    expect(ys[ys.length - 1] - scroll!.body.y).toBeLessThanOrEqual(scroll!.body.rows);   // the restored rows stay inside the saved parchment
    const tx = scrollTexts(scroll!, texts, Array.from({ length: 31 }, (_, i) => i).filter(i => i !== 15), 3);
    expect(tx.lines.every(s => s.length > 0)).toBe(true);
    expect(tx.head.length).toBeGreaterThan(0); expect(tx.level.startsWith('3RD')).toBe(true);
    for (const s of [...tx.lines, tx.head, tx.level]) expect(scroll!.text.centre - 2 * s.length).toBeGreaterThanOrEqual(208);   // centred inside the right panel
  });
});
