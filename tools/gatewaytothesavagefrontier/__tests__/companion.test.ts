import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { changeUp, join, leave, type Companion } from '../companion.ts';

interface Join {
  party: string[]; current: number; id: number; morale: number; files: Record<'cha' | 'itm' | 'spc', string | null>;
  out: string[]; index: number; items: string[]; effects: string[]; done: [string, number][]; count: number;
}
const v: { joins: Join[]; leaves: { ids: number[]; current: number; out: number[]; index: number; count: number }[]; changes: { rates: number[]; record: string; out: string }[] } =
  JSON.parse(gunzipSync(readFileSync(new URL('../vectors/companion.json.gz', import.meta.url))).toString());
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const file = (s: string | null) => (s === null ? undefined : Uint8Array.from(Buffer.from(s, 'base64')));
const member = (h: string): Companion => ({ record: bytes(h), items: [], effects: [] });

function joined(c: Join, morale = c.morale) {
  const members = c.party.map(member);
  const done: [string, number][] = [];
  const at = (m: Companion) => members.indexOf(m);
  const note = (name: string) => (m: Companion) => { done.push([name, at(m) < 0 ? members.length : at(m)]); };
  const index = join(members, c.current, c.id, morale, c.files.cha === null ? undefined : { cha: file(c.files.cha)!, itm: file(c.files.itm), spc: file(c.files.spc) }, note('levels'), note('recalc'));
  const fresh = members.length > c.party.length ? members.at(-1)! : null;
  return { out: members.map((m) => hex(m.record)), index, items: fresh?.items.map(hex) ?? [], effects: fresh?.effects.map(hex) ?? [], done, count: members.length };
}

describe('companions (0x2E27C, 0x2E60A) and routine 0x80F', () => {
  it('joins as the game does, or not at all', () => {
    for (const c of v.joins) expect(joined(c)).toEqual({ out: c.out, index: c.index, items: c.items, effects: c.effects, done: c.done, count: c.count });
    expect(v.joins.some((c) => c.count === c.party.length)).toBe(true);
    expect(v.joins.filter((c) => c.count > c.party.length).length).toBeGreaterThan(80);
  });

  it('control: another morale gives another record', () => {
    expect(v.joins.every((c) => JSON.stringify(joined(c, c.morale ^ 0x40).out) !== JSON.stringify(c.out))).toBe(true);
  });

  it('takes the current member out', () => {
    for (const c of v.leaves) {
      const members = c.ids.map((id) => { const m = member('00'.repeat(0x1b2)); m.record[0x127] = id; return m; });
      const index = leave(members, c.current);
      expect({ out: members.map((m) => m.record[0x127]), index, count: members.length }).toEqual({ out: c.out, index: c.index, count: c.count });
    }
  });

  const changed = (c: { rates: number[]; record: string }, rates = c.rates) => {
    const data = new Uint8Array(0x8000);
    rates.forEach((n, i) => data.set([n >> 8, n & 255], 0x7ffe - 0x5dda + 2 * i));
    const r = bytes(c.record);
    changeUp(r, data);
    return hex(r);
  };

  it('changes coins upwards (0x36260)', () => {
    for (const c of v.changes) expect(changed(c)).toBe(c.out);
  });

  it('control: other rates give other coins', () => {
    const moved = v.changes.filter((c) => c.out !== c.record);
    expect(moved.length).toBeGreaterThan(100);
    expect(moved.filter((c) => changed(c, c.rates.map((n) => n + 1)) !== c.out).length).toBeGreaterThan(moved.length * 0.8);
  });
});
