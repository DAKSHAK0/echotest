# Team workspace

Use this optional Node.js 22+ server for a small, trusted group. Everyone connects to a single local process. Only snapshots you explicitly share and discussion notes go to the team server. The regular app, agent settings, browser history and AI credentials stay separate from team storage.

## Start a session

Run the following from the extracted project or repository.

```sh
node team-server.mjs Alice Bob
```

1. Keep the terminal private. It displays a random personal token for each named member. Send each member only their own token over a private channel.
2. Open [the team app](http://127.0.0.1:3211/). Select **Team** and enter your token. The token lives in the dialog until you close it or sign out.
3. Choose your current suite or an existing run, give the snapshot a title and select **Share with team**. Run tests first to populate the report picker. Shared snapshots may include complete prompts, reference answers, recordings and transcripts. Review them before sharing.
4. A teammate can **Refresh**, open **Discussion** and leave a named note. **Load suite** replaces their local scenarios after confirmation. **Import report** adds a copy to their local run history. Neither action starts an agent run.
5. To revise a suite, load it, edit locally, reopen Team and review the latest revision before selecting **Update from local suite**. Reports are immutable. To share a new result, create another snapshot.

There is no automatic merge. A change since your last refresh triggers a conflict instead of overwriting the other member's update. Notes are retained across suite updates and show which revision they refer to. If a conflict occurs, refresh, review and submit again. To preserve two alternatives, share a new snapshot under a different title.

## Access from another machine

The server listens only on 127.0.0.1. Teammates with SSH access to that machine can forward its port through their own encrypted SSH session.

```sh
ssh -N -L 3211:127.0.0.1:3211 user@team-host
```

Each teammate then opens http://127.0.0.1:3211/ in a separate browser profile on their own device. Separate profiles prevent teammates on one computer from accidentally sharing local history. Keep the server off the public internet. GitHub Pages alone cannot host this API.

## Persistence and limits

- Stop with Ctrl+C. Starting again generates new tokens. Use the same member names to retain authorship. A member's name determines their identity, so avoid reassigning names to other people.
- To provide stable tokens, inject `ECHOTEST_MEMBERS` from a secret manager as a JSON object mapping names to distinct random 32–256 character tokens. Use letters, digits, underscores, hyphens or dots. For instance, generate a token with `openssl rand -hex 32`. When this variable is set, the server ignores command-line names and prints no tokens.
- `PORT` changes the listening port. `ECHOTEST_TEAM_DIR` changes the data directory, which defaults to `.echotest-team/` in the working directory. Run only one server process per directory. Back up `workspace.json` privately. Storage is plaintext. Keep this directory outside static web roots and Git.
- For compatibility, all members start as editors unless roles are configured. The member who created an item keeps ownership when someone else updates it. Deletion cannot retract local copies.
- The server accepts up to 8 MiB per request, 100 shared items, 100 notes per item and 32 MiB total. Delete old snapshots to reclaim space. Only the latest suite contents are stored for each item.

## Roles and private snapshots

For example, to give Alice administrative access and Bob review rights, start the server with the following command in Bash.

```sh
ECHOTEST_ROLES='{"Alice":"admin","Bob":"reviewer"}' node team-server.mjs Alice Bob Chris
```

With any roles configured, unlisted members such as Chris receive viewer access. Restart the server to change permissions.

| Role     | Permissions                                                                 |
| -------- | --------------------------------------------------------------------------- |
| viewer   | Read, load and import shared items                                          |
| reviewer | Viewer access plus discussion notes                                         |
| editor   | Reviewer access plus publication, suite updates and deletion of owned items |
| admin    | Editor access plus deletion of other members’ shared items                  |

Select **Private snapshot** before sharing to restrict an item to its owner, including notes. The team API hides private items from everyone else, including admins. This setting cannot be changed after creation. The server operator can still read the plaintext data file and reassign tokens. Only use this feature on a server you trust.

## Browser recovery

Every browser profile keeps its own IndexedDB workspace. The five previous suite revisions can include prompts and audio clips. Clear backups as well as current data and run history when removing sensitive content. Backups omit run history. Restoring a suite preserves the current history.

Tabs notify each other after a successful save. Separate scenario edits merge by stable ID, falling back to the scenario name for legacy tests. Changes to the same scenario raise a conflict. Export local changes before reloading if you need to resolve a conflict. Clearing history removes only runs visible to the clearing tab. Browser storage limits still apply, and quota failures leave the last committed workspace intact.
