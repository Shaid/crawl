/** The item screen's page against the program (made-up strings, tables and state; rules_oracle/rules31.py). */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { itemScreen, type ItemMode } from '../items';
import { BUTTON_LIST, itemPage, rowList, type ItemPage } from '../item-page';
import { itemDetails, type ItemWords } from '../item-windows';
import { itemAreaRects } from '../item-page';
import { rectAt } from '../frame';
import { CHAR0, CHAR_SIZE } from '../rules';
import { dataHunkOf } from '../remake/data-hunk';
import { A4V, StrictMem, g } from '../rules-mem';
import { EXE } from './retail';
import { load } from './vectors';

interface Seen { panel: number[]; list: number[]; buttons: string; text: string; after: string | null; rows: number[][][]; arrows: number[][] }
interface Run { mode: ItemMode; member: number; keys: number[]; used: number; own: Record<string, number>; ri: number[]; waits: (Seen | null)[] }
interface Detail { slot: number; record: number; own: Record<string, number>; text: string }
interface Hit { own: Record<string, number>; x: number; y: number; got: number }
interface File { ov: Record<string, string>; names: Record<string, string>; a4: number; runs: Run[]; details: { ov: Record<string, string>; names: Record<string, string>; runs: Detail[] }; hits: Hit[] }

const LIST = new RegExp(`${String.fromCharCode(5)}[ 0-9a-f]{8}`, 'g');
const hide = (s: string) => s.replace(LIST, `${String.fromCharCode(5)}#`);

