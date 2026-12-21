import AdmZip from 'adm-zip';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Generation, Project, ProjectArchiveAsset } from '../src/types';
import { createProjectDocument, PROJECT_FORMAT_VERSION } from '../src/project-core';
import { PROJECT_ARCHIVE_LIMITS, readProjectAssetFromArchiveBuffer, readProjectJsonFile, readProjectJsonFromArchiveBuffer, validateProjectArchiveBuffer } from './project-archive';
import { assertRegularFile, assertSafeDestination, isRecord, readFileOnce, validateGlbBytes, validateProject } from './security';
import { extractGlbTexture, type GlbTextureRole } from './glb-textures';

const projectExtensions = new Set(['.my3d']);
const RECENT_LIMIT = 10;
const MAX_RECENT_BYTES = 1024 * 1024;
type RecentRecord = { id: string; path: string; name: string; modifiedAt: string; lastOpenedAt: string };
export type RecentProject = RecentRecord & { status: 'ready' | 'missing' | 'invalid' };
export type ProjectAssetResolver = (glbPath: string, existingAsset?: ProjectArchiveAsset) => Buffer;

function canonicalRecentId(filePath: string): string {
  return createHash('sha256').update(path.normalize(path.resolve(filePath)).toLocaleLowerCase('en-US')).digest('hex').slice(0, 32);
}

export function normalizeProjectDocument(value: unknown, filePath: string, applicationVersion: string): Project {
  validateProject(value);
  const source = value as Project & { formatVersion?: number };
  const formatVersion = source.formatVersion ?? 1;
  if (formatVersion !== 1 && formatVersion !== PROJECT_FORMAT_VERSION) throw new Error(`Desteklenmeyen proje biçimi: ${formatVersion}.`);
  if (source.projectId !== undefined && (typeof source.projectId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(source.projectId))) throw new Error('Proje kimliği geçersiz.');
  if (source.applicationVersion !== undefined && (typeof source.applicationVersion !== 'string' || source.applicationVersion.length > 64)) throw new Error('Uygulama sürümü geçersiz.');
  if (source.sceneData !== undefined && (!isRecord(source.sceneData) || source.sceneData.version !== 1 || !Array.isArray(source.sceneData.objects) || source.sceneData.objects.length !== 0)) throw new Error('Bu proje dosyasındaki sahne verisi henüz desteklenmiyor.');
  const fallbackId = createHash('sha256').update(`${path.resolve(filePath)}\0${source.metadata.createdAt}\0${source.metadata.name}`).digest('hex').slice(0, 32);
  return {
    ...source,
    formatVersion: PROJECT_FORMAT_VERSION,
    projectId: source.projectId ?? fallbackId,
    applicationVersion: source.applicationVersion ?? applicationVersion,
    sceneData: source.sceneData ?? { version: 1, objects: [] },
  };
}

export function createNewProject(name: string, applicationVersion: string, now?: string): Project {
  return createProjectDocument(name, randomUUID(), applicationVersion, now);
}

export function openProjectFile(filePath: string, applicationVersion: string): { path: string; project: Project } {
  const safePath = assertRegularFile(filePath, projectExtensions, 'Proje');
  const project = normalizeProjectDocument(readProjectJsonFile(safePath), safePath, applicationVersion);
  return { path: safePath, project };
}

