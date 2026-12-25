/** The user's files from disk, for tools and tests. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Install, StoredScript } from './machine.ts';

export const DATA = resolve('data/ishar/amigaaga');
export const SCRIPTS = resolve('public/assets/ishar/amigaaga/vm/scripts.json');
export const haveData = (): boolean => existsSync(join(DATA, 'T.X')) && existsSync(SCRIPTS);

export function nodeInstall(): Install {
  const names = new Map(readdirSync(DATA).map(n => [n.toUpperCase(), n]));
  const file = (name: string) => {
    const real = names.get(name.toUpperCase());
    return real === undefined ? undefined : new Uint8Array(readFileSync(join(DATA, real)));
  };
  const exe = file('T.X');
  if (!exe) throw new Error(`no T.X in ${DATA}`);
  return { exe, scripts: (JSON.parse(readFileSync(SCRIPTS, 'utf8')) as { scripts: Record<string, StoredScript> }).scripts, file };
}
