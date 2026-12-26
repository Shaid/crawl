/** The inventory page against the program (`rules_oracle/invpage.py`): made-up members, items, kinds and tables. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules } from '../rules';
import { drawPage, memberField, runItemScript, setMemberField, slotClick, value, type ClassWord } from '../invpage';

interface Case {
  u: string; a: number[]; i: [string, number, string][]; w: [string, number, string][]; r?: number;
  d: [string, number[]][]; lay: string; slot?: number; mask?: number; steps?: number; sa?: number[];
}
const all = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/invpage.json.gz'))).toString()) as Case[];
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const s16 = (v: number) => (v << 16) >> 16;
const CLASS = 0x2000, KINDS = 0x1000;

function run(c: Case, twist = 0): { got: unknown; want: unknown } {
  const g = new LolRules({ call: () => 0 }), buf = new Uint8Array(0x10000), lay = hex(c.lay);
  for (const [seg, ofs, h] of c.i) (seg === 'ds' ? g.ds : seg === 'fs' ? g.fs : buf).set(hex(h), ofs);
  const want = { ds: g.ds.slice(), fs: g.fs.slice() };
  for (const [seg, ofs, h] of c.w) if (seg !== 'buf') want[seg as 'ds' | 'fs'].set(hex(h), ofs);
  const m = g.ds[0x7fe3]!;
  const cls: ClassWord = (_, at) => g.fs[CLASS + at]! | (g.fs[CLASS + at + 1]! << 8);
  const far = (_: number, at: number) => lay[at - 0x160 >= 10 ? at - 0x160 : at - 0x160] ?? 0;
  if (c.u === 'value') return { got: value(g, c.a[0]!, c.a[1]! + twist, cls), want: c.r };
  if (c.u === 'page') {
    const page = g.ds[0x3649]!, got: unknown[] = [];
    for (const o of drawPage(g, c.a[0]!, cls, far, n => 3 + ((n * 7) % 256) % 20)) {
      // the program's calls: a print is (string, x, y, fg, bg, flags[, value]), a shape (page, shape, x, y, ...)
      if (o.op === 'text') got.push(['t', o.string, o.x + twist, o.y, o.colour, o.flags]);
      else if (o.op === 'name') got.push(['n', o.x + twist, o.y, o.colour, o.flags]);
      else if (o.op === 'value') got.push(['v', o.value, o.x, o.y, o.colour, o.flags]);
      else if (o.op === 'shape') got.push(['s', o.shape, o.x + twist, o.y]);
      else if (o.op === 'icon') got.push(['i', o.item, o.x, o.y]);
      else got.push(['f', o.x1, o.y1, o.x2 + twist, o.y2, o.colour]);
    }
    // where the program draws straight to the screen it adds 112; on the hidden page it does not
    const off = page ? 0 : 0x70, calls: unknown[] = [];
    for (const [kind, a] of c.d) {
      if (kind === 'print') {
        const x = s16(a[2]!) - off, y = a[3]!, fg = a[4]!, flags = a[6]!;
        if (a[1] === 0x5000) calls.push(['t', a[0], a[0] === 0x4033 ? s16(a[2]!) : x, y, fg, flags]);
        else if (a[1] === 0x2803 + 0x1000) calls.push(['n', s16(a[2]!), y, fg, flags]);
        else calls.push(['v', s16(a[7]!) & 0xffff, x, y, fg, flags]);
      } else if (kind === 'shape') calls.push(['s', a[1]! - 0x4000, s16(a[3]!) - (s16(a[4]!) === 0x62 ? 0 : off), s16(a[4]!)]);
      else if (kind === 'icon') calls.push(['i', a[1], s16(a[2]!) - off, s16(a[3]!)]);
      else if (kind === 'fill') calls.push(['f', s16(a[0]!), s16(a[1]!), s16(a[2]!), s16(a[3]!), a[4]]);
    }
    const k = got.findIndex((v, i) => JSON.stringify(v) !== JSON.stringify(calls[i]));
    return { got: [got.length, k, got[k]], want: [calls.length, k, calls[k]] };
  }
  if (c.u === 'script') {
    const got: unknown[] = [], vars = [0, 0, 0, 0, 0];
    let n = 0;
    runItemScript(g, c.a[0]!, c.a[1]!, c.a[2]! + twist, c.a[3]!, c.a[4]!, k => buf.subarray(KINDS + 13 * k, KINDS + 13 * k + 13), {
      start: fn => { got.push(['start', [fn]]); return true; }, mask: () => c.mask!,
      setVariable: (i, v) => { vars[i] = v; }, step: () => { got.push(['step', [...vars]]); return ++n < c.steps!; },
    });
    return { got, want: c.d };
  }
  if (c.u === 'get') return { got: memberField(g, c.sa![0]!, c.sa![1]! + twist, c.sa![2]!), want: c.r };
  if (c.u === 'set') {
    const [who, field, i, v] = c.sa!;
    const done = setMemberField(g, who!, field!, i!, (v! + twist) & 0xffff);
    return { got: [done, [...g.fs.subarray(0x362d, 0x362d + 0x208)]], want: [field !== 5 && field !== 7, [...want.fs.subarray(0x362d, 0x362d + 0x208)]] };
  }
  const calls: unknown[] = [], said: number[][] = [];
  const res = slotClick(g, m, m, c.slot! + twist, {
    kind: n => buf.subarray(KINDS + 13 * n, KINDS + 13 * n + 13),
    hold: i => { calls.push(['hold', i]); g.w16(0x8048, i); want.ds[0x8048] = i & 255; want.ds[0x8049] = i >> 8; },
    script: (who, item, flags) => { calls.push(['script', who, item, flags]); },
  });
  if (res.kind !== 'swap') said.push(...res.lines);
  // a line is printed as (strings pushed last first) by the program's printer: here only the string numbers
  const wantSaid = c.d.filter(d => d[0] === 'say').length;
  return {
    got: [calls, said.length, [...g.fs.subarray(0x362d, 0x362d + 0x208)], [...g.ds.subarray(0x8048, 0x804a)]],
    want: [c.d.filter(d => d[0] === 'hold' || d[0] === 'script').map(d => d[0] === 'hold' ? ['hold', d[1][0]] : ['script', d[1][0], d[1][1], d[1][2]]),
      wantSaid, [...want.fs.subarray(0x362d, 0x362d + 0x208)], [...want.ds.subarray(0x8048, 0x804a)]],
  };
}

describe('the inventory page, against the program', () => {
  for (const u of ['value', 'page', 'click', 'script', 'get', 'set']) {
    it(u, () => {
      const cases = all.filter(c => c.u === u);
      expect(cases.length).toBeGreaterThan(50);
      for (const c of cases) { const r = run(c); if (JSON.stringify(r.got) !== JSON.stringify(r.want)) expect(JSON.stringify([c.a, r.got])).toBe(JSON.stringify([c.a, r.want])); }
      // of the seventeen fields a few give 0 or change nothing, so the changed run differs less often for these two
      expect(cases.filter(c => { const r = run(c, 1); return JSON.stringify(r.got) !== JSON.stringify(r.want); }).length).toBeGreaterThan(cases.length / (u === 'get' || u === 'set' ? 5 : 3));
    });
  }
});
