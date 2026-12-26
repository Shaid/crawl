/** Grid steps, spell lists and the field frame against INTERP.EXE (natives.py): made-up data, no files needed. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Interpreter } from '../../aesop/vm.ts';
import { Gfx } from '../remake/gfx.ts';
import { screenFunctions, type Screen } from '../remake/runtime-gfx.ts';

type Call = [string, (number | string)[], number, number[]?];
const v = JSON.parse(gunzipSync(readFileSync(new URL('./vectors/natives.json.gz', import.meta.url))).toString()) as
  { pure: Call[]; fields: [number[], string][] };

const fns = (gfx: Gfx) => screenFunctions({ gfx } as Screen);

/** made-up memory: a pointer argument is its place in the list of buffers */
function call([name, raw]: Call, table: ReturnType<typeof fns>): { ret: number; out: number[] } {
  const memory: Uint8Array[] = [];
  const pointer = (data: Uint8Array): number => memory.push(data) - 1;
  const args = raw.map(a => (typeof a === 'string' ? pointer(new Uint8Array(Buffer.from(a, 'base64'))) : a));
  if (name === 'spell_list') args.splice(3, 0, pointer(new Uint8Array(32)));
  const vm = { resolveAddr: (at: number) => ({ buf: memory[at]!, at: 0 }) } as unknown as Interpreter;
  const host = { string: (_vm: unknown, at: number) => { const b = memory[at]!; return String.fromCharCode(...b.subarray(0, b.indexOf(0))); } };
  // string functions take an address, which is never 0 in the game
  const shift = name.startsWith('str') ? 1 : 0;
  if (shift) memory.unshift(new Uint8Array());
  const ret = table[name]!(host as never, args.map(a => (typeof a === 'number' ? a + shift : a)), vm) as number;
  return { ret, out: name === 'spell_list' ? [...memory[args[3]!]!] : [] };
}

function differing(table = fns(new Gfx(() => new Uint8Array(), new Uint8Array(10)))): string[] {
  const bad = new Set<string>();
  for (const c of v.pure) {
    const [name, args, want, out] = c, got = call(c, table);
    // the narrow results leave the upper bytes of the register as they were
    const narrow = name === 'seek_direction' || name === 'step_region';
    const same = narrow ? (got.ret & 0xff) === (want & 0xff) : got.ret === want;
    if (!same || (out && out.join() !== got.out.join())) bad.add(`${name} ${args.filter(a => typeof a === 'number').join(',')}: ${got.ret} not ${want}`);
  }
  return [...bad];
}

const fields = (move = 0): number => v.fields.filter(([[slot, red, yellow, sparkle], want]) => {
  const g = new Gfx(() => new Uint8Array(), new Uint8Array(10));
  g.magicField(slot! ^ move, red!, yellow!, sparkle!);
  const h = createHash('sha1').update(g.s.windows[0]!.pixels).update(g.s.windows[1]!.pixels).digest('hex').slice(0, 12);
  return h !== want;
}).length;

describe('AESOP/32 grid steps, spell lists and field frame', () => {
  it('gives what the program gives', () => {
    expect(differing().slice(0, 8)).toEqual([]);
    expect(fields()).toBe(0);
  });

  it('notices a change (null controls)', () => {
    const table = fns(new Gfx(() => new Uint8Array(), new Uint8Array(10)));
    const off = (name: string) => ({ ...table, [name]: (h: never, a: number[], vm: Interpreter) => (table[name]!(h, a, vm) as number) + 1 }) as typeof table;
    for (const name of new Set(v.pure.map(c => c[0]))) expect(differing(off(name)).length, name).toBeGreaterThan(0);
    expect(fields(1)).toBeGreaterThan(0);
  });
});
