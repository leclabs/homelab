# 0009. Work is tracked in Linear: a team per business, repositories as labels

Decided 2026-12-03.

- The workspace `leclabs` has two teams: LecLabs (`LEX`, leclabs' core work)
  and Wall2Wall (`WAL`, the Wall2Wall product).
- A team's repositories are its multi-select label group `repo`, one label per
  code repository; the Obsidian vaults carry none.
- A project is a deliverable with an end; its issues touch any repository.
- A branch or PR naming an issue's identifier links to it (Linear's GitHub
  integration).
- The workspace is on Free (unlimited members, 2 teams, 250 issues); a paid
  plan bills each unsuspended member.
- Agents reach Linear through its remote MCP server, from omp.

Why: a team is people with a shared workflow, not a repository; two teams fit
Free, and Basic removes the issue cap.

Not taken: self-hosted Plane. Community Edition has no OIDC and no OAuth apps;
Commercial Edition's OIDC needs Pro.

Sources: [Linear pricing](https://linear.app/pricing),
[Plane MCP self-host](https://developers.plane.so/dev-tools/mcp-server-self-host).
