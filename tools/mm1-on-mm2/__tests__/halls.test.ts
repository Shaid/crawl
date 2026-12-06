/**
 * MM1 on the MM2 engine, R5e (docs/mm1-on-mm2/design.md 8 R5e note): the training halls by MM1's progression (`m1m2-halls`) and the HP-per-level setting
 * (`m1m2-hp-option`). The rounding tests run without data; the rest need both titles' files (skip cleanly otherwise). Numbers only, no game text.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { haveBoth, builtWorld, mm2World, mm1Data } from '../node-files';
import { M1m2Engine, worldFingerprint } from '../shell-entry';
import { Mm2Engine, type Mm2State, type Mm2Cmd, type Mm2World } from '../../mm2/remake/engine';
import { charPtr, train } from '../../mm2/rules';
import { xpNeeded, trainingCost } from '../../mm2/rules3';
import { g } from '../../mm2/rules-mem';
import { DATA_BASE } from '../../mm2/remake/image';
import { HALL_OF_TOWN, HALL_MUL, HALL_DIV, HP_SETTINGS, scaleHpGain, hpSettingOf, parseHpSetting } from '../hp-option';
import { STATE_LEN, HPOPT } from '../ext';
import type { M1m2World } from '../world';

const have = haveBoth();
const keysOf = (s: string) => [...s].map(c => (c === '~' ? 0x1b : c === '_' ? 0x20 : c.charCodeAt(0)));
const run = (st: Mm2State, ...c: unknown[]) => M1m2Engine.step(st, c as Mm2Cmd[]);
const press = (st: Mm2State, s: string) => keysOf(s).forEach(k => run(st, { kind: 'svcKey', key: k }));
const word = (img: Uint8Array, off: number, i: number) => { const a = g(off) - DATA_BASE + 2 * i; return (img[a] << 8) | img[a + 1]; };
/** the rates the user chose per MM1 town screen (0 Sorpigal, 1 Portsmith, 2 Algary, 3 Dusk, 4 Erliquin): [mul = price factor, div] */
const WANT: [number, number][] = [[1, 2], [2, 3], [2, 3], [5, 5], [3, 4]];

describe('R5e: HP setting rounding (no data)', () => {
  it('half up, never below 1, 100% unchanged', () => {
    expect(scaleHpGain(10, 100)).toBe(10);
    expect(scaleHpGain(10, 75)).toBe(8);   // 7.5 -> 8
    expect(scaleHpGain(10, 50)).toBe(5);
    expect(scaleHpGain(7, 50)).toBe(4);    // 3.5 -> 4
    expect(scaleHpGain(1, 50)).toBe(1);
    expect(scaleHpGain(1, 75)).toBe(1);
    expect(scaleHpGain(0, 50)).toBe(1);
    expect(HP_SETTINGS.map(s => s.pct)).toEqual([100, 75, 50]);
    expect([parseHpSetting('75'), parseHpSetting('attrition'), parseHpSetting('2'), parseHpSetting('x'), parseHpSetting(null)]).toEqual([1, 2, 2, null, null]);
    expect(hpSettingOf(undefined)).toBe(0);
    const s = new Uint8Array(STATE_LEN); s[HPOPT] = 2; expect(hpSettingOf(s)).toBe(2);
    expect(hpSettingOf(s.subarray(0, HPOPT))).toBe(0);   // a state saved before R5e
  });
});