describe.skipIf(!existsSync(EXE))('mm3 item page against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const file = load('item-page') as unknown as File;
  const words = (ov = file.ov): ItemWords => ({
    string: (k, at) => { const s = ov[`${k}:${at.toString(16)}`]; if (s === undefined) throw new Error(`string ${k}:${at.toString(16)}`); return s; },
    name: disp => { const s = file.names[String(disp)]; if (s === undefined) throw new Error(`name ${disp.toString(16)}`); return s; },
    list: disp => (disp === BUTTON_LIST ? A4V + disp : disp),
  });
  /** the program's page as compared: the icons in the order the text names them */
  const flat = (p: ItemPage, after: string | null) => ({
    panel: p.windows[0].open, list: p.windows[1].open, buttons: hide(p.windows[0].texts[0]!), text: hide(p.windows[1].texts[0]!),
    after: after === null ? null : p.windows[1].texts[1],
    // one icon for every list the text names, in its order
    rows: [...p.windows[1].texts[0]!.matchAll(LIST)].map(([h]) => { const r = p.rows[parseInt(h.slice(1).trim(), 16) - rowList(0)]!; return [[r.x, r.y, r.flags, r.frame]]; }),
    arrows: p.arrows.map((f, n) => [f, n ? 53 : 15, 109]),
  });
  const compare = (w: ItemWords, member = (n: number) => n, spoil: (p: ItemPage) => ItemPage = p => p) => {
    let pages = 0;
    const bad: string[] = [], modes = new Set<number>(), chosen = { n: 0 };
    for (const [i, v] of file.runs.entries()) {
      const init: Record<string, number> = {};
      for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
      for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
      const m = new StrictMem(init, {});
      let used = 0, shown: ItemPage | null = null;
      try {
        itemScreen(m, g(CHAR0) + v.member * CHAR_SIZE, v.mode, {
          key: wait => {
            if (used >= v.used) throw new Error('out of keys');
            const want = v.waits[used];
            // the page is drawn at a command's wait and stands under the questions and notices that follow
            if (wait.want === 'command') {
              if ((wait.mark ?? -1) >= 0) chosen.n++;
              shown = itemPage(m, w, v.mode, member(wait.member), { page: wait.page, selected: wait.mark, category: wait.category ?? 0 });
            }
            if (want && shown) {
              pages++; modes.add(v.mode);
              const have = flat(spoil(shown), want.after);
              const a = JSON.stringify(have), b = JSON.stringify(want);
              if (a !== b) {
                const at = [...a].findIndex((c, k) => c !== b[k]);
                bad.push(`${i} mode ${v.mode} wait ${used} ${wait.want} at ${at}: ${a.slice(at - 40, at + 60)} / ${b.slice(at - 40, at + 60)}`);
              }
            }
            return v.keys[used++]!;
          },
          note: () => {},
          use: () => {},
        });
      } catch (e) { if ((e as Error).message !== 'out of keys') bad.push(`${i}: ${String(e).slice(0, 120)}`); }
    }
    return { pages, bad, modes: modes.size, chosen: chosen.n };
  };
  it('composes the program\'s page at every key wait', () => {
    const r = compare(words());
    if (process.env.COUNT) console.log(r.pages, r.modes, r.chosen);
    expect(r.bad.length).toBe(0);
    expect(r.bad.slice(0, 8)).toEqual([]);
    expect(r.pages).toBeGreaterThan(1200);
    expect(r.modes).toBeGreaterThanOrEqual(8);
    expect(r.chosen).toBeGreaterThan(100);
  }, 120000);
  const detail = (v: Detail, flip = 0) => {
    const d = file.details, w: ItemWords = { string: (k, at) => d.ov[`${k}:${at.toString(16)}`]!, name: at => d.names[String(at)]!, list: n => n };
    const init: Record<string, number> = {};
    for (const [k, x] of Object.entries(v.own)) init[A4V + Number(k)] = x;
    // a byte the harness did not set is the file's own: the class masks of items it did not draw
    return itemDetails(new StrictMem(init, {}), w, A4V + v.record, (v.slot + flip) % 18);
  };
  it('says what the program says of an identified item', () => {
    let same = 0;
    const bad: string[] = [];
    for (const [i, v] of file.details.runs.entries()) {
      try { const got = detail(v); if (got === v.text) same++; else bad.push(`${i}: ${JSON.stringify(got)} / ${JSON.stringify(v.text)}`); } catch (e) { bad.push(`${i}: ${String(e).slice(0, 100)}`); }
    }
    expect(bad.slice(0, 4)).toEqual([]);
    expect(same).toBe(300);
    expect(new Set(file.details.runs.map(v => v.text)).size).toBeGreaterThan(200);
    let other = 0;
    for (const v of file.details.runs) { try { if (detail(v, 1) !== v.text) other++; } catch { other++; } }
    expect(other).toBeGreaterThan(280);
  });
  it('takes a click where the program takes it', () => {
    const code = (v: Hit, shift = 0) => {
      const init: Record<string, number> = {};
      for (const [k, x] of Object.entries(v.own)) init[A4V + Number(k)] = x;
      const at = rectAt(itemAreaRects(new StrictMem(init, {})).map(a => a.rect), v.x + shift, v.y);
      return at;
    };
    // the program answers 1..5 for the buttons and 101.. for the second list; the screen reads them as 0..4 and 5..
    const want = (got: number) => (got === 0 ? -1 : got > 100 ? got - 96 : got - 1);
    const n = { same: 0, shifted: 0, hit: 0 };
    for (const v of file.hits) {
      const areas = (() => { const init: Record<string, number> = {}; for (const [k, x] of Object.entries(v.own)) init[A4V + Number(k)] = x; return itemAreaRects(new StrictMem(init, {})); })();
      const at = code(v), got = at < 0 ? -1 : areas[at]!.code;
      if (got === want(v.got)) n.same++;
      if (v.got) n.hit++;
      const moved = code(v, 12);
      if ((moved < 0 ? -1 : areas[moved]!.code) !== want(v.got)) n.shifted++;
    }
    expect(n.same).toBe(file.hits.length);
    expect(n.hit).toBeGreaterThan(100);
    expect(n.shifted).toBeGreaterThan(30);
  });
  it('fails on a changed string, another member and a moved icon', () => {
    expect(compare(words(Object.fromEntries(Object.entries(file.ov).map(([k, v]) => [k, `${v} `])))).bad.length).toBeGreaterThan(800);
    expect(compare(words(), n => (n + 1) % 2).bad.length).toBeGreaterThan(200);
    const moved = compare(words(), n => n, p => ({ ...p, rows: p.rows.map(r => ({ ...r, y: r.y + 1 })) }));
    expect(moved.bad.length).toBeGreaterThan(800);
  }, 120000);
});
