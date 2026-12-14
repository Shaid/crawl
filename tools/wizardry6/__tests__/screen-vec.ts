/** Shared helpers for the play-screen vectors (`oracle/screen.py`): rebuild the inputs exactly as the harness does. */
import { createHash } from 'node:crypto';
import { W6Fonts, statusTablesFrom, type W6PlayInput } from '../screen';

export interface ScreenMember {
  name: string; portrait: number; class: number; cond: number; hp: number; hpMax: number; st: number; stMax: number;
  c292: number; c293: number; timers: number[]; hands: number[]; items: [number, number][];
}
export interface ScreenVector { party: ScreenMember[]; pos: number[]; explore: boolean; msgs?: Record<string, string>; tables?: number[]; sha: string; bands: string[]; pic?: string }
export interface ScreenFile { retail: boolean; files?: Record<string, string>; vectors: ScreenVector[] }

/** the record bytes the screen routines read (`member_bytes` in screen.py); everything else 0 */
export function memberBytes(m: ScreenMember): Uint8Array {
  const b = new Uint8Array(432), dv = new DataView(b.buffer);
  for (let i = 0; i < m.name.length; i++) b[i] = m.name.charCodeAt(i) & 0xff;
  dv.setInt16(24, m.hp); dv.setInt16(26, m.hpMax); dv.setInt16(28, m.st); dv.setInt16(30, m.stMax);
  m.items.forEach(([id, icon], s) => { dv.setUint16(64 + 8 * s, id); b[69 + 8 * s] = icon; });
  b[272] = m.hands[0]!; b[273] = m.hands[1]!;
  m.timers.forEach((t, k) => { b[290 + k] = t; });
  b[292] = m.c292; b[293] = m.c293; b[412] = m.portrait; b[415] = m.class; b[417] = m.cond;
  return b;
}

export function inputOf(v: ScreenVector, files: Record<string, Uint8Array>, tables: number[], msg: (id: number) => string | undefined): W6PlayInput {
  const fonts = new W6Fonts({ wfont: [0, 1, 2, 3, 4].map(k => files[`wfont${k}.ega`]!) });
  return {
    fonts, wport: [1, 2, 3].map(k => files[`wport${k}.ega`]!), tables: statusTablesFrom(tables), msg, explore: v.explore,
    party: v.party.map((m, i) => ({ rec: memberBytes(m), pos: v.pos[i]! })),
  };
}

export function hashes(pic: Uint8Array): { sha: string; bands: string[] } {
  const h = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  return { sha: h(pic).slice(0, 32), bands: Array.from({ length: 25 }, (_, k) => h(pic.subarray(k * 2560, (k + 1) * 2560)).slice(0, 12)) };
}
