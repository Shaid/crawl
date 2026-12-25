/** aim.ts against the game's target picker (oracle/aim.py; made-up fights and spell rows). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { aimAt, computerAim, pickTargets, type Aim } from '../aim.ts';
import { rangeOf } from '../casting.ts';
import { build, haveGame, tables, type Row } from './fight-row.ts';

interface Common extends Row { actor: number; rows: Record<string, string>; bodies: [number, number, number][] }
type Cursor = Common & { at: [number, number]; reach: number; single: number; allow: number; got: [number, number, number] | null };
type Picking = Common & {
  spell: number; quick: number; script: ([number, number, number] | null)[]; asked: [number, number, number][];
  got: { ok: number; targets: number[]; at: [number, number] };
};

const fights = (row: Common, types: string) => {
  const made = build(tables(), { ...row, types, events: [], f: row.f.map((m) => ({ ...m, effects: [] })) } as unknown as Row);
  const { b, fighters } = made;
  b.env.helpless = (f) => row.f[fighters.indexOf(f)].helpless;
  b.env.moment = undefined;
  b.env.hasEffect = (f, id) => row.f[fighters.indexOf(f)].effects.includes(id);
  b.combatants.forEach((c, i) => { c.size = row.f[i].size; });
  b.bodies = row.bodies.map(([i, x, y]) => ({ fighter: fighters[i], x, y, tile: 0 }));
  const table = new Uint8Array(128 * 16);
  for (const [id, hex] of Object.entries(row.rows)) table.set(Buffer.from(hex, 'hex'), Number(id) * 16);
  return { made, b, fighters, table };
};

describe.skipIf(!haveGame())('aiming against the game', () => {
  const v = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/aim.json.gz', import.meta.url))).toString()) as { cursor: Cursor[]; picker: Picking[]; types?: string };
  const zero = '00'.repeat(128 * 16);

  const cursor = (row: Cursor, change: Partial<Cursor> = {}) => {
    const r = { ...row, ...change };
    const { b, fighters } = fights(row, row.types ?? zero);
    const a = aimAt(b, fighters[r.actor], r.at[0], r.at[1], r.reach, !!r.single, !!r.allow);
    return a && [a.x, a.y, a.target ? fighters.indexOf(a.target) : -1];
  };

  it('the cursor allows what the game allows', () => {
    const bad = v.cursor.filter((row) => JSON.stringify(cursor(row)) !== JSON.stringify(row.got));
    expect(bad.slice(0, 2).map((row) => [row.at, row.reach, row.single, row.allow, row.got, cursor(row)])).toEqual([]);
    expect(v.cursor.length).toBe(500);
    expect(v.cursor.filter((row) => row.got).length).toBeGreaterThan(80);
  });

  it('other rules for reach, squares and fighters differ', () => {
    const differ = (change: (r: Cursor) => Partial<Cursor>) => v.cursor.filter((row) => JSON.stringify(cursor(row, change(row))) !== JSON.stringify(row.got)).length;
    expect(differ(() => ({ reach: 0xff }))).toBeGreaterThan(20);
    expect(differ((r) => ({ single: 1 - r.single }))).toBeGreaterThan(20);
    expect(differ((r) => ({ allow: 1 - r.allow }))).toBeGreaterThan(20);
  });

  /** the game's list, place and questions for one choice; '' when the port gives the same */
  const pick = (row: Picking, spoil?: (table: Uint8Array) => void) => {
    const { made, b, fighters, table } = fights(row, row.types ?? zero);
    spoil?.(table);
    const caster = fighters[row.actor];
    const script = [...row.script];
    const asked: [number, number, number][] = [];
    let got;
    try {
      got = pickTargets(b, caster, row.spell, {
        table, computer: !!row.quick,
        dice: (count, sides) => Array.from({ length: count }, () => b.env.pick(sides) + 1).reduce((a, c) => a + c, 0),
        aim: (square): Aim | null => {
          if (row.quick) return computerAim(b, caster, table, row.spell);
          asked.push([rangeOf(table, caster.record, row.spell), Number(square), Number(row.spell !== 0x53)]);
          const a = script.shift();
          return a ? { x: a[0], y: a[1], target: a[2] >= 0 ? fighters[a[2]] : null } : null;
        },
      });
    } catch (e) {
      return (e as Error).message;
    }
    const want = row.got.ok ? [row.got.targets, row.got.at] : null;
    const have = got ? [got.targets.map((t) => fighters.indexOf(t)), [got.x, got.y]] : null;
    if (JSON.stringify(have) !== JSON.stringify(want)) return `${JSON.stringify(have)} != ${JSON.stringify(want)}`;
    if (JSON.stringify(asked) !== JSON.stringify(row.asked)) return `asked ${JSON.stringify(asked)} != ${JSON.stringify(row.asked)}`;
    return row.quick ? made.compare().split('; ').filter((d) => d && !d.startsWith('events') && !d.startsWith('view')).join('; ') : '';
  };

  it('picks as the game picks, for the player and the computer', () => {
    const bad = v.picker.map((row) => [row.spell, row.quick, row.rows[String(row.spell)].slice(12, 14), pick(row)]).filter((r) => r[3]);
    expect(bad.slice(0, 4)).toEqual([]);
    expect(v.picker.length).toBe(900);
    expect(v.picker.filter((row) => row.got.ok).length).toBeGreaterThan(400);
  });

  it('another way of picking is seen', () => {
    const differ = v.picker.filter((row) => pick(row, (t) => { for (let i = 1; i < 128; i++) t[i * 16 + 6] = (t[i * 16 + 6] & 0xf) === 1 ? 2 : 1; }));
    expect(differ.length).toBeGreaterThan(200);
  });
});
