# Failure evidence for Quality Gates

Use an explicit host policy on a trusted checkout with synthetic test accounts. The optional failure publisher runs after a live CLI run. It does not replay old reports on inspect. A PASS, an interrupted CLI run or an unselected gate produces no failure export. The legacy STUDIO_EVIDENCE_CLIENT decision hook is separate and still reports PASS or BLOCK if configured.

## Standalone

From a project with gate IDs browser and mobile, use this shell configuration. Substitute the IDs from your own YAML. Leave STUDIO_EVIDENCE_CLIENT unset for standalone operation.

```sh
export QG_EVIDENCE_TARGET=folder
export QG_EVIDENCE_DIR="$HOME/.qualitygate-exports"
export QG_EVIDENCE_GATES=browser,mobile
export QG_EVIDENCE_TYPES=report,screenshot,video
qualitygate run --jsonl
```

Each run gets a private directory named by UUID. The exporter writes media first and failure.json last. It includes the run ID, gate outcomes, durations, counts, number of findings and errors, file names, destinations, sizes and SHA-256 digests. Full raw JSON, XML, stack traces, logs, traces and filenames from the test runner remain local. Screenshots and videos can contain private pixels and audio. Use reviewed test data only. Existing storage and gate exit codes remain authoritative. Check stderr for sent, skipped, failed and byte counts. The JSONL stream remains unchanged.

## Choose the files

```yaml
schemaVersion: 1
gates:
  - id: browser
    run: PLAYWRIGHT_JSON_OUTPUT_NAME=.qualitygate/playwright/report.json pnpm exec playwright test --reporter=list,json
    report: { format: playwright-json, path: .qualitygate/playwright/report.json }
    artifacts: ['test-results/**/*.png', 'test-results/**/*.webm']
  - id: mobile
    run: mkdir -p .qualitygate/maestro && maestro test --format junit --output .qualitygate/maestro/report.xml --test-output-dir .qualitygate/maestro/media .maestro/login.yaml
    report: { format: junit, path: .qualitygate/maestro/report.xml }
    artifacts: ['.qualitygate/maestro/media/**/*.png', '.qualitygate/maestro/media/**/*.mp4']
```

- Playwright uses the existing JSON reporter and parser. Configure `use: { screenshot: 'only-on-failure', video: 'retain-on-failure' }`. If you already have reporters, add json to the reporter list in the Playwright config and omit the CLI reporter override. Avoid enabling two uploaders for the same screenshots. Only final failed or timed-out results with matching on-disk attachments are eligible. A passing retry and expected failures are excluded. Missing or malformed reports do not authorize media.
- Maestro uses the existing JUnit parser. Run one flow per gate, with a fresh dedicated output directory per flow. Configure the flow to record video with startRecording and stopRecording and save under the selected output directory. Verify the runner finalizes MP4 on failure. The publisher can only export files actually produced. JUnit selection is at gate level, so sharing one folder for several flows can include passing steps. The setup suggestion remains disabled until you opt in.
- Existing command collection enforces the artifact globs, freshness window, 50-file and 50 MiB source caps. Archive files count towards that limit. Only copied PNG, WebM and MP4 with matching signatures can be published. The exporter never loads a path directly from JSON or XML.

## Routing

| Host variable | Meaning |
| --- | --- |
| QG_EVIDENCE_GATES | Required comma-separated gate IDs. No implicit wildcard. |
| QG_EVIDENCE_TARGET | folder, r2, s3, gdrive or studio. Unset disables failure exports. |
| QG_EVIDENCE_VIDEO_TARGET | Optional override just for video. No automatic failover. |
| QG_EVIDENCE_TYPES | Any subset of report,screenshot,video. All three by default. |
| QG_EVIDENCE_MAX_FILES | Per run, including the summary. Default 20, range 1–100. |
| QG_EVIDENCE_MAX_BYTES | Combined output budget. Default 52428800, maximum 104857600. Very small limits can omit the report. |
| QG_EVIDENCE_DIR | Absolute folder for the folder sink. Use a trusted path outside the project. |
| QG_EVIDENCE_STORAGE | Trusted absolute path to the shared storage/index.mjs entry for r2, s3 or gdrive. |
| STUDIO_EVIDENCE_CLIENT | Absolute Vault client.mjs path for studio. Requires Studio in Real mode. |

For direct cloud writes use the standalone studio-integrations package or a trusted compatible storage module. Supply provider credentials through your private environment. Test commands inherit the host environment, so do not expose cloud credentials to untrusted branches. Prefer a local export for those runs. For R2 the storage module expects R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY with bucket-scoped permissions.

```sh
export QG_EVIDENCE_TARGET=r2
export QG_EVIDENCE_STORAGE="$PWD/node_modules/@nikolai-tatianenko/studio-integrations/storage/index.mjs"
export QG_EVIDENCE_GATES=browser,mobile
qualitygate run
```

The binary provider writes evidence/failed/quality-gates/RUN_ID/. Direct storage exports are not indexed in the Studio gallery. Configure expiration on the storage account. For split delivery set QG_EVIDENCE_TARGET=studio and QG_EVIDENCE_VIDEO_TARGET=r2 with both SDK paths configured. Studio receives JSON and PNG up to 5 MiB each. Without an override it cannot accept videos and reports those writes as failed. The direct storage path uses the run ID in the JSON report. Pending Studio uploads count as unconfirmed.

## Extend

Implement FailureSink.write(runId, file) for a new destination and call publishFailures(run, sink, policy) from the host. A parser can implement failedAttachments to select existing artifact paths or return 'gate' when the report only supports gate-level attribution. Report data and repository YAML cannot pick an executable SDK or change the host destination. Tests cover the CLI hook, isolated filesystem, mixed routing, parser selection, links, limits and unavailable providers.
