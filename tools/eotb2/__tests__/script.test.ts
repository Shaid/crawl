/** `remake/script.ts` against START.EXE (`rules_oracle/script.py`): made-up scripts byte for byte, and every scripted
 * square of the user's levels by the hash of the state it leaves, where the port knows all the script asks. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decompressInf, parseInfLevelData } from '../decode-inf.ts';
import { CH, H, linkLevelItems, loadItems } from '../items.ts';
import { M, noticeAll } from '../monsters.ts';
import { readDataSegment } from '../remake/exe.ts';
import { loadLevel2 } from '../remake/level.ts';
import { B, Game2 } from '../remake/rules.ts';
import { run, S, Unported } from '../remake/script.ts';

interface Vector { names: string[]; block: number; flags: number; pokes: [number, string][]; script: string; writes: [number, string][]; calls: (string | number)[][]; answer: number }
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/script.json.gz'))).toString()) as Vector[];
const ARGS: Record<string, number> = { print: 1, sound: 1, 'sound.at': 2, 'sound.door': 1, 'timer.on': 2, 'level.load': 2 };
/** the program hands the text routines far pointers; the port hands the offset in the script data */
const far = (at: number) => (at ? [at, S.seg] : [0, 0]);

function play(v: Vector, script = Uint8Array.from(Buffer.from(v.script, 'hex'))): string | null {
  const calls: (string | number)[][] = [];
  const g: Game2 = new Game2({ call: (name, args) => {
    if (name === 'monsters.update') noticeAll(g);                            // the program's runs in the harness
    else if (name === 'say') calls.push(['print', 0xf16e]);                        // a message with a member's name in it
    else if (name === 'dialogue.say') calls.push([name, args[0]!, ...far(args[1]!)]);
    else if (name === 'dialogue.ask') calls.push([name, args[0]!, ...args.slice(1).flatMap(far)]);
    else if (!name.startsWith('skip:') && !name.startsWith('picture') && name !== 'item.picked') calls.push([name, ...args.slice(0, ARGS[name] ?? 0)]);
    return name === 'dialogue.ask' ? v.answer : 0;
  } });
  for (const [o, h] of v.pokes) g.d.set(Buffer.from(h, 'hex'), o);
  g.d.set([0, 0, S.seg & 0xff, S.seg >> 8], 0x71c4);
  const expected = g.d.slice();
  for (const [o, h] of v.writes) expected.set(Buffer.from(h, 'hex'), o);
  g.script = script;
  g.names = v.names;
  run(g, v.block, v.flags);
  if (JSON.stringify(calls) !== JSON.stringify(v.calls)) return `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.calls)}`;
  // bytes 14 to 17 of a flying record are the far pointer to its routine, which the port keeps as a number
  const at = g.d.findIndex((c, i) => c !== expected[i] && !(i >= 0xcc5c && i < 0xcc5c + 180 && (i - 0xcc5c) % 18 >= 14));
  return at < 0 ? null : `byte ${at.toString(16)}: ${g.d[at]} for ${expected[at]} (script ${v.script.slice(28)})`;
}
const safe = (f: () => string | null) => { try { return f(); } catch (e) { return String(e); } };
/** a random script can run into bytes the port does not know; it stops there, which is not a comparison */
const stops = (r: string | null) => r !== null && r.startsWith('Error: a special scene');

describe('EOB2 script interpreter equals START.EXE', () => {
  it('on made-up scripts', () => {
    expect(vectors.length).toBeGreaterThan(700);
    const all = vectors.map((v, i) => { const r = safe(() => play(v)); return r === null || stops(r) ? r : `#${i} ${r}`; });
    expect(all.filter(stops).length).toBeLessThan(10);
    const wrong = all.filter(r => r !== null && !stops(r));
    expect([wrong.length, wrong.slice(0, 3)]).toEqual([0, []]);
  });
  it('goes past the two long sequences of instruction 0xE6, which change nothing', () => {
    for (const kind of [0xff, 0xfe]) {
      const g = new Game2({ call: () => 0 });
      const block = 40;
      g.w16(B.level, 1);
      g.w16(g.block(block) + 8, 1);
      g.script = Uint8Array.from([0, 0xe6, kind, 0xf7, 0xef, 3, 0xf1]);   // the sequence, set level flag 3, end
      run(g, block, 0x40);
      expect(g.u32(S.levelFlags + 4)).toBe(8);
    }
  });
  it('takes the two things of scene kind 5 from the party, and nothing else', () => {
    const g = new Game2({ call: () => 0 });
    g.w16(B.level, 1);
    g.w8(0xe608 + 1, 1);                                          // one member, three made-up things
    [[46, 5], [46, 4], [46, 6]].forEach(([type, value], i) => {
      g.w8(B.items + 14 * (i + 1) + 4, type!); g.w8(B.items + 14 * (i + 1) + 13, value!);
      g.w16(0xe608 + CH.inventory + 2 * (i + 2), i + 1);
    });
    g.w16(g.block(40) + 8, 1);
    g.script = Uint8Array.from([0, 0xe2, 5, 0, 0xf1]);
    run(g, 40, 0x40);
    expect([2, 3, 4].map(n => g.u16(0xe608 + CH.inventory + 2 * n))).toEqual([0, 2, 0]);
  });
  it('made-up scripts let spells fly, and a port that lets none is caught', () => {
    // a spell let fly shows as a flying record of the second sort (2) newly written
    const cast = vectors.filter(v => v.writes.some(([o, h]) => o <= 0xcc5c + 162 && o >= 0xcc5c && (o - 0xcc5c) % 18 === 0 && h.startsWith('02')));
    console.log(`made-up scripts that let a spell fly: ${cast.length}`);
    expect(cast.length).toBeGreaterThan(20);
    for (const v of cast) expect(safe(() => play(v, Uint8Array.from(Buffer.from(v.script, 'hex'), (b, i) => (i < 14 ? b : b === 0xdf ? 0xea : b))))).not.toBeNull();
  });
  it('null control: scripts with their set and clear flag instructions exchanged are caught', () => {
    const swapped = (v: Vector) => Uint8Array.from(Buffer.from(v.script, 'hex'), (b, i) => (i < 14 ? b : b === 0xf7 ? 0xf5 : b === 0xf5 ? 0xf7 : b));
    expect(vectors.filter(v => safe(() => play(v, swapped(v))) !== null).length).toBeGreaterThan(100);
  });
});

