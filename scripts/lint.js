#!/usr/bin/env node
/**
 * Zero-dependency lint step for CI.
 *
 * The project deliberately has no npm dependencies (see README → Architectural
 * decisions), so instead of ESLint this script runs the checks that matter most
 * for a codebase this size:
 *
 *   1. Syntax: every .js file must parse (`node --check`).
 *   2. Focused/skipped tests: `it.only`, `describe.only` or `{ only: true }`
 *      would silently skip the rest of the suite in CI.
 *   3. Leftover debugging: `debugger` statements anywhere, and `console.log`
 *      inside src/ (server code must go through the injected logger so lines
 *      carry a level, timestamp and request id). server.js and the seed CLI
 *      are allowed to print.
 *   4. Whitespace hygiene: no tab indentation or trailing whitespace.
 *
 * Exit code 1 if anything fails, so the GitHub Actions job goes red.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DIRS = ['src', 'public/js', 'tests', 'scripts'];
const CONSOLE_ALLOWED = new Set(['src/server.js', 'src/db/seed.js', 'src/lib/logger.js']);

function listJsFiles(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return listJsFiles(rel);
    return entry.name.endsWith('.js') ? [rel.split(path.sep).join('/')] : [];
  });
}

const problems = [];
const files = DIRS.flatMap(listJsFiles);

for (const file of files) {
  const check = spawnSync(process.execPath, ['--check', path.join(ROOT, file)], { encoding: 'utf8' });
  if (check.status !== 0) {
    problems.push(`${file}: syntax error\n${check.stderr.trim()}`);
    continue;
  }

  const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
  lines.forEach((line, i) => {
    const where = `${file}:${i + 1}`;
    // Ignore comment lines and trailing comments so documentation can mention the patterns.
    const isComment = /^\s*(\*|\/\/|\/\*)/.test(line);
    const code = isComment ? '' : line.replace(/\s\/\/.*$/, '');
    if (/\b(it|describe|test)\.only\s*\(/.test(code) || /\bonly:\s*true\b/.test(code)) {
      problems.push(`${where}: focused test (.only) would skip the rest of the suite`);
    }
    if (/^\s*debugger\s*;?\s*$/.test(code)) problems.push(`${where}: debugger statement`);
    if (file.startsWith('src/') && !CONSOLE_ALLOWED.has(file) && /\bconsole\.(log|debug)\s*\(/.test(code)) {
      problems.push(`${where}: console.log in server code — use the injected logger`);
    }
    if (/^\t/.test(line)) problems.push(`${where}: tab indentation (use 2 spaces)`);
    if (/[ \t]+$/.test(line)) problems.push(`${where}: trailing whitespace`);
  });
}

if (problems.length) {
  console.error(`Lint failed with ${problems.length} problem(s):\n`);
  problems.forEach((p) => console.error(`  ✖ ${p}`));
  process.exit(1);
}
console.log(`Lint passed: ${files.length} files checked.`);
