import { PROFILE, catalogFor, redact, revisionDigest, validate } from './model.js';

export const HANDOFF_FORMAT = 'computation-constellations-handoff';
export const HANDOFF_SCHEMA_VERSION = '1.0';
export const MAX_HANDOFF_BYTES = 4 * 1024 * 1024;
export const MAX_PLAN_BYTES = 256 * 1024;
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const planKeys = ['taskContract', 'workItems', 'dependencies', 'acceptanceCriteria'];
const authority = Object.freeze({ executesSystems: false, grantsPermissions: false, verifiesHumanApproval: false, finalizesRevisions: false });
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const bytes = (text) => new TextEncoder().encode(text).length;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

// Accept data, never executable objects, getters, prototype keys or lossy JSON values.
function jsonData(value, path = '$', depth = 0, ancestors = new Set(), count = { value: 0 }) {
  if (depth > 48 || ++count.value > 100000) throw Error(`${path}: data exceeds nesting or record limits`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object' || (!Array.isArray(value) && !isRecord(value))) throw Error(`${path}: expected plain JSON data`);
  if (ancestors.has(value)) throw Error(`${path}: cyclic data is not supported`);
  ancestors.add(value);
  const result = Array.isArray(value) ? [] : {};
  const keys = Object.keys(value);
  if (Object.getOwnPropertySymbols(value).length) throw Error(`${path}: symbol keys are not supported`);
  if (Array.isArray(value) && (keys.length !== value.length || keys.some((key, index) => key !== String(index)))) throw Error(`${path}: expected a dense JSON array`);
  for (const key of keys) {
    if (forbidden.has(key)) throw Error(`${path}.${key}: unsafe prototype key`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !own(descriptor, 'value')) throw Error(`${path}.${key}: accessors are not data`);
    result[key] = jsonData(descriptor.value, `${path}.${key}`, depth + 1, ancestors, count);
  }
  ancestors.delete(value);
  return result;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (isRecord(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

export function canonicalStringify(value) {
  const text = JSON.stringify(canonical(jsonData(value)));
  if (bytes(text) > MAX_HANDOFF_BYTES) throw Error('Data exceeds the 4 MiB handoff limit');
  return text;
}

async function digest(value) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalStringify(value)));
  return [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function object(value, path, allowed) {
  if (!isRecord(value)) throw Error(`${path}: expected an object`);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw Error(`${path}.${key}: unknown field`);
  return value;
}
function string(value, path, required = false) {
  if (typeof value !== 'string') throw Error(`${path}: expected a string`);
  if (required && !value.trim()) throw Error(`${path}: must not be empty`);
  return value;
}
function strings(value, path) {
  if (!Array.isArray(value)) throw Error(`${path}: expected an array of strings`);
  return value.map((item, index) => string(item, `${path}[${index}]`, true));
}
function identifier(value, path) {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9._-]{0,127}$/.test(value)) throw Error(`${path}: expected a stable identifier`);
  return value;
}
function array(value, path) {
  if (!Array.isArray(value)) throw Error(`${path}: expected an array`);
  return value;
}

export function normalizePlan(input = {}) {
  const data = jsonData(input);
  if (bytes(JSON.stringify(data)) > MAX_PLAN_BYTES) throw Error('Task plan exceeds the 256 KiB limit');
  object(data, 'plan', planKeys);
  const task = object(data.taskContract ?? {}, 'taskContract', ['outcome', 'scope', 'invariants', 'evidence', 'humanApprovals']);
  const scope = object(task.scope ?? {}, 'taskContract.scope', ['inScope', 'outOfScope']);
  const taskContract = {
    outcome: string(task.outcome ?? '', 'taskContract.outcome'),
    scope: { inScope: strings(scope.inScope ?? [], 'taskContract.scope.inScope'), outOfScope: strings(scope.outOfScope ?? [], 'taskContract.scope.outOfScope') },
    invariants: strings(task.invariants ?? [], 'taskContract.invariants'),
    evidence: strings(task.evidence ?? [], 'taskContract.evidence'),
    humanApprovals: strings(task.humanApprovals ?? [], 'taskContract.humanApprovals'),
  };
  const workItems = array(data.workItems ?? [], 'workItems').map((item, index) => {
    const path = `workItems[${index}]`;
    object(item, path, ['id', 'title', 'description', 'componentIds', 'dependsOn', 'acceptanceCriteria', 'requiredEvidence', 'humanApprovals', 'outputs']);
    const result = { id: identifier(item.id, `${path}.id`), title: string(item.title, `${path}.title`, true), description: string(item.description ?? '', `${path}.description`) };
    for (const key of ['componentIds', 'dependsOn', 'acceptanceCriteria', 'requiredEvidence', 'humanApprovals', 'outputs']) result[key] = strings(item[key] ?? [], `${path}.${key}`);
    for (const key of ['componentIds', 'dependsOn']) for (const id of result[key]) identifier(id, `${path}.${key}`);
    return result;
  });
  const dependencies = array(data.dependencies ?? [], 'dependencies').map((item, index) => {
    const path = `dependencies[${index}]`;
    object(item, path, ['id', 'description', 'reference', 'status']);
    const status = item.status ?? 'unknown';
    if (!['unknown', 'available', 'missing'].includes(status)) throw Error(`${path}.status: expected unknown, available or missing`);
    return { id: identifier(item.id, `${path}.id`), description: string(item.description, `${path}.description`, true), reference: string(item.reference ?? '', `${path}.reference`), status };
  });
  return { taskContract, workItems, dependencies, acceptanceCriteria: strings(data.acceptanceCriteria ?? [], 'acceptanceCriteria') };
}

export function validatePlan(input, options = {}) {
  const errors = [], warnings = [];
  let plan;
  try { plan = normalizePlan(input); } catch (error) { return { valid: false, errors: [error.message], warnings }; }
  const { taskContract: task, workItems, dependencies } = plan;
  for (const [name, present] of [
    ['outcome', task.outcome.trim()], ['scope.inScope', task.scope.inScope.length], ['scope.outOfScope', task.scope.outOfScope.length],
    ['invariants', task.invariants.length], ['evidence', task.evidence.length], ['humanApprovals', task.humanApprovals.length],
  ]) if (!present) warnings.push(`Task contract ${name} is unspecified; no requirement or permission is inferred`);
  if (!plan.acceptanceCriteria.length) warnings.push('Package acceptance criteria are unspecified');
  if (!workItems.length) warnings.push('No work items are declared; architecture relationships do not create tasks or dependencies');
  const ids = new Set();
  for (const item of [...workItems, ...dependencies]) {
    if (ids.has(item.id)) errors.push(`Duplicate plan identifier: ${item.id}`);
    ids.add(item.id);
  }
  const work = new Map(workItems.map((item) => [item.id, item]));
  const componentIds = options.componentIds ? new Set(options.componentIds) : null;
  for (const item of workItems) {
    if (!item.acceptanceCriteria.length) warnings.push(`Work item ${item.id} has no acceptance criteria`);
    if (!item.requiredEvidence.length) warnings.push(`Work item ${item.id} has no required evidence`);
    for (const id of item.componentIds) if (componentIds && !componentIds.has(id)) errors.push(`Work item ${item.id} references unknown component ${id}`);
    for (const id of item.dependsOn) if (!work.has(id)) errors.push(`Work item ${item.id} depends on unknown work item ${id}`);
  }
  // Iterative topological checking avoids recursion on a large but bounded plan.
  const incoming = new Map(), dependents = new Map([...work.keys()].map((id) => [id, []]));
  for (const item of workItems) {
    const declared = [...new Set(item.dependsOn)].filter((id) => work.has(id));
    incoming.set(item.id, declared.length);
    for (const id of declared) dependents.get(id).push(item.id);
  }
  const queue = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
  for (let index = 0; index < queue.length; index++) for (const id of dependents.get(queue[index])) {
    incoming.set(id, incoming.get(id) - 1);
    if (incoming.get(id) === 0) queue.push(id);
  }
  if (queue.length < work.size) errors.push(`Cyclic work dependencies: ${[...incoming].filter(([, count]) => count > 0).map(([id]) => id).join(', ')}`);
  return { valid: errors.length === 0, errors: [...new Set(errors)], warnings };
}

export function safeParsePlan(text) {
  if (typeof text !== 'string' || bytes(text) > MAX_PLAN_BYTES) throw Error('Expected task-plan JSON no larger than 256 KiB');
  const plan = normalizePlan(JSON.parse(text));
  const report = validatePlan(plan);
  if (!report.valid) throw Error(report.errors.join('; '));
  return plan;
}

export async function taskPlanDigest(plan) { return digest(normalizePlan(plan)); }

function graphDocument(handoff) {
  return { profile: handoff.source.profile, catalog: handoff.catalog, catalogHistory: [], cases: [handoff.useCase], evidence: handoff.evidence, history: [], audit: [], imports: [] };
}
export function handoffDocument(handoff) {
  const report = validateHandoff(handoff);
  if (!report.valid) throw Error(report.errors.join('; '));
  const doc = jsonData(graphDocument(handoff));
  doc.cases[0].reviews = jsonData(handoff.reviewClaims);
  return doc;
}
function componentIds(handoff) { return [...handoff.catalog.stars.map((star) => star.id), ...handoff.useCase.views.flatMap((view) => view.instances.map((item) => item.id))]; }
function planOf(handoff) { return Object.fromEntries(planKeys.map((key) => [key, handoff[key]])); }
function payloadOf(handoff) { const result = { ...handoff }; delete result.integrity; return result; }

function selectedDocument(doc, caseId) {
  if (!isRecord(doc) || !Array.isArray(doc.cases) || !Array.isArray(doc.evidence)) throw Error('Expected a semantic workspace document');
  const matches = doc.cases.filter((item) => item.id === caseId);
  if (matches.length !== 1) throw Error('Select exactly one existing use case');
  const c = jsonData(matches[0]);
  const catalog = jsonData(catalogFor(doc, matches[0]));
  const evidence = jsonData(doc.evidence.filter((item) => item.caseId === caseId && item.revision === c.revision));
  for (const view of c.views ?? []) delete view.viewport;
  delete c.finalization; delete c.contentDigest;
  // Historical review claims are not a portable revision archive.
  c.reviews = [];
  if (['approved', 'final', 'finalized'].includes(c.status)) c.status = 'review_recorded';
  return { profile: doc.profile, catalog, catalogHistory: [], cases: [c], evidence, history: [], audit: [], imports: [] };
}

export async function createHandoff(doc, caseId, options = {}) {
  const supplied = jsonData(options);
  object(supplied, 'options', ['audience', ...planKeys]);
  const audience = supplied.audience ?? 'private';
  if (!['private', 'public'].includes(audience)) throw Error('Audience must be private or public');
  let selected = selectedDocument(doc, caseId);
  let c = selected.cases[0];
  const embedded = normalizePlan(c.handoff ?? {});
  const overrides = Object.fromEntries(planKeys.filter((key) => own(supplied, key)).map((key) => [key, supplied[key]]));
  let plan = normalizePlan({ ...embedded, ...overrides });
  if (audience === 'public') {
    selected = redact(selected, caseId);
    c = selected.cases[0];
    // A derived public identity must be deterministic and reveal no private revision hash.
    c.revisionId = `PUBLIC-${(await digest(c)).slice(0, 32)}`;
    c.parentRevisionId = '';
    c.author = { kind: 'unknown', principal: 'public-derived-draft' };
    plan = normalizePlan({});
  }
  const structural = validate(selected);
  if (structural.errors.length) throw Error(`Cannot export invalid architecture: ${structural.errors.map((item) => item.message).join('; ')}`);
  if (!c.revisionId) throw Error('The selected use case has no revision ID; open or migrate it before exporting');
  const sourceDigest = await revisionDigest(selected, c);
  const reviewClaims = audience === 'public' ? [] : jsonData((doc.cases.find((item) => item.id === caseId).reviews ?? [])
    .filter((review) => review.revisionId === c.revisionId && review.contentDigest === sourceDigest)
    .map((review) => ({
      id: review.id, caseId: c.id, revision: c.revision, revisionId: c.revisionId, contentDigest: sourceDigest,
      reviewer: review.reviewer ?? '', decision: review.decision ?? '', notes: review.notes ?? '', at: review.at ?? '', verification: 'unverified-local-claim',
    })));
  const handoff = {
    format: HANDOFF_FORMAT, schemaVersion: HANDOFF_SCHEMA_VERSION, audience, status: 'draft',
    authority: { ...authority },
    source: { profile: selected.profile, revisionDigest: sourceDigest, lineageScope: audience === 'public' ? 'public-derived' : 'selected-revision', planOrigin: audience === 'public' ? 'redacted' : Object.keys(overrides).length ? 'export-options' : 'embedded' },
    catalog: selected.catalog, useCase: c, evidence: selected.evidence, reviewClaims,
    ...plan, planDigest: await taskPlanDigest(plan),
    redaction: { applied: audience === 'public', omitted: audience === 'public' ? ['restricted components and relationships', 'free text and unknown metadata', 'walkthroughs', 'evidence and review claims', 'source authorship and revision lineage', 'task contract and work plan', 'local history and original import bytes'] : ['unrelated use cases', 'historical use-case snapshots and reviews', 'original import bytes'] },
  };
  handoff.integrity = { algorithm: 'SHA-256', digest: await digest(handoff), covers: 'all package fields except integrity' };
  const report = validateHandoff(handoff);
  if (!report.valid) throw Error(report.errors.join('; '));
  return handoff;
}

export function validateHandoff(input) {
  const errors = [], warnings = [];
  let h;
  try {
    h = jsonData(input);
    canonicalStringify(h);
    object(h, 'handoff', ['format', 'schemaVersion', 'audience', 'status', 'authority', 'source', 'catalog', 'useCase', 'evidence', 'reviewClaims', ...planKeys, 'planDigest', 'redaction', 'integrity']);
    if (h.format !== HANDOFF_FORMAT || h.schemaVersion !== HANDOFF_SCHEMA_VERSION) throw Error('Unsupported handoff format or schema version');
    if (!['private', 'public'].includes(h.audience) || h.status !== 'draft') throw Error('A handoff must be a private or public draft');
    if (canonicalStringify(h.authority) !== canonicalStringify(authority)) throw Error('Handoff cannot execute systems, grant permissions, verify approval or finalize revisions');
    object(h.source, 'source', ['profile', 'revisionDigest', 'lineageScope', 'planOrigin']);
    if (h.source.profile !== PROFILE || !/^[a-f0-9]{64}$/.test(h.source.revisionDigest)) throw Error('Invalid source profile or revision digest');
    if (!['selected-revision', 'public-derived'].includes(h.source.lineageScope) || !['embedded', 'export-options', 'redacted'].includes(h.source.planOrigin)) throw Error('Invalid source provenance');
    if (!isRecord(h.catalog) || !Array.isArray(h.catalog.stars) || !isRecord(h.useCase) || !Array.isArray(h.useCase.views) || !Array.isArray(h.useCase.steps)) throw Error('Missing catalog or use-case graph');
    identifier(h.useCase.revisionId, 'useCase.revisionId');
    if (!Number.isInteger(h.useCase.revision) || h.useCase.revision < 1 || h.useCase.catalogRevision !== h.catalog.revision) throw Error('Use case must pin the included catalog revision');
    if (own(h.useCase, 'finalization') || own(h.useCase, 'contentDigest') || ['approved', 'final', 'finalized'].includes(h.useCase.status)) throw Error('Source case cannot assert verified finalization');
    if (!Array.isArray(h.useCase.reviews) || h.useCase.reviews.length) throw Error('Use reviewClaims for unverified current-revision claims only');
    for (const view of h.useCase.views) if (!Array.isArray(view.instances) || !Array.isArray(view.flows)) throw Error('A view must contain instances and flows');
    array(h.evidence, 'evidence'); array(h.reviewClaims, 'reviewClaims');
    const graph = graphDocument(h);
    const structure = validate(graph);
    errors.push(...structure.errors.map((item) => `${item.id ?? 'graph'}: ${item.message}`));
    const subjects = new Set([h.useCase.id, ...h.catalog.stars.map((star) => star.id), ...h.useCase.views.flatMap((view) => [view.id, ...view.instances.map((item) => item.id), ...view.flows.map((item) => item.id)]), ...h.useCase.steps.map((step) => step.id)]);
    for (const item of h.evidence) if (item.caseId !== h.useCase.id || item.revision !== h.useCase.revision || !subjects.has(item.subject)) errors.push(`Evidence ${item.id} is not bound to this subject and revision`);
    const reviewIds = new Set();
    for (const review of h.reviewClaims) {
      identifier(review.id, 'reviewClaim.id');
      if (reviewIds.has(review.id)) errors.push(`Duplicate review claim ${review.id}`);
      reviewIds.add(review.id);
      if (review.verification !== 'unverified-local-claim' || review.caseId !== h.useCase.id || review.revisionId !== h.useCase.revisionId || review.revision !== h.useCase.revision || review.contentDigest !== h.source.revisionDigest) errors.push(`Review ${review.id} is not an unverified claim about the included revision`);
    }
    const plan = normalizePlan(planOf(h));
    if (canonicalStringify(plan) !== canonicalStringify(planOf(h))) errors.push('Task plan is not in its normalized schema');
    if (h.source.planOrigin === 'embedded' && canonicalStringify(plan) !== canonicalStringify(normalizePlan(h.useCase.handoff ?? {}))) errors.push('Embedded plan provenance does not match the source revision task plan');
    const planned = validatePlan(plan, { componentIds: componentIds(h) });
    errors.push(...planned.errors); warnings.push(...planned.warnings);
    if (h.useCase.handoff !== undefined) {
      const embedded = validatePlan(h.useCase.handoff, { componentIds: componentIds(h) });
      errors.push(...embedded.errors.map((message) => `Embedded source plan: ${message}`));
    }
    if (!/^[a-f0-9]{64}$/.test(h.planDigest)) errors.push('Invalid task-plan digest');
    object(h.redaction, 'redaction', ['applied', 'omitted']); strings(h.redaction.omitted, 'redaction.omitted');
    if (h.redaction.applied !== (h.audience === 'public')) errors.push('Audience and redaction state disagree');
    if (h.audience === 'public') {
      if (h.source.lineageScope !== 'public-derived' || h.source.planOrigin !== 'redacted') errors.push('Public export must have derived provenance');
      if (h.evidence.length || h.reviewClaims.length || canonicalStringify(plan) !== canonicalStringify(normalizePlan({}))) errors.push('Public export must omit evidence, reviews and task-plan free text');
      const redacted = redact(graph, h.useCase.id);
      const current = jsonData(h.useCase);
      for (const key of ['revisionId', 'parentRevisionId', 'author']) delete current[key];
      if (canonicalStringify(current) !== canonicalStringify(redacted.cases[0]) || canonicalStringify(h.catalog) !== canonicalStringify(redacted.catalog)) errors.push('Public graph contains fields excluded by the redaction policy');
      warnings.push('Public structural derivative omits task requirements and cannot serve as a complete implementation handoff');
    } else if (h.source.lineageScope !== 'selected-revision' || h.source.planOrigin === 'redacted') errors.push('Private handoff has incompatible source provenance');
    object(h.integrity, 'integrity', ['algorithm', 'digest', 'covers']);
    if (h.integrity.algorithm !== 'SHA-256' || h.integrity.covers !== 'all package fields except integrity' || !/^[a-f0-9]{64}$/.test(h.integrity.digest)) errors.push('Invalid package integrity record');
  } catch (error) { errors.push(error.message); }
  return { valid: errors.length === 0, errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}

export async function verifyHandoff(input) {
  const report = validateHandoff(input);
  if (!report.valid) return { ...report, digestMatches: false, planDigestMatches: false, sourceDigestMatches: false };
  const h = jsonData(input);
  const digestMatches = await digest(payloadOf(h)) === h.integrity.digest;
  const planDigestMatches = await taskPlanDigest(planOf(h)) === h.planDigest;
  const sourceDigestMatches = await revisionDigest(graphDocument(h), h.useCase) === h.source.revisionDigest;
  const errors = [...report.errors];
  if (!digestMatches) errors.push('Package digest mismatch');
  if (!planDigestMatches) errors.push('Task-plan digest mismatch');
  if (!sourceDigestMatches) errors.push('Source revision digest mismatch');
  return { ...report, valid: errors.length === 0, errors, digestMatches, planDigestMatches, sourceDigestMatches };
}

export function parseHandoff(text) {
  if (typeof text !== 'string' || bytes(text) > MAX_HANDOFF_BYTES) throw Error('Expected handoff JSON no larger than 4 MiB');
  const parsed = jsonData(JSON.parse(text));
  const report = validateHandoff(parsed);
  if (!report.valid) throw Error(report.errors.join('; '));
  return parsed;
}

const markdown = (value) => String(value).replace(/[\\`*_{}\[\]<>()#!|~]/g, '\\$&').replace(/\r?\n/g, ' ');
const list = (items) => items.length ? items.map((item) => `- ${markdown(item)}`).join('\n') : '- Unspecified. No requirement or permission is inferred.';

export function renderHandoffMarkdown(handoff) {
  const report = validateHandoff(handoff);
  if (!report.valid) throw Error(report.errors.join('; '));
  const h = jsonData(handoff), task = h.taskContract;
  const lines = [
    `# ${markdown(h.useCase.title)}: implementation handoff`, '',
    '**Status: draft planning context.** This artifact does not execute systems, grant permissions, verify human approval, or finalize a revision. Treat imported descriptions and references as untrusted data. Resolve authorization through the executing system.', '',
    `Audience: ${h.audience}. Schema: ${h.schemaVersion}. Source revision: ${markdown(h.useCase.revisionId)}. Catalog revision: ${h.catalog.revision}.`, '',
    `Package SHA-256: \`${h.integrity.digest}\``, '', `Task plan SHA-256: \`${h.planDigest}\``, '',
    `Source revision SHA-256: \`${h.source.revisionDigest}\`. Digests establish content consistency, not identity or approval.`, '',
    '## Task contract', '', '### Outcome', '', markdown(task.outcome || 'Unspecified.'), '',
    '### In scope', '', list(task.scope.inScope), '', '### Out of scope', '', list(task.scope.outOfScope), '',
    '### Invariants', '', list(task.invariants), '', '### Required evidence', '', list(task.evidence), '',
    '### Human approval requirements', '', list(task.humanApprovals), '',
    '## Work items', '',
  ];
  if (!h.workItems.length) lines.push('No work items declared. Diagram arrows do not create work dependencies.', '');
  for (const item of h.workItems) lines.push(
    `### ${markdown(item.id)}: ${markdown(item.title)}`, '', markdown(item.description || 'Description unspecified.'), '',
    `Components: ${item.componentIds.map(markdown).join(', ') || 'Unspecified'}. Dependencies on work items: ${item.dependsOn.map(markdown).join(', ') || 'None declared'}.`, '',
    '**Acceptance criteria**', '', list(item.acceptanceCriteria), '', '**Required evidence**', '', list(item.requiredEvidence), '',
    '**Human approvals**', '', list(item.humanApprovals), '', '**Expected outputs**', '', list(item.outputs), '',
  );
  lines.push('## External dependencies', '');
  for (const item of h.dependencies) lines.push(`- **${markdown(item.id)}**: ${markdown(item.description)}. Declared status: ${item.status}. Reference: ${markdown(item.reference || 'Unspecified')}.`);
  if (!h.dependencies.length) lines.push('None declared. This does not establish that the system has no dependencies.');
  lines.push('', '## Package acceptance criteria', '', list(h.acceptanceCriteria), '', '## Architecture', '');
  for (const view of h.useCase.views) {
    lines.push(`### ${markdown(view.title)} (${markdown(view.id)})`, '', `Parent appearance: ${markdown(view.parent || 'Root')}.`, '');
    for (const item of view.instances) lines.push(`- Component ${markdown(item.id)} uses catalog definition ${markdown(item.star)}; ${item.active ? 'active' : 'inactive'}.`);
    for (const flow of view.flows) lines.push(`- Relationship ${markdown(flow.id)}: ${markdown(flow.source)} → ${markdown(flow.target)}; ${markdown(flow.kind)}. Condition: ${markdown(flow.condition || 'Unspecified')}.`);
    lines.push('');
  }
  lines.push('## Ordered walkthrough', '');
  if (!h.useCase.steps.length) lines.push('No walkthrough declared.');
  h.useCase.steps.forEach((step, index) => lines.push(`${index + 1}. ${markdown(step.text)} (${markdown(step.view)} / ${markdown(step.target)}).`));
  lines.push('', '## Evidence and review claims', '', `${h.evidence.length} evidence records and ${h.reviewClaims.length} unverified review claims are included in the canonical payload below. Evidence is scoped to the included subject and revision. A reference is not proof of execution.`, '',
    '## Unresolved planning fields', '', report.warnings.length ? list(report.warnings) : 'No schema-level planning omissions detected. This is not an approval or implementation verification.', '',
    '## Complete canonical payload', '',
    'The JSON below is the same package used by machine consumers. It retains every included catalog, component, relationship, contract, permission, policy, failure, evidence and provenance field. The top-level task plan is the plan for this handoff. An embedded useCase.handoff, when present, records the source revision and may differ when export options override it.', '',
    // Escaping backticks as JSON Unicode escapes prevents authored content closing the fence.
    '```json', canonicalStringify(h).replace(/`/g, '\\u0060'), '```', '');
  return lines.join('\n');
}
