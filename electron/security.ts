import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_IPC_BYTES = 2 * 1024 * 1024;
export const MAX_PROJECT_BYTES = 5 * 1024 * 1024;
export const MAX_PROCESS_ARGUMENT_BYTES = 128 * 1024;
export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.bmp', '.raw', '.dng']);
export const HUNYUAN_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.bmp']);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertPayloadSize(value: unknown, maxBytes = MAX_IPC_BYTES): void {
  let serialized: string;
  try { serialized = JSON.stringify(value); } catch { throw new Error('Geçersiz istek verisi.'); }
  if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') > maxBytes) throw new Error('İstek verisi izin verilen boyutu aşıyor.');
}

function validateArchiveAsset(value: unknown): void {
  if (!isRecord(value) || typeof value.archivePath !== 'string' || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256) || value.archivePath !== `models/${value.sha256}.glb` || !Number.isSafeInteger(value.size) || Number(value.size) < 12 || Number(value.size) > 100 * 1024 * 1024) throw new Error('Proje model varlığı referansı geçersiz.');
}

function validateGeneration(value: unknown): void {
  if (!isRecord(value) || typeof value.output !== 'string' || value.output.length > 4096 || typeof value.glbPath !== 'string' || value.glbPath.length > 4096 || typeof value.generatedAt !== 'string' || value.generatedAt.length > 64 || (value.approved !== undefined && typeof value.approved !== 'boolean')) throw new Error('Üretim bilgisi geçersiz.');
  if (value.archiveAsset !== undefined) validateArchiveAsset(value.archiveAsset);
  if (value.texture !== undefined) {
    const texture = value.texture;
    if (!isRecord(texture) || typeof texture.objPath !== 'string' || texture.objPath.length > 4096 || typeof texture.texturePath !== 'string' || texture.texturePath.length > 4096 || typeof texture.glbPath !== 'string' || texture.glbPath.length > 4096 || typeof texture.generatedAt !== 'string' || texture.generatedAt.length > 64) throw new Error('Üretim doku bilgisi geçersiz.');
    if (texture.archiveAsset !== undefined) validateArchiveAsset(texture.archiveAsset);
    if (texture.bake !== undefined) {
      const bake = texture.bake;
      if (!isRecord(bake) || typeof bake.glbPath !== 'string' || bake.glbPath.length > 4096 || typeof bake.texturePath !== 'string' || bake.texturePath.length > 4096 || ![512, 1024, 2048].includes(Number(bake.resolution)) || !Number.isInteger(bake.paddingPixels) || Number(bake.paddingPixels) < 0 || Number(bake.paddingPixels) > 32 || !Number.isInteger(bake.meshCount) || Number(bake.meshCount) < 1 || !Number.isInteger(bake.faceCount) || Number(bake.faceCount) < 1 || !Number.isInteger(bake.paintedPixelCount) || Number(bake.paintedPixelCount) < 1 || !Array.isArray(bake.bakedMaterialIds) || bake.bakedMaterialIds.length > 256 || !bake.bakedMaterialIds.every((id) => typeof id === 'string' && /^material-\d+$/.test(id)) || typeof bake.hasTransparency !== 'boolean' || !Number.isInteger(bake.elapsedMs) || Number(bake.elapsedMs) < 0 || !Number.isSafeInteger(bake.peakWorkingSetBytes) || Number(bake.peakWorkingSetBytes) < 0) throw new Error('Base Color bake bilgisi geçersiz.');
    }
    if (texture.uv !== undefined) {
      const uv = texture.uv;
      if (!isRecord(uv) || ![512, 1024, 2048].includes(Number(uv.resolution)) || !Number.isInteger(uv.paddingPixels) || Number(uv.paddingPixels) < 0 || Number(uv.paddingPixels) > 32 || !Number.isInteger(uv.meshCount) || Number(uv.meshCount) < 1 || Number(uv.meshCount) > 100_000 || !Number.isInteger(uv.inputVertexCount) || Number(uv.inputVertexCount) < 1 || !Number.isInteger(uv.inputFaceCount) || Number(uv.inputFaceCount) < 1 || !Number.isInteger(uv.outputVertexCount) || Number(uv.outputVertexCount) < 1 || !Number.isInteger(uv.outputFaceCount) || Number(uv.outputFaceCount) < 1 || typeof uv.preservedExisting !== 'boolean' || typeof uv.withinBounds !== 'boolean' || (uv.chartCount !== null && (!Number.isInteger(uv.chartCount) || Number(uv.chartCount) < 1)) || (uv.atlasUtilization !== null && (typeof uv.atlasUtilization !== 'number' || !Number.isFinite(uv.atlasUtilization) || uv.atlasUtilization < 0 || uv.atlasUtilization > 1)) || !Number.isInteger(uv.elapsedMs) || Number(uv.elapsedMs) < 0 || Number(uv.elapsedMs) > 30 * 60_000 || !Number.isSafeInteger(uv.peakWorkingSetBytes) || Number(uv.peakWorkingSetBytes) < 0) throw new Error('UV atlas metadata geçersiz.');
    }
  }
}

