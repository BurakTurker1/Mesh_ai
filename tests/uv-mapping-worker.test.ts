import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

const python = path.join(process.cwd(), 'runtime', 'uv', 'Scripts', 'python.exe');
const worker = path.join(process.cwd(), 'scripts', 'uv-mapping-worker.py');

describe('UV mapping worker', () => {
  it.skipIf(!fs.existsSync(python))('unwraps deterministic multi-mesh GLBs and preserves existing UV GLB bytes', () => {
    const result = spawnSync(python, [worker, '--self-test'], { cwd: process.cwd(), encoding: 'utf8', timeout: 60_000, windowsHide: true });
    expect(result.error?.message ?? '').toBe('');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('"result":"PASS"');
    expect(result.stdout).toContain('"resolution":512');
    expect(result.stdout).toContain('"resolution":1024');
    expect(result.stdout).toContain('"resolution":2048');
  });

  it.skipIf(!fs.existsSync(python))('round trips generated UVs, transforms, vertex colors and PBR materials through GLTFLoader', async () => {
    class TestFileReader {
      result: string | ArrayBuffer | null = null;
      onloadend: ((event: ProgressEvent<FileReader>) => void) | null = null;
      readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then((data) => { this.result = data; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
      readAsDataURL(blob: Blob) { void blob.arrayBuffer().then((data) => { this.result = `data:${blob.type};base64,${Buffer.from(data).toString('base64')}`; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
    }
    vi.stubGlobal('FileReader', TestFileReader as unknown as typeof FileReader);
    const folder = path.join(process.cwd(), 'runtime', 'uv', `three-roundtrip-${process.pid}-${Date.now()}`);
    fs.mkdirSync(folder, { recursive: true });
    try {
      const root = new THREE.Group(); root.name = 'uv-transform-root'; root.position.set(1.25, -2, 3); root.rotation.set(0.1, 0.3, -0.2);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0], 3));
      geometry.setIndex([0, 1, 2, 2, 1, 3]); geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({ name: 'UV fixture PBR', color: '#c07a45', roughness: 0.37, metalness: 0.24, vertexColors: true });
      const first = new THREE.Mesh(geometry, material); first.name = 'fixture-mesh';
      const secondGeometry = geometry.clone(); const second = new THREE.Mesh(secondGeometry, new THREE.MeshStandardMaterial({ name: 'Second fixture', roughness: 0.8 })); second.position.x = 2;
      root.add(first, second);
      const source = new Uint8Array(await new GLTFExporter().parseAsync(root, { binary: true }) as ArrayBuffer);
      const inputPath = path.join(folder, 'input.glb'); const outputPath = path.join(folder, 'output.glb'); const previewPath = path.join(folder, 'atlas.png');
      fs.writeFileSync(inputPath, source);
      const run = spawnSync(python, [worker, inputPath, outputPath, previewPath, '--job-id', '9f881ec4-3c28-42cc-b783-c28838a868c3', '--resolution', '1024'], { cwd: process.cwd(), encoding: 'utf8', timeout: 60_000, windowsHide: true });
      expect(run.error?.message ?? '').toBe(''); expect(run.status, run.stderr).toBe(0);
      expect(fs.statSync(outputPath).size).toBeGreaterThan(100); expect(fs.statSync(previewPath).size).toBeGreaterThan(100);
      const bytes = fs.readFileSync(outputPath);
      const loaded = await new Promise<THREE.Object3D>((resolve, reject) => new GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '', (gltf) => resolve(gltf.scene), reject));
      const meshes: THREE.Mesh[] = []; loaded.traverse((object) => { if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh); });
      expect(meshes).toHaveLength(2);
      let transformedRoot: THREE.Object3D | undefined; loaded.traverse((object) => { if (object.name === 'uv-transform-root') transformedRoot = object; });
      expect(transformedRoot?.position.toArray()).toEqual([1.25, -2, 3]);
      for (const mesh of meshes) {
        const uv = mesh.geometry.getAttribute('uv'); expect(uv).toBeDefined();
        for (let i = 0; i < uv.count; i += 1) { expect(Number.isFinite(uv.getX(i))).toBe(true); expect(Number.isFinite(uv.getY(i))).toBe(true); expect(uv.getX(i)).toBeGreaterThanOrEqual(0); expect(uv.getX(i)).toBeLessThanOrEqual(1); expect(uv.getY(i)).toBeGreaterThanOrEqual(0); expect(uv.getY(i)).toBeLessThanOrEqual(1); }
        const pbr = mesh.material as THREE.MeshStandardMaterial; expect(pbr.name).toMatch(/fixture/); expect(Number.isFinite(pbr.roughness)).toBe(true);
      }
      expect(meshes[0].geometry.getAttribute('color').count).toBe(meshes[0].geometry.getAttribute('position').count);
      expect((meshes[0].material as THREE.MeshStandardMaterial).roughness).toBeCloseTo(0.37);
      expect((meshes[0].material as THREE.MeshStandardMaterial).metalness).toBeCloseTo(0.24);
      expect(geometry.getAttribute('uv')).toBeUndefined();
    } finally {
      const rootPath = path.resolve(process.cwd(), 'runtime', 'uv'); const targetPath = path.resolve(folder);
      if (!targetPath.startsWith(`${rootPath}${path.sep}`)) throw new Error('Test cleanup target escaped runtime/uv.');
      fs.rmSync(targetPath, { recursive: true, force: true }); vi.unstubAllGlobals();
    }
  });
});
