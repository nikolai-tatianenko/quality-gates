# Quality Gates production plan

## Failure evidence · [host policy and setup](docs/FAILURE_EVIDENCE.md)

- [x] [web] [model:working] Extend the EvidencePublisher plugin with opt-in failure reports, Playwright JSON attachments and Maestro JUnit gate media. Keep local results, JSONL and exit codes independent of the destination.
- [x] [web] [model:working] Standalone CLI with Chromium failure and synthetic mobile fixture. Verify PNG, WebM, MP4 and summary in a folder and Miniflare R2. Confirm no PASS export and unavailable sink behavior.
- [ ] [local] [model:working] Run an actual Maestro flow on a simulator or device. Verify failure video finalization and compare file digests against private cloud storage. Confirm Studio plus direct video routing on both Macs.

## Evidence Vault · Studio Brain #75

- [x] [web] [model:working] Reusable EvidencePublisher contract in packages/plugins/evidence. CLI owns host selection and stderr only. Keep new providers independent of project YAML, product UIs and raw logs.

- [x] [web] [model:working] Opt-in CLI run hook through the Studio SDK. Keep the filesystem report, decision, exit code and stdout contract. The independent decision hook sends PASS/BLOCK with source metadata. Adapter test passed in isolation.
- [ ] [local] [model:working] work.dot on both Macs — follow Studio Brain docs/evidence-vault.md. Set STUDIO_EVIDENCE_CLIENT to the absolute trusted Studio packages/studio-runtime/vault/client.mjs path. Run the project gate with and without the hook on the same clean revision. Check JSONL and exit codes, confirm the receipt on the other Mac, repeat offline. Record run IDs, host aliases and SHA. Never publish raw output or credentials.
- [ ] [local] [model:working] Run pnpm check and exercise the packaged CLI in this checkout.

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

