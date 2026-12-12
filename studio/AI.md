# Replay and failure diagnosis

## Recover a regression from a conversation

1. Select a conversation from the current run, paste one message per line, import a JSON transcript or use a simulator export. Pasted lines without speaker labels count as customer turns. For example:

   ```text
   Customer: Can I visit on Sunday?
   Agent: Sure, we're open every Sunday.
   ```

   Equivalent JSON uses `[{"role":"user","content":"Can I visit on Sunday?"},{"role":"assistant","content":"Sure, we're open every Sunday."}]`. An object with a `messages` array also works.

2. Choose **Mask & draft**. Inspect the masked text locally before sharing. The filter can miss names, addresses and other personal details. Replace these yourself. For an optional single-turn audio test, use a consented clip up to 1 MB with an accurate text transcript. Audio remains unmasked. The generated word error threshold defaults to 0.2. Change it to match the language and recording conditions.
3. **Extract with AI** optionally sends the masked transcript to the configured reviewer. It drafts expected and forbidden phrases. Model output cannot choose credentials, attach audio or change the original customer turns.
4. Edit the JSON draft. Local conversion proposes the last recorded reply as an exact check. If it was wrong, replace it. For a shop that closes on Sundays, a corrected assertion could be `"assertions": [{"type":"intent","value":"closed","day":"Sunday"}]`. Without a recorded reply, add a phrase or assertion yourself.
5. Review the data and expected behavior. **Replay once** sends only customer turns to the chosen agent and builds fresh replies. The audio mode requires a webhook. **Add to scenarios** keeps the approved case for future runs. The original recording and responses do not certify the new test's correctness.

## Investigate a failure

Open a run with failed checks. Local diagnosis groups checks by failure type and shows the underlying evidence. **Ask AI reviewer** optionally sends the failed check labels and masked transcript for an explanation and draft prompt addition. Reviewers can make mistakes. Timing, transcription or connection problems often need a change outside the prompt.

To compare prompts, configure a trusted chat completions agent with real actions disabled. Paste the existing staging system prompt in the first box, review or rewrite the candidate in the second, and inspect the line changes. A blank baseline sends no system message.

**Test both prompts** asks for confirmation before sending the original customer messages and each system prompt to the selected chat endpoint. Each version starts fresh and runs once. Reference checks also call the reviewer. These requests may incur charges. The trial never deploys changes or edits the connected agent's settings. Inspect both responses and failed checks before saving. **Save both runs** stores the conversation results in history. Prompt fields themselves are omitted, though an agent could quote them. Preserve the approved prompt separately in your own version control. A single improvement may reflect model variability.

After a passing candidate trial, **Apply for this session** asks for confirmation. Subsequent chat evaluations in this tab send the candidate as a system message. Reload or save Agent settings to clear it. No changes are deployed to the provider.
