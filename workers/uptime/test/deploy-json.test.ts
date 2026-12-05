import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type WranglerConfig, deployJson } from '../scripts/deploy-json.ts';

const config = JSON.parse(
  readFileSync(new URL('../wrangler.json', import.meta.url), 'utf8'),
) as WranglerConfig;

describe('deployJson', () => {
  const deploy = deployJson(config, 'index.js');

  it('describes the Worker for the API: module, date, bindings, cron, domain', () => {
    expect(deploy.name).toBe('uptime');
    expect(deploy.metadata.main_module).toBe('index.js');
    expect(deploy.metadata.compatibility_date).toBe(config.compatibility_date);
    expect(deploy.schedules).toEqual([{ cron: '*/5 * * * *' }]);
    expect(deploy.domains).toEqual([
      {
        hostname: 'uptime.leclabs.ai',
        service: 'uptime',
        zone_name: 'leclabs.ai',
      },
    ]);
  });

  it('turns the workers.dev subdomain and its previews off, as wrangler.json does', () => {
    expect(deploy.subdomain).toEqual({
      enabled: false,
      previews_enabled: false,
    });
  });

  it('follows wrangler for the subdomain: on by default, previews following it', () => {
    const on = deployJson(
      { ...config, workers_dev: undefined, preview_urls: undefined },
      'index.js',
    );
    expect(on.subdomain).toEqual({ enabled: true, previews_enabled: true });
    const split = deployJson(
      { ...config, workers_dev: true, preview_urls: false },
      'index.js',
    );
    expect(split.subdomain).toEqual({ enabled: true, previews_enabled: false });
  });

  it('binds KV STATE, send_email ALERTS restricted to its destination, and the plain vars', () => {
    const { bindings } = deploy.metadata;
    expect(bindings).toContainEqual({
      type: 'kv_namespace',
      name: 'STATE',
      namespace_id: expect.any(String),
    });
    expect(bindings).toContainEqual({
      type: 'send_email',
      name: 'ALERTS',
      destination_address: 'lance.caraccioli@gmail.com',
    });
    for (const name of ['PING_PUBLIC_KEY', 'ALERT_FROM', 'ALERT_TO']) {
      expect(bindings).toContainEqual({
        type: 'plain_text',
        name,
        text: expect.any(String),
      });
    }
  });

  it('puts no secret binding in the description', () => {
    expect(JSON.stringify(deploy)).not.toContain('secret_text');
  });

  it('refuses a send_email destination that differs from ALERT_TO', () => {
    const bad = structuredClone(config);
    bad.send_email = [{ name: 'ALERTS', destination_address: 'x@example.com' }];
    expect(() => deployJson(bad, 'index.js')).toThrow(/ALERT_TO/);
  });

  it('refuses an unrestricted send_email binding', () => {
    const bad = structuredClone(config);
    bad.send_email = [{ name: 'ALERTS' }];
    expect(() => deployJson(bad, 'index.js')).toThrow(/destination_address/);
  });
});