function validateModelEdit(value: unknown, project: Record<string, unknown>): void {
  if (!isRecord(value) || typeof value.source !== 'string' || value.source.length < 1 || value.source.length > 4096 || !isRecord(value.transform)) throw new Error('Model düzenleme verisi geçersiz.');
  const transform = value.transform;
  const parts = ['position', 'rotation', 'scale'] as const;
  for (const part of parts) {
    const vector = transform[part];
    if (!Array.isArray(vector) || vector.length !== 3 || !vector.every((component) => typeof component === 'number' && Number.isFinite(component))) throw new Error('Model dönüşüm verisi geçersiz.');
  }
  const position = transform.position as number[];
  const rotation = transform.rotation as number[];
  const scale = transform.scale as number[];
  if (position.some((component) => Math.abs(component) > 1_000_000)
    || rotation.some((component) => Math.abs(component) > Math.PI * 1000)
    || scale.some((component) => component < 0.001 || component > 10_000)) throw new Error('Model dönüşüm sınırları geçersiz.');
  if (value.materials !== undefined) {
    if (!Array.isArray(value.materials) || value.materials.length > 256) throw new Error('Materyal düzenleme listesi geçersiz.');
    const seen = new Set<string>();
    for (const item of value.materials) {
      if (!isRecord(item) || typeof item.materialId !== 'string' || !/^material-\d+$/.test(item.materialId) || seen.has(item.materialId)
        || typeof item.name !== 'string' || item.name.length > 128 || typeof item.baseColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(item.baseColor)
        || typeof item.roughness !== 'number' || !Number.isFinite(item.roughness) || item.roughness < 0 || item.roughness > 1
        || typeof item.metalness !== 'number' || !Number.isFinite(item.metalness) || item.metalness < 0 || item.metalness > 1
        || typeof item.opacity !== 'number' || !Number.isFinite(item.opacity) || item.opacity < 0 || item.opacity > 1) throw new Error('Materyal düzenleme değeri geçersiz.');
      seen.add(item.materialId);
    }
  }

  const generations = [project.generation, ...(Array.isArray(project.batchGenerations) ? project.batchGenerations : [])].filter(isRecord);
  const sources = generations.flatMap((generation) => {
    const texture = isRecord(generation.texture) ? generation.texture : undefined;
    const assets = [generation.archiveAsset, texture?.archiveAsset].filter(isRecord);
    return [generation.glbPath, texture?.glbPath, ...assets.map((asset) => asset.sha256)].filter((source): source is string => typeof source === 'string');
  });
  if (!sources.includes(value.source)) throw new Error('Model düzenlemesi proje model kaynağıyla eşleşmiyor.');
}

