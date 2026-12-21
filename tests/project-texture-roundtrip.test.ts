import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import AdmZip from 'adm-zip';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readProjectAssetFile, readProjectTextureFile, createNewProject, openProjectFile, saveProjectFile } from '../electron/project-management';
import { extractGlbTexture } from '../electron/glb-textures';
import { exportEditedModelGlb } from '../src/model-export';

const python = path.join(process.cwd(), 'runtime', 'uv', 'Scripts', 'python.exe');
const baseWorker = path.join(process.cwd(), 'scripts', 'texture-bake-worker.py');
const pbrWorker = path.join(process.cwd(), 'scripts', 'pbr-map-worker.py');
const folders: string[] = [];
const jobId = '56f94ea4-3200-4a8b-8d8e-22e740af3bf7';

class TestFileReader {
  result: string | ArrayBuffer | null = null;
  onloadend: ((event: ProgressEvent<FileReader>) => void) | null = null;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then((data) => { this.result = data; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
  readAsDataURL(blob: Blob) { void blob.arrayBuffer().then((data) => { this.result = `data:${blob.type};base64,${Buffer.from(data).toString('base64')}`; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
}
class TestImageBitmap { width = 512; height = 512; constructor(readonly blob: Blob) {} close() {} }
class TestCanvas {
  width = 1; height = 1; private image: TestImageBitmap | null = null;
  getContext() { return { fillStyle: '', fillRect() {}, translate() {}, scale() {}, drawImage: (image: TestImageBitmap) => { this.image = image; }, getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData() {} }; }
  toBlob(callback: BlobCallback) { callback(this.image?.blob ?? new Blob([], { type: 'image/png' })); }
}
function installBrowserShims() {
  vi.stubGlobal('FileReader', TestFileReader as unknown as typeof FileReader);
  vi.stubGlobal('ImageBitmap', TestImageBitmap as unknown as typeof ImageBitmap);
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => new TestImageBitmap(blob));
  vi.stubGlobal('document', { createElement: (name: string) => { if (name !== 'canvas') throw new Error(`Unexpected element ${name}`); return new TestCanvas(); } });
}
function tempFolder() { const root = path.resolve(process.cwd(), 'runtime', 'uv'); const folder = path.join(root, `project-texture-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`); fs.mkdirSync(folder, { recursive: true }); folders.push(folder); return folder; }
function run(script: string, args: string[]) { return spawnSync(python, [script, ...args], { cwd: process.cwd(), encoding: 'utf8', timeout: 90_000, windowsHide: true }); }
async function fixture(): Promise<Buffer> {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geometry.setAttribute('tangent', new THREE.Float32BufferAttribute([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1], 4));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0.1, 0.1, 0.9, 0.1, 0.1, 0.9], 2));
  const material = new THREE.MeshStandardMaterial({ color: '#b87333', roughness: 0.38, metalness: 0.44 });
  const mesh = new THREE.Mesh(geometry, material); mesh.name = 'fixture-mesh';
  const root = new THREE.Group(); root.name = 'fixture-root'; root.position.set(1, 2, -3); root.add(mesh);
  return Buffer.from(await new GLTFExporter().parseAsync(root, { binary: true }) as ArrayBuffer);
}
async function load(bytes: Buffer): Promise<THREE.Object3D> {
  return new Promise((resolve, reject) => new GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '', (gltf) => resolve(gltf.scene), reject));
}
function removeBaseAndNormalSlots(source: Buffer): Buffer {
  const jsonLength = source.readUInt32LE(12); const document = JSON.parse(source.subarray(20, 20 + jsonLength).toString('utf8')) as { materials: Array<Record<string, any>> };
  for (const material of document.materials ?? []) { if (material.pbrMetallicRoughness) delete material.pbrMetallicRoughness.baseColorTexture; delete material.normalTexture; }
  let json = Buffer.from(JSON.stringify(document)); const padding = (4 - json.length % 4) % 4; if (padding) json = Buffer.concat([json, Buffer.alloc(padding, 0x20)]);
  const rest = source.subarray(20 + jsonLength); const chunk = Buffer.alloc(8); chunk.writeUInt32LE(json.length, 0); chunk.writeUInt32LE(0x4e4f534a, 4);
  const header = Buffer.from(source.subarray(0, 12)); header.writeUInt32LE(12 + chunk.length + json.length + rest.length, 8);
  return Buffer.concat([header, chunk, json, rest]);
}
function projectFor(directory: string, sourcePath: string, texturedPath: string) {
  const project = createNewProject('PBR texture round-trip', '0.4.0');
  project.uvResolution = 512;
  project.generation = { output: directory, glbPath: sourcePath, generatedAt: new Date().toISOString(), engine: 'hunyuan3d', approved: true, texture: { objPath: path.join(directory, 'mesh.obj'), texturePath: path.join(directory, 'base-color.png'), glbPath: texturedPath, generatedAt: new Date().toISOString(), uv: { resolution: 512, paddingPixels: 4, meshCount: 1, inputVertexCount: 3, inputFaceCount: 1, outputVertexCount: 3, outputFaceCount: 1, preservedExisting: true, withinBounds: true, chartCount: 1, atlasUtilization: 0.5, elapsedMs: 1, peakWorkingSetBytes: 1024 }, bake: { texturePath: path.join(directory, 'base-color.png'), glbPath: texturedPath, resolution: 512, paddingPixels: 4, meshCount: 1, faceCount: 1, paintedPixelCount: 100, bakedMaterialIds: ['material-0'], hasTransparency: false, elapsedMs: 1, peakWorkingSetBytes: 1024 } } };
  return project;
}

