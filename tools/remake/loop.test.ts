import { describe, expect, it } from 'vitest';
import { ShellLoop } from './loop';

const make = (keymap = {}) => {
  const got: string[][] = [];
  const loop = new ShellLoop<object, string, never>({}, (_s, cmds) => { got.push(cmds); return []; }, 100, { keymap });
  return { loop, got, flat: () => got.flat() };
};

describe('ShellLoop commands', () => {
  it('a burst of typed characters is played over the next ticks: none lost, in order, never more than the budget at once', () => {
    const { loop, got, flat } = make();
    for (const c of 'ABCDE') loop.command(c);
    for (let i = 0; i < 4; i++) loop.update(100);
    expect(flat().join('')).toBe('ABCDE');
    expect(Math.max(...got.map(c => c.length))).toBe(2);
  });
  it('the auto-repeat of a held key is dropped when the tick is full, so nothing goes on after the release', () => {
    const { loop, flat } = make();
    for (let i = 0; i < 6; i++) loop.command('w', true);
    for (let i = 0; i < 5; i++) loop.update(100);
    expect(flat()).toEqual(['w', 'w']);
  });
  it('keeps a bounded backlog', () => {
    const { loop, flat } = make();
    for (let i = 0; i < 100; i++) loop.command('x');
    for (let i = 0; i < 100; i++) loop.update(100);
    expect(flat()).toHaveLength(32);
  });
});

describe('ShellLoop keys', () => {
  const W = { KeyW: { cmd: 'w', repeat: true } };
  it('a key whose release the view took is not held any more', () => {
    const { loop, flat } = make(W);
    loop.keyDown('KeyW'); loop.update(100);
    loop.keyUp('KeyW', true);
    for (let i = 0; i < 20; i++) loop.update(100);
    expect(flat()).toEqual(['w']);
  });
  it('null control: without the release it repeats', () => {
    const { loop, flat } = make(W);
    loop.keyDown('KeyW');
    for (let i = 0; i < 20; i++) loop.update(100);
    expect(flat().length).toBeGreaterThan(5);
  });
  it('a tap shorter than a tick still counts, unless the view took it', () => {
    const { loop, flat } = make(W);
    loop.keyDown('KeyW'); loop.keyUp('KeyW'); loop.update(100);
    loop.keyDown('KeyW'); loop.keyUp('KeyW', true); loop.update(100);
    expect(flat()).toEqual(['w']);
  });
});
