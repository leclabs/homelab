# 0003. authentik is the identity provider at oidc.leclabs.ai

Decided 2026-12-03, amended 2026-12-04.

- Every leclabs app signs in through authentik over OIDC: users, groups,
  invitations and claims live there, and one session covers every app on
  every domain.
- An app with no login of its own sits behind Cloudflare Access, with
  authentik as Access's identity provider. authentik's proxy outpost is not
  used, so the worker has no Docker socket.
- Machines reach leclabs APIs and MCP servers with authentik-issued OAuth
  tokens (client credentials, scopes, audiences).
- Lex signs in with a passkey; enrolment is by invitation.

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