export function validateProcessArguments(args: unknown): asserts args is string[] {
  if (!Array.isArray(args) || args.length > 32 || !args.every((arg) => typeof arg === 'string' && arg.length <= 32 * 1024 && !arg.includes('\0')) || Buffer.byteLength(JSON.stringify(args), 'utf8') > MAX_PROCESS_ARGUMENT_BYTES) throw new Error('Alt süreç argümanları geçersiz veya çok büyük.');
}

export class SourceAuthorization {
  private readonly selected = new Set<string>();
  authorizeDialogSelection(filePath: string): void { this.selected.add(filePath); }
  isAuthorized(realPath: string): boolean { return this.selected.has(realPath); }
}

export function validateProject(value: unknown): asserts value is {
  metadata: { name: string; createdAt: string; updatedAt: string };
  sources: string[];
  generationMode?: 'single' | 'batch';
  focus?: { label?: string; left?: number; top?: number; right?: number; bottom?: number };
  generation?: { output: string; glbPath: string; generatedAt: string; approved?: boolean; texture?: { objPath: string; texturePath: string; glbPath: string; generatedAt: string } };
  [key: string]: unknown;
} {
  assertPayloadSize(value);
  if (!isRecord(value) || !isRecord(value.metadata) || typeof value.metadata.name !== 'string' || !value.metadata.name.trim() || value.metadata.name.length > 160 || typeof value.metadata.createdAt !== 'string' || value.metadata.createdAt.length > 64 || typeof value.metadata.updatedAt !== 'string' || value.metadata.updatedAt.length > 64 || !Array.isArray(value.sources) || value.sources.length > 500 || !value.sources.every((item) => typeof item === 'string' && item.length <= 4096)) throw new Error('Proje verisi geçersiz.');
  if (value.formatVersion !== undefined && value.formatVersion !== 1 && value.formatVersion !== 2) throw new Error('Proje biçimi desteklenmiyor.');
  if (value.projectId !== undefined && (typeof value.projectId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(value.projectId))) throw new Error('Proje kimliği geçersiz.');
  if (value.applicationVersion !== undefined && (typeof value.applicationVersion !== 'string' || value.applicationVersion.length > 64)) throw new Error('Uygulama sürümü geçersiz.');
  if (value.sceneData !== undefined && (!isRecord(value.sceneData) || value.sceneData.version !== 1 || !Array.isArray(value.sceneData.objects) || value.sceneData.objects.length !== 0)) throw new Error('Proje sahne verisi geçersiz veya desteklenmiyor.');
  if (value.quality !== undefined && !['Low Poly', 'Medium', 'High', 'Ultra / Realistic'].includes(String(value.quality))) throw new Error('Proje kalite ayarı geçersiz.');
  if (value.polygonTarget !== undefined && (typeof value.polygonTarget !== 'number' || !Number.isInteger(value.polygonTarget) || value.polygonTarget < 100 || value.polygonTarget > 5_000_000)) throw new Error('Proje çokgen hedefi geçersiz.');
  if (value.textureMode !== undefined && value.textureMode !== 'Simple Texture' && value.textureMode !== 'PBR / Realistic Texture') throw new Error('Proje doku ayarı geçersiz.');
  if (value.uvResolution !== undefined && value.uvResolution !== 512 && value.uvResolution !== 1024 && value.uvResolution !== 2048) throw new Error('UV atlas çözünürlüğü desteklenmiyor.');
  if (value.scale !== undefined && (!isRecord(value.scale) || typeof value.scale.value !== 'number' || !Number.isFinite(value.scale.value) || value.scale.value <= 0 || value.scale.value > 1_000_000 || !['mm', 'cm', 'inch', 'ft'].includes(String(value.scale.unit)) || typeof value.scale.confidence !== 'number' || !Number.isFinite(value.scale.confidence) || value.scale.confidence < 0 || value.scale.confidence > 100)) throw new Error('Proje ölçeği geçersiz.');
  if (value.edits !== undefined && (!Array.isArray(value.edits) || value.edits.length > 500 || !value.edits.every((entry) => typeof entry === 'string' && entry.length <= 512))) throw new Error('Proje geçmişi geçersiz.');
  if (value.engine !== undefined && (!isRecord(value.engine) || typeof value.engine.id !== 'string' || value.engine.id.length > 64 || value.engine.status !== 'ready' && value.engine.status !== 'unavailable')) throw new Error('Proje motor bilgisi geçersiz.');
  if (value.training !== undefined && (!isRecord(value.training) || typeof value.training.consent !== 'boolean' || typeof value.training.eligible !== 'boolean' || typeof value.training.purpose !== 'string' || value.training.purpose.length > 160)) throw new Error('Proje eğitim ayarı geçersiz.');
  if (value.generationMode !== undefined && value.generationMode !== 'single' && value.generationMode !== 'batch') throw new Error('Üretim modu geçersiz.');
  if (value.focus !== undefined) {
    if (!isRecord(value.focus)) throw new Error('Nesne alanı geçersiz.');
    for (const key of ['left', 'top', 'right', 'bottom']) {
      const n = value.focus[key];
      if (n !== undefined && (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100)) throw new Error('Kırpma değerleri 0 ile 100 arasında olmalıdır.');
    }
    if (value.focus.label !== undefined && (typeof value.focus.label !== 'string' || value.focus.label.length > 160)) throw new Error('Nesne etiketi geçersiz.');
    const { left, top, right, bottom } = value.focus;
    if (typeof left === 'number' && typeof right === 'number' && right <= left || typeof top === 'number' && typeof bottom === 'number' && bottom <= top) throw new Error('Kırpma alanı boş olamaz.');
  }
  if (value.generation !== undefined) validateGeneration(value.generation);
  if (value.batchGenerations !== undefined && (!Array.isArray(value.batchGenerations) || value.batchGenerations.length > 500)) throw new Error('Toplu üretim kayıtları geçersiz.');
  if (Array.isArray(value.batchGenerations)) value.batchGenerations.forEach(validateGeneration);
  if (value.modelEdit !== undefined) validateModelEdit(value.modelEdit, value);
}

