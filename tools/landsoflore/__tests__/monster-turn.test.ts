/**
 * The monsters' turn against the program (`rules_oracle/turns.py`): whole timer runs, one after another on the same
 * memory, on made-up blocks, walls, kinds and monsters. The program's constant tables come from the user's executable.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules, loadSegments } from '../rules';
import { monsterTimer } from '../monster-turn';
import { changePoints, monsterBlow, partyLost, shockAll, special, timedTick } from '../monster-blow';
import { attack, attackNative } from '../attack';
import { NATIVES } from '../natives';
import { EmcState } from '../emc';
import { swingSound } from '../level-natives';
import { itemProperty, setHand, useOnMember, type HandHost } from '../inventory';
import { memberField, setMemberField } from '../invpage';
import { deleteItem } from '../inventory';
import { flyingTimer, landThrown, launchNative, monsterShot, moveContents, throwHand, type FlyHost } from '../flying';
import { breakIce, thaw } from '../spells';
import { closeList, itemFunction, learnSpell, magicButton, pickMember, pickNone, spellTable, strengthButton, type MagicHost } from '../magic';

// these tests hold the thread for over a minute together: a pause after each lets the runner's messages through
afterEach(() => new Promise<void>(done => { setImmediate(done); }));

type Out = [string, ...number[]];
type Poke = [string, number, string];
interface Step { r?: number; m?: number; h?: number[]; a: number; i: Poke[]; w: Poke[]; c: Out[]; lost?: number }
interface World { i: Poke[]; s: Step[]; /** fights: each kind of thing's script and type, and the made-up scripts */ kinds?: [number, number][]; code?: string; order?: number[]; /** things fly in this one */ flying?: number; /** the later spells are cast in this one */ spells?: number; flags?: number[]; /** spell 3: the made-up sine table and shape heads */ sine?: string; heads?: [number, number][] }
const EXE = join(__dirname, '../../../data/landsoflore/dosvga/MAIN.EXE');
const read = (name: string) => JSON.parse(gunzipSync(readFileSync(join(__dirname, `../rules_oracle/vectors/${name}.json.gz`))).toString()) as World[];
const all = read('turns'), fights = read('fights');
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const DS_PARTS: [number, number][] = [[0x1f3b + 16 * 13, 0x1f3b + 16 * 14], [0x20d3, 0x20d5], [0x247d, 0x2481], [0x3842, 0x3845],
  [0x3e0c, 0x3e10], [0x4004, 0x4060], [0x4a9c, 0x4ae4], [0x4d5e, 0x4d62], [0x4d84, 0x4dcc], [0x8203, 0x8203 + 0x2800]];

/** script instructions run, so that a comparison of the items' scripts is seen to have run them */
let ran = 0;