function embedGenerationAsset(generation: Generation, resolveAsset: ProjectAssetResolver | undefined, assets: Map<string, Buffer>): Generation {
  if (!generation.archiveAsset && !resolveAsset) return generation;
  if (!resolveAsset) throw new Error('Gömülü model dosyasını güvenli biçimde kaydetmek için kaynak çözücü gerekir.');
  const embed = (glbPath: string, existingAsset?: ProjectArchiveAsset): ProjectArchiveAsset => {
    const bytes = resolveAsset(glbPath, existingAsset);
    if (!Buffer.isBuffer(bytes) || bytes.length < 12 || bytes.length > 100 * 1024 * 1024) throw new Error('Model dosyası 100 MiB sınırını aşıyor veya geçersiz.');
    validateGlbBytes(bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const archivePath = `models/${sha256}.glb`;
    const previous = assets.get(archivePath);
    if (previous && !previous.equals(bytes)) throw new Error('Model varlığı hash çakışması.');
    assets.set(archivePath, bytes);
    return { archivePath, sha256, size: bytes.length };
  };
  const archiveAsset = embed(generation.glbPath, generation.archiveAsset);
  const texture = generation.texture ? { ...generation.texture, archiveAsset: embed(generation.texture.glbPath, generation.texture.archiveAsset) } : undefined;
  return { ...generation, archiveAsset, ...(texture ? { texture } : {}) };
}

export function projectArchiveAssets(project: Project): ProjectArchiveAsset[] {
  const generations = [...(project.generation ? [project.generation] : []), ...(project.batchGenerations ?? [])];
  return generations.flatMap((generation) => [generation.archiveAsset, generation.texture?.archiveAsset].filter((asset): asset is ProjectArchiveAsset => asset !== undefined));
}

export function readProjectAssetFile(filePath: string, assetId: string): Buffer {
  if (!/^[a-f0-9]{64}$/.test(assetId)) throw new Error('Proje model kimliği geçersiz.');
  const safePath = assertRegularFile(filePath, projectExtensions, 'Proje');
  const archive = readFileOnce(safePath, PROJECT_ARCHIVE_LIMITS.archiveBytes);
  const projectJson = readProjectJsonFromArchiveBuffer(archive);
  validateProject(projectJson);
  const reference = projectArchiveAssets(projectJson as Project).find((asset) => asset.sha256 === assetId && asset.archivePath === `models/${assetId}.glb`);
  if (!reference) throw new Error('Model bu proje arşivinde tanımlı değil.');
  const entries = validateProjectArchiveBuffer(archive);
  const entry = entries.find((candidate) => candidate.name === reference.archivePath && !candidate.isDirectory);
  if (!entry) throw new Error('Proje model dosyası eksik.');
  return readProjectAssetFromArchiveBuffer(archive, assetId, reference.size, reference.sha256);
}

export function readProjectTextureFile(filePath: string, assetId: string, role: GlbTextureRole): { bytes: Buffer; width: number; height: number } {
  return extractGlbTexture(readProjectAssetFile(filePath, assetId), role);
}

function writeAtomic(filePath: string, content: string): void {
  const temporary = path.join(path.dirname(filePath), `.mesh-ai-${randomUUID()}.tmp`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  try { fs.renameSync(temporary, filePath); }
  finally { fs.rmSync(temporary, { force: true }); }
}

export function saveProjectFile(filePath: string, value: Project, applicationVersion: string, modifiedAt = new Date().toISOString(), resolveAsset?: ProjectAssetResolver): { path: string; project: Project } {
  const destination = assertSafeDestination(filePath, projectExtensions, 'Proje kaydı');
  const project = normalizeProjectDocument(value, destination, applicationVersion);
  const assets = new Map<string, Buffer>();
  const generations = [...(project.generation ? [project.generation] : []), ...(project.batchGenerations ?? [])];
  const embedded = generations.map((generation) => embedGenerationAsset(generation, resolveAsset, assets));
  let index = 0;
  const saved: Project = {
    ...project,
    metadata: { ...project.metadata, updatedAt: modifiedAt },
    applicationVersion,
    ...(project.generation ? { generation: embedded[index++] } : {}),
    ...(project.batchGenerations ? { batchGenerations: embedded.slice(index) } : {}),
  };
  const zip = new AdmZip();
  zip.addFile('project.json', Buffer.from(JSON.stringify(saved, null, 2)));
  zip.addFile('metadata/README.txt', Buffer.from('Mesh AI project container. Source image locations are referenced and are not copied automatically.'));
  if (!assets.size) zip.addFile('models/.keep', Buffer.alloc(0));
  for (const [archivePath, bytes] of assets) zip.addFile(archivePath, bytes);
  zip.addFile('textures/.keep', Buffer.alloc(0));
  zip.addFile('history/.keep', Buffer.alloc(0));
  zip.addFile('checkpoints/.keep', Buffer.alloc(0));
  const temporary = path.join(path.dirname(destination), `.mesh-ai-${randomUUID()}.my3d`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  fs.closeSync(fd);
  try {
    zip.writeZip(temporary);
    if (fs.statSync(temporary).size > PROJECT_ARCHIVE_LIMITS.archiveBytes) throw new Error('Proje arşivi 128 MiB sınırını aşıyor.');
    assertSafeDestination(destination, projectExtensions, 'Proje kaydı');
    fs.renameSync(temporary, destination);
  } finally { fs.rmSync(temporary, { force: true }); }
  return { path: destination, project: saved };
}

function recentFile(userDataPath: string): string {
  fs.mkdirSync(userDataPath, { recursive: true });
  if (fs.lstatSync(userDataPath).isSymbolicLink()) throw new Error('Son projeler klasörü bağlantı olamaz.');
  return path.join(fs.realpathSync(userDataPath), 'recent-projects.json');
}

function readRecentRecords(filePath: string): RecentRecord[] {
  try {
    const value: unknown = JSON.parse(readFileOnce(filePath, MAX_RECENT_BYTES).toString('utf8'));
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is RecentRecord => isRecord(item) && typeof item.id === 'string' && /^[a-f0-9]{32}$/.test(item.id) && typeof item.path === 'string' && item.path.length <= 4096 && path.isAbsolute(item.path) && path.extname(item.path).toLowerCase() === '.my3d' && typeof item.name === 'string' && item.name.length <= 160 && typeof item.modifiedAt === 'string' && item.modifiedAt.length <= 64 && typeof item.lastOpenedAt === 'string' && item.lastOpenedAt.length <= 64).slice(0, RECENT_LIMIT);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    return [];
  }
}

export function listRecentProjects(userDataPath: string, applicationVersion: string): RecentProject[] {
  const records = readRecentRecords(recentFile(userDataPath));
  return records.map((record) => {
    try {
      const opened = openProjectFile(record.path, applicationVersion);
      return { ...record, name: opened.project.metadata.name, modifiedAt: opened.project.metadata.updatedAt, status: 'ready' };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return { ...record, status: code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'invalid' };
    }
  });
}

export function rememberProject(userDataPath: string, projectPath: string, project: Project, now = new Date().toISOString()): RecentRecord[] {
  const filePath = recentFile(userDataPath);
  const id = canonicalRecentId(projectPath);
  const records = readRecentRecords(filePath).filter((item) => item.id !== id);
  const next: RecentRecord[] = [{ id, path: path.resolve(projectPath), name: project.metadata.name, modifiedAt: project.metadata.updatedAt, lastOpenedAt: now }, ...records].slice(0, RECENT_LIMIT);
  writeAtomic(filePath, JSON.stringify(next, null, 2));
  return next;
}

export function openRecentProject(userDataPath: string, id: string, applicationVersion: string): { path: string; project: Project } {
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw new Error('Son proje kimliği geçersiz.');
  const records = readRecentRecords(recentFile(userDataPath));
  const record = records.find((item) => item.id === id);
  if (!record) throw new Error('Son projeler listesinde bu kayıt bulunamadı.');
  return openProjectFile(record.path, applicationVersion);
}
