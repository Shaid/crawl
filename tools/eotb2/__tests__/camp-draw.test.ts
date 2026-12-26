/** The camp's drawing calls against START.EXE (`rules_oracle/camp_draw.py`), on made-up menus, words and members. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Draw, nothingShown, windowKey, type Far, type Op } from '../camp-draw.ts';
import { chooseMember, openSpells, partyScrolls, offered as notInBook, type CampAsk } from '../camp-spells.ts';
import { Game2 } from '../remake/rules.ts';

type Vector = { kind: string; ops: Op[]; mem: [number, number[]][]; n?: number; id?: number; keys?: number[]; member?: number; priest?: number; ask?: CampAsk; full?: number };
const file = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/camp-draw.json.gz'))).toString()) as { words: string[]; buttons: number[][]; cases: Vector[] };
const words = new TextEncoder().encode(file.words.map(w => `${w}\0`).join('')), buttons = file.buttons.flat();
const far: Far = (segment, offset) => (segment === 0x243e ? buttons[offset] : segment === 0x28f7 ? words[offset] : 0) ?? 0;

function play(v: Vector, spoil?: (g: Game2) => void): Op[] {
  const g = new Game2({ call: () => 0 });
  for (const [o, b] of v.mem) g.d.set(b, o);
  spoil?.(g);
  const d = new Draw(g, far), keys = v.keys ?? [];
  if (v.kind === 'menu') d.menu(v.n!);
  else if (v.kind === 'message') d.message(v.id!);
  else if (v.kind === 'ask') {
    d.ask(v.id!);
    let at = 0;
    for (let i = 0; i < keys.length; i++) { d.askMove(at, at ^ 1); at ^= 1; }
  } else if (v.kind === 'window') {
    const w = openSpells(g, v.member!, !!v.priest), shown = nothingShown();
    d.menu(4);
    d.spells(w, shown);
    for (const key of keys) if (!windowKey(d, w, shown, key)) break;
  } else if (v.kind === 'choose') {
    const blocked: number[] = [];
    // the same test as the rules' chooser, which names those it offers
    chooseMember(g, v.ask!, who => { for (let c = 0; c < 6; c++) if (!who.includes(c) && g.u8(0xe608 + 0x159 * c + 1) & 1) blocked.push(c); return -1; });
    d.chooser(v.ask!, blocked);
  } else if (v.kind === 'scribe') {
    let who = -1;
    chooseMember(g, 0x31, offers => { who = offers[0]!; return who; });
    d.chooser(0x31, []);
    d.scrolls(notInBook(g, who, partyScrolls(g)).map(s => s.spell), 0);
  } else { d.select(10); d.hours(v.n!, !!v.full); }
  return d.ops;
}
const same = (a: Op[], b: Op[]) => {
  const n = a.findIndex((o, i) => JSON.stringify(o) !== JSON.stringify(b[i]));
  return n === -1 && a.length === b.length ? null : `op ${n}: ${JSON.stringify(a.slice(n, n + 2))} for ${JSON.stringify(b.slice(n, n + 2))} (${a.length}/${b.length})`;
};

describe('EOB2 camp windows: drawing calls equal START.EXE', () => {
  for (const kind of ['menu', 'message', 'ask', 'window', 'hours'] as const) {
    it(kind, () => {
      const wrong = file.cases.flatMap((v, i) => (v.kind === kind && same(play(v), v.ops) ? [[i, same(play(v), v.ops)]] : []));
      expect([wrong.length, wrong.slice(0, 4)]).toEqual([0, []]);
    });
  }
  it('another ink or face colour is caught', () => {
    for (const [at, value] of [[0xe606, 0], [0x628a, 0]] as const) {
      const caught = file.cases.filter(v => same(play(v, g => g.w8(at, value)), v.ops) !== null).length;
      expect(caught).toBeGreaterThan(20);
    }
  });
});
