import { mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('public', { recursive: true });
const [runner, policy] = await Promise.all([
  readFile('automation-runner/runner.mjs', 'utf8'),
  readFile('automation-runner/youtube-policy.mjs', 'utf8'),
]);
const importLine = "import { runYoutubePlayerFallback } from './youtube-policy.mjs';";
if (!runner.includes(importLine)) throw new Error('YouTube policy import missing from runner');
const bundledRunner = runner.replace(importLine, policy.replace(/^export /gm, ''));
const notebook = JSON.parse(await readFile('automation-runner/notebook/moments_youtube_colab.ipynb', 'utf8'));
const embeddedRunner = Buffer.from(bundledRunner).toString('base64');
let embedded = false;
for (const cell of notebook.cells) {
  if (cell.cell_type !== 'code') continue;
  cell.source = cell.source.map((line) => {
    if (!line.includes('__MOMENTS_RUNNER_SOURCE_B64__')) return line;
    embedded = true;
    return line.replace('__MOMENTS_RUNNER_SOURCE_B64__', embeddedRunner);
  });
}
if (!embedded) throw new Error('Embedded runner placeholder missing from the Colab notebook');
await mkdir('public', { recursive: true });
await Promise.all([
  writeFile('public/moments_youtube_setup.ipynb', JSON.stringify(notebook, null, 1) + '\n'),
  // Keep older private notebook copies working while the new template embeds this bundle.
  writeFile('public/moments-runner.mjs', bundledRunner),
]);
