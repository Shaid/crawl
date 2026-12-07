/**
 * MM3 SNES (USA) recon extractor -> build/mm3-snes/ (gitignored; never committed).
 *   npx tsx tools/mm3/snes/extract.ts [rom.sfc] [outDir]
 * 1. header summary, 2. every chained compressed stream decoded by the game's own routine (streams/BB-ADDR.bin),
 * 3. greyscale 4bpp tile sheets of each stream (sheets/BB-ADDR.png), 4. the title screen (BG1 8bpp, from the
 * harness boot), 5. summary.json (counts only).
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { writePNG } from '@seer-project/pipeline';
import { parseHeader } from '../../mm2/snes/rom.ts';
import { SnesBus } from '../../mm2/snes/harness.ts';
import { CPU } from '../../wizardry6/snes/oracle/cpu65816.ts';
import { unpackWithGame, streamHeader } from './decomp.ts';
import { bootMm3, renderMode3 } from './harness.ts';

const DEFAULT_ROM = 'data/mm3/snes/Might and Magic III - Isles of Terra (USA).sfc';

export interface FoundStream {
  cpu: number;
  packed: number;
  size: number;
}

/** Chain-scan: in each bank, from $8000, successive streams (next = start + packed + 2) that the game's routine consumes exactly. */
export function chainScan(rom: Uint8Array, banks: number): FoundStream[] {
  const bus = new SnesBus(rom);
  const cpu = new CPU(bus);
  const out: FoundStream[] = [];
  for (let bank = 0; bank < banks; bank++) {
    let p = 0x8000;
    while (p < 0xfff0) {
      const c = (bank << 16) | p;
      const h = streamHeader(rom, c);
      if (!h || h.size < 16) break;
      const r = unpackWithGame(bus, cpu, c, 4_000_000);
      if (!r || r.yEnd !== 2) break;
      out.push({ cpu: c, packed: h.packed, size: h.size });
      p += h.packed + 2;
    }
  }
  return out;
}

function tileSheet(data: Uint8Array, cols = 16): { w: number; h: number; rgba: Uint8Array } {
  const n = Math.floor(data.length / 32);
  const rows = Math.max(1, Math.ceil(n / cols));
  const w = cols * 8;
  const h = rows * 8;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba[i * 4 + 3] = 255;
  for (let t = 0; t < n; t++) {
    for (let y = 0; y < 8; y++) {
      const o = t * 32 + y * 2;
      for (let x = 0; x < 8; x++) {
        const s = 7 - x;
        const v = ((data[o] >> s) & 1) | (((data[o + 1] >> s) & 1) << 1) | (((data[o + 16] >> s) & 1) << 2) | (((data[o + 17] >> s) & 1) << 3);
        const px = ((Math.floor(t / cols) * 8 + y) * w + (t % cols) * 8 + x) * 4;
        rgba[px] = rgba[px + 1] = rgba[px + 2] = v * 17;
      }
    }
  }
  return { w, h, rgba };
}

function main(): void {
  const romPath = resolve(process.argv[2] ?? DEFAULT_ROM);
  const out = resolve(process.argv[3] ?? 'build/mm3-snes');
  if (!existsSync(romPath)) {
    console.error(`ROM not found: ${romPath}`);
    process.exit(1);
  }
  const rom = new Uint8Array(readFileSync(romPath));
  const hdr = parseHeader(rom);
  mkdirSync(resolve(out, 'streams'), { recursive: true });
  mkdirSync(resolve(out, 'sheets'), { recursive: true });
  const streams = chainScan(rom, rom.length / 0x8000);
  const bus = new SnesBus(rom);
  const cpu = new CPU(bus);
  for (const s of streams) {
    const r = unpackWithGame(bus, cpu, s.cpu, 4_000_000)!;
    const name = `${(s.cpu >> 16).toString(16).padStart(2, '0')}-${(s.cpu & 0xffff).toString(16)}`;
    writeFileSync(resolve(out, 'streams', `${name}.bin`), r.data);
    if (r.data.length >= 64) {
      const t = tileSheet(r.data);
      writePNG(resolve(out, 'sheets', `${name}.png`), t.rgba, t.w, t.h);
    }
  }
  const { bus: b3 } = bootMm3(rom);
  const shot = renderMode3(b3);
  writePNG(resolve(out, 'title.png'), shot.data, shot.w, shot.h);
  writeFileSync(resolve(out, 'summary.json'), JSON.stringify({ header: hdr, streams: streams.length }, null, 1));
  console.log(`streams ${streams.length}, header ${hdr.title} checksumOk=${hdr.checksumOk}`);
}

if (process.argv[1]?.endsWith('extract.ts')) main();
