/** Black Crypt's sound layer: engine notes -> shell voices (no retail data: the tables come from the committed sound vectors, the bank is synthetic) */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { voicesFor, voiceFor, requestPcm, slideMarker, isSoundNote, type BcBank } from './sound';
import { SoundRules, LEVEL_BANK_AT, type SoundTables } from '../rules-sound';
import { mkSim } from '../bc-sim-fixtures';

const here = dirname(fileURLToPath(import.meta.url));
const tables: SoundTables = JSON.parse(gunzipSync(readFileSync(resolve(here, '../rules_oracle/vectors_sound.json.gz'))).toString()).tables;
const rules = new SoundRules(tables);
// a synthetic bank: byte i = i & 0x7f, the size of the effect bank plus a 12 KB level bank
const bank: BcBank = { level: 1, bytes: Uint8Array.from({ length: LEVEL_BANK_AT + 12000 }, (_, i) => i & 0x7f) };

describe('Black Crypt sound notes -> shell voices', () => {
  it('a request plays words * 2 bytes from its offset at clock / period, volume / 64, Paula stereo, one vblank late', () => {
    const r = rules.request(3, 32, 1);
    const v = voiceFor(bank, r, 'PAL');
    expect(v.pcm.length).toBe(2 * tables.fx[3][1]);
    expect(v.pcm[0]).toBe(tables.fx[3][0] & 0x7f);
    expect(v.rate).toBeCloseTo(3546895 / tables.fx[3][2], 6);
    expect(v.volume).toBe(0.5); expect(v.pan).toBe(1); expect(v.channel).toBe(1); expect(v.delayMs).toBe(20);
    expect(voiceFor(bank, r, 'NTSC').rate).toBeCloseTo(3579545 / tables.fx[3][2], 6);
  });
  it('clamps at the end of the bank (null control: a bank too short gives an empty voice, not garbage)', () => {
    const r = rules.request(2, 64, 0);
    expect(requestPcm({ level: 1, bytes: new Uint8Array(10) }, r).length).toBe(0);
    expect(requestPcm(bank, { ...r, off: bank.bytes.length - 4, words: 100 }).length).toBe(4);
  });
  it('the sim\'s door click becomes sfx 3 now (both channels) and sfx 1 after the slide; the marker is sample 2 at volume 64 on channels 0 and 1', () => {
    const s = mkSim({ monsters: [], cfg: { sound: tables } });
    s.structure(12, 11, { b5: 0x11, wE: 0 });
    s.command({ kind: 'openDoor' });
    const ev = s.log.filter(isSoundNote);
    const { now, afterSlide } = voicesFor(ev, bank, 'PAL');
    expect(now.map(v => [v.channel, v.tag])).toEqual([[1, 'sfx 3 +0x11270'], [0, 'sfx 3 +0x11270']]);
    expect(afterSlide.map(v => v.channel)).toEqual([1, 0]);
    expect(slideMarker(rules).map(r => [r.ch, r.vol, r.off, r.words])).toEqual([[0, 64, tables.fx[2][0], tables.fx[2][1]], [1, 64, tables.fx[2][0], tables.fx[2][1]]]);
  });
  it('monster notes play from the level bank (offsets past 0x70AE) on channels 2 and 3', () => {
    const s = mkSim({ monsters: [{ x: 14, y: 11, gfx: 0x80b2, b6: 2, awake: true }], cfg: { sound: tables } });
    s.play(60);
    const { now } = voicesFor(s.log.filter(l => l.what === 'msfx'), bank, 'PAL');
    expect(now.length).toBeGreaterThan(0);
    expect(new Set(now.map(v => v.channel))).toEqual(new Set([2, 3]));
  });
  it('null control: notes without requests (engine loaded without the tables) and other events give no voices', () => {
    expect(voicesFor([{ what: 'sfx', id: 3, req: null }, { what: 'door open' }, null, 5], bank, 'PAL')).toEqual({ now: [], afterSlide: [] });
  });
});
