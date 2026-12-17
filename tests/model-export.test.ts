import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { exportEditedModelGlb } from '../src/model-export';

class TestFileReader {
  result: string | ArrayBuffer | null = null;
  onloadend: ((event: ProgressEvent<FileReader>) => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then((data) => { this.result = data; this.onloadend?.({} as ProgressEvent<FileReader>); });
  }
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((data) => { this.result = `data:${blob.type};base64,${Buffer.from(data).toString('base64')}`; this.onloadend?.({} as ProgressEvent<FileReader>); });
  }
}
afterEach(() => vi.unstubAllGlobals());

describe('edited scene GLB export', () => {
  it('round trips transforms, PBR materials, opacity, multiple meshes and shared source state', async () => {
    vi.stubGlobal('FileReader', TestFileReader as unknown as typeof FileReader);
    const root = new THREE.Group();
    root.position.set(1.25, -2, 3);
    root.rotation.set(0.2, -0.4, 0.7);
    root.scale.set(1.5, 2, 0.75);
    const shared = new THREE.MeshStandardMaterial({ name: 'Edited clay', color: '#9b5731', roughness: 0.42, metalness: 0.23, transparent: true, opacity: 0.68, depthWrite: false });
    const second = new THREE.MeshPhysicalMaterial({ name: 'Metal', color: '#336699', roughness: 0.18, metalness: 0.91 });
    const firstMesh = new THREE.Mesh(new THREE.BoxGeometry(), shared);
    const secondMesh = new THREE.Mesh(new THREE.SphereGeometry(0.5), shared);
    const thirdMesh = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1), second);
    root.add(firstMesh, secondMesh, thirdMesh);
    const sourceTransform = root.position.clone();
    const originalOpacity = shared.opacity;

    const bytes = await exportEditedModelGlb(root);
    const parsed = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    const loaded = parsed.scene;
    const loadedRoot = loaded.children[0];
    const box = new THREE.Box3().setFromObject(loaded);
    const meshes: THREE.Mesh[] = [];
    loaded.traverse((object) => { if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh); });

    expect(bytes.byteLength).toBeGreaterThan(100);
    expect(loadedRoot.position.toArray()).toEqual(root.position.toArray());
    for (let axis = 0; axis < 3; axis += 1) {
      expect(loadedRoot.rotation.toArray()[axis]).toBeCloseTo(root.rotation.toArray()[axis]);
      expect(loadedRoot.scale.toArray()[axis]).toBeCloseTo(root.scale.toArray()[axis]);
    }
    expect(meshes).toHaveLength(3);
    expect((meshes[0].material as THREE.MeshStandardMaterial).color.getHexString()).toBe('9b5731');
    expect((meshes[0].material as THREE.MeshStandardMaterial).roughness).toBeCloseTo(0.42);
    expect((meshes[0].material as THREE.MeshStandardMaterial).metalness).toBeCloseTo(0.23);
    expect((meshes[0].material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(0.68);
    expect((meshes[0].material as THREE.MeshStandardMaterial).transparent).toBe(true);
    expect((meshes[2].material as THREE.MeshPhysicalMaterial).metalness).toBeCloseTo(0.91);
    expect(box.isEmpty()).toBe(false);
    expect(root.position.toArray()).toEqual(sourceTransform.toArray());
    expect(shared.opacity).toBe(originalOpacity);
    expect(firstMesh.material).toBe(secondMesh.material);
  });
});
