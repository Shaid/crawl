/** For the offline tools only (Node): every named picture file of the user's two copies. */
import { execFileSync } from 'node:child_process';

export const PICTURE = /\.(vga|mon|fac|icn|pic|out|til|brd|sky|raw)$/;

export interface Copies { amiga: Map<string, Uint8Array>; dos: Map<string, Uint8Array>; amigaData: Uint8Array; dosPalette: number[][]; dosPatterns: number[] }

export function copies(): Copies {
  const out = execFileSync('python3', ['-c', `
import sys,json,base64,struct
for p in ('scripts','tools/mm3/dos'): sys.path.insert(0,p)
from vga_extract import archive, RENAMED
from mm3lib.amiga_cc import load_named_entries, amiga_hash
get=archive(); b=lambda x: base64.b64encode(x).decode()
names=[l.strip().lower() for l in open('scripts/mm3lib/dos_filenames.txt',encoding='latin-1') if l.strip()]
named,keyed={},{}
for e in load_named_entries('data/mm3/amiga'):
    named.setdefault(e[0].lower(),e[1]); keyed.setdefault(e[4].key,e[1])
a,d={},{}
for n in sorted(set(names)|set(named)|{'back.raw','firelizrd.mon','snowtree.vga','scroll.dat','guild.out','train.out','guild1.out','guild2.out','train1.out','train2.out','train3.out','train4.out'}):
    if n.rsplit('.',1)[-1] not in ('vga','mon','fac','icn','pic','out','til','brd','sky','raw'): continue
    x=named.get(n)
    if x is None: x=keyed.get(amiga_hash(n))
    y=get(RENAMED.get(n,n))
    if x is not None: a[n]=b(x)
    if y is not None and n not in RENAMED.values(): d[n]=b(y)
drv=get('vga'); pal=drv[0x39c:0x69c]
data=json.load(open('public/assets/mm3/amiga/engine/sheets.json'))['tables']
print(json.dumps({'a':a,'d':d,'data':data,'patterns':list(struct.unpack_from('<4H',drv,0xb6a)),'pal':[[(v<<2)|(v>>4) for v in pal[i:i+3]] for i in range(0,768,3)]}))`], { maxBuffer: 1 << 28 }).toString();
  const j = JSON.parse(out) as { a: Record<string, string>; d: Record<string, string>; data: string; pal: number[][]; patterns: number[] };
  const bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));
  const map = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k, bytes(v)]));
  return { amiga: map(j.a), dos: map(j.d), amigaData: bytes(j.data), dosPalette: j.pal, dosPatterns: j.patterns };
}
