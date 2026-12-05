# Changelog

## 0.4.0-alpha.1

### Product and distribution

- Added the Apache-2.0 license and contribution guidance.
- Added a short first-use guide using the synthetic support-routing example.
- Added deterministic browser and source release archives, manifests, and SHA-256 checksums.
- Added CI checks and a prerelease publishing workflow. Native desktop packaging is optional and reported separately from the required browser/source build.

### Architecture and agent handoffs

- Added a Build roadmap editor for outcome, scope, invariants, evidence, human decisions, work items, explicit dependencies, and acceptance criteria.
- Added complete private handoff ZIP, JSON, Markdown, and text exports with the selected map, pinned catalog, contracts, evidence references, and current review claims.
- Added source-revision, task-plan, and package SHA-256 verification plus a documented JSON Schema.
- Added offline CLI inspection, validation, plan templates, revision-guarded agent plan edits, export, and verification. Both download editions include the CLI.
- Added a self-contained synthetic support-routing plan and receiving-agent guidance.
- Preserved multiline contract metadata exactly through editable XML and added regressions for stale saves, plan repair, redaction, and source-file protection.

### Scope

The application describes systems and supports local draft review. It does not execute represented services. Authenticated human finalization, multi-user authorization, and external-editor round-trip certification remain outside this alpha's completed capabilities.

## 0.3.0

The initial published prototype included the browser architecture workspace, catalog reuse, nested views, guided walkthroughs, local revisions and review records, editable draw.io exports, SVG/text export, an Electron desktop shell, and Visio export. See the repository's earlier verification notes for the boundaries of those checks.
