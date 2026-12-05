#!/usr/bin/env node
import { readFile, stat, lstat, mkdir, writeFile, realpath } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { PROFILE, validate, catalogFor, editCase, versionLabel } from "../src/model.js";
import { fromDrawio, toDrawio } from "../src/io.js";
import {
  createHandoff, verifyHandoff, parseHandoff, renderHandoffMarkdown,
  canonicalStringify, safeParsePlan, normalizePlan, validatePlan, MAX_HANDOFF_BYTES, MAX_PLAN_BYTES,
} from "../src/handoff.js";
import { ProfileDOMParser } from "./profile-xml.mjs";

const MAX_BYTES = 2 * 1024 * 1024;
const commands = new Set(["inspect", "validate", "export", "verify", "plan", "contract-template"]);
const valueFlags = new Set(["case", "contract", "audience", "json", "markdown", "output", "base-revision"]);
const booleanFlags = new Set(["strict", "force"]);
const flagSets = {
  inspect: [], validate: ["case", "strict"],
  export: ["case", "contract", "audience", "json", "markdown", "strict", "force"],
  verify: ["strict"],
  plan: ["case", "contract", "output", "base-revision", "strict", "force"],
  "contract-template": ["case"],
};
const authority = Object.freeze({ executionAuthorized: false, humanApprovalVerified: false, finalized: false });

class CliError extends Error {
  constructor(code, message, exitCode = 2, details) {
    super(message); this.code = code; this.exitCode = exitCode; this.details = details;
  }
}
const print = value => process.stdout.write(JSON.stringify(value, null, 2) + "\n");
const outputJSON = value => canonicalStringify(value) + "\n";

function parseArgs(args) {
  if (!args.length || args[0] === "--help" || args[0] === "help") return { help: true };
  const [command, input, ...rest] = args;
  if (!commands.has(command)) throw new CliError("USAGE", "Unknown command. Use --help.");
  if (!input || input.startsWith("--")) throw new CliError("USAGE", "A local input file is required.");
  const options = {};
  for (let n = 0; n < rest.length; n++) {
    if (!rest[n].startsWith("--")) throw new CliError("USAGE", `Unexpected argument: ${rest[n]}`);
    const key = rest[n].slice(2);
    if (!flagSets[command].includes(key) || Object.hasOwn(options, key))
      throw new CliError("USAGE", `Unsupported or repeated option: --${key}`);
    if (booleanFlags.has(key)) options[key] = true;
    else if (valueFlags.has(key)) {
      const value = rest[++n];
      if (!value || value.startsWith("--")) throw new CliError("USAGE", `--${key} requires a value.`);
      options[key] = value;
    }
  }
  return { command, input, options };
}

async function readText(path, limit = MAX_BYTES) {
  const fullPath = resolve(path);
  let info;
  try { info = await stat(fullPath); }
  catch { throw new CliError("FILE_READ", `Cannot read local file: ${fullPath}`); }
  if (!info.isFile()) throw new CliError("FILE_READ", "Input must be a regular local file.");
  if (info.size > limit) throw new CliError("INPUT_LIMIT", `Input exceeds the ${limit}-byte limit.`, 1);
  const bytes = await readFile(fullPath);
  if (bytes.length > limit) throw new CliError("INPUT_LIMIT", `Input exceeds the ${limit}-byte limit.`, 1);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new CliError("INPUT_ENCODING", "Input must be UTF-8 text.", 1); }
}

function safeJSON(text) {
  let value;
  try { value = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new CliError("INVALID_JSON", "Malformed JSON input.", 1); }
  const pending = [{ value, depth: 0 }];
  let count = 0;
  while (pending.length) {
    const current = pending.pop();
    if (++count > 100000 || current.depth > 64)
      throw new CliError("JSON_LIMIT", "JSON structure exceeds size or nesting limits.", 1);
    if (!current.value || typeof current.value !== "object") continue;
    for (const [key, child] of Object.entries(current.value)) {
      if (["__proto__", "prototype", "constructor"].includes(key))
        throw new CliError("UNSAFE_JSON", "Prototype-shaped JSON keys are not supported.", 1);
      pending.push({ value: child, depth: current.depth + 1 });
    }
  }
  return value;
}

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new CliError("INVALID_WORKSPACE", `${label} must be an object.`, 1);
}
function requireArray(value, label) {
  if (!Array.isArray(value)) throw new CliError("INVALID_WORKSPACE", `${label} must be an array.`, 1);
}

