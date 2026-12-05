/** Node-side loading for tests and the report script: both titles' retail files from `data/` (never committed); tests skip without them. */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { retailFiles as mm1Files, haveRetail as haveMm1, RETAIL_DIR as MM1_DIR } from '../mm1/remake/node-files';
import { retailFiles as mm2Files, haveRetail as haveMm2 } from '../mm2/remake/node-files';
import { Mm2Engine, type Mm2World } from '../mm2/remake/engine';
import { readMm1, buildWorld, mm1InputOf, type BuildOptions, type M1m2World, type Mm1Data } from './world';

export const haveBoth = (): boolean => haveMm1() && haveMm2() && existsSync(resolve(MM1_DIR, 'SORPIGAL.OVR'));
let MM1: Mm1Data | null = null, MM2: Mm2World | null = null;
export const mm1Data = (): Mm1Data => (MM1 ??= readMm1(mm1InputOf(mm1Files())));
export const mm2World = (): Mm2World => (MM2 ??= Mm2Engine.load(mm2Files(), 'amiga') as Mm2World);
export const builtWorld = (o: BuildOptions = {}): M1m2World => buildWorld(mm1Data(), mm2World(), o);
