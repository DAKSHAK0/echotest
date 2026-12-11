# Compare two agent versions

1. Run the same suite twice, once with the baseline agent and once with the candidate. Use distinct agent names to make each version easy to identify. Keep the number of repeats and the retry policy consistent.
2. Open **Compare runs** and select the two snapshots. For a single report, set the baseline to **No comparison**.
3. Check baseline coverage, then filter to **Regression**. Expand a row to inspect checks, transcripts, repeats, retries, speech errors and peak turn times side by side.
4. Use **Download HTML** for a standalone report or **Print / Save PDF** for a printable copy. These exports include every scenario, even those hidden by the filter.

For results created on another machine, use **Import JSON** to open a browser or CLI run report up to 25 MB. Import the baseline first and the candidate second. The reader accepts reports with `schemaVersion: 2` and older reports without a version field. Suite files, review files and comparison summaries are separate formats.

## How strict comparisons work

The comparison matches scenarios by stable ID. When an ID is missing from either snapshot, it falls back to matching names. Keep IDs unchanged when renaming a test. A difference in prompts, clips, assertions, thresholds or other test inputs puts a scenario in the **Changed** group. Expand the row to see the changed field names.

**Baseline coverage** is the fraction of baseline tests present with unchanged inputs. Adding tests leaves coverage intact. Editing one test and removing another from a ten-test suite drops coverage to 80%, even if the new suite adds two replacements. The JSON comparison exposes `coverage` from 0 to 1 and `complete` for full coverage. The UI expresses this as a percentage. A CLI quality gate can reject incomplete comparisons.

A regression occurs when an unchanged passing scenario becomes failed, flaky or errored. A fix occurs when any of those states becomes a pass. Movement among the three unsuccessful states is shown as **Failure changed**. Totals cover each full run, so an increased pass rate can reflect a different selection of tests.

## Reading the numbers

| Metric | Definition |
| --- | --- |
| Pass rate | Percentage of all scenarios with aggregate status Passed. Each scenario counts once. |
| Flaky | An initially unsuccessful attempt recovered on retry, or scheduled repeats gave mixed successful and unsuccessful results. |
| First try | Percentage of scheduled samples that passed before retries. Legacy samples with an unknown first status are excluded from this metric. |
| 95% interval | Wilson score interval for first-try success. Small samples yield broad intervals. Results across different scenarios or correlated reruns are descriptive and should be interpreted cautiously. |
| Failure types | Number of attempts that failed each check category. An attempt can fail multiple categories. Repeated failures within one category count once per attempt. |
| Turn latency | Every recorded response time from all repeats and retries. Median and P95 use nearest rank. Missing observations appear as a dash. |
| Known cost | Sum of available scenario costs in USD. Each total already includes reported retry and repeat charges. Partial pricing data can understate the total. |
| WER | Word error rate for a transcribed clip. Smaller values indicate a closer match to the reference. |

For example, if two scheduled samples pass immediately and a third passes only after one retry, the result is flaky. First-try success is 66.67% across three samples. Latency and cost include all four attempts. Each scenario shows its representative transcript and a compact list of sample outcomes when repeated. Demo timings are simulated.

## Human review and sharing

Expand a candidate row to mark the agent's answer **Correct**, **Incorrect** or **Uncertain**. Add a short evidence note. Human ratings do not change automated scores or the quality gate. **Export reviews** downloads the selected candidate's annotated rows with the agent, date, scenario IDs, names, statuses, verdicts and notes. HTML and PDF include these annotations next to their scenarios. Switching the candidate preserves notes for each run while the window remains open. Closing it discards imports and notes, so export before closing.

Standalone HTML has no JavaScript or remote dependencies. It omits audio attachments and configuration, but conversation text, errors, verdicts, notes and check labels can contain private information. JSON run reports may include audio clips. Review exports before sharing. See [CLI.md](CLI.md) for generating reports and checking regressions in CI.
