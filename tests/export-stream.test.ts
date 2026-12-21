import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { abortGlbExport, appendGlbExportChunk, assertEditedGlbChunkPayload, beginGlbExport, finishGlbExport, MAX_EDITED_GLB_CHUNK_BYTES } from '../electron/export-stream';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function tempRoot() { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ai-export-test-')); roots.push(root); return root; }

describe('edited GLB file stream', () => {
  it('accepts a bounded binary IPC chunk without expanding it through the generic JSON limit', () => {
    const chunk = new Uint8Array(MAX_EDITED_GLB_CHUNK_BYTES);
    expect(Buffer.byteLength(JSON.stringify(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0, chunk]))).toBeGreaterThan(2 * 1024 * 1024);
    expect(() => assertEditedGlbChunkPayload(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0, chunk])).not.toThrow();
    expect(() => assertEditedGlbChunkPayload(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0, new Uint8Array(MAX_EDITED_GLB_CHUNK_BYTES + 1)])).toThrow(/geçersiz/);
  });

  it('requires ordered bounded chunks and atomically commits a valid GLB header', () => {
    const root = tempRoot();
    const destination = path.join(root, 'edited.glb');
    const json = Buffer.from('{"asset":{"version":"2.0"}}', 'utf8');
    const jsonLength = Math.ceil(json.length / 4) * 4;
    const bytes = Buffer.alloc(20 + jsonLength, 0x20); bytes.write('glTF', 0, 'ascii'); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(bytes.length, 8); bytes.writeUInt32LE(jsonLength, 12); bytes.writeUInt32LE(0x4e4f534a, 16); json.copy(bytes, 20);
    const stream = beginGlbExport(destination);
    expect(() => appendGlbExportChunk(stream, 2, bytes.subarray(0, 6))).toThrow(/sırası bozuk/);
    appendGlbExportChunk(stream, 0, bytes.subarray(0, 16));
    appendGlbExportChunk(stream, 16, bytes.subarray(16));
    expect(finishGlbExport(stream)).toBe(destination);
    expect(fs.readFileSync(destination)).toEqual(bytes);
    expect(fs.readdirSync(root)).toEqual(['edited.glb']);
  });

  it('preserves an existing destination and removes temporary output on invalid GLB', () => {
    const root = tempRoot();
    const destination = path.join(root, 'existing.glb');
    fs.writeFileSync(destination, 'original');
    const stream = beginGlbExport(destination);
    appendGlbExportChunk(stream, 0, Buffer.from('not-a-valid-glb'));
    expect(() => finishGlbExport(stream)).toThrow(/GLB/);
    expect(fs.readFileSync(destination, 'utf8')).toBe('original');
    expect(fs.readdirSync(root)).toEqual(['existing.glb']);
  });

  it('cleans up cancelled streams and rejects non-GLB destinations', () => {
    const root = tempRoot();
    expect(() => beginGlbExport(path.join(root, 'mesh.obj'))).toThrow(/uzantı/);
    const stream = beginGlbExport(path.join(root, 'cancelled.glb'));
    abortGlbExport(stream);
    const incomplete = beginGlbExport(path.join(root, 'incomplete.glb'));
    appendGlbExportChunk(incomplete, 0, Buffer.from('short'));
    expect(() => finishGlbExport(incomplete)).toThrow(/eksik/);
    expect(fs.readdirSync(root)).toEqual([]);
  });
});
