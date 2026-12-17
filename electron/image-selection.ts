import fs from 'node:fs';
import path from 'node:path';
import { assertImageSignature, assertRegularFile, HUNYUAN_IMAGE_EXTENSIONS } from './security';

export function validateHunyuanImageSelection(filePath: string): string {
  const safePath = assertRegularFile(filePath, HUNYUAN_IMAGE_EXTENSIONS, 'Kaynak');
  const stat = fs.statSync(safePath);
  if (stat.size < 16 || stat.size > 100 * 1024 * 1024) throw new Error('Görsel boş veya 100 MiB sınırını aşıyor.');
  assertImageSignature(safePath);
  if (!HUNYUAN_IMAGE_EXTENSIONS.has(path.extname(safePath).toLowerCase())) throw new Error('Hunyuan3D görsel biçimi desteklenmiyor.');
  return safePath;
}
