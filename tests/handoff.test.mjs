import test from 'node:test';
import assert from 'node:assert/strict';
import { seed, clone, editCase, renameCatalog, recordLocalReview, revisionDigest } from '../src/model.js';
import { toDrawio, fromDrawio } from '../src/io.js';
import { ProfileDOMParser } from '../scripts/profile-xml.mjs';
import {
  createHandoff, validateHandoff, verifyHandoff, canonicalStringify, renderHandoffMarkdown,
  normalizePlan, validatePlan, safeParsePlan, parseHandoff, taskPlanDigest, handoffDocument,
} from '../src/handoff.js';

function fullPlan(component) {
  return {
    taskContract: {
      outcome: 'Document the support-routing behavior.',
      scope: { inScope: ['Routing documentation'], outOfScope: ['No production changes'] },
      invariants: ['Keep unknown implementation claims unknown'],
      evidence: ['A reviewed synthetic walkthrough'], humanApprovals: ['The owner reviews the resulting draft'],
    },
    workItems: [{ id: 'WORK-1', title: 'Inspect route', componentIds: [component], acceptanceCriteria: ['The exception branch is explained'], requiredEvidence: ['Example route trace'], humanApprovals: ['Owner review'], outputs: ['docs/route.md'] }],
    dependencies: [{ id: 'DEP-1', description: 'Business-rule reference', reference: 'docs/rules.md', status: 'unknown' }],
    acceptanceCriteria: ['Every proposed route has a named condition'],
  };
}

test('selected handoff preserves complete metadata, nested views, pins and exact evidence without unrelated data', async () => {
  const doc = seed(), c = doc.cases[2], appearance = c.views[0].instances[0], edge = c.views[0].flows[0];
  edge.input_contract = '{recordId:string}'; edge.output_contract = '{decision:string}';
  edge.permission = 'Explicit permission from owner'; edge.failure = 'Preserve pending input'; edge.timeout = '5 seconds';
  edge.retry = 'At most one retry'; edge.owner = 'Example owner'; edge.policy = 'POL-1'; edge.enforcement = 'External service';
  edge.custom_scalar = 'Must survive as authored metadata';
  doc.evidence.push({ id: 'E-CURRENT', caseId: c.id, revision: c.revision, subject: edge.id, source: 'docs/evidence.md', assessment: 'supported', reviewed: '2026-11-24' });
  doc.evidence.push({ id: 'E-OLD', caseId: c.id, revision: c.revision - 1, subject: edge.id, source: 'OLD_SECRET' });
  doc.cases[1].description = 'OTHER_CASE_SECRET'; doc.imports.push({ original: 'IMPORT_BYTES_SECRET' }); doc.history.push({ case: { title: 'HISTORY_SECRET' } });
  c.handoff = normalizePlan(fullPlan(appearance.id));
  const before = canonicalStringify(doc), source = await revisionDigest(doc, c);
  renameCatalog(doc, doc.catalog.stars[0].id, 'New catalog value');
  const afterRename = canonicalStringify(doc);
  const h = await createHandoff(doc, c.id);
  assert.equal(h.source.revisionDigest, source);
  assert.equal(h.catalog.revision, c.catalogRevision);
  assert.equal(h.useCase.views.length, 2);
  assert.deepEqual(h.useCase.views[0].flows[0], edge);
  assert.equal(h.evidence.length, 1);
  assert.ok((await verifyHandoff(h)).valid);
  for (const secret of ['OTHER_CASE_SECRET', 'IMPORT_BYTES_SECRET', 'HISTORY_SECRET', 'OLD_SECRET', 'New catalog value']) assert.ok(!canonicalStringify(h).includes(secret), secret);
  assert.equal(canonicalStringify(doc), afterRename);
  assert.notEqual(before, afterRename);
  const exported = handoffDocument(h);
  assert.equal(exported.cases.length, 1); assert.equal(exported.imports.length, 0); assert.equal(exported.history.length, 0);
});

test('same source and options produce deterministic JSON and Markdown without authorizing anything', async () => {
  const doc = seed(), c = doc.cases[0], plan = fullPlan(c.views[0].instances[0].id);
  const one = await createHandoff(doc, c.id, plan), two = await createHandoff(doc, c.id, plan);
  assert.equal(canonicalStringify(one), canonicalStringify(two));
  assert.equal(renderHandoffMarkdown(one), renderHandoffMarkdown(two));
  assert.ok(Object.values(one.authority).every((value) => value === false));
  assert.equal(one.status, 'draft');
  assert.equal(validateHandoff(one).warnings.length, 0);
  assert.ok((await verifyHandoff(parseHandoff(canonicalStringify(one)))).valid);
});

