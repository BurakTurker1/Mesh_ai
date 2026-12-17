import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertContainedFile, isWithin, validateGlbBytes } from './security';
import { QUALITY_LIMITS } from './quality-analysis';

type FileIdentity = { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number; nlink: number };
export type QualitySourceSnapshot = { path: string; bytes: Buffer; identity: FileIdentity };

function identity(stat: fs.Stats): FileIdentity {
  return { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, nlink: stat.nlink };
}
function sameIdentity(left: FileIdentity, right: FileIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs && left.nlink === right.nlink;
}
function resolveSafePath(root: string, candidate: string): string {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) throw new Error('QUALITY_ASSET_PATH_INVALID');
  const realRoot = fs.realpathSync(root);
  const normalized = path.resolve(candidate);
  if (!isWithin(realRoot, normalized)) throw new Error('QUALITY_ASSET_PATH_INVALID');
  const relative = path.relative(realRoot, normalized);
  let current = realRoot;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const info = fs.lstatSync(current);
    if (info.isSymbolicLink()) throw new Error('QUALITY_ASSET_REPARSE_POINT');
  }
  return assertContainedFile(realRoot, normalized, new Set(['.glb']), 'Kalite analizi modeli');
}

export async function captureQualitySource(root: string, candidate: string, signal: AbortSignal): Promise<QualitySourceSnapshot> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  const filePath = resolveSafePath(root, candidate);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  const handle = await fs.promises.open(filePath, flags);
  try {
    const before = identity(await handle.stat());
    if (!Number.isSafeInteger(before.size) || before.size < 20 || before.size > QUALITY_LIMITS.fileBytes) throw new Error('FILE_LIMIT_EXCEEDED');
    if (before.nlink !== 1) throw new Error('QUALITY_SOURCE_HARDLINK');
    const checkPathIdentity = () => {
      const currentPath = resolveSafePath(root, candidate);
      const pathIdentity = identity(fs.statSync(currentPath));
      if (currentPath !== filePath || !sameIdentity(before, pathIdentity)) throw new Error('QUALITY_SOURCE_CHANGED');
    };
    checkPathIdentity();
    const bytes = Buffer.allocUnsafe(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const read = await handle.read(bytes, offset, Math.min(1024 * 1024, bytes.length - offset), offset);
      if (!read.bytesRead) throw new Error('QUALITY_SOURCE_CHANGED');
      offset += read.bytesRead;
    }
    const after = identity(await handle.stat());
    if (!sameIdentity(before, after)) throw new Error('QUALITY_SOURCE_CHANGED');
    checkPathIdentity();
    validateGlbBytes(bytes);
    return { path: filePath, bytes, identity: before };
  } finally {
    await handle.close();
  }
}

export async function verifyQualitySourceUnchanged(root: string, snapshot: QualitySourceSnapshot, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  const currentPath = resolveSafePath(root, snapshot.path);
  if (currentPath !== snapshot.path) throw new Error('SOURCE_CHANGED_DURING_ANALYSIS');
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  const handle = await fs.promises.open(currentPath, flags);
  try {
    const before = identity(await handle.stat());
    if (before.nlink !== 1) throw new Error('SOURCE_CHANGED_DURING_ANALYSIS');
    const checkPathIdentity = () => {
      const pathIdentity = identity(fs.statSync(resolveSafePath(root, snapshot.path)));
      if (!sameIdentity(before, pathIdentity)) throw new Error('SOURCE_CHANGED_DURING_ANALYSIS');
    };
    checkPathIdentity();
    if (!sameIdentity(snapshot.identity, before)) throw new Error('SOURCE_CHANGED_DURING_ANALYSIS');
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(1024 * 1024);
    let offset = 0;
    while (offset < before.size) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const read = await handle.read(buffer, 0, Math.min(buffer.length, before.size - offset), offset);
      if (!read.bytesRead) throw new Error('SOURCE_CHANGED_DURING_ANALYSIS');
      hash.update(buffer.subarray(0, read.bytesRead));
      offset += read.bytesRead;
    }
    const after = identity(await handle.stat());
    if (!sameIdentity(before, after)) throw new Error('SOURCE_CHANGED_DURING_ANALYSIS');
    checkPathIdentity();
    return hash.digest('hex');
  } finally {
    await handle.close();
  }
}