function workspaceShape(doc) {
  requireObject(doc, "Workspace");
  if (doc.profile !== PROFILE) throw new CliError("UNSUPPORTED_PROFILE", `Expected profile ${PROFILE}.`, 1);
  for (const key of ["cases", "evidence", "catalogHistory", "history", "audit", "imports"])
    requireArray(doc[key], key);
  for (const cat of [doc.catalog, ...doc.catalogHistory]) {
    requireObject(cat, "Catalog"); requireArray(cat.stars, "Catalog stars");
    for (const star of cat.stars) {
      requireObject(star, "Star");
      if (star.members !== undefined) requireArray(star.members, "Group members");
    }
  }
  for (const c of doc.cases) {
    requireObject(c, "Use case");
    for (const key of ["views", "steps", "reviews"]) requireArray(c[key], `Use-case ${key}`);
    for (const v of c.views) {
      requireObject(v, "View");
      for (const key of ["instances", "flows"]) {
        requireArray(v[key], `View ${key}`);
        for (const item of v[key]) requireObject(item, key);
      }
    }
    for (const item of [...c.steps, ...c.reviews]) requireObject(item, "Use-case record");
  }
  for (const e of doc.evidence) requireObject(e, "Evidence");
  return doc;
}

async function readWorkspace(path) {
  const text = await readText(path);
  try {
    const doc = text.trimStart().startsWith("<")
      ? fromDrawio(text, ProfileDOMParser)
      : workspaceShape(safeJSON(text));
    return workspaceShape(doc);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError("INVALID_WORKSPACE", error.message, 1);
  }
}

function selectCase(doc, caseId) {
  if (!caseId && doc.cases.length !== 1)
    throw new CliError("CASE_REQUIRED", "Select an exact use-case ID with --case. Run inspect to list IDs.");
  const c = caseId ? doc.cases.find(c => c.id === caseId) : doc.cases[0];
  if (!c) throw new CliError("CASE_NOT_FOUND", "Use-case ID was not found in the input.", 1);
  return c;
}

function assertValidWorkspace(doc, caseId) {
  const result = validate(doc, caseId);
  if (result.errors.length)
    throw new CliError("WORKSPACE_VALIDATION", "Workspace has structural errors.", 1, result);
  return result;
}

async function readPlan(path) {
  const text = await readText(path, MAX_PLAN_BYTES);
  try { return safeParsePlan(text); }
  catch (error) { throw new CliError("INVALID_PLAN", error.message, 1); }
}

function template() {
  return {
    taskContract: {
      outcome: "", scope: { inScope: [], outOfScope: [] },
      invariants: [], evidence: [], humanApprovals: [],
    },
    workItems: [], dependencies: [], acceptanceCriteria: [],
  };
}

async function makeHandoff(doc, caseId, options) {
  try { return await createHandoff(doc, caseId, options); }
  catch (error) { throw new CliError("HANDOFF_VALIDATION", error.message, 1); }
}

