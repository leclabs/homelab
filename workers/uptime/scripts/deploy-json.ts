// deploy.json: what the Cloudflare API needs to deploy the bundle, derived from
// wrangler.json so each value has one home. wrangler is used to build only.

export interface WranglerConfig {
  name: string;
  main: string;
  workers_dev?: boolean;
  preview_urls?: boolean;
  compatibility_date: string;
  routes?: { pattern: string; custom_domain?: boolean; zone_name?: string }[];
  triggers?: { crons?: string[] };
  kv_namespaces?: { binding: string; id: string }[];
  send_email?: { name: string; destination_address?: string }[];
  vars?: Record<string, string>;
}

export interface DeployJson {
  /** Worker script name: PUT /accounts/{id}/workers/scripts/{name}. */
  name: string;
  /** The bundle file beside this one, the part named `main_module` below. */
  bundle: string;
  /** The `metadata` part of the script upload. */
  metadata: {
    main_module: string;
    compatibility_date: string;
    bindings: Record<string, unknown>[];
  };
  /** The body of PUT /accounts/{id}/workers/scripts/{name}/schedules. */
  schedules: { cron: string }[];
  /** The body of POST /accounts/{id}/workers/scripts/{name}/subdomain. */
  subdomain: { enabled: boolean; previews_enabled: boolean };
  /** Custom domains: PUT /accounts/{id}/workers/domains, one call each. */
  domains: { hostname: string; service: string; zone_name?: string }[];
}

export function deployJson(config: WranglerConfig, bundle: string): DeployJson {
  const vars = config.vars ?? {};
  const emails = config.send_email ?? [];
  for (const binding of emails) {
    if (!binding.destination_address) {
      throw new Error(`send_email ${binding.name} has no destination_address`);
    }
    if (binding.destination_address !== vars.ALERT_TO) {
      throw new Error(
        `send_email ${binding.name} destination_address differs from vars.ALERT_TO`,
      );
    }
  }
  return {
    name: config.name,
    bundle,
    metadata: {
      main_module: bundle,
      compatibility_date: config.compatibility_date,
      bindings: [
        ...(config.kv_namespaces ?? []).map((kv) => ({
          type: 'kv_namespace',
          name: kv.binding,
          namespace_id: kv.id,
        })),
        ...emails.map((e) => ({
          type: 'send_email',
          name: e.name,
          destination_address: e.destination_address,
        })),
        ...Object.entries(vars).map(([name, text]) => ({
          type: 'plain_text',
          name,
          text,
        })),
      ],
    },
    schedules: (config.triggers?.crons ?? []).map((cron) => ({ cron })),
    // wrangler's defaults: workers.dev on, previews following it.
    subdomain: {
      enabled: config.workers_dev ?? true,
      previews_enabled: config.preview_urls ?? config.workers_dev ?? true,
    },
    domains: (config.routes ?? [])
      .filter((r) => r.custom_domain)
      .map((r) => ({
        hostname: r.pattern,
        service: config.name,
        zone_name: r.zone_name,
      })),
  };
}
