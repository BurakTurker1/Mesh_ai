import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { exportEditedModelGlb } from '../src/model-export';
import { applyModelMaterialValue, inspectModelMaterials } from '../src/model-materials';
import { applyTransform, createEditableModelRoot, replaceImportedModel, type EditableTransform } from '../src/model-scene';
import { TransformHistory } from '../src/transform-history';
import type { ModelMaterialOverride } from '../src/types';

class TestFileReader {
  result: string | ArrayBuffer | null = null;
  onloadend: ((event: ProgressEvent<FileReader>) => void) | null = null;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then((value) => { this.result = value; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
  readAsDataURL(blob: Blob) { void blob.arrayBuffer().then((value) => { this.result = `data:${blob.type};base64,${Buffer.from(value).toString('base64')}`; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
}

describe('M07 edited model workflow integration', () => {
  it('loads an editable scene, edits and undoes PBR/transform state, then exports a reloadable GLB', async () => {
    vi.stubGlobal('FileReader', TestFileReader as unknown as typeof FileReader);
    const editableRoot = createEditableModelRoot();
    const shared = new THREE.MeshStandardMaterial({ name: 'Original', color: '#557799', roughness: 0.8, metalness: 0.1 });
    const sourceModel = new THREE.Group();
    sourceModel.add(new THREE.Mesh(new THREE.BoxGeometry(), shared), new THREE.Mesh(new THREE.SphereGeometry(0.6), shared));
    replaceImportedModel(editableRoot, sourceModel);
    const inventory = inspectModelMaterials(editableRoot);
    expect(inventory.materials[0].meshCount).toBe(2);

    const initial: EditableTransform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    const edited: EditableTransform = { position: [2, -1, 0.5], rotation: [0.2, -0.3, 0.4], scale: [1.25, 0.8, 2] };
    const history = new TransformHistory(initial);
    applyTransform(editableRoot, edited); history.commit(edited);
    const before = inventory.materials[0].values!;
    const after: ModelMaterialOverride = { ...before, name: 'Updated', baseColor: '#cc7744', roughness: 0.25, metalness: 0.72, opacity: 0.6 };
    applyModelMaterialValue(inventory.materials[0], after); history.commitMaterial(before, after);

    const materialUndo = history.undo();
    expect(materialUndo?.type).toBe('material');
    if (materialUndo?.type === 'material') applyModelMaterialValue(inventory.materials[0], materialUndo.value);
    expect(inventory.materials[0].values?.baseColor).toBe(before.baseColor);
    const transformUndo = history.undo();
    expect(transformUndo?.type).toBe('transform');
    if (transformUndo?.type === 'transform') applyTransform(editableRoot, transformUndo.transform);
    expect(editableRoot.position.toArray()).toEqual([0, 0, 0]);
    const transformRedo = history.redo();
    if (transformRedo?.type === 'transform') applyTransform(editableRoot, transformRedo.transform);
    const materialRedo = history.redo();
    if (materialRedo?.type === 'material') applyModelMaterialValue(inventory.materials[0], materialRedo.value);

    const bytes = await exportEditedModelGlb(editableRoot);
    const parsed = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    const meshes: THREE.Mesh[] = [];
    parsed.scene.traverse((object) => { if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh); });
    expect(parsed.scene.children[0].position.toArray()).toEqual(edited.position);
    expect(meshes).toHaveLength(2);
    expect((meshes[0].material as THREE.MeshStandardMaterial).color.getHexString()).toBe('cc7744');
    expect((meshes[0].material as THREE.MeshStandardMaterial).roughness).toBeCloseTo(0.25);
    expect((meshes[0].material as THREE.MeshStandardMaterial).metalness).toBeCloseTo(0.72);
    expect((meshes[0].material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(0.6);
    expect((meshes[0].material as THREE.MeshStandardMaterial).transparent).toBe(true);
  });
});
