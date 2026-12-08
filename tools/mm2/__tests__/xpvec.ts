/**
 * Helpers for the explore commands' ports (`explore.ts`, inventory phase M3) against the oracle's whole-routine vectors (rules17 `exp*`, rules19 `exptrade`): the
 * port runs on the vector's strict memory with the same key script, over the same synthetic start pages, drawing into the oracle's cell model; it must read
 * only what the game read, write the same bytes, consume every key, log the same host calls and show the same picture at every key wait and at the end on
 * both pages. Needs the user's `mm2` for the strings (the code is never in the repository); without it the picture checks are left out.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrictMem } from '../rules-mem.ts';
import { GfxPages } from '../gfx-pages.ts';
import { TextLayer } from '../textlayer.ts';
import { type FeText, noText } from '../rules9.ts';
import { Mm2Exe } from '../../mm-classic/mm2/exe.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { startPages, unruns, same } from './picvec.ts';
import { type Xp, optionsScreen, exchangeCmd, dismissCmd, protectionPanel } from '../explore.ts';
import { viewCmd, castCmd } from '../sheet.ts';
import { ncDispatch } from '../ncspells.ts';

const EXE = resolve(RETAIL_DIR, 'mm2');
export const haveExe = existsSync(EXE);
const exe = haveExe ? new Mm2Exe(new Uint8Array(readFileSync(EXE))) : null;
export const text: FeText = exe ? { pea: s => exe.peaString(s), ovl: s => exe.ovlPea(s), code: a => exe.cstr(a - 0x100000) } : noText;

export type XpOpts = Record<string, boolean>;
/** the ported units (`expmkey` still runs on the interpreter: inventory R1) */
export const PORT: Record<string, (P: Xp, v: any, o: XpOpts) => number | void> = {
  expopts: P => optionsScreen(P),
  expexchange: P => exchangeCmd(P),
  expdismiss: P => dismissCmd(P),
  // rules21 `exppanel`: the right panel's redraw CODE+0x5E28 alone (the sheet's last redraw; no key wait)
  exppanel: P => protectionPanel(P),
  // the character sheet CODE+0x907A (Q / a member digit): rules17 `expsheet` with the typed number answered from `nums`, rules19 `exptrade` with the reader run
  expsheet: (P, v) => { const nums = [...v.nums]; P.num = () => (nums.length ? nums.shift()! : 0); return viewCmd(P, v.arg); },
  exptrade: (P, v) => viewCmd(P, v.arg),
  // rules22: the non-combat spell dispatcher CODE+0xCD90 alone (`expspell`) and inside the sheet's cast CODE+0x6E08 (`expcast`); the M screen CODE+0x223A of
  // spell 5 is the oracle's logged host call `mscreen` there (its port `automap.ts` has its own vectors, rules17 `expmkey` / rules23 `expmap`)
  expspell: (P, v) => { P.sub = mscreen(P); ncDispatch(P, v.arg); },
  expcast: (P, v) => { P.sub = mscreen(P); castCmd(P, v.arg >>> 0); },
};
const mscreen = (P: Xp) => (off: number) => { if (off !== 0x223a) throw new Error('sub ' + off.toString(16)); P.io.call('mscreen', []); return 0; };

export function playPort(v: any, unit: string, o: XpOpts = {}, keyDelta = false) {
  const m = new StrictMem(unruns(v.init), unruns(v.wpre));
  const pages = new GfxPages(startPages(v.seed));
  const keys = [...v.keys];
  if (keyDelta && keys.length) keys[0] = keys[0] === 0x1b ? 0x20 : 0x1b;
  const calls: [string, number[]][] = [], pics: number[] = [], blits: number[][] = [];
  const t = new TextLayer(m, { pages, calls, onBlit: (h, c, x, y) => { blits.push([h, c, x, y]); } });
  const ctxs: string[] = [];
  const P: Xp = {
    m, t, s: text,
    io: {
      key: ctx => { pics.push(pages.digest()); ctxs.push(ctx); if (!keys.length) throw new Error('key script exhausted'); return keys.shift()!; },
      call: (name, args) => { calls.push([name, args]); },
    },
  };
  let err: unknown = null, ret = 0;
  try { ret = (PORT[unit](P, v, o) as number) ?? 0; } catch (e) { err = e; }
  return { m, calls, pics, pages, err, ret, left: keys.length, blits, ctxs };
}
export function portAgrees(v: any, unit: string, o: XpOpts = {}, keyDelta = false): string | null {
  const r = playPort(v, unit, o, keyDelta);
  if (r.err) return String((r.err as Error).stack ?? r.err).split('\n').slice(0, 3).join(' | ');
  if (r.left) return `${r.left} keys left`;
  const fin = unruns(v.fin), got = r.m.changes();
  if (!same(got, fin)) {
    const ks = new Set([...Object.keys(fin), ...Object.keys(got)]);
    const d = [...ks].filter(k => fin[k] !== got[k]).slice(0, 6).map(k => `${Number(k) - 0x167ffe}:${got[k]}/${fin[k]}`);
    return 'writes ' + d.join(' ');
  }
  if (!same(r.calls, v.calls)) return 'calls ' + JSON.stringify(r.calls).slice(0, 200) + ' vs ' + JSON.stringify(v.calls).slice(0, 200);
  if (v.blits && !same(r.blits, v.blits)) return 'blits';
  if (haveExe) {
    if (!same(r.pics, v.pics)) { const i = r.pics.findIndex((p, k) => p !== v.pics[k]); return `pictures at the key waits (#${i} of ${v.pics.length})`; }
    if (!same(r.pages.rows(0), v.rows) || !same(r.pages.rows(1), v.rows1)) return 'final pictures';
  }
  if (v.ret !== undefined && ((r.ret ?? 0) & 0xffff) !== (v.ret & 0xffff)) return 'return value';
  return null;
}
