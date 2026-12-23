import { describe, expect, it } from 'vitest';
import { W6Keys, hudLines } from './keys';
import { W6_KEYMAP, w6Entry } from './shell-entry';
import { registry } from '../../remake/engines';
import type { W6View } from './engine';

const member = (name: string) => ({ name, cls: 'MAGE', race: 'ELF', level: 1, hp: 5, maxHp: 5, stamina: 9, maxStamina: 9, xp: 0, gold: 0, cond: 0, sp: [[1, 1], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]] as [number, number][], weapon: 'x', items: [], spells: [{ id: 2, name: 'FIREBALL', realm: 0, level: 1, cost: 2 }], tired: false, carried: 0, equipped: [], armour: [10, 0, 0, 10, 10, 10, 10, 10] });
const view = (mode: W6View['mode'], extra: Partial<W6View> = {}): W6View => ({
  tick: 0, mode, gameOver: false, pose: { level: 1, x: 1, y: 1, facing: 0 }, levelId: 1, region: 0, local: { x: 1, y: 1 }, clock: 0, ahead: { code: 0, door: 'none' },
  party: [member('A'), member('B')], fight: null, loot: [], chest: null, create: null, npc: null, ...extra,
});

describe('keys: one command per key, by mode', () => {
  it('explore keys move, turn, camp', () => {
    const k = new W6Keys(), v = view('explore');
    expect(k.key('KeyW', v)).toEqual({ kind: 'move', dir: 'forward' });
    expect(k.key('KeyD', v)).toEqual({ kind: 'move', dir: 'right' });
    expect(k.key('KeyQ', v)).toEqual({ kind: 'turn', by: -1 });
    expect(k.key('KeyR', v)).toEqual({ kind: 'camp' });
    expect(k.key('Space', v)).toBeNull();
  });
  it('combat keys give orders, Space plays the round; the digit selects the caster', () => {
    const k = new W6Keys(), v = view('combat', { fight: { round: 0, scripted: false, groups: [], plans: [], menu: null } });
    expect(k.key('Space', v)).toEqual({ kind: 'round' });
    expect(k.key('KeyF', v)).toEqual({ kind: 'planAll', plan: { act: 'run' } });
    k.key('Digit2', v);
    expect(k.key('KeyC', v)).toEqual({ kind: 'plan', member: 1, plan: { act: 'cast', spell: 2, power: 1, tg: 1, ti: -3 } });
    expect(k.key('KeyW', v)).toBeNull();                                   // no walking in a fight
  });
  it('with the game\'s order menu waiting, cursor keys, Return and Esc go to it as the game\'s codes', () => {
    const k = new W6Keys(), v = view('combat', { fight: { round: 0, scripted: false, groups: [], plans: [], menu: { kind: 'input', prompt: 'menu', member: 0, regions: [] } } });
    expect(k.key('Enter', v)).toEqual({ kind: 'menuKey', key: 13 });
    expect(k.key('ArrowDown', v)).toEqual({ kind: 'menuKey', key: 11 });
    expect(k.key('Escape', v)).toEqual({ kind: 'menuKey', key: 27 });
    expect(k.key('Space', v)).toEqual({ kind: 'round' });               // debug
  });
  it('loot and chest modes, and nothing after the game is over', () => {
    const k = new W6Keys();
    expect(k.key('KeyT', view('loot'))).toEqual({ kind: 'takeAll' });
    expect(k.key('KeyD', view('chest', { chest: { disarmed: false, sprung: false, letters: '' } }))).toEqual({ kind: 'chestDisarm', who: 0, trap: 1 });
    k.key('KeyN', view('chest')); expect(k.guess).toBe(2);
    expect(k.key('KeyW', view('explore', { gameOver: true }))).toBeNull();
  });
  it('I picks a carried row, X wears it, V takes off the category it is worn in', () => {
    const k = new W6Keys();
    const me = { ...member('A'), items: ['DAGGER', 'ROBE', 'NOTE'], carried: 2, equipped: [{ cat: 'part 3', row: 1, name: 'ROBE' }] };
    const v = view('explore', { party: [me] });
    expect(k.key('KeyX', v)).toEqual({ kind: 'equip', who: 0, slot: 0 });
    expect(k.key('KeyV', v)).toBeNull();                                    // row 0 is not worn
    k.key('KeyI', v);
    expect(k.key('KeyV', v)).toEqual({ kind: 'unequip', who: 0, slot: 3 });
    k.key('KeyI', v); expect(k.isel).toBe(0);                               // the second list (NOTE) is not offered
    expect(hudLines(v, k, []).some(l => l.includes('>DAGGER') && l.includes('ROBE [part 3]') && !l.includes('NOTE'))).toBe(true);
  });
  it('the HUD names the party and the mode', () => {
    const lines = hudLines(view('explore'), new W6Keys(), ['x']);
    expect(lines[0]).toMatch(/EXPLORE/);
    expect(lines.some(l => l.includes('A') && l.includes('MAGE'))).toBe(true);
  });
});

