/**
 * Helpers for the town services' screens as TypeScript ports (`tools/mm2/services.ts`, inventory phase M4) against the oracle's whole-routine vectors
 * (`rules_oracle/rules17.py` units `pic*`, game-rules 24): the port runs on the vector's strict memory with the same key, typed-number and battle scripts, over the
 * same synthetic start pages and synthetic str.dat, drawing into the oracle's cell model; it must read only what the game read, write the same bytes, consume every
 * key, log the same host calls and blits and show the same picture at every key wait and at the end on both pages, and return the same D0.
 *
 * The view redraw CODE+0x53A0 the services' cleanup calls (inventory R5, not ported here) is the host's: in this test it runs on the 68000 interpreter (a test oracle)
 * over the same memory, pages and call log. Needs the user's `mm2` (strings and, for that redraw, code); without it the file's tests skip.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrictMem } from '../rules-mem.ts';
import { GfxPages } from '../gfx-pages.ts';
import { TextLayer } from '../textlayer.ts';
import { Machine } from '../cpu.ts';
import { type Xp } from '../explore.ts';
import { SERVICE_PORT } from '../services.ts';
import { startPages, unruns, same, synthStrdat, img, have } from './picvec.ts';
import { text } from './xpvec.ts';

export const haveSvc = have;
export interface SvcOpts { keyDelta?: boolean; noView?: boolean; /** add 1 to a start byte (A4-relative) */ bump?: number; /** the first battle outcome flipped */ victDelta?: boolean }

export function playSvc(v: any, unit: string, o: SvcOpts = {}) {
  const init = unruns(v.init);
  if (o.bump !== undefined) { const k = String(0x167ffe + o.bump); if (k in init) init[k] = (init[k] + 1) & 0xff; }
  const m = new StrictMem(init, unruns(v.wpre));
  const pages = new GfxPages(startPages(v.seed));
  const keys = [...v.keys], nums = [...v.nums], vict = [...v.vict];
  if (o.keyDelta && keys.length) keys[0] = keys[0] === 0x1b ? 0x20 : 0x1b;
  if (o.victDelta && vict.length) vict[0] = vict[0] ? 0 : 1;
  const calls: [string, number[]][] = [], pics: number[] = [], blits: number[][] = [], ctxs: string[] = [];
  const t = new TextLayer(m, { pages, calls, onBlit: (h, c, x, y) => { blits.push([h, c, x, y]); } });
  const str = synthStrdat(v.seed);
  const P: Xp = {
    m, t, s: text,
    io: {
      key: ctx => { pics.push(pages.digest()); ctxs.push(ctx); if (!keys.length) throw new Error('key script exhausted'); return keys.shift()!; },
      call: (name, args) => { calls.push([name, args]); },
    },
    num: () => (nums.length ? nums.shift()! : 0),
    battle: () => (vict.length ? vict.shift()! : 0),
    file: n => (/str\.dat$/i.test(n) ? str : null),
  };
  if (!o.noView) P.view = () => {
    const mc = new Machine(img!, m, {
      key: () => { throw new Error('a key inside the view redraw'); }, calls, pages,
      onBlit: (h, c, x, y) => { blits.push([h, c, x, y]); },
    }, () => true);
    mc.handles = t.handles;
    try { return mc.call(0x53a0, []) & 0xffff; } finally { t.handles = mc.handles; }
  };
  let err: unknown = null, ret = 0;
  try { ret = SERVICE_PORT[unit](P, v.arg ?? 0) ?? 0; } catch (e) { err = e; }
  return { m, calls, pics, pages, err, ret, left: keys.length, blits, ctxs };
}

export function svcAgrees(v: any, unit: string, o: SvcOpts = {}): string | null {
  const r = playSvc(v, unit, o);
  if (r.err) return String((r.err as Error).stack ?? r.err).split('\n').slice(0, 3).join(' | ');
  if (r.left) return `${r.left} keys left`;
  const fin = unruns(v.fin), got = r.m.changes();
  if (!same(got, fin)) {
    const ks = new Set([...Object.keys(fin), ...Object.keys(got)]);
    const d = [...ks].filter(k => fin[k] !== got[k]).slice(0, 6).map(k => `${Number(k) - 0x167ffe}:${got[k]}/${fin[k]}`);
    return 'writes ' + d.join(' ');
  }
  if (!same(r.calls, v.calls)) {
    const i = r.calls.findIndex((c, k) => !same(c, v.calls[k]));
    return `calls #${i}: ${JSON.stringify(r.calls.slice(i, i + 3))} vs ${JSON.stringify(v.calls.slice(i, i + 3))}`;
  }
  if (v.blits && !same(r.blits, v.blits)) return 'blits';
  if (!same(r.pics, v.pics)) { const i = r.pics.findIndex((p, k) => p !== v.pics[k]); return `pictures at the key waits (#${i} of ${v.pics.length}, ${r.ctxs[i]})`; }
  if (!same(r.pages.rows(0), v.rows) || !same(r.pages.rows(1), v.rows1)) return 'final pictures';
  if (v.ret !== undefined && ((r.ret ?? 0) & 0xffff) !== (v.ret & 0xffff)) return `return value ${r.ret & 0xffff} vs ${v.ret & 0xffff}`;
  return null;
}
export const haveFile = (u: string) => existsSync(resolve('tools/mm2/rules_oracle/generated', `${u}.json`)) || existsSync(resolve('tools/mm2/rules_oracle/vectors', `${u}.json.gz`));
void readFileSync;
