/** Every call a fighting or monster port makes on the host is answered by the engine or listed here with why not. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8');
/** nothing to do in the remake */
const SILENT: Record<string, string> = {
  sound: 'no sound yet', 'page.redraw': 'the page is drawn from the state every frame', 'sound.at': 'no sound yet', 'sound.door': 'no sound yet', 'char.redraw': 'the panel is drawn from the state every frame', 'item.picked': 'the pointer is drawn from the state every frame',
};
const calls = (src: string) => [...new Set([...src.matchAll(/g\.call\('([^']+)'/g)].map(m => m[1]!))];

describe('EOB2 host calls of the monster and attack ports', () => {
  it('are each answered by the engine or listed', () => {
    const engine = read('remake/engine.ts');
    const made = ['monsters.ts', 'blow.ts', 'strike.ts', 'timers.ts', 'flight.ts', 'camp.ts', 'camp-spells.ts', 'camp-draw.ts', 'spells.ts', 'book-draw.ts', 'member.ts', 'burst.ts', 'near.ts', 'use.ts', 'loop.ts'].flatMap(f => calls(read(f)));
    expect(made.length).toBeGreaterThan(8);
    expect(made.filter(n => !SILENT[n] && !n.startsWith('skip:') && !engine.includes(`name === '${n}'`))).toEqual([]);
  });
});
