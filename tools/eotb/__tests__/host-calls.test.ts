/** Every call a ported routine makes to its host is answered by the engine, or listed there as drawing only. */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve(__dirname, '..'), read = (f: string) => readFileSync(resolve(dir, f), 'utf8');

/** the names in `call('x'`, `say(g, 'x'` and the two-way form `call(c ? 'x' : 'y'` of the ports */
function asked(): string[] {
  const names = new Set<string>();
  for (const f of readdirSync(dir).filter(f => f.endsWith('.ts'))) {
    for (const m of read(f).matchAll(/(?:\.call\(|\bsay\(g, )\s*(?:g\.u8\(0xfb44\) \? )?'([^']+)'(?: : '([^']+)')?/g)) {
      for (const n of m.slice(1)) if (n) names.add(n);
    }
  }
  return [...names].sort();
}
const answered = read('remake/engine.ts') + read('remake/camp-screen.ts');
const missing = (names: string[], src: string) => names.filter(n => !src.includes(`'${n}'`));

describe('EOB1 host calls', () => {
  it('are all answered or listed', () => {
    expect(asked().length).toBeGreaterThan(80);
    expect(missing(asked(), answered)).toEqual([]);
    // null control: without the wall-hit branch the census names it
    expect(missing(asked(), answered.replaceAll("'wall.hit'", ''))).toEqual(['wall.hit']);
  });
});
