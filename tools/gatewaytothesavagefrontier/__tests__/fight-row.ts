/** shared by the tests that replay a fight of the oracle: build it, compare it */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hunkData } from '../amiga/export-view.ts';
import { readTables } from '../battlefield.ts';
import type { Fighter } from '../combat.ts';
import { readTurnTables, type TurnTables } from '../sight.ts';
import * as turns from '../turns.ts';

export interface Member {
  record: string; combat: string; target: number; x: number; y: number; size: number; weapon: string | null; arrows: string | null; bolts: string | null; helpless: boolean; effects: number[];
  after: { record: string; combat: string; target: number; x: number; y: number; size: number; counts: (number | null)[] };
}
export interface Row {
  types: string; map: string; round: number; facing: number; counts: [number, number]; share: number; morale: number; view: [number, number];
  partyHit: number; monsterHit: number; areaHit: number; moveBonus: number; noCount: number; actor: number; f: Member[];
  after: { view: [number, number]; map: string; occupancy: string; sides: number[]; bodies: number; fled: number; exit: number };
  picks: [number, number][]; events: (string | number)[][];
  /** the numbers the game's sound call was asked for */
  sounds?: number[];
}
const EXE = resolve('data/ssi/GatewayToSavageFrontier/data/GateWay');
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
export const haveGame = () => existsSync(EXE);
export function tables(): TurnTables {
  const data = hunkData(readFileSync(EXE))[1];
  return readTurnTables(data, readTables(data));
}
export class Mismatch extends Error {}

/** the fight of a row as the port holds it */
export function build(t: TurnTables, row: Row) {
  const fighters: Fighter[] = row.f.map((m) => {
    const combat = hex(m.combat);
    combat[0xf] = m.target;
    return {
      record: hex(m.record), combat, weapon: m.weapon ? hex(m.weapon) : null, arrows: m.arrows ? hex(m.arrows) : null,
      bolts: m.bolts ? hex(m.bolts) : null, ammo: null, x: m.x, y: m.y,
    };
  });
  const items = fighters.map((f) => [f.weapon, f.arrows, f.bolts]);
  const who = (f: Fighter) => fighters.indexOf(f);
  const events: (string | number)[][] = [];
  let k = 0;
  const sounds: number[] = [];
  const b = turns.battle({
    tables: t, map: hex(row.map), combatants: fighters.map((fighter, i) => ({ fighter, size: row.f[i].size })),
    view: { x: row.view[0], y: row.view[1] }, facing: row.facing, enemyShare: row.share, morale: row.morale,
    env: {
      pick: (n) => {
        const pair = row.picks[k++];
      if (pair?.[0] !== n) throw new Mismatch(`pick ${k - 1}: the port asks for ${n}, the game for ${pair?.[0]}`);
        return pair[1];
      },
      itemTypes: hex(row.types), counts: [...row.counts] as [number, number], inFight: true, round: row.round,
      surprise: 0, moveBonus: row.moveBonus, partyHit: row.partyHit, monsterHit: row.monsterHit, areaHit: row.areaHit,
      distance: () => 0,
      sound: (n) => sounds.push(n),
      moment: (f, m) => { if (m > 1) events.push(['moment', m, who(f)]); },
      helpless: (f) => row.f[who(f)].helpless,
      hasEffect: (f, id) => row.f[who(f)].effects.includes(id),
      chooseWeapon: (f) => { events.push(['weapon', who(f)]); f.weapon = null; },
      dropAmmo: () => { events.push(['drop']); },
    },
  });
  b.areaNoCount = row.noCount !== 0;
  return {
    b,
    fighters,
    /** what differs from the game's result ('' for nothing) */
    compare(): string {
  const diff: string[] = [];
  const same = (name: string, got: unknown, want: unknown) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) diff.push(`${name}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
  };
  const bytes = (name: string, got: Uint8Array, want: string, skip: number[] = []) => {
    const w = hex(want);
    const at = [...got].flatMap((v, i) => (v !== w[i] && !skip.includes(i) ? [`${i.toString(16)}:${v}/${w[i]}`] : []));
    if (at.length) diff.push(`${name} ${at.slice(0, 6).join(' ')}`);
  };
  same('events', events, row.events);
  same('picks used', k, row.picks.length);
  fighters.forEach((f, i) => {
    const a = row.f[i].after;
    bytes(`record ${i}`, f.record, a.record, [0x156, 0x157, 0x158, 0x159, 0x182, 0x183, 0x184, 0x185, 0x186, 0x187, 0x188, 0x189, 0x18e, 0x18f, 0x190, 0x191, 0x192, 0x193, 0x194, 0x195]);
    bytes(`combat ${i}`, f.combat, a.combat, [0xc, 0xd, 0xe, 0xf]);
    same(`target ${i}`, f.combat[0xf], a.target);
    same(`place ${i}`, [f.x, f.y, b.combatants[i].size], [a.x, a.y, a.size]);
    same(`counts ${i}`, items[i].map((it) => (it ? it[0x3a] : null)), a.counts);
  });
  same('view', [b.view.x, b.view.y], row.after.view);
  bytes('map', b.map, row.after.map);
  bytes('occupancy', b.occupancy, row.after.occupancy);
  same('sides', b.env.counts, row.after.sides);
  same('bodies', b.bodies.length, row.after.bodies);
  same('fled', b.fled, row.after.fled);
  same('exit', b.exit, row.after.exit);
  // before the others are cut off: it has its own test
  if (row.sounds) same('sounds', sounds, row.sounds);
  return diff.slice(0, 8).join('; ');
    },
  };
}
