# 0003. authentik is the identity provider at oidc.leclabs.ai

Decided 2026-12-03, amended 2026-12-05.

- Every leclabs app signs in through authentik over OIDC: users, groups,
  invitations and claims live there, and one session covers every app on
  every domain.
- Each app registers its own OIDC client as a blueprint in `stacks/auth/blueprints/`,
  its client secret in SOPS; authentik's configuration lives in git, not in its
  admin UI.
- An app with no login of its own sits behind Cloudflare Access, with
  authentik as Access's identity provider; Zero Trust is enabled when the first
  such app arrives. authentik's proxy outpost is not used, so the worker has no
  Docker socket.
- Machines reach leclabs APIs and MCP servers with authentik-issued OAuth
  tokens (client credentials, scopes, audiences).
- Sign-in offers the passkey first; a password sign-in still asks for the
  passkey once the user has one. Enrolment is by invitation; the login page
  links no sign-up.
- Recovery is from the stack host: `ak create_recovery_key` makes a one-use
  sign-in link, needing no mail.

Why: an experiment gets sign-in, users and groups by registering a client
instead of building its own; giving a client or a cohort access is an
invitation and a group. Cloudflare Access alone gates a URL but hands the app
only an email in a vendor header.

Known gap: authentik implements no OAuth dynamic client registration, which
the MCP specification of 2026-07-28 deprecates in favour of client ID metadata
documents. Keycloak is the fallback if an MCP authorization server needs it
first.

Sources: [MCP identity provider support](https://zuplo.com/learn/mcp/compatibility/identity-providers),
[Access with a generic OIDC provider](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/generic-oidc/).
