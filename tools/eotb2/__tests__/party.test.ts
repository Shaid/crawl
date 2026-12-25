/** `party.ts` and `party-draw.ts` against START.EXE (`rules_oracle/party.py`): made-up members and items; the
 * program's own tables and words come from the user's file. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Painter, type DrawCall } from '../party-draw.ts';
import * as party from '../party.ts';
import { readDataSegment } from '../remake/exe.ts';
import { Game2 } from '../remake/rules.ts';

type Pokes = [number, string][];
const v = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/party.json.gz'))).toString()) as {
  draw: { pokes: Pokes; extra: Pokes; c: number; ops: string; n: number }[];
  click: { pokes: Pokes; extra: Pokes; kind: string; arg: number; c: number; y: number; say: number[]; state: string }[];
  armor: { pokes: Pokes; c: number; ac: number; vest: number }[];
};
const file = join(import.meta.dirname, '../../../data/eotb2/dosvga/START.EXE');
const sha = (b: string | Uint8Array) => createHash('sha1').update(b).digest('hex').slice(0, 16);

const line = (o: DrawCall): unknown[] => {
  switch (o.op) {
    case 'blit': return ['blit', ...o.args];
    case 'text': return ['text', o.text, o.x, o.y, o.color, o.bg, o.shadow ? 1 : 0];
    case 'num': return ['num', o.value, o.x, o.y, o.color, o.bg];
    case 'shape': {
      const s = o.shape;
      return ['shape', s.kind === 'portrait' ? `portrait${s.member}` : s.kind === 'icon' ? `icon${s.icon}` : s.kind, o.x, o.y];
    }
    case 'tint': return ['tint', o.which];
    case 'frame': return ['frame', o.x1, o.y1, o.x2, o.y2, o.top, o.bottom, o.fill];
    default: return [o.op, o.x1, o.y1, o.x2, o.y2, o.color];
  }
};

describe.skipIf(!existsSync(file))('the party panel, the character page and their clicks', () => {
  const ds = readDataSegment(new Uint8Array(existsSync(file) ? readFileSync(file) : []));
  const game = (pokes: Pokes, said: number[] = []) => {
    const g = new Game2({ call: (name, args) => { if (name === 'say') said.push(args[0]!); return 0; } }, ds.slice());
    for (const [o, h] of pokes) g.d.set(Buffer.from(h, 'hex'), o);
    return g;
  };
  const drawn = (spoil = 0) => v.draw.map(k => {
    const g = game([...k.pokes, ...k.extra]);
    if (spoil) {
      g.w8(0x5d95, g.u8(0x5d95) + spoil);
      g.w8(0x2127, g.u8(0x2127) + spoil);
      g.w8(0x5e21, 0x41);
    }
    const p = new Painter(g);
    p.member(k.c);
    return sha(JSON.stringify(p.out.map(line))) === k.ops;
  });
  it('draws what the program draws', () => {
    expect(drawn().flatMap((ok, i) => (ok ? [] : [i]))).toEqual([]);
    expect(v.draw.reduce((n, k) => n + k.n, 0)).toBeGreaterThan(1500);
    expect(drawn(1).filter(Boolean).length).toBeLessThan(v.draw.length * 0.75);
  });

  const clicked = (spoil = false) => v.click.map(k => {
    const said: number[] = [], g = game([...k.pokes, ...k.extra], said);
    if (spoil) g.d.fill(0, 0x2362, 0x2362 + 54);
    switch (k.kind) {
      case 'slot': party.slotClick(g, k.arg); break;
      case 'hand': if (party.present(g, k.arg)) party.handClick(g, k.arg, party.handAt(g, k.arg, k.y)); break;
      case 'portrait': party.openPage(g, k.arg); break;
      case 'prev': party.stepMember(g, -1); break;
      case 'next': party.stepMember(g, 1); break;
      case 'turn': party.turnPage(g); break;
      default: party.nameClick(g, k.arg);
    }
    const state = sha(Buffer.concat([g.d.subarray(0xe608, 0xe608 + 6 * 0x159), g.d.subarray(0x71ca, 0x71ca + 14 * 600),
      g.d.subarray(0x6dd6, 0x6dd8), g.d.subarray(0xee3a, 0xee3b), g.d.subarray(0x9317, 0x9318), g.d.subarray(0xee20, 0xee21)]));
    return state === k.state && JSON.stringify(said) === JSON.stringify(k.say);
  });
  it('clicks as the program does', () => {
    const got = clicked();
    expect(v.click.flatMap((k, i) => (got[i] ? [] : [`${i} ${k.kind} ${k.arg}`]))).toEqual([]);
    expect(clicked(true).filter(Boolean).length).toBeLessThan(v.click.length * 0.9);
  });

  it('works out the armour class', () => {
    const got = (spoil: number) => v.armor.map(k => {
      const g = game(k.pokes);
      if (spoil) g.w16(0x32e8 + 2 * g.s8(0xe608 + 0x159 * k.c + 0x15), 7);
      party.recalcArmor(g, k.c);
      return g.u8(0xe608 + 0x159 * k.c + 0x1f) === k.ac && g.u8(0xe608 + 0x159 * k.c + 0x145) === k.vest;
    });
    expect(got(0).flatMap((ok, i) => (ok ? [] : [i]))).toEqual([]);
    expect(got(1).filter(Boolean).length).toBeLessThan(v.armor.length * 0.6);
  });
});
