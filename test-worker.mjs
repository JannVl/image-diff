
import sharp from 'sharp';
import { compareImages } from './worker.mjs';
import fs from 'node:fs/promises';

await fs.mkdir('jobs/test', { recursive: true });

const imageA = Buffer.alloc(4 * 4 * 3, 0);
const imageB = Buffer.alloc(4 * 4 * 3, 0);

// Меняем один пиксель с координатами (1, 1).
const pixel = (1 * 4 + 1) * 3;
imageB[pixel] = 255;

await sharp(imageA, {
  raw: { width: 4, height: 4, channels: 3 }
}).png().toFile('jobs/test/a.png');

await sharp(imageB, {
  raw: { width: 4, height: 4, channels: 3 }
}).png().toFile('jobs/test/b.png');

const result = await compareImages(
  'jobs/test/a.png',
  'jobs/test/b.png',
  'jobs/test/result',
  0
);

console.log('Результат сравнения:');
console.log(JSON.stringify(result, null, 2));