afterEach(() => {
  const root = path.resolve(process.cwd(), 'runtime', 'uv');
  for (const folder of folders.splice(0)) { const absolute = path.resolve(folder); if (!absolute.startsWith(`${root}${path.sep}`)) throw new Error('Test cleanup path escaped runtime/uv.'); fs.rmSync(absolute, { recursive: true, force: true }); }
  vi.unstubAllGlobals();
});

describe('M08 project texture and edited GLB persistence', () => {
  it.skipIf(!fs.existsSync(python))('keeps embedded PNG bytes, PBR references, geometry and transforms after export and moved .my3d round-trip', async () => {
    installBrowserShims();
    const directory = tempFolder(); const sourcePath = path.join(directory, 'source.glb'); const originalSource = await fixture(); fs.writeFileSync(sourcePath, originalSource);
    const basePath = path.join(directory, 'base.glb'); const basePng = path.join(directory, 'base.png');
    const baseRun = run(baseWorker, [sourcePath, basePath, basePng, '--job-id', jobId, '--resolution', '512', '--padding', '4']);
    expect(baseRun.status, `${baseRun.stdout}\n${baseRun.stderr}`).toBe(0);
    const pbrPath = path.join(directory, 'pbr.glb'); const mrPng = path.join(directory, 'mr.png'); const normalPng = path.join(directory, 'normal.png');
    const pbrRun = run(pbrWorker, [basePath, pbrPath, mrPng, normalPng, '--job-id', jobId, '--resolution', '512', '--padding', '4']);
    expect(pbrRun.status, `${pbrRun.stdout}\n${pbrRun.stderr}`).toBe(0);
    const pbrBytes = fs.readFileSync(pbrPath);
    expect(extractGlbTexture(pbrBytes, 'base-color').bytes).toEqual(fs.readFileSync(basePng));
    expect(extractGlbTexture(pbrBytes, 'metallic-roughness').bytes).toEqual(fs.readFileSync(mrPng));
    expect(extractGlbTexture(pbrBytes, 'normal').bytes).toEqual(fs.readFileSync(normalPng));

    const originalScene = await load(pbrBytes); const originalMeshes: THREE.Mesh[] = [];
    originalScene.traverse((object) => { if ((object as THREE.Mesh).isMesh) originalMeshes.push(object as THREE.Mesh); });
    expect(originalMeshes).toHaveLength(1);
    const geometry = originalMeshes[0].geometry;
    const before = Object.fromEntries(['position', 'normal', 'tangent', 'uv'].map((name) => [name, Array.from(geometry.getAttribute(name).array)]));
    const material = originalMeshes[0].material as THREE.MeshStandardMaterial;
    expect(material.map).toBeTruthy(); expect(material.metalnessMap).toBeTruthy(); expect(material.roughnessMap).toBeTruthy(); expect(material.normalMap).toBeTruthy();
    expect(material.map?.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(material.metalnessMap?.colorSpace).toBe(THREE.NoColorSpace); expect(material.normalMap?.colorSpace).toBe(THREE.NoColorSpace);
    material.map!.wrapS = THREE.RepeatWrapping; material.map!.magFilter = THREE.LinearFilter;
    const root = originalScene.getObjectByName('fixture-root')!; root.position.set(4, -2, 1);
    const exportBytes = Buffer.from(await exportEditedModelGlb(originalScene));
    const exportedScene = await load(exportBytes); const exportedMeshes: THREE.Mesh[] = [];
    exportedScene.traverse((object) => { if ((object as THREE.Mesh).isMesh) exportedMeshes.push(object as THREE.Mesh); });
    expect(exportedMeshes).toHaveLength(1);
    const exportedGeometry = exportedMeshes[0].geometry;
    for (const name of Object.keys(before)) expect(Array.from(exportedGeometry.getAttribute(name).array)).toEqual(before[name]);
    expect(exportedScene.getObjectByName('fixture-root')?.position.toArray()).toEqual([4, -2, 1]);
    const exportedMaterial = exportedMeshes[0].material as THREE.MeshStandardMaterial;
    expect(exportedMaterial.map).toBeTruthy(); expect(exportedMaterial.metalnessMap).toBeTruthy(); expect(exportedMaterial.roughnessMap).toBeTruthy(); expect(exportedMaterial.normalMap).toBeTruthy();
    expect(exportedMaterial.map?.wrapS).toBe(THREE.RepeatWrapping); expect(exportedMaterial.map?.magFilter).toBe(THREE.LinearFilter);
    expect(exportedMaterial.map?.colorSpace).toBe(THREE.SRGBColorSpace); expect(exportedMaterial.normalMap?.colorSpace).toBe(THREE.NoColorSpace);
    expect(extractGlbTexture(exportBytes, 'base-color').bytes).toEqual(extractGlbTexture(pbrBytes, 'base-color').bytes);
    expect(extractGlbTexture(exportBytes, 'metallic-roughness').bytes).toEqual(extractGlbTexture(pbrBytes, 'metallic-roughness').bytes);
    expect(extractGlbTexture(exportBytes, 'normal').bytes).toEqual(extractGlbTexture(pbrBytes, 'normal').bytes);
    expect(fs.readFileSync(pbrPath)).toEqual(pbrBytes);

    const finalPath = path.join(directory, 'exported.glb'); fs.writeFileSync(finalPath, exportBytes);
    const projectFile = path.join(directory, 'textured.my3d'); const movedDirectory = path.join(directory, 'moved'); fs.mkdirSync(movedDirectory);
    const project = projectFor(directory, sourcePath, finalPath);
    const saved = saveProjectFile(projectFile, project, '0.4.0', undefined, (assetPath) => fs.readFileSync(assetPath));
    const archivedId = saved.project.generation!.texture!.archiveAsset!.sha256;
    const movedFile = path.join(movedDirectory, 'textured.my3d'); fs.copyFileSync(projectFile, movedFile);
    const reopened = openProjectFile(movedFile, '0.4.0').project;
    const archivedGlb = readProjectAssetFile(movedFile, archivedId);
    expect(archivedGlb).toEqual(exportBytes);
    expect(readProjectTextureFile(movedFile, archivedId, 'base-color').bytes).toEqual(extractGlbTexture(exportBytes, 'base-color').bytes);
    expect(readProjectTextureFile(movedFile, archivedId, 'metallic-roughness').bytes).toEqual(extractGlbTexture(exportBytes, 'metallic-roughness').bytes);
    expect(readProjectTextureFile(movedFile, archivedId, 'normal').bytes).toEqual(extractGlbTexture(exportBytes, 'normal').bytes);
    expect((await load(archivedGlb)).children.length).toBeGreaterThan(0);
    expect(reopened.formatVersion).toBe(2); expect(reopened.uvResolution).toBe(512);
    expect(reopened.generation?.texture?.archiveAsset?.sha256).toBe(archivedId);
    const archive = new AdmZip(movedFile);
    expect(archive.getEntry(`models/${archivedId}.glb`)?.getData()).toEqual(exportBytes);
    expect(fs.readFileSync(sourcePath)).toEqual(originalSource);
  }, 90_000);

  it.skipIf(!fs.existsSync(python))('supports Base Color-only and Base Color plus Metallic-Roughness GLBs and rejects damaged texture references', async () => {
    installBrowserShims();
    const directory = tempFolder(); const sourcePath = path.join(directory, 'source.glb'); fs.writeFileSync(sourcePath, await fixture());
    const basePath = path.join(directory, 'base.glb'); const basePng = path.join(directory, 'base.png');
    expect(run(baseWorker, [sourcePath, basePath, basePng, '--job-id', jobId, '--resolution', '512', '--padding', '4']).status).toBe(0);
    expect(extractGlbTexture(fs.readFileSync(basePath), 'base-color').bytes).toEqual(fs.readFileSync(basePng));
    expect(() => extractGlbTexture(fs.readFileSync(basePath), 'normal')).toThrow(/bulunamadı/);
    const baseOnlyProjectFile = path.join(directory, 'base-only.my3d');
    const baseOnlySaved = saveProjectFile(baseOnlyProjectFile, projectFor(directory, sourcePath, basePath), '0.4.0', undefined, (assetPath) => fs.readFileSync(assetPath));
    const baseOnlyId = baseOnlySaved.project.generation!.texture!.archiveAsset!.sha256;
    expect(readProjectTextureFile(baseOnlyProjectFile, baseOnlyId, 'base-color').bytes).toEqual(fs.readFileSync(basePng));
    expect(() => readProjectTextureFile(baseOnlyProjectFile, baseOnlyId, 'normal')).toThrow(/bulunamadı/);
    const pbrPath = path.join(directory, 'pbr.glb');
    expect(run(pbrWorker, [basePath, pbrPath, path.join(directory, 'mr.png'), path.join(directory, 'normal.png'), '--job-id', jobId, '--resolution', '512', '--padding', '4']).status).toBe(0);
    const onlyMr = removeBaseAndNormalSlots(fs.readFileSync(pbrPath));
    expect(extractGlbTexture(onlyMr, 'metallic-roughness').width).toBe(512);
    expect(() => extractGlbTexture(onlyMr, 'base-color')).toThrow(/bulunamadı/);
    expect(() => extractGlbTexture(onlyMr, 'normal')).toThrow(/bulunamadı/);
    const mrOnlyPath = path.join(directory, 'mr-only.glb'); fs.writeFileSync(mrOnlyPath, onlyMr);
    const mrOnlyFile = path.join(directory, 'base-plus-mr.my3d');
    const mrOnlySaved = saveProjectFile(mrOnlyFile, projectFor(directory, sourcePath, mrOnlyPath), '0.4.0', undefined, (assetPath) => fs.readFileSync(assetPath));
    const mrOnlyId = mrOnlySaved.project.generation!.texture!.archiveAsset!.sha256;
    expect(readProjectTextureFile(mrOnlyFile, mrOnlyId, 'metallic-roughness').bytes).toEqual(extractGlbTexture(onlyMr, 'metallic-roughness').bytes);
    expect(() => readProjectTextureFile(mrOnlyFile, mrOnlyId, 'normal')).toThrow(/bulunamadı/);
    const corrupted = Buffer.from(onlyMr); const length = corrupted.readUInt32LE(12);
    const json = JSON.parse(corrupted.subarray(20, 20 + length).toString('utf8')) as { images: Array<{ bufferView: number }>; textures: Array<{ source: number }>; materials: Array<{ pbrMetallicRoughness?: { metallicRoughnessTexture?: { index: number } } }> };
    const materialTextureIndex = json.materials[0].pbrMetallicRoughness!.metallicRoughnessTexture!.index;
    const imageIndex = json.textures[materialTextureIndex].source;
    json.images[imageIndex].bufferView = 999_999;
    let chunk = Buffer.from(JSON.stringify(json)); const padding = (4 - chunk.length % 4) % 4; if (padding) chunk = Buffer.concat([chunk, Buffer.alloc(padding, 0x20)]);
    const rest = corrupted.subarray(20 + length); const header = Buffer.from(corrupted.subarray(0, 12)); header.writeUInt32LE(12 + 8 + chunk.length + rest.length, 8);
    const chunkHeader = Buffer.alloc(8); chunkHeader.writeUInt32LE(chunk.length, 0); chunkHeader.writeUInt32LE(0x4e4f534a, 4);
    expect(() => extractGlbTexture(Buffer.concat([header, chunkHeader, chunk, rest]), 'metallic-roughness')).toThrow(/referansı|eksik|bozuk|sınırları/);

    const projectFile = path.join(directory, 'missing.my3d'); const project = projectFor(directory, sourcePath, path.join(directory, 'base.glb'));
    saveProjectFile(projectFile, project, '0.4.0', undefined, (assetPath) => fs.readFileSync(assetPath));
    const id = openProjectFile(projectFile, '0.4.0').project.generation!.texture!.archiveAsset!.sha256;
    const archive = new AdmZip(projectFile); archive.deleteFile(`models/${id}.glb`); archive.writeZip(projectFile);
    expect(() => readProjectTextureFile(projectFile, id, 'base-color')).toThrow(/eksik|arşiv|bulunamadı/i);
  }, 90_000);

  it('preserves an existing .my3d file and removes the temporary archive when atomic replacement fails', async () => {
    installBrowserShims();
    const directory = tempFolder(); const sourcePath = path.join(directory, 'source.glb'); fs.writeFileSync(sourcePath, await fixture());
    const file = path.join(directory, 'atomic.my3d'); const project = projectFor(directory, sourcePath, sourcePath);
    saveProjectFile(file, project, '0.4.0', undefined, (assetPath) => fs.readFileSync(assetPath));
    const originalArchive = fs.readFileSync(file);
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('injected rename failure'); });
    try { expect(() => saveProjectFile(file, { ...project, metadata: { ...project.metadata, name: 'Changed' } }, '0.4.0', undefined, (assetPath) => fs.readFileSync(assetPath))).toThrow('injected rename failure'); }
    finally { rename.mockRestore(); }
    expect(fs.readFileSync(file)).toEqual(originalArchive);
    expect(fs.readdirSync(directory).filter((name) => name.startsWith('.mesh-ai-'))).toEqual([]);
  });
});
