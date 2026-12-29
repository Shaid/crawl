/** Decoded `.SCR` sets for view_oracle.py -> build/cache/crystaldragon/sets/<id>.bin (gitignored). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readExe, readNameIds, readData, fileName } from '../load.ts';
import { unSA } from '../codec.ts';

const out = resolve('build/cache/crystaldragon/sets');
mkdirSync(out, { recursive: true });
for (const id of readNameIds(readExe()).values()) writeFileSync(resolve(out, `${fileName(id)}.bin`), unSA(readData(fileName(id))));
writeFileSync(resolve(out, '13.bin'), unSA(readData('13')));
writeFileSync(resolve(out, '14.bin'), unSA(readData('14')));
