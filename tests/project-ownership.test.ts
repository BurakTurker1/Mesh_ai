import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProjectOwnershipRepository } from '../electron/project-ownership';

function folder() { return fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ai-ownership-')); }

describe('main-process project ownership scopes', () => {
  it('reuses scope for the same canonical file and assigns a different scope to a copy with identical contents', () => {
    const root = folder();
    try {
      const first = path.join(root, 'first.my3d');
      const copy = path.join(root, 'copy.my3d');
      fs.writeFileSync(first, 'same logical project id');
      fs.writeFileSync(copy, 'same logical project id');
      const ownership = new ProjectOwnershipRepository(path.join(root, 'userData'));
      const firstScope = ownership.getOrCreate(first);
      expect(ownership.getOrCreate(first)).toBe(firstScope);
      expect(new ProjectOwnershipRepository(path.join(root, 'userData')).getOrCreate(first)).toBe(firstScope);
      expect(ownership.getOrCreate(copy)).not.toBe(firstScope);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('uses a new scope for Save As to another path while retaining the old file scope', () => {
    const root = folder();
    try {
      const first = path.join(root, 'first.my3d');
      const copy = path.join(root, 'copy.my3d');
      fs.writeFileSync(first, 'first content');
      fs.writeFileSync(copy, 'second content');
      const ownership = new ProjectOwnershipRepository(path.join(root, 'userData'));
      const firstScope = ownership.getOrCreate(first);
      const copyScope = ownership.saveAs(copy, first, firstScope);
      expect(copyScope).not.toBe(firstScope);
      expect(ownership.getOrCreate(first)).toBe(firstScope);
      expect(ownership.getOrCreate(copy)).toBe(copyScope);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('preserves scope across normal Save while refreshing the file fingerprint', () => {
    const root = folder();
    try {
      const file = path.join(root, 'project.my3d');
      fs.writeFileSync(file, 'version one');
      const ownership = new ProjectOwnershipRepository(path.join(root, 'userData'));
      const scope = ownership.getOrCreate(file);
      fs.writeFileSync(file, 'version two');
      ownership.bindSavedFile(file, scope);
      expect(ownership.getOrCreate(file)).toBe(scope);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('changes scope when file contents change outside an authorized save and fails closed on corrupt registry', () => {
    const root = folder();
    try {
      const file = path.join(root, 'project.my3d');
      const userData = path.join(root, 'userData');
      fs.writeFileSync(file, 'version one');
      const ownership = new ProjectOwnershipRepository(userData);
      const firstScope = ownership.getOrCreate(file);
      fs.writeFileSync(file, 'externally replaced content');
      expect(ownership.getOrCreate(file)).not.toBe(firstScope);
      fs.writeFileSync(path.join(userData, 'project-ownership.json'), '{broken');
      expect(() => ownership.getOrCreate(file)).toThrow('görev kapsamı güvenli biçimde belirlenemedi');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('resolves symlink aliases to the same canonical file scope where the platform permits symlinks', () => {
    const root = folder();
    try {
      const file = path.join(root, 'project.my3d');
      const alias = path.join(root, 'alias.my3d');
      fs.writeFileSync(file, 'project');
      try { fs.symlinkSync(file, alias, 'file'); } catch { return; }
      const ownership = new ProjectOwnershipRepository(path.join(root, 'userData'));
      expect(ownership.getOrCreate(alias)).toBe(ownership.getOrCreate(file));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
