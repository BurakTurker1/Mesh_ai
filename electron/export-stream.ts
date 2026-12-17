import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertPayloadSize, assertSafeDestination, validateGlbHeader } from './security';

export const MAX_EDITED_GLB_BYTES = 512 * 1024 * 1024;
export const MAX_EDITED_GLB_CHUNK_BYTES = 256 * 1024;
export type GlbExportStream = { destination: string; temporary: string; fd: number; size: number; closed: boolean };

export function assertEditedGlbChunkPayload(args: unknown[]): void {
  const [id, offset, chunk] = args;
  if (args.length !== 3 || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || !Number.isSafeInteger(offset) || Number(offset) < 0 || !(chunk instanceof Uint8Array) || chunk.byteLength < 1 || chunk.byteLength > MAX_EDITED_GLB_CHUNK_BYTES) throw new Error('GLB aktarım parçası geçersiz.');
  // The binary data is bounded by byteLength; JSON-stringifying its indexed elements
  // would inflate the payload and incorrectly apply the generic JSON IPC limit.
  assertPayloadSize([id, offset]);
}

function validateGlbContainer(filePath: string): void {
  validateGlbHeader(filePath);
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const total = fs.fstatSync(fd).size;
    const header = Buffer.alloc(20);
    if (fs.readSync(fd, header, 0, header.length, 0) !== header.length) throw new Error('GLB yapısı eksik.');
    const jsonLength = header.readUInt32LE(12);
    if (header.readUInt32LE(16) !== 0x4e4f534a || jsonLength < 2 || jsonLength > 64 * 1024 * 1024 || 20 + jsonLength > total) throw new Error('GLB JSON bölümü geçersiz.');
    const jsonBytes = Buffer.alloc(jsonLength);
    if (fs.readSync(fd, jsonBytes, 0, jsonLength, 20) !== jsonLength) throw new Error('GLB JSON bölümü eksik.');
    const document = JSON.parse(jsonBytes.toString('utf8').trimEnd()) as { asset?: { version?: string } };
    if (document.asset?.version !== '2.0') throw new Error('GLB glTF 2.0 belgesi içermiyor.');
    let offset = 20 + jsonLength;
    while (offset < total) {
      const chunkHeader = Buffer.alloc(8);
      if (offset + 8 > total || fs.readSync(fd, chunkHeader, 0, 8, offset) !== 8) throw new Error('GLB veri bölümü başlığı geçersiz.');
      const length = chunkHeader.readUInt32LE(0);
      if (length % 4 !== 0 || offset + 8 + length > total) throw new Error('GLB veri bölümü boyutu geçersiz.');
      offset += 8 + length;
    }
    if (offset !== total) throw new Error('GLB bölümleri dosya boyutuyla eşleşmiyor.');
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('GLB JSON belgesi çözümlenemedi.');
    throw error;
  } finally { fs.closeSync(fd); }
}

export function beginGlbExport(destinationPath: string): GlbExportStream {
  const destination = assertSafeDestination(destinationPath, new Set(['.glb']), 'GLB dışa aktarma');
  const temporary = path.join(path.dirname(destination), `.mesh-ai-export-${randomUUID()}.glb`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  return { destination, temporary, fd, size: 0, closed: false };
}

export function appendGlbExportChunk(stream: GlbExportStream, offset: number, chunk: Uint8Array): void {
  if (stream.closed || !Number.isSafeInteger(offset) || offset !== stream.size || !(chunk instanceof Uint8Array) || chunk.byteLength < 1 || chunk.byteLength > MAX_EDITED_GLB_CHUNK_BYTES || stream.size + chunk.byteLength > MAX_EDITED_GLB_BYTES) throw new Error('GLB aktarım parçası geçersiz veya sırası bozuk.');
  let written = 0;
  while (written < chunk.byteLength) written += fs.writeSync(stream.fd, chunk, written, chunk.byteLength - written, offset + written);
  stream.size += chunk.byteLength;
}

export function finishGlbExport(stream: GlbExportStream): string {
  try {
    if (stream.closed || stream.size < 12) throw new Error('GLB dışa aktarma verisi eksik.');
    fs.fsyncSync(stream.fd);
    fs.closeSync(stream.fd);
    stream.closed = true;
    validateGlbContainer(stream.temporary);
    const destination = assertSafeDestination(stream.destination, new Set(['.glb']), 'GLB dışa aktarma');
    fs.renameSync(stream.temporary, destination);
    return destination;
  } catch (error) {
    abortGlbExport(stream);
    throw error;
  }
}

export function abortGlbExport(stream: GlbExportStream): void {
  if (!stream.closed) { try { fs.closeSync(stream.fd); } catch { /* already closed */ } stream.closed = true; }
  try { fs.rmSync(stream.temporary, { force: true }); } catch { /* best effort cleanup */ }
}
