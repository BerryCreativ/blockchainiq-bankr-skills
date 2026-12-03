// Copy lib/biq.mjs into every skill's scripts/ folder, so each skill installs on its own.
import { copyFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const root = new URL('..', import.meta.url).pathname;
export const SKILLS = readdirSync(root).filter((d) => existsSync(join(root, d, 'SKILL.md')));
if (import.meta.url === `file://${process.argv[1]}`) {
  for (const s of SKILLS) { copyFileSync(join(root, 'lib/biq.mjs'), join(root, s, 'scripts/biq.mjs')); copyFileSync(join(root, 'lib/env.example'), join(root, s, '.env.example')); }
  console.log(`synced lib/biq.mjs into ${SKILLS.join(', ')}`);
}
