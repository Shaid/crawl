/**
 * EYE.RES reader for offline tooling (never used in play): the resource directory, the name and export / import
 * dictionaries and the class objects. Layout: docs/eotb3/dosvga/data-structure.md section 1.
 */
import { readFileSync } from 'node:fs';

export interface Resource { id: number; name: string; data: Uint8Array }

export interface ClassInfo {
  number: number;
  name: string;
  staticSize: number;
  parent: number;
  handlers: Record<string, number>;
  exportedVars: Record<string, number>;
  runtimeFns: Record<string, string>;
  externs: Record<string, [string, number]>;
  code: Uint8Array;
}

const u16 = (b: Uint8Array, p: number): number => b[p]! | (b[p + 1]! << 8);
const u32 = (b: Uint8Array, p: number): number => (u16(b, p) | (u16(b, p + 2) << 16)) >>> 0;
const text = (b: Uint8Array): string => Array.from(b, c => String.fromCharCode(c)).join('');

export function parseDictionary(blob: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  if (blob.length < 2) return out;
  const buckets = u16(blob, 0);
  for (let i = 0; i < buckets; i++) {
    const chain = u32(blob, 2 + 4 * i);
    if (!chain) continue;
    let p = chain, key: string | null = null;
    while (p + 2 <= blob.length) {
      const n = u16(blob, p);
      p += 2;
      if (!n || p + n > blob.length) break;
      const s = text(blob.subarray(p, p + n)).replace(/\0$/, '');
      p += n;
      if (key === null) key = s;
      else { out.set(key, s); key = null; }
    }
  }
  return out;
}

export class ResFile {
  readonly resources = new Map<number, Resource>();
  readonly names = new Map<string, number>();

  constructor(data: Uint8Array) {
    if (text(data.subarray(0, 14)) !== 'AESOP/16 V1.00') throw new Error('not an AESOP/16 resource file');
    let block = u32(data, 0x18), id = 0;
    while (block) {
      for (let i = 0; i < 128; i++) {
        const at = u32(data, block + 132 + 4 * i);
        if (!at) break;
        const size = u32(data, at + 8);
        this.resources.set(id, { id, name: '', data: data.subarray(at + 12, at + 12 + size) });
        id++;
      }
      block = u32(data, block);
    }
    for (const [name, value] of parseDictionary(this.resources.get(0)!.data)) {
      const n = Number(value);
      this.names.set(name, n);
      const r = this.resources.get(n);
      if (r) r.name = name;
    }
  }

  static load(path: string): ResFile {
    return new ResFile(new Uint8Array(readFileSync(path)));
  }

  find(name: string): Resource | undefined {
    const id = this.names.get(name);
    return id === undefined ? undefined : this.resources.get(id);
  }

  /** every code object that has both an export and an import table */
  classes(): ClassInfo[] {
    const out: ClassInfo[] = [];
    for (const name of [...this.names.keys()].sort()) {
      if (name.endsWith('.EXPT') || name.endsWith('.IMPT')) continue;
      const code = this.find(name), expt = this.find(`${name}.EXPT`), impt = this.find(`${name}.IMPT`);
      if (!code || !expt || !impt || code.data.length < 16) continue;
      let parent = u32(code.data, 10);
      const c: ClassInfo = {
        number: code.id, name, staticSize: u16(code.data, 0), parent: -1,
        handlers: {}, exportedVars: {}, runtimeFns: {}, externs: {}, code: code.data,
      };
      for (const [k, v] of parseDictionary(expt.data)) {
        if (k.startsWith('M:')) c.handlers[k.slice(2)] = Number(v);
        else if (k === 'N:PARENT') parent = Number(v);
        else if (/^[BWL]:/.test(k)) c.exportedVars[k] = Number(v.split(',')[0]);
      }
      for (const [k, v] of parseDictionary(impt.data)) {
        if (k.startsWith('C:')) c.runtimeFns[v] = k.slice(2);
        else if (/^[BWL]:/.test(k)) {
          const [operand, source] = v.split(',');
          c.externs[operand!] = [k, Number(source)];
        }
      }
      c.parent = parent === 0xffffffff ? -1 : parent;
      out.push(c);
    }
    return out;
  }
}
