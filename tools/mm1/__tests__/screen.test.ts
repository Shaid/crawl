/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * `mm1-runtime-puts` (docs/mm1/remake-plan.md round 3): the game's own text and screen routines, run by the remake's interpreter (x86.ts segments,
 * string ops, ports) over the EGA model (remake/video.ts), against Unicorn with video memory mapped (units_screen.py `rtscreen`): `puts` and the
 * printers over it, the clears, `outline`, the party lines, the command list, `setgraph` -> `to_ega`, and `draw` 0xF45 whole (cell loader, `scrn`, the
 * wall `plot`s from synthetic shape buffers, `setgraph`) up to `stclr` / the dark branch.
 * Strict: DS reads / writes / write set, registers, the call log, every `out` (port, byte) and `int`, and SHA-1 of the four planes and the back
 * buffer after the run (both filled from the recorded seed first). The code is fetched from the user's MM.EXE (skips without data/).
 * Null controls: an EGA model that ignores the map mask; the adapter byte DS:0xB7 read as 0 (CGA) where a routine reads it.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { load } from './vectors.ts';
import { haveData } from './retail.ts';
import { StrictMem } from '../rules-mem.ts';
import { imageFetch } from '../ovr.ts';
import { rtStubs, x86Video, type RtText } from '../remake/runtime.ts';
import { Mm1Video, lcgFill, BACK_SEG } from '../remake/video.ts';

vi.setConfig({ testTimeout: 120000 });

const DATA = 'data/mm1/dosega';
const have = haveData && existsSync('tools/mm1/rules_oracle/vectors/rtscreen.json.gz');
const img = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)).subarray(0x200) : new Uint8Array(0);
const cs = new Uint8Array(0x10000); if (have) cs.set(img.subarray(0, 0x10000));
const sha1 = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');

function replay(v: any, o: { wrongMask?: boolean; cga?: boolean } = {}) {
  const m = new StrictMem(o.cga && v.init['183'] !== undefined ? { ...v.init, 183: 0 } : v.init, v.wpre);
  const video = new Mm1Video();
  for (let p = 0; p < 4; p++) lcgFill(video.planes[p], v.args.seed + p, 0x2000);
  lcgFill(video.back, v.args.seed + 7, 0x8000);
  video.shp.forEach((b, k) => lcgFill(b, v.args.seed + 11 + k, 0x5780));
  video.wrongMask = !!o.wrongMask;
  const texts: RtText[] = [], roster = new Uint8Array(0x900), used = { n: 0 };
  const stubs = rtStubs({ keys: [], roster, video, set: 4 }, texts, roster, used);
  const log = { ports: [] as [number, number][], ints: [] as [number, number][] };
  const x = x86Video(m, imageFetch(a => cs[a]), stubs, v.args.stops ?? [], video, log);
  Object.assign(x, v.regs);
  x.run(v.args.entry, 3_000_000);
  const planes = new Uint8Array(0x8000); for (let p = 0; p < 4; p++) planes.set(video.planes[p].subarray(0, 0x2000), p * 0x2000);
  return { m, x, log, vh: sha1(planes), bh: sha1(video.back.subarray(0, 0x8000)), over: video.vramOver };
}

describe.skipIf(!have)('the MM1 screen routines from the image over the EGA model (rtscreen)', () => {
  const V = have ? load('rtscreen') : [];
  it('every op: strict DS footprint, registers, call log, ports, ints, plane and back-buffer hashes', () => {
    expect(V.length).toBeGreaterThanOrEqual(40);
    const ops = new Set<string>();
    for (const v of V) {
      const r = replay(v);
      const at = JSON.stringify(v.args);
      for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) expect(r.x[k], `${k} ${at}`).toBe(v.out[k]);
      expect(r.x.stop, `stop ${at}`).toBe(v.out.stop);
      expect(r.x.calls, `calls ${at}`).toEqual(v.calls);
      expect(r.m.changes(), `writes ${at}`).toEqual(v.fin);
      expect(r.m.writeSet().sort((a, b) => a - b), `write set ${at}`).toEqual([...Object.keys(v.fin).map(Number), ...v.wset].sort((a, b) => a - b));
      expect(r.log.ports, `ports ${at}`).toEqual(v.video.ports);
      expect(r.log.ints, `ints ${at}`).toEqual(v.video.ints);
      expect(r.over, `plane writes past 0x2000 ${at}`).toBe(0);
      expect(r.vh, `planes ${at}`).toBe(v.video.vh);
      expect(r.bh, `back buffer ${at}`).toBe(v.video.bh);
      ops.add(v.args.op);
    }
    // every routine the engine now runs for real is covered
    for (const op of ['puts', 'ptext', 'ph2', 'home', 'outline', 'pnames', 'pcomand', 'setgraph', 'scrn', 'clrtext4', 'escbtm', 'draw', 'notparty', 'btmview']) expect(ops.has(op), op).toBe(true);
  });
  it('null controls: an EGA model without the map mask; the adapter byte DS:0xB7 read as CGA', () => {
    let a = 0, b = 0;
    for (const v of V) {
      try { const r = replay(v, { wrongMask: true }); if (r.vh !== v.video.vh) a++; } catch { a++; }
      try { const r = replay(v, { cga: true }); if (r.vh !== v.video.vh || r.bh !== v.video.bh || JSON.stringify(r.m.changes()) !== JSON.stringify(v.fin)) b++; } catch { b++; }
    }
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(0);
  });
  it('the back buffer segment is the one the vectors use', () => { expect(BACK_SEG).toBe(0x5000); });
});
