# Compare two agent versions

1. Run the same suite twice, once with the baseline agent and once with the candidate. Use distinct agent names to make each version easy to identify.
2. Open **Compare runs**. Choose the two snapshots in the selectors. For a single report, set the baseline to **No comparison**.
3. Filter scenarios to **Regression** and expand any row to inspect the checks, transcripts, retries, speech errors and peak turn times side by side.
4. Use **Download HTML** for a standalone report or **Print / Save PDF** for a printable copy. Include only data you can share. The exports include every scenario, even those hidden by the filter.

For results created on another machine, use **Import JSON** to open a browser or CLI run report up to 25 MB. Import the baseline first and the candidate second. Imports stay in this dialog until you close it. Suite files and comparison summaries are different formats.

## Reading the numbers

| Metric | Definition |
| --- | --- |
| Pass rate | Percentage of all scenarios that passed on their final attempt. Errors count toward the denominator. |
| Regression | An unchanged test passed in the baseline and now fails or errors. |
| Fixed | An unchanged test that previously failed or errored now passes. |
| Failure changed | The same test moved between failure and error states. |
| Latency | Completed response times on final attempts. Median and P95 use nearest rank. Missing observations appear as a dash. |
| Known cost | Sum of available agent costs in USD, including reported retry charges. Partial pricing data can understate the total. |
| WER | Word error rate for a transcribed clip. Smaller values indicate a closer match to the reference. |

Totals cover each full run. A higher pass rate can reflect added or removed tests. Check the comparable count before drawing conclusions. Use real runs for latency comparisons because demo timings are simulated.

The comparison matches scenarios by stable ID. When an ID is missing from either snapshot, it falls back to matching names. Keep IDs unchanged when renaming a test. A difference in prompts, clips, assertions, thresholds or other inputs puts a scenario in the **Changed** group, separate from regressions.

## Share results carefully

The HTML report has no JavaScript or remote dependencies. It omits audio attachments and configuration, but conversation text, errors and check labels can contain private information. JSON reports may include audio clips. Review exports before sharing. See [CLI.md](CLI.md) for generating reports or checking regressions in CI.
