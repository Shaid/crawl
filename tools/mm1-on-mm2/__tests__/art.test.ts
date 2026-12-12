/**
 * MM1 on the MM2 engine, round R6 "art" (docs/mm1-on-mm2/design.md 6, 8 R6): the picture table's shape, the no-names guard, the reviewed-row gate
 * (unreviewed rows draw MM1's EGA art) and the generator drift test. The table tests run without data; the rest read the user's files at run time and
 * skip cleanly without them. Assertions hold counts and integers only.
 */
import { describe, it, expect, beforeEach } from 'vitest';

// Yield a macrotask before each test: long synchronous renders otherwise starve the worker's RPC
// (vitest 'Timeout calling onTaskUpdate').
beforeEach(() => new Promise<void>(r => setImmediate(r)));
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ART_ROWS, ART_FINGERPRINT, ART_VERSION } from '../tables/art';
import { gate, monsterArt, areaArt, areaRowOf, applyPicks, mergeReviews, generateArt, familyFile, formatArtTable, rowId, isChoice, nesOf, jpOf, snesOf, pickWord, ART_SNES, JP_VIEW, JP_VIEW_SCREENS, snesAreaTypes, withRom, jpCandidates, reviewedCount,
  ART_MONSTER, ART_AREA, ART_EGA, ART_NES, ART_JP, JP_FROM, JP_MAX, ART_FORMAT_VERSION, ART_CANDIDATES, AREA_KINDS, AREA_TOWN, AREA_CAVE, AREA_CASTLE, type ArtRow } from '../art';
import { haveArtFiles, artInputs, mm1File, nesRom, nesMonsterPictures, jpRom, jpMonsterRefs } from '../art-node';
import { egaMonsterScreen, mm2ViewPicture, EGA_MONSTER_BOX, MM2_VIEW_BOX } from '../art-pictures';
import { nesMonsterPicture, nesViewPicture, nesAreaOf, jpMonsterPicture } from '../art-console';
import { lcgFill } from '../../mm1/remake/video';
import { MONSTER_SLOTS } from '../tables/monsters';
import { MM1_MONSTERS_AT, MM1_MONSTER_SIZE } from '../content';

const ROWS = ART_ROWS as readonly ArtRow[];
const have = haveArtFiles();

