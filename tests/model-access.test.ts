import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readValidatedModel, resolveReadableModelPath } from '../electron/model-access';

const directories: string[] = [];
function tempDirectory() { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ai-model-')); directories.push(directory); return directory; }
afterEach(() => { for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });

describe('controlled model access', () => {
  it('reads a small GLB from the library root', () => {
    const root = tempDirectory(); const generated = path.join(root, 'generated'); fs.mkdirSync(generated);
    const file = path.join(root, 'small.glb'); const bytes = Buffer.alloc(20); bytes.write('glTF'); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(20, 8); fs.writeFileSync(file, bytes);
    const safe = resolveReadableModelPath(file, root, generated, () => false);
    expect(Buffer.from(readValidatedModel(safe))).toEqual(bytes);
  });

  it('blocks unauthorized folders and traversal while allowing an explicitly authorized generated model', () => {
    const root = tempDirectory(); const library = path.join(root, 'library'); const generated = path.join(root, 'generated'); const outside = path.join(root, 'outside');
    fs.mkdirSync(library); fs.mkdirSync(generated); fs.mkdirSync(outside);
    const file = path.join(generated, 'authorized.glb'); const bytes = Buffer.alloc(20); bytes.write('glTF'); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(20, 8); fs.writeFileSync(file, bytes);
    expect(() => resolveReadableModelPath(file, library, generated, () => false)).toThrow(/kapsamında/);
    expect(() => resolveReadableModelPath(path.join(library, '..', 'outside', 'secret.glb'), library, generated, () => true)).toThrow();
    expect(() => resolveReadableModelPath(path.join(outside, 'secret.glb'), library, generated, () => true)).toThrow();
    expect(resolveReadableModelPath(file, library, generated, (candidate) => candidate === fs.realpathSync(file))).toBe(fs.realpathSync(file));
  });

  it('reads the real R4 Hunyuan3D GLB through the generated model authorization path', () => {
    const file = path.resolve('runtime/hunyuan3d/test-output/blue-ceramic-vase.glb');
    if (!fs.existsSync(file)) return;
    const generated = path.dirname(file); const library = tempDirectory();
    const safe = resolveReadableModelPath(file, library, generated, (candidate) => candidate === fs.realpathSync(file));
    expect(readValidatedModel(safe).byteLength).toBe(fs.statSync(file).size);
  });

  it('parses the real R4 GLB with Three.js and checks non-empty finite mesh bounds', async () => {
    const file = path.resolve('runtime/hunyuan3d/test-output/blue-ceramic-vase.glb');
    if (!fs.existsSync(file)) return;
    const bytes = fs.readFileSync(file);
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      new GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, '', resolve, reject);
    });
    let vertices = 0; let faces = 0;
    gltf.scene.traverse((object) => {
      if (!(object as THREE.Mesh).isMesh) return;
      const mesh = object as THREE.Mesh;
      const position = mesh.geometry.attributes.position;
      vertices += position.count;
      faces += (mesh.geometry.index?.count ?? position.count) / 3;
      expect(Array.from(position.array).every(Number.isFinite)).toBe(true);
    });
    const bounds = new THREE.Box3().setFromObject(gltf.scene);
    expect(vertices).toBeGreaterThan(0); expect(faces).toBeGreaterThan(0);
    expect(bounds.isEmpty()).toBe(false);
    expect([...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)).toBe(true);
  }, 30_000);
});
