import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { WorkerManager } from '../electron/worker-manager';
import { removeTemporaryFiles } from '../electron/temporary-files';
import { afterEach, describe, expect, it, vi } from 'vitest';

const python = path.join(process.cwd(), 'runtime', 'uv', 'Scripts', 'python.exe');
const worker = path.join(process.cwd(), 'scripts', 'texture-bake-worker.py');
let cleanup: string[] = [];
class TestFileReader {
  result: string | ArrayBuffer | null = null;
  onloadend: ((event: ProgressEvent<FileReader>) => void) | null = null;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then((data) => { this.result = data; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
  readAsDataURL(blob: Blob) { void blob.arrayBuffer().then((data) => { this.result = `data:${blob.type};base64,${Buffer.from(data).toString('base64')}`; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
}
afterEach(() => {
  const runtime = path.resolve(process.cwd(), 'runtime', 'uv');
  for (const folder of cleanup) {
    const target = path.resolve(folder);
    if (!target.startsWith(`${runtime}${path.sep}`)) throw new Error('Test cleanup target escaped runtime/uv.');
    fs.rmSync(target, { recursive: true, force: true });
  }
  cleanup = [];
  vi.unstubAllGlobals();
});

const available = fs.existsSync(python);

async function fixture(): Promise<Uint8Array> {
  vi.stubGlobal('FileReader', TestFileReader as unknown as typeof FileReader);
  const root = new THREE.Group();
  root.name = 'bake-transform'; root.position.set(1.25, -2, 3); root.rotation.set(0.1, 0.3, -0.2);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0, 0,0,0, 1,0,0, 1,1,0], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0.05,0.05, 0.45,0.05, 0.05,0.45, 0.55,0.55, 0.95,0.55, 0.95,0.95], 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute([1,0,0, 0,1,0, 0,0,1, 1,1,1, 1,1,1, 1,1,1], 3));
  geometry.setIndex([0,1,2, 3,4,5]); geometry.clearGroups(); geometry.addGroup(0, 3, 0); geometry.addGroup(3, 3, 1); geometry.computeVertexNormals();
  const materials = [new THREE.MeshStandardMaterial({ name: 'red-part', color: '#cc3311', roughness: .4, vertexColors: true }), new THREE.MeshStandardMaterial({ name: 'transparent-part', color: '#3366aa', transparent: true, opacity: .55, roughness: .7, vertexColors: true })];
  const mesh = new THREE.Mesh(geometry, materials); mesh.name = 'two-material-mesh'; root.add(mesh);
  const extraGeometry = new THREE.BufferGeometry();
  extraGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0], 3));
  extraGeometry.setAttribute('uv', new THREE.Float32BufferAttribute([0.55,0.05, 0.95,0.05, 0.55,0.45], 2));
  extraGeometry.setIndex([0,1,2]); extraGeometry.computeVertexNormals();
  const extra = new THREE.Mesh(extraGeometry, materials[0]); extra.name = 'extra-mesh'; extra.position.x = 2; root.add(extra);
  return new Uint8Array(await new GLTFExporter().parseAsync(root, { binary: true }) as ArrayBuffer);
}

async function runBake(bytes: Uint8Array, resolution: number, suffix: string) {
  const folder = path.join(process.cwd(), 'runtime', 'uv', `texture-bake-${process.pid}-${Date.now()}-${suffix}`);
  fs.mkdirSync(folder, { recursive: true }); cleanup.push(folder);
  const input = path.join(folder, 'input.glb'), output = path.join(folder, 'output.glb'), png = path.join(folder, 'atlas.png');
  fs.writeFileSync(input, bytes);
  const run = spawnSync(python, [worker, input, output, png, '--job-id', '9f881ec4-3c28-42cc-b783-c28838a868c3', '--resolution', String(resolution), '--padding', '4'], { cwd: process.cwd(), encoding: 'utf8', timeout: 90_000, windowsHide: true });
  return { folder, input, output, png, run };
}

async function loadScene(bytes: Uint8Array | Buffer): Promise<THREE.Object3D> {
  return new Promise((resolve, reject) => new GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '', (gltf) => resolve(gltf.scene), reject));
}

