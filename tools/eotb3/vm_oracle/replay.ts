/** Replays the committed made-up programs (run on the shipped interpreter) on tools/aesop/vm.ts. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { ObjectSystem, type SopClassData } from '../../aesop/vm.ts';

type Imp = ['x', number, number] | ['r', number];
export interface Case {
  seed: number | string;
  classes: { id: number; parent: number; staticSize: number; code: string; handlers: Record<string, number>; imports: Record<string, Imp> }[];
  objects: { index: number; cls: number; statics: string }[];
  send: [number, number, number[]];
  expect: { fault?: number; ret?: number; statics?: Record<string, string>; calls?: [number, number[]][] };
}

export const loadVectors = (): { opcodes: string[]; cases: Case[] } =>
  JSON.parse(gunzipSync(readFileSync(new URL('./vectors/interp.json.gz', import.meta.url))).toString());

const bytes = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));

/**
 * `mutate` changes a case's bytecode before the run (the null controls); `slice` stops the machine every so many
 * instructions, saves its call stack and loads it back (the save made while the game's main loop is running).
 */
export function replay(c: Case, mutate?: (code: Uint8Array) => void, slice?: number): Case['expect'] {
  const sys = new ObjectSystem();
  const defs = new Map<number, SopClassData>();
  for (const k of c.classes) {
    const code = bytes(k.code);
    mutate?.(code);
    const def: SopClassData = {
      number: k.id, name: `c${k.id}`, staticSize: k.staticSize, parent: k.parent, code,
      handlers: new Map(Object.entries(k.handlers).map(([m, at]) => [Number(m), at])),
      exportedVars: new Map(), runtimeFns: new Map(), externs: new Map(),
    };
    defs.set(k.id, def);
    sys.addClass(def);
  }
  for (const k of c.classes) {
    for (const [operand, imp] of Object.entries(k.imports)) {
      if (imp[0] === 'r') { defs.get(k.id)!.runtimeFns.set(Number(operand), `f${imp[1]}`); continue; }
      const tag = `B:v${imp[2]}`;
      defs.get(imp[1])?.exportedVars.set(tag, imp[2]);
      defs.get(k.id)!.externs.set(Number(operand), { tag, source: imp[1] });
    }
  }
  for (const o of c.objects) {
    sys.allocAt(o.index, o.cls);
    const st = sys.staticsOf(o.index)!;
    st.set(bytes(o.statics).subarray(0, st.length));
  }
  const calls: [number, number[]][] = [];
  sys.runtimeFn = (vm, name, args) => {
    const fn = Number(name.slice(1));
    if (fn === 1) {
      const m = vm.resolveAddr(args[0]!);
      const v = m ? new DataView(m.buf.buffer, m.buf.byteOffset).getInt32(m.at, true) : 0;
      calls.push([fn, [v, ...args.slice(1)]]);
      return v;
    }
    let v = (fn * 1000 + args.length) >>> 0;
    args.forEach((a, i) => { v = Number((BigInt(v) * 31n + BigInt(a) + BigInt(i)) & 0xffffffffn); });
    calls.push([fn, args]);
    return v & 0x7fff;
  };
  try {
    let ret: number;
    if (!slice) ret = sys.send(c.send[0], c.send[1], c.send[2]);
    else {
      ret = sys.invoke(c.send[0], c.send[1], c.send[2]) ? 0 : -1;
      const invoked = sys.vm.frames.length > 0;
      while (!sys.vm.run(0, slice)) sys.vm.load(structuredClone(sys.vm.snapshot()));
      if (invoked) ret = sys.vm.result;
    }
    const statics: Record<string, string> = {};
    for (const o of c.objects) statics[String(o.index)] = Buffer.from(sys.staticsOf(o.index)!).toString('base64');
    return { ret, statics, calls };
  } catch {
    return { fault: 1 };
  }
}

export const same = (a: Case['expect'], b: Case['expect']): boolean =>
  a.fault || b.fault ? a.fault === b.fault
    : a.ret === b.ret && JSON.stringify(a.calls) === JSON.stringify(b.calls)
      && Object.keys(a.statics!).every(k => a.statics![k] === b.statics![k]);
