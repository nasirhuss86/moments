import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('public', { recursive: true });
await copyFile(
  'automation-runner/notebook/moments_youtube_colab.ipynb',
  'public/moments_youtube_setup.ipynb',
);
