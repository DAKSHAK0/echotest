# Industry packs and synthetic customers

Choose **Studio → Industry packs**. Select a sector, review its three English examples, deselect irrelevant cases and add the rest. Use Scenarios to adapt the exact phrases and latency limits to your own service. The eight sectors cover healthcare, banking, e-commerce, real estate, restaurants, education, HVAC and plumbing, and travel. These examples do not certify regulatory compliance. A phrase check can fail on a valid paraphrase.

**Synthetic customers** draws 1–500 distinct profiles without replacement from a grid of 1,296 combinations. Reuse the same seed, size and version to reproduce the same order. English, Hindi and Hinglish templates cover refunds, appointments and human escalation. Mood, experience and politeness change the request. Speed changes spacing and punctuation. Patience sets a one- or four-second deadline. Complex cases include a follow-up. This is a text simulation. Use Voice stress for acoustic speed changes.

1. Set the number of people and seed. **Generate cohort** prepares the sample without contacting a service. Inspect the exported JSON before running. **Add first 5 to suite** copies up to five examples to the regular editor for detailed inspection.
2. Set a turn cap between 1 and 1,000. Each run regenerates the cohort from your inputs, starts at the first customer and stops before a scenario would exceed the cap. Every customer starts a new conversation. Retries and repeats are disabled. A connected endpoint may perform actions and bill for requests.
3. Choose a grouping to inspect passes, request errors and the 95th percentile of completed turn times in milliseconds. Errors stay in the denominator. Results cover the tested prefix of the sample. A small subgroup is weak evidence. Demo responses and latency are synthetic.
4. **Export JSON** includes the profiles, scenarios and completed result statuses and times. Responses and credentials are omitted. Results clear on regeneration or close.
