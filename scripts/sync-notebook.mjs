import { mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('public', { recursive: true });
const [runner, policy] = await Promise.all([
  readFile('automation-runner/runner.mjs', 'utf8'),
  readFile('automation-runner/youtube-policy.mjs', 'utf8'),
]);
const importLine = /^import \{[^}]+\} from '\.\/youtube-policy\.mjs';$/m;
if (!importLine.test(runner)) throw new Error('YouTube policy import missing from runner');
const bundledRunner = runner.replace(importLine, () => policy.replace(/^﻿/, '').replace(/^export /gm, ''));
if (bundledRunner.includes('./youtube-policy.mjs')) throw new Error('Runner bundle still imports youtube-policy.mjs');
const notebook = JSON.parse(await readFile('automation-runner/notebook/moments_youtube_colab.ipynb', 'utf8'));
const embeddedRunner = Buffer.from(bundledRunner).toString('base64');
const placeholder = '__MOMENTS_RUNNER_SOURCE_B64__';
const isBundleCell = (cell) => cell.cell_type === 'code'
  && cell.metadata?.cellView === 'form'
  && cell.source[0]?.startsWith('#@title Internal runner bundle');
const holders = notebook.cells.filter((cell) => cell.source.join('').includes(placeholder));
if (holders.length !== 1 || !isBundleCell(holders[0])) {
  throw new Error('Runner placeholder must appear only in the collapsed internal runner bundle cell');
}
holders[0].source = holders[0].source.map((line) => line.replace(placeholder, embeddedRunner));
// Run all must define the bundle before the cell that writes and launches it.
const bundleIndex = notebook.cells.indexOf(holders[0]);
const launchIndex = notebook.cells.findIndex((cell) => cell.source.join('').includes('base64.b64decode(RUNNER_SOURCE_B64)'));
if (launchIndex <= bundleIndex) throw new Error('Runner bundle cell must come before the start-runner cell');
await mkdir('public', { recursive: true });
await Promise.all([
  writeFile('public/moments_youtube_setup.ipynb', JSON.stringify(notebook, null, 1) + '\n'),
  // Keep older private notebook copies working while the new template embeds this bundle.
  writeFile('public/moments-runner.mjs', bundledRunner),
]);
