/**
 * The DOS version's 256-colour pictures on the play screen (`docs/mm3/dosvga/remake-art.md`). Presentation only: it reads
 * the engine's draw lists and writes a picture, nothing else.
 *
 * Two layers: this one is true colour (the DOS backdrop and every picture of a list); the shell's colour-index screen
 * lies over it and holds what the shell draws itself (windows, names, text), 255 where the pictures show through.
 */
import { VgaPainter, type Item, type VgaArt } from '../dos/compose.ts';
import { CLEAR, type SheetsJson } from './draw.ts';

/** `dosvga/engine/sheets.json` and `map.json`, as `npm run mm3:extract:vga` writes them */
export interface DosSheets { patterns: number[]; files: Record<string, string>; palette: number[][] }

const bytesOf = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const filesOf = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k, bytesOf(v)]));

export class VgaLayer {
  readonly rgba = new Uint8ClampedArray(320 * 200 * 4);
  private readonly painter: VgaPainter;
  private readonly back = new Uint8ClampedArray(320 * 200 * 4);
  private readonly screens: ReadonlyMap<string, Uint8Array>;
  private readonly palette: number[][];

  constructor(amiga: SheetsJson, dos: DosSheets, map: VgaArt['map']) {
    const files = filesOf(dos.files);
    this.painter = new VgaPainter({
      amiga: { palette: amiga.palette, tables: bytesOf(amiga.tables), files: filesOf(amiga.files) },
      dos: { palette: dos.palette, patterns: dos.patterns, files }, map,
    });
    const raw = files.get('back.raw');
    if (!raw || raw.length !== 320 * 200) throw new Error('no DOS backdrop in the assets');
    raw.forEach((v, i) => this.back.set([...dos.palette[v]!, 255], 4 * i));
    this.screens = files;
    this.palette = dos.palette;
  }

  /** `assetBase` is the Amiga folder's; the DOS one is its sibling */
  static async load(assetBase: string, amiga: SheetsJson): Promise<VgaLayer> {
    const base = assetBase.replace('/amiga/', '/dosvga/');
    const get = async <T>(name: string) => {
      const r = await fetch(`${base}/${name}`);
      if (!r.ok) throw new Error(`${name}: ${r.status}`);
      return await r.json() as T;
    };
    return new VgaLayer(amiga, await get<DosSheets>('sheets.json'), await get<VgaArt['map']>('map.json'));
  }

  /** a new picture: the backdrop (or another full screen of the program's), and an index screen with nothing on it */
  start(screen: Uint8Array, full?: string) {
    const raw = full ? this.screens.get(full) : undefined;
    if (raw && raw.length === 320 * 200) raw.forEach((v, i) => this.rgba.set([...this.palette[v]!, 255], 4 * i));
    else this.rgba.set(this.back);
    screen.fill(CLEAR);
    return !!raw;
  }

  /** paint a list; what the index screen held where it lands is taken away */
  paint<T extends Item>(screen: Uint8Array, list: readonly T[], nameOf: (d: T) => string | null) {
    this.painter.paintList(this.rgba, list, nameOf, screen);
  }

  /** the two layers as one picture */
  merge(screen: Uint8Array, palette: SheetsJson['palette'], out: Uint8ClampedArray) {
    out.set(this.rgba);
    for (let i = 0; i < screen.length; i++) {
      const v = screen[i]!;
      if (v === CLEAR) continue;
      const c = palette[v] ?? [0, 0, 0];
      out[4 * i] = c[0]!;
      out[4 * i + 1] = c[1]!;
      out[4 * i + 2] = c[2]!;
      out[4 * i + 3] = 255;
    }
  }
}
