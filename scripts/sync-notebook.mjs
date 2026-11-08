import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('public', { recursive: true });
const [runner, policy] = await Promise.all([
  readFile('automation-runner/runner.mjs', 'utf8'),
  readFile('automation-runner/youtube-policy.mjs', 'utf8'),
]);
const importLine = "import { runYoutubePlayerFallback } from './youtube-policy.mjs';";
if (!runner.includes(importLine)) throw new Error('YouTube policy import missing from runner');
const bundledRunner = runner.replace(importLine, policy.replace(/^export /gm, ''));
await Promise.all([
  copyFile(
    'automation-runner/notebook/moments_youtube_colab.ipynb',
    'public/moments_youtube_setup.ipynb',
  ),
  writeFile('public/moments-runner.mjs', bundledRunner),
]);
