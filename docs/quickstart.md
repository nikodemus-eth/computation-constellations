# Try Computation Constellations

## Start the browser edition

Download the `web.zip` asset from the project's [Releases page](https://github.com/nikodemus-eth/computation-constellations/releases), then extract the entire archive. Install Node.js 22 or later if it is not already available.

Open a terminal in the extracted folder and run:

```sh
node server.mjs
```

Open **http://127.0.0.1:4173** in a modern browser. Keep the terminal open while using the app. Press **Ctrl+C** in the terminal to stop it. No package installation, account, API key, or connection to an external service is needed to use the browser edition.

On Windows, `start-windows.cmd` runs the same command. On macOS or Linux, `sh start-unix.sh` does so. If port 4173 is already in use, set `PORT` to another port before launching.

Do not open `index.html` directly. The JavaScript modules and local persistence use the loopback server's origin. To keep the same browser workspace, use the same browser profile, host, and port.

## Five-minute support-routing example

The included example describes a request routed by explicit rules. Routine requests go to a queue. Ambiguous requests go to a person. Both paths end at a case record.

1. Open `http://127.0.0.1:4173/?example=support`, or choose **Try the support example** in the sidebar.
2. Select **Ambiguous request** to inspect its condition, endpoints, ownership, and failure behavior.
3. Choose **Explain**, then start the walkthrough. Follow the routine and exception paths.
4. Return to **Design** and choose **Build roadmap**. Read the outcome, scope, evidence requirements, and three proposed build steps.
5. Make a small change and choose **Save roadmap**. This creates a new draft.
6. Choose **Export**, leave **handoff bundle** and **private** selected, then download. Open `roadmap.md` or give `handoff.json` to a coding agent with your request. Keep `map.drawio` as the editable backup.

The support example saves in a separate local workspace. Your original workspace remains available at the base URL. For a temporary import experiment, `/tests/preview` resets when reloaded. The example describes a system; it does not receive support requests or run the represented services.

The example plan is also included in `docs/examples/support-request-routing.plan.json`. Its synthetic business rules are in `docs/examples/support-request-rules.md`. A receiving agent can use the [command-line guide](agent-guide.md) to inspect a map, attach a plan, export a handoff, and verify its digests.

See the [illustrated tour](visual-tour.md) for screenshots. The support-routing example is entirely synthetic.

## Your first real constellation

Choose one familiar workflow. Start with its input, decision, action, record destination, and human exception path. Reuse catalog components where appropriate. Record unknown contracts or owners as unknown, then add supporting references as you learn them.

Use **Components & flows** for an equivalent searchable list. Use the inspector for relationship details. A local review records your claim about a particular revision; it does not establish authenticated human approval or prove that the depicted system is implemented.

## Keep a portable copy

Use **Export** to create an editable backup. The app's local browser storage is not a backup and can be cleared by browser or profile maintenance. The desktop edition has a different profile. Transfer work between editions by exporting and importing a private editable file.

A public export removes restricted material and also omits descriptive fields that could indirectly disclose it. Review an exported artifact before distributing it. Hidden metadata is not redaction.

## Desktop downloads

When a prerelease includes a native archive, extract the complete archive for your operating system and architecture. It includes its own runtime and does not need Node.js. Read its included `READ-ME.txt` before launching.

Alpha desktop archives are not publisher-signed or Apple-notarized. The release lists which builds completed and the validation that actually ran. Keep Chromium sandboxing enabled. The browser archive remains available independently of native build results.

## Verify a download

Each release includes `SHA256SUMS.txt`. Compare the archive's SHA-256 with its matching line in that file. On macOS use `shasum -a 256 <archive>`; on Linux use `sha256sum <archive>`; in Windows PowerShell use `Get-FileHash <archive> -Algorithm SHA256`.

Checksums detect changed bytes. They are not a publisher signature. The browser/source package also includes a separate `SHA256SUMS-web.txt` and `web-release-manifest.json` for rebuilding those two assets.

## Build the browser and source archives

From a source checkout or the extracted source archive:

```sh
npm run check
npm test
npm run package:web
```

The output is written to `dist/`. Sorted entries and fixed ZIP timestamps make identical input files produce identical browser/source archive bytes. Native Electron archives use a separate build process and do not make this reproducibility claim.