const DATA = join(import.meta.dirname, '../../../data/eotb2/dosvga');
const levels = JSON.parse(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/script-levels.json'), 'utf8')) as Record<string, Record<string, string>>;

describe.skipIf(!existsSync(join(DATA, 'START.EXE')))('EOB2 level scripts equal START.EXE on every square the port can finish', () => {
  const file = (n: string) => new Uint8Array(readFileSync(join(DATA, n)));
  it('the state left behind', () => {
    const ds = readDataSegment(file('START.EXE'));
    let same = 0, stopped = 0;
    const wrong: string[] = [], why = new Map<string, number>();
    for (const [level, squares] of Object.entries(levels)) {
      const inf = decompressInf(file(`LEVEL${level}.INF`)), maz = file(parseInfLevelData(inf).mazStem.toUpperCase());
      for (const [b, sha] of Object.entries(squares)) {
        const g: Game2 = new Game2({ call: name => { if (name === 'monsters.update') noticeAll(g); return name === 'dialogue.ask' ? 1 : 0; } }, ds.slice());   // the harness answers with the first
        g.w32(B.seed, 0x1234);                                        // the loader's dice, as `level.py` seeds them
        loadLevel2(g, Number(level), inf, maz);
        g.names = loadItems(g, file('ITEM.DAT'), file('ITEMTYPE.DAT'));
        for (let i = 0; i < 1024; i++) g.w16(g.block(i) + 6, 0);
        linkLevelItems(g);
        for (const [c, [race, cls]] of [[0, 0], [3, 4]].entries()) {        // the two made-up members of script.py
          const o = 0xe608 + 0x159 * c;
          g.w8(o + 1, 1); g.w8(o + 0x17, 14); g.w16(o + 0x1b, 50); g.w16(o + 0x1d, 50); g.w8(o + 0x21, race!); g.w8(o + 0x22, cls!);
          for (let i = 0; i < 3; i++) g.w8(o + 0x26 + i, 5);
        }
        g.w32(B.seed, 1234);
        g.w16(B.party, Number(b));
        g.w16(B.dir, 0);
        const mask = ((g.u16(g.block(Number(b)) + 4) & 0xfff8) >> 3) | 0xe0;
        try {
          run(g, Number(b), mask & -mask);
        } catch (e) {
          if (!(e instanceof Unported)) throw e;
          why.set(e.message, (why.get(e.message) ?? 0) + 1);
          stopped++;
          continue;
        }
        const block = (i: number) => { const at = g.block(i); return [...g.d.subarray(at, at + 8)]; };
        const state = Uint8Array.from([...Array.from({ length: 1024 }, (_, i) => block(i)).flat(), ...g.d.subarray(B.party, B.party + 4), ...g.d.subarray(S.levelFlags, S.levelFlags + 0x48),
          ...g.d.subarray(B.items, B.items + 8400), ...g.d.subarray(H.hand, H.hand + 2), ...g.d.subarray(M.base, M.base + M.size * M.count),
          ...Array.from({ length: 10 }, (_, i) => [...g.d.subarray(0xcc5c + 18 * i, 0xcc5c + 18 * i + 14)]).flat(), ...g.d.subarray(0xe608, 0xe608 + 6 * 0x159)]);
        if (createHash('sha256').update(state).digest('hex').slice(0, 16) === sha) same++;
        else wrong.push(`${level}:${b}`);
      }
    }
    console.log(`scripted squares: ${same} equal, ${stopped} stop at something not ported`, Object.fromEntries(why), wrong.length, 'differ');
    expect([wrong.length, wrong.slice(0, 12)]).toEqual([0, []]);
    expect(same).toBeGreaterThan(400);
  });
});
