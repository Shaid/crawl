import type { MakerData } from './maker.ts';
import type { MakerArt } from './maker-render.ts';
/** The shape of the extracted `engine/game.json` and how the engine reads it. Browser-safe. */
import type { TransferTables } from './transfer.ts';
import { decodeClassJson, type SopClassData } from '../../aesop/vm.ts';

export interface PackFile {
  classes: Parameters<typeof decodeClassJson>[0][];
  /** [number, offset, length] into `resources` */
  index: [number, number, number][];
  resources: string;
  saves: Record<string, string>;
  codes: string;
  transfer: TransferTables;
  maker: { image: string; dataSegment: number; items: string; types: string };
  makerArt: Record<keyof MakerArt, string>;
}

export interface World {
  classes: SopClassData[];
  res: (id: number) => Uint8Array;
  saves: Map<string, Uint8Array>;
  codes: Uint8Array;
  transfer: TransferTables;
  maker: MakerData;
  makerArt: MakerArt;
}

const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export function parsePack(j: PackFile): World {
  const all = unb64(j.resources);
  const by = new Map(j.index.map(([id, at, n]) => [id, all.subarray(at, at + n)]));
  return {
    classes: j.classes.map(decodeClassJson),
    res: id => { const r = by.get(id); if (!r) throw new Error(`no resource ${id}`); return r; },
    saves: new Map(Object.entries(j.saves).map(([n, b]) => [n, unb64(b)])),
    codes: unb64(j.codes), transfer: j.transfer, maker: { image: unb64(j.maker.image), dataSegment: j.maker.dataSegment, items: unb64(j.maker.items), types: unb64(j.maker.types) },
    makerArt: Object.fromEntries(Object.entries(j.makerArt).map(([n, b]) => [n, unb64(b)])) as unknown as MakerArt,
  };
}
