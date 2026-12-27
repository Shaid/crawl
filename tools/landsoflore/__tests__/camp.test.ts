/** The camp of `camp.ts` against the program, rest for rest on made-up parties (`rules_oracle/camp.py`). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules, loadSegments } from '../rules';
import { campEnd, campPass, campStart, type CampHost } from '../camp';

type Poke = [string, number, string];
interface Case { wakes: [number, number][]; stirs: number[]; passes: [number, number][]; sha: string; i: Poke[]; w: Poke[]; start: number }
const EXE = join(__dirname, '../../../data/landsoflore/dosvga/MAIN.EXE');
const all = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/camp.json.gz'))).toString()) as Case[];
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));

/** one rest played through; true when the calls or the memory differ from the program's */
function differs(exe: Uint8Array, c: Case, twist?: (g: LolRules) => void): boolean {
  const { ds, fs } = loadSegments(exe);
  const g = new LolRules({ call: () => 0 }, ds, fs);
  const put = (to: { ds: Uint8Array; fs: Uint8Array }, pokes: Poke[]) => { for (const [seg, o, h] of pokes) (seg === 'ds' ? to.ds : to.fs).set(hex(h), o); };
  put(g, c.i);
  const want = { ds: g.ds.slice(), fs: g.fs.slice() };
  put(want, c.w);
  twist?.(g);
  twist?.(want as unknown as LolRules);
  const log: string[] = [], paces = c.passes.flatMap(([d, n]) => Array<number>(n).fill(d));
  let now = c.start, turns = 0, looks = 0;
  const host: CampHost = {
    now: () => now,
    turn: half => {
      const woke = c.wakes.find(w => w[0] === turns++);
      log.push(`turn ${half}`);
      if (!woke) return;
      g.w16(0x20d3, 1);
      if (woke[1] >= 0) g.fw8(0x362d + 0x82 * woke[1] + 0x42, g.f8(0x362d + 0x82 * woke[1] + 0x42) || 1);
    },
    doors: () => log.push('doors'),
    flying: () => log.push('portraits'),
    stirred: () => { now += paces[looks] ?? 1; return c.stirs.includes(looks++); },
    poison: m => {
      const a = 0x362d + 0x82 * m, hp = (g.f16(a + 0x39) - 1) & 0xffff;
      g.fw8(a + 0x39, hp); g.fw8(a + 0x3a, hp >> 8);
      if (!hp) g.fw8(a, g.f8(a) | 8);
      log.push(`poison ${m} ${hp ? 0 : 1}`);
    },
    cry: m => log.push(`cry ${g.f8(0x362d + 0x82 * m + 0x12)}`),
    message: id => log.push(`message ${id}`),
  };
  const rest = campStart(g, host);
  if (rest) {
    for (let n = 0; n < 100000 && !campPass(g, rest, host); n++);
    campEnd(g, host);
  }
  if (log.join(';') !== c.sha && createHash('sha1').update(log.join(';')).digest('hex') !== c.sha) return true;
  const faces = [0, 1, 2, 3].map(m => 0x362d + 0x82 * m);
  // the records but their damage mark, which the stand-in for the monsters' turn sets by its own number
  return faces.some(a => Array.from({ length: 0x82 }, (_, k) => a + k).some(o => o !== a + 0x42 && o !== a + 0x43 && g.fs[o] !== want.fs[o]))
    || Array.from({ length: 1024 }, (_, b) => 0x8203 + 10 * b + 9).some(o => g.ds[o] !== want.ds[o])
    || (g.u16(0x20d3) !== (want.ds[0x20d3]! | (want.ds[0x20d4]! << 8))) || (g.u16(0x7fd6) !== (want.ds[0x7fd6]! | (want.ds[0x7fd7]! << 8)));
}

describe.skipIf(!existsSync(EXE))('the camp', () => {
  const exe = () => readFileSync(EXE);
  it('equals the program rest for rest', () => {
    expect(all.length).toBeGreaterThan(100);
    expect(all.map((c, i) => [i, differs(exe(), c)]).filter(([, d]) => d)).toEqual([]);
  });
  it.each([
    ['other walls about the marked squares', (g: LolRules) => { for (let w = 0; w < 8; w++) g.ds[0x536e + w] ^= 1; }],
    ['three more hit points to reach', (g: LolRules) => { for (let m = 0; m < 4; m++) g.fs[0x362d + 0x82 * m + 0x3b] += 3; }],
    ['a fast machine taken for a slow one', (g: LolRules) => { g.ds[0x1f3a] ^= 1; }],
  ] as const)('null control: %s differs', (_, twist) => {
    // the change goes to the port's side and the expectation alike, so only what is worked out from it can differ
    expect(all.filter(c => differs(exe(), c, twist)).length).toBeGreaterThan(30);
  });
});
