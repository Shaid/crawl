/** Replay of the recorded single-instruction vectors: strict memory footprint, registers and outside calls. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Vm, VmError, VmSignal, G, type ByteStore, type Host } from '../index.ts';
import { drawFrame } from '../frame.ts';

export interface Vector {
  op: number | 'frame';
  seed: number;
  regs: Record<'a3' | 'a4' | 'a6' | 'd4' | 'd5' | 'd6' | 'd7', number>;
  init: [number, string][];
  wr: [number, string][];
  out: Record<'a3' | 'a4' | 'a6' | 'd4' | 'd5' | 'd6' | 'd7', number>;
  stop: boolean;
  signal: [string, number] | null;
  calls: [string, ...number[]][];
  queries: [string, number][];
  file?: string;
}

export const load = (): Vector[] =>
  JSON.parse(gunzipSync(readFileSync(new URL('./vectors.json.gz', import.meta.url))).toString()) as Vector[];

const bytes = (runs: [number, string][]) => {
  const m = new Map<number, number>();
  for (const [a, hex] of runs) for (let i = 0; i < hex.length; i += 2) m.set(a + i / 2, parseInt(hex.slice(i, i + 2), 16));
  return m;
};

class Sparse implements ByteStore {
  readonly written = new Map<number, number>();
  readonly init: Map<number, number>;
  constructor(init: Map<number, number>) { this.init = init; }
  private reads = 0;
  get(a: number): number {
    if (++this.reads > 200_000) throw new Error('replay does not terminate');
    const v = this.written.get(a) ?? this.init.get(a);
    if (v === undefined) throw new Error(`read outside the recorded footprint: ${a.toString(16)}`);
    return v;
  }
  set(a: number, v: number): void { this.written.set(a, v); }
}

/**
 * Registers the original uses as scratch in routines outside the interpreter's operand code; the VM does not copy
 * the leftovers, so they are not compared. d6/d7: sprite put (bitmap placement), cpicture, matrix rebuild.
 * a4: the form and material searches borrow it (each activation starts with an empty evaluation stack).
 */
const SCRATCH: Record<string, number[]> = {
  d6: [0x48, 0x49, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xab, 0x81],
  d7: [0x48, 0x49, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xab, 0x81, 0xc4],
  a4: [0x53, 0x54, 0x55, 0x56, 0x5b, 0x5e, 0x8e, 0x8f, 0x93, 0xa3, 0xa4, 0xa5],
};

/** run one vector; returns a description of the first difference, or null */
export function replay(v: Vector): string | null {
  const mem = new Sparse(bytes(v.init));
  const calls: [string, ...number[]][] = [];
  const HANDLE = 5;   // what the harness answers every open with
  const queries = [...v.queries];
  const answer = (name: string) => {
    const want = name === 'waitKey' ? 'getKey' : name;
    const q = queries.shift();
    if (!q || q[0] !== want) throw new Error(`query ${name}, recorded ${q?.[0]}`);
    return q[1];
  };
  const host: Host = {
    blit: at => void calls.push(['blit', at]),
    clearRect: () => void calls.push(['clearRect']),
    presentRect: () => void calls.push(['presentRect']),
    call: (name, ...regs) => {
      if (name === 'frameWait') return;
      // some calls name a routine the harness only logs without arguments
      const bare = ['setPalette', 'sample', 'music', 'musicFade', 'musicVolume', 'musicTempo', 'linePalette',
        'starsInit', 'cursorShape', 'scriptLoaded', 'scrollPage', 'stopSound'];
      if (name === 'sound' || name === 'entityMoved' || name === 'scriptMoved') return;
      calls.push([name, ...(bare.includes(name) ? [] : regs)]);
    },
    query: answer,
    script: () => undefined,
    fileOpen: (name, create) => { calls.push(['fileOpen', name as unknown as number, create ? 1 : 0]); return HANDLE; },
    fileRead: (_, n) => {
      calls.push(['fileRead', n]);
      return Uint8Array.from({ length: n }, (_x, i) => parseInt((v.file ?? '').substr(i * 2, 2), 16));
    },
    fileWrite: (_, data) => void calls.push(['fileWrite', [...data].map(b => b.toString(16).padStart(2, '0')).join('') as unknown as number]),
    fileClose: () => void calls.push(['fileClose']),
    fileSeek: () => {},
  };
  const vm = new Vm(mem, host);
  Object.assign(vm, { a3: v.regs.a3, a4: v.regs.a4, a6: v.regs.a6, d5: v.regs.d5 });
  const s16 = (n: number) => (n << 16) >> 16;
  vm.d4 = s16(v.regs.d4);
  vm.d6 = s16(v.regs.d6);
  vm.d7 = s16(v.regs.d7);
  let signal: [string, number] | null = null;
  try {
    if (v.op === 'frame') drawFrame(vm);
    else vm.stepOp();
  } catch (e) {
    if (e instanceof VmSignal) signal = [e.kind, e.prev];
    else if (e instanceof VmError && e.code) signal = ['error', e.code];
    else return `threw: ${(e as Error).message}`;
  }
  if (JSON.stringify(signal) !== JSON.stringify(v.signal)) return `signal ${JSON.stringify(signal)} != ${JSON.stringify(v.signal)}`;
  const final = bytes(v.wr), init = mem.init;
  for (const a of new Set([...final.keys(), ...mem.written.keys()])) {
    const want = final.get(a) ?? init.get(a), got = mem.written.get(a) ?? init.get(a);
    // an error leaves the original in its message routine: what it wrote before still counts
    if (want !== got) return `memory ${a.toString(16)}: ${got} != ${want}`;
  }
  if (v.signal) return null;
  // ctab passes whatever its registers hold to the console locate routine
  if (v.op === 0x28) for (const c of [...calls, ...v.calls]) c.length = 1;
  if (JSON.stringify(calls) !== JSON.stringify(v.calls)) return `calls ${JSON.stringify(calls).slice(0, 200)} != ${JSON.stringify(v.calls).slice(0, 200)}`;
  if (queries.length) return `queries left over: ${queries.map(q => q[0]).join()}`;
  if (v.op === 'frame') return null;
  if (vm.stop !== v.stop) return `stop ${vm.stop} != ${v.stop}`;
  const scratch = (k: string) => SCRATCH[k]?.includes(v.op as number);
  for (const k of ['a3', 'a4'] as const) if (!scratch(k) && (vm[k] >>> 0) !== (v.out[k] >>> 0)) return `${k} ${vm[k].toString(16)} != ${v.out[k].toString(16)}`;
  for (const k of ['d4', 'd6', 'd7'] as const) {
    // the CPU registers carry unused high words
    if (!scratch(k) && s16(vm[k]) !== s16(v.out[k])) return `${k} ${s16(vm[k])} != ${s16(v.out[k])}`;
  }
  return null;
}
export { G };
