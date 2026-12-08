/**
 * Helpers for the view redraw's port (`viewdraw.ts`, inventory phase M5) and M's (`automap.ts`) against the oracle's whole-routine vectors (`rules18.py`
 * `view3d`, `rules23.py` `viewsweep` / `viewmap` / `expmap`, `rules17.py` `expmkey`): the port runs on the vector's strict memory over the same synthetic
 * start pages, drawing into the oracle's cell model; it must read only what the game read, write the same bytes, log the same host calls (blits with the
 * whole frame, the night sky's pixels), show the same pictures and return the same D0. The sweep vectors keep page digests instead of rows (`d0` / `d1`).
 * Needs the user's `mm2` for the strings (the dark view's word); without it the picture checks are left out.
 */
import { StrictMem } from '../rules-mem.ts';
import { GfxPages } from '../gfx-pages.ts';
import { TextLayer } from '../textlayer.ts';
import { startPages, unruns, same } from './picvec.ts';
import { text, haveExe } from './xpvec.ts';
import { viewRedraw } from '../viewdraw.ts';
import { automapCmd } from '../automap.ts';
import type { Xp } from '../explore.ts';

export interface VvOpts { /** null control: the port sees another facing letter */ face?: boolean; keyDelta?: boolean }
export function playView(v: any, unit: string, o: VvOpts = {}) {
  const init = unruns(v.init);
  if (o.face) { const k = String(0x167ffe - 31153), L = [0x4e, 0x45, 0x53, 0x57]; if (k in init) init[k] = L[(L.indexOf(init[k]) + 1) & 3]; }
  const m = new StrictMem(init, unruns(v.wpre));
  const pages = new GfxPages(startPages(v.seed));
  const calls: [string, number[]][] = [], pics: number[] = [], blits: number[][] = [];
  const keys = [...(v.keys ?? [])];
  if (o.keyDelta && keys.length) keys[0] = keys[0] === 0x1b ? 0x20 : 0x1b;
  const t = new TextLayer(m, { pages, calls, onBlit: (h, c, x, y) => { blits.push([h, c, x, y]); } });
  const X: Xp = { m, t, s: text, io: { key: () => { pics.push(pages.digest()); if (!keys.length) throw new Error('key script exhausted'); return keys.shift()!; }, call: (n, a) => { calls.push([n, a]); } } };
  let err: unknown = null, ret = 0;
  try { ret = unit === 'expmkey' || unit === 'expmap' ? automapCmd(X) : viewRedraw(X); } catch (e) { err = e; }
  return { m, calls, pics, pages, err, ret, blits, left: keys.length };
}
export function viewAgrees(v: any, unit: string, o: VvOpts = {}): string | null {
  const r = playView(v, unit, o);
  if (r.err) return String((r.err as Error).stack ?? r.err).split('\n').slice(0, 3).join(' | ');
  if (r.left) return `${r.left} keys left`;
  const fin = unruns(v.fin), got = r.m.changes();
  if (!same(got, fin)) {
    const ks = new Set([...Object.keys(fin), ...Object.keys(got)]);
    const d = [...ks].filter(k => fin[k] !== got[k]).slice(0, 6).map(k => `${Number(k) - 0x167ffe}:${got[k]}/${fin[k]}`);
    return 'writes ' + d.join(' ');
  }
  if (!same(r.calls, v.calls)) { const i = r.calls.findIndex((c, k) => !same(c, v.calls[k])); return `calls #${i}: ${JSON.stringify(r.calls.slice(i, i + 3))} vs ${JSON.stringify(v.calls.slice(i, i + 3))}`; }
  if (v.blits && !same(r.blits, v.blits)) return 'blits';
  if (haveExe) {
    if (v.pics && !same(r.pics, v.pics)) return 'pictures at the key waits';
    if (v.rows && (!same(r.pages.rows(0), v.rows) || !same(r.pages.rows(1), v.rows1))) return 'final pictures';
    if (v.d0 !== undefined && (r.pages.digest(0) !== v.d0 || r.pages.digest(1) !== v.d1)) return 'final page digests';
  }
  if (v.ret !== undefined && ((r.ret ?? 0) & 0xffff) !== (v.ret & 0xffff)) return `return value ${r.ret & 0xffff} vs ${v.ret & 0xffff}`;
  return null;
}