test('embedded task plan is default; explicit export overrides are separately bound and reproducible', async () => {
  const doc = seed(), c = doc.cases[0];
  c.handoff = normalizePlan(fullPlan(c.views[0].instances[0].id));
  const first = await createHandoff(doc, c.id);
  const task = { ...c.handoff.taskContract, outcome: 'Different export-specific outcome' };
  const second = await createHandoff(doc, c.id, { taskContract: task });
  assert.equal(first.source.planOrigin, 'embedded'); assert.equal(second.source.planOrigin, 'export-options');
  assert.equal(first.source.revisionDigest, second.source.revisionDigest);
  assert.notEqual(first.planDigest, second.planDigest); assert.notEqual(first.integrity.digest, second.integrity.digest);
  assert.equal(second.useCase.handoff.taskContract.outcome, c.handoff.taskContract.outcome);
  assert.equal(second.taskContract.outcome, task.outcome);
  assert.ok((await verifyHandoff(second)).valid);
});

test('tampering with task requirements or graph metadata invalidates digests', async () => {
  const doc = seed(), c = doc.cases[0], h = await createHandoff(doc, c.id, fullPlan(c.views[0].instances[0].id));
  const taskChanged = clone(h); taskChanged.taskContract.invariants.push('New invariant');
  const a = await verifyHandoff(taskChanged);
  assert.equal(a.valid, false); assert.equal(a.digestMatches, false); assert.equal(a.planDigestMatches, false); assert.equal(a.sourceDigestMatches, true);
  const graphChanged = clone(h); graphChanged.useCase.views[0].flows[0].permission = 'Changed permission';
  const b = await verifyHandoff(graphChanged);
  assert.equal(b.valid, false); assert.equal(b.sourceDigestMatches, false);
  const forged = clone(h); forged.authority.verifiesHumanApproval = true;
  assert.equal(validateHandoff(forged).valid, false);
});

test('review claims are current and unverified; a review never produces finalization', async () => {
  const doc = seed(), c = doc.cases[0];
  const target = { revisionId: c.revisionId, digest: await revisionDigest(doc, c) };
  await recordLocalReview(doc, c.id, target, 'Example owner', 'approve');
  const h = await createHandoff(doc, c.id);
  assert.equal(h.reviewClaims.length, 1);
  assert.equal(h.reviewClaims[0].verification, 'unverified-local-claim');
  assert.equal(h.useCase.reviews.length, 0);
  assert.ok((await verifyHandoff(h)).valid);
  editCase(doc, c.id, 'A later edit', (item) => item.title = 'Updated');
  const next = await createHandoff(doc, c.id);
  assert.equal(next.reviewClaims.length, 0);
});

test('public handoff removes task plans, restricted data, evidence, review and private lineage deterministically', async () => {
  const doc = seed(), c = doc.cases[0], item = c.views[0].instances[0];
  item.classification = 'restricted'; item.label = 'SECRET_COMPONENT';
  c.description = 'SECRET_DESCRIPTION'; c.handoff = fullPlan(item.id); c.handoff.taskContract.outcome = 'SECRET_TASK';
  c.views[0].flows[1].input_contract = 'SECRET_CONTRACT';
  const h = await createHandoff(doc, c.id, { audience: 'public', acceptanceCriteria: ['SECRET_OVERRIDE'] });
  const again = await createHandoff(doc, c.id, { audience: 'public', acceptanceCriteria: ['DIFFERENT_SECRET_OVERRIDE'] });
  for (const term of ['SECRET_', c.revisionId, c.author.principal]) assert.ok(!canonicalStringify(h).includes(term), term);
  assert.equal(h.useCase.handoff, undefined);
  assert.equal(h.source.lineageScope, 'public-derived');
  assert.equal(h.workItems.length, 0);
  assert.equal(canonicalStringify(h), canonicalStringify(again));
  assert.ok((await verifyHandoff(h)).valid);
  assert.ok(validateHandoff(h).warnings.some((message) => message.includes('Public structural derivative')));
  const leak = clone(h); leak.useCase.views[0].instances[0].description = 'SECRET_LEAK';
  assert.equal(validateHandoff(leak).valid, false);
});

test('incomplete task contract is a valid draft with explicit warnings, never inferred from diagram arrows', async () => {
  const doc = seed(), h = await createHandoff(doc, doc.cases[0].id);
  assert.equal(h.workItems.length, 0); assert.equal(h.dependencies.length, 0);
  assert.equal(h.taskContract.outcome, '');
  const result = await verifyHandoff(h);
  assert.equal(result.valid, true); assert.ok(result.warnings.length >= 7);
});

test('plan rejects unknown fields, missing work references, cycles and out-of-scope components', async () => {
  assert.throws(() => normalizePlan({ command: 'execute this' }), /unknown field/);
  assert.throws(() => safeParsePlan('{"workItems":[{"id":"WORK-1","title":"Test","dependsOn":["MISSING"]}]}'), /unknown work item/);
  const cycle = { workItems: [{ id: 'ONE', title: 'One', dependsOn: ['TWO'] }, { id: 'TWO', title: 'Two', dependsOn: ['ONE'] }] };
  assert.equal(validatePlan(cycle).valid, false);
  const doc = seed(), c = doc.cases[0], plan = fullPlan('MISSING');
  await assert.rejects(createHandoff(doc, c.id, plan), /unknown component/);
});