describe('MM1 on MM2, R6: the art table (no data needed)', () => {
  it('shape: monster rows per MM1 picture, five area rows, integer candidates with a reason each, picks among the candidates', () => {
    const mon = ROWS.filter(r => r.kind === ART_MONSTER), area = ROWS.filter(r => r.kind === ART_AREA);
    expect(mon.length + area.length).toBe(ROWS.length);
    expect(mon.length).toBe(ART_FINGERPRINT.mm1Pictures);
    expect(area.map(r => r.index)).toEqual(AREA_KINDS.map((_, i) => i));
    expect(ART_FINGERPRINT.areaRows).toBe(AREA_KINDS.length);
    expect(ART_VERSION).toBe(ART_FORMAT_VERSION);
    expect(new Set(mon.map(r => r.index)).size).toBe(mon.length);
    for (const r of ROWS) {
      expect(Number.isInteger(r.index) && r.index >= 0).toBe(true);
      expect(r.cand.length).toBe(r.why.length);
      expect(r.cand.length).toBeLessThanOrEqual(ART_CANDIDATES);
      expect(new Set(r.cand).size).toBe(r.cand.length);
      for (const v of [...r.cand, ...r.why, ...nesOf(r), ...jpOf(r), r.pick]) expect(Number.isInteger(v)).toBe(true);
      expect(typeof r.reviewed).toBe('boolean');
      expect(isChoice(r, r.pick)).toBe(true);
      if (r.kind === ART_AREA) expect(nesOf(r).every(v => v === 0)).toBe(true);
      if (r.kind === ART_MONSTER) expect(r.index).toBeLessThan(76);
    }
  });

  it('no-names guard: tables/art.ts holds no string literal and only the table\'s own identifiers', () => {
    const src = readFileSync(resolve('tools/mm1-on-mm2/tables/art.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(/['"`]/.test(src)).toBe(false);
    const words = new Set(src.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
    const allowed = new Set(['export', 'const', 'ART_FINGERPRINT', 'ART_VERSION', 'ART_ROWS', 'kind', 'index', 'cand', 'why', 'nes', 'jp', 'snes', 'pick', 'reviewed', 'true', 'false',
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

/** a table file's text back to its rows (the file is plain object literals) */
function loadTable(text: string): { version: number | undefined; rows: ArtRow[] } {
  const body = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/export const /g, 'out.');
  const out: { ART_VERSION?: number; ART_ROWS: ArtRow[] } = { ART_ROWS: [] };
  new Function('out', body)(out);
  return { version: out.ART_VERSION, rows: out.ART_ROWS };
}

describe('MM1 on MM2, R6b: NES choices in the art table (no data needed)', () => {
  const rows: ArtRow[] = [{ kind: ART_MONSTER, index: 4, cand: [26, 1], why: [0, 0], nes: [12, 40], pick: ART_EGA, reviewed: false },
    { kind: ART_AREA, index: 0, cand: [1, 2], why: [1, 2], nes: [0], pick: ART_EGA, reviewed: false },
    { kind: ART_MONSTER, index: 5, cand: [8], why: [0], pick: ART_EGA, reviewed: false }];   // a format-1 row: no `nes`

  it('format round trip: the written table reads back to the same rows, version 2', () => {
    const picked = applyPicks(rows, 'm4=nes40\na0=nes\n').rows;
    const back = loadTable(formatArtTable(picked, ART_FINGERPRINT));
    expect(back.version).toBe(ART_FORMAT_VERSION);
    expect(back.rows).toEqual(picked.map(r => ({ ...r, nes: nesOf(r), jp: jpOf(r), snes: snesOf(r) })));
    // the committed table too
    const committed = loadTable(readFileSync(resolve('tools/mm1-on-mm2/tables/art.ts'), 'utf8'));
    expect(committed.rows).toEqual(ROWS.map(r => ({ ...r, nes: [...nesOf(r)], jp: [...jpOf(r)], snes: [...snesOf(r)] })));
  });

  it('old format and old picks: a version-1 table (no nes) loads, gates and takes its old picks; a later generation keeps those reviews', () => {
    const v1 = formatArtTable(ROWS, ART_FINGERPRINT).replace(/export const ART_VERSION = \d+;\n/, '').replace(/ nes: \[[\d, ]*\],/g, '').replace(/ jp: \[[\d, ]*\],/g, '').replace(/ snes: \[[\d, ]*\],/g, '');
    const old = loadTable(v1);
    expect(old.version).toBeUndefined();
    expect(old.rows.length).toBe(ROWS.length);
    expect(old.rows.every(r => r.nes === undefined)).toBe(true);
    const r = applyPicks(old.rows, `m${old.rows[0].index}=${old.rows[0].cand[0]}\na0=ega\n`);
    expect([r.applied, r.errors.length]).toEqual([2, 0]);
    expect(gate(r.rows, ART_MONSTER, old.rows[0].index)).toEqual({ src: 'mm2', value: old.rows[0].cand[0] });
    expect(applyPicks(old.rows, `m${old.rows[0].index}=nes1\n`).applied).toBe(0);   // a format-1 row has no NES choice
    const m = mergeReviews(ROWS.map(q => ({ ...q })), r.rows);
    expect(m.rows[0]).toMatchObject({ pick: old.rows[0].cand[0], reviewed: true });
  });

  it('NES picks: nes<id> for monster rows among their nes candidates, nes for area rows; the gate draws NES only reviewed', () => {
    const r = applyPicks(rows, 'm4=nes40\na0=nes\nm4=nes13\nm5=nes1\na0=nes0\nm4=nes\nm4=1040\n');
    expect(r.applied).toBe(2);
    expect(r.errors).toHaveLength(5);
    expect(r.rows[0]).toMatchObject({ pick: ART_NES + 40, reviewed: true });
    expect(r.rows[1]).toMatchObject({ pick: ART_NES, reviewed: true });
    expect(gate(r.rows, ART_MONSTER, 4)).toEqual({ src: 'nes', value: 40 });
    expect(gate(r.rows, ART_AREA, 0)).toEqual({ src: 'nes', value: 0 });
    expect(gate([{ ...r.rows[0], reviewed: false }], ART_MONSTER, 4)).toEqual({ src: 'ega' });        // null control
    expect(gate([{ ...r.rows[0], nes: [12] }], ART_MONSTER, 4)).toEqual({ src: 'ega' });               // no longer a candidate
    expect(r.rows.map(q => pickWord(q.kind, q.pick))).toEqual(['nes40', 'nes', 'ega']);
    // a regeneration that drops the NES candidate drops the review; one without the ROM (nes undefined) keeps the table's
    expect(mergeReviews([{ ...rows[0], nes: [12] }], r.rows).rows[0].reviewed).toBe(false);
    const keep = mergeReviews([{ ...rows[0], nes: undefined }], r.rows);
    expect(keep.rows[0]).toMatchObject({ pick: ART_NES + 40, reviewed: true, nes: [12, 40] });
    expect(keep.drift.filter(d => d.includes('nes'))).toEqual([]);
  });

  it('fallback without the ROM: a NES choice draws MM1 EGA; other choices are unchanged', () => {
    expect(withRom({ src: 'nes', value: 40 }, false)).toEqual({ src: 'ega' });
    expect(withRom({ src: 'nes', value: 40 }, true)).toEqual({ src: 'nes', value: 40 });
    expect(withRom({ src: 'mm2', value: 3 }, false)).toEqual({ src: 'mm2', value: 3 });
    expect(withRom({ src: 'ega' }, false)).toEqual({ src: 'ega' });
  });
});

describe('MM1 on MM2, R6c: JP SNES choices in the art table (no data needed, made-up rows)', () => {
  const rows: ArtRow[] = [{ kind: ART_MONSTER, index: 4, cand: [26, 1, 7, 9], why: [0, 0, 0, 0], nes: [12], jp: [455, 456, 1320], pick: ART_EGA, reviewed: false },
    { kind: ART_AREA, index: 0, cand: [1], why: [1], nes: [0], pick: ART_EGA, reviewed: false },
    { kind: ART_MONSTER, index: 5, cand: [8], why: [0], pick: ART_EGA, reviewed: false }];   // a format 1 / 2 row: no `jp`

  it('candidates: the JP values of the monsters using the first JP_FROM MM2 candidates, in candidate order, no repeats, at most JP_MAX', () => {
    const jp = [{ picture: 1, value: 20 }, { picture: 26, value: 10 }, { picture: 26, value: 11 }, { picture: 1, value: 10 }, { picture: 9, value: 99 }, { picture: 7, value: 30 }];
    expect(JP_FROM).toBe(3);
    expect(jpCandidates(jp, [26, 1, 7, 9])).toEqual([10, 11, 20, 30]);      // 9 is the fourth candidate: not used
    expect(jpCandidates(jp, [5])).toEqual([]);
    const many = Array.from({ length: 20 }, (_, i) => ({ picture: 2, value: i }));
    expect(jpCandidates(many, [2])).toHaveLength(JP_MAX);
  });

  it('picks: jp<value> for monster rows among their jp candidates; area rows refuse it; the gate draws JP only reviewed', () => {
    const r = applyPicks(rows, 'm4=jp456\nm4=jp9\na0=jp1\nm5=jp1\nm4=jp\nm4=3456\n');
    expect(r.applied).toBe(1);
    expect(r.errors).toHaveLength(5);
    expect(r.rows[0]).toMatchObject({ pick: ART_JP + 456, reviewed: true });
    expect(gate(r.rows, ART_MONSTER, 4)).toEqual({ src: 'jp', value: 456 });
    expect(gate([{ ...r.rows[0], reviewed: false }], ART_MONSTER, 4)).toEqual({ src: 'ega' });   // null control
    expect(gate([{ ...r.rows[0], jp: [455] }], ART_MONSTER, 4)).toEqual({ src: 'ega' });           // no longer a candidate
    expect(pickWord(ART_MONSTER, ART_JP + 456)).toBe('jp456');
    expect(isChoice(rows[0], ART_JP + 1320)).toBe(true);
    expect(isChoice(rows[0], ART_JP + 12)).toBe(false);
    expect(isChoice(rows[0], ART_NES + 12)).toBe(true);                                             // the NES range is untouched
    // a regeneration without the JP ROM (jp undefined) keeps the table's candidates and the review; one that drops the candidate drops the review
    expect(mergeReviews([{ ...rows[0], jp: undefined }], r.rows).rows[0]).toMatchObject({ pick: ART_JP + 456, reviewed: true, jp: [455, 456, 1320] });
    expect(mergeReviews([{ ...rows[0], jp: [455] }], r.rows).rows[0].reviewed).toBe(false);
    expect(reviewedCount(r.rows)).toMatchObject({ reviewed: 1, jp: 1, nes: 0, mm2: 0 });
  });

  it('old tables: a row without jp has no JP choice; NES picks and MM2 picks are unchanged', () => {
    expect(jpOf(rows[2])).toEqual([]);
    expect(applyPicks(rows, 'm5=jp1\n').applied).toBe(0);
    expect(applyPicks(rows, 'm4=nes12\nm5=8\n')).toMatchObject({ applied: 2 });
  });

  it('fallback without the ROM: a JP choice draws MM1 EGA (default and explicit); other choices are unchanged', () => {
    expect(withRom({ src: 'jp', value: 456 }, true)).toEqual({ src: 'ega' });
    expect(withRom({ src: 'jp', value: 456 }, true, false)).toEqual({ src: 'ega' });
    expect(withRom({ src: 'jp', value: 456 }, false, true)).toEqual({ src: 'jp', value: 456 });
    expect(withRom({ src: 'nes', value: 4 }, true)).toEqual({ src: 'nes', value: 4 });
  });
});

const rom = have ? nesRom() : null;
describe.skipIf(!have || !rom)('MM1 on MM2, R6b: NES candidates against the user files', () => {
  it('every monster row has NES candidates = the NES pictures of its DOS monsters; every area row offers the NES view', () => {
    const nes = nesMonsterPictures(rom)!, exe = mm1File('MM.EXE');
    expect(nes.length).toBe(ART_FINGERPRINT.mm1Monsters);
    for (const r of ROWS.filter(q => q.kind === ART_MONSTER)) {
      expect(nesOf(r).length).toBeGreaterThan(0);
      const want = new Set<number>();
      for (let i = 0; i < nes.length; i++) if (monsterArtIdx(exe, i) === r.index) want.add(nes[i]);
      expect([...nesOf(r)]).toEqual([...want].sort((a, b) => a - b));
    }
    for (const r of ROWS.filter(q => q.kind === ART_AREA)) expect(nesOf(r)).toEqual([0]);
    // the groupings differ: some DOS picture rows offer more than one NES picture
    expect(ROWS.some(r => nesOf(r).length > 1)).toBe(true);
  });

  it('NES pictures render: every candidate draws something; every MM1 screen has a NES area and a view (counts only)', () => {
    for (const id of new Set(ROWS.flatMap(r => (r.kind === ART_MONSTER ? [...nesOf(r)] : [])))) {
      const p = nesMonsterPicture(rom!, id)!;
      let lit = 0; for (let i = 0; i < p.w * p.h; i++) if (p.data[4 * i] | p.data[4 * i + 1] | p.data[4 * i + 2]) lit++;
      expect(lit).toBeGreaterThan(0);
    }
    for (let s = 0; s < 55; s++) expect(nesAreaOf(s)).toBeGreaterThanOrEqual(0);
    const v = nesViewPicture(rom!, 0, 1, 1, 0)!;
    expect([v.w, v.h]).toEqual([256, 96]);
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

/** the MM1 picture of MM1 record `i` (art.ts mm1PictureOf, via the monster table) */
function monsterArtIdx(exe: Uint8Array, i: number): number { return exe[MM1_MONSTERS_AT + i * MM1_MONSTER_SIZE + 0x1f]; }

const jp = have ? jpRom() : null;
describe.skipIf(!have || !jp)('MM1 on MM2, R6c: JP candidates against the user\'s MM2 JP ROM', () => {
  it('every monster row has JP candidates drawn from its first MM2 candidates; area rows have none; the table equals a regeneration', () => {
    const refs = jpMonsterRefs(jp)!;
    for (const r of ROWS) {
      if (r.kind === ART_AREA) continue;   // area rows carry the JP view groups (R6d), not monster values
      expect([...jpOf(r)]).toEqual(jpCandidates(refs, r.cand));
    }
    expect(ROWS.some(r => jpOf(r).length > 1)).toBe(true);
  });

  it('every JP candidate draws: a primary pose in its own colours, not a blank box', () => {
    for (const id of new Set(ROWS.filter(r => r.kind === ART_MONSTER).flatMap(r => [...jpOf(r)]))) {
      const p = jpMonsterPicture(jp!, id)!;
      expect(p).not.toBeNull();
      expect(p.w).toBeGreaterThan(8);
      expect(p.h).toBeGreaterThan(8);
      expect(p.w).toBeLessThanOrEqual(64);
      expect(p.h).toBeLessThanOrEqual(64);
      const colours = new Set<number>();
      for (let i = 0; i < p.w * p.h; i++) colours.add((p.data[4 * i] << 16) | (p.data[4 * i + 1] << 8) | p.data[4 * i + 2]);
      expect(colours.size).toBeGreaterThan(2);
    }
  }, 60_000); // every candidate runs the 65816 decoder: ~6 s under load
});

describe('MM1 on MM2, R6d: EUR / JP SNES view choices for area rows (no data needed)', () => {
  const rows: ArtRow[] = [{ kind: ART_AREA, index: 1, cand: [2], why: [1], nes: [0], jp: [1600, 1601, 1602, 1603], snes: [1, 0, 2, 5], pick: ART_EGA, reviewed: false },
    { kind: ART_MONSTER, index: 4, cand: [26], why: [0], jp: [456], pick: ART_EGA, reviewed: false }];
  it('picks eu<type> and jpv<group> for area rows only; the gate draws them only reviewed; no ROM falls back to EGA', () => {
    const r = applyPicks(rows, 'a1=eu0\n');
    expect([r.applied, r.errors.length]).toEqual([1, 0]);
    expect(r.rows[0].pick).toBe(ART_SNES + 0);
    expect(pickWord(ART_AREA, ART_SNES + 5)).toBe('eu5');
    expect(gate(r.rows, ART_AREA, 1)).toEqual({ src: 'snes', value: 0 });
    expect(gate(rows, ART_AREA, 1)).toEqual({ src: 'ega' });
    const j = applyPicks(rows, 'a1=jpv2\n');
    expect(j.rows[0].pick).toBe(ART_JP + JP_VIEW + 2);
    expect(pickWord(ART_AREA, ART_JP + JP_VIEW + 2)).toBe('jpv2');
    expect(gate(j.rows, ART_AREA, 1)).toEqual({ src: 'jp', value: JP_VIEW + 2 });
    expect(applyPicks(rows, 'a1=eu7\n').applied).toBe(0);          // not a candidate
    expect(applyPicks(rows, 'm4=eu1\n').applied).toBe(0);          // monster rows have no EUR view
    expect(applyPicks(rows, 'm4=jpv0\n').applied).toBe(0);         // nor a JP view
    expect(applyPicks(rows, 'a1=jp456\n').applied).toBe(0);        // area rows take no monster value
    expect(applyPicks(rows, 'm4=jp456\n').applied).toBe(1);
    expect(withRom({ src: 'snes', value: 0 }, true, true, false)).toEqual({ src: 'ega' });
    expect(withRom({ src: 'snes', value: 0 }, false, false, true)).toEqual({ src: 'snes', value: 0 });
    expect(reviewedCount(r.rows)).toMatchObject({ snes: 1, jp: 0, nes: 0 });
    expect(reviewedCount(j.rows)).toMatchObject({ snes: 0, jp: 1 });
  });
  it('candidate shape: the world type first, indoor and outdoor classes apart; JP groups cover every tile set', () => {
    expect(snesAreaTypes(0)).toEqual([0, 1, 2, 5]);
    expect(snesAreaTypes(3)[0]).toBe(5);
    expect(snesAreaTypes(4)).toEqual([3, 4, 6]);
    expect(JP_VIEW_SCREENS.length).toBe(4);
    for (const r of ROWS.filter(q => q.kind === ART_AREA)) { expect(snesOf(r).length).toBeGreaterThan(0); expect(jpOf(r)).toEqual(JP_VIEW_SCREENS.map((_, g) => JP_VIEW + g)); }
  });
});
