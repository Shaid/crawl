/** The camp's windows draw what the original draws (rules_oracle/camp_screen.py). */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import * as draw from '../camp-draw.ts';
import * as camp from '../camp.ts';

interface Vector { args: number[]; script: number[]; pokes: [number, string][]; strings: string[]; ops: draw.CampOp[]; tables: { buttons: number[][] } }
const all: Record<string, Vector[]> = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/camp-screen.json.gz'))).toString());

/** the port's calls and the part of the program's they are compared with */
function run(unit: string, v: Vector, d: Uint8Array): [draw.CampOp[], draw.CampOp[]] {
  const g = new Game({ call: () => 0 }, d), c = draw.campContext(g, v.tables.buttons, id => v.strings[id] ?? '');
  const [a = 0, b = 0, cc = 0, dd = 0, e = 0] = v.args;
  let want = v.ops;
  if (unit === 'menu') draw.menu(c, a);
  else if (unit === 'message') draw.message(c, a);
  else if (unit === 'info') draw.infoPage(c, a);
  // the question and its first mark; what the presses redraw is the loop's
  else if (unit === 'ask') { draw.ask(c, a); want = v.ops.slice(0, c.ops.length); }
  else if (unit === 'line') draw.spellLine(c, a, (b << 16) >> 16, !!cc, !!dd, !!e);
  else if (unit === 'memorise') {
    const w = camp.openMemorise(g, a, !!b);
    draw.memorise(c, w.level, w.cleric, w.have[w.level]!);
  } else if (unit === 'scribe') {
    const who = camp.chooseMember(g, 'scribe', null);
    const w = who.ch < 0 ? { text: who.text } : camp.openScribe(g, who.ch, camp.scrolls(g));
    if ('text' in w) draw.message(c, w.text);
    else draw.scribe(c, w.lines.map(l => l.spell));
  } else if (unit === 'bars') {
    c.page = g.u16(0x8115);
    if (cc) draw.pageBars(c, a, b); else draw.hitPoints(c, a, b, false);
  }
  else {
    draw.who(c, a, n => !!(g.u8(0xf580 + 0xf3 * n + 1) & 1));
  }
  return [c.ops, want];
}

function check(unit: string, v: Vector, spoil?: (d: Uint8Array) => void): string {
  const d = new Uint8Array(0x10000);
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  spoil?.(d);
  const [got, want] = run(unit, v, d);
  const n = Math.max(got.length, want.length);
  for (let i = 0; i < n; i++) if (JSON.stringify(got[i]) !== JSON.stringify(want[i])) return `op ${i}: ${JSON.stringify(got[i])} != ${JSON.stringify(want[i])}`;
  return '';
}

describe('EOB1 camp windows equal the original code', () => {
  for (const unit of Object.keys(all)) {
    it(unit, () => {
      expect(all[unit]!.length).toBeGreaterThan(10);
      const failed = all[unit]!.map((v, i) => [i, check(unit, v)] as const).filter(f => f[1]);
      if (process.env.SDBG && failed.length) console.log(unit, failed.length, failed.slice(0, Number(process.env.SDBG)).map(f => f.join(' | ')).join('\n'));
      expect(failed.length).toBe(0);
    });
  }
  it('null control: a wizard\'s intelligence off by one on the second side', () => {
    expect(all.info!.filter(v => check('info', v, d => { const o = 0xf580 + 0xf3 * v.args[0]! + 0x11; d[o] = d[o]! + 1; })).length).toBe(all.info!.length);
  });
  it('null control: another face colour is told apart', () => {
    expect(all.menu!.filter(v => check('menu', v, d => { d[0xf57e] = d[0xf57e]! ^ 1; })).length).toBe(all.menu!.length);
  });
});
