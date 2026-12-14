/**
 * The sound player and sample loaders (game-rules section 27, pass 22) under the Unicorn harness (oracle/sound.py) against tools/wizardry6/sound.ts.
 *  - sound-play-vectors.json: the player CODE+0xc86 on made-up record tables, slot tables, settings, device states and CheckIO scripts;
 *  - sound-open-vectors.json: LAB_0174's device opening with the CreatePort / AllocMem / OpenDevice answers;
 *  - sound-load-vectors.json: LAB_02B9 and the four sample loaders on made-up section-9 records and made-up sample files.
 * Compared: every OS call in order with its arguments, the final device state (playing byte, port, request and its fields, slot table) and for the
 * loads the record table, A4-15098 and a hash of every loaded buffer. All synthetic (no retail bytes). Null controls: the setting, the volume byte,
 * the flags byte and the CheckIO script each change the result.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadSample, loadTable, newDev, playSound, waitSound, type Ptr, type W6SoundDev, type W6SoundOS } from '../sound.ts';

const ORACLE = resolve(__dirname, '../oracle');
type Log = unknown[];
interface V {
  n?: number; mode: number; table: string; slots: [Ptr, number][]; opened: boolean; playing: number; checks?: number[];
  port?: boolean; mem?: boolean; error?: number;
  which?: string; arg?: number; records?: Record<string, string>; files?: Record<string, string>; sample0?: number; pre?: [number, number][];
  log: Log[]; final: { playing: number; port: Ptr; io: Ptr; slots: [Ptr, number][]; iofields: unknown[] | null; table?: string; sample?: number; buffers?: Record<string, string> };
}
const load = (n: string): V[] => {
  const env = 'W6_' + n.replace(/-vectors\.json$/, '').replace(/-/g, '_').toUpperCase();
  return (JSON.parse(readFileSync(process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n), 'utf8')) as { vectors: V[] }).vectors;
};
const hexb = (s: string) => new Uint8Array(Buffer.from(s, 'hex'));

/** an OS that logs as the harness does and answers as the vector did */
function makeOS(v: V, preCount: number) {
  const log: Log[] = [], checks = [...(v.checks ?? [])], bufs = new Map<Ptr, Uint8Array>();
  let allocs = preCount, fh = 5, openName = '';
  const files = new Map(Object.entries(v.files ?? {}).map(([k, x]) => [k, hexb(x)]));
  const os: W6SoundOS = {
    abortIO: () => { log.push(['abort']); },
    waitIO: () => { log.push(['waitio']); },
    checkIO: () => { const d = checks.length ? checks.shift()! : 1; log.push(['check', d]); return d !== 0; },
    getMsg: () => { log.push(['getmsg']); },
    delay: t => { log.push(['delay', t]); },
    beginIO: r => { log.push(['begin', r.io, r.cmd, r.data, r.len, r.period, r.vol, r.cycles, r.flags]); },
    allocMem: (size, flags) => {
      const k = allocs++;
      const ok = v.mem === undefined || k > 0 || v.mem;
      const p: Ptr = ok ? `b${k}` : 0;
      if (ok) bufs.set(p, new Uint8Array(Math.max(size, 1)));
      log.push(['alloc', size, flags, p]);
      return p;
    },
    freeMem: (p, size) => { log.push(['free', p, size]); },
    createPort: (a, b) => { log.push(['createport', a, b]); return v.port === false ? 0 : 'port'; },
    deletePort: p => { log.push(['deleteport', p]); },
    openDevice: (name, unit, io, flags, data, len, pri, reply) => { log.push(['opendevice', name, unit, io, flags, data, len, pri, reply]); return v.error ?? 0; },
    readRecord: idx => { log.push(['read9', 9, idx]); return v.records?.[String(idx)] ? hexb(v.records[String(idx)]!) : new Uint8Array(12); },
    open: (name, mode) => { log.push(['open', name, mode]); if (!files.has(name)) return 0xffff; openName = name; return ++fh; },
    seek: (f, off, mode) => { log.push(['seek', f, off, mode]); },
    read: (f, buf, n) => { log.push(['read', f, buf, n]); const d = files.get(openName) ?? new Uint8Array(0); bufs.get(buf)?.set(d.subarray(0, n)); },
    close: f => { log.push(['close', f]); },
    buffer: p => bufs.get(p),
  };
  return { os, log, bufs };
}

