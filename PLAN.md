# Project roadmap

## Shipped through 2.1

The dashboard and CLI share one scenario format and evaluator. Users can test a staging endpoint, compare versions, grade answers against a reference, exercise voice interactions and share snapshots with a trusted team. The offline sample stays usable without credentials.

The 2.1 release adds quality gates, repeats, cross-tab recovery, provider connectors and an optional PostgreSQL queue. See [release notes](CHANGELOG.md).

## Next validation milestones

1. **Speech benchmark.** Recruit consenting speakers for each supported language, document recording conditions and review transcripts. Publish per-language accuracy and latency with sample counts. Synthetic microphone checks cannot establish accent coverage.
2. **Judge calibration.** Have independent reviewers label paraphrases, negation, mixed languages and unsupported claims. Compare model decisions against human agreement before recommending thresholds.
3. **Integration coverage.** Test the five optional SDK connectors with sandbox accounts. Verify interruptions and reconnect behavior against staging endpoints.
4. **Scale.** Measure large-suite IndexedDB storage, quota recovery and team snapshot retention before increasing default limits.
