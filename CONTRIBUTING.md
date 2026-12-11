# Contributing

Use Node.js 22 or newer. Fork the repository, create a branch and run `npm ci`. The installed dependencies build the portable HTML. The CLI needs only Node.

1. Add a failing test with synthetic inputs. For assertion changes include both a valid reply and a convincing incorrect one.
2. Keep the engine callable from the CLI and browser. Avoid DOM access at module initialization. Use a local server or mocked provider in tests.
3. Run `npm test`, then `npm run build`. Include the updated `index.html`. Check `git diff --check`.
4. Run `node example.mjs`. Verify the sample gets six passes, the local webhook gets eight, and comparison shows two fixes. Check narrow and wide layouts after UI changes.
5. Document compatibility, privacy and pricing consequences. Never commit tokens, customer recordings, team storage, or real transcripts.

Stable scenario IDs connect runs across renames. Preserve the ID when editing a test. Give new scenarios unique IDs. Only unchanged tests count for regression reporting.

For language improvements include the language, region, synthetic utterance, intended meaning and an explanation of the expected answer. Review the contribution with a fluent speaker when possible.
