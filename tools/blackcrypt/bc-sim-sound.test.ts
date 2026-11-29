/** the sound notes of the unified sim (game-rules 20): where the game calls PlaySfx / MonsterSfx, with the channel requests rules-sound.ts resolves (harness for the requests, code for the sites) */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkSim, mon } from './bc-sim-fixtures';
import { OBJ } from './rules-spell9';
import type { SoundTables, ChannelRequest } from './rules-sound';

const here = dirname(fileURLToPath(import.meta.url));
const sound: SoundTables = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_sound.json.gz'))).toString()).tables;
type L = { what: string; id?: number; kind?: number; req?: ChannelRequest[] | null; after?: string; site?: number; P?: number };
const sfx = (log: L[]) => log.filter(l => l.what === 'sfx').map(l => l.id);

describe('sound notes in the unified sim', () => {
  it('a door click: sfx 3 before the state change, sfx 1 after the slide (open); close plays sfx 3 only', () => {
    const s = mkSim({ monsters: [], cfg: { sound } });
    s.structure(12, 11, { b5: 0x11, wE: 0 });
    s.command({ kind: 'openDoor' });
    const w = (s.log as L[]).map(l => l.what === 'sfx' ? `sfx${l.id}${l.after ? '/' + l.after : ''}` : l.what);
    expect(w.slice(w.indexOf('sfx3'))).toEqual(['sfx3', 'door open', 'sfx1/slide']);
    const r = (s.log as L[]).find(l => l.what === 'sfx')!.req!;
    expect(r.map(q => [q.ch, q.vol, q.period])).toEqual([[1, 64, sound.fx[3][2]], [0, 64, sound.fx[3][2]]]);   // unpositioned: 64 on both sides, right channel first
    s.log.length = 0;
    s.command({ kind: 'openDoor' });
    expect(sfx(s.log as L[])).toEqual([3]);
  });
  it('null control: a dark party square silences the slide sound but keeps the second one', () => {
    const s = mkSim({ monsters: [], cfg: { sound } });
    s.structure(12, 11, { b5: 0x11, wE: 0 });
    s.mw.setCell(11, 11, s.mw.cell(11, 11) | 0x20000000);
    s.command({ kind: 'openDoor' });
    expect(sfx(s.log as L[])).toEqual([1]);
  });
  it('a bump into a wall is sfx 8; a step onto a free square is silent', () => {
    const s = mkSim({ monsters: [], cfg: { sound } });
    s.party(10, 11, 3); s.step1([{ kind: 'move', dir: 'forward' }]);     // (10, 11) facing -x: the room's west wall
    expect(sfx(s.log as L[])).toEqual([8]);
    const t = mkSim({ monsters: [], cfg: { sound } }); t.step1([{ kind: 'move', dir: 'forward' }]);
    expect(sfx(t.log as L[])).toEqual([]);
  });
  it('a melee swing is sfx 9 even into the air; a fatal blow to a character is sfx 4 at once, a survivable one two ticks later (event 0x0A)', () => {
    const s = mkSim({ monsters: [], cfg: { sound } });
    s.step1([{ kind: 'attack', char: 0 }]);
    expect(sfx(s.log as L[])).toEqual([9]);
    const t = mkSim({ monsters: [], cfg: { sound }, hp: [30, 30, 30, 30] });
    t.damage(1, 5, 4, 1); expect(sfx(t.log as L[])).toEqual([]);
    t.play(3); expect(sfx(t.log as L[])).toEqual([4]);
    t.log.length = 0; t.damage(2, 100, 4, 1); expect(sfx(t.log as L[])).toEqual([4]);
  });
  it('monsters: steps request their movement sample on channels 2 / 3, positioned; their attacks the attack sample', () => {
    const s = mkSim({ monsters: [{ x: 15, y: 11, gfx: 0x80b2, b6: 2, hp: 40, maxHp: 40, awake: true }], cfg: { sound } });
    s.play(80);
    const m = (s.log as L[]).filter(l => l.what === 'msfx');
    expect(m.length).toBeGreaterThan(0);
    for (const l of m) for (const r of l.req ?? []) expect([2, 3]).toContain(r.ch);
    const kinds = new Set(m.map(l => l.kind));
    expect(kinds.has(1)).toBe(true);
    const step = m.find(l => l.kind === 1 && l.req && l.req.length)!;
    expect(step.req![0].off).toBe(sound.move[sound.keys.find(k => k[0] === 0xb2)![1]][0]);
  });
  it('a plate / switch click is sfx 5 and the executor\'s second pass sfx 0xA at the action square', () => {
    const s = mkSim({ monsters: [], cfg: { sound } });
    s.structure(13, 11, { b5: 0x11, wE: 0 });
    const lever = s.structure(12, 12, { b5: 0x1f, wA: 0 });
    const o = 0x836 + 8; s.a.setB(o, 0x18); s.a.setB(o + 1, 1); s.a.setB(o + 2, 13); s.a.setB(o + 3, 11); s.a.setB(o + 4, 255); s.a.setB(o + 7, 0);
    s.a.setB(OBJ(lever) + 0xd, 1); s.a.setB(OBJ(lever) + 0x11, 0);
    s.command({ kind: 'trigger', x: 12, y: 12, type: 0x1f });
    expect(sfx(s.log as L[])).toEqual([5, 0xa]);
  });
  it('item use (+0x12FEA): a potion of the 0x96..0xA9 group is sfx 7, water (0x9E) is silent, the anti-magic square silences both (harness: rules-sound itemSfx)', () => {
    const use = (eff: number, anti = false) => {
      const s = mkSim({ monsters: [], cfg: { sound } });
      if (anti) s.mw.setCell(11, 11, s.mw.cell(11, 11) | 0x40000000);
      const it = s.item(40, { gfx: 0x12 }); s.a.setW(OBJ(it) + 0xe, eff); s.a.setB(OBJ(it) + 7, 0xff); s.a.setW(OBJ(it) + 0x10, 100);
      s.log.length = 0; s.command({ kind: 'use', char: 0, item: it });
      return sfx(s.log as L[]);
    };
    expect(use(0x96)).toEqual([7]);
    expect(use(0x8a)).toEqual([7]);
    expect(use(0x80)).toEqual([0]);
    expect(use(0x9e)).toEqual([]);
    expect(use(0x96, true)).toEqual([]);
  });
  it('the Estoroth items sound only at their stage: PROTECTOR at any stage but 0, SOULFREEZER at 2, FORCEHAMMER at 4 (harness: boss and spells9 vectors)', () => {
    const boss = (eff: number, stage: number) => {
      const s = mkSim({ monsters: [], cfg: { sound } }); s.a.setW(0x1a1e, stage);
      const it = s.item(40, { gfx: 0x12 }); s.a.setW(OBJ(it) + 0xe, eff); s.a.setB(OBJ(it) + 7, 0xff);
      s.log.length = 0; s.command({ kind: 'use', char: 0, item: it });
      return sfx(s.log as L[]);
    };
    expect(boss(0x8d, 1)).toEqual([0]); expect(boss(0x8d, 0)).toEqual([]);
    expect(boss(0x8e, 2)).toEqual([0]); expect(boss(0x8e, 3)).toEqual([]);
    expect(boss(0x90, 4)).toEqual([0]); expect(boss(0x90, 3)).toEqual([]);
  });
  it('weapon box (+0x13768, harness gate): a bare-handed left click swings (sfx 9 in the melee), into a wall sfx 9 at the click, a right click with nothing to use is silent', () => {
    const s = mkSim({ monsters: [], cfg: { sound } });
    s.step1([{ kind: 'attack', char: 0 }]); expect(sfx(s.log as L[])).toEqual([9]);
    const w = mkSim({ monsters: [], cfg: { sound } }); w.party(10, 11, 3);
    w.step1([{ kind: 'attack', char: 0 }]); expect((w.log as L[]).filter(l => l.what === 'sfx').map(l => [l.id, l.site])).toEqual([[9, 0x13e84]]);
    const r = mkSim({ monsters: [], cfg: { sound } });
    r.step1([{ kind: 'attack', char: 0, hand: 1 }]); expect(sfx(r.log as L[])).toEqual([]);
    const back = mkSim({ monsters: [], cfg: { sound } });   // the back row (formation position 2) with its front character alive: nothing
    back.step1([{ kind: 'attack', char: back.a.w(0x1e74 + 4) }]); expect(sfx(back.log as L[])).toEqual([]);
  });
  it('monster disease / poison (bits 14 / 15, monsterSpecial): the attack sample when a target is picked, then the counter and the damage', () => {
    const s = mkSim({ monsters: [], cfg: { sound }, hp: [30, 30, 30, 30] });
    const P = s.addMonster(mon({ x: 12, y: 11, gfx: 0x80b3, hp: 40, maxHp: 40, awake: true }));
    for (let k = 0; k < 4; k++) { s.a.setB(0x1758 + 0xa8 * k + 0x69, 0); s.a.setB(0x1758 + 0xa8 * k + 0x83, 0); }
    (s as any).special(P, 15, { x: 12, y: 11 });
    const m = (s.log as L[]).filter(l => l.what === 'msfx');
    expect(m.map(l => l.kind)).toEqual([0]);
    expect((s.log as L[]).some(l => l.what === 'poisoned')).toBe(true);
  });
  it('without the tables the notes still name the sound (req null); asleep (A4+0x1746 = 2) the requests are empty', () => {
    const s = mkSim({ monsters: [] });
    s.party(10, 11, 3); s.step1([{ kind: 'move', dir: 'forward' }]);
    expect((s.log as L[]).find(l => l.what === 'sfx')!.req).toBeNull();
    const t = mkSim({ monsters: [], cfg: { sound } }); t.a.setW(0x1746, 2);
    t.party(10, 11, 3); t.command({ kind: 'move', dir: 'forward' });
    expect((t.log as L[]).find(l => l.what === 'sfx')!.req).toEqual([]);
    void mon;
  });
});
