/**
 * Reads data track 2 of a `chdman extractcd` cue/bin pair as 2048-byte
 * sectors (MODE1/2352: 16-byte sync+header, then user data).
 */
import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const CUE_PATH = 'data/theronsquest/pcecd/tq.cue';

export function hasDisc(cue = CUE_PATH): boolean {
  return existsSync(cue);
}

export interface Disc {
  /** `count` sectors of user data, starting at sector `lba` of data track 2. */
  read(lba: number, count: number): Uint8Array;
  close(): void;
}

export function openDisc(cue = CUE_PATH): Disc {
  const text = readFileSync(cue, 'utf8');
  const bin = /FILE "([^"]+)" BINARY/.exec(text)?.[1];
  const msf = /TRACK 02 MODE1\/2352[\s\S]*?INDEX 01 (\d+):(\d+):(\d+)/.exec(text);
  if (!bin || !msf) throw new Error(`${cue}: expected a single BIN with MODE1/2352 track 2`);
  const start = (Number(msf[1]) * 60 + Number(msf[2])) * 75 + Number(msf[3]);
  const fd = openSync(join(dirname(cue), bin), 'r');
  return {
    read(lba, count) {
      const out = new Uint8Array(count * 2048);
      for (let i = 0; i < count; i++) {
        readSync(fd, out, i * 2048, 2048, (start + lba + i) * 2352 + 16);
      }
      return out;
    },
    close: () => closeSync(fd),
  };
}
