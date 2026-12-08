/**
 * Finds (or creates) the "rentgeist-data" Workers KV namespace, writes its id into wrangler.jsonc
 * (replacing __KV_NAMESPACE_ID__) and, in GitHub Actions, exports KV_NAMESPACE_ID to later steps.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const TITLE = 'rentgeist-data';
const run = (args: string[]) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function find(): string | null {
  const out = run(['kv', 'namespace', 'list']);
  const list = JSON.parse(out.slice(out.indexOf('['), out.lastIndexOf(']') + 1)) as Array<{ id: string; title: string }>;
  return list.find(n => n.title === TITLE || n.title.endsWith(`-${TITLE}`))?.id ?? null;
}

let id = find();
if (!id) {
  console.log(run(['kv', 'namespace', 'create', TITLE]).split('\n').slice(-6).join('\n'));
  id = find();
}
if (!id) throw new Error('Could not find or create the KV namespace. Check that CLOUDFLARE_API_TOKEN can edit Workers KV.');

const cfg = readFileSync('wrangler.jsonc', 'utf8');
writeFileSync('wrangler.jsonc', cfg.replaceAll('__KV_NAMESPACE_ID__', id));
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `KV_NAMESPACE_ID=${id}\n`);
console.log(`KV namespace ${TITLE}: ${id}`);
