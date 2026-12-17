import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateHunyuanImageSelection } from '../electron/image-selection';

const directories: string[] = [];
function tempDirectory() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ai-image-')); directories.push(dir); return dir; }
afterEach(() => { for (const dir of directories.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

describe('Hunyuan image selection validation', () => {
  it('accepts a supported image with matching file signature', () => {
    const file = path.join(tempDirectory(), 'valid.png');
    const bytes = Buffer.alloc(32); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
    fs.writeFileSync(file, bytes);
    expect(validateHunyuanImageSelection(file)).toBe(fs.realpathSync(file));
  });

  it('rejects extensions whose content signature does not match', () => {
    const file = path.join(tempDirectory(), 'fake.png'); fs.writeFileSync(file, Buffer.alloc(32, 1));
    expect(() => validateHunyuanImageSelection(file)).toThrow(/uzantısıyla eşleşmiyor/);
  });

  it('rejects unsupported and oversized image files', () => {
    const dir = tempDirectory(); const unsupported = path.join(dir, 'photo.raw'); fs.writeFileSync(unsupported, Buffer.alloc(32));
    expect(() => validateHunyuanImageSelection(unsupported)).toThrow();
    const oversized = path.join(dir, 'large.png'); const fd = fs.openSync(oversized, 'w'); fs.ftruncateSync(fd, 100 * 1024 * 1024 + 1); fs.closeSync(fd);
    expect(() => validateHunyuanImageSelection(oversized)).toThrow(/100 MiB/);
  });
});
