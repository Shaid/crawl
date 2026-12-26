/**
 * What the end of the game needs from the user's files, for `../finale.ts`: offline only. The first routine part is a
 * straight run of calls with constant arguments; `decodeScript` reads those out of the overlay unit's code (the forms
 * the compiler used there, no others), taking the branches the program takes with a VGA screen, AdLib sound and no key.
 * The tables and texts are read where the program reads them. Output is the user's and stays in gitignored
 * public/assets.
 */
import type { EndingData, Rect, Step } from '../finale.ts';

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

/** the program's image, its data segment, far bytes by the file's own segment numbers, and the overlay units */
function open(exe: Uint8Array) {
  const header = u16(exe, 8) * 16, end = (u16(exe, 4) - 1) * 512 + (u16(exe, 2) || 512);
  const image = exe.subarray(header, end);
  const data = image.subarray(u16(image, 1) * 16);
  // Borland's segment table: the longest-named run of relocations 8 bytes apart; overlay fixups index it
  const relocs = new Set<number>();
  for (let i = 0; i < u16(exe, 6); i++) { const at = u16(exe, 24) + 4 * i; relocs.add(u16(exe, at + 2) * 16 + u16(exe, at)); }
  let table: number[] = [], best = 0;
  for (const a of relocs) {
    if (relocs.has(a - 8)) continue;
    let n = 0;
    while (relocs.has(a + 8 * n)) n++;
    if (n < 20) continue;
    const entries = Array.from({ length: n }, (_, k) => u16(image, a + 8 * k)), distinct = new Set(entries).size;
    if (distinct > best) { best = distinct; table = entries; }
  }
  let overlay = end;
  while (overlay < exe.length && !(exe[overlay] === 0x46 && exe[overlay + 1] === 0x42 && exe[overlay + 2] === 0x4f && exe[overlay + 3] === 0x56)) overlay++;
  /** the unit whose code `wanted` accepts, its fixups turned into the file's segment numbers */
  const unit = (wanted: (code: Uint8Array) => boolean): Uint8Array => {
    for (let off = 0; off < image.length - 32; off += 16) {
      if (image[off] !== 0xcd || image[off + 1] !== 0x3f) continue;
      const at = overlay + 16 + u32(image, off + 4), size = u16(image, off + 8), fixes = u16(image, off + 10), entries = u16(image, off + 12);
      if (!entries || entries > 200 || at + size > exe.length) continue;
      const code = exe.slice(at, at + size);
      if (!wanted(code)) continue;
      for (let i = 0; i < fixes >> 1; i++) {
        const o = u16(exe, at + size + 2 * i), s = table[u16(code, o) >> 3]!;
        code[o] = s & 0xff;
        code[o + 1] = s >> 8;
      }
      return code;
    }
    throw new Error('START.EXE: the unit of the ending was not found');
  };
  return { image, data, unit, far: (segment: number, offset: number) => image[segment * 16 + offset] ?? 0 };
}

/** the unit's own routines by their offsets in it, and the sound routines by segment:offset */
const CALLS: Record<number, 'wait' | 'anim' | 'picture' | 'narrate' | 'clear' | 'fade.start' | 'view' | 'wipe' | 'tick' | 'scroller'> = {
  0x865: 'wait', 0xaeb: 'anim', 0x765: 'picture', 0xe59: 'narrate', 0xfbc: 'clear', 0x1265: 'fade.start', 0x7de: 'view', 0x823: 'wipe', 0x12b4: 'tick', 0x255: 'scroller',
};
/** where the script begins: the first sound request after the palettes are read */
const START = 0x142d;

type Value = number | { clock: number } | { clockHigh: true } | { palette: number; part: 0 | 1 } | { word: number };

