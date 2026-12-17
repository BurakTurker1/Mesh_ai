import * as THREE from 'three';
import type { ModelMaterialOverride } from './types';

export type ModelMaterialBinding = {
  id: string;
  material: THREE.Material;
  name: string;
  type: string;
  meshCount: number;
  supported: boolean;
  values?: ModelMaterialOverride;
  defaultValues?: ModelMaterialOverride;
  baseTransparent: boolean;
  baseDepthWrite: boolean;
};
export type ModelMaterialInventory = { materials: ModelMaterialBinding[]; unassignedMeshCount: number };

export function isValidModelMaterialOverride(value: ModelMaterialOverride): boolean {
  return /^material-\d+$/.test(value.materialId)
    && typeof value.name === 'string' && value.name.length <= 128
    && /^#[0-9a-fA-F]{6}$/.test(value.baseColor)
    && Number.isFinite(value.roughness) && value.roughness >= 0 && value.roughness <= 1
    && Number.isFinite(value.metalness) && value.metalness >= 0 && value.metalness <= 1
    && Number.isFinite(value.opacity) && value.opacity >= 0 && value.opacity <= 1;
}

export function inspectModelMaterials(root: THREE.Object3D): ModelMaterialInventory {
  const byMaterial = new Map<THREE.Material, { id: string; meshes: Set<string> }>();
  let unassignedMeshCount = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    if (!materials.length) { unassignedMeshCount += 1; return; }
    for (const material of materials) {
      let entry = byMaterial.get(material);
      if (!entry) {
        entry = { id: `material-${byMaterial.size}`, meshes: new Set<string>() };
        byMaterial.set(material, entry);
      }
      entry.meshes.add(mesh.uuid);
    }
  });

  const materials = [...byMaterial].map(([material, entry]): ModelMaterialBinding => {
    const supported = (material as THREE.MeshStandardMaterial).isMeshStandardMaterial === true;
    const values = supported ? readModelMaterialValues(entry.id, material) : undefined;
    return {
      id: entry.id,
      material,
      name: material.name || `Materyal ${Number(entry.id.slice('material-'.length)) + 1}`,
      type: material.type,
      meshCount: entry.meshes.size,
      supported,
      ...(values ? { values: { ...values }, defaultValues: { ...values } } : {}),
      baseTransparent: material.transparent,
      baseDepthWrite: material.depthWrite,
    };
  });
  return { materials, unassignedMeshCount };
}

export function readModelMaterialValues(materialId: string, material: THREE.Material): ModelMaterialOverride | undefined {
  const standard = material as THREE.MeshStandardMaterial;
  if (standard.isMeshStandardMaterial !== true) return undefined;
  return {
    materialId,
    name: material.name,
    baseColor: `#${standard.color.getHexString()}`,
    roughness: standard.roughness,
    metalness: standard.metalness,
    opacity: standard.opacity,
  };
}

export function applyModelMaterialValue(binding: ModelMaterialBinding, value: ModelMaterialOverride): boolean {
  if (!binding.supported || !isValidModelMaterialOverride(value) || binding.id !== value.materialId) return false;
  const material = binding.material as THREE.MeshStandardMaterial;
  const previousTransparent = material.transparent;
  material.name = value.name;
  material.color.set(value.baseColor);
  material.roughness = value.roughness;
  material.metalness = value.metalness;
  material.opacity = value.opacity;
  material.transparent = value.opacity < 1 || binding.baseTransparent;
  material.depthWrite = value.opacity < 1 ? false : binding.baseDepthWrite;
  if (material.transparent !== previousTransparent) material.needsUpdate = true;
  binding.name = value.name || `Materyal ${Number(binding.id.slice('material-'.length)) + 1}`;
  binding.values = { ...value };
  return true;
}

export function applyModelMaterialOverrides(inventory: ModelMaterialInventory, overrides: ModelMaterialOverride[] | undefined): void {
  for (const binding of inventory.materials) {
    if (binding.supported && binding.defaultValues) applyModelMaterialValue(binding, binding.defaultValues);
  }
  const byId = new Map(inventory.materials.map((binding) => [binding.id, binding]));
  for (const override of overrides ?? []) {
    const binding = byId.get(override.materialId);
    if (binding) applyModelMaterialValue(binding, override);
  }
}
