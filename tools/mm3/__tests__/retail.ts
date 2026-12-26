/** The user's own files, for tests: the data segment of the executable and the maze records of mm3.cur. */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import type { ImageMem } from '../image-mem';
import { dataHunkOf } from '../remake/data-hunk';

export const EXE = 'data/mm3/amiga/Might&MagicIII';

export function dataHunk() {
  const d = dataHunkOf(readFileSync(EXE));
  return { at: (disp: number) => d[0x7ffe + disp] ?? 0, fill: (m: ImageMem) => m.bytes.set(d) };
}

/** maze record by map id, from the extractor's own reader (Python), so the test does not depend on the extracted assets */
export function mazeFiles(): (id: number) => Uint8Array | undefined {
  const out = execFileSync('python3', ['-c',
    "import sys,json,base64; sys.path.insert(0,'tools/mm3/remake'); from current import current_files; " +
    "print(json.dumps({str(i): base64.b64encode(m).decode() for i in range(1,121) for m in [current_files()('maze%02d.dat' % i)] if m}))"], { maxBuffer: 1 << 24 }).toString();
  const all = JSON.parse(out) as Record<string, string>;
  return id => (all[id] ? Uint8Array.from(Buffer.from(all[id], 'base64')) : undefined);
}
