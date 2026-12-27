/**
 * The names and tables the closing program's sequence uses, read from the user's `FINALE.EXE`. The numbers here are
 * only where they lie: offsets in its data segment, and four immediate bytes in its code. Nothing is kept in the
 * repository. (`rules_oracle/finale.py` writes made-up values at the same places.)
 */
import type { FinaleData } from './finale';

export function readFinaleData(exe: Uint8Array): FinaleData {
  const u16 = (o: number) => (exe[o] ?? 0) | ((exe[o + 1] ?? 0) << 8);
  const image = u16(8) * 16;                              // the load image follows the header
  const base = image + u16(image + 1) * 16;               // the start-up's first instruction loads the data segment
  const text = (o: number) => {
    let out = '';
    for (let i = base + o; exe[i] && out.length < 40; i++) out += String.fromCharCode(exe[i]!);
    return out;
  };
  const words = (o: number, n: number) => Array.from({ length: n }, (_, i) => u16(base + o + 2 * i));
  const pairs = (o: number): [number, number][] => Array.from({ length: 24 }, (_, i) => [u16(base + o + 4 * i), u16(base + o + 4 * i + 2)]);
  const bytes = (o: number, n: number) => Array.from(exe.subarray(base + o, base + o + n));
  const breaks: number[] = [];
  for (let i = base + 0xe45; exe[i] && breaks.length < 16; i++) breaks.push(exe[i]!);
  const data: FinaleData = {
    files: {
      font: text(0x142), texts: text(0x14c), script: text(0x159), score: text(0xe48), picture: '', palette: text(0xe51),
      backdrop: text(0xe6a), credits: text(0xe73), door: text(0xe3c),
      wsaExt: '.' + text(0x1a7), cpsExt: text(0x1ab).slice(2), pictureExt: text(0x179), speech: text(0xf3c),
      champions: [0x173, 0x17e, 0x18a, 0x196].map(text), voices: [0x1b2, 0x1be, 0x1cb, 0x1d8].map(text),
      shapes: Array.from({ length: 28 }, (_, i) => text(u16(base + 0x6aa + 4 * i))),
    },
    speechAt: 7, speechLetters: [0x7991, 0x799b, 0x79a5, 0x79af].map(o => exe[image + o] ?? 0),
    lineBreaks: breaks,
    frameShape: words(0xe08, 24), near: pairs(0xc58), far: pairs(0xbf8), near2: pairs(0xcb8), far2: pairs(0xb98),
    scaleX: words(0xda8, 24), scaleY: words(0xdd8, 24), blendA: bytes(0xfe, 4), blendB: bytes(0x106, 4),
  };
  if (!data.files.script.endsWith('.TIM') || data.files.shapes.some(n => !n)) throw new Error('not the closing program this port reads');
  return data;
}
