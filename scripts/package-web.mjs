import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, lstat, writeFile } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipFiles } from '../src/io.js';

const required = [
  'LICENSE', 'README.md', 'package.json', 'server.mjs', 'index.html', 'styles.css',
  'src/app.js', 'src/model.js', 'src/io.js', 'src/handoff.js',
  'schemas/handoff.schema.json', 'scripts/cc.mjs', 'scripts/profile-xml.mjs',
  'docs/quickstart.md', 'docs/agent-guide.md',
  'docs/examples/support-request-routing.drawio',
  'docs/examples/support-request-routing.plan.json', 'docs/examples/support-request-rules.md',
];
const sourceRoots = [
  '.gitignore', '.github', 'AGENTS.md', 'LICENSE', 'README.md', 'CONTRIBUTING.md', 'CHANGELOG.md',
  'package.json', 'package-lock.json', 'electron-builder.yml', 'server.mjs',
  'index.html', 'styles.css', 'src', 'schemas', 'scripts', 'tests', 'desktop', 'docs',
];
const webRoots = [
  'AGENTS.md', 'LICENSE', 'README.md', 'CONTRIBUTING.md', 'CHANGELOG.md',
  'package.json', 'server.mjs', 'index.html', 'styles.css',
  'src', 'schemas', 'scripts/cc.mjs', 'scripts/profile-xml.mjs', 'docs',
];
const hash = value => createHash('sha256').update(value).digest('hex');

// Explicit roots keep profiles, credentials, dependencies and build output out of releases.
// Reject symlinks rather than following paths outside the checkout.
async function collect(root, roots) {
  const files = new Map();
  async function visit(name) {
    const full = resolve(root, name);
    const info = await lstat(full).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) return;
    if (info.isSymbolicLink()) throw new Error(`Release input is a symlink: ${name}`);
    if (info.isDirectory()) {
      for (const child of (await readdir(full)).sort()) {
        if (child.startsWith('.') || child === 'node_modules') continue;
        await visit(`${name}/${child}`);
      }
    } else if (info.isFile()) {
      files.set(name.split(sep).join('/'), await readFile(full));
    } else {
      throw new Error(`Release input is not a regular file: ${name}`);
    }
  }
  for (const name of roots) await visit(name);
  return new Map([...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

export async function buildReleasePackages({ root = process.cwd(), outDir = resolve(root, 'dist') } = {}) {
  root = resolve(root);
  outDir = resolve(outDir);
  const packageFile = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
  const version = packageFile.version;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error('package.json needs a safe semantic release version.');
  }
  for (const name of required) {
    const info = await lstat(resolve(root, name)).catch(() => null);
    if (!info?.isFile() || info.isSymbolicLink()) throw new Error(`Missing regular release input: ${name}`);
  }
  const outputWithinInputs = sourceRoots.some(name => {
    const suffix = relative(resolve(root, name), outDir);
    return suffix === '' || (suffix !== '..' && !suffix.startsWith(`..${sep}`) && !suffix.startsWith(sep));
  });
  if (outputWithinInputs) throw new Error('Release output must be outside the packaged input roots.');
  await mkdir(outDir, { recursive: true });
  const artifacts = [];
  for (const [edition, roots] of [['web', webRoots], ['source', sourceRoots]]) {
    const base = `Computation-Constellations-${version}-${edition}`;
    const contents = await collect(root, roots);
    if (edition === 'web') {
      contents.set('package.json', JSON.stringify({
        name: packageFile.name,
        version,
        private: true,
        type: 'module',
        license: 'Apache-2.0',
        engines: { node: '>=22' },
        scripts: { start: 'node server.mjs', cc: 'node scripts/cc.mjs' },
        bin: { cc: 'scripts/cc.mjs' },
      }, null, 2) + '\n');
      contents.set('START-HERE.txt', [
        `Computation Constellations ${version}`,
        '',
        '1. Extract this entire archive.',
        '2. Install Node.js 22 or later if it is not already installed.',
        '3. In this folder, run: node server.mjs',
        '4. Open http://127.0.0.1:4173 in a browser.',
        '',
        'No npm install, account, API key or Internet connection is required to use the app.',
        'Keep the terminal open. Stop the server with Ctrl+C when finished.',
        'See docs/quickstart.md for the five-minute example and portable backups.',
        '',
        'The offline command-line interface is also included:',
        '  node scripts/cc.mjs --help',
        '  node scripts/cc.mjs inspect docs/examples/support-request-routing.drawio',
        '  node scripts/cc.mjs verify path/to/your-handoff.json',
        'See docs/agent-guide.md for exports, digest verification and automation.',
        'CLI commands also work without npm install or a running browser/server.',
        'The source.zip download additionally includes tests and desktop build scripts.',
        'This archive is ordinary source. It does not include Node.js or a desktop runtime.',
        '',
      ].join('\n'));
      contents.set('start-windows.cmd', '@echo off\r\ncd /d "%~dp0"\r\nnode server.mjs\r\npause\r\n');
      contents.set('start-unix.sh', '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nexec node server.mjs\n');
    }
    const entries = Object.fromEntries([...contents].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([name, bytes]) => [`${base}/${name}`, bytes]));
    const archive = zipFiles(entries);
    const file = `${base}.zip`;
    await writeFile(resolve(outDir, file), archive);
    artifacts.push({ file, edition, bytes: archive.length, sha256: hash(archive), files: Object.keys(entries).length });
  }
  const manifest = {
    version,
    license: 'Apache-2.0',
    node: '>=22',
    runtimeDependenciesIncluded: false,
    reproducibility: 'Sorted paths and fixed ZIP timestamps; identical input bytes produce identical archives.',
    verification: 'Package generation is not browser, native desktop, or external editor runtime certification.',
    artifacts,
  };
  const manifestText = JSON.stringify(manifest, null, 2) + '\n';
  await writeFile(resolve(outDir, 'web-release-manifest.json'), manifestText);
  const checksumLines = [
    ...artifacts.map(item => `${item.sha256}  ${item.file}`),
    `${hash(manifestText)}  web-release-manifest.json`,
  ];
  await writeFile(resolve(outDir, 'SHA256SUMS-web.txt'), checksumLines.join('\n') + '\n');
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const manifest = await buildReleasePackages();
    for (const item of manifest.artifacts) console.log(`${item.file} (${item.bytes} bytes) ${item.sha256}`);
  } catch (error) {
    console.error(`Release packaging failed: ${error.message}`);
    process.exitCode = 1;
  }
}
