import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { createNewProject, listRecentProjects, normalizeProjectDocument, openProjectFile, openRecentProject, readProjectAssetFile, rememberProject, saveProjectFile } from '../electron/project-management';
import { createProjectDocument, hasUnsavedChanges, projectSnapshot } from '../src/project-core';
import { validateProject } from '../electron/security';

const directories: string[] = [];
function tempDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ai-project-'));
  directories.push(directory);
  return directory;
}
afterEach(() => { for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });

describe('project lifecycle', () => {
  it('creates a project with validated metadata and a stable ID', () => {
    const project = createNewProject('Chair', '0.3.0', '2026-12-02T12:00:00.000Z');
    expect(project.metadata).toEqual({ name: 'Chair', createdAt: '2026-12-02T12:00:00.000Z', updatedAt: '2026-12-02T12:00:00.000Z' });
    expect(project.projectId).toMatch(/^[a-f0-9-]{36}$/);
    expect(project.formatVersion).toBe(2);
    expect(project.sceneData.objects).toEqual([]);
    expect(() => createNewProject('   ', '0.3.0')).toThrow(/Proje adı/);
  });

  it('saves and opens a .my3d project, preserving metadata and settings', () => {
    const directory = tempDirectory();
    const file = path.join(directory, 'chair.my3d');
    const project = createNewProject('Chair', '0.3.0', '2026-12-01T12:00:00.000Z');
    project.sources = ['C:\\images\\chair.png'];
    project.scale = { value: 42, unit: 'cm', confidence: 90 };
    const saved = saveProjectFile(file, project, '0.4.0', '2026-12-02T12:00:00.000Z');
    const opened = openProjectFile(file, '0.4.0');
    expect(opened.path).toBe(file);
    expect(opened.project.projectId).toBe(project.projectId);
    expect(opened.project.metadata.updatedAt).toBe('2026-12-02T12:00:00.000Z');
    expect(opened.project.applicationVersion).toBe('0.4.0');
    expect(opened.project.sources).toEqual(project.sources);
    expect(opened.project.scale).toEqual(project.scale);
    expect(saved.project).toEqual(opened.project);
  });

  it('supports Save As to another destination without overwriting the original project', () => {
    const directory = tempDirectory();
    const firstPath = path.join(directory, 'first.my3d');
    const secondPath = path.join(directory, 'second.my3d');
    const project = createNewProject('Original', '0.3.0');
    saveProjectFile(firstPath, project, '0.3.0');
    const copy = { ...project, metadata: { ...project.metadata, name: 'Copy' } };
    saveProjectFile(secondPath, copy, '0.3.0');
    expect(openProjectFile(firstPath, '0.3.0').project.metadata.name).toBe('Original');
    expect(openProjectFile(secondPath, '0.3.0').project.metadata.name).toBe('Copy');
  });

  it('fills additive fields when reading a legacy v1 document', () => {
    const directory = tempDirectory();
    const project = createNewProject('Legacy', '0.3.0');
    const { projectId: _projectId, applicationVersion: _applicationVersion, sceneData: _sceneData, ...legacy } = project;
    const migrated = normalizeProjectDocument(legacy, path.join(directory, 'legacy.my3d'), '0.4.0');
    expect(migrated.projectId).toHaveLength(32);
    expect(migrated.applicationVersion).toBe('0.4.0');
    expect(migrated.sceneData).toEqual({ version: 1, objects: [] });
    expect(normalizeProjectDocument(legacy, path.join(directory, 'legacy.my3d'), '0.4.0').projectId).toBe(migrated.projectId);
  });

  it('opens and upgrades an actual legacy .my3d archive on save', () => {
    const directory = tempDirectory();
    const file = path.join(directory, 'legacy.my3d');
    const current = createNewProject('Legacy', '0.3.0');
    const { projectId: _id, applicationVersion: _appVersion, sceneData: _scene, ...legacy } = current;
    const archive = new AdmZip();
    archive.addFile('project.json', Buffer.from(JSON.stringify(legacy)));
    archive.writeZip(file);
    const opened = openProjectFile(file, '0.4.0');
    expect(opened.project.applicationVersion).toBe('0.4.0');
    expect(opened.project.projectId).toHaveLength(32);
    const saved = saveProjectFile(file, opened.project, '0.4.0');
    expect(openProjectFile(file, '0.4.0').project).toEqual(saved.project);
  });

  it('rejects invalid project metadata, unsupported versions, and unsupported scene data', () => {
    const project = createNewProject('Valid', '0.3.0');
    expect(() => validateProject({ ...project, metadata: { ...project.metadata, name: '   ' } })).toThrow(/Proje verisi/);
    expect(() => validateProject({ ...project, scale: { value: Number.NaN, unit: 'cm', confidence: 10 } })).toThrow(/ölçeği/);
    expect(() => normalizeProjectDocument({ ...project, projectId: '../bad' }, 'valid.my3d', '0.3.0')).toThrow(/kimliği/);
    expect(() => normalizeProjectDocument({ ...project, formatVersion: 3 }, 'valid.my3d', '0.3.0')).toThrow();
    expect(() => normalizeProjectDocument({ ...project, sceneData: { version: 1, objects: [{ type: 'mesh' }] } }, 'valid.my3d', '0.3.0')).toThrow(/sahne/);
  });

  it('reports missing and malformed project files and rejects invalid paths', () => {
    const directory = tempDirectory();
    expect(() => openProjectFile(path.join(directory, 'missing.my3d'), '0.3.0')).toThrow();
    const broken = path.join(directory, 'broken.my3d');
    fs.writeFileSync(broken, 'not a zip');
    expect(() => openProjectFile(broken, '0.3.0')).toThrow();
    expect(() => openProjectFile(path.join(directory, 'wrong.zip'), '0.3.0')).toThrow(/uzantısı/);
    expect(() => saveProjectFile(path.join(directory, '..', 'outside.txt'), createNewProject('X', '0.3.0'), '0.3.0')).toThrow();
  });

  it('tracks dirty state against the last saved snapshot', () => {
    const project = createProjectDocument('Saved', '1234567890abcdef', '0.3.0');
    const saved = projectSnapshot(project);
    expect(hasUnsavedChanges(project, saved)).toBe(false);
    expect(hasUnsavedChanges({ ...project, metadata: { ...project.metadata, name: 'Edited' } }, saved)).toBe(true);
  });

  it('persists the active model transform in the existing v2 project and restores it on reopen', () => {
    const directory = tempDirectory();
    const source = path.join(directory, 'editable.glb');
    const bytes = Buffer.alloc(20);
    bytes.write('glTF', 0, 'ascii'); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(20, 8);
    fs.writeFileSync(source, bytes);
    const file = path.join(directory, 'editable.my3d');
    const project = createNewProject('Editable', '0.4.0');
    project.generation = { output: directory, glbPath: source, generatedAt: '2026-12-17T00:00:00.000Z', engine: 'hunyuan3d' };
    project.modelEdit = {
      source,
      transform: { position: [1.25, -2, 3], rotation: [0.1, Math.PI / 4, -0.25], scale: [1.5, 2, 0.75] },
      materials: [{ materialId: 'material-0', name: 'Edited Clay', baseColor: '#9b5731', roughness: 0.42, metalness: 0.23, opacity: 0.68 }],
    };

    saveProjectFile(file, project, '0.4.0', undefined, (glbPath) => fs.readFileSync(glbPath));
    const reopened = openProjectFile(file, '0.4.0').project;

    expect(reopened.formatVersion).toBe(2);
    expect(reopened.generation?.archiveAsset?.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(reopened.modelEdit).toEqual(project.modelEdit);
    expect(readProjectAssetFile(file, reopened.generation!.archiveAsset!.sha256)).toEqual(bytes);
  });

  it('rejects a saved transform that is not bound to a project model', () => {
    const project = createNewProject('Unbound edit', '0.4.0');
    project.modelEdit = { source: 'C:\\outside\\other.glb', transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } };
    expect(() => validateProject(project)).toThrow(/model kaynağıyla eşleşmiyor/);
  });

  it('embeds and reloads the real R4 GLB after moving the project archive', () => {
    const source = path.resolve('runtime/hunyuan3d/test-output/blue-ceramic-vase.glb');
    if (!fs.existsSync(source)) return;
    const directory = tempDirectory();
    const original = path.join(directory, 'vase.my3d');
    const movedDirectory = path.join(directory, 'moved'); fs.mkdirSync(movedDirectory);
    const moved = path.join(movedDirectory, 'vase.my3d');
    const project = createNewProject('R4 vase', '0.4.0');
    project.generation = { output: path.dirname(source), glbPath: source, generatedAt: new Date().toISOString(), engine: 'hunyuan3d' };
    saveProjectFile(original, project, '0.4.0', undefined, (glbPath) => fs.readFileSync(glbPath));
    const opened = openProjectFile(original, '0.4.0').project;
    const ref = opened.generation?.archiveAsset;
    expect(ref?.size).toBe(fs.statSync(source).size);
    expect(fs.statSync(original).size).toBeGreaterThan(5 * 1024 * 1024);
    fs.copyFileSync(original, moved);
    const reopened = openProjectFile(moved, '0.4.0').project;
    const bytes = readProjectAssetFile(moved, reopened.generation!.archiveAsset!.sha256);
    expect(bytes.length).toBe(ref!.size);
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('glTF');
  }, 120_000);

  it('returns a controlled error when an embedded model is missing or corrupt', () => {
    const directory = tempDirectory();
    const source = path.join(directory, 'model.glb');
    const bytes = Buffer.alloc(20); bytes.write('glTF', 0, 'ascii'); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(20, 8);
    fs.writeFileSync(source, bytes);
    const file = path.join(directory, 'project.my3d');
    const project = createNewProject('Embedded', '0.4.0');
    project.generation = { output: directory, glbPath: source, generatedAt: new Date().toISOString(), engine: 'hunyuan3d' };
    saveProjectFile(file, project, '0.4.0', undefined, (glbPath) => fs.readFileSync(glbPath));
    const assetId = openProjectFile(file, '0.4.0').project.generation!.archiveAsset!.sha256;
    const archive = new AdmZip(file); archive.deleteFile(`models/${assetId}.glb`); archive.writeZip(file);
    expect(() => readProjectAssetFile(file, assetId)).toThrow(/eksik/i);
    saveProjectFile(file, project, '0.4.0', undefined, (glbPath) => fs.readFileSync(glbPath));
    const corrupt = new AdmZip(file); const altered = Buffer.from(bytes); altered[12] = 0xff; corrupt.updateFile(`models/${assetId}.glb`, altered); corrupt.writeZip(file);
    expect(() => readProjectAssetFile(file, assetId)).toThrow();
  });

  it('updates recent projects, opens by opaque ID, and identifies missing or broken entries', () => {
    const directory = tempDirectory();
    const userData = path.join(directory, 'user-data');
    const firstPath = path.join(directory, 'first.my3d');
    const secondPath = path.join(directory, 'second.my3d');
    const project = createNewProject('Recent', '0.3.0');
    saveProjectFile(firstPath, project, '0.3.0');
    saveProjectFile(secondPath, { ...project, metadata: { ...project.metadata, name: 'Broken later' } }, '0.3.0');
    const firstRecord = rememberProject(userData, firstPath, project, '2026-12-02T12:00:00.000Z')[0];
    const secondRecord = rememberProject(userData, secondPath, { ...project, metadata: { ...project.metadata, name: 'Broken later' } }, '2026-12-02T12:01:00.000Z')[0];
    expect(listRecentProjects(userData, '0.3.0').map((item) => item.id)).toEqual([secondRecord.id, firstRecord.id]);
    expect(openRecentProject(userData, firstRecord.id, '0.3.0').project.metadata.name).toBe('Recent');
    fs.writeFileSync(secondPath, 'broken archive');
    fs.rmSync(firstPath);
    const records = listRecentProjects(userData, '0.3.0');
    expect(records.find((item) => item.id === firstRecord.id)?.status).toBe('missing');
    expect(records.find((item) => item.id === secondRecord.id)?.status).toBe('invalid');
    expect(() => openRecentProject(userData, '../invalid', '0.3.0')).toThrow();
  });
});