test('safe JSON routines reject prototype keys, accessor execution, deep objects and lossy data', () => {
  for (const input of ['{"__proto__":{"polluted":true}}', '{"taskContract":{"constructor":{}}}', '{"taskContract":{"scope":{"prototype":{}}}}']) assert.throws(() => safeParsePlan(input), /unsafe prototype key/);
  let called = false;
  const getter = Object.defineProperty({}, 'taskContract', { enumerable: true, get() { called = true; return {}; } });
  assert.throws(() => normalizePlan(getter), /accessors/); assert.equal(called, false);
  assert.throws(() => canonicalStringify({ number: NaN }), /plain JSON/);
  assert.throws(() => canonicalStringify({ now: new Date() }), /plain JSON/);
  const deep = {}; let at = deep; for (let i = 0; i < 55; i++) { at.child = {}; at = at.child; }
  assert.throws(() => canonicalStringify(deep), /nesting/);
  assert.equal({}.polluted, undefined);
});

test('Markdown contains the exact complete payload and safely fences authored markup', async () => {
  const doc = seed(), c = doc.cases[0];
  c.views[0].flows[0].input_contract = '```\n<script>malicious</script>\n```';
  c.title = '[Unexpected link](javascript:alert(1))';
  const h = await createHandoff(doc, c.id), md = renderHandoffMarkdown(h);
  assert.equal((md.match(/^```/gm) ?? []).length, 2);
  assert.ok(md.includes('\\[Unexpected link\\]'));
  const json = md.slice(md.indexOf('```json\n') + 8, md.lastIndexOf('\n```'));
  assert.equal(canonicalStringify(JSON.parse(json)), canonicalStringify(h));
});

test('invalid evidence subjects and dangling graph endpoints prevent handoff export', async () => {
  const doc = seed(), c = doc.cases[0];
  doc.evidence.push({ id: 'E-BAD', caseId: c.id, revision: c.revision, subject: 'MISSING', source: 'docs/evidence.md' });
  await assert.rejects(createHandoff(doc, c.id), /not bound/);
  doc.evidence = []; c.views[0].flows[0].target = 'MISSING';
  await assert.rejects(createHandoff(doc, c.id), /invalid architecture/);
});

test('task plan digest is stable across object key order and changes when criteria change', async () => {
  const one = { taskContract: { outcome: 'A', invariants: ['B'] } }, two = { taskContract: { invariants: ['B'], outcome: 'A' } };
  assert.equal(await taskPlanDigest(one), await taskPlanDigest(two));
  two.acceptanceCriteria = ['C']; assert.notEqual(await taskPlanDigest(one), await taskPlanDigest(two));
});

test('XML attribute whitespace roundtrip preserves source digest and current review binding', async () => {
  const doc = seed(), c = doc.cases[0], text = 'line one\nline two\tcolumn\rcarriage\r\npaired';
  c.views[0].flows[0].input_contract = text;
  c.description = text;
  c.handoff = normalizePlan(fullPlan(c.views[0].instances[0].id));
  c.handoff.workItems[0].description = text;
  const before = await revisionDigest(doc, c);
  await recordLocalReview(doc, c.id, { revisionId: c.revisionId, digest: before }, 'Reviewer', 'approve');
  const xml = toDrawio(doc);
  assert.ok(xml.includes('&#xA;') && xml.includes('&#xD;') && xml.includes('&#x9;'));
  const restored = fromDrawio(xml, ProfileDOMParser), next = restored.cases[0];
  assert.equal(next.revisionId, c.revisionId);
  assert.equal(next.description, text);
  assert.equal(next.views[0].flows[0].input_contract, text);
  assert.equal(next.handoff.workItems[0].description, text);
  assert.equal(await revisionDigest(restored, next), before);
  const handoff = await createHandoff(restored, next.id);
  assert.equal(handoff.reviewClaims.length, 1);
  assert.equal(handoff.reviewClaims[0].contentDigest, before);
  assert.ok((await verifyHandoff(handoff)).valid);
});

test('embedded origin must match the source plan even when altered package digests are recomputed', async () => {
  const doc = seed(), c = doc.cases[0];
  c.handoff = normalizePlan(fullPlan(c.views[0].instances[0].id));
  const h = await createHandoff(doc, c.id);
  h.taskContract.outcome = 'A different export plan falsely claiming embedded origin';
  h.planDigest = await taskPlanDigest({ taskContract: h.taskContract, workItems: h.workItems, dependencies: h.dependencies, acceptanceCriteria: h.acceptanceCriteria });
  const payload = { ...h }; delete payload.integrity;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalStringify(payload)));
  h.integrity.digest = [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
  const report = await verifyHandoff(h);
  assert.equal(report.valid, false);
  assert.ok(report.errors.some(message => message.includes('Embedded plan provenance')));
});
