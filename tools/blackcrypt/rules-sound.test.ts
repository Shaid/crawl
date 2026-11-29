import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SoundRules, PaulaDriver, extractSoundTables, positional, type SoundTables, type SoundState } from './rules-sound';

// Harness: rules_oracle/vectors_sound.json.gz (make_vectors_sound.py: the real +0x4AE / +0x825C / +0x26C64 and the vblank driver +0x1EEF0 in musashi, every custom-chip write logged).
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_sound.json.gz'))).toString()) as { tables: SoundTables; cases: { k: string; in: string; out: string }[] };
const CELL = (x: number, y: number) => -0x37ca + y * 256 + x * 4;
const OB = (u: number) => -0x6e7a + 0x14 * u;

/** replays one oracle input line against the port and prints the oracle's output format */
function replay(line: string, rules: SoundRules, mutate?: (s: SoundState) => SoundState): string {
  const m = new Map<number, number>();
  const w = (o: number) => ((m.get(o) ?? 0) << 8) | (m.get(o + 1) ?? 0);
  const l = (o: number) => ((w(o) << 16) | w(o + 2)) >>> 0;
  const drv = new PaulaDriver();
  drv.st = [0, 0, 0, 0];   // the freshly loaded image: all four state bytes 0
  const t = line.trim().split(/\s+/); const n = (i: number) => Number(t[i]);
  let out = 'out', vb = 0;
  const state = (): SoundState => { const s: SoundState = { px: w(0x1742), py: w(0x1740), facing: w(0x1744), rest: w(0x1746), cell: (x, y) => l(CELL(x, y)) }; return mutate ? mutate(s) : s; };
  for (let i = 0; i < t.length;) {
    const op = t[i];
    if (op === 'w') { const o = n(i + 1), v = n(i + 2) & 0xffff; m.set(o, v >> 8); m.set(o + 1, v & 0xff); i += 3; }
    else if (op === 'b') { m.set(n(i + 1), n(i + 2) & 0xff); i += 3; }
    else if (op === 'l') { const o = n(i + 1), v = n(i + 2) >>> 0; [24, 16, 8, 0].forEach((s, k) => m.set(o + k, (v >>> s) & 0xff)); i += 3; }
    else if (op === 'st') { drv.st[n(i + 1)] = n(i + 2) & 0xff; i += 3; }
    else if (op === 'sfx') { for (const r of rules.playSfx(state(), n(i + 1), n(i + 2), n(i + 3), n(i + 4))) drv.apply(r); i += 5; }
    else if (op === 'msfx') { for (const r of rules.monsterSfx(state(), w(OB(n(i + 1))), n(i + 2), n(i + 3), n(i + 4))) drv.apply(r); i += 5; }
    else if (op === 'req') { drv.apply(rules.request(n(i + 1), n(i + 2), n(i + 3))); i += 4; }
    else if (op === 'vb') {
      for (let k = 0; k < n(i + 1); k++) {
        out += ` | v${vb++}`;
        for (const x of drv.vblank().writes) out += 'buf' in x ? ` ${x.reg.toString(16)}=${x.buf === 'bank' ? 'b' : 'z'}+${x.at}` : ` ${x.reg.toString(16)}=${x.v.toString(16)}`;
      }
      i += 2;
    } else throw new Error('token ' + op);
  }
  return `${out} ; st ${drv.st.join(' ')} vol ${drv.vol.join(' ')} ptr ${drv.ptr.map(p => p.toString(16)).join(' ')}`;
}
const ws = (s: string) => s.replace(/\s+/g, ' ').trim();

describe('the in-dungeon sound player vs the real 68k routines (vectors_sound.json.gz)', () => {
  const rules = new SoundRules(V.tables);
  for (const k of ['sfx', 'msfx', 'req', 'steal']) {
    const cs = V.cases.filter(c => c.k === k);
    it(`${k} (${cs.length} cases): every channel table byte and every custom-chip write exact`, () => {
      let bad = 0, first = '';
      for (const c of cs) { const got = ws(replay(c.in, rules)), want = ws(c.out); if (got !== want) { bad++; if (bad <= 3) first += `${c.in}\n  ${got}\n  ${want}\n`; } }
      if (first) console.log(first);
      expect(cs.length).toBeGreaterThan(100);
      expect(bad).toBe(0);
    });
  }
  it('the vectors exercise the interesting paths (muted, other area, far away, both stereo sides, unknown keys, steals)', () => {
    const o = V.cases.map(c => c.out);
    expect(o.filter(x => /vol 0 0 0 0/.test(x)).length).toBeGreaterThan(20);
    expect(V.cases.filter(c => c.k === 'sfx' && /a8=([0-9a-f]+).*/.test(c.out) && /b8=/.test(c.out) && c.out.match(/a8=([0-9a-f]+)/)![1] !== c.out.match(/b8=([0-9a-f]+)/)![1]).length).toBeGreaterThan(20);
  });
  it('null control: a flat distance table disagrees on many positional cases', () => {
    const flat = new SoundRules(V.tables, () => 64);
    const diff = V.cases.filter(c => c.k !== 'req' && ws(replay(c.in, flat)) !== ws(c.out)).length;
    expect(diff).toBeGreaterThan(100);
  });
  it('null control: unswapped sides (facing ignored) disagree', () => {
    const diff = V.cases.filter(c => c.k === 'sfx' && ws(replay(c.in, rules, s => ({ ...s, facing: 0 }))) !== ws(c.out)).length;
    expect(diff).toBeGreaterThan(50);
  });
  it('null control: monster tables swapped (attack <-> movement) disagree', () => {
    const sw = new SoundRules({ ...V.tables, move: V.tables.attack, attack: V.tables.move });
    expect(V.cases.filter(c => c.k === 'msfx' && ws(replay(c.in, sw)) !== ws(c.out)).length).toBeGreaterThan(100);
  });
  it('the positional helper: same square 100 / 100 / 64, another area silent', () => {
    const s: SoundState = { px: 10, py: 10, facing: 0, rest: 0, cell: (x) => (x === 30 ? 0x10000 : 0) };
    expect(positional(s, 10, 10, i => V.tables.distance[i])).toEqual({ left: 100, right: 100, base: 64 });
    expect(positional(s, 30, 10, i => V.tables.distance[i])).toEqual({ left: 0, right: 0, base: 0 });
  });
  const s1p = resolve(here, '../../build/cache/blackcrypt/bcdft_decompressed.bin'), s2p = resolve(here, '../../build/cache/blackcrypt/bcdft_s2_data.bin');
  it.skipIf(!existsSync(s1p) || !existsSync(s2p))('extractSoundTables reads the same tables from the user\'s S_1 / S_2 as the generator', () => {
    expect(extractSoundTables(readFileSync(s1p), readFileSync(s2p))).toEqual(V.tables);
  });
});
