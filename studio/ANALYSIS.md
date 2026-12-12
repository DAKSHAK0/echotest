# Model and cost analysis

## Compare candidate models

1. Configure an OpenAI-compatible chat endpoint and a **text-only** suite. Use staging agents with external actions disabled. If any scenario uses reference judging, configure the separate judge too.
2. Open **Model leaderboard** → **Benchmark multiple models**. Enter two to eight model IDs accepted by that same endpoint, one per line. Optionally append input and output prices in USD per million tokens. The following IDs and prices are illustrative.

```text
model-a, 0.50, 2.00
model-b, 1.25, 3.50
```

3. Click **Run benchmark** and review the request ceiling. Starting a benchmark may incur charges. Repetitions and retries send additional requests. Each model receives the same snapshot of the active suite, in order. Stopping retains completed model runs.
4. Select **Pass rate**, **Lowest P95 latency** or **Lowest suite cost**. Pass rate is the percentage of fully passing scenarios. Inspect flaky outcomes, failed requests and first-try results before selecting a model. Transport errors can leave few recorded latencies.

The reference selector filters saved runs, including webhook runs. A ranked comparison requires the same tests, inputs, simulation mode and repetition counts. Explicitly conflicting benchmark retry policies are excluded. Historical runs may lack retry settings or precise model metadata. Use a single benchmark to control those variables. A dash indicates insufficient data. Prices entered for an individual model apply only to its benchmark run. Explicit provider cost takes precedence over calculated token charges.

## Project cost and check budget

Choose a reference run and enter expected monthly conversations, a budget in USD, and a minimum acceptable pass percentage. The estimator uses the same mixture of scenarios and repeats as that run.

- **Cost per success** divides the full observed agent spend, including retries and unsuccessful scenarios, by scheduled conversations that eventually succeeded. A retry recovery still counts as flaky for reliability.
- **Monthly projection** multiplies the observed spend per scheduled conversation by monthly volume. A warning appears when the estimate exceeds the selected budget. Alerts are local to this screen.
- **Token usage** sums reported prompt and completion counts across attempts. A hypothetical prompt reduction shows avoided input tokens only with complete measurements. Prompt suggestions flag duplicated, long or multi-turn inputs and retry traffic. Review these manually and retest behavior after edits.
- **Model comparison** favors the lowest cost per success among eligible, fully priced runs meeting the threshold without errors or flaky results. Missing cost observations suppress projections. Older aggregate totals can omit unknown charges. Excluded costs include separate judge usage, hosting and any unreported provider charges.

The first-try Wilson interval describes observed test reliability. It does not measure uncertainty in prices or future traffic. Treat projections from small samples as exploratory.

## Inspect timing with OpenTelemetry

Open **Trace waterfall** and select a run created using a live endpoint. Each recorded client turn or judge request is a span. Expand it to inspect elapsed time and available usage metadata. The highlighted longest leaf is a starting point for investigation, not proof of a critical path. Parallel intervals can overlap.

**Export OTLP JSON** writes a trace with generated identifiers and a root spanning the observed request window. No prompt, reply, bearer token or audio attachment is added. Local timestamps have millisecond precision. Older runs or demos without timing records cannot supply real timestamps.

**Import OTLP JSON** reads an OpenTelemetry JSON export containing `resourceSpans`, `scopeSpans` and `spans`. The local viewer accepts files up to 25 MB and 50,000 spans. Select a trace to inspect parent and child spans and supported provider attributes. Request timings alone cannot separate inference, transcription, speech synthesis and network overhead. Instrument these stages in the provider or gateway and import the resulting spans. Review trace files for sensitive metadata before sharing.
