// scripts/ping.sh, the job's real signing code (openssl), against the Worker's
// real handler behind a local HTTP server.
import { execFile, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { MemoryKV } from './helpers.ts';

vi.mock('cloudflare:email', () => ({ EmailMessage: class {} }));
const { default: worker } = await import('../src/index.ts');

const have = (cmd: string) =>
  spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0 ||
  spawnSync(cmd, ['version'], { stdio: 'ignore' }).status === 0;
const available = have('openssl') && have('curl');

const script = new URL('../../../scripts/ping.sh', import.meta.url).pathname;

describe.skipIf(!available)('scripts/ping.sh', () => {
  const kv = new MemoryKV();
  let url = '';
  let close = () => {};
  const pair = generateKeyPairSync('ed25519');
  const privateDer = pair.privateKey
    .export({ format: 'der', type: 'pkcs8' })
    .toString('base64');
  const publicRaw = pair.publicKey
    .export({ format: 'der', type: 'spki' })
    .subarray(-32)
    .toString('base64');

  beforeAll(async () => {
    const env = {
      STATE: kv,
      ALERTS: { send: async () => {} },
      PING_PUBLIC_KEY: publicRaw,
      ALERT_FROM: 'a@x.y',
      ALERT_TO: 'b@x.y',
    };
    const server = createServer(async (req, res) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
      }
      const response = await worker.fetch(
        new Request(`http://${req.headers.host}${req.url}`, {
          method: req.method,
          headers,
        }),
        env,
      );
      res.writeHead(response.status).end(await response.text());
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(() => close());

  // Asynchronous: the Worker's server answers from this very process.
  const sh = (env: NodeJS.ProcessEnv) =>
    new Promise<{ status: number; output: string }>((resolve) => {
      execFile('sh', [script, 'backup'], { env }, (error, stdout, stderr) =>
        resolve({
          status: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          output: stdout + stderr,
        }),
      );
    });
  const run = (key: string) =>
    sh({ ...process.env, UPTIME_PING_KEY: key, UPTIME_URL: url });

  // A signed ping may be used once per second; each test pings afresh.
  beforeEach(() => kv.data.clear());

  it('is accepted by the Worker and records the heartbeat', async () => {
    const result = await run(privateDer);
    expect(result.status).toBe(0);
    expect(kv.data.has('ping:backup')).toBe(true);
  });

  it('is refused when the key is not the Worker’s', async () => {
    const other = generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'der', type: 'pkcs8' })
      .toString('base64');
    const result = await run(other);
    expect(result.status).not.toBe(0);
    expect(kv.data.has('ping:backup')).toBe(false);
  });

  it('prints no key material, on success or failure', async () => {
    const ok = await run(privateDer);
    expect(ok.output).not.toContain(privateDer);
    kv.data.clear();
    const refused = await run(privateDer.replace(/.$/, 'A').replace(/^./, 'B'));
    expect(refused.output).not.toContain(privateDer);
  });

  it('fails without a key', async () => {
    const result = await sh({ PATH: process.env.PATH, UPTIME_URL: url });
    expect(result.status).not.toBe(0);
  });
});
