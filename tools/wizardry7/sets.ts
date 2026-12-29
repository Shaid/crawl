import type { ProgramData } from './program.ts';

/** The environment sets (<name>.VGA) the program loads, from its own level set-up. */
export const setFiles = (program: ProgramData): string[] =>
  [...new Set(Object.values(program.loads).flatMap((l) => Object.values(l.sets)))].sort();
