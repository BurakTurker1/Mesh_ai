import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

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
    return bytes;
  } finally {
    for (const material of materials.values()) material.dispose();
  }
}
