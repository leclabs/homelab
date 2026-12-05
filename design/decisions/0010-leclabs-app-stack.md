# 0010. Every leclabs project is built on one app stack

Decided 2026-12-04.

Every project, the public sites included, is scaffolded the same way and
builds for web, desktop and iOS. shotforge-studio is the reference it is
generalized from; the LEX project "Scaffold new projects" builds the scaffold.

| Layer        | Choice                                                                                                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workspace    | pnpm, `apps/*` and `packages/*`                                                                                                                                                                                                                        |
| UI           | React, Vite, a shadcn package (Radix, Tailwind)                                                                                                                                                                                                        |
| Routing      | React Router framework mode, `ssr: false` with a `prerender` list: public routes are static HTML that hydrates, the rest is client-side, the output fully static                                                                                       |
| Desktop, iOS | Tauri 2 over the same build output; iOS delivered to lex's own devices                                                                                                                                                                                 |
| Web          | Cloudflare Workers with static assets, SPA fallback                                                                                                                                                                                                    |
| Data         | stratasync: Linear's sync model. Domain entities in a client identity map (MobX), a durable outbox for offline writes, a server-ordered `lastSyncId` log; `@stratasync/server` per app (Fastify, Drizzle, PostgreSQL, Redis), verifying authentik JWTs |
| Sign-in      | authentik over OIDC (0003)                                                                                                                                                                                                                             |
| Agents       | an MCP server per app, authorized by authentik                                                                                                                                                                                                         |

Why: every app feels like a local-first application, never a website; one
scaffold beats retrofitting a stack per project, and a sync model chosen at the
start costs nothing next to retrofitting one.

stratasync over more adopted engines: Zero rejects writes while offline;
PowerSync, LiveStore and InstantDB sync rows or plain objects, so the entity
graph would be hand-built on them; WatermelonDB leaves the server half to the
app. stratasync's single maintainer is managed with exact version pins, its
conformance suite run in each app's CI, and its MIT licence as the right to
fork. InstantDB is the fallback.

Sources: [stratasync](https://github.com/mblode/stratasync),
[Zero offline](https://zero.rocicorp.dev/docs/offline),
[React Router pre-rendering](https://reactrouter.com/how-to/pre-rendering),
[Tauri 2](https://v2.tauri.app/).
