import path from 'node:path';
import { assertContainedFile, readFileOnce, validateGlbBytes } from './security';

const glbExtensions = new Set(['.glb']);
const MODEL_READ_LIMIT = 100 * 1024 * 1024;

export function resolveReadableModelPath(
  filePath: unknown,
  libraryRoot: string,
  generatedRoot: string,
  authorizeGeneratedPath: (realPath: string) => boolean,
): string {
  if (typeof filePath !== 'string' || filePath.length > 4096 || !path.isAbsolute(filePath)) throw new Error('Model yolu geçersiz.');
  try {
    return assertContainedFile(libraryRoot, filePath, glbExtensions, 'Kütüphane modeli');
  } catch {
    // Generated files are exposed only when an active-scope completed job owns the exact path.
  }
  const generatedPath = assertContainedFile(generatedRoot, filePath, glbExtensions, 'Üretilmiş model');
  if (!authorizeGeneratedPath(generatedPath)) throw new Error('Üretilmiş model bu açık proje kapsamında kullanılamıyor.');
  return generatedPath;
}

export function readValidatedModel(filePath: string): Uint8Array {
  const bytes = readFileOnce(filePath, MODEL_READ_LIMIT);
  validateGlbBytes(bytes);
  return new Uint8Array(bytes);
}
