/**
 * What stands on the screen at a wait of a town service (overlay 5): the door with its picture and greeting, the column
 * of options, the bank's second menu, the tavern's and the jester's windows. Every word is a format string of the user's
 * executable; compared with the program on made-up strings (rules_oracle/rules29.py).
 */
import { CHAR0, CHAR_SIZE } from './rules.ts';
import { g, type Mem } from './rules-mem.ts';
import { templeCosts, type ServiceScreen, type ServiceName } from './services.ts';

/** `R+0x188A`'s eight words and what was printed into the window */
export interface ServiceWindow { open: number[]; texts: string[] }
export interface ServiceWords {
  /** a string of overlay 5 */
  string(at: number): string;
  /** a string the data segment points at */
  name(disp: number): string;
  /** the square script's string (`cba` + the word at `0x5b96 + 2i`) */
  square(i: number): string;
  /** the tavern's and the jester's text files */
  tavern(i: number): string;
  joke(i: number): string;
  /** what `%8x` prints for a draw list: our own name for it */
  list(disp: number): number;
}

/** the services whose windows these are; the guild's are not ported */
export const WINDOWED: readonly ServiceName[] = ['bank', 'inn', 'tavern', 'temple', 'training', 'smithy', 'jester'];
/** the place number of each door: picture name, greeting and click areas go by it */
export const PLACE: Partial<Record<ServiceName, number>> = { training: 0, smithy: 1, temple: 2, tavern: 3, inn: 4, guild: 5, bank: 6 };

export const PICTURE = -0x3b64, COLUMN = -0x3196, BANK = -0x31e2, TRAIN = -0x31b2, PANEL = -0x2a56;

/** overlay 5's strings, by place */
export const AT = {
  greetingBox: 0x163d, training: 0x209d, need: 0x1d20, capped: 0x1d46, cost: 0x1d67, temple: 0x16b2, number: 0x2f56, smithy: 0x2124,
  tavernMenu: 0x1006, good: 0x15e3, drunk: 0x1622, drink: 0x1646,
  bank: 0xa26, bankSide: 0x706, amount: 0x757, bankAfter: 0x76b,
  talk: 0x25ea, jokeTitle: 0x2847, millions: 0x2662, plain: 0x266a, bankUpdate: 0x76b,
} as const;
const BOTTOM = [0, 0x8f, 0x140, 0x38, 1, 0x96, 4, 0x18];
const OPTIONS = [0xe2, 0, 0x5d, 0x92, 1, 0x96, 4, 0x18];
const SIDE = [0xe2, 0x1a, 0x5d, 0x78, 1, 0x96, 4, 0x18];
const TALK = [8, 8, 0xd8, 0x84, 1, 0x96, 4, 0x18];

/** `sprintf` for the conversions these strings use */
export function sprintf(text: string, args: readonly (string | number)[]): string {
  let n = 0;
  return text.replace(/%(\+?)(-?\d*)l?([sudxc])/g, (_, sign: string, width: string, kind: string) => {
    const a = args[n++] ?? '';
    const s = kind === 'x' ? (Number(a) >>> 0).toString(16) : kind === 'c' ? String.fromCharCode(Number(a) & 255)
      : sign && Number(a) >= 0 ? `+${String(a)}` : String(a);
    const w = Number(width || 0);
    return w < 0 ? s.padEnd(-w) : s.padStart(w);
  });
}

function memberName(m: Mem, i: number): string {
  let s = '';
  for (let k = 0; k < 24; k++) { const c = m.r8(g(CHAR0) + i * CHAR_SIZE + k); if (!c) break; s += String.fromCharCode(c); }
  return s;
}

/** the windows of a wait; null where the program's are not ported (the guild, the item screen) */
export function serviceWindows(m: Mem, s: ServiceScreen, w: ServiceWords): ServiceWindow[] | null {
  const fmt = (at: number, ...args: (string | number)[]) => sprintf(w.string(at), args);
  if (s.stage === 'door') {
    const place = PLACE[s.service];
    return place === undefined ? null : [{ open: BOTTOM, texts: [w.square(place)] }];
  }
  if (!WINDOWED.includes(s.service)) return null;
  const gold = m.r32(g(-0x1308));
  const name = memberName(m, s.member);
  // `OV5+0x2618`: a sum of a million or more is told in millions
  const sum = (v: number) => (v > 999999 ? fmt(AT.millions, Math.trunc(v / 1000000)) : fmt(AT.plain, v));
  const column = (...texts: string[]): ServiceWindow => ({ open: OPTIONS, texts });
  const bottom = (text: string): ServiceWindow => ({ open: BOTTOM, texts: [fmt(AT.greetingBox, text)] });
  switch (s.service) {
    case 'training': {
      const i = s.info!, level = m.r8(g(CHAR0) + s.member * CHAR_SIZE + 0x23);
      const middle = i.costs ? fmt(AT.cost, name, level + 1, i.costs.train!) : i.capped ? fmt(AT.capped, name) : fmt(AT.need, name, i.need!, level + 1);
      return [column(fmt(AT.training, w.list(TRAIN), middle, sum(gold)))];
    }
    case 'temple': {
      const k = s.info?.costs ?? templeCosts(m, g(CHAR0) + s.member * CHAR_SIZE);
      return [column(fmt(AT.temple, w.list(COLUMN), name, k.heal!, k.donate!, fmt(AT.number, k.curse!), sum(gold)))];
    }
    case 'smithy': return [column(fmt(AT.smithy, w.list(COLUMN), name, sum(gold)))];
    case 'bank': {
      // behind the side window the main one keeps the sums it was printed with
      const [bankGold, bankGems, partyGold, gems] = s.info?.before ?? [-0x1310, -0x130c, -0x1308, -0x1304].map(d => m.r32(g(d)));
      const main = fmt(AT.bank, w.list(BANK), sum(bankGold!), sum(bankGems!), sum(partyGold!), sum(gems!));
      if (s.stage === 'menu') return [column(main)];
      const out = s.stage === 'withdraw';
      const title = w.name(-0x434e + 4 * Number(out)), a = sum(m.r32(g(out ? -0x1310 : -0x1308))), b = sum(m.r32(g(out ? -0x130c : -0x1304)));
      const first = [sum(out ? bankGold! : partyGold!), sum(out ? bankGems! : gems!)];
      const side = [fmt(AT.bankSide, title, first[0]!, first[1]!, w.list(BANK)), ...(s.info?.moved ? [w.string(AT.amount), fmt(AT.bankUpdate, title, a, b)] : [])];
      return [column(main), { open: SIDE, texts: side }];
    }
    case 'tavern': {
      const menu = w.name(-0x4346);
      const page = (middle: string) => column(sprintf(menu, [w.list(COLUMN), name, middle, sum(gold)]));
      const said = s.info?.said;
      if (s.stage === 'menu') return [page(w.string(AT.tavernMenu))];
      if (said === 'good' || said === 'drunk' || said === 'drink') return [page(w.string(AT[said]))];
      return [page(w.string(AT.tavernMenu)), bottom(w.tavern(s.info!.string!))];
    }
    case 'jester': return [{ open: TALK, texts: [fmt(AT.talk, w.string(AT.jokeTitle), w.joke(s.info!.string!), w.list(PICTURE))] }];
    default: return null;
  }
}
