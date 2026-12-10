
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function compareImages(imageA, imageB, outputDir, threshold = 0) {
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255) {
    throw new Error('Порог должен быть целым числом от 0 до 255');
  }

  const a = await sharp(imageA).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const b = await sharp(imageB).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  if (
    a.info.width !== b.info.width ||
    a.info.height !== b.info.height ||
    a.info.channels !== 3 ||
    b.info.channels !== 3
  ) {
    throw new Error('Изображения должны быть RGB и иметь одинаковые размеры');
  }

  const { width, height } = a.info;
  const diff = Buffer.alloc(width * height * 3);
  let changedPixels = 0;
  let minX = width, minY = height, maxX = -1, maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const difference = Math.max(
        Math.abs(a.data[i] - b.data[i]),
        Math.abs(a.data[i + 1] - b.data[i + 1]),
        Math.abs(a.data[i + 2] - b.data[i + 2])
      );

      if (difference > threshold) {
        diff[i] = 255;
        diff[i + 1] = 0;
        diff[i + 2] = 0;
        changedPixels++;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }

  await fs.mkdir(outputDir, { recursive: true });

  await sharp(diff, {
    raw: { width, height, channels: 3 }
  }).png().toFile(path.join(outputDir, 'diff.png'));

  const report = {
    width,
    height,
    threshold,
    changedPixels,
    fraction: changedPixels / (width * height),
    bounds: changedPixels === 0
      ? null
      : {
          x: minX,
          y: minY,
          width: maxX - minX + 1,
          height: maxY - minY + 1
        }
  };

  await fs.writeFile(
    path.join(outputDir, 'report.json'),
    JSON.stringify(report, null, 2)
  );

  return report;
}
