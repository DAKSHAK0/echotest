# Security

Use the latest 2.x release. Prefer private vulnerability reporting through the repository Security tab when available. Otherwise open a public issue asking for a private contact channel without disclosing sensitive details. Never include secrets, private URLs, recordings or customer messages.

## Operating safely

- Review imported suites, endpoint addresses and retry counts. Use a sandbox agent without real-world side effects. An imported reference can cause an extra request when AI is enabled.
- Agent, transcription and judge providers may receive different data. Review their retention policies. Use separate limited credentials. The demo requires none.
- Run sensitive evaluations from a trusted local checkout. The browser keeps test data on the current origin. Other scripts on that origin can read local storage. Shared computers need separate profiles.
- Reports may expose raw messages, agent errors and recordings. Treat HTML exports as private. Restrict CI artifact access. Never run secret-backed evaluations against an unreviewed branch.
- Team snapshots persist in plaintext. Use a dedicated protected directory. Keep the team service on loopback. Rotate session tokens after suspected disclosure. See TEAM.md.
- Model grading can be wrong or influenced by conversation text. Require independent verification for consequential decisions.
