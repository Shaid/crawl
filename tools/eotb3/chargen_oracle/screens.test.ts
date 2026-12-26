/** The maker's screens against CHGEN.EXE's own drawing calls and writes on made-up tables (`screens.py`). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DS, MEMBERS, Maker, REC } from '../remake/chargen.ts';
import * as draw from '../remake/maker-draw.ts';

interface Case {
  ch: number; args: number[]; marked?: boolean; sex?: number; keys?: boolean; script?: number[]; closed?: boolean; frame?: number;
  ops: draw.Op[]; writes: [number, string][]; pokes: [number, string][]; tables: draw.ScreenTables;
}
const all = JSON.parse(gunzipSync(readFileSync(new URL('./vectors/screens.json.gz', import.meta.url))).toString()) as Record<string, Case[]> & { dataSegment: number };

/** the parts of the data segment the screens change that the port keeps */
const KEPT: [number, number][] = [[DS.records, DS.records + MEMBERS * REC], [DS.min - 0x20, DS.min + 14], [draw.A.menus, draw.A.menus + 0x40]];

type Unit = (c: draw.Ctx, k: Case) => boolean | void;
const UNITS: Record<string, Unit> = {
  button: (c, k) => draw.button(c, k.args[0]!, k.args[1]!, k.args[2]!),
  press: (c, k) => draw.press(c, k.args[0]!),
  slots: c => draw.slots(c),
  slotName: (c, k) => draw.slotName(c, k.args[0]!, k.args[1]!, k.args[2]!),
  sheet: (c, k) => draw.sheet(c, k.args[0]!, k.args[1]!),
  spin: (c, k) => draw.spin(c, k.ch, k.frame!),
  prompt: c => draw.prompt(c),
  slotPicture: (c, k) => draw.slotPicture(c, k.args[0]!),
  race: (c, k) => { draw.raceScreen(c, k.ch); },
  class: (c, k) => { draw.classScreen(c, k.args[0]!); },
  alignment: (c, k) => { draw.alignmentScreen(c, k.args[0]!); },
  faces: (c, k) => {
    const s = draw.openFaces(c, k.ch, k.sex!);
    for (const code of k.script!) if (draw.facesInput(c, s, k.sex!, code)) return true;
    return false;
  },
  editor: (c, k) => {
    const e = draw.openEditor(c, k.ch);
    for (const code of k.script!) if (!draw.editorInput(c, e, code)) return true;
    return false;
  },
  view: (c, k) => {
    draw.view(c, k.ch);
    const code = k.args[0]!;
    if (code === 0x8007) draw.deleteMember(c, k.ch);
    else draw.press(c, 9);
  },
};

/** the memory before and after, as the program had it and as the port left it */
function run(k: Case, unit: Unit): { ops: draw.Op[]; want: number[]; got: number[]; closed: boolean | void } {
  const before = new Uint8Array(0x10000);
  for (const [o, h] of k.pokes) before.set(Buffer.from(h, 'hex'), o);
  const want = before.slice();
  for (const [o, h] of k.writes) want.set(Buffer.from(h, 'hex'), o);
  const g = new Maker(before.slice()), c = draw.context(g, k.tables);
  const closed = unit(c, k);
  const kept = (m: Uint8Array) => KEPT.flatMap(([a, b]) => [...m.subarray(a, b)]);
  return { ops: c.ops, want: kept(want), got: kept(g.m), closed };
}

describe('the maker screens against CHGEN.EXE', () => {
  for (const [name, unit] of Object.entries(UNITS)) {
    it(name, () => {
      expect(all[name]!.length).toBeGreaterThan(0);
      for (const [i, k] of all[name]!.entries()) {
        const r = run(k, unit);
        expect(r.ops, `case ${i}`).toEqual(k.ops);
        expect(r.got, `case ${i} memory`).toEqual(r.want);
        if (name === 'faces' || name === 'editor') expect(!!r.closed, `case ${i} closed`).toBe(k.closed);
      }
    });
  }
  it('would tell a different screen apart', () => {
    let differ = 0, total = 0;
    for (const k of all.sheet!) { total++; if (JSON.stringify(run(k, (c, x) => draw.sheet(c, (x.args[0]! + 1) & 3, x.args[1]!)).ops) !== JSON.stringify(k.ops)) differ++; }
    for (const k of all.editor!) {
      total++;
      const r = run(k, (c, x) => { const e = draw.openEditor(c, x.ch); for (const code of x.script!) if (!draw.editorInput(c, e, code === 0x66 ? 0x5c : code)) return true; return false; });
      if (JSON.stringify(r.ops) !== JSON.stringify(k.ops)) differ++;
    }
    expect(differ).toBeGreaterThan(total / 2);
  });
});
