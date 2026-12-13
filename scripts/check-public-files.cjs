const { spawnSync } = require('node:child_process');
const { readFileSync, realpathSync } = require('node:fs');
const path = require('node:path');

const appRoot = realpathSync(path.join(__dirname, '..'));
const listPath = '.github/public-files.txt';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function git(args, failure) {
  const result = spawnSync('git', args, { cwd: appRoot });
  if (result.status !== 0) {
    throw new Error(result.error ? `${failure} (${result.error.code})` : failure);
  }
  return result.stdout;
}

function check() {
  const rootError = 'Run this check from the root of the separate konspekt-app Git repository.';
  if (realpathSync(process.cwd()) !== appRoot) throw new Error(rootError);
  const top = utf8.decode(git(['rev-parse', '--show-toplevel'], rootError)).replace(/\r?\n$/, '');
  if (realpathSync(top) !== appRoot) throw new Error(rootError);

  const lines = utf8.decode(readFileSync(path.join(appRoot, listPath)))
    .replace(/\r?\n$/, '').split(/\r?\n/);
  const allowed = new Set();
  for (const [index, file] of lines.entries()) {
    if (/[\x00-\x1f\\]/.test(file) || file.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error(`${listPath}:${index + 1}: expected a repository-relative file path.`);
    }
    if (allowed.has(file)) throw new Error(`${listPath}:${index + 1}: duplicate path ${JSON.stringify(file)}.`);
    allowed.add(file);
  }

  const entries = utf8.decode(git(['ls-files', '--cached', '-z'], 'Could not read the Git index.')).split('\0');
  entries.pop(); // The last field after the NUL terminator is empty, as is an empty index.
  const tracked = new Set(entries);
  const unexpected = [...tracked].filter(file => !allowed.has(file)).sort();
  const missing = [...allowed].filter(file => !tracked.has(file)).sort();
  if (unexpected.length || missing.length) {
    for (const file of unexpected) console.error(`Not allowed but tracked: ${JSON.stringify(file)}`);
    for (const file of missing) console.error(`Allowed but not tracked: ${JSON.stringify(file)}`);
    throw new Error(`The Git index must contain exactly the paths in ${listPath}.`);
  }
  console.log(`Public file list matches the Git index (${tracked.size} paths).`);
}

try {
  check();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
