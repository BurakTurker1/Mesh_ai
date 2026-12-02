import { spawn } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

export async function runDevelopmentApp({
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  createViteServer = createServer,
  spawnProcess = spawn,
  signalTarget = process,
  logError = (message) => console.error(message),
} = {}) {
  let server;
  let child;
  let signalRequested;
  let closing = false;
  const removeSignalHandlers = () => {
    signalTarget.removeListener('SIGINT', onSigint);
    signalTarget.removeListener('SIGTERM', onSigterm);
  };
  const onSignal = (signal) => {
    signalRequested ??= signal;
    if (child?.exitCode === null && !child.killed) child.kill(signal);
  };
  const onSigint = () => onSignal('SIGINT');
  const onSigterm = () => onSignal('SIGTERM');
  signalTarget.on('SIGINT', onSigint);
  signalTarget.on('SIGTERM', onSigterm);
  try {
    server = await createViteServer({
      configFile: path.join(root, 'vite.config.ts'),
      root,
      server: { host: '127.0.0.1', port: 5173, strictPort: true },
    });
    await server.listen();
    server.printUrls();
  } catch (error) {
    removeSignalHandlers();
    try { await server?.close(); } catch { /* retain the startup error */ }
    logError(`[DEV] Vite başlatılamadı; Electron açılmadı: ${error instanceof Error ? error.message : 'Bilinmeyen hata'}`);
    return 1;
  }

  if (signalRequested) {
    removeSignalHandlers();
    await server.close();
    return signalRequested === 'SIGINT' ? 130 : 143;
  }

  child = spawnProcess(electronPath, ['.'], { cwd: root, stdio: 'inherit', windowsHide: false });
  return await new Promise((resolve) => {
    let childError;
    const closeServer = async (code) => {
      if (closing) return;
      closing = true;
      removeSignalHandlers();
      try { await server.close(); }
      catch (error) {
        logError(`[DEV] Vite kapatılamadı: ${error instanceof Error ? error.message : 'Bilinmeyen hata'}`);
        code = code || 1;
      }
      resolve(childError ? 1 : code);
    };
    child.once('error', (error) => {
      childError = error;
      logError(`[DEV] Electron başlatılamadı: ${error.message}`);
    });
    child.once('close', (code, signal) => {
      const exitCode = code ?? (signal === 'SIGINT' || signalRequested === 'SIGINT' ? 130 : signal === 'SIGTERM' || signalRequested === 'SIGTERM' ? 143 : 1);
      if (exitCode !== 0) logError(`[DEV] Electron çıkış kodu: ${exitCode}`);
      void closeServer(exitCode);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDevelopmentApp().then((code) => { process.exitCode = code; });
}
