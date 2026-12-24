/** The epilogue's picture at every vertical blank it changes, from the verified port (tools/blackcrypt/remake/ending.ts), for verify_exe.py. */
import { readFileSync, writeFileSync } from 'node:fs';
import { EndingClock } from '../../tools/blackcrypt/remake/ending';
const D = new URL('../../data/blackcrypt/amiga/', import.meta.url).pathname;
const f = { bcdfu: new Uint8Array(readFileSync(D + 'bcdfu')), bcdfv: new Uint8Array(readFileSync(D + 'bcdfv')) };
const fnv = (b: Uint8Array | Uint8ClampedArray) => { let h = 0x811c9dc5; for (let i = 0; i < b.length; i++) { h ^= b[i]!; h = Math.imul(h, 16777619) >>> 0; } return h; };
const cases: Record<string, (n: number) => boolean> = { quiet: n => n > 16000, clicks: n => n % 700 < 3 };
const out: Record<string, unknown> = {};
for (const [name, held] of Object.entries(cases)) {
  const c = new EndingClock(f, 'PAL'), ev: string[] = [], fr: [number, number][] = []; let last = -1, rev = -1;
  c.player.button = held; c.onMusic = (e, vb) => { if (e !== 'fade') ev.push(`${e}@${vb}`); };
  while (!c.done) { c.advance(20); if (c.player.rev !== rev) { rev = c.player.rev; const h = fnv(c.player.rgba()); if (h !== last) { fr.push([c.frames, h]); last = h; } } }
  out[name] = { frames: fr, ev, vb: c.frames, vbn: c.player.vbn };
}
writeFileSync(process.argv[2]!, JSON.stringify(out));
