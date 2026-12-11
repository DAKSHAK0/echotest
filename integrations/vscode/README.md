# EchoTest Local for VS Code

Optional source extension for local VS Code Desktop 1.85+ and Node.js 22+ on PATH. No Marketplace installation, API key or network connection is required.

1. Review the extension and project code. Use a trusted EchoTest checkout with its dependencies installed for YAML support.
2. From the checkout root, launch an Extension Development Host with `code --extensionDevelopmentPath="$PWD/integrations/vscode" .` in Bash. In PowerShell use `code --extensionDevelopmentPath="$PWD/integrations/vscode" .` as well. You can also copy this directory into your VS Code extensions directory as `dakshak0.echotest-local-0.1.0`, then restart VS Code.
3. Open and focus the saved `suite.json` file. In the Command Palette choose **EchoTest: Run Active Suite Offline**. Select a new JSON output file, review the command details and confirm. The sample includes two intentional failures. The resulting report opens in the editor.
4. Focus a saved JSON run report for the remaining commands.

| Command | Effect |
| --- | --- |
| Check Active Report Against Strict Gate | Runs `gate --strict` and opens the results in an unsaved JSON editor. |
| Compare Active Report with Baseline | Select a baseline in the same workspace folder. The active report is the candidate. |
| Export Active Report as HTML | Writes a new HTML file and opens its source in the editor. |

The extension runs the workspace's `cli.mjs` or falls back to `node_modules/echotest/cli.mjs` within the same project. Inspect that path and any imported code before confirming. It uses direct process arguments, requires trust and a fresh confirmation for every run, and never installs packages. Web, remote and virtual workspaces are unsupported. The extension has no automatic tasks or live-agent command. Keep reports outside version control. Operations are cancellable, with a two-minute timeout and an 8 MiB stdout limit.