function decodeScript(code: Uint8Array, data: Uint8Array): { steps: Step[]; texts: number[] } {
  const steps: Step[] = [], texts: number[] = [], stack: Value[] = [];
  const r: { ax: Value; dx: Value } = { ax: 0, dx: 0 };
  const WORDS: Record<number, number> = { 0x628a: 3, 0x638a: 1, 0x1b1e: 0 };
  let es = 0, flags = 0, pc = START;
  const b = () => code[pc++]!, w = () => { const v = u16(code, pc); pc += 2; return v; };
  const rel8 = () => { const d = (b() << 24) >> 24; return pc + d; };
  const num = (v: Value) => { if (typeof v !== 'number') throw new Error(`ending script: not a number at ${pc.toString(16)}`); return v; };
  const name = (at: number) => { let s = ''; for (let i = at; data[i]; i++) s += String.fromCharCode(data[i]!); return s; };
  for (let guard = 0; guard < 20000; guard++) {
    const at = pc, op = b();
    if (op === 0xb8) r.ax = w();
    else if (op === 0xba) r.dx = w();
    else if (op === 0x33 && code[pc] === 0xc0) { pc++; r.ax = 0; }
    else if (op === 0x33 && code[pc] === 0xd2) { pc++; r.dx = 0; }
    else if (op === 0x50) stack.push(r.ax);
    else if (op === 0x52) stack.push(r.dx);
    else if (op === 0x1e) stack.push({ word: -1 });
    else if (op === 0x0e) continue;                              // push cs before a near call of a far routine
    else if (op === 0x44) continue;                              // inc sp
    else if (op === 0x83 && code[pc] === 0xc4) pc += 2;          // add sp
    else if (op === 0xa1) { const a = w(); r.ax = a === 0x667e ? { clockHigh: true } : { word: a }; }
    else if (op === 0x8b && code[pc] === 0x16) { pc++; const a = w(); r.dx = a === 0x667c ? { clock: 0 } : { word: a }; }
    else if (op === 0x83 && code[pc] === 0xc2) { pc++; const n = b(); r.dx = { clock: n }; }
    else if (op === 0x15) pc += 2;                               // adc ax, 0
    else if (op === 0x83 && code[pc] === 0xd0) pc += 2;
    else if (op === 0x8e && code[pc] === 0xc0) { pc++; es = num(r.ax); }
    else if (op === 0x26 && code[pc] === 0xff && code[pc + 1] === 0x36) { pc += 2; const a = w(); stack.push(es === 0x2675 ? { palette: a >> 2, part: (a & 2) ? 1 : 0 } : { word: a }); }
    else if (op === 0x26 && code[pc] === 0xff && code[pc + 1] === 0x77) { pc += 2; b(); stack.push({ word: -1 }); }
    else if (op === 0xff && code[pc] === 0x36) { pc++; stack.push({ word: w() }); }
    else if (op === 0x83 && code[pc] === 0x3e) { pc++; const a = w(), v = b(); if (!(a in WORDS)) throw new Error(`ending script: a test of ${a.toString(16)}`); flags = WORDS[a]! - v; }
    else if (op === 0x3d) flags = num(r.ax) - w();
    else if (op === 0x74) { const to = rel8(); if (flags === 0) pc = to; }
    else if (op === 0x75) { const to = rel8(); if (flags !== 0) pc = to; }
    else if (op === 0x7c) { const to = rel8(); if (flags < 0) pc = to; }
    else if (op === 0xeb) pc = rel8();
    else if (op === 0xe9) { const d = w(); pc = (pc + d) & 0xffff; }
    else if (op === 0xc7 && code[pc] === 0x06) pc += 5;          // mov word [..], n: flags of its own
    else if (op === 0xff && code[pc] === 0x1e) pc += 3;          // through the screen driver: wait for the beam
    else if (op === 0xe8) {
      const d = w(), target = (pc + d) & 0xffff, what = CALLS[target];
      const arg = (i: number) => stack[stack.length - 1 - i]!;
      if (what === 'scroller') return { steps, texts };
      else if (what === 'wait') {
        const low = arg(0);
        if (typeof low !== 'object' || !('clock' in low)) throw new Error('ending script: a wait without the clock');
        steps.push(['wait', low.clock]);
      } else if (what === 'anim') steps.push(['anim', num(arg(0))]);
      else if (what === 'picture') steps.push(['picture', num(arg(0)), num(arg(1))]);
      else if (what === 'narrate') { texts.push(num(arg(2))); steps.push(['narrate', num(arg(0))]); }
      else if (what === 'clear') steps.push(['clear']);
      else if (what === 'fade.start') steps.push(['fade.start', (arg(0) as { palette: number }).palette, num(arg(2))]);
      else if (what === 'view') steps.push(['view', num(arg(0))]);
      else if (what === 'wipe') steps.push(['wipe', num(arg(0))]);
      else if (what !== 'tick') throw new Error(`ending script: a call to ${target.toString(16)}`);
      stack.length = 0;
    } else if (op === 0x9a) {
      const off = w(), seg = w(), call = `${seg.toString(16)}:${off.toString(16)}`;
      const arg = (i: number) => stack[stack.length - 1 - i]!;
      if (call === '1c9f:aa') steps.push(['sound', num(arg(0))]);
      else if (call === '1c9f:9') steps.push(['sounds', name(num(arg(0)))]);
      else if (call === '2374:4') steps.push(['palette.copy', (arg(0) as { palette: number }).palette]);
      else if (call === '1d92:a') steps.push(['copy', ...Array.from({ length: 8 }, (_, i) => num(arg(i)))]);
      else if (call === '0:70e3') steps.push(['palette.take', (arg(2) as { palette: number }).palette]);   // memcpy(current, palette k)
      else if (call === '0:251') { r.ax = 99; continue; }        // the music's beat: read until it is far enough
      else if (call !== '210b:1') throw new Error(`ending script: a far call to ${call}`);
      stack.length = 0;
    } else throw new Error(`ending script: byte ${op.toString(16)} at ${at.toString(16)}`);
    if (op === 0x3d) steps.push(['beat', u16(code, at + 1)]);
  }
  throw new Error('ending script: no end');
}

