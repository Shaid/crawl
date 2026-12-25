/**
 * Unpack every script of the user's Ishar (Amiga) disk files for the script VM, ahead of play: the engine never
 * unpacks at load. Writes public/assets/ishar/amigaaga/vm/scripts.json (gitignored).
 *
 *   npx tsx tools/ishar/amigaaga/vm-extract.ts [dataDir]
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assetRoot } from '../../shared/asset-paths.ts';
import { unpackSilmarilsScript } from '../../shared/silmarils-unpack.ts';
import { unpackA1 } from '../vm/unpack.ts';

const dir = resolve(process.argv[2] ?? 'data/ishar/amigaaga');
const out = join(assetRoot('ishar', 'amigaaga'), 'vm');

const scripts: Record<string, { isMain: boolean; magic: number; spec?: string; data: string }> = {};
for (const file of readdirSync(dir).sort()) {
  const m = /^(.+)\.(do|co|ao)$/i.exec(file);
  if (!m) continue;
  const buf = readFileSync(join(dir, file));
  const isMain = buf.readUInt16BE(4) === 0;
  const header = isMain ? 22 : 6;
  // the RLE kind (only MAIN here) goes through the existing decoder; the LZ kind through ours
  const data = buf[0] === 0xa1
    ? unpackA1(buf.subarray(header), (buf.readUInt32BE(0) & 0xffffff) - header)
    : unpackSilmarilsScript(buf)!.data;
  scripts[m[1]!.toUpperCase()] = {
    isMain,
    magic: buf.readUInt32BE(0),
    ...(isMain ? { spec: buf.subarray(6, 22).toString('base64') } : {}),
    data: Buffer.from(data).toString('base64'),
  };
}
if (!scripts.MAIN?.isMain) throw new Error(`no main script in ${dir}`);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'scripts.json'), JSON.stringify({ scripts }));
console.log(`${Object.keys(scripts).length} scripts -> ${join(out, 'scripts.json')}`);
