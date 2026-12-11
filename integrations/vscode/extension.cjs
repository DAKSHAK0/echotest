const vscode = require("vscode");
const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");

function assertTrusted() {
  if (
    !vscode.workspace.isTrusted ||
    vscode.env.remoteName ||
    vscode.env.uiKind !== vscode.UIKind.Desktop
  )
    throw Error("Use a trusted local folder in VS Code Desktop.");
}

async function localFile(root, file) {
  if (file.scheme !== "file") throw Error("Select a local file.");
  const resolved = await fs.realpath(file.fsPath);
  const rel = path.relative(root, resolved);
  if (
    path.isAbsolute(rel) ||
    rel.split(path.sep)[0] === ".." ||
    !(await fs.stat(resolved)).isFile()
  )
    throw Error("Select a file within the active project.");
  return resolved;
}

async function findCli(root) {
  for (const name of ["cli.mjs", "node_modules/echotest/cli.mjs"]) {
    const candidate = vscode.Uri.file(path.join(root, name));
    try {
      return await localFile(root, candidate);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
  }
  throw Error(
    "Open the EchoTest checkout or a project with EchoTest installed locally.",
  );
}

async function run(action) {
  assertTrusted();
  const doc = vscode.window.activeTextEditor?.document;
  const folder = doc && vscode.workspace.getWorkspaceFolder(doc.uri);
  if (!folder || doc.isDirty || folder.uri.scheme !== "file")
    throw Error("Save and focus a file inside the workspace first.");
  const root = await fs.realpath(folder.uri.fsPath);
  const file = await localFile(root, doc.uri);
  const cli = await findCli(root);
  const demo = action === "demo";
  if (!(demo ? /\.(json|ya?ml)$/i : /\.json$/i).test(file))
    throw Error(
      demo ? "Choose a JSON or YAML suite." : "Choose a JSON run report.",
    );
  const args = demo ? ["run", file, "--demo"] : [action, file];
  if (action === "gate") args.push("--strict");
  if (action === "compare") {
    const selected = await vscode.window.showOpenDialog({
      canSelectMany: false,
      defaultUri: folder.uri,
      filters: { Baseline: ["json"] },
      openLabel: "Select baseline",
    });
    if (!selected?.length) return;
    args.splice(1, 0, await localFile(root, selected[0]));
  }
  let out;
  if (demo || action === "report") {
    const selected = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(
        path.join(root, demo ? "demo-run.json" : "report.html"),
      ),
      saveLabel: "Choose new output file",
    });
    if (!selected) return;
    if (
      selected.scheme !== "file" ||
      !selected.fsPath.endsWith(demo ? ".json" : ".html")
    )
      throw Error("Use a new local file with the expected extension.");
    out = selected.fsPath;
    args.push("--out", out);
  }
  const confirmed = await vscode.window.showWarningMessage(
    "Run this project's EchoTest code?",
    {
      modal: true,
      detail:
        "Only run a checkout you trust. Reports can contain private conversations.\n\n" +
        [cli, ...args].join("\n"),
    },
    "Run EchoTest",
  );
  if (confirmed !== "Run EchoTest") return;
  assertTrusted();
  const env = {};
  for (const name of [
    "PATH",
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "TMPDIR",
    "LANG",
  ])
    if (process.env[name]) env[name] = process.env[name];
  const result = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "EchoTest",
      cancellable: true,
    },
    (_, token) =>
      new Promise((resolve, reject) => {
        const child = execFile(
          "node",
          [cli, ...args],
          {
            cwd: root,
            env,
            shell: false,
            timeout: 120000,
            maxBuffer: 8 * 1024 * 1024,
          },
          (err, stdout, stderr) => {
            stop.dispose();
            if (token.isCancellationRequested) return resolve(null);
            if (err && err.code !== 1)
              return reject(Error((stderr || err.message).slice(0, 500)));
            resolve({ failed: !!err, stdout });
          },
        );
        const stop = token.onCancellationRequested(() => child.kill());
      }),
  );
  if (!result) return;
  if (result.failed)
    vscWarning("EchoTest detected failed checks or a regression.");
  const page = out
    ? await vscode.workspace.openTextDocument(vscode.Uri.file(out))
    : await vscode.workspace.openTextDocument({
        language: "json",
        content: result.stdout,
      });
  await vscode.window.showTextDocument(page);
}

function vscWarning(message) {
  void vscode.window.showWarningMessage(message);
}

exports.activate = function (context) {
  for (const action of ["demo", "gate", "compare", "report"]) {
    context.subscriptions.push(
      vscode.commands.registerCommand("echotest." + action, async () => {
        try {
          await run(action);
        } catch (error) {
          await vscode.window.showErrorMessage("EchoTest · " + error.message);
        }
      }),
    );
  }
};
