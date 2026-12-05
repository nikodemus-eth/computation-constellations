# Computation Constellations 0.4.0-alpha.1

A local workspace for explaining how people, software, and AI work together.

This alpha adds an explicit Apache-2.0 license, a shorter path to trying the application, structured architecture handoff work, agent-facing diagram operations, and a reproducible browser/source distribution.

## Start here

Download **Computation-Constellations-0.4.0-alpha.1-web.zip**, extract it, and run `node server.mjs` inside the extracted folder. Node.js 22 or later is required. Open **http://127.0.0.1:4173/?example=support**. No `npm install`, account, API key, or external service is required for this edition.

Follow `docs/quickstart.md` and try the included support-routing diagram. It illustrates a routine path, an exception to a human reviewer, and a shared case record. The **source.zip** asset also includes tests, build scripts, and contribution documentation.

## What's included

- Architecture authoring with reusable components, typed relationships, nested views, searchable metadata, and guided walkthroughs.
- Local revision lineage, review records, and implementation evidence kept as separate facts.
- Editable draw.io exports, inert SVG/text exports, and one-way Visio export.
- A Build roadmap editor for requirements, constraints, evidence, acceptance criteria, and explicit work dependencies.
- Complete private handoff bundles containing map.drawio, roadmap.md, handoff.json, instructions, and checksums.
- An offline CLI in both editions for inspection, validation, revision-guarded plan editing, export, and digest verification.
- Browser/source archives with deterministic ordering and ZIP metadata, plus SHA-256 checksums.

## Validation and limitations

Publication requires the Node syntax checks, automated tests, and browser/source packaging checks to pass. The generated release manifest identifies the triggering commit and the assets actually published. Native Electron packaging is attempted separately; a failed native build does not prevent the browser/source prerelease.

Native archives, when present, are development builds without publisher signing or Apple notarization. Packaging is not native runtime certification. Browser-native XML tests and desktop smoke checks are separate from the Node tests. External draw.io Desktop compatibility and Microsoft Visio editing are not certified by this release.

Diagrams describe systems. They do not execute the represented work. Local review records do not authenticate human approval. Verified finalization remains blocked without a trusted identity and authoritative persistence boundary.

The format and agent-facing interfaces are alpha contracts and may evolve. Export a portable backup before updating. If you report a problem, include a small synthetic example and the release version.

## Rebuild

Use the source ZIP or a source checkout:

```sh
npm run check
npm test
npm run package:web
```

Identical source inputs produce identical browser/source ZIPs. Consult `SHA256SUMS.txt` and `web-release-manifest.json` for asset integrity information. Native builds have a separate toolchain and are not claimed to be byte-reproducible.