describe('shell registration', () => {
  it('is registered once, wraps the engine of the same id, and the static key map is consistent', () => {
    expect(registry.get('wizardry6')).toBe(w6Entry);
    expect(w6Entry.engine.id).toBe('wizardry6');
    expect(w6Entry.engine.timing.mode).toBe('turn');
    expect(Object.keys(W6_KEYMAP).length).toBeGreaterThan(15);
    expect(w6Entry.hints.viewFactory).toBeTypeOf('function');
    expect(w6Entry.engine.coverage().length).toBeGreaterThan(15);
  });
});

describe('roster and creation keys', () => {
  const roster = (cg: any = null): W6View => view('create', { party: [], create: { roster: [{ slot: 2, name: 'R', cls: 'MAGE', race: 'ELF', level: 1, inParty: false }], screen: 'training', wait: null, cg } });
  it('the menus take the game\'s keys; a name line takes typed characters, upper-cased', () => {
    const k = new W6Keys(), v = roster();
    expect(k.key('ArrowDown', v)).toEqual({ kind: 'menuKey', key: 11 });
    expect(k.key('KeyN', v)).toBeNull();
    const line = view('create', { party: [], create: { roster: [], screen: 'training', wait: { kind: 'line', prompt: 'name', regions: [] }, cg: null } });
    expect(k.key('KeyA', line, 'a')).toEqual({ kind: 'menuKey', key: 65 });
    expect(k.key('Digit4', line, '4')).toEqual({ kind: 'menuKey', key: 52 });
    expect(k.key('Backspace', line)).toEqual({ kind: 'menuKey', key: 8 });
    expect(k.key('Enter', line)).toEqual({ kind: 'menuKey', key: 13 });
    expect(k.key('ShiftLeft', line, 'Shift')).toBeNull();
  });
  it('menus skip entries not offered; screens send the reader\'s commands; karma and spells', () => {
    const k = new W6Keys();
    const cg = (stage: string, extra: object = {}) => roster({ name: 'A', slot: 0, stage, offered: [0, 1, 0, 1], cursor: 0, pool: 0, attrs: [], race: '', cls: '', gender: 0, hp: 0, stamina: 0, karmaRolls: 1, portrait: 0, skills: { page: 0, list: [], points: 0 }, spells: { group: 0, candidates: [{ id: 7, name: 'x' }, { id: 9, name: 'y' }] }, ...extra });
    k.key('ArrowDown', cg('class'));
    expect(k.key('Enter', cg('class'))).toEqual({ kind: 'cg', op: 'choose', v: 3 });
    expect(k.key('ArrowRight', cg('attr'))).toEqual({ kind: 'cg', op: 'cmd', v: 3 });
    expect(k.key('Enter', cg('skill'))).toEqual({ kind: 'cg', op: 'cmd', v: 5 });
    expect(k.key('Space', cg('karma'))).toEqual({ kind: 'cg', op: 'karma', v: 0 });
    k.key('ArrowDown', cg('spell'));
    expect(k.key('Enter', cg('spell'))).toEqual({ kind: 'cg', op: 'spell', v: 9 });
  });
});
