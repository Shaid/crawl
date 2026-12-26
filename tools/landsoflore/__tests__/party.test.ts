/** The party routines against the program (`rules_oracle/party.py`), made-up templates, records and items only. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules } from '../rules';
import { addMember, drawPanel, ITEMS, panelPlaces, record, RECORDS, type PanelOp, type PartyMemory } from '../party';

interface Add { seed: number; wanted: number; party: number[]; first: number; free: string; templates: string[]; ax: number; seedAfter: number; record: string; slot: number; made: [number, string][]; calls: (string | number)[][] }
interface Panel {
  member: number; record: string; items: Record<string, number>; props: Record<string, string>; classes: string; positions: number[]; level: number;
  window: number; current: number; count: number; casting: number; ops: (string | number)[][]; after: number;
}
const v = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/party.json.gz'))).toString()) as { add: Add[]; panel: Panel[] };
const w16 = (g: LolRules, a: number, x: number) => { g.fs[a] = x; g.fs[a + 1] = x >> 8; };
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const s16 = (n: number) => (n << 16) >> 16;

function add(c: Add, id = c.wanted) {
  const g = new LolRules({ call: () => 0 });
  g.w16(0x3e0c, c.seed); g.w16(0x3e0e, c.seed >>> 16);
  c.party.forEach((p, i) => w16(g, RECORDS + i * 0x82, p));
  for (let i = 0; i < 400; i++) w16(g, ITEMS + i * 16 + 0x0e, c.free[i] === '1' ? 0x8000 : 0);
  const before = g.fs.slice(ITEMS, ITEMS + 6400), calls: (string | number)[][] = [];
  const ok = addMember(g as PartyMemory, { templates: Uint8Array.from(c.templates.flatMap(t => [...hex(t)])), icons: new Uint8Array(256) }, id, {
    dice: (t, s) => g.roll(t, s),
    faces: (m, i) => { calls.push(['2d46:0034', m, i]); },
    itemScript: (m, item) => { calls.push(['07bc:047f', m, item]); },
  });
  const made: [number, string][] = [];
  for (let i = 0; i < 400; i++) {
    const now = g.fs.subarray(ITEMS + 16 * i, ITEMS + 16 * i + 16);
    if (Buffer.compare(now, before.subarray(16 * i, 16 * i + 16))) made.push([i, Buffer.from(now).toString('hex')]);
  }
  return { ok: ok ? 1 : 0, record: c.slot < 4 ? Buffer.from(record(g, c.slot)).toString('hex') : '', made, calls, seed: (g.u16(0x3e0c) | (g.u16(0x3e0e) << 16)) >>> 0 };
}

/** the program's calls in the form of the port's operations */
const theirs = (c: Panel): unknown[] => c.ops.flatMap((o): unknown[] => {
  const [name, ...a] = o as [string, ...number[]];
  if (name === 'box') return [{ op: 'box', x: a[0], y: a[1], w: a[2], h: a[3] }];
  if (name === 'shape') return a[1] === 0x6000 ? [{ op: 'shape', shape: a[0]! - 1, x: a[2], y: a[3] }] : [{ op: 'face', frame: s16(a[0]! - 1), x: a[2], y: a[3], grey: !!a[4] }];
  if (name === 'line') return [{ op: 'line', x1: a[0], y1: a[1], x2: a[2], y2: a[3], colour: a[4] }];
  if (name === 'fill') return [{ op: 'fill', x1: a[0], y1: a[1], x2: a[2], y2: a[3], colour: a[4] }];
  if (name === 'text') return [{ op: 'label', string: a[0], x: a[1], y: a[2], colour: a[3] }];
  if (name === 'dim') return [{ op: 'dim', x: a[0], y: a[1], w: a[2], h: a[3] }];
  if (name === 'number') return [{ op: 'number', x: a[0], y: a[1], value: s16(a[3]!) }];
  if (name === 'frame') return [{ op: 'frame', colour: a[4] }];
  return [];                                                  // the copy to the screen: checked apart
});

function panel(c: Panel, casting = c.casting): PanelOp[] {
  const g = new LolRules({ call: () => 0 });
  for (let i = 0; i < 4; i++) w16(g, RECORDS + i * 0x82, i < c.count ? 1 : 0);
  record(g, c.member).set(hex(c.record));
  for (const [i, t] of Object.entries(c.items)) w16(g, ITEMS + Number(i) * 16 + 0x0c, t);
  return drawPanel(g, c.member, hex(c.classes), { window: c.window, current: c.current, casting, reach: c.level, kinds: k => (c.props[k] ? hex(c.props[k]!) : undefined) });
}

describe('Lands of Lore party against the program', () => {
  it('adding a champion, with the items made for what they carry', () => {
    for (const c of v.add) {
      const r = add(c);
      expect(r.ok).toBe(c.ax);
      if (!c.ax) continue;
      expect(r.record).toBe(c.record);
      expect(r.made).toEqual(c.made);
      expect(r.calls).toEqual(c.calls.filter(x => x[0] === '2d46:0034' || x[0] === '07bc:047f'));
      expect(r.seed).toBe(c.seedAfter);
    }
    // null control: with no template of that number nothing is added
    expect(v.add.filter(c => c.ax && add(c, 99).ok).length).toBe(0);
  });

  it('a member\'s panel: the same operations in the same order', () => {
    let drew = 0;
    for (const c of v.panel) {
      expect(panel(c)).toEqual(theirs(c));
      if (c.ops.length) {
        drew++;
        expect(c.ops[c.ops.length - 1]!.slice(0, 5)).toEqual(['show', c.positions[c.member], 0x8f, 0x42, 0x22]);
      }
    }
    expect(drew).toBeGreaterThan(1000);
    // null control: a spell being cast darkens the hand, so turning it round changes the panels that are not dark already
    expect(v.panel.filter(c => c.ops.length && JSON.stringify(panel(c, c.casting ? 0 : 1)) !== JSON.stringify(theirs(c))).length).toBeGreaterThan(100);
  });

  it('one member stands in the middle', () => { expect(panelPlaces(1)).toEqual([167]); });
});
