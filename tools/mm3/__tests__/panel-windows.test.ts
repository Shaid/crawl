/** The fight panel's text and the quick fight options against the program on made-up strings (rules_oracle/rules38.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { quickScreen, type FightHost } from '../fight';
import { markHeight, panelWindow, quickWindow, type PanelWords } from '../panel-windows';
import { dataHunkOf } from '../remake/data-hunk';
import { StrictMem } from '../rules-mem';
import { EXE } from './retail';

type Shown = (number | string)[];
interface Data {
  a4: number; ov: Record<string, string>; names: Record<string, string>;
  panel: { own: Record<string, number>; ri: number[]; text: string; fin: number[] }[];
  quick: { own: Record<string, number>; ri: number[]; keys: number[]; start: number; used: number; waits: Shown[][]; fin: number[] }[];
}
const FILE = new URL('../rules_oracle/vectors/panel-windows.json.gz', import.meta.url);

describe.skipIf(!existsSync(EXE))('mm3 fight panel and quick fight options against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const load = () => JSON.parse(gunzipSync(readFileSync(FILE)).toString()) as Data;
  const memory = (d: Data, v: { own: Record<string, number>; ri: number[] }) => {
    const init: Record<string, number> = {};
    for (const at of v.ri) init[d.a4 + at] = data[0x7ffe + at] ?? 0;
    for (const [at, x] of Object.entries(v.own)) init[d.a4 + Number(at)] = x;
    return new StrictMem(init, {});
  };
  const words = (d: Data, changed = false): PanelWords => ({
    string: at => (changed ? '.' : '') + d.ov[at.toString(16)]!, name: disp => d.names[String(disp)]!, list: disp => (d.a4 + disp) >>> 0,
  });

  const panels = (d: Data, changed = false) => d.panel.flatMap((v, n) => {
    const m = memory(d, v), got = panelWindow(m, words(d, changed));
    return got.texts[0] === v.text && markHeight(m) === v.fin[0] ? [] : [`panel ${n}: ${JSON.stringify(got.texts[0])} ${markHeight(m)} / ${JSON.stringify(v.text)} ${v.fin[0]}`];
  });

  const quicks = (d: Data, twist = false) => d.quick.flatMap((v, n) => {
    const m = memory(d, v), w = words(d, twist);
    let used = 0, next = 0, bad: string | null = null;
    const out = new Error('out');
    const host = {
      nextKey: (s: { member: number }) => {
        const theirs = v.waits[next++]!.map(x => JSON.stringify([...x.slice(0, 8), x[x.length - 1]]));
        const win = quickWindow(m, w, s.member), mine = JSON.stringify([...win.open, win.texts[0]!]);
        if (!bad && theirs[theirs.length - 1] !== mine) bad = `quick ${n} wait ${next - 1}: ${mine} / ${theirs.join()}`;
        if (used >= v.used) throw out;
        return v.keys[used++]!;
      },
    } as unknown as FightHost;
    try { quickScreen(m, host, v.start); } catch (e) { if (e !== out) throw e; }
    for (let k = 0; k < 8 && !bad; k++) {
      let got: number;
      try { got = m.r8(d.a4 - 0xc78 + 0x130 * k + 0x7c); } catch { continue; }
      if (got !== v.fin[k]) bad = `quick ${n}: action of ${k} ${got}/${v.fin[k]}`;
    }
    if (!bad && used !== v.used) bad = `quick ${n}: keys ${used}/${v.used}`;
    return bad ? [bad] : [];
  });

  it('composes the panel and puts the mark where the program does', () => { expect(panels(load()).slice(0, 4)).toEqual([]); });
  it('shows the quick fight options at every key wait', () => { expect(quicks(load()).slice(0, 4)).toEqual([]); });
  it('sees a changed string', () => {
    const d = load();
    expect(panels(d, true).length).toBe(d.panel.length);
    expect(quicks(d, true).length).toBe(d.quick.length);
  });
});