export function readEnding(exe: Uint8Array): EndingData {
  const p = open(exe), data = p.data;
  const cstr = (read: (i: number) => number, at = 0) => { let s = ''; for (let i = at; read(i); i++) s += String.fromCharCode(read(i)); return s; };
  const near = (o: number) => (i: number) => data[o + i] ?? 0;
  const pointer = (o: number) => ({ off: u16(data, o), seg: u16(data, o + 2) });
  const names = (at: number) => cstr(near(pointer(at).off));
  const marker = (() => { for (let i = 0; i < 0x8000; i++) if (cstr(near(i)).startsWith('FINALE_%d')) return i; throw new Error('START.EXE: the ending\'s palettes are not named'); })();
  const code = p.unit(c => { for (let i = 0; i + 3 < c.length; i++) if (c[i] === 0xb8 && u16(c, i + 1) === marker && c[i + 3] === 0x50) return true; return false; });
  const { steps, texts } = decodeScript(code, data);
  const list = (table: number, k: number) => { const q = pointer(table + 4 * k); return { q, at: (i: number) => p.far(q.seg, q.off + i) }; };
  const anims = Array.from({ length: 21 }, (_, k) => {
    const { at } = list(0x1b22, k), out: number[][] = [];
    for (let i = 0; at(11 * i) !== 0xff && i < 200; i++) out.push(Array.from({ length: 11 }, (_, j) => at(11 * i + j)));
    return out;
  });
  const pictures = Array.from({ length: 13 }, (_, k) => names(0x1baa + 4 * k).replace(/\..*$/, ''));
  const cuts = pictures.map((_, k): [number, Rect][] => {
    const { q, at } = list(0x1b76, k), out: [number, Rect][] = [];
    if (!q.seg && !q.off) return out;
    for (let i = 0; at(6 * i + 4) && i < 60; i++) {
      const n = ((at(6 * i) | (at(6 * i + 1) << 8)) << 16) >> 16;
      out.push([Math.abs(n), [at(6 * i + 2), at(6 * i + 3), at(6 * i + 4), at(6 * i + 5)]]);
    }
    return out;
  });
  const windows = Object.fromEntries([0x11, 0x12].map(n => [n, [0, 2, 4, 6].map(o => u16(data, 0x1cfc + 16 * n + o)) as Rect]));
  return {
    steps, anims, cuts, pictures,
    narration: texts.map(seg => cstr(i => p.far(seg, i))),
    credits: cstr(i => p.far(0x2747, i)),
    windows,
    faces: Array.from({ length: 6 }, (_, i) => [u16(data, 0x1be4 + 4 * i), u16(data, 0x1be6 + 4 * i)]),
  };
}
