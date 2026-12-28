/** The arena's windows at every key wait, against the program on made-up strings (rules_oracle/rules43.py). */
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { arena, type ArenaStage } from '../arena';
import { arenaWindow } from '../arena-windows';
import { dataHunkOf } from '../remake/data-hunk';
import { ImageMem } from '../image-mem';
import { removeItem } from '../items';
import { compactPack } from '../loot';
import { StrictMem } from '../rules-mem';
import { EXE } from './retail';

type Item = [string, number, number, number, number];
interface Wait { windows: [number[], ...string[]][]; list: Item[]; clicks: number[] }
interface Run { wr: number[]; own: Record<string, number>; ri: number[]; keys: number[]; waits: Wait[]; seen: string[]; ov: Record<string, string>; name: string; square: string[]; place: number[] }
const file = (dir: string) => new URL(`../rules_oracle/${dir}/arena-windows.json.gz`, import.meta.url);
const full = file('generated');
const FILE = !process.env.MM3_COMMITTED && existsSync(full) ? full : file('vectors');
/** the click tables in force: the two buttons' and the whole screen's (`R+0xBE2A`) */
const BUTTONS = -0x3000, ANYWHERE = -0x303a;

describe.skipIf(!existsSync(EXE))('mm3 windows of the arena against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const { a4, runs, packs } = JSON.parse(gunzipSync(readFileSync(FILE)).toString()) as { a4: number; runs: Run[]; packs: { rec: string; slot: number; removed: string; packed: string }[] };
  type Twist = 'string' | 'window' | 'place' | 'wins' | 'answer' | null;

  const run = (v: Run, twist: Twist = null) => {
    const init: Record<string, number> = {};
    for (const d of v.ri) init[a4 + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[a4 + Number(d)] = x;
    // the list's own places, which the routine leaves as they are, are read by the recorder only
    [6, 8, 10, 12, 20, 22, 24, 26].forEach((o, i) => { init[a4 - 0x3b64 + o] = 0; init[a4 - 0x3b64 + o + 1] = v.place[i]!; });
    const m = new StrictMem(init, Object.fromEntries(v.wr.map(d => [a4 + d, 0]))), got: Wait[] = [], calls: string[] = [];
    const words = {
      string: (at: number) => (twist === 'string' ? '.' : '') + v.ov[String(at)]!, name: () => v.name,
      square: (i: number) => v.square[i]!, list: (disp: number) => (a4 + disp) >>> 0,
    };
    const show = (s: ArenaStage) => {
      const w = arenaWindow(m, twist === 'wins' && s.at === 'won' ? { ...s, wins: s.wins + 1 } : s, words);
      const open = twist === 'window' ? w.open.map((n, k) => (k === 1 ? n + 1 : n)) : w.open;
      const table = w.asks ? BUTTONS : ANYWHERE;
      got.push({ windows: [[open, ...w.texts]], list: w.picture.map(p => [p.file, p.x + (twist === 'place' ? 1 : 0), p.y, p.flags, p.frame]), clicks: v.waits[got.length]?.clicks.map((_, i) => (i ? v.waits[got.length]!.clicks[i]! : table)) ?? [] });
    };
    const keys = [...v.keys];
    arena(m, {
      enter: () => {
        for (;;) {
          show({ at: 'door' });
          const k = keys.shift() ?? 0;
          if (k === 0 || k === 0x59) return twist !== 'answer';
          if (k === 1 || k === 27 || k === 0x4e) return twist === 'answer';
        }
      },
      told: show,
      loadMap: () => { calls.push('loadMap'); }, entrance: () => { calls.push('entrance'); },
    });
    const same = JSON.stringify(got) === JSON.stringify(v.waits) && JSON.stringify(calls) === JSON.stringify(v.seen.filter(s => s !== 'print'));
    return { same, got, calls };
  };

  it('shows the program\'s windows, words, pictures and click areas at every wait, in its order', () => {
    const bad = runs.map((v, i) => [i, v, run(v)] as const).filter(([, , r]) => !r.same);
    console.log('mm3 arena windows: runs', runs.length, 'waits', runs.reduce((n, v) => n + v.waits.length, 0), 'different', bad.length);
    expect(bad.slice(0, 1).map(([i, v, r]) => JSON.stringify([i, r.got, v.waits, r.calls, v.seen]))).toEqual([]);
    // each of the four was met
    const last = runs.map(v => v.waits.at(-1)!.windows[0]!);
    expect(last.filter(w => w.length === 4).length).toBeGreaterThan(40);
    expect(last.filter(w => w.length === 2).length).toBeGreaterThan(40);
    expect(runs.filter(v => v.seen.includes('print')).length).toBeGreaterThan(20);
    expect(runs.filter(v => v.seen.join() === 'entrance').length).toBeGreaterThan(5);
  });

  it('can tell a wrong version apart', () => {
    for (const twist of ['string', 'window', 'place'] as const) expect(runs.filter(v => run(v, twist).same).length).toBe(0);
    const differs = (v: Run, twist: Twist) => { try { return !run(v, twist).same; } catch { return true; } };
    for (const twist of ['wins', 'answer'] as const) expect(runs.filter(v => differs(v, twist)).length).toBeGreaterThan(20);
  });

  it('takes a thing out of a pack and closes the gaps as the program does', () => {
    const at = a4 - 0xc78;
    const after = (v: typeof packs[number], work: (m: ImageMem) => void) => {
      const m = new ImageMem();
      Buffer.from(v.rec, 'hex').forEach((b, i) => { m.w8(at + i, b); });
      work(m);
      return createHash('sha256').update(Uint8Array.from({ length: 0x130 }, (_, i) => m.r8(at + i))).digest('hex').slice(0, 16);
    };
    expect(packs.length).toBeGreaterThanOrEqual(120);
    expect(packs.filter(v => after(v, m => { removeItem(m, at, v.slot); }) !== v.removed).length).toBe(0);
    expect(packs.filter(v => after(v, m => { compactPack(m, at); }) !== v.packed).length).toBe(0);
    // null controls: the place beside it, and a pack left as it is
    expect(packs.filter(v => after(v, m => { removeItem(m, at, (v.slot + 1) % 18); }) === v.removed).length).toBe(0);
    expect(packs.filter(v => after(v, () => {}) === v.packed).length).toBeLessThan(5);
  });
});
