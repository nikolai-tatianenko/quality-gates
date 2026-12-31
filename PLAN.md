# Quality Gates production plan

## Production checklist · 31 Dec 2026

Working branch `features/dec31` from `main@1e4de1c800`. Integrated reviews [#20](https://github.com/nikolai-tatianenko/quality-gates/pull/20), [#21](https://github.com/nikolai-tatianenko/quality-gates/pull/21).

Use `[web]` for work that can finish in the cloud and `[local]` for work requiring a specific machine or device. `[owner]` marks a decision or account step. Model tiers are `[model:small]` for mechanical checks, `[model:working]` for implementation, `[model:frontier]` for design or high-risk review and `[model:none]` for a person.

### P0 · Release blockers

- [ ] [web] [model:frontier] Verify the #21 combined dependency update against the source build, including desktop Cargo.lock. Check PASS/BLOCK consistency across CLI, hooks, dashboard and MCP.
- [ ] [web] [model:working] Review major-version compatibility and peer warnings after the dependency update. Run the full build with approved lifecycle scripts.
- [ ] [web] [model:working] Run pnpm check, packaging and browser tests. Verify PHP fixtures, SonarQube integration and extension error handling without production writes.
- [ ] [local] [model:working] Verify desktop on Windows, live editor sessions and local Ollama or vLLM on supported hardware.

### Release decision

- [ ] [web] [model:small] Record the tested SHA, exact commands, failures, skipped cases and a rollback target. Attach proof for each required platform.
- [ ] [web] [model:none] [owner] Approve package publication, desktop signing and the extension listing independently.

Keep deployment, publication and real-data operations separate from these checks.

[Detailed scope and verification](TODO.md)

