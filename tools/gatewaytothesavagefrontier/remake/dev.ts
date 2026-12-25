/** The real shell with this title added, for use before (and after) its line is in tools/remake/engines.ts. */
import { registry } from '../../remake/engines';
import { gsfEntry } from './shell-entry.ts';

if (!registry.get(gsfEntry.id)) registry.register(gsfEntry);
void import('../../remake/shell');
