/**
 * The real shell with this title added to its registry, for use until the line in
 * tools/remake/engines.ts exists (index.html beside this file).
 */
import { registry } from '../../remake/engines.ts';
import { theronsQuestEntry } from './shell-entry.ts';
import '../../remake/shell.css';

async function main(): Promise<void> {
  // The shell's own page body, so its controls are the same.
  const page = new DOMParser().parseFromString(await (await fetch('/tools/remake/index.html')).text(), 'text/html');
  for (const node of Array.from(page.body.children)) if (node.tagName !== 'SCRIPT') document.body.append(node);
  if (!registry.get(theronsQuestEntry.id)) registry.register(theronsQuestEntry);
  await import('../../remake/shell.ts');
}
void main();
