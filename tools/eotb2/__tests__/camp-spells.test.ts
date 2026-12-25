/** Memorise, pray and scribe against START.EXE (`rules_oracle/camp_spells.py`), on made-up state and key presses. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { chooseMember, commitSpells, offered, openSpells, partyScrolls, scribe, spellKey, SPELL_KEYS, type CampAsk } from '../camp-spells.ts';
import { Game2 } from '../remake/rules.ts';

type Vector = { kind: 'choose' | 'window' | 'scribe'; ask?: CampAsk; member?: number; priest?: number; keys: number[]; mem: [number, number[]][]; written: [number, number][]; messages: number[]; ax: number };
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/camp-spells.json.gz'))).toString()) as Vector[];
/** the chooser's own loop (left and right move among those offered, 0x2B takes) */
const picker = (keys: number[]) => (who: number[]) => {
  let at = 0;
  for (const k of keys) { if (k === SPELL_KEYS.right) at = (at + 1) % who.length; else if (k === SPELL_KEYS.left) at = (at + who.length - 1) % who.length; else return who[at]!; }
  return who[at]!;
};

interface Seen { opened?: boolean; taken?: number; copied?: number }
function play(v: Vector, spoil?: (g: Game2) => void, seen?: Seen): string | null {
  const g = new Game2({ call: () => 0 });
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  spoil?.(g);
  const messages: number[] = [];
  let ax: number | undefined;
  if (v.kind === 'choose') {
    const r = chooseMember(g, v.ask!, picker(v.keys));
    if ('message' in r) { messages.push(r.message); ax = 0xffff; } else ax = r.member & 0xffff;
  } else if (v.kind === 'window') {
    const w = openSpells(g, v.member!, !!v.priest);
    if (seen) seen.opened = true;
    for (const k of v.keys) {
      const used = g.d.slice(0x6cf2, 0x6cfa).join();
      if (!spellKey(g, w, k)) break;
      if (seen && g.d.slice(0x6cf2, 0x6cfa).join() !== used) seen.taken = (seen.taken ?? 0) + 1;
    }
    commitSpells(g, w);
  } else {
    const keys = [...v.keys];
    const scrolls = partyScrolls(g);
    if (!scrolls.length) messages.push(0x32);
    else {
      let who = -1;
      const chosen = chooseMember(g, 0x31, offers => { keys.shift(); return offers[0]!; });
      if ('message' in chosen) messages.push(chosen.message); else who = chosen.member;
      if (who >= 0) {
        let list = offered(g, who, scrolls), cursor = 0;
        if (!list.length) messages.push(0x33);
        for (const k of keys) {
          if (!list.length) break;
          if (k === 0x6e) break;
          if (k === 0x62) cursor = (cursor + 1) % list.length;
          else if (k === 0x60) cursor = (cursor + list.length - 1) % list.length;
          else if (k === 0x2b || k === 0x3d || k === 0x61) {
            scribe(g, who, list[cursor]!);
            if (seen) seen.copied = (seen.copied ?? 0) + 1;
            const gone = list[cursor]!;
            scrolls.splice(scrolls.indexOf(gone), 1);
            list = offered(g, who, scrolls);
            cursor = 0;
          }
        }
      }
    }
  }
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    // the scribe window's colours and redraw marks, and the chooser's redraw mark
    if (o === 0x62a5 || o === 0x6389 || o === 0x6c74 || o === 0x0ba7 || (o >= 0x0b98 && o < 0x0bb0) || (o >= 0x1d00 && o < 0x1e00)) continue;
    const want = written.get(o) ?? before[o]!;
    if (g.d[o] !== want && !(spoil && g.d[o] !== before[o] && !written.has(o))) return `byte ${o.toString(16)}: ${g.d[o]} for ${want}`;
  }
  if (ax !== undefined && ax !== v.ax) return `answer ${ax} for ${v.ax}`;
  if (v.kind !== 'window' && JSON.stringify(messages) !== JSON.stringify(v.messages)) return `messages ${JSON.stringify(messages)} for ${JSON.stringify(v.messages)}`;
  return null;
}

describe('EOB2 memorise, pray and scribe equal START.EXE', () => {
  for (const kind of ['choose', 'window', 'scribe'] as const) {
    it(kind, () => {
      const wrong = vectors.map((v, i) => [i, v.kind === kind ? play(v) : null] as const).filter(r => r[1] !== null);
      expect([wrong.length, wrong.slice(0, 5)]).toEqual([0, []]);
    });
  }
  it('the vectors get there, and a wrong wisdom, book or level is caught', { timeout: 60000 }, () => {
    const seen = vectors.map(v => { const s: Seen = {}; play(v, undefined, s); return s; });
    const messages: Record<number, number> = {};
    for (const v of vectors) for (const m of v.messages) messages[m] = (messages[m] ?? 0) + 1;
    const taken = seen.filter(s => s.taken).length, copied = seen.filter(s => s.copied).length;
    console.log(vectors.length, { taken, copied, messages });
    expect([taken > 100, copied > 50, [0x18, 0x19, 0x32, 0x33].every(m => messages[m]! > 0)]).toEqual([true, true, true]);
    const caught = (spoil: (g: Game2) => void) => vectors.filter(v => play(v, spoil) !== null).length;
    const each = (f: (g: Game2, m: number) => void) => (g: Game2) => { for (let c = 0; c < 6; c++) f(g, 0xe608 + 0x159 * c); };
    expect(caught(each((g, m) => g.w8(m + 0x13, 18)))).toBeGreaterThan(20);
    expect(caught(each((g, m) => g.w32(m + 0xd9, 0x55555555)))).toBeGreaterThan(20);
    expect(caught(each((g, m) => g.w8(m + 0x26, 1)))).toBeGreaterThan(20);
  });
});
