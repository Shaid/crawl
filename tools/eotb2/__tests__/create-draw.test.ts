/** `create-draw.ts` against START.EXE's creation screens (`rules_oracle/create_screen.py`, made-up data only). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as draw from '../create-draw.ts';
import { Game2 } from '../remake/rules.ts';

interface Vector { ch: number; args: number[]; ops: (string | number)[][]; writes: [number, string][]; pokes: [number, string][]; tables: draw.CreateTables; marked?: boolean; frame?: number; sex?: number; script?: number[]; closed?: boolean }
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/create-screen.json.gz'))).toString()) as Record<string, Vector[]>;

const run: Record<string, (c: draw.Ctx, v: Vector) => void> = {
  button: (c, v) => draw.button(c, v.args[0]!, v.args[1]!, v.args[2]!),
  press: (c, v) => draw.press(c, v.args[0]!),
  slots: c => draw.slots(c),
  slotName: (c, v) => draw.slotName(c, v.args[0]!, v.args[1]!, v.args[2]!),
  sheet: (c, v) => draw.sheet(c, v.args[0]!, v.args[1]!),
  spin: (c, v) => draw.spin(c, v.ch, v.frame!),
  prompt: c => draw.prompt(c),
  slotPicture: (c, v) => draw.slotPicture(c, v.args[0]!),
  race: (c, v) => { draw.raceScreen(c, v.args[0]!, v.marked!); },
  class: (c, v) => { draw.classScreen(c, v.args[0]!, v.marked!); },
  alignment: (c, v) => { draw.alignmentScreen(c, v.args[0]!, v.marked!); },
  faces: (c, v) => {
    const s = draw.openFaces(c, v.ch, v.sex!);
    for (const code of v.script!) if (draw.facesInput(c, s, v.sex!, code)) break;
  },
  editor: (c, v) => {
    const e = draw.openEditor(c, v.ch);
    for (const code of v.script!) if (!draw.editorInput(c, e, code)) break;
  },
  view: (c, v) => {
    draw.view(c, v.ch);
    if (v.args[0] === 0x8007) draw.deleteMember(c, v.ch);
    else draw.press(c, 9);
  },
};
/** the lists keep their cursor and count in their records, and the unit writes its own loop variables: not compared */
const IGNORED = (o: number) => (o >= 0x1e2c && o < 0x1e6c) || (o >= 0x6c6c && o < 0x6c73) || o === 0x79e || o === 0x6389 || o === 0x62a5 || o === 0x62a6;

function play(name: string, v: Vector, change?: (g: Game2) => void): string | null {
  const g = new Game2({ call: () => 0 });
  for (const [o, h] of v.pokes) g.d.set(Buffer.from(h, 'hex'), o);
  change?.(g);
  const expected = g.d.slice();
  for (const [o, h] of v.writes) expected.set(Buffer.from(h, 'hex'), o);
  const c = draw.context(g, v.tables);
  run[name]!(c, v);
  const n = c.ops.findIndex((op, i) => JSON.stringify(op) !== JSON.stringify(v.ops[i]));
  if (n >= 0 || c.ops.length !== v.ops.length) {
    const at = n >= 0 ? n : c.ops.length;
    return `call ${at} of ${v.ops.length}: ${JSON.stringify(c.ops[at])} for ${JSON.stringify(v.ops[at])} (script ${v.script?.map(x => x.toString(16)).join(' ')})`;
  }
  const at = g.d.findIndex((b, i) => b !== expected[i] && !IGNORED(i));
  return at < 0 ? null : `byte ${at.toString(16)}: ${g.d[at]} for ${expected[at]} (script ${v.script?.map(x => x.toString(16)).join(' ')})`;
}

describe('EOB2 creation screens equal START.EXE', () => {
  for (const name of Object.keys(run)) {
    it(`${name}`, () => {
      expect(vectors[name]!.length).toBeGreaterThan(4);
      const wrong = vectors[name]!.map((v, i) => { const r = play(name, v); return r && `#${i} ${r}`; }).filter(Boolean);
      expect([wrong.length, wrong.slice(0, 3)]).toEqual([0, []]);
    });
  }
  it('null control: a changed strength, name or list entry is caught', () => {
    const strength = vectors['sheet']!.filter(v => play('sheet', v, g => { for (let c = 0; c < 4; c++) g.d[0xe608 + 0x159 * c + 0x0d]!++; }) !== null);
    expect(strength.length).toBe(vectors['sheet']!.length);
    const other = vectors['class']!.filter(v => play('class', v, g => { g.d[0x96f + 4 * (v.args[0]! >> 1)]! ^= 2; }) !== null);
    expect(other.length).toBeGreaterThan(10);
  });
});
