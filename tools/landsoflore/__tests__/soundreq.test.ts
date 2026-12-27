/** The sound rules against the program on made-up state (`rules_oracle/soundreq.py`). The loudness cases need the
 * program's direction table, so they skip without the user's `MAIN.EXE`. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules } from '../rules';
import { findLine, letterOf, loudness, request, speakerOf, voiceFor } from '../sound/request';

interface Case {
  u: string; i: number[]; r: number | null; c?: number; flags: number[]; walls: Record<string, number[]>; asked: number | null;
  sample: number[] | null; fm: number[] | null; slot: number; list: number[][]; members: number[][]; said: number | null;
}
/** the voices' cases hold the four voices and the priority asked for */
type VoiceCase = Case & { i: [(number | null)[], number] };
const dir = __dirname;
const all = JSON.parse(gunzipSync(readFileSync(join(dir, '../rules_oracle/vectors/soundreq.json.gz'))).toString()) as Case[];
const of = (u: string) => all.filter(c => c.u === u);
const path = join(dir, '../../../data/landsoflore/dosvga/MAIN.EXE'), exe = existsSync(path) ? readFileSync(path) : null;
/** how many cases agree; `expected` is what the program did, or a wrong variant of it */
const agree = (cases: Case[], ours: (c: Case) => unknown, expected: (c: Case) => unknown) =>
  cases.filter(c => JSON.stringify(ours(c)) === JSON.stringify(expected(c))).length;

describe('sound rules against the program', () => {
  it.skipIf(!exe)('loudness by distance and walls', () => {
    const far = (seg: number, ofs: number) => exe![0x3800 + seg * 16 + ofs] ?? 0;
    const ours = (c: Case) => {
      const [party, block] = c.i as [number, number];
      const g = new LolRules({ call: () => 0 });
      [-32, -31, 1, 33, 32, 31, -1, -33].forEach((s, i) => g.w16(0x1e9a + 2 * i, s & 0xffff));
      g.ds.set(c.flags, 0x531e);
      for (const [b, [side2, mark]] of Object.entries(c.walls) as [string, number[]][]) {
        g.setWall(Number(b), 2, side2!);
        g.w8(g.block(Number(b)) + 9, mark!);
      }
      return loudness(g, far, party, block);
    };
    const cases = of('loud');
    expect(agree(cases, ours, c => c.r)).toBe(cases.length);
    expect(cases.some(c => c.r !== null && c.r < 240 && c.r % 16)).toBe(true);     // some were muffled by walls
    // null control: the loudness one square further off
    expect(agree(cases, ours, c => (c.r === null ? null : c.r - 16))).toBeLessThan(cases.length / 2);
  });

  it('the request: sample or FM, priority and volume', () => {
    const cases = of('request');
    const ours = (c: Case) => {
      const [id, volume, priority, setting, free, loaded] = c.i as [number, number, number, number, number, number];
      let asked: number | null = null;
      const r = request(id, volume, priority, setting, p => { asked = p & 0xffff; return !!free; }, !!loaded);
      return [asked, r.sample ? [r.sample.priority & 0xffff, r.sample.volume] : null, r.fm ? [r.fm.id, r.fm.volume] : null];
    };
    expect(agree(cases, ours, c => [c.asked, c.sample, c.fm])).toBe(cases.length);
    expect(agree(cases, ours, c => [c.asked, c.sample && [c.sample[0], c.sample[1] + 1], c.fm && [c.fm[0], c.fm[1] ^ 1]])).toBe(0);
  });

  it('the four digital voices', () => {
    const cases = of('voice');
    const ours = (c: Case) => voiceFor((c as VoiceCase).i[0], (c as VoiceCase).i[1]);
    expect(agree(cases, ours, c => c.slot)).toBe(cases.length);
    expect(cases.every(c => !!c.r === c.slot >= 0)).toBe(true);
    expect(cases.filter(c => c.slot < 0).length).toBeGreaterThan(0);
    expect(agree(cases, ours, c => (c.slot + 1) % 4)).toBeLessThan(cases.length / 2);
  });

  it('the entry a spoken line is found at', () => {
    const cases = of('line');
    const ours = (c: Case) => findLine(c.list.map(([id, ch, part]) => ({ id: id!, ch: ch!, part: part! })), c.i[0]!, c.i[1]!)[0] ?? null;
    // a walk that leaves the recordings ends at the archive's first or last file, which the port leaves out
    const own = (c: Case) => (c.r === null || c.r < 0 || c.r >= c.list.length ? null : c.r);
    expect(agree(cases, ours, own)).toBe(cases.length);
    expect(cases.filter(c => c.r !== null && own(c) === null).length).toBeLessThan(cases.length / 3);
    expect(agree(cases, ours, c => (own(c) === null ? 0 : own(c)! + 1))).toBe(0);
  });

  it('who says a character\'s line', () => {
    const cases = of('speaker');
    const ours = (c: Case) => {
      const members = c.members.map(([active, who]) => ({ active: !!active, who: who!, initial: 0 }));
      return speakerOf(c.i[0]!, c.i[1]!, members);
    };
    // the program answers 0 and speaks nothing when the character is not there
    expect(agree(cases, ours, c => (c.r ? c.said : null))).toBe(cases.length);
    expect(cases.filter(c => !c.r).length).toBeGreaterThan(20);
    expect(agree(cases, ours, c => (c.r ? c.said! + 1 : 0))).toBe(0);
    expect(letterOf(0x41, [])).toBe(0x41);
  });
});
