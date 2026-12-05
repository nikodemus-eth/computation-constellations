import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildReleasePackages } from '../scripts/package-web.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'cc-package-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    'package.json': JSON.stringify({ name: 'fixture', version: '0.4.0-alpha.1', devDependencies: { unused: '1.0.0' } }),
    'LICENSE': 'Synthetic license fixture\n',
    'README.md': 'Synthetic readme\n',
    'AGENTS.md': 'Synthetic agent instructions\n',
    'CONTRIBUTING.md': 'Synthetic contribution guide\n',
    'CHANGELOG.md': 'Synthetic release notes\n',
    'server.mjs': 'export {};\n',
    'index.html': '<!doctype html>\n',
    'styles.css': ':root {}\n',
    'src/app.js': 'export {};\n',
    'src/model.js': 'export {};\n',
    'src/io.js': 'export {};\n',
    'src/handoff.js': 'export {};\n',
    'schemas/handoff.schema.json': '{}\n',
    'scripts/cc.mjs': 'import "./profile-xml.mjs";\n',
    'scripts/profile-xml.mjs': 'export {};\n',
    'docs/quickstart.md': '# Quick start\n',
    'docs/agent-guide.md': '# Agent guide\n',
    'docs/examples/support-request-routing.drawio': '<mxfile/>\n',
    'docs/examples/support-request-routing.plan.json': '{}\n',
    'docs/examples/support-request-rules.md': 'Synthetic support rules\n',
    '.github/workflows/ci.yml': 'name: CI\n',
    '.env': 'PRIVATE_ROOT_VALUE\n',
    'src/.env': 'PRIVATE_NESTED_VALUE\n',
    'node_modules/private.txt': 'DEPENDENCY_VALUE\n',
    'output/private.txt': 'LOCAL_OUTPUT_VALUE\n',
  };
  for (const [name, contents] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), contents);
  }
  return root;
}

// Inspect the ZIP's stored local entries independently of its encoder.
function entries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const result = new Map();
  let position = 0;
  while (view.getUint32(position, true) === 0x04034b50) {
    assert.equal(view.getUint16(position + 8, true), 0, 'archive uses portable stored entries');
    const length = view.getUint32(position + 18, true);
    const nameLength = view.getUint16(position + 26, true);
    const extraLength = view.getUint16(position + 28, true);
    const name = bytes.subarray(position + 30, position + 30 + nameLength).toString('utf8');
    const start = position + 30 + nameLength + extraLength;
    result.set(name, bytes.subarray(start, start + length));
    position = start + length;
  }
  assert.equal(view.getUint32(position, true), 0x02014b50, 'ZIP has a central directory');
  return result;
}

test('release packages include runnable browser inputs and source contracts, and exclude local material', async t => {
  const root = await fixture(t);
  const manifest = await buildReleasePackages({ root });
  const base = 'Computation-Constellations-0.4.0-alpha.1-';
  for (const artifact of manifest.artifacts) {
    const bytes = await readFile(join(root, 'dist', artifact.file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), artifact.sha256);
    assert.equal(bytes.length, artifact.bytes);
    const files = entries(bytes);
    const prefix = base + artifact.edition + '/';
    for (const name of ['LICENSE', 'AGENTS.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'server.mjs', 'src/app.js', 'src/handoff.js',
      'schemas/handoff.schema.json', 'scripts/cc.mjs', 'scripts/profile-xml.mjs',
      'docs/quickstart.md', 'docs/agent-guide.md', 'docs/examples/support-request-routing.plan.json', 'docs/examples/support-request-rules.md']) {
      assert.ok(files.has(prefix + name), `includes ${name}`);
    }
    assert.equal(files.size, artifact.files);
    assert.ok(!bytes.includes(Buffer.from('PRIVATE_')));
    assert.ok(!bytes.includes(Buffer.from('DEPENDENCY_VALUE')));
    assert.ok(!bytes.includes(Buffer.from('LOCAL_OUTPUT_VALUE')));
    if (artifact.edition === 'web') {
      const pkg = JSON.parse(files.get(prefix + 'package.json'));
      assert.deepEqual(pkg.scripts, { start: 'node server.mjs', cc: 'node scripts/cc.mjs' });
      assert.deepEqual(pkg.bin, { cc: 'scripts/cc.mjs' });
      assert.equal(pkg.dependencies, undefined);
      assert.equal(pkg.devDependencies, undefined);
      assert.ok(files.has(prefix + 'START-HERE.txt'));
      assert.match(files.get(prefix + 'START-HERE.txt').toString('utf8'), /node scripts\/cc\.mjs verify/);
    } else {
      assert.ok(files.has(prefix + 'AGENTS.md'));
      assert.ok(files.has(prefix + '.github/workflows/ci.yml'));
    }
  }
  const sums = await readFile(join(root, 'dist', 'SHA256SUMS-web.txt'), 'utf8');
  for (const line of sums.trim().split('\n')) {
    const [digest, name] = line.split('  ');
    const bytes = await readFile(join(root, 'dist', name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
  }
});

test('browser and source packages are byte-reproducible despite changed file modification times', async t => {
  const root = await fixture(t);
  const first = await buildReleasePackages({ root, outDir: join(root, 'build-one') });
  await utimes(join(root, 'src/app.js'), new Date('2000-01-01'), new Date('2030-01-01'));
  const second = await buildReleasePackages({ root, outDir: join(root, 'build-two') });
  assert.deepEqual(first, second);
  for (const item of first.artifacts) {
    assert.deepEqual(await readFile(join(root, 'build-one', item.file)), await readFile(join(root, 'build-two', item.file)));
  }
});

test('packaging fails for missing runtime inputs and for symlinks into another directory', async t => {
  const root = await fixture(t);
  await assert.rejects(buildReleasePackages({ root, outDir: join(root, 'docs/release') }), /outside the packaged input roots/);
  for (const name of ['src/app.js', 'src/handoff.js', 'schemas/handoff.schema.json',
    'scripts/cc.mjs', 'scripts/profile-xml.mjs', 'docs/examples/support-request-routing.plan.json']) {
    const original = await readFile(join(root, name));
    await rm(join(root, name));
    await assert.rejects(buildReleasePackages({ root }), error => error.message === `Missing regular release input: ${name}`);
    await writeFile(join(root, name), original);
  }
  try {
    await symlink(join(root, '.env'), join(root, 'src/leak.js'));
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('This Windows account cannot create symlinks.');
    throw error;
  }
  await assert.rejects(buildReleasePackages({ root }), /Release input is a symlink: src\/leak.js/);
});
