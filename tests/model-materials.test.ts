import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyModelMaterialOverrides, applyModelMaterialValue, inspectModelMaterials, isValidModelMaterialOverride } from '../src/model-materials';

const values = { materialId: 'material-0', name: 'Ceramic', baseColor: '#aa6633', roughness: 0.35, metalness: 0.7, opacity: 1 };

describe('model material editing', () => {
  it('lists unique material instances and counts all meshes that share each material', () => {
    const root = new THREE.Group();
    const shared = new THREE.MeshStandardMaterial({ name: 'Shared' });
    const other = new THREE.MeshPhysicalMaterial({ name: 'Physical' });
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), shared), new THREE.Mesh(new THREE.SphereGeometry(), shared), new THREE.Mesh(new THREE.BoxGeometry(), other));

    const inventory = inspectModelMaterials(root);

    expect(inventory.materials.map(({ id, name, meshCount, supported }) => ({ id, name, meshCount, supported }))).toEqual([
      { id: 'material-0', name: 'Shared', meshCount: 2, supported: true },
      { id: 'material-1', name: 'Physical', meshCount: 1, supported: true },
    ]);
  });

  it('applies base color, roughness, metalness, and material name immediately', () => {
    const root = new THREE.Group();
    const material = new THREE.MeshStandardMaterial();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), material));
    const binding = inspectModelMaterials(root).materials[0];

    expect(applyModelMaterialValue(binding, values)).toBe(true);
    expect(material.name).toBe('Ceramic');
    expect(`#${material.color.getHexString()}`).toBe('#aa6633');
    expect(material.roughness).toBe(0.35);
    expect(material.metalness).toBe(0.7);
  });

  it('validates roughness and metalness in the inclusive zero-to-one range', () => {
    expect(isValidModelMaterialOverride(values)).toBe(true);
    expect(isValidModelMaterialOverride({ ...values, roughness: 1.01 })).toBe(false);
    expect(isValidModelMaterialOverride({ ...values, roughness: -0.01 })).toBe(false);
    expect(isValidModelMaterialOverride({ ...values, metalness: 1.01 })).toBe(false);
    expect(isValidModelMaterialOverride({ ...values, metalness: -1 })).toBe(false);
    expect(isValidModelMaterialOverride({ ...values, baseColor: 'red' })).toBe(false);
  });

  it('enables transparent blending and disables depth write below full opacity, then restores source flags', () => {
    const root = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({ transparent: false, depthWrite: true });
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), material));
    const binding = inspectModelMaterials(root).materials[0];

    expect(applyModelMaterialValue(binding, { ...values, opacity: 0.4 })).toBe(true);
    expect(material.opacity).toBe(0.4);
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(applyModelMaterialValue(binding, { ...values, opacity: 1 })).toBe(true);
    expect(material.transparent).toBe(false);
    expect(material.depthWrite).toBe(true);
  });

  it('keeps unsupported and unassigned mesh materials safe and informational', () => {
    const root = new THREE.Group();
    const unsupported = new THREE.MeshLambertMaterial({ name: 'Lambert' });
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), unsupported));
    const unassigned = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    unassigned.material = undefined as unknown as THREE.Material;
    root.add(unassigned);
    const inventory = inspectModelMaterials(root);

    expect(inventory.materials[0]).toMatchObject({ id: 'material-0', name: 'Lambert', supported: false, type: 'MeshLambertMaterial' });
    expect(inventory.unassignedMeshCount).toBe(1);
    expect(applyModelMaterialValue(inventory.materials[0], values)).toBe(false);
  });

  it('restores saved overrides on the freshly loaded material instances', () => {
    const root = new THREE.Group();
    const material = new THREE.MeshStandardMaterial();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), material));
    const inventory = inspectModelMaterials(root);
    applyModelMaterialOverrides(inventory, [values]);
    expect(material.name).toBe('Ceramic');
    expect(material.roughness).toBe(0.35);
    expect(material.metalness).toBe(0.7);
  });
});
