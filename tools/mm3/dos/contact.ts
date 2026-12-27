/**
 * `npx tsx tools/mm3/dos/contact.ts OUT name[=dosname,...] ...` (`.mon` = every monster): contact sheets into
 * build/mm3-dos/OUT-N.png, for looking at the frame map. Per file: the Amiga frames; below, the DOS picture the map
 * puts for each (with its number, m = mirrored, s = shrunk more, h = half); below that, every DOS frame.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { amigaBitmap, amigaForm, amigaFrames, columns, dosBitmap, type Bitmap } from './bitmaps';
import { copies } from './files';
import { aligned, matchFile, type Stand } from './match';
import { frameCount } from './paint';

const PER_SHEET = 6, DIGITS = '0123456789msh.';
const FONT = ['757 555 555 555 757', '262 2 2 2 7', '7 1 7 4 7', '7 1 3 1 7', '5 5 7 1 1', '7 4 7 1 7', '7 4 7 5 7', '7 1 1 1 1', '7 5 7 5 7', '7 5 7 1 7', '0 7 7 5 5', '0 3 2 1 6', '4 4 6 5 5', '0 0 0 0 2'];

function png(w: number, h: number, rgb: Uint8Array): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    let c = 0xffffffff;
    for (const b of body) c = table[(c ^ b) & 255]! ^ (c >>> 8);
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const lines = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) lines.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(lines)), chunk('IEND', Buffer.alloc(0))]);
}

const c = copies(), tables = c.amigaData;
const amigaPalette = (await import('node:fs')).readFileSync('public/assets/mm3/amiga/engine/sheets.json', 'utf8');
const palettes = { amiga: (JSON.parse(amigaPalette) as { palette: number[][] }).palette, dos: c.dosPalette };
const [out, ...args] = process.argv.slice(2);
const names = args.flatMap(a => (a === '.mon' ? [...c.amiga.keys()].filter(n => n.endsWith('.mon') && c.dos.has(n)).sort() : [a]));

interface Cell { b: Bitmap; pal: number[][]; label: string }
interface Row { cells: Cell[] }
interface Block { name: string; rows: Row[]; box: { x: number; y: number; w: number; h: number } }

function block(arg: string): Block {
  const [name, others] = arg.split('=') as [string, string?];
  const a = c.amiga.get(name)!;
  const amiga: (Bitmap | null)[] = Array.from({ length: amigaFrames(a) }, (_, i) => { const f = amigaForm(a, i); return f === null ? null : amigaBitmap(a, i, f, tables); });
  const empty: Bitmap = { x: 0, y: 0, w: 0, h: 0, pix: new Int16Array(0) };
  const rows: Row[] = [{ cells: amiga.map((b, i) => ({ b: b ?? empty, pal: palettes.amiga, label: `${i}` })) }];
  const parts = (others ? others.split(',') : [name]).flatMap(dn => (c.dos.has(dn) ? [c.dos.get(dn)!] : []));
  if (parts.length) {
    const map: Stand[] | null = matchFile(name, a, parts, tables, c.dosPatterns, palettes);
    rows.push({ cells: (map ?? []).map((s, i) => {
      const own = amiga[i], m = s.m ?? 0;
      let b = dosBitmap(parts[s.p ?? 0]!, s.f, m | ((s.s ?? 0) << 8), c.dosPatterns);
      if (own && s.half) b = columns(b, own.x, own.x + own.w - 1);
      else if (own) b = aligned(own, b, Boolean(m || s.s));
      return { b, pal: palettes.dos, label: `${s.p ? `${s.p}.` : ''}${s.f}${s.m ? 'm' : ''}${s.s ? `s${s.s}` : ''}${s.half ? 'h' : ''}` };
    }) });
    const all = parts.flatMap((d, p) => Array.from({ length: frameCount(d) }, (_, f) => ({ b: dosBitmap(d, f, 0, c.dosPatterns), pal: palettes.dos, label: `${p ? `${p}.` : ''}${f}` })));
    if (!process.env.NOALL) for (let i = 0; i < all.length; i += 6) rows.push({ cells: all.slice(i, i + 12) });
  }
  let l = 1e9, t = 1e9, r = -1e9, bot = -1e9;
  for (const row of rows) for (const { b } of row.cells) if (b.w) { l = Math.min(l, b.x); t = Math.min(t, b.y); r = Math.max(r, b.x + b.w); bot = Math.max(bot, b.y + b.h); }
  return { name, rows, box: { x: l, y: t, w: r - l, h: bot - t } };
}

mkdirSync('build/mm3-dos', { recursive: true });
const per = Number(process.env.PER || PER_SHEET);
for (let s = 0; s * per < names.length; s++) {
  const blocks = names.slice(s * per, (s + 1) * per).map(block);
  const width = Math.max(...blocks.map(b => Math.max(...b.rows.map(r => r.cells.length)) * (b.box.w + 4))) + 4;
  const height = blocks.reduce((n, b) => n + b.rows.length * (b.box.h + 9) + 12, 0);
  const rgb = new Uint8Array(width * height * 3).fill(96);
  const dot = (x: number, y: number, col: number[]) => { if (x >= 0 && x < width && y >= 0 && y < height) rgb.set(col, (y * width + x) * 3); };
  const text = (s: string, x: number, y: number) => [...s].forEach((ch, k) => {
    const glyph = FONT[DIGITS.indexOf(ch)];
    glyph?.split(' ').forEach((row, j) => { for (let i = 0; i < 3; i++) if (Number(row) & (4 >> i)) dot(x + 4 * k + i, y + j, [255, 255, 255]); });
  });
  let top = 0;
  for (const b of blocks) {
    for (let x = 0; x < width; x++) dot(x, top, [255, 255, 0]);
    top += 4;
    b.rows.forEach((row, n) => {
      row.cells.forEach((cell, i) => {
        const left = 4 + i * (b.box.w + 4), at = top + n * (b.box.h + 9);
        for (let y = 0; y < cell.b.h; y++) for (let x = 0; x < cell.b.w; x++) {
          const v = cell.b.pix[y * cell.b.w + x]!;
          if (v >= 0) dot(left + cell.b.x - b.box.x + x, at + 7 + cell.b.y - b.box.y + y, cell.pal[v]!);
        }
        text(cell.label, left, at + 1);
      });
    });
    top += b.rows.length * (b.box.h + 9) + 8;
  }
  writeFileSync(`build/mm3-dos/${out}-${s}.png`, png(width, height, rgb));
  console.log(`build/mm3-dos/${out}-${s}.png ${width}x${height}: ${blocks.map(b => b.name).join(' ')}`);
}
