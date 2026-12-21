import fs from 'node:fs';

export function removeTemporaryFiles(files: readonly string[]): void {
  for (const file of files) fs.rmSync(file, { force: true });
}