/** a world played through; the number of the first run that differs, or -1 */
function play(exe: Uint8Array, world: World, twist: (g: LolRules) => void = () => {}, fight = false, image = false, parts = DS_PARTS): number {
  const { ds, fs } = loadSegments(exe);
  const g = new LolRules({ call: () => 0 }, ds, fs);
  const put = (to: { ds: Uint8Array; fs: Uint8Array }, pokes: Poke[]) => {
    for (const [seg, ofs, h] of pokes) (seg === 'ds' ? to.ds : to.fs).set(hex(h), ofs);
  };
  put(g, world.i);
  const want = { ds: g.ds.slice(), fs: g.fs.slice() };
  let calls: Out[] = [];
  const script = { code: hex(world.code ?? ''), order: world.order ?? [], text: new Uint8Array(0) };
  // the item natives a user's script may call (the engine's `itemNative`); a kind's other bytes are 0 in these worlds
  const hand: HandHost = {
    kind: k => { const r = new Uint8Array(13); [r[7], r[10]] = world.kinds![k] ?? [0, 0]; return r; },
    itemScript: (m, i) => tell(m, i, 0x400, 0, 0), taken: () => {},
  };
  const itemCall = (k: number, s: EmcState): number | null => {
    // (the record's clearing, `07bc:044c`, is a logged stand-in in these worlds)
    if (k === 12) { const i = g.u16(0x8048); calls.push(['delete', i]); setHand(g, 0, hand); return i; }
    if (k === 18) return itemProperty(g, s.arg(0), s.arg(1), hand);
    if (k === 19) return memberField(g, s.arg(0), s.arg(1), s.arg(2));
    if (k === 20) { if (!setMemberField(g, s.arg(0), s.arg(1), s.arg(2), s.arg(3))) changePoints(g, s.arg(0), s.arg(1) === 7, s.arg(3), 0); return 0; }
    return null;
  };
  // `07bc:047f`: the item's function of the script file, if it asks to hear of this event
  const tell = (member: number, item: number, flags: number, target: number, wait: number) => {
    calls.push(['itemScript', member, item, flags]);
    const n = item ? world.kinds![g.f16(0x1cfd + 16 * item + 0x0c)]?.[0] ?? 0xff : 3, e = new EmcState(script);
    e.reset();
    if (n === 0xff || !e.start(n) || !(flags & e.mask())) return;
    [flags, member, item, target, wait].forEach((v, i) => e.setVariable(i, v & 0xffff));
    // (87 makes a sound, as the program's does; 74 and 181 show something and give nothing back)
    for (let step = 0; step < 500 && e.step((k, s) => (k === 87 ? (host.cry!(s.arg(0)), 1) : k === 74 ? (host.cry!(swingSound(g, s.arg(0), 0)), 1) : null) ?? itemCall(k, s) ?? NATIVES[k]?.(g, s) ?? attackNative(g, k, s, host) ?? 1); step++) ran++;
  };
  const host: FlyHost = {
    struck: (m, item, target) => tell(m, item, 0x8000, target, 0),
    far: (seg, ofs) => exe[0x3800 + seg * 16 + ofs] ?? 0,
    attackScript: (m, item, target, wait) => tell(m, item, 0x400, target, wait),
    blockBlow: (block, member, item, target, wait) => { calls.push(['blockBlow', block, 0x400, member, item, target, wait & 0xffff]); },
    barrier: () => { if (world.spells) breakIce(g, magic); else calls.push(['barrier']); },
    soundAt: (id, block) => { calls.push(['hitSound', id, block]); },
    levelGained: () => { calls.push(['cry', 0x76]); },
    kindByte: (kind, at) => (at === 3 || at === 4 ? (world.flags![kind]! >> (8 * (at - 3))) & 0xff : world.kinds![kind]![at === 0x0a ? 1 : 0]!),
    kind: k => { const r = new Uint8Array(13); r[3] = world.flags?.[k] ?? 0; r[4] = (world.flags?.[k] ?? 0) >> 8; return r; }, itemScript: () => {}, taken: () => {},
    blockScript: (b, f, i) => { calls.push(['script', b, f, i]); },
    sound: (id, b) => { calls.push(['sound', id, b]); },
    door: b => { calls.push(['door', b]); },
    cry: id => { calls.push(['cry', id]); },
    // in a fight the whole blow runs; else the program's to-hit is a stub that only says who struck
    blow: at => { if (fight) monsterBlow(g, at, host); else calls.push(['blow', (at - 0x15fa) / 0x2e]); },
    // a state of play keeps the classes where the program's file has them; the made-up worlds keep theirs in the far segment
    classWord: image
      ? (m, o) => { const p = 0x3800 + (g.f16(0x362d + 0x82 * m + 0x15) - 0x1000) * 16 + g.f16(0x362d + 0x82 * m + 0x13) + o; return exe[p]! | (exe[p + 1]! << 8); }
      : (m, o) => g.f16(g.f16(0x362d + 0x82 * m + 0x13) + o),
    memberItemScript: (m, item, event) => tell(m, item, event, 0, 0),
    // where things fly the records are really freed, so that the next launch takes the same one as the program
    deleteItem: item => { calls.push(['delete', item]); if (world.flying) deleteItem(g, item); },
    timedEnd: () => { if (world.spells) thaw(g, magic); else calls.push(['timedEnd']); },
    shot: (at, code, facing) => {
      if (world.flying) {
        // (code 1 and 4 leave a mark in the program's run; the call for help, 3, leaves none here)
        if (code & 0xc000) monsterShot(g, at, code, facing, host);
        else if (code === 1) { calls.push(['shot', 1]); shockAll(g, host); } else if (code === 4) calls.push(['shot', 4]);
        return;
      }
      calls.push(['shot', code & 0xc000 ? code & 0x3fff : code]); if (fight && code === 1) shockAll(g, host);
    },
  };
  const far = (seg: number, ofs: number) => exe[0x3800 + seg * 16 + ofs] ?? 0;
  const magic: MagicHost = Object.assign(host, {
    spells: spellTable(exe), cry: host.cry!,
    message: (id: number) => { if (id !== 0x4021) calls.push(['msg', id]); },    // (the program's run does not note the poison line)
    chosen: () => {}, levels: (m: number) => { calls.push(['levels', m]); },
    restore: () => {}, pick: () => { calls.push(['pick']); }, unported: () => { calls.push(['unported']); },
    // the later spells' pictures: the calls the program makes too (the made-up animations have seven frames)
    frames: () => 7,
    sine: (a: number) => { const t = hex(world.sine ?? ''); return ((t[2 * a]! | (t[2 * a + 1]! << 8)) << 16) >> 16; },
    shapeHead: (i: number) => { const [height, width] = world.heads![i]!; return { height, width }; },
    magicOn: (block: number, member: number, what: number) => { calls.push(['magicOn', block, member, what]); },
    picture: world.spells ? { out: (c: (string | number)[]) => { if (['load', 'anim', 'fade', 'frame', 'ball', 'flip'].includes(c[0] as string)) calls.push(c as Out); }, heads: null, tables: { large: () => [], small: () => [] } } : undefined,
  });
  for (const [n, step] of world.s.entries()) {
    put(g, step.i);
    put(want, step.i);
    // a control's change goes to both sides before the program's writes: only what is worked out from it can differ
    twist(g);
    twist(want as unknown as LolRules);
    put(want, step.w);
    calls = [];
    if (step.a === 3) changePoints(g, step.h![0]!, !!step.h![1], step.h![2]!, step.h![3]!);
    else if (step.a === 2) timedTick(g, host);
    else if (step.a === 4) attack(g, step.m!, host);
    else if (step.a === 6) strengthButton(g, step.h![0]!, step.h![1]!, magic);
    else if (step.a === 7) { if (step.h![0]! < 0) pickNone(g, magic); else pickMember(g, step.h![0]!, magic); }
    else if (step.a === 8) magicButton(g, step.h![0]!, magic);
    else if (step.a === 9) { learnSpell(g, step.h![0]!, magic.message); closeList(g); }
    else if (step.a === 11) { if (itemFunction(g, step.h![0]!, i => step.h![i + 1]!, magic) !== step.r) return n; }
    else if (step.a === 12) useOnMember(g, step.h![0]!, {
      kind: () => Uint8Array.from([0, 0, 0, step.h![1]! & 0xff, step.h![1]! >> 8, 0, 0, 0, 0, 0, 0, 0, 0]),
      line: id => { calls.push(['msg', id]); },
      itemScript: (m, item, flags) => { calls.push(['itemScript', m, item, flags]); },
      blockScript: (b, f, i) => { calls.push(['blockBlow', b, f, step.h![0]!, i, 0, 0]); },
    });
    else if (step.a === 10) { /* the list is put back for the casts that follow */ }
    else if (step.a === 5) special(g, step.h![0]!, step.h![1]!, step.h![2]!, host);
    else if (step.a === 13) flyingTimer(g, host);
    else if (step.a === 14) throwHand(g, host);
    else if (step.a === 15) launchNative(g, step.h!, host);
    else if (step.a === 16) moveContents(g, step.h![0]!, step.h![1]!, step.h![2]!, step.h![3]!, step.h![4]!, step.h![5]!, far, host);
    else if (step.a === 17) landThrown(g, host);
    else monsterTimer(g, step.a, far, host);
    if (JSON.stringify(calls) !== JSON.stringify(step.c)) return n;
    if (parts.some(([a, b]) => !Buffer.from(g.ds.subarray(a, b)).equals(Buffer.from(want.ds.subarray(a, b))))) return n;
    if (!Buffer.from(g.fs).equals(Buffer.from(want.fs))) return n;
    if (fight && (g.u16(0x20d1) !== (want.ds[0x20d1]! | (want.ds[0x20d2]! << 8)) || (step.a !== 3 && step.a !== 5 && Number(partyLost(g)) !== (step.lost ? 1 : 0)))) return n;
  }
  return -1;
}