async function prepareWrites(outputs, options, protectedPaths) {
  const destinations = outputs.map(o => ({ ...o, path: resolve(o.path) }));
  if (new Set(destinations.map(o => o.path)).size !== destinations.length)
    throw new CliError("OUTPUT_COLLISION", "Output files must have different paths.");
  const protectedReal = new Set(await Promise.all(protectedPaths.map(p => realpath(resolve(p)))));
  const protectedFiles = await Promise.all([...protectedReal].map(p => stat(p)));
  const outputFiles = [];
  for (const out of destinations) {
    const limit = out.kind === "editable-map" ? MAX_BYTES : MAX_HANDOFF_BYTES * 2;
    if (Buffer.byteLength(out.content, "utf8") > limit)
      throw new CliError("OUTPUT_LIMIT", `Output exceeds the ${limit}-byte limit.`, 1);
    let existing;
    try { existing = await lstat(out.path); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (existing) {
      if (existing.isSymbolicLink() || !existing.isFile())
        throw new CliError("OUTPUT_TYPE", "Output must be a regular file, never a symbolic link.");
      if (protectedReal.has(await realpath(out.path)) || protectedFiles.some(p => p.dev === existing.dev && p.ino === existing.ino))
        throw new CliError("SOURCE_PROTECTED", "Output cannot overwrite an input or contract file. Choose a new path.");
      if (outputFiles.some(p => p.dev === existing.dev && p.ino === existing.ino))
        throw new CliError("OUTPUT_COLLISION", "Output files cannot be hard links to the same file.");
      outputFiles.push(existing);
      if (!options.force) throw new CliError("OUTPUT_EXISTS", "Output already exists; use --force to replace it.");
    }
  }
  return destinations;
}

async function writeOutputs(outputs, options, protectedPaths) {
  const destinations = await prepareWrites(outputs, options, protectedPaths);
  for (const out of destinations) {
    await mkdir(dirname(out.path), { recursive: true });
    await writeFile(out.path, out.content, { encoding: "utf8", flag: options.force ? "w" : "wx" });
  }
  return destinations.map(({ path, kind, content }) => ({ path, kind, bytes: Buffer.byteLength(content, "utf8") }));
}

export async function run(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    print({
      program: "cc", profile: PROFILE, offline: true, authority,
      commands: {
        inspect: "inspect MAP.drawio", validate: "validate MAP.drawio [--case ID] [--strict]",
        "contract-template": "contract-template MAP.drawio --case ID",
        plan: "plan MAP.drawio --case ID --base-revision REV --contract PLAN.json --output NEW.drawio",
        export: "export MAP.drawio --case ID [--contract PLAN.json] [--audience private|public] [--json HANDOFF.json] [--markdown HANDOFF.md]",
        verify: "verify HANDOFF.json [--strict]",
      },
      notes: ["Workspace JSON with the same profile is also accepted.", "Export defaults to complete JSON on stdout; file exports return a JSON receipt.", "Use --force only to replace existing output files. Input files are protected.", "--strict fails on any reported warning.", "No command runs a diagram, follows a reference, approves or finalizes work."],
      exitCodes: { 0: "valid or completed", 1: "invalid input, integrity failure, stale revision or strict warnings", 2: "usage or file operation failure" },
    });
    return 0;
  }
  const { command, input, options } = args;
  if (command === "verify") {
    let handoff;
    try { handoff = parseHandoff(await readText(input, MAX_HANDOFF_BYTES)); }
    catch (error) { if (error instanceof CliError) throw error; throw new CliError("INVALID_HANDOFF", error.message, 1); }
    const result = await verifyHandoff(handoff);
    const ok = result.valid && (!options.strict || !result.warnings.length);
    print({ ok, command, ...result, authority });
    return ok ? 0 : 1;
  }
  const doc = await readWorkspace(input);
  if (command === "inspect") {
    const result = validate(doc);
    print({ ok: !result.errors.length, command, profile: doc.profile,
      catalog: { id: doc.catalog.id, revision: doc.catalog.revision, stars: doc.catalog.stars.length },
      cases: doc.cases.map(c => ({ id: c.id, title: c.title, revision: c.revision,
        revisionId: c.revisionId || null, parentRevisionId: c.parentRevisionId || null,
        version: versionLabel(c), statusClaim: c.status,
        catalogRevision: c.catalogRevision, views: c.views.length,
        appearances: c.views.reduce((n, v) => n + v.instances.length, 0),
        flows: c.views.reduce((n, v) => n + v.flows.length, 0),
        componentIds: [...new Set(c.views.flatMap(v => v.instances.map(i => i.star)))],
        appearanceIds: c.views.flatMap(v => v.instances.map(i => i.id)),
        hasPlan: Boolean(c.handoff),
      })), ...result, authority });
    return result.errors.length ? 1 : 0;
  }
  if (command === "validate") {
    if (options.case) selectCase(doc, options.case);
    const result = validate(doc, options.case);
    for (const selected of doc.cases.filter(item => !options.case || item.id === options.case)) {
      const componentIds = [
        ...(catalogFor(doc, selected)?.stars || []).map(star => star.id),
        ...selected.views.flatMap(view => view.instances.map(item => item.id)),
      ];
      const planned = validatePlan(selected.handoff ?? {}, { componentIds });
      for (const severity of ["errors", "warnings"])
        result[severity].push(...planned[severity].map(message => ({
          id: selected.id, source: "handoff", message: `Implementation plan: ${message}`,
        })));
    }
    const ok = !result.errors.length && (!options.strict || !result.warnings.length);
    print({ ok, command, profile: doc.profile, ...result, authority });
    return ok ? 0 : 1;
  }
  const c = selectCase(doc, options.case);
  assertValidWorkspace(doc, c.id);
  if (command === "contract-template") { print(template()); return 0; }
  if (command === "plan") {
    for (const flag of ["contract", "output", "base-revision"])
      if (!options[flag]) throw new CliError("USAGE", `plan requires --${flag}.`);
    if (!c.revisionId || options["base-revision"] !== c.revisionId)
      throw new CliError("STALE_REVISION", "Base revision does not match the input. Inspect the current map before applying a plan.", 1);
    const proposed = normalizePlan(await readPlan(options.contract));
    const candidate = structuredClone(doc);
    const parentRevisionId = c.revisionId;
    const draft = editCase(candidate, c.id, "Agent-authored implementation plan attached by cc CLI", next => { next.handoff = proposed; });
    draft.author = { kind: "agent", principal: "cc-cli" };
    const handoff = await makeHandoff(candidate, c.id, { audience: "private" });
    const verification = await verifyHandoff(handoff);
    if (!verification.valid || (options.strict && verification.warnings.length))
      throw new CliError("PLAN_VALIDATION", "Plan failed validation or strict warning policy.", 1, verification);
    const editable = toDrawio(candidate);
    const roundTrip = fromDrawio(editable, ProfileDOMParser).cases.find(item => item.id === c.id);
    if (!roundTrip || canonicalStringify(roundTrip.handoff) !== canonicalStringify(proposed))
      throw new CliError("PLAN_ROUNDTRIP", "Editable export did not preserve the complete plan.", 1);
    const files = await writeOutputs([{ path: options.output, kind: "editable-map", content: editable }], options, [input, options.contract]);
    print({ ok: true, command, caseId: draft.id, parentRevisionId, revisionId: draft.revisionId,
      version: versionLabel(draft), warnings: verification.warnings, files, authority });
    return 0;
  }
  const audience = options.audience || "private";
  if (!["private", "public"].includes(audience)) throw new CliError("USAGE", "Audience must be private or public.");
  const plan = options.contract ? await readPlan(options.contract) : {};
  const handoff = await makeHandoff(doc, c.id, { ...plan, audience });
  const verification = await verifyHandoff(handoff);
  if (!verification.valid || (options.strict && verification.warnings.length))
    throw new CliError("HANDOFF_VALIDATION", "Handoff failed validation or strict warning policy.", 1, verification);
  const outputs = [];
  if (options.json) outputs.push({ path: options.json, kind: "handoff-json", content: outputJSON(handoff) });
  if (options.markdown) outputs.push({ path: options.markdown, kind: "handoff-markdown", content: renderHandoffMarkdown(handoff) });
  if (!outputs.length) { process.stdout.write(outputJSON(handoff)); return 0; }
  const files = await writeOutputs(outputs, options, [input, ...(options.contract ? [options.contract] : [])]);
  print({ ok: true, command, caseId: c.id, audience, integrity: handoff.integrity, warnings: verification.warnings, files, authority });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { process.exitCode = await run(process.argv.slice(2)); }
  catch (error) {
    process.stderr.write(JSON.stringify({ ok: false, error: {
      code: error.code || "OPERATION_FAILED", message: error.message,
      ...(error.details ? { details: error.details } : {}),
    } }, null, 2) + "\n");
    process.exitCode = error.exitCode || 2;
  }
}
