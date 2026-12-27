/**
 * The words of a member page's stat box: the calls `rules7.ts` `statBox` makes, printed with the program's own format
 * strings, names and award list, all read from the user's files when the game is loaded. The text codes that place and
 * colour things on the program's screen are turned into plain lines (ours).
 */
import { codeHunks } from '../sound/tables.ts';
import { awardKinds, type AwardKind, type Print } from '../rules7.ts';
import { dataStrings } from './data-hunk.ts';
import { plain } from './squares.ts';

export interface StatWords { overlay: Uint8Array; names: Map<number, string>; awards: string[]; kinds: AwardKind[] }

/** the tables of pointers the boxes (and the spell that names monsters) take words from: place in the data segment, entries */
const TABLES: [number, number][] = [[-0x478e, 20], [-0x44aa, 24], [-0x473e, 18], [-0x47d2, 16], [-0x4d46, 3], [-0x483e, 10], [-0x4792, 1], [-0x45a2, 20],
  // the member page's race, sex and alignment words and its title, and the question of exchanging places
  [-0x4812, 6], [-0x47fa, 3], [-0x47ee, 7], [-0x4342, 2], [-0x46b6, 2],
  // the days' names, for the information screen
  [-0x4422, 10],
  // the roster screen's "delete" and "remove"
  [-0x52a2, 2]];

export function statWords(exe: Uint8Array, data: Uint8Array, awards: Uint8Array): StatWords {
  const offsets = TABLES.flatMap(([at, n]) => Array.from({ length: n }, (_, i) => 0x7ffe + at + 4 * i));
  const strings = dataStrings(exe, offsets);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const names = new Map<number, string>();
  offsets.forEach((at, i) => { if (strings[i]) names.set(view.getUint32(at), strings[i]!); });
  const overlay = codeHunks(exe).overlays[7] ?? new Uint8Array(0);
  return { overlay, kinds: awardKinds(overlay), names, awards: new TextDecoder('latin1').decode(awards).split('\0') };
}

const at = (bytes: Uint8Array, from: number) => {
  let s = '';
  for (let i = from; i < bytes.length && bytes[i]; i++) s += String.fromCharCode(bytes[i]!);
  return s;
};

/** `member`: the address and the name of the member the box is of (the awards page prints the name by address) */
export function statLines(w: StatWords, prints: readonly Print[], member: { at: number; name: string }): string[] {
  const buffers = new Map<string, string>();
  const text = (a: number | string): string => typeof a === 'number' ? (a === member.at ? member.name : w.names.get(a) ?? '')
    : a.startsWith('o') ? at(w.overlay, Number(a.slice(1))) : buffers.get(a) ?? '';
  const format = (f: string, args: readonly (number | string)[]) => {
    let k = 0;
    return f.replace(/%(\+?)0*l?([sud%])/g, (_, plus: string, kind: string) => {
      if (kind === '%') return '%';
      const a = args[k++] ?? '';
      if (kind === 's') return text(a);
      const n = kind === 'd' ? Number(a) | 0 : Number(a) >>> 0;
      return plus && n >= 0 ? `+${n}` : String(n);
    });
  };
  for (const [dest, fmt, ...args] of prints) {
    if (fmt === 'copy') buffers.set(dest, text(args[0]!));
    else if (fmt === 'award') buffers.set(dest, w.awards[Number(args[0])] ?? '');
    else if (fmt === 'awardfmt') buffers.set(dest, format(buffers.get(dest) ?? '', args));
    else buffers.set(dest, format(at(w.overlay, fmt), args));
  }
  // the awards page goes back up for its second column
  const [head = '', ...columns] = (buffers.get('out') ?? '').split(/\x0b012/); // eslint-disable-line no-control-regex
  const rows = columns.map(c => c.split('\n'));
  const body = columns.length === 2 ? rows[0]!.map((l, i) => `${plain(l).slice(0, 20).padEnd(20)} ${plain(rows[1]![i] ?? '')}`) : [];
  return [...head.split('\n').map(plain), ...body].map(l => l.trimEnd()).filter(Boolean);
}
