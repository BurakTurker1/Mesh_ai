import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

function validateSelfContainedGlb(buffer: ArrayBuffer): void {
  const view = new DataView(buffer);
  let offset = 12;
  let json: Record<string, unknown> | undefined;
  let binaryLength = 0;
  while (offset < buffer.byteLength) {
    if (offset + 8 > buffer.byteLength) throw new Error('GLB bölüm başlığı eksik.');
    const length = view.getUint32(offset, true); const type = view.getUint32(offset + 4, true); const start = offset + 8;
    if (length % 4 !== 0 || start + length > buffer.byteLength) throw new Error('GLB bölüm boyutu geçersiz.');
    if (type === 0x4e4f534a && !json) {
      try { json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, length)).replace(/[\u0000\u0020]+$/g, '')) as Record<string, unknown>; }
      catch { throw new Error('GLB JSON verisi okunamadı.'); }
    } else if (type === 0x004e4942) binaryLength = length;
    offset = start + length;
  }
  if (!json || binaryLength === 0) throw new Error('Dışa aktarılan GLB eksik JSON veya ikili veri içeriyor.');
  const buffers = Array.isArray(json.buffers) ? json.buffers : [];
  const views = Array.isArray(json.bufferViews) ? json.bufferViews : [];
  const images = Array.isArray(json.images) ? json.images : [];
  const textures = Array.isArray(json.textures) ? json.textures : [];
  if (buffers.length !== 1 || !buffers[0] || typeof buffers[0] !== 'object' || 'uri' in buffers[0]) throw new Error('GLB ikili kaynak dış dosyaya başvuruyor.');
  const declaredBufferLength = (buffers[0] as Record<string, unknown>).byteLength;
  if (!Number.isSafeInteger(declaredBufferLength) || Number(declaredBufferLength) < 1 || Number(declaredBufferLength) > binaryLength || binaryLength - Number(declaredBufferLength) > 3) throw new Error('GLB ikili buffer boyutu geçersiz.');
  for (const view of views) {
    if (!view || typeof view !== 'object') throw new Error('GLB bufferView geçersiz.');
    const entry = view as Record<string, unknown>; const bufferIndex = entry.buffer ?? 0; const byteOffset = entry.byteOffset ?? 0;
    if (bufferIndex !== 0 || !Number.isSafeInteger(byteOffset) || Number(byteOffset) < 0 || !Number.isSafeInteger(entry.byteLength) || Number(entry.byteLength) < 1 || Number(byteOffset) + Number(entry.byteLength) > Number(declaredBufferLength)) throw new Error('GLB bufferView sınırları geçersiz.');
  }
  for (const image of images) {
    if (!image || typeof image !== 'object' || 'uri' in image) throw new Error('Texture GLB içine gömülmemiş.');
    const entry = image as Record<string, unknown>;
    if (typeof entry.mimeType !== 'string' || !['image/png', 'image/jpeg'].includes(entry.mimeType) || !Number.isInteger(entry.bufferView) || Number(entry.bufferView) < 0 || Number(entry.bufferView) >= views.length) throw new Error('GLB içindeki texture referansı geçersiz.');
    const bufferView = views[Number(entry.bufferView)];
    if (!bufferView || typeof bufferView !== 'object' || ((bufferView as Record<string, unknown>).buffer ?? 0) !== 0) throw new Error('GLB texture bufferView geçersiz.');
  }
  for (const texture of textures) {
    if (!texture || typeof texture !== 'object' || !Number.isInteger((texture as Record<string, unknown>).source) || Number((texture as Record<string, unknown>).source) < 0 || Number((texture as Record<string, unknown>).source) >= images.length) throw new Error('GLB texture görsel referansı geçersiz.');
    const sampler = (texture as Record<string, unknown>).sampler;
    if (sampler !== undefined && (!Number.isInteger(sampler) || Number(sampler) < 0 || Number(sampler) >= (Array.isArray(json.samplers) ? json.samplers.length : 0))) throw new Error('GLB sampler referansı geçersiz.');
  }
  for (const material of Array.isArray(json.materials) ? json.materials : []) {
    if (!material || typeof material !== 'object') throw new Error('GLB materyali geçersiz.');
    const mat = material as Record<string, unknown>;
    const pbr = mat.pbrMetallicRoughness && typeof mat.pbrMetallicRoughness === 'object' ? mat.pbrMetallicRoughness as Record<string, unknown> : {};
    const slots = [pbr.baseColorTexture, pbr.metallicRoughnessTexture, mat.normalTexture, mat.occlusionTexture, mat.emissiveTexture];
    for (const slot of slots) if (slot !== undefined) {
      if (!slot || typeof slot !== 'object' || !Number.isInteger((slot as Record<string, unknown>).index) || Number((slot as Record<string, unknown>).index) < 0 || Number((slot as Record<string, unknown>).index) >= textures.length) throw new Error('GLB materyal texture referansı geçersiz.');
    }
  }
}

/** Serialize only the editable model root. Shared source materials are cloned once,
 * so exporter work cannot mutate the live scene and shared references stay shared. */
export async function exportEditedModelGlb(root: THREE.Object3D): Promise<Uint8Array> {
  const copy = root.clone(true);
  const exportScene = new THREE.Scene();
  exportScene.add(copy);
  const materials = new Map<THREE.Material, THREE.Material>();
  copy.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const cloneMaterial = (source: THREE.Material) => {
      let cloned = materials.get(source);
      if (!cloned) { cloned = source.clone(); materials.set(source, cloned); }
      return cloned;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cloneMaterial) : cloneMaterial(mesh.material);
  });
  try {
    const result = await new GLTFExporter().parseAsync(exportScene, { binary: true });
    if (!(result instanceof ArrayBuffer) || result.byteLength < 12) throw new Error('GLB çıktısı boş veya geçersiz.');
    const bytes = new Uint8Array(result);
    if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'glTF' || new DataView(result).getUint32(4, true) !== 2 || new DataView(result).getUint32(8, true) !== bytes.byteLength) throw new Error('GLB başlığı doğrulanamadı.');
    validateSelfContainedGlb(result);
    return bytes;
  } finally {
    for (const material of materials.values()) material.dispose();
  }
}