describe.skipIf(!existsSync(EXE))('the monsters\' turn', () => {
  const exe = () => readFileSync(EXE);
  const runs = all.reduce((n, w) => n + w.s.length, 0);

  it('equals the program run for run', () => {
    expect(runs).toBeGreaterThan(2000);
    const bad = all.map((w, i) => [i, play(exe(), w)]).filter(([, n]) => n! >= 0);
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it.each([
    // (the change goes to the port's side and to the expectation alike: see `play`)
    // doors and walls decide fewer of the runs than the party and the dice do
    ['the party one square off', (g: LolRules) => { g.ds[0x7fd0] ^= 1; g.ds[0x7fd3] ^= 1; }, 200],
    ['another generator word', (g: LolRules) => { g.ds[0x3842] ^= 0x10; }, 200],
    ['the doors all shut', (g: LolRules) => { for (let w = 1; w < 12; w++) g.ds[0x531e + w] = 3; }, 20],
  ] as const)('null control: %s differs', (_, twist, least) => {
    const bad = all.filter(w => play(exe(), w, twist) >= 0);
    expect(bad.length).toBeGreaterThan(least);
  });
});

describe.skipIf(!existsSync(EXE))('the monsters\' blows', () => {
  const exe = () => readFileSync(EXE);

  it('fights equal the program run for run, to the party lost', () => {
    expect(fights.reduce((n, w) => n + w.s.length, 0)).toBeGreaterThan(8000);
    expect(fights.filter(w => w.s.at(-1)!.lost).length).toBeGreaterThan(20);
    const bad = fights.map((w, i) => [i, play(exe(), w, undefined, true)]).filter(([, n]) => n! >= 0);
    expect(bad.slice(0, 8)).toEqual([]);
  });

  const members = (f: (g: LolRules, at: number) => void) => (g: LolRules) => { for (let m = 0; m < 4; m++) f(g, 0x362d + 0x82 * m); };
  it.each([
    // armour decides little here: most harm is far above it
    ['better armour', members((g, at) => { g.fs[at + 0x38] ^= 0x02; g.fs[at + 0x49] ^= 0x04; }), 2],
    ['another difficulty', (g: LolRules) => { g.ds[0x7fda] ^= 0x10; }, 20],
    ['every member a point stronger', members((g, at) => { g.fs[at + 0x39] ^= 1; }), 20],
    ['other skills', members((g, at) => { g.fs[at + 0x69] ^= 0x20; g.fs[at + 0x6a] ^= 0x20; g.fs[at + 0x6b] ^= 0x20; }), 20],
    ['monsters guarded otherwise', (g: LolRules) => { for (let k = 0; k < 3; k++) for (let j = 0; j < 8; j++) g.fs[0x1b5e + 0x53 * k + 0x29 + 2 * j] ^= 0x01; }, 10],
  ] as const)('null control: %s differs', (_, twist, least) => {
    expect(fights.filter(w => play(exe(), w, twist, true) >= 0).length).toBeGreaterThan(least);
  });
});

describe.skipIf(!existsSync(EXE))('magic in fights', () => {
  const exe = () => readFileSync(EXE);
  const casts = read('magic');
  // the cast under way (`4d78`) and the member whose list is open
  const parts: [number, number][] = [...DS_PARTS, [0x23ba, 0x23bc], [0x4d78, 0x4d84], [0x81f2, 0x81f9]];

  it('equals the program run for run: the buttons, the spell that harms, the healing and its choice, a spell learnt', () => {
    const steps = casts.flatMap(w => w.s);
    expect(steps.filter(s => s.a === 6).length).toBeGreaterThan(250);
    expect(steps.filter(s => s.a === 6 && s.c.some(c => c[0] === 'cry' && c[1] === 0x48)).length).toBeGreaterThan(50);
    expect(steps.filter(s => s.a === 7 && s.h![0]! >= 0).length).toBeGreaterThan(40);
    expect(steps.filter(s => s.a === 7 && s.h![0]! < 0).length).toBeGreaterThan(10);
    for (const k of [97, 171, 173, 84, 167, 62, 115, 150, 158, 170]) expect(steps.filter(s => s.a === 11 && s.h![0] === k).length).toBeGreaterThan(20);
    // and the newer ones did something: a monster found, a condition taken, a member brought round
    const did = (k: number, f: (s: (typeof steps)[number]) => boolean) => steps.filter(s => s.a === 11 && s.h![0] === k && f(s)).length;
    expect(did(150, s => s.r !== 0xffff)).toBeGreaterThan(10);
    expect(did(158, s => s.w.length > 0)).toBeGreaterThan(10);
    expect(did(115, s => s.w.length > 0)).toBeGreaterThan(10);
    expect(did(170, s => s.w.some(c => c[0] === 'fs'))).toBeGreaterThan(10);
    expect(steps.filter(s => s.a === 12 && s.c.some(c => c[0] === 'itemScript')).length).toBeGreaterThan(40);
    for (const line of [0x4029, 0x402a, 0x402b, 0x402c, 0x4040, 0x4041, 0x4043, 0x4179, 0x4257, 0x42d0]) expect(steps.filter(s => s.c.some(c => c[0] === 'msg' && c[1] === line)).length).toBeGreaterThan(5);
    expect(casts.map((w, i) => [i, play(exe(), w, undefined, true, false, parts)]).filter(([, n]) => n! >= 0).slice(0, 8)).toEqual([]);
  });

  it.each([
    ['another word of the second generator', (g: LolRules) => { g.ds[0x3e0d] ^= 0x10; }, 20],
    ['every member a point short of magic', (g: LolRules) => { for (let m = 0; m < 4; m++) g.fs[0x362d + 0x82 * m + 0x3d] ^= 1; }, 20],
    ['walls that stop a spell', (g: LolRules) => { for (let w = 0; w < 0xf0; w++) g.ds[0x531e + w] ^= 1; }, 10],
  ] as const)('null control: %s differs', (_, twist, least) => {
    expect(casts.filter(w => play(exe(), w, twist, true, false, parts) >= 0).length).toBeGreaterThan(least);
  });
});

describe.skipIf(!existsSync(EXE))('the later spells in fights', () => {
  const exe = () => readFileSync(EXE);
  const casts = read('spells');
  // and the spell pictures' word, and the marks the freeze leaves
  const parts: [number, number][] = [...DS_PARTS, [0x23ba, 0x23bc], [0x4d78, 0x4d84], [0x81f2, 0x81f9], [0x0b44, 0x0b46], [0x8080, 0x8082], [0x0c6e, 0x0c70], [0x0a6c, 0x0a6e], [0x0ff6, 0x0ff8], [0x2144, 0x2146], [0x7fb6, 0x7fb8], [0x4b02, 0x4b12], [0x08ba, 0x08bc]];
  const bad = (twist?: (g: LolRules) => void) => casts.map((w, i) => [i, play(exe(), w, twist, true, false, parts)]).filter(([, n]) => n! >= 0);

  it('equals the program run for run, with its calls for the pictures', () => {
    const steps = casts.flatMap(w => w.s);
    // casts that took their cost, by spell and strength: each must be there
    for (const spell of [2, 3, 4, 5, 6, 8, 9]) for (let power = 0; power < 4; power++) {
      expect(steps.filter(s => s.a === 6 && s.h![2] === spell && s.h![1] === power && s.c.some(c => c[0] === 'load' && String(c[1]) !== 'shatter.wsa')).length + (spell === 2 && power === 0 ? steps.filter(s => s.a === 6 && s.h![2] === 2 && s.h![1] === 0 && s.c.some(c => c[0] === 'cry' && Number(c[1]) === 0x47)).length : 0), `spell ${spell} strength ${power}`).toBeGreaterThan(10);
    }
    expect(steps.filter(s => s.a === 4 && s.c.some(c => c[0] === 'cry' && c[1] === 0xa6)).length).toBeGreaterThan(5);
    // monsters pushed away by spell 4
    expect(steps.filter(s => s.h?.[2] === 4 && s.c.some(c => c[0] === 'script' && c[2] === 0x800)).length).toBeGreaterThan(15);
    // spell 3: casts that reached their picture, and bursts drawn
    expect(steps.filter(s => s.h?.[2] === 3 && s.c.some(c => c[0] === 'magicOn')).length).toBeGreaterThan(60);
    expect(steps.filter(s => s.c.some(c => c[0] === 'ball' && c[4] === 4)).length).toBeGreaterThan(40);
    expect(bad().slice(0, 8)).toEqual([]);
  });

  it.each([
    ['another frame in the burst of spell 3', (g: LolRules) => { for (let i = 0; i < 12; i++) g.ds[0x08ae + i] = g.ds[0x08ae + i] === 0xff ? 1 : 0xff; }, 40],
    ['another harm of spell 3', (g: LolRules) => { for (let i = 0; i < 4; i++) g.ds[0x08c6 + 2 * i] ^= 0x40; }, 10],
    ['another word of the second generator', (g: LolRules) => { g.ds[0x3e0d] ^= 0x10; }, 10],
    ['another number in the tables of harm', (g: LolRules) => { for (let i = 0; i < 4; i++) { g.ds[0x0b46 + 2 * i] ^= 2; g.ds[0x0b53 + i] ^= 1; g.ds[0x0ff8 + 2 * i] ^= 2; g.ds[0x0c8a + 2 * i] ^= 2; g.ds[0x0a66 + (i & 2)] ^= 2; } }, 20],
    ['walls that stop a spell', (g: LolRules) => { for (let w = 0; w < 0xf0; w++) g.ds[0x531e + w] ^= 1; }, 10],
  ] as const)('null control: %s differs', (_, twist, least) => {
    expect(bad(twist).length).toBeGreaterThan(least);
  });
});

// the user's own item scripts in the same fights: `turns.py items` writes them with what the program did, into build/
const OWN = join(__dirname, '../../../build/lol-remake/r17/itemfights.json.gz');

describe.skipIf(!existsSync(EXE) || !existsSync(OWN))('the items\' own scripts', () => {
  const own = () => JSON.parse(gunzipSync(readFileSync(OWN)).toString()) as World[];
  it('equal the program blow for blow (null control: armour the script does not see differs)', () => {
    const exe = readFileSync(EXE), worlds = own();
    ran = 0;
    expect(worlds.map((w, i) => [i, play(exe, w, undefined, true)]).filter(([, n]) => n! >= 0).slice(0, 8)).toEqual([]);
    console.log('item scripts: runs', worlds.reduce((n, w) => n + w.s.length, 0), 'instructions', ran);
    expect(ran).toBeGreaterThan(5000);
    const twist = (g: LolRules) => { for (let k = 0; k < 30; k++) g.fs[0x1b5e + 0x53 * k + 8] ^= 0x20; };
    const differ = worlds.filter(w => play(exe, w, twist, true) >= 0).length;
    console.log('control differs in', differ);
    expect(differ).toBeGreaterThan(5);
  });
});

// a fight the remake was in, run again in the program from the same bytes with other dice (`turns.py start`, build/)
const PLAY = join(__dirname, '../../../build/lol-remake/r18/play.json.gz');

describe.skipIf(!existsSync(EXE) || !existsSync(PLAY))('a fight from a state of play', () => {
  it('equals the program blow for blow', () => {
    const exe = readFileSync(EXE), worlds = JSON.parse(gunzipSync(readFileSync(PLAY)).toString()) as World[];
    expect(worlds.map((w, i) => [i, play(exe, w, undefined, true, true)]).filter(([, n]) => n! >= 0).slice(0, 8)).toEqual([]);
    // null control: another word of the second generator must show
    const twisted = worlds.filter(w => play(exe, w, g => { g.ds[0x3e0d] ^= 0x10; }, true, true) >= 0).length;
    console.log('control differs in', twisted);
    expect(twisted).toBeGreaterThan(worlds.length / 2);
    const at = (w: World, o: number) => { const { fs } = loadSegments(exe); for (const [seg, ofs, h] of [...w.i, ...w.s.flatMap(x => x.w)]) if (seg === 'fs') fs.set(hex(h), ofs); return fs[o]! | (fs[o + 1]! << 8); };
    const lost = worlds.filter(w => w.s.at(-1)!.lost).length, hp = worlds.map(w => at(w, 0x362d + 0x39));
    const dealt = worlds.map(w => {
      const before = loadSegments(exe).fs;
      for (const [seg, ofs, h] of w.i) if (seg === 'fs') before.set(hex(h), ofs);
      return Array.from({ length: 30 }, (_, i) => 0x15fa + 0x2e * i + 0x1d).reduce((n, o) => n + Math.max(0, ((before[o]! | (before[o + 1]! << 8)) << 16 >> 16) - Math.max(0, at(w, o) << 16 >> 16)), 0);
    });
    console.log('fights', worlds.length, 'party lost', lost, 'hit points left', hp.join(' '), 'harm to monsters', dealt.join(' '), 'clicks', worlds.reduce((n, w) => n + w.s.filter(x => x.a === 4).length, 0));
  });
});

describe.skipIf(!existsSync(EXE))('things in flight', () => {
  const exe = () => readFileSync(EXE);
  const worlds = read('flying');
  const parts: [number, number][] = [...DS_PARTS, [0x4dcc, 0x4e54], [0x8048, 0x804a], [0x7fb6, 0x7fb8], [0x4b02, 0x4b12], [0x08ba, 0x08bc]];
  const differing = (twist?: (g: LolRules) => void) => worlds.map((w, i) => [i, play(exe(), w, twist, true, false, parts)]).filter(([, n]) => n! >= 0);

  it('equals the program run for run: monsters\' shots, throws, script launches, function 117, leaving a level', () => {
    const steps = worlds.flatMap(w => w.s);
    for (const a of [13, 14, 15, 16, 17]) expect(steps.filter(s => s.a === a).length).toBeGreaterThan(100);
    expect(differing().slice(0, 8)).toEqual([]);
  });

  const flights = (f: (g: LolRules, at: number) => void) => (g: LolRules) => { for (let n = 0; n < 8; n++) if (g.ds[0x4dcc + 17 * n]) f(g, 0x4dcc + 17 * n); };
  it.each([
    ['things in flight turned a quarter', flights((g, at) => { g.ds[at + 0x0b] ^= 2; })],
    ['nothing in flight stopped by walls', flights((g, at) => { g.ds[at + 0x0f] ^= 1; })],
    ['the party one square off', (g: LolRules) => { g.ds[0x7fd0] ^= 1; g.ds[0x7fd3] ^= 1; }],
  ] as const)('null control: %s differs', (_, twist) => {
    const n = differing(twist).length;
    console.log('control differs in', n, 'of', worlds.length);
    expect(n).toBeGreaterThan(worlds.length / 3);
  });
});
