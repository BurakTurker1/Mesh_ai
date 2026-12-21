import { validatePreviewPng } from './texture-preview';
import { validateGlbBytes } from './security';

export type GlbTextureRole = 'base-color' | 'metallic-roughness' | 'normal';

function trimGlbImagePadding(bytes: Buffer): Buffer {
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) throw new Error('Gömülü PNG chunk boyutu geçersiz.');
    if (bytes.toString('ascii', offset + 4, offset + 8) === 'IEND' && length === 0) {
      const padding = bytes.subarray(end);
      if (padding.length > 3 || padding.some((value) => value !== 0)) throw new Error('Gömülü PNG sonu geçersiz.');
      return bytes.subarray(0, end);
    }
    offset = end;
  }
  throw new Error('Gömülü PNG son chunk’ı eksik.');
}

/** Read a baked PNG map from a self-contained GLB. Only bufferView-backed PNGs are accepted. */
export function extractGlbTexture(bytes: Buffer, role: GlbTextureRole): { bytes: Buffer; width: number; height: number } {
  validateGlbBytes(bytes);
  let offset = 12;
  let document: Record<string, unknown> | undefined;
  let binary: Buffer | undefined;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new Error('GLB bölümü eksik.');
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (length % 4 !== 0 || start + length > bytes.length) throw new Error('GLB bölüm boyutu geçersiz.');
    if (type === 0x4e4f534a && !document) {
      try { document = JSON.parse(bytes.subarray(start, start + length).toString('utf8').replace(/[\u0000\u0020]+$/g, '')) as Record<string, unknown>; }
      catch { throw new Error('GLB materyal bilgisi okunamadı.'); }
    } else if (type === 0x004e4942 && !binary) binary = bytes.subarray(start, start + length);
    offset = start + length;
  }
  if (!document || !binary) throw new Error('GLB içine gömülü texture verisi bulunamadı.');
  const materials = Array.isArray(document.materials) ? document.materials : [];
  const textures = Array.isArray(document.textures) ? document.textures : [];
  const images = Array.isArray(document.images) ? document.images : [];
  const views = Array.isArray(document.bufferViews) ? document.bufferViews : [];
  let imageIndex: number | undefined;
  for (const candidate of materials) {
    if (!candidate || typeof candidate !== 'object') continue;
    const material = candidate as Record<string, unknown>;
    const pbr = material.pbrMetallicRoughness && typeof material.pbrMetallicRoughness === 'object' ? material.pbrMetallicRoughness as Record<string, unknown> : {};
    const slot = role === 'base-color' ? pbr.baseColorTexture : role === 'metallic-roughness' ? pbr.metallicRoughnessTexture : material.normalTexture;
    if (!slot || typeof slot !== 'object') continue;
    const textureIndex = (slot as Record<string, unknown>).index;
    if (!Number.isInteger(textureIndex) || Number(textureIndex) < 0 || Number(textureIndex) >= textures.length) throw new Error('GLB texture referansı geçersiz.');
    const texture = textures[Number(textureIndex)];
    if (!texture || typeof texture !== 'object') throw new Error('GLB texture referansı geçersiz.');
    const source = (texture as Record<string, unknown>).source;
    if (!Number.isInteger(source) || Number(source) < 0 || Number(source) >= images.length) throw new Error('GLB görsel referansı geçersiz.');
    imageIndex = Number(source);
    break;
  }
  if (imageIndex === undefined) throw new Error(`Projeye gömülü ${role} texture bulunamadı.`);
  const image = images[imageIndex];
  if (!image || typeof image !== 'object' || (image as Record<string, unknown>).mimeType !== 'image/png') throw new Error('Önizleme yalnızca gömülü PNG texture kabul ediyor.');
  const viewIndex = (image as Record<string, unknown>).bufferView;
  if (!Number.isInteger(viewIndex) || Number(viewIndex) < 0 || Number(viewIndex) >= views.length) throw new Error('Gömülü PNG verisi eksik veya bozuk.');
  const view = views[Number(viewIndex)];
  if (!view || typeof view !== 'object') throw new Error('Gömülü PNG verisi eksik veya bozuk.');
  const fields = view as Record<string, unknown>;
  const bufferIndex = fields.buffer ?? 0;
  const byteOffset = fields.byteOffset ?? 0;
  const byteLength = fields.byteLength;
  if (bufferIndex !== 0 || !Number.isSafeInteger(byteOffset) || Number(byteOffset) < 0 || !Number.isSafeInteger(byteLength) || Number(byteLength) < 24 || Number(byteLength) > 32 * 1024 * 1024 || Number(byteOffset) + Number(byteLength) > binary.length) throw new Error('Gömülü PNG aralığı GLB sınırları dışında.');
  const png = trimGlbImagePadding(Buffer.from(binary.subarray(Number(byteOffset), Number(byteOffset) + Number(byteLength))));
  const dimensions = validatePreviewPng(png);
  return { bytes: png, ...dimensions };
}
