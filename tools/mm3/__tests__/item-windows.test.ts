/** The item screen's messages, questions and short notices against the program (made-up strings and state; rules_oracle/rules30.py). */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { itemScreen, type ItemMode, type ItemMsg } from '../items';
import { CONFIRM_LIST, PROMPT_LIST, confirmWindow, itemNotice, promptWindow, shortNotice, type ItemWords } from '../item-windows';
import { CHAR0, CHAR_SIZE } from '../rules';
import { dataHunkOf } from '../remake/data-hunk';
import { A4V, StrictMem, g } from '../rules-mem';
import type { ServiceWindow } from '../service-windows';
import { EXE } from './retail';
import { load } from './vectors';

type Shown = (number | string)[] | null;
interface Run { mode: ItemMode; member: number; keys: number[]; used: number; own: Record<string, number>; ri: number[]; waits: Shown[] }
interface File { ov: Record<string, string>; names: Record<string, string>; a4: number; runs: Run[]; short: { args: [number, number, number]; waits: Shown[] }[] }

const flat = (w: ServiceWindow): (number | string)[] => [...w.open, ...w.texts];
/** the prompt's list stands on the program's stack: only that a list is named there is compared */
const norm = (s: Shown) => s && s.map(x => (typeof x === 'string' ? x.replace(new RegExp(`${String.fromCharCode(5)}([ 0-9a-f]{8})`, 'g'), (all, h: string) => (parseInt(h.trim(), 16) === A4V + CONFIRM_LIST ? all : '\x05L')) : x));

describe.skipIf(!existsSync(EXE))('mm3 item screen windows against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const file = load('item-windows') as unknown as File;
  const words = (ov = file.ov): ItemWords => ({
    string: (k, at) => { const s = ov[`${k}:${at.toString(16)}`]; if (s === undefined) throw new Error(`string ${k}:${at.toString(16)}`); return s; },
    name: disp => { const s = file.names[String(disp)]; if (s === undefined) throw new Error(`name ${disp.toString(16)}`); return s; },
    list: disp => (disp === PROMPT_LIST ? 0 : A4V + disp),
  });
  /** the port's run: what it puts up at each key wait it shares with the program, by kind */
  const run = (v: Run, w: ItemWords, member = (n: number) => n) => {
    const init: Record<string, number> = {};
    for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
    const m = new StrictMem(init, {});
    let used = 0, msg: ItemMsg | null = null;
    const got: { at: number; kind: string; window: (number | string)[] }[] = [];
    try {
      itemScreen(m, g(CHAR0) + v.member * CHAR_SIZE, v.mode, {
        key: wait => {
          if (used >= v.used) throw new Error('out of keys');
          // the harness of this file stubs what an identified item does: item-page.test.ts compares it
          if (wait.want === 'message') { const win = msg && msg.what !== 'identified' && itemNotice(m, w, v.mode, member(wait.member), msg); if (win) got.push({ at: used, kind: msg!.what, window: flat(win) }); }
          else if (wait.want === 'confirm') got.push({ at: used, kind: `ask ${wait.deal ?? 'discard'}`, window: flat(confirmWindow(m, w, v.mode, { ...wait, member: member(wait.member) })) });
          else if (wait.want === 'row') got.push({ at: used, kind: 'row', window: flat(promptWindow(w, v.mode, wait.command)) });
          return v.keys[used++]!;
        },
        note: n => { msg = n; },
        use: () => {},
      });
    } catch (e) { if ((e as Error).message !== 'out of keys') throw e; }
    return { got, used };
  };
  const compare = (w: ItemWords, member?: (n: number) => number) => {
    const count: Record<string, number> = {}, bad: string[] = [];
    for (const [i, v] of file.runs.entries()) {
      let r;
      try { r = run(v, w, member); } catch (e) { bad.push(`${i}: ${String(e).slice(0, 120)}`); continue; }
      if (r.used !== v.used) bad.push(`${i} mode ${v.mode}: keys ${r.used}/${v.used}`);
      for (const x of r.got) {
        // the wait that the program's key list ends in is shown but never answered
        const want = norm(v.waits[x.at] ?? null);
        if (!want) continue;
        count[x.kind] = (count[x.kind] ?? 0) + 1;
        const have = norm(x.window);
        if (JSON.stringify(have) !== JSON.stringify(want)) bad.push(`${i} mode ${v.mode} wait ${x.at} ${x.kind}: ${JSON.stringify(have).slice(0, 160)} / ${JSON.stringify(want).slice(0, 160)}`);
      }
    }
    return { count, bad };
  };
  it('puts up what the program puts up', () => {
    const r = compare(words());
    if (process.env.COUNT) console.log(r.count);
    expect(r.bad.length).toBe(0);
    expect(r.bad.slice(0, 8)).toEqual([]);
    expect(Object.values(r.count).reduce((a, b) => a + b, 0)).toBeGreaterThan(300);
    expect(Object.keys(r.count).length).toBeGreaterThan(15);
  }, 120000);
  it('gives the short notices', () => {
    expect(file.short.length).toBe(12);
    for (const s of file.short) expect(flat(shortNotice(words(), ...s.args))).toEqual(s.waits[0]);
  });
  it('fails on a changed string and on another member', () => {
    const changed = compare(words(Object.fromEntries(Object.entries(file.ov).map(([k, v]) => [k, `${v} `]))));
    expect(changed.bad.length).toBeGreaterThan(100);
    expect(compare(words(), n => (n + 1) % 2).bad.length).toBeGreaterThan(20);
    const s = file.short[0]!;
    expect(flat(shortNotice(words(), (s.args[0] + 1) % 3, s.args[1], s.args[2]))).not.toEqual(s.waits[0]);
  }, 120000);
});
