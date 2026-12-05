// `pnpm build`: wrangler bundles (dry run: no login, no deploy) into dist/,
// which keeps the one ES-module bundle and deploy.json.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { type WranglerConfig, deployJson } from './deploy-json.ts';

const root = new URL('..', import.meta.url).pathname;
const dist = `${root}dist`;
const config = JSON.parse(
  readFileSync(`${root}wrangler.json`, 'utf8'),
) as WranglerConfig;

rmSync(dist, { recursive: true, force: true });
execFileSync(
  'pnpm',
  ['exec', 'wrangler', 'deploy', '--dry-run', '--outdir', dist],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  },
);
for (const extra of ['README.md', 'index.js.map']) {
  rmSync(`${dist}/${extra}`, { force: true });
}
writeFileSync(
  `${dist}/deploy.json`,
  `${JSON.stringify(deployJson(config, 'index.js'), null, 2)}\n`,
);
