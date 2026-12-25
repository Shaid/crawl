/**
 * Perihelion (Amiga): modules, samples and IFF pictures -> public/assets/perihelion/amiga/.
 *   npx tsx tools/perihelion/amiga/export-media.ts
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { assetDir, dataManifestEntry, manifestEntry, writeJson, writeManifest, type ManifestEntry } from '../../shared/asset-paths.ts';
import { decodeIlbm, ilbmToRGBA } from '../../shared/ilbm.ts';
import { dataDir } from './exe.ts';
import { findForms, findModules } from './media.ts';

const GAME = 'perihelion';
const PLATFORM = 'amiga';

export function exportMedia(dir = dataDir()) {
  const audio = assetDir('audio', GAME, PLATFORM);
  const screens = assetDir('screens', GAME, PLATFORM);
  const modules: Array<{ file: string; source: string; offset: number; bytes: number; title: string }> = [];
  const samples: Array<{ file: string; source: string; offset: number; bytes: number }> = [];
  const pictures: Array<{ file: string; source: string; offset: number; w: number; h: number }> = [];
  const animations: Array<{ source: string; offset: number; bytes: number }> = [];
  const entries: ManifestEntry[] = [];
  for (const name of readdirSync(dir).filter((n) => /^[0-9A-F]{16}$/.test(n)).sort()) {
    const b = new Uint8Array(readFileSync(resolve(dir, name)));
    for (const m of findModules(b)) {
      const file = `${name}${m.offset ? `-${m.offset.toString(16)}` : ''}.mod`;
      writeFileSync(resolve(audio, file), b.subarray(m.offset, m.offset + m.length));
      modules.push({ file, source: name, offset: m.offset, bytes: m.length, title: m.title });
    }
    for (const f of findForms(b)) {
      const stem = `${name}${f.offset ? `-${f.offset.toString(16)}` : ''}`;
      const bytes = b.subarray(f.offset, f.offset + f.length);
      if (f.type === 'ANIM') { animations.push({ source: name, offset: f.offset, bytes: f.length }); continue; }
      if (f.type === '8SVX') {
        writeFileSync(resolve(audio, `${stem}.8svx`), bytes);
        samples.push({ file: `${stem}.8svx`, source: name, offset: f.offset, bytes: f.length });
        continue;
      }
      const bmp = decodeIlbm(bytes);
      if (!bmp) continue;
      const out = new PNG({ width: bmp.width, height: bmp.height });
      out.data.set(ilbmToRGBA(bmp));
      writeFileSync(resolve(screens, `ilbm-${stem}.png`), PNG.sync.write(out));
      pictures.push({ file: `ilbm-${stem}.png`, source: name, offset: f.offset, w: bmp.width, h: bmp.height });
      entries.push(manifestEntry(`screens/ilbm-${stem}`, 1, true));
    }
  }
  writeJson(resolve(assetDir('data', GAME, PLATFORM), 'media.json'), { modules, samples, pictures, animations });
  writeManifest([...entries, dataManifestEntry('data/media', 'data/media.json')], GAME, PLATFORM);
  return { modules: modules.length, samples: samples.length, pictures: pictures.length, animations: animations.length };
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(exportMedia());