describe.skipIf(!have)('R5e: training halls by MM1 progression', () => {
  let W: M1m2World | null = null;
  const world = () => (W ??= builtWorld({ roster: 'mm2' }));
  beforeAll(() => { world(); }, 300_000);   // the world build (translator) takes seconds
  /** a member of a new game on town screen `s` (party = MM2 roster 0..5), eligible and rich; `hp` = the setting */
  const atTown = (s: number, hp = 0, w: M1m2World = world()) => {
    const st = M1m2Engine.newGame(w, 11, { front: false, screen: s, party: [0, 1, 2, 3, 4, 5], hp }) as Mm2State;
    const ch = charPtr(st.mem, 0);
    st.mem.w32(ch + 0x62, xpNeeded(st.mem, ch)); st.mem.w32(ch + 0x66, 60000);
    return { st, ch };
  };
  /** train member 0 through the hall service; returns the HP gain on the three fields and the price paid */
  const trainAt = (st: Mm2State, ch: number) => {
    const m = st.mem, f0 = [0x5e, 0x60, 0x74].map(f => m.r16(ch + f)), lv = m.r8(ch + 0x20), gold = m.r32(ch + 0x66);
    run(st, { kind: 'visit', service: 'training' });
    press(st, 'Y');
    const cost = Mm2Engine.view(st).service!.training!.cost!;
    press(st, 'T_~');
    expect(st.mode).toBe('explore');
    expect(m.r8(ch + 0x20)).toBe(lv + 1);
    return { gains: [0x5e, 0x60, 0x74].map((f, i) => m.r16(ch + f) - f0[i]), cost, paid: gold - m.r32(ch + 0x66), level: lv };
  };
  /** MM2's own gain for the same character trained on MM2's hall row `row` (plain MM2, the verified `train`) */
  const mm2Gain = (row: number) => {
    const st = Mm2Engine.newGame(mm2World(), 11, { screen: 0, party: [0, 1, 2, 3, 4, 5] }) as Mm2State, m = st.mem, ch = charPtr(m, 0);
    m.w8(g(-31218), row);
    const hp = m.r16(ch + 0x60); train(m, 0, 0);
    return m.r16(ch + 0x60) - hp;
  };

  it('the slugs put the five towns on screens 0..4; each town holds the chosen MM2 row (the user\'s words, permuted)', () => {
    const d = mm1Data(), img = world().img, mm2 = mm2World().img;
    for (const [slug, row] of Object.entries(HALL_OF_TOWN)) {
      const s = d.slugs.indexOf(slug);
      expect(s).toBeGreaterThanOrEqual(0); expect(s).toBeLessThan(5);
      expect([word(img, HALL_MUL, s), word(img, HALL_DIV, s)]).toEqual([word(mm2, HALL_MUL, row), word(mm2, HALL_DIV, row)]);
      expect([word(img, HALL_MUL, s), word(img, HALL_DIV, s)]).toEqual(WANT[s]);
    }
  });

  it('training at each MM1 town gives the hall\'s HP gain and price', () => {
    for (let s = 0; s < 5; s++) {
      const { st, ch } = atTown(s);
      const r = trainAt(st, ch), row = HALL_OF_TOWN[mm1Data().slugs[s]];
      expect(r.gains).toEqual([mm2Gain(row), mm2Gain(row), mm2Gain(row)]);
      expect(r.cost).toBe(WANT[s][0] * (r.level + 1) * 50);
      expect(r.paid).toBe(r.cost);
    }
    // Dusk (full) gains more than Sorpigal (half)
    expect(mm2Gain(HALL_OF_TOWN.dusk)).toBeGreaterThan(mm2Gain(HALL_OF_TOWN.sorpigal));
  });

  it('null controls: R5d\'s rows by map number (halls: mm2) and plain MM2 are unchanged', () => {
    const mm2 = mm2World(), before = Buffer.from(mm2.img).toString('base64');
    const w0 = builtWorld({ roster: 'mm2', halls: 'mm2' });
    expect(Buffer.from(mm2.img).toString('base64')).toBe(before);   // the builder never writes MM2's own image
    // the R5e world differs from R5d's only in the 20 hall bytes
    const a = world().img, b = w0.img, diff: number[] = [];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
    const lo = g(HALL_MUL) - DATA_BASE;
    expect(diff.length).toBeGreaterThan(0);
    expect(diff.every(i => i >= lo && i < lo + 20)).toBe(true);
    for (let s = 0; s < 5; s++) expect([word(b, HALL_MUL, s), word(b, HALL_DIV, s)]).toEqual([word(mm2.img, HALL_MUL, s), word(mm2.img, HALL_DIV, s)]);
    // Dusk (screen 3) under R5d trains at MM2 row 3, not the full rate
    const { st, ch } = atTown(3, 0, w0);
    const r = trainAt(st, ch);
    expect(r.gains[1]).toBe(mm2Gain(3));
    expect(r.gains[1]).not.toBe(mm2Gain(HALL_OF_TOWN.dusk));
    // plain MM2: no hook, the service equals the verified routine (`train` with the shown cost) byte for byte
    const p = Mm2Engine.newGame(mm2, 12, { screen: 1, party: [0, 1, 2, 3, 4, 5] }) as Mm2State;
    expect((mm2 as Mm2World).ext).toBeUndefined();
    const pc = charPtr(p.mem, 0);
    p.mem.w32(pc + 0x62, xpNeeded(p.mem, pc)); p.mem.w32(pc + 0x66, 60000);
    const ref = p.mem.clone();
    const cost = trainingCost(ref, pc, 0);
    Mm2Engine.step(p, [{ kind: 'visit', service: 'training' }]);
    keysOf('YT_~').forEach(k => Mm2Engine.step(p, [{ kind: 'svcKey', key: k }]));
    const ref2 = ref.clone(); train(ref2, 0, cost);
    for (const f of [0x5e, 0x60, 0x74, 0x20]) expect(p.mem.r16(pc + f)).toBe(ref2.r16(pc + f));
    expect(cost).toBe(word(mm2.img, HALL_MUL, 1) * (ref.r8(pc + 0x20) + 1) * 50);
  });

  it('the HP setting scales a training\'s gain (75 / 50) on all three fields; saved and restored; an old save is Normal', () => {
    const n0 = atTown(3, 0), normal = trainAt(n0.st, n0.ch);
    for (const hp of [1, 2] as const) {
      const { st, ch } = atTown(3, hp);
      expect(hpSettingOf(st.ext)).toBe(hp);
      const r = trainAt(st, ch), want = scaleHpGain(normal.gains[1], HP_SETTINGS[hp].pct);
      expect(r.gains).toEqual([want, want, want]);
      expect(r.paid).toBe(normal.paid);   // the price is the hall's alone
      // save / restore keeps the setting
      const back = M1m2Engine.restore(world(), M1m2Engine.save(st)) as Mm2State;
      expect(hpSettingOf(back.ext)).toBe(hp);
    }
    expect(scaleHpGain(normal.gains[1], 50)).toBeLessThan(normal.gains[1]);
    // an old save (the extension state one byte short, as before R5e) loads as Normal, with a full-length state
    const { st } = atTown(3, 2);
    st.ext = st.ext!.slice(0, HPOPT);
    const old = M1m2Engine.restore(world(), M1m2Engine.save(st)) as Mm2State;
    expect(old.ext!.length).toBe(STATE_LEN);
    expect(hpSettingOf(old.ext)).toBe(0);
  });

  it('the setting command: taken at the front end, refused in play; a new game\'s option; the fingerprint names build 6', () => {
    const f = M1m2Engine.newGame(world(), 3, { front: true }) as Mm2State;
    expect(f.mode).toBe('front');
    expect(hpSettingOf(f.ext)).toBe(0);
    const ev = run(f, { kind: 'm1m2hp', setting: 1 });
    expect(ev.some(e => e.what === 'm1m2-hp')).toBe(true);
    expect(hpSettingOf(f.ext)).toBe(1);
    const { st } = atTown(0, 2);
    const ev2 = run(st, { kind: 'm1m2hp', setting: 0 });
    expect(ev2.some(e => e.what === 'refused')).toBe(true);
    expect(hpSettingOf(st.ext)).toBe(2);
    expect(worldFingerprint(world()).startsWith('w6-')).toBe(true);
  });
});
