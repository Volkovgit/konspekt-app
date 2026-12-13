'use strict';

const { copyFile, mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { build } = require('esbuild');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');

async function main() {
  await mkdir(dist, { recursive: true });
  await build({
    entryPoints: [path.join(root, 'client', 'pages.js')],
    outfile: path.join(dist, 'app.js'),
    bundle: true,
    platform: 'browser',
    minify: true,
  });
  await Promise.all([
    ...['index.html', 'styles.css'].map(name => copyFile(path.join(root, 'public', name), path.join(dist, name))),
    writeFile(path.join(dist, 'version.json'), JSON.stringify({ sha: process.env.RELEASE_SHA || null }) + '\n'),
  ]);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
