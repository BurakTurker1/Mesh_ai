import type { JobType } from '../src/job-types';

export type GeneratedTextureRole = 'base-color' | 'metallic-roughness' | 'normal';

export function generatedTexturePath(type: JobType, result: unknown, role: GeneratedTextureRole): string | undefined {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return undefined;
  const root = result as Record<string, unknown>;
  if (role === 'base-color' && type === 'texture-bake' && root.bake && typeof root.bake === 'object') {
    const value = (root.bake as Record<string, unknown>).texturePath;
    return typeof value === 'string' ? value : undefined;
  }
  if (type === 'pbr-map-generation' && root.pbr && typeof root.pbr === 'object') {
    const pbr = root.pbr as Record<string, unknown>;
    const value = role === 'metallic-roughness' ? pbr.metallicRoughnessPath : role === 'normal' ? pbr.normalPath : undefined;
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}

export function validatePreviewPng(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.byteLength < 24 || bytes.byteLength > 32 * 1024 * 1024 || Buffer.from(bytes.subarray(0, 8)).toString('hex') !== '89504e470d0a1a0a') throw new Error('Texture PNG imzası veya boyutu geçersiz.');
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.readUInt32BE(16); const height = view.readUInt32BE(20);
  if (![512, 1024, 2048].includes(width) || width !== height) throw new Error('Texture çözünürlüğü desteklenmiyor.');
  return { width, height };
}