describe('UV Base Color bake worker', () => {
  it.skipIf(!available)('bakes vertex/material colors across meshes and materials with padding at all supported resolutions', async () => {
    const source = await fixture();
    const originalScene = await loadScene(source);
    const originalMeshes: THREE.Mesh[] = []; originalScene.traverse((object) => { if ((object as THREE.Mesh).isMesh) originalMeshes.push(object as THREE.Mesh); });
    const originalGeometry = originalMeshes.map((mesh) => ({ position: Array.from(mesh.geometry.getAttribute('position').array), uv: Array.from(mesh.geometry.getAttribute('uv').array) }));
    for (const resolution of [512, 1024, 2048]) {
      const result = await runBake(source, resolution, String(resolution));
      expect(result.run.error?.message ?? '').toBe(''); expect(result.run.status, `${result.run.stderr}\n${result.run.stdout}`).toBe(0);
      expect(fs.readFileSync(result.input).equals(Buffer.from(source))).toBe(true);
      expect(fs.statSync(result.png).size).toBeGreaterThan(100);
      const dimensions = spawnSync(python, ['-c', 'from PIL import Image; import sys; im=Image.open(sys.argv[1]); print(im.size); assert im.mode=="RGBA"', result.png], { encoding: 'utf8' });
      expect(dimensions.status).toBe(0); expect(dimensions.stdout).toContain(`(${resolution}, ${resolution})`);
      const completion = result.run.stdout.split(/\r?\n/).map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((message) => message?.type === 'completed');
      expect(completion?.result?.paintedPixelCount).toBeGreaterThan(0);
      expect(completion?.result?.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(completion?.result?.peakWorkingSetBytes).toBeGreaterThan(0);
      const alphaPixels = spawnSync(python, ['-c', 'from PIL import Image; import sys; im=Image.open(sys.argv[1]).convert("RGBA"); print(sum(1 for p in im.getdata() if p[3]))', result.png], { encoding: 'utf8' });
      expect(Number(alphaPixels.stdout.trim())).toBeGreaterThan(completion.result.paintedPixelCount);
      const bytes = fs.readFileSync(result.output);
      vi.stubGlobal('self', globalThis);
      vi.stubGlobal('createImageBitmap', async () => ({ width: resolution, height: resolution, close() {} }));
      const loaded = await loadScene(bytes);
      const meshes: THREE.Mesh[] = []; loaded.traverse((object) => { if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh); });
      expect(meshes).toHaveLength(3);
      expect(meshes).toHaveLength(originalMeshes.length);
      const outputMaterials = meshes.flatMap((mesh) => Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[];
      expect(outputMaterials.length).toBeGreaterThanOrEqual(3);
      expect(outputMaterials.every((material) => material.map)).toBe(true);
      expect(outputMaterials.every((material) => material.map?.colorSpace === THREE.SRGBColorSpace)).toBe(true);
      expect(outputMaterials.some((material) => material.transparent)).toBe(true);
      let transformed: THREE.Object3D | undefined; loaded.traverse((object) => { if (object.name === 'bake-transform') transformed = object; });
      expect(transformed?.position.toArray()).toEqual([1.25, -2, 3]);
      for (const [meshIndex, mesh] of meshes.entries()) {
        expect(mesh.geometry.getAttribute('position').count).toBeGreaterThanOrEqual(3);
        const uv = mesh.geometry.getAttribute('uv'); expect(uv.count).toBe(mesh.geometry.getAttribute('position').count);
        for (let i = 0; i < uv.count; i++) expect(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i))).toBe(true);
        expect(Array.from(mesh.geometry.getAttribute('position').array)).toEqual(originalGeometry[meshIndex].position);
        expect(Array.from(uv.array)).toEqual(originalGeometry[meshIndex].uv);
      }
      vi.unstubAllGlobals();
    }
  }, 90_000);

  it.skipIf(!available)('rejects missing UV and removes partial output after worker failure', async () => {
    const source = await fixture();
    const folder = path.join(process.cwd(), 'runtime', 'uv', `texture-bake-invalid-${process.pid}-${Date.now()}`); fs.mkdirSync(folder, { recursive: true }); cleanup.push(folder);
    const input = path.join(folder, 'input.glb'), output = path.join(folder, 'output.glb'), png = path.join(folder, 'atlas.png'); fs.writeFileSync(input, source);
    const run = spawnSync(python, ['-c', "import json,struct,sys; from pathlib import Path; p=Path(sys.argv[1]); b=p.read_bytes(); n=struct.unpack_from('<I',b,12)[0]; d=json.loads(b[20:20+n]); q=next(x for m in d['meshes'] for x in m['primitives']); q['attributes'].pop('TEXCOORD_0',None); j=json.dumps(d,separators=(',',':')).encode(); j+=b' '*((-len(j))%4); rest=b[20+n:]; p.write_bytes(b[:8]+struct.pack('<I',12+len(j)+len(rest))+struct.pack('<I',len(j))+struct.pack('<I',0x4e4f534a)+j+rest)", input], { encoding: 'utf8' });
    expect(run.status).toBe(0);
    const failed = spawnSync(python, [worker, input, output, png, '--job-id', '9f881ec4-3c28-42cc-b783-c28838a868c3', '--resolution', '512'], { encoding: 'utf8', timeout: 30_000 });
    expect(failed.status).not.toBe(0); expect(fs.existsSync(output)).toBe(false); expect(fs.existsSync(png)).toBe(false);
  });

  it.skipIf(!available)('cancels an active bake worker and cleans caller temporary files', async () => {
    const source = await fixture();
    const folder = path.join(process.cwd(), 'runtime', 'uv', `texture-bake-cancel-${process.pid}-${Date.now()}`); fs.mkdirSync(folder, { recursive: true }); cleanup.push(folder);
    const input = path.join(folder, 'input.glb'), output = path.join(folder, 'output.tmp.glb'), png = path.join(folder, 'atlas.tmp.png'); fs.writeFileSync(input, source);
    const controller = new AbortController(); let progressSeen = false;
    const workerManager = new WorkerManager();
    await expect(workerManager.run(python, { jobId: '9f881ec4-3c28-42cc-b783-c28838a868c3', args: [worker, input, output, png, '--job-id', '9f881ec4-3c28-42cc-b783-c28838a868c3', '--resolution', '2048'], cwd: process.cwd(), timeoutMs: 90_000, signal: controller.signal, onWorker: () => undefined, onMessage: (message) => { if (message.type === 'progress' && !progressSeen) { progressSeen = true; controller.abort(); } } })).rejects.toMatchObject({ name: 'AbortError' });
    expect(progressSeen).toBe(true);
    fs.writeFileSync(output, 'partial'); fs.writeFileSync(png, 'partial');
    removeTemporaryFiles([output, png]);
    expect(fs.existsSync(output)).toBe(false); expect(fs.existsSync(png)).toBe(false);
  }, 90_000);
});
