/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * The user's files behind a scrubbed vector (`mm1-vector-word-byte`, game-rules 15.5).
 *
 * A committed vector holds no byte of the game's files: init bytes equal to them are listed as address runs `ri` with one SHA-1 `rih` of their values
 * (rules_oracle/units_gates.py `rscrub`, pass 7; rules_oracle/scrub_vectors.py for every earlier file), and the source `rs` = [overlay, MAZEDATA
 * screen] (pass-7 vectors: `args.ov` / `args.screen`); the older units' executed code snippets likewise as `rc` [instruction start, length] + `rch`.
 * `refill` puts the user's bytes back from MM.EXE (data segment image, code segment), the
 * overlay (data, code, bss) and the screen's MAZEDATA record, and checks the hash.
 *
 * `MM1_NO_DATA=1` makes the tests behave as without data/ (scrubbed sets skip).
 */
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseOvr, OVR_CODE, OVR_DATA } from '../ovr.ts';

export const DATA = 'data/mm1/dosega';
export const haveData = !process.env.MM1_NO_DATA && existsSync(`${DATA}/MM.EXE`) && existsSync(`${DATA}/MAZEDATA.DTA`);
export const img = haveData ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)).subarray(0x200) : new Uint8Array(0);
export const maze = haveData ? new Uint8Array(readFileSync(`${DATA}/MAZEDATA.DTA`)) : new Uint8Array(0);
export const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');
const ovrCache = new Map<string, ReturnType<typeof parseOvr>>();
export const ovr = (n: string) => {
  let o = ovrCache.get(n);
  if (!o) { o = parseOvr(n, new Uint8Array(readFileSync(`${DATA}/${n}.OVR`))); ovrCache.set(n, o); }
  return o;
};

/** the user's byte at a footprint key for a run with overlay `ovName` (or none) in memory on MAZEDATA screen `screen` (or none) (scrub_vectors.py `source`) */
export function retailByte(ovName: string | null | undefined, screen: number | null | undefined, a: number): number {
  const o = ovName ? ovr(ovName) : undefined;
  if (a >= 0x10000) {
    const n = a - 0x10000;
    if (o && n >= OVR_CODE && n < OVR_CODE + o.code.length) return o.code[n - OVR_CODE];
    return img[n] ?? 0;
  }
  if (o && a >= OVR_DATA && a < OVR_DATA + o.data.length) return o.data[a - OVR_DATA];
  if (o && a >= OVR_DATA + o.data.length && a < OVR_DATA + o.data.length + o.bss) return 0;
  if (screen != null && a >= 0x3cfa && a < 0x3efa) return maze[screen * 512 + a - 0x3cfa];
  return img[0x107b0 + a] ?? 0;
}

export const expand = (runs: [number, number][] | undefined) => {
  const s: number[] = [];
  for (const [a, n] of runs ?? []) for (let i = 0; i < n; i++) s.push(a + i);
  return s;
};
const unpackRuns = (runs: [number, string][]) => {
  const o: Record<string, number> = {};
  for (const [a, h] of runs) for (let i = 0; i < h.length / 2; i++) o[String(a + i)] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return o;
};
const packRuns = (m: Record<string, number>) => {
  const out: [number, string][] = [];
  for (const k of Object.keys(m).map(Number).sort((x, y) => x - y)) {
    const last = out[out.length - 1], h = m[String(k)].toString(16).padStart(2, '0');
    if (last && last[0] + last[1].length / 2 === k) last[1] += h; else out.push([k, h]);
  }
  return out;
};

/** the source of a scrubbed vector's refill bytes */
export const refillSource = (v: any) => {
  const [ov, screen] = v.rs ?? [v.args?.ov ?? null, v.args?.screen ?? null];
  return (a: number) => retailByte(ov, screen, a);
};

export class RefillMismatch extends Error {}

/** a copy of `v` with its `ri` bytes back in `init` (dict or packed runs, as stored) and its `rc` instructions back in `code`; `ri` / `rih` / `rs` are
 *  kept for replays that refill again (rt-replay.ts, with another source for a null control). Throws RefillMismatch when the values' SHA-1 differs
 *  from `rih` / `rch` (unless verify: false). */
export function refill(v: any, o: { src?: (a: number) => number; verify?: boolean } = {}): any {
  if (!v.ri && !v.rc) return v;
  const src = o.src ?? refillSource(v), out = { ...v };
  if (v.ri) {
    const addrs = expand(v.ri);
    const vals = addrs.map(a => src(a));
    if (o.verify !== false && sha1(Uint8Array.from(vals)) !== v.rih) throw new RefillMismatch(`retail refill hash ${JSON.stringify(v.args)?.slice(0, 120)}`);
    const init: Record<string, number> = Array.isArray(v.init) ? unpackRuns(v.init) : { ...v.init };
    addrs.forEach((a, i) => { init[String(a)] = vals[i]; });
    out.init = Array.isArray(v.init) ? packRuns(init) : init;
  }
  if (v.rc) {
    const code: Record<string, string> = { ...(v.code ?? {}) }, all: number[] = [];
    for (const [s, n] of v.rc as [number, number][]) {
      const b = Array.from({ length: n }, (_, i) => src(0x10000 + s + i));
      all.push(...b);
      code[String(s)] = b.map(x => x.toString(16).padStart(2, '0')).join('');
    }
    if (o.verify !== false && sha1(Uint8Array.from(all)) !== v.rch) throw new RefillMismatch(`retail code refill hash ${JSON.stringify(v.args)?.slice(0, 120)}`);
    out.code = code;
  }
  return out;
}