function devOf(v: V): W6SoundDev {
  const d = newDev();
  d.table = new Uint8Array(12 * 32); d.table.set(hexb(v.table).subarray(0, 12 * 32));
  d.mode = v.mode; d.sample = v.sample0 ?? 0;
  d.slots = v.slots.map(([p, n]) => ({ ptr: p, len: n }));
  (v.pre ?? []).forEach(([k, ln], i) => { d.slots[k] = { ptr: `b${i}`, len: ln }; });
  d.port = v.opened ? 'port' : 0; d.io = v.opened ? 'io' : 0; d.playing = v.playing;
  return d;
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
function run(v: V, fam: string) {
  const d = devOf(v), { os, log, bufs } = makeOS(v, v.pre?.length ?? 0);
  if (fam === 'play') playSound(d, v.n!, os);
  else if (fam === 'open') waitSound(d, os);
  else if (v.which === 'table') loadTable(d, v.arg!, os);
  else loadSample(d, v.arg!, os);
  const fin: Record<string, unknown> = { playing: d.playing & 0xff, port: d.port, io: d.io, slots: d.slots.map(s => [s.ptr, s.len]) };
  if (v.final.iofields) fin.iofields = d.ioFields;
  if (fam === 'load') {
    fin.table = Buffer.from(d.table.subarray(0, 192)).toString('hex');
    fin.sample = d.sample;
    const b: Record<string, string> = {};
    d.slots.forEach((s, k) => { if (s.ptr !== 0 && s.len && typeof s.ptr === 'string' && Number(s.ptr.slice(1)) >= (v.pre?.length ?? 0)) b[String(k)] = sha(bufs.get(s.ptr)!.subarray(0, s.len)); });
    fin.buffers = b;
  }
  return { log, fin };
}
const expected = (v: V, fam: string) => {
  const f: Record<string, unknown> = { playing: v.final.playing, port: v.final.port, io: v.final.io, slots: v.final.slots };
  if (v.final.iofields) f.iofields = v.final.iofields;
  if (fam === 'load') { f.table = v.final.table; f.sample = v.final.sample; f.buffers = v.final.buffers; }
  return f;
};

describe.each(['play', 'open', 'load'])('W6 sound %s (harness vectors)', fam => {
  const vs = load(`sound-${fam}-vectors.json`);
  it(`reproduces all ${vs.length} vectors`, () => {
    for (const [i, v] of vs.entries()) {
      const r = run(v, fam);
      expect(r.log, `${fam} #${i} log`).toEqual(v.log);
      expect(r.fin, `${fam} #${i} state`).toEqual(expected(v, fam));
    }
  });
});

describe('W6 sound null controls', () => {
  const vs = load('sound-play-vectors.json');
  const differs = (mut: (v: V) => V) => vs.filter(v => v.log.some(x => x[0] === 'begin')).some(v => JSON.stringify(run(mut(v), 'play').log) !== JSON.stringify(v.log));
  it('the setting byte matters', () => { expect(differs(v => ({ ...v, mode: v.mode === 5 ? 0 : 5 }))).toBe(true); });
  it('the volume byte matters', () => {
    expect(differs(v => { const t = hexb(v.table); t[12 * v.n! + 10] = (t[12 * v.n! + 10]! + 7) & 0x3f; return { ...v, table: Buffer.from(t).toString('hex') }; })).toBe(true);
  });
  it('the flags byte matters', () => {
    expect(differs(v => { const t = hexb(v.table); t[12 * v.n! + 11] ^= 1; return { ...v, table: Buffer.from(t).toString('hex') }; })).toBe(true);
  });
  it('the CheckIO script matters', () => {
    const w = vs.filter(v => v.log.some(x => x[0] === 'delay'));
    expect(w.length).toBeGreaterThan(0);
    expect(w.some(v => JSON.stringify(run({ ...v, checks: [1] }, 'play').log) !== JSON.stringify(v.log))).toBe(true);
  });
});

// ---- the user's own section 9 and SOUND<NN>.SND files (hashes only; skipped without data/) ----------------------------------------------------
const RETAIL = resolve(__dirname, '../../../data/wizardry6/amiga');
const readRetail = (n: string): Uint8Array | undefined => {
  for (const f of [n, n.toLowerCase()]) { try { return new Uint8Array(readFileSync(resolve(RETAIL, f))); } catch { /* next */ } }
  return undefined;
};
const scen = readRetail('scenario.dbs');
describe.skipIf(!scen)('W6 sound on the user\'s files (sound-retail.json)', () => {
  it('start-up load, every sound under every setting, every sample loader: the same calls and state as the game', () => {
    const steps = (JSON.parse(readFileSync(resolve(ORACLE, 'sound-retail.json'), 'utf8')) as { vectors: { steps: [unknown[], string][] }[] }).vectors[0]!.steps;
    const rec = (k: number) => scen!.subarray(0x2df34 + 12 * k, 0x2df34 + 12 * k + 12);
    const files = new Map<string, Uint8Array>();
    for (let k = 0; k < 64; k++) { const n = `SOUND${String(k).padStart(2, '0')}.SND`, b = readRetail(n); if (b) files.set(n, b); }
    let log: unknown[] = [], checks: number[] = [], allocs = 0, fh = 5, openName = '';
    const bufs = new Map<Ptr, Uint8Array>();
    const os: W6SoundOS = {
      abortIO: () => { log.push(['abort']); }, waitIO: () => { log.push(['waitio']); },
      checkIO: () => { const d = checks.length ? checks.shift()! : 1; log.push(['check', d]); return d !== 0; },
      getMsg: () => { log.push(['getmsg']); }, delay: t => { log.push(['delay', t]); },
      beginIO: r => { log.push(['begin', r.io, r.cmd, r.data, r.len, r.period, r.vol, r.cycles, r.flags]); },
      allocMem: (size, flags) => { const p = `b${allocs++}`; bufs.set(p, new Uint8Array(Math.max(1, size))); log.push(['alloc', size, flags, p]); return p; },
      freeMem: (p, size) => { log.push(['free', p, size]); },
      createPort: (a, b) => { log.push(['createport', a, b]); return 'port'; }, deletePort: p => { log.push(['deleteport', p]); },
      openDevice: (name, unit, io, flags, data, len, pri, reply) => { log.push(['opendevice', name, unit, io, flags, data, len, pri, reply]); return 0; },
      readRecord: idx => { log.push(['read9', 9, idx]); return rec(idx); },
      open: (name, mode) => { log.push(['open', name, mode]); if (!files.has(name)) return 0xffff; openName = name; return ++fh; },
      seek: (f, off, mode) => { log.push(['seek', f, off, mode]); },
      read: (f, buf, n) => { log.push(['read', f, buf, n]); bufs.get(buf)?.set(files.get(openName)!.subarray(0, n)); },
      close: f => { log.push(['close', f]); }, buffer: p => bufs.get(p),
    };
    const d = newDev();
    const LOADERS = ['LAB_057F', 'LAB_0979', 'LAB_1737', 'LAB_1DA9'];
    const snap = () => {
      const st = {
        playing: d.playing & 0xff, port: d.port, io: d.io, slots: d.slots.map(s => [s.ptr, s.len]), iofields: d.io !== 0 ? d.ioFields : null,
        table: Buffer.from(d.table.subarray(0, 192)).toString('hex'), sample: d.sample,
        buffers: Object.fromEntries(d.slots.flatMap((s, k) => (s.ptr !== 0 && s.len ? [[String(k), sha(bufs.get(s.ptr)!.subarray(0, s.len))]] : []))),
      };
      const h = createHash('sha256').update(JSON.stringify([log, st])).digest('hex').slice(0, 16);
      log = [];
      return h;
    };
    for (const [tag, h] of steps) {
      const [what, a, b, c] = tag as [string, number | string, number, number];
      if (what === 'open') waitSound(d, os);
      else if (what === 'table') loadTable(d, a as number, os);
      else if (what === 'play') { d.mode = a as number; checks = [...Array(c).fill(0), 1]; playSound(d, b, os); }
      else if (what === 'sample') { expect(LOADERS).toContain(a); checks = [1]; loadSample(d, b, os); }
      expect(snap(), JSON.stringify(tag)).toBe(h);
    }
  });
});
