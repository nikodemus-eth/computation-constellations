# Contributing

Computation Constellations is an architecture authoring and explanation workspace. Contributions should make systems easier to describe, inspect, compare, and hand off.

## Run from source

Use Node.js 22 or later. The browser application and its Node tests need no package installation.

```sh
npm start
npm run check
npm test
```

Open `http://127.0.0.1:4173` while the server is running. See [the quick start](docs/quickstart.md) for a first example. Electron desktop development additionally requires `npm ci`.

## Propose a change

Open an issue describing the user's task, the current difficulty, and the behavior you propose. Small fixes can arrive directly as a pull request. Explain the problem, the resulting behavior, and the evidence used to verify it.

Keep changes focused. Add a regression test when behavior, persistence, interchange, or a permission boundary changes. Documentation and appearance fixes normally need a direct inspection rather than a test that repeats the implementation.

Use synthetic diagrams in issues, tests, and screenshots. Include the app version, operating system, exact reproduction steps, and a small example file when reporting a defect. Remove secrets and private system details before sharing an artifact.

## Preserve the product's boundaries

- Authored diagrams describe systems. Opening, rendering, or exporting one must not execute the represented work.
- Stable component identity is separate from a component's appearance in a particular view.
- Authorship, local review, authenticated approval, and implementation evidence are different facts.
- A change creates a new revision. Old approval claims must not silently authorize changed content.
- Import, export, and migration changes must report unsupported data instead of silently dropping it.
- Existing files must remain recoverable. Keep the portable format and local use independent of an account or model provider.

Agent-assisted contributions are welcome. Review the resulting changes and provide the same tests and provenance expected of any other contribution. Generated descriptions must not invent deployed integrations, human approval, or execution evidence.

## Release checks

```sh
npm run check
npm test
npm run package:web
```

The package command creates deterministic browser and source archives in `dist/`, with SHA-256 checksums. The source archive excludes local profiles, dependencies, and output directories. Browser-native XML tests are available at `http://127.0.0.1:4173/tests/browser.html`; they are separate from the Node suite.

The CI workflow runs checks and tests on supported Node versions. The prerelease workflow validates the version and publishes a new prerelease after its required checks pass. Existing releases are never overwritten. Native desktop builds are optional release artifacts; a packaging success does not certify launching on another machine or external-editor compatibility.

## License

This project is licensed under [Apache-2.0](LICENSE). Contributions intentionally submitted for inclusion are provided under that license, as described in its contribution terms. Preserve existing third-party notices. Do not contribute material you do not have permission to distribute.
