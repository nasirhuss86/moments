import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('public', { recursive: true });
await Promise.all([
  copyFile(
    'automation-runner/notebook/moments_youtube_colab.ipynb',
    'public/moments_youtube_setup.ipynb',
  ),
  copyFile(
    'automation-runner/runner.mjs',
    'public/moments-runner.mjs',
  ),
]);
