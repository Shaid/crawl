/**
 * NES vs DOS Might & Magic I comparison helpers (needs the user's DOS `MM.EXE` and `MAZEDATA.DTA`; nothing of either
 * is stored in the repository). DOS table offsets: docs/mm1/dosega/data-structure.md ("Items / Monsters").
 */
import type { NesMonster, NesItem } from './tables.ts';

export const DOS_MONSTERS_AT = 0x1b312; // 195 x 32 bytes
export const DOS_ITEMS_AT = 0x19b2a; // 255 x 24 bytes

export interface DosMonster {
  name: string;
  /** Bytes +0x0F..+0x1F (17 bytes) in the same order as the NES record. */
  rec: number[];
}

export function readDosMonsters(exe: Uint8Array): DosMonster[] {
  const out: DosMonster[] = [];
  for (let i = 0; i < 195; i++) {
    const o = DOS_MONSTERS_AT + 32 * i;
    out.push({ name: Buffer.from(exe.subarray(o, o + 15)).toString('latin1').trim(), rec: Array.from(exe.subarray(o + 15, o + 32)) });
  }
  return out;
}

export const MONSTER_FIELDS = [
  'count', 'fleeThreshold', 'hp', 'ac', 'maxDamage', 'numberOfAttacks', 'speed', 'expLo', 'expHi', 'loot',
  'resistUndead', 'resistances', 'bonusOnTouch', 'specialAbility', 'specialThreshold', 'counterFlags', 'picture',
] as const;

export function nesMonsterRecord(m: NesMonster): number[] {
  return [
    m.count, m.fleeThreshold, m.hp, m.ac, m.maxDamage, m.numberOfAttacks, m.speed, m.experience & 255, m.experience >> 8,
    m.loot, m.resistUndead, m.resistances, m.bonusOnTouch, m.specialAbility, m.specialThreshold, m.counterFlags, m.picture,
  ];
}

export interface MonsterDiff {
  id: number;
  nesName: string;
  dosName: string;
  fields: Array<{ field: string; dos: number; nes: number }>;
}

/** Field-by-field differences, monster id by id (the two tables share their order for ids 0..194). */
export function diffMonsters(nes: NesMonster[], dos: DosMonster[]): MonsterDiff[] {
  const out: MonsterDiff[] = [];
  for (let i = 0; i < dos.length; i++) {
    const r = nesMonsterRecord(nes[i]);
    const fields: MonsterDiff['fields'] = [];
    for (let k = 0; k < 17; k++) if (r[k] !== dos[i].rec[k]) fields.push({ field: MONSTER_FIELDS[k], dos: dos[i].rec[k], nes: r[k] });
    out.push({ id: i, nesName: nes[i].name, dosName: dos[i].name, fields });
  }
  return out;
}

export interface ItemDiff {
  id: number;
  nesName: string;
  dosName: string;
  fields: string[];
}

/** DOS item records: 14 name bytes, then disablements, constBonus id / value, tempBonus id / value, maxCharges, cost (BE16), damage, acDmg. */
export function diffItems(nes: NesItem[], exe: Uint8Array): ItemDiff[] {
  const out: ItemDiff[] = [];
  for (let i = 0; i < 255; i++) {
    const o = DOS_ITEMS_AT + 24 * i;
    const d = exe.subarray(o + 14, o + 24);
    const n = nes[i];
    const fields: string[] = [];
    const cmp = (name: string, a: number, b: number) => { if (a !== b) fields.push(`${name} ${a}>${b}`); };
    cmp('disablements', d[0], n.disablements); cmp('constBonusId', d[1], n.constBonusId); cmp('constBonusValue', d[2], n.constBonusValue);
    cmp('tempBonusId', d[3], n.tempBonusId); cmp('tempBonusValue', d[4], n.tempBonusValue); cmp('maxCharges', d[5], n.maxCharges);
    cmp('cost', (d[6] << 8) | d[7], n.cost); cmp('damage', d[8], n.damage); cmp('acDamage', d[9], n.acDamage);
    out.push({ id: i + 1, nesName: n.name, dosName: Buffer.from(exe.subarray(o, o + 14)).toString('latin1').trim(), fields });
  }
  return out;
}

/** Cell-level differences between two 512-byte maze screens: [page, x, y, dos, nes]. */
export function diffMaze(dos: Uint8Array, nes: Uint8Array): Array<[number, number, number, number, number]> {
  const out: Array<[number, number, number, number, number]> = [];
  for (let pg = 0; pg < 2; pg++) {
    for (let i = 0; i < 256; i++) {
      const a = dos[pg * 256 + i];
      const b = nes[pg * 256 + i];
      if (a !== b) out.push([pg, i & 15, i >> 4, a, b]);
    }
  }
  return out;
}
