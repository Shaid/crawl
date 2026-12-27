/** A member's page, its stat boxes and the exchange against the program (made-up strings; rules_oracle/rules32.py). */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { memberPage } from '../member';
import { exchangeWindow, pageText, pageWindow, PAGE_LIST, statWindow, type MemberWords } from '../member-windows';
import { awardKinds, type BoxData } from '../rules7';
import { dataHunkOf } from '../remake/data-hunk';
import { CHAR0, CHAR_SIZE } from '../rules';
import { A4V, StrictMem, g } from '../rules-mem';
import type { ServiceWindow } from '../service-windows';
import { codeHunks } from '../sound/tables';
import { EXE } from './retail';
import { load } from './vectors';

interface Seen { windows: (number | string)[][]; mark: number | null; acts: string[] }
interface Run { mode: number; who: number; count: number; keys: number[]; used: number; own: Record<string, number>; ri: number[]; fin: Record<string, number>; waits: Seen[] }
interface File { ov: Record<string, string>; names: Record<string, string>; ptr: Record<string, number>; a4: number; runs: Run[] }

describe.skipIf(!existsSync(EXE))('mm3 member page against the program', () => {
  const exe = existsSync(EXE) ? new Uint8Array(readFileSync(EXE)) : new Uint8Array(0);
  const data = existsSync(EXE) ? dataHunkOf(exe) : new Uint8Array(0);
  const file = load('member-page') as unknown as File;
  const box: BoxData = { awards: existsSync(EXE) ? awardKinds(codeHunks(exe).overlays[7]!) : [] };
  const pointed = new Map(Object.entries(file.ptr).map(([d, p]) => [p, file.names[d]!]));
  const words = (ov = file.ov): MemberWords => ({
    string: at => (at === 0x24a3 || at === 0x24a9 || at === 0x24af || at === 0x24b5 ? '' : must(ov[at.toString(16)], `string ${at.toString(16)}`)),
    pointed: p => must(pointed.get(p), `pointer ${p.toString(16)}`),
    // the made-up awards block of rules22: a letter and a digit each
    award: n => String.fromCharCode(65 + (n % 26), 48 + (n % 10)),
    flagsAward: n => box.awards[n] === 'flags',
    list: disp => (disp === PAGE_LIST ? A4V + disp : -1),
  });
  function must<T>(v: T | undefined, what: string): T { if (v === undefined) throw new Error(what); return v; }
  // the exchange's list stands on the program's stack: its address is nobody's to know
  const hide = (s: string) => s.replace(new RegExp(`${String.fromCharCode(5)}[ 0-9a-f]{8}`, 'g'), '#');
  const flat = (ws: ServiceWindow[]) => JSON.stringify(ws.map(w => [...w.open, ...w.texts.map(hide)]));
  /** the program prints the page again into its window when a box or a question closes */
  const seen = (s: Seen) => JSON.stringify(s.windows.map((w, i) => [...w.slice(0, 8), ...(i ? w.slice(8) : w.slice(-1)).map(t => hide(String(t)))]));

  const compare = (w: MemberWords, spoil: (place: number) => number = p => p) => {
    let waits = 0, boxes = 0, exchanges = 0;
    const bad: string[] = [], opened = new Set<number>();
    for (const [i, v] of file.runs.entries()) {
      const init: Record<string, number> = {};
      for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
      for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
      const m = new StrictMem(init, {});
      let used = 0, place = 0, index = 0, page: ServiceWindow | null = null;
      const check = (over: ServiceWindow | null) => {
        if (used >= v.used) throw new Error('out of keys');
        const want = v.waits[used]!;
        // after another member is chosen the program prints only the page's body over its window: the same picture
        const last = String(want.windows[0]!.at(-1));
        const shown = last.includes(String.fromCharCode(5)) ? page! : { open: page!.open, texts: [pageText(m, w, spoil(place), index)] };
        const have = flat(over ? [shown, over] : [shown]);
        const theirs = seen(want);
        waits++;
        if (have !== theirs) {
          const at = [...have].findIndex((c, k) => c !== theirs[k]);
          bad.push(`${i} wait ${used} at ${at}: ${JSON.stringify(have.slice(at - 40, at + 60))} / ${JSON.stringify(theirs.slice(at - 40, at + 60))}`);
        }
        return v.keys[used++]!;
      };
      try {
        memberPage(m, v.who, {
          page: (c: number, _: number, at: number) => {
            place = c; index = at;
            page = pageWindow(m, w, spoil(place), index);
            return check(null);
          },
          exchange: () => { exchanges++; return check(exchangeWindow(m, w)); },
          stat: (c: number, k: number) => { boxes++; opened.add(k); check(statWindow(m, w, box, spoil(c), k)); },
          items: (ch: number) => ({ used: false, member: (ch - g(CHAR0)) / CHAR_SIZE }),
          key: () => { throw new Error('item screen'); },
          note: () => {},
        } as never);
      } catch (e) {
        if ((e as Error).message !== 'out of keys') bad.push(`${i}: ${(e as Error).message} ${(e as Error).stack!.split(String.fromCharCode(10)).slice(1, 6).join(" | ")}`);
      }
      if (used !== v.used) bad.push(`${i}: ${used} keys of ${v.used}`);
      for (const [d, x] of Object.entries(v.fin)) if (m.r8(A4V + Number(d)) !== x) { bad.push(`${i}: memory ${d}`); break; }
    }
    return { bad, waits, boxes, exchanges, opened: opened.size };
  };

  it('shows the same windows at every key wait', () => {
    const r = compare(words());
    expect(r.bad.slice(0, 3)).toEqual([]);
    expect(r.bad.length).toBe(0);
    expect(r.boxes).toBeGreaterThan(100);
    expect(r.exchanges).toBeGreaterThan(20);
    expect(r.opened).toBe(20);
    console.log(`member page: ${file.runs.length} runs, ${r.waits} key waits, ${r.boxes} stat boxes, ${r.exchanges} exchange waits`);
  }, 200000);

  it('fails with every string changed, and with another member', () => {
    const changed = Object.fromEntries(Object.entries(file.ov).map(([k, v]) => [k, `${v}x`]));
    expect(compare(words(changed)).bad.length).toBeGreaterThan(file.runs.length / 2);
    expect(compare(words(), p => (p + 1) % 8).bad.length).toBeGreaterThan(file.runs.length / 2);
  }, 200000);
});
