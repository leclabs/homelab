# 0010. Every leclabs project is built on one app stack

Decided 2026-12-04, amended 2026-12-05.

Every project, the public sites included, is scaffolded the same way and
builds for web, desktop and iOS. shotforge-studio is the reference it is
generalized from; the LEX project "Scaffold new projects" builds the scaffold.

| Layer        | Choice                                                                                                                                                           |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace    | pnpm, `apps/*` and `packages/*`                                                                                                                                  |
| UI           | React, Vite, a shadcn package (Radix, Tailwind)                                                                                                                  |
| Routing      | React Router framework mode, `ssr: false` with a `prerender` list: public routes are static HTML that hydrates, the rest is client-side, the output fully static |
| Desktop, iOS | Tauri 2 over the same build output; iOS delivered to lex's own devices                                                                                           |
| Web          | Cloudflare Workers with static assets, SPA fallback                                                                                                              |
| Data         | TanStack DB collections over PowerSync's local SQLite, synced with a self-hosted PowerSync Service and the app's PostgreSQL                                      |
| Sign-in      | authentik over OIDC (0003); PowerSync and the api verify authentik's JWTs                                                                                        |
| Agents       | an MCP server per app over the same domain functions, authorized by authentik                                                                                    |

## Data layer

| Package           | Holds                                                                                                                                                                    | Imports                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `packages/domain` | domain types as zod schemas, pure rules (`completeIssue(issue, actor)`)                                                                                                  | nothing from infrastructure    |
| `packages/data`   | the PowerSync schema; collections mapping rows to domain types (`schema` + `deserializationSchema`, `onDeserializationError`); the connector; domain hooks; undo history | domain, TanStack DB, PowerSync |
| `apps/app`        | UI and routes                                                                                                                                                            | domain, data's hooks           |
| `apps/api`        | the upload endpoint and the MCP server                                                                                                                                   | domain                         |

- Components import domain hooks only; `packages/data` is the one place TanStack
  DB and PowerSync appear.
- A command runs a pure domain rule and writes the result through a collection:
  optimistic, persisted to SQLite, queued for upload, rolled back on rejection.
- The api is the authority: it applies each uploaded change to PostgreSQL in a
  transaction only after re-checking it with the same domain rules, since
  PowerSync uploads row changes, not the command that made them.
- PowerSync Service runs per app in the homelab beside its PostgreSQL.
- Undo and redo roll forward: each command records the fields it changed,
  before and after; undo is a new command writing the before values, redo one
  writing the after values, synced like any other write. A field another write
  has changed since is left as it is.
- Collaborative text editing is out of scope.

Why: every app feels like a local-first application, never a website; one
scaffold beats retrofitting a stack per project, and a data layer chosen at the
start costs nothing next to retrofitting one. TanStack DB gives Linear's way of
working (normalized records, live queries with joins, optimistic transactions)
and PowerSync the durable offline upload queue and server-authoritative sync;
both are widely used and Apache-2.0. Domain values are immutable and the rules
pure, so the same functions run in the client, the api and the MCP server.

Not taken: stratasync, the closest copy of Linear's engine (live MobX models, a
`lastSyncId` log), for its single maintainer. Zero rejects writes while offline.

Open risk: OPFS and IndexedDB in iOS's WKWebView can be evicted. The first app
proves durability; the fallback is PowerSync's native SQLite for Tauri behind
the same collections.

Sources: [TanStack DB PowerSync collection](https://tanstack.com/db/latest/docs/collections/powersync-collection),
[PowerSync Service](https://github.com/powersync-ja/powersync-service),
[Zero offline](https://zero.rocicorp.dev/docs/offline),
[React Router pre-rendering](https://reactrouter.com/how-to/pre-rendering),
[Tauri 2](https://v2.tauri.app/).