export function isWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

export function assertRegularFile(filePath: string, extensions: Set<string>, label: string): string {
  if (typeof filePath !== 'string' || filePath.length > 4096 || !path.isAbsolute(filePath) || !extensions.has(path.extname(filePath).toLowerCase())) throw new Error(`${label} dosya yolu veya uzantısı geçersiz.`);
  const realPath = fs.realpathSync(filePath);
  const stat = fs.statSync(realPath);
  if (!stat.isFile()) throw new Error(`${label} normal bir dosya olmalıdır.`);
  return realPath;
}

export function assertImageSignature(filePath: string): void {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === '.raw') return; // RAW üretici biçimleri ortak bir başlık kullanmaz.
  const fd = fs.openSync(filePath, 'r');
  try {
    const bytes = Buffer.alloc(16);
    const length = fs.readSync(fd, bytes, 0, bytes.length, 0);
    assertImageHeader(extension, bytes, length);
  } finally { fs.closeSync(fd); }
}

export function validateImageBytes(filePath: string, bytes: Buffer): void {
  const head = bytes.subarray(0, 16);
  assertImageHeader(path.extname(filePath).toLowerCase(), head, head.length);
}

function assertImageHeader(extension: string, bytes: Buffer, length: number): void {
    const jpeg = extension === '.jpg' || extension === '.jpeg';
    const png = extension === '.png';
    const webp = extension === '.webp';
    const bmp = extension === '.bmp';
    const tiff = ['.tif', '.tiff', '.dng', '.nef', '.cr2', '.arw', '.orf', '.rw2', '.pef'].includes(extension);
    const valid = jpeg ? length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : png ? length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : webp ? length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
      : bmp ? length >= 2 && bytes.toString('ascii', 0, 2) === 'BM'
      : tiff ? length >= 4 && ((bytes[0] === 0x49 && bytes[1] === 0x49 && (bytes[2] === 0x2a || bytes[2] === 0x2b)) || (bytes[0] === 0x4d && bytes[1] === 0x4d && (bytes[3] === 0x2a || bytes[3] === 0x2b)) || ['.cr2', '.arw', '.orf', '.rw2', '.pef', '.nef'].includes(extension) && length >= 8)
      : false;
    if (!valid) throw new Error('Görsel içeriği uzantısıyla eşleşmiyor.');
}

