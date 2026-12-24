/**
 * The walked map (docs/remake-game-view-plan.md phase 2): which squares the party stood on while the assist switch was on. An aid of the remake, off by default, never the
 * game's own map: a title offers it as a separate `MapView` with `source: 'assist-walked'` and only with assist on.
 *
 * It lives in the title's own settings store, never in engine memory or in a save, and holds squares only: what a square looks like is read from the running game when the
 * map is drawn. One record per game (`game`: the shell's id for a game, which every save of that game carries), so two games never share squares; an earlier save of the same
 * game keeps what was walked since, as a player's own notes would. Without an id or a store the squares last as long as the view.
 */
export interface KeepStore { get(key: string): string | null | undefined; set(key: string, value: string): void; remove(key: string): void }

/** games kept; the least recently walked goes first */
export const WALKED_GAMES = 40;
const LIST = 'walked', keyOf = (game: string) => `walked.${game}`;
interface Area { w: number; h: number; bits: Uint8Array }

const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
function parse(s: string | null | undefined): Map<string, Area> {
  const out = new Map<string, Area>(); if (!s) return out;
  try {
    const j = JSON.parse(s) as { v?: unknown; areas?: Record<string, [number, number, string]> };
    if (j.v !== 1 || !j.areas) return out;
    for (const [id, [w, h, bits]] of Object.entries(j.areas)) {
      const n = (w * h + 7) >> 3; if (!(w > 0 && h > 0) || typeof bits !== 'string' || bits.length !== 2 * n || /[^0-9a-f]/.test(bits)) continue;
      out.set(id, { w, h, bits: Uint8Array.from({ length: n }, (_, i) => parseInt(bits.slice(2 * i, 2 * i + 2), 16)) });
    }
  } catch { out.clear(); }   // an unreadable record is no record
  return out;
}

export class WalkedMap {
  private readonly areas: Map<string, Area>;
  private readonly store: KeepStore | null; private readonly game: string | null;
  constructor(store: KeepStore | null | undefined, game: string | null | undefined) {
    this.store = store && game ? store : null; this.game = game ?? null;
    this.areas = parse(this.store?.get(keyOf(game!)));
  }
  /** the party stands on (x, y); true = a square not known before. The caller asks only while assist is on */
  visit(area: string, w: number, h: number, x: number, y: number): boolean {
    if (!(x >= 0 && y >= 0 && x < w && y < h)) return false;
    let a = this.areas.get(area);
    if (!a || a.w !== w || a.h !== h) this.areas.set(area, a = { w, h, bits: new Uint8Array((w * h + 7) >> 3) });
    const i = y * w + x; if (a.bits[i >> 3] & (1 << (i & 7))) return false;
    a.bits[i >> 3] |= 1 << (i & 7);
    this.keep();
    return true;
  }
  squares(area: string): { x: number; y: number }[] {
    const a = this.areas.get(area), out: { x: number; y: number }[] = []; if (!a) return out;
    for (let i = 0; i < a.w * a.h; i++) if (a.bits[i >> 3] & (1 << (i & 7))) out.push({ x: i % a.w, y: Math.floor(i / a.w) });
    return out;
  }
  private keep() {
    const s = this.store, g = this.game; if (!s || !g) return;
    try {
      s.set(keyOf(g), JSON.stringify({ v: 1, areas: Object.fromEntries([...this.areas].map(([id, a]) => [id, [a.w, a.h, hex(a.bits)]])) }));
      let list: string[] = []; try { const j: unknown = JSON.parse(s.get(LIST) ?? '[]'); if (Array.isArray(j)) list = j.filter((q): q is string => typeof q === 'string'); } catch { /* start a new list */ }
      if (list[0] === g) return;
      list = [g, ...list.filter(q => q !== g)];
      for (const old of list.splice(WALKED_GAMES)) s.remove(keyOf(old));
      s.set(LIST, JSON.stringify(list));
    } catch { /* the storage is full or closed: the squares last as long as the view */ }
  }
}

/** what every walked map says about itself (remake wording) */
export const WALKED_RULE = { id: 'assist.walked', text: 'Squares walked while assist was on. The original game does not show this map.' };
export const WALKED_EMPTY = 'No square is known here yet. Squares are added as the party walks with assist on; earlier steps are not known.';
