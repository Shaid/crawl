/**
 * MM1 on the MM2 engine, round R6 "art" (docs/mm1-on-mm2/design.md 6, 8 R6): the picture table's shape, the no-names guard, the reviewed-row gate
 * (unreviewed rows draw MM1's EGA art) and the generator drift test. The table tests run without data; the rest read the user's files at run time and
 * skip cleanly without them. Assertions hold counts and integers only.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ART_ROWS, ART_FINGERPRINT } from '../tables/art';
import { gate, monsterArt, areaArt, areaRowOf, applyPicks, mergeReviews, generateArt, familyFile, formatArtTable, rowId, ART_MONSTER, ART_AREA, ART_EGA,
  ART_CANDIDATES, AREA_KINDS, AREA_TOWN, AREA_CAVE, AREA_CASTLE, type ArtRow } from '../art';
import { haveArtFiles, artInputs, mm1File } from '../art-node';
import { egaMonsterScreen, mm2ViewPicture, EGA_MONSTER_BOX, MM2_VIEW_BOX } from '../art-pictures';
import { lcgFill } from '../../mm1/remake/video';
import { MONSTER_SLOTS } from '../tables/monsters';

const ROWS = ART_ROWS as readonly ArtRow[];
const have = haveArtFiles();

describe('MM1 on MM2, R6: the art table (no data needed)', () => {
  it('shape: monster rows per MM1 picture, five area rows, integer candidates with a reason each, picks among the candidates', () => {
    const mon = ROWS.filter(r => r.kind === ART_MONSTER), area = ROWS.filter(r => r.kind === ART_AREA);
    expect(mon.length + area.length).toBe(ROWS.length);
    expect(mon.length).toBe(ART_FINGERPRINT.mm1Pictures);
    expect(area.map(r => r.index)).toEqual(AREA_KINDS.map((_, i) => i));
    expect(ART_FINGERPRINT.areaRows).toBe(AREA_KINDS.length);
    expect(new Set(mon.map(r => r.index)).size).toBe(mon.length);
    for (const r of ROWS) {
      expect(Number.isInteger(r.index) && r.index >= 0).toBe(true);
      expect(r.cand.length).toBe(r.why.length);
      expect(r.cand.length).toBeLessThanOrEqual(ART_CANDIDATES);
      expect(new Set(r.cand).size).toBe(r.cand.length);
      for (const v of [...r.cand, ...r.why, r.pick]) expect(Number.isInteger(v)).toBe(true);
      expect(typeof r.reviewed).toBe('boolean');
      expect(r.pick === ART_EGA || r.cand.includes(r.pick)).toBe(true);
      if (r.kind === ART_MONSTER) expect(r.index).toBeLessThan(76);
    }
  });

  it('no-names guard: tables/art.ts holds no string literal and only the table\'s own identifiers', () => {
    const src = readFileSync(resolve('tools/mm1-on-mm2/tables/art.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(/['"`]/.test(src)).toBe(false);
    const words = new Set(src.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
    const allowed = new Set(['export', 'const', 'ART_FINGERPRINT', 'ART_ROWS', 'kind', 'index', 'cand', 'why', 'pick', 'reviewed', 'true', 'false',
      'mm1Monsters', 'mm1Pictures', 'mm2Pictures', 'areaRows']);
    expect([...words].filter(w => !allowed.has(w))).toEqual([]);
    // the formatter writes the same shape
    const again = formatArtTable(ROWS, ART_FINGERPRINT).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(/['"`]/.test(again)).toBe(false);
  });

  it('the gate: unreviewed rows draw MM1 EGA whatever their pick; a reviewed MM2 pick draws MM2; a reviewed EGA pick or a non-candidate draws EGA', () => {
    for (const r of ROWS.filter(q => !q.reviewed)) expect(gate(ROWS, r.kind, r.index)).toEqual({ src: 'ega' });
    const row: ArtRow = { kind: ART_MONSTER, index: 7, cand: [3, 9], why: [0, 0], pick: 9, reviewed: false };
    expect(gate([row], ART_MONSTER, 7)).toEqual({ src: 'ega' });                                // null control: a pick without a review
    expect(gate([{ ...row, reviewed: true }], ART_MONSTER, 7)).toEqual({ src: 'mm2', value: 9 });
    expect(gate([{ ...row, reviewed: true, pick: ART_EGA }], ART_MONSTER, 7)).toEqual({ src: 'ega' });
    expect(gate([{ ...row, reviewed: true, pick: 5 }], ART_MONSTER, 7)).toEqual({ src: 'ega' });  // not a candidate
    expect(gate([], ART_MONSTER, 7)).toEqual({ src: 'ega' });                                     // no row
    // the committed table: every screen's view goes the EGA way until its row is reviewed
    for (let s = 0; s < 55; s++) if (!ROWS.find(r => r.kind === ART_AREA && r.index === areaRowOf(s))!.reviewed) expect(areaArt(ROWS, s)).toEqual({ src: 'ega' });
  });

  it('area rows: every MM1 screen has a row; indoor families substitute file for file; the overland keeps its files', () => {
    const seen = new Set<number>();
    for (let s = 0; s < 55; s++) { const r = areaRowOf(s); expect(r).toBeGreaterThanOrEqual(0); expect(r).toBeLessThan(AREA_KINDS.length); seen.add(r); }
    expect(seen.size).toBe(AREA_KINDS.length);
    expect(areaRowOf(0)).toBe(0); expect(areaRowOf(20)).toBe(4);
    expect(familyFile('cave.32', AREA_TOWN)).toBe('town.32');
    expect(familyFile('townf.32', AREA_CAVE)).toBe('cavef.32');
    expect(familyFile('cavet.32', AREA_CASTLE)).toBe('castlet.32');
    expect(familyFile('sky.32', AREA_CAVE)).toBe('sky.32');
    expect(familyFile('outdoor1.32', AREA_TOWN)).toBe('outdoor1.32');
    expect(familyFile('cave.32', 0)).toBe('cave.32');
  });

  it('the MM2 view path asks for the picked family\'s files, the overland pick for the world\'s own', () => {
    const blits = [{ file: 'cave.32', clip: 0, x: 0, y: 0 }, { file: 'cavef.32', clip: 0, x: 0, y: 0 }, { file: 'sky.32', clip: 1, x: 0, y: 0 }];
    const asked: string[] = [];
    const p = mm2ViewPicture(blits, AREA_TOWN, f => { asked.push(f); return null; }, (_buf, b, im) => { for (const x of b) im(x.file); });
    expect(asked).toEqual(['town.32', 'townf.32', 'sky.32']);
    expect([p.w, p.h]).toEqual([MM2_VIEW_BOX.w, MM2_VIEW_BOX.h]);
    asked.length = 0;
    mm2ViewPicture(blits, 0, f => { asked.push(f); return null; }, (_buf, b, im) => { for (const x of b) im(x.file); });
    expect(asked).toEqual(['cave.32', 'cavef.32', 'sky.32']);
  });

  it('picks file: row=choice lines review rows; a value that is not a candidate, an unknown row or a bad line is refused', () => {
    const rows: ArtRow[] = [{ kind: ART_MONSTER, index: 4, cand: [26, 1], why: [0, 0], pick: ART_EGA, reviewed: false },
      { kind: ART_AREA, index: 0, cand: [1, 2], why: [1, 2], pick: ART_EGA, reviewed: false }, { kind: ART_MONSTER, index: 5, cand: [8], why: [0], pick: ART_EGA, reviewed: false }];
    const r = applyPicks(rows, '# comment\nm4=1\na0=ega\nm5=9\nm6=1\nhello\n');
    expect(r.applied).toBe(2);
    expect(r.errors).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ pick: 1, reviewed: true });
    expect(r.rows[1]).toMatchObject({ pick: ART_EGA, reviewed: true });
    expect(r.rows[2]).toMatchObject({ pick: ART_EGA, reviewed: false });
    expect(rows[0].reviewed).toBe(false);   // the input is not changed
    expect(rows.map(rowId)).toEqual(['m4', 'a0', 'm5']);
    // a regeneration keeps reviews whose pick is still a candidate and reports drift
    const m = mergeReviews([{ ...rows[0], cand: [26, 1] }, { ...rows[1], cand: [2] }], r.rows);
    expect(m.rows[0]).toMatchObject({ pick: 1, reviewed: true });
    expect(m.rows[1]).toMatchObject({ reviewed: true, pick: ART_EGA });
    expect(m.drift.some(d => d.startsWith('1:0 candidates'))).toBe(true);
    expect(m.drift.some(d => d.startsWith('0:5 gone'))).toBe(true);
  });
});

describe.skipIf(!have)('MM1 on MM2, R6: the art table against the user files', () => {
  it('generator drift: regenerating from the user files gives the committed candidates and reasons', () => {
    const { drift } = mergeReviews(generateArt(artInputs()), ROWS);
    expect(drift).toEqual([]);
  });

  it('every MM1 slot of the world names a picture with a row; unreviewed, all draw EGA; MM2 own slots past MM1 have none', () => {
    const exe = mm1File('MM.EXE');
    for (let id = 0; id < 256; id++) {
      const a = monsterArt(ROWS, exe, id);
      if (MONSTER_SLOTS[id] < 0) { expect(a).toBeNull(); continue; }
      expect(a).not.toBeNull();
      const row = ROWS.find(r => r.kind === ART_MONSTER && r.index === a!.img);
      expect(row).toBeDefined();
      if (!row!.reviewed) expect(a!.choice).toEqual({ src: 'ega' });
    }
  });

  it('the EGA picture box: the game\'s monstpix writes exactly that 104 x 96 rectangle (two runs over different screen fills agree there, and not on its border lines)', () => {
    const exe = mm1File('MM.EXE'), monpix = mm1File('MONPIX.DTA'), wallpix = mm1File('WALLPIX.DTA');
    const a = egaMonsterScreen(exe, monpix, wallpix, 4, v => v.planes.forEach((p, i) => lcgFill(p, 11 + i, 8000)));
    const b = egaMonsterScreen(exe, monpix, wallpix, 4, v => v.planes.forEach((p, i) => lcgFill(p, 97 + i, 8000)));
    const B = EGA_MONSTER_BOX, eq = (x: number, y: number) => a[y * 320 + x] === b[y * 320 + x];
    let inside = 0;
    for (let y = B.y; y < B.y + B.h; y++) for (let x = B.x; x < B.x + B.w; x++) if (eq(x, y)) inside++;
    expect(inside).toBe(B.w * B.h);
    // the rectangle is maximal: the row above / below and the column left / right of it are not written whole
    const rowSame = (y: number) => Array.from({ length: B.w }, (_, i) => eq(B.x + i, y)).every(Boolean);
    const colSame = (x: number) => Array.from({ length: B.h }, (_, i) => eq(x, B.y + i)).every(Boolean);
    expect([rowSame(B.y - 1), rowSame(B.y + B.h), colSame(B.x - 1), colSame(B.x + B.w)]).toEqual([false, false, false, false]);
  });
});
