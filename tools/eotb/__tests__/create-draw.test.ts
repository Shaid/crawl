/** The character creation screens draw what the original draws and change the same bytes (rules_oracle/create_screen.py). */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import * as draw from '../create-draw.ts';

interface Vector { ch: number; args: number[]; pokes: [number, string][]; writes: [number, string][]; ops: draw.Op[]; tables: draw.CreateTables; highlight?: boolean; frame?: number; sex?: number; keys?: boolean; script?: number[]; closed?: boolean }
const all: Record<string, Vector[]> = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/create-screen.json.gz'))).toString());
const chr = (c: number) => 0xf580 + 0xf3 * c;

function run(unit: string, v: Vector, c: draw.Ctx): void {
  const [a = 0, b = 0] = v.args;
  if (unit === 'button') draw.button(c, a, b, v.args[2]!);
  else if (unit === 'press') draw.press(c, a);
  else if (unit === 'slots') draw.slots(c);
  else if (unit === 'slotName') draw.slotName(c, a, b, v.args[2]!);
  else if (unit === 'sheet') draw.sheet(c, a, b);
  else if (unit === 'spin') draw.spin(c, v.ch, v.frame!);
  else if (unit === 'prompt') draw.prompt(c);
  else if (unit === 'entering') draw.entering(c);
  else if (unit === 'slotPicture') draw.slotPicture(c, a);
  else if (unit === 'race') draw.raceScreen(c, v.ch, 0, v.highlight!);
  else if (unit === 'class') draw.classScreen(c, a, 0, v.highlight!);
  else if (unit === 'alignment') draw.alignmentScreen(c, a, 0, v.highlight!);
  else if (unit === 'faces') {
    const s = draw.openFaces(c, v.ch, v.sex!);
    const taken = v.script!.map(code => draw.facesInput(c, s, v.sex!, code, v.keys!));
    expect(taken.includes(true)).toBe(v.closed);
  } else {
    const e = draw.openEditor(c, v.ch);
    const open = v.script!.map(code => draw.editorInput(c, e, code));
    expect(open.includes(false)).toBe(v.closed);
  }
}

/** the first difference, or '' */
function check(unit: string, v: Vector, spoil?: (c: draw.Ctx) => void): string {
  const d = new Uint8Array(0x10000);
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const want = d.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  const c = draw.context(new Game({ call: () => 0 }, d), v.tables);
  spoil?.(c);
  run(unit, v, c);
  const n = Math.max(c.ops.length, v.ops.length);
  for (let i = 0; i < n; i++) if (JSON.stringify(c.ops[i]) !== JSON.stringify(v.ops[i])) return `op ${i}: ${JSON.stringify(c.ops[i])} != ${JSON.stringify(v.ops[i])}`;
  // the members and the faces taken; the rest of what the program writes is its own working storage
  for (let i = chr(0); i < chr(6); i++) if (want[i] !== d[i]) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  for (let i = 0x5eac; i < 0x5eb0; i++) if (want[i] !== d[i]) return `face ${i - 0x5eac}`;
  return '';
}

describe('EOB1 creation screens equal the original code', () => {
  for (const unit of Object.keys(all)) {
    it(unit, () => {
      expect(all[unit]!.length).toBeGreaterThan(2);
      const failed = all[unit]!.map((v, i) => [i, check(unit, v)] as const).filter(f => f[1]);
      if (process.env.SDBG && failed.length) console.log(unit, failed.length, failed.slice(0, Number(process.env.SDBG)).map(f => f.join(' | ')).join('\n'));
      expect(failed.length).toBe(0);
    });
  }
  it('null control: a screen one cell over is told apart', () => {
    const v = all.sheet!;
    expect(v.filter(x => check('sheet', { ...x, ops: x.ops.map(o => (o[0] === 'copy' ? ['copy', o[1] + 1, ...o.slice(2)] as draw.Op : o)) })).length).toBe(v.length);
  });
});
