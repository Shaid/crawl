/** Unpack what view_oracle.py loads -> build/cache/evilsdoom/unpacked/ (gitignored). */
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { unpacked } from '../export-walker.ts';

for (const dir of ['PRG', 'WAL', 'EVE', 'DOR', 'MON']) {
  for (const f of readdirSync(resolve('data/evilsdoom/amigaaga/data', dir))) {
    if (!f.endsWith('.info')) unpacked(`${dir}/${f}`);
  }
}