export function assertWorkerScript(projectRoot: string, scriptPath: string): string {
  const safePath = assertContainedFile(projectRoot, scriptPath, new Set(['.py']), 'Çalışan betiği');
  if (safePath === path.resolve(projectRoot)) throw new Error('Çalışan betiği geçersiz.');
  return safePath;
}

export function assertContainedFile(root: string, filePath: string, extensions: Set<string>, label: string): string {
  const realRoot = fs.realpathSync(root);
  const realFile = assertRegularFile(filePath, extensions, label);
  if (!isWithin(realRoot, realFile)) throw new Error(`${label} izin verilen klasörün dışında.`);
  return realFile;
}

export function assertSafeDestination(filePath: string, extensions: Set<string>, label: string): string {
  if (!path.isAbsolute(filePath) || !extensions.has(path.extname(filePath).toLowerCase())) throw new Error(`${label} için desteklenmeyen hedef veya uzantı.`);
  const parent = fs.realpathSync(path.dirname(filePath));
  const destination = path.join(parent, path.basename(filePath));
  try {
    const info = fs.lstatSync(destination);
    if (info.isSymbolicLink() || !info.isFile()) throw new Error(`${label} hedefi normal bir dosya olmalıdır.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return destination;
}

export function validateGlbHeader(filePath: string): void {
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size < 12) throw new Error('GLB dosya içeriği geçersiz.');
    const header = Buffer.alloc(12);
    if (fs.readSync(fd, header, 0, header.length, 0) !== header.length || header.toString('ascii', 0, 4) !== 'glTF' || header.readUInt32LE(4) !== 2 || header.readUInt32LE(8) !== stat.size) throw new Error('GLB dosya içeriği geçersiz.');
    const after = fs.fstatSync(fd);
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ino !== stat.ino) throw new Error('GLB okuma sırasında değişti.');
  } finally { fs.closeSync(fd); }
}

export function validateGlbBytes(data: Buffer): void {
  if (data.length < 12 || data.toString('ascii', 0, 4) !== 'glTF' || data.readUInt32LE(4) !== 2 || data.readUInt32LE(8) !== data.length) throw new Error('GLB dosya içeriği geçersiz.');
}

export function readFileOnce(filePath: string, maxBytes: number): Buffer {
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size > maxBytes) throw new Error('Dosya türü veya boyutu izin verilen sınırın dışında.');
    const data = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < data.length) {
      const length = fs.readSync(fd, data, offset, data.length - offset, offset);
      if (length === 0) throw new Error('Dosya okunurken beklenmedik son bulundu.');
      offset += length;
    }
    const after = fs.fstatSync(fd);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ino !== before.ino) throw new Error('Dosya okuma sırasında değişti.');
    return data;
  } finally { fs.closeSync(fd); }
}

export function isAllowedRendererUrl(candidate: string, development: boolean, appFilePath: string): boolean {
  try {
    const url = new URL(candidate);
    if (development) return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port === '5173';
    return url.protocol === 'file:' && path.resolve(fileURLToPath(url)) === path.resolve(appFilePath);
  } catch { return false; }
}

export function isTrustedIpcSender(frameUrl: string | undefined, isMainFrame: boolean, development: boolean, appFilePath: string): boolean {
  return isMainFrame && typeof frameUrl === 'string' && isAllowedRendererUrl(frameUrl, development, appFilePath);
}
