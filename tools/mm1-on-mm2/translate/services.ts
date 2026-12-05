/**
 * MM1 on the MM2 engine, round R4 `m1m2-services` (docs/mm1-on-mm2/design.md 5, 8 R4): the invented cells beside each MM1 inn. MM1 has no mage guild
 * and sells no movement skills; the user chose an invented guild and MM2 skill sales next to each inn, in the project's own words (no hirelings).
 *
 * Placement (code): from the town's inn exit square (tools/mm1/remake/image.ts TOWN_STARTS), breadth first over MM1's own step refusals (world.ts
 * `mm1Blocked`), the first three squares that have no dispatcher entry, no page-1 special bit and are not the exit itself: guild, mountaineering,
 * pathfinding. Scripts are MM2 opcodes only (rules7, harness): the skill sale is the shape of MM2's own skill sellers (pick a member, fill the first empty
 * skill nibble of +0x50 for 2000 gold); the guild asks, takes 500 gold from the pool (opcode 0x24), sets the town's guild bit (A4-26281[town], read from
 * the user's MM2 executable) on every member (+0x79, opcode 0x18 with member spec 0) and opens MM2's guild (opcode 0x0E selector 5). The texts below are
 * this project's own; no game text is copied.
 */
import { TOWN_STARTS } from '../../mm1/remake/image.ts';
import { resolveExit, mm1Blocked, type Mm1Data } from '../world.ts';
import { entriesOf } from './events.ts';
import { TOKEN_LEN } from './emit.ts';

/** MM2 skill numbers (the +0x50 nibbles, game-rules 19.2 skill names): 11 mountaineer, 13 pathfinder */
export const SKILL_MOUNTAINEER = 11, SKILL_PATHFINDER = 13;
export const GUILD_PRICE = 500, SKILL_PRICE = 2000;
/** MM2 field selectors (rules7 `fieldPtr`): 0x6D = +0x50 skills, 0x74 = +0x79 guild bits */
const SEL_SKILL = 0x6d, SEL_GUILD = 0x74;

const T = (s: string) => [...s].map(c => (c === '\n' ? 0x0d : c.charCodeAt(0)));
/** the project's own texts (CR = MM2 line break) */
export const SERVICE_TEXT = {
  guild: T('A SCRIBE OFFERS GUILD\nPAPERS FOR THE PARTY:\n500 GOLD. JOIN (Y/N)?'),
  mountain: T('A CLIMBER TEACHES\nCLIFF CRAFT: 2000 GOLD.\nLEARN (Y/N)?'),
  path: T('A SCOUT TEACHES TRAIL\nFINDING: 2000 GOLD.\nLEARN (Y/N)?'),
  who: T('WHO? (1-8)'),
  full: T('"NO ROOM FOR MORE."'),
  poor: T('"YOUR PURSE IS TOO LIGHT."'),
};

export interface ServiceCell { screen: number; cell: number; kind: 'guild' | 'mountain' | 'path' }

/** the invented squares: a guild beside each inn (screens 0..4), the two skill teachers in Sorpigal only */
export function serviceCells(d: Mm1Data): ServiceCell[] {
  const out: ServiceCell[] = [];
  for (const t of TOWN_STARTS) {
    const s = resolveExit(d.mem, t.al, t.bl, 1);
    if (s === null || s > 4) continue;
    const sc = d.screens[s], taken = new Set(entriesOf(d, s).map(e => e[1]));
    // the skill teachers only in Sorpigal (screen 0, the new game's town), as MM2 has them in its starting town only (the user's choice);
    // a guild door beside every inn, as MM2 has a guild per town
    const kinds = s === 0 ? (['guild', 'mountain', 'path'] as const) : (['guild'] as const);
    const start = (t.y << 4) | t.x, seen = new Set([start]), q = [start];
    let n = 0;
    while (q.length && n < kinds.length) {
      const c = q.shift()!;
      if (c !== start && !taken.has(c) && !(sc.page1[c] & 0x80)) out.push({ screen: s, cell: c, kind: kinds[n++] });
      for (let f = 0; f < 4; f++) {
        if (mm1Blocked(sc, c, f)) continue;
        const x = (c & 15) + [0, 1, 0, -1][f], y = (c >> 4) + [1, 0, -1, 0][f];
        if (x < 0 || x > 15 || y < 0 || y > 15) continue;
        const nc = (y << 4) | x;
        if (!seen.has(nc)) { seen.add(nc); q.push(nc); }
      }
    }
  }
  return out;
}

const tok = (b: number[]) => { let n = 0; for (let i = 0; i < b.length; n++) i += TOKEN_LEN[b[i]]; return n; };
/** the script of an invented square; `text` adds a string to the screen record (null: no room), `bit` = the town's guild bit */
export function serviceScript(kind: ServiceCell['kind'], text: (c: number[]) => number | null, bit: number): number[] | null {
  if (!bit || bit === 0xff) return null;
  const ts = (k: keyof typeof SERVICE_TEXT) => text(SERVICE_TEXT[k]);
  if (kind === 'guild') {
    const [a, p] = [ts('guild'), ts('poor')];
    if (a === null || p === null) return null;
    // keep every other bit: mask = not the town bit (a 0xFF byte would end the script segment: the record's segments are 0xFF-terminated)
    const paid = [0x18, 0x00, SEL_GUILD, ~bit & 0xff, bit & 0xff, 0x0e, 0x05, 0x0f];
    return [0x02, a, 0x09, 0x10, 1, 0x0f, 0x24, GUILD_PRICE & 0xff, GUILD_PRICE >> 8, 0x11, tok(paid), ...paid, 0x01, p, 0x29];
  }
  const s = kind === 'mountain' ? SKILL_MOUNTAINEER : SKILL_PATHFINDER;
  const [a, w, f, p] = [ts(kind), ts('who'), ts('full'), ts('poor')];
  if (a === null || w === null || f === null || p === null) return null;
  const pay = [0x24, SKILL_PRICE & 0xff, SKILL_PRICE >> 8];
  const lo = [0x18, 0x09, SEL_SKILL, 0xf0, s, 0x0f], hi = [0x18, 0x09, SEL_SKILL, 0x0f, s << 4, 0x0f];
  const tail = [0x01, f, 0x29, 0x01, p, 0x29];
  const second = [0x15, 0x09, SEL_SKILL, 0xf0, 0x10, 4, ...pay, 0x11, 4, ...hi];
  return [0x02, a, 0x09, 0x10, 1, 0x0f, 0x02, w, 0x26, 0x15, 0x09, SEL_SKILL, 0x0f, 0x10, 4, ...pay, 0x11, tok([...lo, ...second]) + 2, ...lo, ...second, ...tail];
}
