import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dataDir } from '../amiga/exe.ts';
import { findForms, findModules, moduleAt } from '../amiga/media.ts';

describe('Perihelion media finders (synthetic)', () => {
  it('sizes a module from its own header and ignores a tag without room for the samples', () => {
    const b = new Uint8Array(1084 + 2048 + 4 + 16);
    b.set([0x4d, 0x2e, 0x4b, 0x2e], 1080);
    b[952] = 1; // two patterns
    b[20 + 23] = 2; // sample 1: 2 words
    expect(moduleAt(b, 0)!.length).toBe(1084 + 2048 + 4);
    expect(findModules(b).length).toBe(1);
    expect(moduleAt(b.subarray(0, 2000), 0)).toBeNull();
  });
});

const HAVE_DATA = existsSync(resolve(dataDir(), '000316B00105D570'));

describe.skipIf(!HAVE_DATA)('Perihelion media (the user\'s files)', () => {
  it('15 module files (one with a tail) plus 5 modules inside other files; 13 samples', () => {
    const dir = dataDir();
    let whole = 0, tail = 0, inner = 0, svx = 0;
    for (const n of readdirSync(dir).filter((x) => /^[0-9A-F]{16}$/.test(x))) {
      const b = new Uint8Array(readFileSync(resolve(dir, n)));
      for (const m of findModules(b)) {
        if (m.offset) inner++;
        else if (m.length === b.length) whole++;
        else tail++;
      }
      svx += findForms(b, ['8SVX']).length;
    }
    // inside other files: the boot loader's, two intro pieces, and the effect bank (stored twice)
    expect([whole, tail, inner, svx]).toEqual([14, 1, 5, 13]);
  });
});
