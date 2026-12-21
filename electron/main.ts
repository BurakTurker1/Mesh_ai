import { app, BrowserWindow, dialog, ipcMain, session, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile, type ChildProcess, type ExecFileException } from 'node:child_process';
import type { Project, ProjectArchiveAsset } from '../src/types';
import { toJobSummary, type JobRecord, type WorkerMessage } from '../src/job-types';
import { assertContainedFile, assertImageSignature, assertRegularFile, assertSafeDestination, assertWorkerScript, HUNYUAN_IMAGE_EXTENSIONS, IMAGE_EXTENSIONS, isAllowedRendererUrl, isRecord, isTrustedIpcSender, isWithin, readFileOnce, SourceAuthorization, validateGlbBytes, validateGlbHeader, validateImageBytes, validateProcessArguments, validateProject } from './security';
import { createNewProject, listRecentProjects, openProjectFile, openRecentProject, readProjectAssetFile, readProjectTextureFile, rememberProject, saveProjectFile } from './project-management';
import { readValidatedModel, resolveReadableModelPath } from './model-access';
import { validateHunyuanImageSelection } from './image-selection';
import { JobManager } from './job-manager';
import { JobExecutor, type JobContext } from './job-executor';
import { FileJobRepository } from './job-repository';
import { WorkerManager } from './worker-manager';
import { validateJobId, validateJobRequest } from './job-validation';
import { validateJobResult, validateQualityJobResult } from './job-result-validation';
import { acquireSingleInstance } from './single-instance';
import { createJobResultIpcHandler, createScopedJobCreateIpcHandler, createScopedJobRetryIpcHandler, createSessionProjectPayloadHandler } from './project-session';
import { createQualityAssetsIpcHandler, createQualityJobIpcHandler, createQualityRetryIpcHandler } from './quality-session';
import { listQualityAssets, resolveQualityAsset } from './quality-assets';
import { captureQualitySource, verifyQualitySourceUnchanged } from './quality-source';
import { runQualityAnalysisWorker } from './quality-worker-runner';
import { QUALITY_ANALYZER_VERSION, QUALITY_LIMITS } from './quality-analysis';
import { ProjectOwnershipRepository } from './project-ownership';
import { registerSecureIpcHandler } from './secure-ipc';
import { buildContentSecurityPolicy } from './content-security-policy';
import { removeTemporaryFiles } from './temporary-files';
import { createRendererCloseGuard } from './renderer-close';
import { abortGlbExport, appendGlbExportChunk, assertEditedGlbChunkPayload, beginGlbExport, finishGlbExport, type GlbExportStream } from './export-stream';
import { generatedTexturePath, validatePreviewPng } from './texture-preview';


type ProjectPayload = Project;
const isDev = !app.isPackaged;
const projectRoot = path.resolve(__dirname, '..');
const tripoRoot = path.join(projectRoot, 'engines', 'TripoSR');
const tripoPython = path.join(projectRoot, 'runtime', 'triposr', 'Scripts', 'python.exe');
const hunyuanRoot = path.join(projectRoot, 'runtime', 'hunyuan3d', 'source');
// Keep Hunyuan on the isolated runtime created by setup-hunyuan3d.ps1.
const hunyuanPython = path.join(projectRoot, 'runtime', 'hunyuan3d', 'Scripts', 'python.exe');
const uvPython = path.join(projectRoot, 'runtime', 'uv', 'Scripts', 'python.exe');
const hunyuanWorker = path.join(projectRoot, 'scripts', 'hunyuan-shape.py');
const libraryRoot = path.join(projectRoot, 'library');
const generatedRoot = path.join(projectRoot, 'generated');
const approvedSources = new SourceAuthorization();
const imagePreviewCache = new Map<string, { size: number; mtimeMs: number; dataUrl: string }>();
let activeProjectPath: string | null = null;
let activeProjectId: string | null = null;
let activeProjectScopeId: string | null = null;
const editedGlbExports = new Map<string, { owner: number; stream: GlbExportStream; timer: NodeJS.Timeout }>();
let allowWindowClose = false;
let mainWindow: BrowserWindow | null = null;
let jobManager: JobManager | null = null;
let rendererReady = false;
let closeGuard: ReturnType<typeof createRendererCloseGuard> | null = null;
const workerManager = new WorkerManager();
const glbExtensions = new Set(['.glb']);
const exportExtensions = new Set(['.glb', '.obj']);
type LibraryAsset = { id: string; name: string; modelPath: string; createdAt: string; sourceImage?: string; engine: string };

const singleInstance = acquireSingleInstance(app, () => mainWindow);
const hasSingleInstanceLock = singleInstance.locked;

function createWindow() {
  const window = new BrowserWindow({ width: 1440, height: 920, minWidth: 1100, minHeight: 700, backgroundColor: '#10131a', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, allowRunningInsecureContent: false } });
  mainWindow = window;
  rendererReady = false;
  closeGuard = createRendererCloseGuard({
    rendererReady: () => rendererReady,
    requestRendererClose: () => { if (!window.isDestroyed()) window.webContents.send('app:request-close'); },
    confirmUnresponsiveClose: async () => {
      if (window.isDestroyed()) return false;
      const result = await dialog.showMessageBox(window, { type: 'warning', title: 'Arayüz yanıt vermiyor', message: 'Arayüz kapanış isteğine yanıt vermedi. Kaydedilmemiş değişiklikler kaybolabilir.', buttons: ['Yine de kapat', 'Uygulamaya dön'], defaultId: 1, cancelId: 1, noLink: true });
      return result.response === 0;
    },
    closeWindow: () => { if (window.isDestroyed()) return; allowWindowClose = true; window.close(); },
    timeoutMs: 5_000,
  });
  window.on('closed', () => { closeGuard?.dispose(); if (mainWindow === window) { mainWindow = null; closeGuard = null; rendererReady = false; activeProjectPath = null; activeProjectId = null; activeProjectScopeId = null; } });
  window.on('close', (event) => { if (allowWindowClose) { allowWindowClose = false; return; } event.preventDefault(); closeGuard?.request(); });
  const isAllowedUrl = (candidate: string) => isAllowedRendererUrl(candidate, isDev, path.join(__dirname, '../dist/index.html'));
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (!isAllowedUrl(url)) event.preventDefault(); });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => { if (isMainFrame) console.error(`[RENDERER:LOAD] Yükleme başarısız (${errorCode}: ${errorDescription}).`); });
  window.webContents.on('render-process-gone', (_event, details) => console.error(`[RENDERER:CRASH] Renderer sonlandı (${details.reason}, code=${details.exitCode}).`));
  const load = isDev ? window.loadURL('http://127.0.0.1:5173') : window.loadFile(path.join(__dirname, '../dist/index.html'));
  void load.catch((error: unknown) => console.error(`[RENDERER:LOAD] Başlatılamadı (${error instanceof Error ? error.name : 'UNKNOWN'}).`));
  singleInstance.windowCreated();
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const frame = event.senderFrame;
  if (!frame || !isTrustedIpcSender(frame.url, frame === event.sender.mainFrame, isDev, path.join(__dirname, '../dist/index.html'))) throw new Error('Yetkisiz uygulama isteği.');
}

const csp = buildContentSecurityPolicy(isDev);
function installCsp(): void { session.defaultSession.webRequest.onHeadersReceived((details, callback) => { const headers = Object.fromEntries(Object.entries(details.responseHeaders ?? {}).filter(([name]) => name.toLowerCase() !== 'content-security-policy')); callback({ responseHeaders: { ...headers, 'Content-Security-Policy': [csp] } }); }); }

function handle(channel: string, callback: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
  registerSecureIpcHandler(ipcMain, channel, callback, assertTrustedSender);
}
function handleEditedGlbChunk(channel: string, callback: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
  registerSecureIpcHandler(ipcMain, channel, callback, assertTrustedSender, assertEditedGlbChunkPayload);
}
function noArgs(args: unknown[]): void { if (args.length !== 0) throw new Error('Bu işlem ek veri kabul etmiyor.'); }

function requireProject(value: unknown): ProjectPayload { validateProject(value); return value as ProjectPayload; }
function requireSource(filePath: string): string {
  let realPath: string;
  try { realPath = assertRegularFile(filePath, IMAGE_EXTENSIONS, 'Kaynak'); }
  catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as NodeJS.ErrnoException).code) : '';
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new Error('Kaynak görsel bulunamadı. Yeniden seçin.');
    if (code === 'EACCES' || code === 'EPERM') throw new Error('Kaynak görsele erişilemiyor. Erişimi kontrol edin veya yeniden seçin.');
    throw error;
  }
  if (!approvedSources.isAuthorized(realPath)) throw new Error('Bu proje kaynağı henüz yetkilendirilmedi. Görseli dosya seçicisiyle yeniden seçin.');
  if (!HUNYUAN_IMAGE_EXTENSIONS.has(path.extname(realPath).toLowerCase())) throw new Error('Hunyuan3D için JPG, PNG, WEBP, TIFF veya BMP görseli seçin.');
  if (fs.statSync(realPath).size > 100 * 1024 * 1024) throw new Error('Kaynak görsel 100 MB sınırını aşıyor.');
  assertImageSignature(realPath);
  return realPath;
}
const IMAGE_PREVIEW_SCRIPT = "from PIL import Image,ImageOps; from io import BytesIO; import base64,sys; p=sys.argv[1]; im=Image.open(p); im.verify(); im=ImageOps.exif_transpose(Image.open(p)); w,h=im.size; (w*h<=100000000) or (_ for _ in ()).throw(ValueError('IMAGE_PIXEL_LIMIT')); im.thumbnail((512,512)); out=BytesIO(); im.convert('RGB').save(out,format='JPEG',quality=82,optimize=True); print(base64.b64encode(out.getvalue()).decode('ascii'))";
function createImagePreview(filePath: string): Promise<string> {
  const python = pythonExecutable(hunyuanPython);
  return new Promise((resolve, reject) => execFileValidated(python, ['-c', IMAGE_PREVIEW_SCRIPT, filePath], { cwd: projectRoot, windowsHide: true, timeout: 30_000, maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) {
      if (stderr) console.error(`[IMAGE:DECODE] ${stderr.slice(-4096)}`);
      reject(new Error('Görsel bozuk, okunamıyor veya desteklenmeyen içerik taşıyor.'));
      return;
    }
    const encoded = stdout.trim();
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > 1_000_000) { reject(new Error('Görsel önizlemesi doğrulanamadı.')); return; }
    const dataUrl = `data:image/jpeg;base64,${encoded}`;
    const stat = fs.statSync(filePath);
    imagePreviewCache.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, dataUrl });
    resolve(dataUrl);
  }));
}
function requireProjectSources(project: ProjectPayload): ProjectPayload {
  project.sources = project.sources.map(requireSource);
  return project;
}
function requireGeneratedGlb(filePath: string): string {
  const root = ensureControlledDirectory(generatedRoot);
  const realPath = assertContainedFile(root, filePath, glbExtensions, 'Model');
  validateGlbHeader(realPath);
  return realPath;
}
function requireGeneratedOutput(directory: string, glbPath: string): { output: string; glbPath: string } {
  const root = ensureControlledDirectory(generatedRoot);
  const output = fs.realpathSync(directory);
  const stat = fs.statSync(output);
  if (!stat.isDirectory() || !isWithin(root, output)) throw new Error('Üretim klasörü izin verilen alanın dışında.');
  const glb = requireGeneratedGlb(glbPath);
  if (!isWithin(output, glb)) throw new Error('Model üretim klasörüyle eşleşmiyor.');
  return { output, glbPath: glb };
}
function validatedJobResult(job: JobRecord, value: unknown): unknown {
  if (job.type === 'model-quality') return validateQualityJobResult(job, value);
  const validated = validateJobResult(job.type, job.input.project, value);
  if (job.type === 'geometry-generation' && isRecord(validated) && Array.isArray(validated.results)) {
    for (const generation of validated.results) {
      if (!isRecord(generation)) throw new Error('Geometri görev sonucu geçersiz.');
      requireGeneratedOutput(generation.output as string, generation.glbPath as string);
    }
  } else if (job.type === 'texture-generation' && isRecord(validated) && isRecord(validated.texture)) {
    requireGeneratedGlb(validated.texture.glbPath as string);
    assertContainedFile(ensureControlledDirectory(generatedRoot), validated.texture.texturePath as string, new Set(['.png']), 'Görev dokusu');
  } else if (job.type === 'texture-bake' && isRecord(validated) && isRecord(validated.bake)) {
    requireGeneratedGlb(validated.bake.glbPath as string);
    assertContainedFile(ensureControlledDirectory(generatedRoot), validated.bake.texturePath as string, new Set(['.png']), 'Bake dokusu');
  } else if (job.type === 'pbr-map-generation' && isRecord(validated) && isRecord(validated.pbr)) {
    requireGeneratedGlb(validated.pbr.glbPath as string);
    assertContainedFile(ensureControlledDirectory(generatedRoot), validated.pbr.metallicRoughnessPath as string, new Set(['.png']), 'Metallic-Roughness haritası');
    assertContainedFile(ensureControlledDirectory(generatedRoot), validated.pbr.normalPath as string, new Set(['.png']), 'Normal haritası');
  }
  return validated;
}
function isAuthorizedGeneratedModel(filePath: string): boolean {
  if (!activeProjectScopeId) return false;
  for (const job of jobManager?.list(activeProjectScopeId) ?? []) {
    if (job.status !== 'completed' || job.result === undefined || (job.type !== 'geometry-generation' && job.type !== 'texture-generation' && job.type !== 'texture-bake' && job.type !== 'pbr-map-generation')) continue;
    try {
      const result = validatedJobResult(job, job.result);
      if (job.type === 'geometry-generation' && isRecord(result) && Array.isArray(result.results) && result.results.some((item) => isRecord(item) && item.glbPath === filePath)) return true;
      if (job.type === 'texture-generation' && isRecord(result) && isRecord(result.texture) && result.texture.glbPath === filePath) return true;
      if (job.type === 'texture-bake' && isRecord(result) && isRecord(result.bake) && result.bake.glbPath === filePath) return true;
      if (job.type === 'pbr-map-generation' && isRecord(result) && isRecord(result.pbr) && result.pbr.glbPath === filePath) return true;
    } catch { /* stale or malformed generation files are not renderer-readable */ }
  }
  return false;
}
function resolveProjectModelBytes(glbPath: string, archiveAsset?: ProjectArchiveAsset): Buffer {
  if (archiveAsset) {
    if (!activeProjectPath) throw new Error('Gömülü model için açık proje bulunamadı.');
    return readProjectAssetFile(activeProjectPath, archiveAsset.sha256);
  }
  const safePath = resolveReadableModelPath(glbPath, ensureControlledDirectory(libraryRoot), ensureControlledDirectory(generatedRoot), isAuthorizedGeneratedModel);
  return Buffer.from(readValidatedModel(safePath));
}
function validatedQualityJobs(projectScopeId: string): JobRecord[] {
  const valid: JobRecord[] = [];
  for (const job of jobManager?.list(projectScopeId) ?? []) {
    if (job.type !== 'geometry-generation' || job.status !== 'completed' || job.result === undefined) continue;
    try { validatedJobResult(job, job.result); valid.push(job); } catch { /* invalid/stale outputs are unavailable for QC */ }
  }
  return valid;
}
function resolveAuthorizedQualityAsset(assetId: string, projectScopeId: string): { path: string; project: Project } | undefined {
  const asset = resolveQualityAsset(validatedQualityJobs(projectScopeId), projectScopeId, assetId);
  if (!asset) return undefined;
  const safePath = requireGeneratedGlb(asset.path);
  return { path: safePath, project: asset.project };
}
function listAuthorizedQualityAssets(projectScopeId: string) {
  return listQualityAssets(validatedQualityJobs(projectScopeId), projectScopeId);
}
function publishScopedJobs(): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('jobs:updated', (jobManager?.list(activeProjectScopeId ?? '') ?? []).map(toJobSummary));
}
function ensureControlledDirectory(directory: string): string {
  fs.mkdirSync(directory, { recursive: true });
  if (fs.lstatSync(directory).isSymbolicLink()) throw new Error('Klasör bağlantısı üzerinden dosya erişimi engellendi.');
  const real = fs.realpathSync(directory);
  if (!isWithin(fs.realpathSync(projectRoot), real)) throw new Error('Depolama klasörü uygulama dışına yönlendirildi.');
  return real;
}
function assertLibraryIndexSafe(): string {
  const root = ensureControlledDirectory(libraryRoot);
  const indexPath = path.join(root, 'index.json');
  try { if (fs.lstatSync(indexPath).isSymbolicLink()) throw new Error('Kütüphane dizin bağlantısı engellendi.'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return indexPath;
}

function powershell(command: string): Promise<string> {
  const args = ['-NoProfile', '-Command', command]; validateProcessArguments(args);
  return new Promise((resolve) => execFileValidated('powershell.exe', args, { windowsHide: true, timeout: 15_000 }, (error, stdout) => resolve(error ? '' : stdout)));
}

function execFileValidated(executable: string, args: string[], options: { cwd?: string; windowsHide?: boolean; timeout?: number; maxBuffer?: number; signal?: AbortSignal }, callback: (error: ExecFileException | null, stdout: string, stderr: string) => void): ChildProcess {
  validateProcessArguments(args);
  return execFile(executable, args, { encoding: 'utf8', ...options }, callback);
}

function pythonExecutable(candidate: string): string {
  const real = fs.realpathSync(candidate);
  if (!isWithin(fs.realpathSync(projectRoot), real) || !fs.statSync(real).isFile() || path.extname(real).toLowerCase() !== '.exe') throw new Error('Python çalışma zamanı uygulama klasörü içinde bulunamadı.');
  return real;
}

async function inspectHardware() {
  const gpu = await powershell("Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress");
  const cpu = await powershell("Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors | ConvertTo-Json -Compress");
  let gpuInfo: unknown = [], cpuInfo: unknown = {};
  try { gpuInfo = JSON.parse(gpu); } catch { /* unavailable */ }
  try { cpuInfo = JSON.parse(cpu); } catch { /* unavailable */ }
  const free = os.freemem(); const total = os.totalmem();
  return { gpu: Array.isArray(gpuInfo) ? gpuInfo : [gpuInfo], cpu: cpuInfo, ram: { total, free }, platform: process.platform, recommendation: total >= 16 * 1024 ** 3 ? 'GREEN' : total >= 8 * 1024 ** 3 ? 'YELLOW' : 'RED' };
}

function createTemporarySibling(destination: string, extension: string): string {
  const temporary = path.join(path.dirname(destination), `.mesh-ai-${randomUUID()}${extension}`);
  const fd = fs.openSync(temporary, 'wx', 0o600); fs.closeSync(fd);
  return temporary;
}
function commitTemporarySibling(temporary: string, destination: string, extensions: Set<string>, label: string): void {
  assertSafeDestination(destination, extensions, label);
  fs.renameSync(temporary, destination);
}

function tripoStatus() {
  const sourcePresent = fs.existsSync(path.join(tripoRoot, 'run.py'));
  const runtimePresent = fs.existsSync(tripoPython);
  return { id: 'triposr', sourcePresent, runtimePresent, ready: sourcePresent && runtimePresent, message: runtimePresent ? 'Hazır' : 'Python 3.10 ortamı kurulmadı' };
}

function hunyuanStatus() {
  const sourcePresent = fs.existsSync(path.join(hunyuanRoot, 'hy3dgen')) && fs.existsSync(hunyuanWorker);
  const runtimePresent = fs.existsSync(hunyuanPython);
  return { id: 'hunyuan3d' as const, sourcePresent, runtimePresent, ready: sourcePresent && runtimePresent, message: sourcePresent && runtimePresent ? 'Hunyuan3D geometri motoru hazır.' : 'Hunyuan3D geometri ortamı kuruluyor.' };
}

function textureStatus(): Promise<{ ready: boolean; message: string }> {
  const uvPackages = path.join(projectRoot, 'runtime', 'uv', 'Lib', 'site-packages');
  const atlasInstalled = fs.existsSync(uvPackages) && fs.readdirSync(uvPackages).some((entry) => /^xatlas.*\.pyd$/i.test(entry));
  const ready = fs.existsSync(uvPython) && atlasInstalled && fs.existsSync(path.join(projectRoot, 'scripts', 'uv-mapping-worker.py'));
  return Promise.resolve({ ready, message: ready ? 'CPU tabanlı xatlas UV worker hazır. Bu aşamada AI texture üretilmez.' : 'UV worker hazır değil. scripts/setup-uv-worker.ps1 ile kurulumu tamamlayın.' });
}

async function generateHunyuanGeometry(project: ProjectPayload, sourceImage: string | undefined, ordinal: number, total: number, context: JobContext): Promise<{ output: string; glbPath: string; generatedAt: string; engine: 'hunyuan3d'; sourceImage: string; approved: false; qualityReport: unknown }> {
  requireProject(project);
  const status = hunyuanStatus();
  if (!status.ready) throw new Error(status.message);
  const image = requireSource(sourceImage ?? project.sources[0] ?? '');
  if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 500) throw new Error('Üretim sırası geçersiz.');
  const sourceBytes = readFileOnce(image, 100 * 1024 * 1024);
  validateImageBytes(image, sourceBytes);
  const output = fs.mkdtempSync(path.join(ensureControlledDirectory(generatedRoot), 'generation-'));
  const sourceSnapshot = path.join(output, `source-input${path.extname(image).toLowerCase()}`);
  fs.writeFileSync(sourceSnapshot, sourceBytes, { flag: 'wx', mode: 0o600 });
  const focus = project.focus ?? {}; const left = Math.max(0, Math.min(99, Number(focus.left ?? 0))); const top = Math.max(0, Math.min(99, Number(focus.top ?? 0))); const right = Math.max(left + 1, Math.min(100, Number(focus.right ?? 100))); const bottom = Math.max(top + 1, Math.min(100, Number(focus.bottom ?? 100)));
  const processedImage = path.join(output, 'processed-input.png'); const glbPath = path.join(output, 'geometry', 'mesh.glb');
  const cropScript = "from PIL import Image; import sys; im=Image.open(sys.argv[1]).convert('RGBA'); w,h=im.size; l,t,r,b=map(float,sys.argv[3:]); im.crop((round(w*l/100),round(h*t/100),round(w*r/100),round(h*b/100))).save(sys.argv[2])";
  fs.writeFileSync(path.join(output, 'generation-manifest.json'), JSON.stringify({ schemaVersion: 3, engine: { id: 'hunyuan3d', model: 'tencent/Hunyuan3D-2mini Turbo', stage: 'geometry-only' }, projectName: project.metadata.name, sourceImages: project.sources, selectedObject: focus.label ?? 'Tüm fotoğraf', cropPercent: { left, top, right, bottom }, processedImage, generatedAt: new Date().toISOString(), texture: 'deliberately-not-generated-before-user-approval' }, null, 2));
  const python = pythonExecutable(hunyuanPython);
  context.progress(Math.min(94, 5 + ordinal), `Görsel ${ordinal} hazırlanıyor`);
  await new Promise<void>((resolve, reject) => {
    const child = execFileValidated(python, ['-c', cropScript, sourceSnapshot, processedImage, String(left), String(top), String(right), String(bottom)], { cwd: projectRoot, windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024, signal: context.signal }, (cropError, _stdout, stderr) => {
      context.worker(undefined);
      if (cropError) { if (stderr) console.error(`[HUNYUAN:${context.id}:IMAGE] ${stderr.slice(-4096)}`); reject(new Error('HUNYUAN_IMAGE_INVALID')); }
      else resolve();
    });
    context.worker(child.pid ? `worker-${child.pid}` : `${context.id}:crop`);
  });
  await workerManager.run(python, {
    jobId: context.id,
    args: [assertWorkerScript(projectRoot, hunyuanWorker), processedImage, glbPath, '--job-id', context.id],
    cwd: projectRoot,
    timeoutMs: 30 * 60_000,
    signal: context.signal,
    onWorker: context.worker,
    onMessage: (message: WorkerMessage) => { if (message.type === 'progress') context.progress(Math.min(97, 5 + Math.floor(((ordinal - 1 + message.progress / 100) / total) * 88)), message.message); },
    onStderr: (chunk) => console.error(`[HUNYUAN:${context.id}] ${chunk.slice(-4096).trimEnd()}`),
  });
  if (!fs.existsSync(glbPath)) throw new Error('HUNYUAN_OUTPUT_MISSING');
  validateGlbHeader(glbPath);
  const qcScript = "import sys,json,trimesh; m=trimesh.load(sys.argv[1],force='mesh'); v=len(m.vertices); f=len(m.faces); w=[]; w += ([] if m.is_watertight else ['Mesh kapalı değil']); print(json.dumps({'geometry':max(0,min(100,70+(20 if m.is_watertight else 0)+(10 if f>1000 else 0))),'texture':0,'similarity':0,'watertight':bool(m.is_watertight),'vertices':v,'faces':f,'warnings':w}))";
  const quality = await new Promise<string>((resolve) => {
    const child = execFileValidated(python, ['-c', qcScript, glbPath], { cwd: projectRoot, windowsHide: true, timeout: 30_000, signal: context.signal }, (qcError, stdout) => { context.worker(undefined); resolve(qcError ? '' : stdout); });
    context.worker(child.pid ? `worker-${child.pid}` : `${context.id}:quality-check`);
  });
  let qualityReport: unknown = { geometry: 0, texture: 0, similarity: 0, watertight: false, vertices: 0, faces: 0, warnings: ['QC çalıştırılamadı'] };
  try { if (quality) qualityReport = JSON.parse(quality); } catch { /* preserve the safe fallback */ }
  return { output, glbPath, generatedAt: new Date().toISOString(), engine: 'hunyuan3d', sourceImage: image, approved: false, qualityReport };
}

function generateWithTripoSR(project: ProjectPayload): Promise<{ output: string; glbPath: string; generatedAt: string; approved: false; qualityReport: unknown }> {
  requireProject(project);
  const status = tripoStatus();
  if (!status.ready) return Promise.reject(new Error('TripoSR kurulumu tamamlanmadı. scripts/setup-triposr.ps1 dosyasını çalıştırın.'));
  const image = requireSource(project.sources[0] ?? '');
  const output = fs.mkdtempSync(path.join(ensureControlledDirectory(generatedRoot), 'generation-'));
  const focus = project.focus ?? {}; const left = Math.max(0, Math.min(99, Number(focus.left ?? 0))); const top = Math.max(0, Math.min(99, Number(focus.top ?? 0))); const right = Math.max(left + 1, Math.min(100, Number(focus.right ?? 100))); const bottom = Math.max(top + 1, Math.min(100, Number(focus.bottom ?? 100)));
  const processedImage = path.join(output, 'processed-input.png');
  const cropScript = "from PIL import Image; import sys; im=Image.open(sys.argv[1]).convert('RGB'); w,h=im.size; l,t,r,b=map(float,sys.argv[3:]); im.crop((round(w*l/100),round(h*t/100),round(w*r/100),round(h*b/100))).save(sys.argv[2])";
  fs.writeFileSync(path.join(output, 'generation-manifest.json'), JSON.stringify({ schemaVersion: 2, engine: { id: 'triposr', model: 'stabilityai/TripoSR', license: 'MIT' }, projectName: project.metadata.name, sourceImages: project.sources, selectedObject: focus.label ?? 'Tüm fotoğraf', cropPercent: { left, top, right, bottom }, processedImage, generatedAt: new Date().toISOString(), training: { consent: false, eligible: false, reason: 'Explicit project-level consent is required before a dataset export.' } }, null, 2));
  const rawGlbPath = path.join(output, '0', 'mesh.glb');
  const glbPath = path.join(output, '0', 'mesh-geometry.glb');
  const generatedAt = new Date().toISOString();
  const python = pythonExecutable(tripoPython); const runScript = assertWorkerScript(tripoRoot, path.join(tripoRoot, 'run.py'));
  return new Promise((resolve, reject) => execFileValidated(python, ['-c', cropScript, image, processedImage, String(left), String(top), String(right), String(bottom)], { cwd: projectRoot, windowsHide: true, timeout: 30_000 }, (cropError) => {
    if (cropError) return reject(new Error('Seçilen nesne alanı hazırlanamadı.'));
    execFileValidated(python, [runScript, processedImage, '--output-dir', output, '--model-save-format', 'glb', '--no-remove-bg'], { cwd: tripoRoot, windowsHide: true, maxBuffer: 1024 * 1024, timeout: 30 * 60_000 }, (error) => {
      if (error) return reject(error);
      if (!fs.existsSync(rawGlbPath)) return reject(new Error('TripoSR üretimi tamamlandı ancak GLB dosyası bulunamadı.'));
      // Geometry review must be neutral: never use the source photograph as an automatic decal.
      const neutralizeScript = "import sys,trimesh,numpy as np; m=trimesh.load(sys.argv[1],force='mesh'); m.visual=trimesh.visual.ColorVisuals(mesh=m,vertex_colors=np.tile([185,194,207,255],(len(m.vertices),1))); m.export(sys.argv[2])";
      execFileValidated(python, ['-c', neutralizeScript, rawGlbPath, glbPath], { cwd: projectRoot, windowsHide: true, timeout: 2 * 60_000 }, (neutralizeError) => {
      if (neutralizeError || !fs.existsSync(glbPath)) return reject(new Error('İnceleme için dokusuz geometri hazırlanamadı.'));
      const qcScript = "import sys,json,trimesh; m=trimesh.load(sys.argv[1],force='mesh'); v=len(m.vertices); f=len(m.faces); w=[]; w += ([] if m.is_watertight else ['Mesh kapalı değil']); w += ([] if f>=100 else ['Düşük yüz sayısı']); print(json.dumps({'geometry':max(0,min(100,70+(20 if m.is_watertight else 0)+(10 if f>1000 else 0))),'texture':0,'similarity':0,'watertight':bool(m.is_watertight),'vertices':v,'faces':f,'warnings':w}))";
      execFileValidated(python, ['-c', qcScript, glbPath], { cwd: projectRoot, windowsHide: true, timeout: 30_000 }, (qcError, stdout) => { let qualityReport: unknown = { geometry: 0, texture: 0, similarity: 0, watertight: false, vertices: 0, faces: 0, warnings: ['QC çalıştırılamadı'] }; try { if (!qcError) qualityReport = JSON.parse(stdout); } catch { /* fallback */ } resolve({ output, glbPath, generatedAt, approved: false, qualityReport }); });
      });
    });
  }));
}

async function generateTexture(project: ProjectPayload, context: JobContext): Promise<{ objPath: string; texturePath: string; glbPath: string; generatedAt: string; uv: Record<string, unknown> }> {
  requireProject(project);
  if (!project.generation?.approved) throw new Error('Önce geometriyi inceleyip “Modeli Onayla” düğmesine basın.');
  const textureEngine = await textureStatus();
  if (!textureEngine.ready) throw new Error(`${textureEngine.message} Fotoğraf, onaylanmış modelin üstüne de kaplanmadı.`);
  if (!project.generation.output) throw new Error('Onaylanmış model üretim klasörü bulunamadı.');
  const currentGlb = project.generation.texture?.glbPath ?? project.generation.glbPath;
  const { output, glbPath: sourceGlb } = requireGeneratedOutput(project.generation.output, currentGlb);
  const uvDir = path.join(output, 'uv'); fs.mkdirSync(uvDir, { recursive: true });
  if (fs.lstatSync(uvDir).isSymbolicLink() || !isWithin(output, fs.realpathSync(uvDir))) throw new Error('UV çalışma klasörü üretim alanının dışında.');
  const glbPath = path.join(uvDir, `mesh-uv-${context.id}.glb`); const texturePath = path.join(uvDir, `uv-atlas-${context.id}.png`); const worker = assertWorkerScript(projectRoot, path.join(projectRoot, 'scripts', 'uv-mapping-worker.py'));
  const python = pythonExecutable(uvPython);
  const outputGlbTemp = createTemporarySibling(glbPath, '.glb'); const outputTextureTemp = createTemporarySibling(texturePath, '.png');
  const sourceGlbTemp = createTemporarySibling(path.join(uvDir, 'source.glb'), '.glb');
  let committedGlb = false;
  try {
    const model = readFileOnce(sourceGlb, 512 * 1024 * 1024); validateGlbBytes(model); fs.writeFileSync(sourceGlbTemp, model);
  } catch (error) { for (const temp of [outputGlbTemp, outputTextureTemp, sourceGlbTemp]) fs.rmSync(temp, { force: true }); throw error; }
  try {
    context.progress(5, 'UV girdileri hazırlanıyor');
    let workerResult: Record<string, unknown> | undefined;
    await workerManager.run(python, {
      jobId: context.id,
      args: [worker, sourceGlbTemp, outputGlbTemp, outputTextureTemp, '--job-id', context.id, '--resolution', String(project.uvResolution ?? 1024)],
      cwd: projectRoot,
      timeoutMs: 10 * 60_000,
      signal: context.signal,
      onWorker: context.worker,
      onStderr: (chunk) => console.error(`[UV:${context.id}] ${chunk.slice(-4096).trimEnd()}`),
      onMessage: (message) => {
        if (message.type === 'progress') context.progress(Math.min(95, message.progress), message.message);
        if (message.type === 'completed') workerResult = message.result;
      },
    });
    if (!workerResult || !isRecord(workerResult.uv) || !fs.existsSync(outputGlbTemp) || !fs.existsSync(outputTextureTemp)) throw new Error('UV_OUTPUT_MISSING');
    validateGlbBytes(readFileOnce(outputGlbTemp, 512 * 1024 * 1024));
    commitTemporarySibling(outputGlbTemp, glbPath, glbExtensions, 'UV atlas modeli');
    committedGlb = true;
    commitTemporarySibling(outputTextureTemp, texturePath, new Set(['.png']), 'UV atlas önizlemesi');
    return { objPath: '', texturePath, glbPath, generatedAt: new Date().toISOString(), uv: workerResult.uv as Record<string, unknown> };
  } catch (error) {
    if (committedGlb) fs.rmSync(glbPath, { force: true });
    fs.rmSync(texturePath, { force: true });
    throw error;
  } finally { for (const temp of [outputGlbTemp, outputTextureTemp, sourceGlbTemp]) fs.rmSync(temp, { force: true }); }
}

async function bakeBaseColor(project: ProjectPayload, context: JobContext) {
  requireProject(project);
  if (!project.generation?.approved || !project.generation.texture?.uv) throw new Error('Önce onaylı model için UV atlası oluşturun.');
  if (!project.generation.output) throw new Error('Model üretim klasörü bulunamadı.');
  const base = project.generation.texture.glbPath;
  const { output, glbPath: sourceGlb } = requireGeneratedOutput(project.generation.output, base);
  const bakeDir = path.join(output, 'bake');
  fs.mkdirSync(bakeDir, { recursive: true });
  if (fs.lstatSync(bakeDir).isSymbolicLink() || !isWithin(output, fs.realpathSync(bakeDir))) throw new Error('Bake çalışma klasörü üretim alanının dışında.');
  const destinationGlb = path.join(bakeDir, `mesh-baked-${context.id}.glb`);
  const destinationPng = path.join(bakeDir, `base-color-${context.id}.png`);
  const sourceTemp = createTemporarySibling(path.join(bakeDir, 'source.glb'), '.glb');
  const outputTemp = createTemporarySibling(destinationGlb, '.glb');
  const pngTemp = createTemporarySibling(destinationPng, '.png');
  const overridesTemp = createTemporarySibling(path.join(bakeDir, 'overrides.json'), '.json');
  let committedGlb = false;
  let committedPng = false;
  try {
    const sourceBytes = readFileOnce(sourceGlb, 512 * 1024 * 1024);
    validateGlbBytes(sourceBytes);
    fs.writeFileSync(sourceTemp, sourceBytes, { mode: 0o600 });
    const materialOverrides = (project.modelEdit?.materials ?? []).map(({ materialId, baseColor, opacity }) => ({ materialId, baseColor, opacity }));
    fs.writeFileSync(overridesTemp, JSON.stringify(materialOverrides), { mode: 0o600 });
    const worker = assertWorkerScript(projectRoot, path.join(projectRoot, 'scripts', 'texture-bake-worker.py'));
    context.progress(5, 'Bake girdileri hazırlanıyor');
    let result: Record<string, unknown> | undefined;
    await workerManager.run(pythonExecutable(uvPython), {
      jobId: context.id,
      args: [worker, sourceTemp, outputTemp, pngTemp, '--job-id', context.id, '--resolution', String(project.uvResolution ?? project.generation.texture.uv.resolution ?? 1024), '--padding', String(project.generation.texture.uv.paddingPixels), '--overrides', overridesTemp],
      cwd: projectRoot,
      timeoutMs: 20 * 60_000,
      signal: context.signal,
      onWorker: context.worker,
      onStderr: (chunk) => console.error(`[BAKE:${context.id}] ${chunk.slice(-4096).trimEnd()}`),
      onMessage: (message) => { if (message.type === 'progress') context.progress(Math.min(95, message.progress), message.message); if (message.type === 'completed') result = message.result; },
    });
    if (!result || !fs.existsSync(outputTemp) || !fs.existsSync(pngTemp)) throw new Error('TEXTURE_BAKE_OUTPUT_MISSING');
    const glb = readFileOnce(outputTemp, 512 * 1024 * 1024); validateGlbBytes(glb);
    const png = readFileOnce(pngTemp, 32 * 1024 * 1024);
    if (png.length < 24 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== (project.uvResolution ?? project.generation.texture.uv.resolution ?? 1024) || png.readUInt32BE(20) !== (project.uvResolution ?? project.generation.texture.uv.resolution ?? 1024)) throw new Error('TEXTURE_BAKE_PNG_INVALID');
    commitTemporarySibling(outputTemp, destinationGlb, glbExtensions, 'Bake modeli'); committedGlb = true;
    commitTemporarySibling(pngTemp, destinationPng, new Set(['.png']), 'Bake dokusu'); committedPng = true;
    return { bake: { ...result, glbPath: destinationGlb, texturePath: destinationPng } };
  } catch (error) {
    if (committedGlb) fs.rmSync(destinationGlb, { force: true });
    if (committedPng) fs.rmSync(destinationPng, { force: true });
    throw error;
  } finally { removeTemporaryFiles([sourceTemp, outputTemp, pngTemp, overridesTemp]); }
}

async function generatePbrMaps(project: ProjectPayload, context: JobContext) {
  requireProject(project);
  if (!project.generation?.approved || !project.generation.texture?.uv) throw new Error('Önce onaylı model için UV atlası oluşturun.');
  const sourceGlb = requireGeneratedOutput(project.generation.output, project.generation.texture.glbPath).glbPath;
  const output = requireGeneratedOutput(project.generation.output, sourceGlb).output;
  const folder = path.join(output, 'pbr'); fs.mkdirSync(folder, { recursive: true });
  if (fs.lstatSync(folder).isSymbolicLink() || !isWithin(output, fs.realpathSync(folder))) throw new Error('PBR çalışma klasörü üretim alanının dışında.');
  const glbPath = path.join(folder, `mesh-pbr-${context.id}.glb`);
  const mrPath = path.join(folder, `metallic-roughness-${context.id}.png`);
  const normalPath = path.join(folder, `normal-${context.id}.png`);
  const temps = [createTemporarySibling(glbPath, '.glb'), createTemporarySibling(mrPath, '.png'), createTemporarySibling(normalPath, '.png'), createTemporarySibling(path.join(folder, 'source.glb'), '.glb'), createTemporarySibling(path.join(folder, 'overrides.json'), '.json')];
  let committed: string[] = [];
  try {
    const [glbTemp, mrTemp, normalTemp, sourceTemp, overridesTemp] = temps;
    const source = readFileOnce(sourceGlb, 512 * 1024 * 1024); validateGlbBytes(source); fs.writeFileSync(sourceTemp, source);
    fs.writeFileSync(overridesTemp, JSON.stringify((project.modelEdit?.materials ?? []).map(({ materialId, roughness, metalness }) => ({ materialId, roughness, metalness, baseColor: '#ffffff', opacity: 1 }))));
    context.progress(5, 'PBR bake girdileri hazırlanıyor');
    let result: Record<string, unknown> | undefined;
    const worker = assertWorkerScript(projectRoot, path.join(projectRoot, 'scripts', 'pbr-map-worker.py'));
    await workerManager.run(pythonExecutable(uvPython), { jobId: context.id, args: [worker, sourceTemp, glbTemp, mrTemp, normalTemp, '--job-id', context.id, '--resolution', String(project.uvResolution ?? project.generation.texture.uv.resolution), '--padding', String(project.generation.texture.uv.paddingPixels), '--overrides', overridesTemp], cwd: projectRoot, timeoutMs: 20 * 60_000, signal: context.signal, onWorker: context.worker, onStderr: (chunk) => console.error(`[PBR:${context.id}] ${chunk.slice(-4096).trimEnd()}`), onMessage: (message) => { if (message.type === 'progress') context.progress(Math.min(95, message.progress), message.message); if (message.type === 'completed') result = message.result; } });
    if (!result || !fs.existsSync(glbTemp) || !fs.existsSync(mrTemp) || !fs.existsSync(normalTemp)) throw new Error('PBR_OUTPUT_MISSING');
    validateGlbBytes(readFileOnce(glbTemp, 512 * 1024 * 1024));
    const resolution = project.uvResolution ?? project.generation.texture.uv.resolution;
    for (const pngTemp of [mrTemp, normalTemp]) {
      const png = readFileOnce(pngTemp, 32 * 1024 * 1024);
      if (png.length < 24 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== resolution || png.readUInt32BE(20) !== resolution) throw new Error('PBR_PNG_INVALID');
    }
    for (const [temp, destination, extensions, label] of [[glbTemp, glbPath, glbExtensions, 'PBR modeli'], [mrTemp, mrPath, new Set(['.png']), 'Metallic-Roughness haritası'], [normalTemp, normalPath, new Set(['.png']), 'Normal haritası']] as const) { commitTemporarySibling(temp, destination, extensions, label); committed.push(destination); }
    return { pbr: { ...result, glbPath, metallicRoughnessPath: mrPath, normalPath } };
  } catch (error) { for (const file of committed) fs.rmSync(file, { force: true }); throw error; }
  finally { removeTemporaryFiles(temps); }
}

function exportGeneratedModel(project: ProjectPayload): Promise<string | null> {
  requireProject(project);
  if (!project.generation?.glbPath) return Promise.reject(new Error('Dışa aktarılacak model bulunamadı.'));
  const model = resolveProjectModelBytes(project.generation.glbPath, project.generation.archiveAsset);
  return dialog.showSaveDialog({ defaultPath: `${project.metadata.name || 'mesh'}.glb`, properties: ['showOverwriteConfirmation'], filters: [{ name: 'GLB model', extensions: ['glb'] }, { name: 'Wavefront OBJ', extensions: ['obj'] }] }).then((result) => {
    if (result.canceled || !result.filePath) return null;
    const destination = assertSafeDestination(result.filePath, exportExtensions, 'Dışa aktarma');
    validateGlbBytes(model);
    const outputTemp = createTemporarySibling(destination, path.extname(destination).toLowerCase());
    if (path.extname(destination).toLowerCase() !== '.obj') {
      try { fs.writeFileSync(outputTemp, model); commitTemporarySibling(outputTemp, destination, exportExtensions, 'Dışa aktarma'); return destination; }
      finally { fs.rmSync(outputTemp, { force: true }); }
    }
    const python = pythonExecutable(tripoPython);
    const script = "import sys,trimesh; mesh=trimesh.load(sys.argv[1], force='mesh'); mesh.export(sys.argv[2])";
    const sourceTemp = createTemporarySibling(destination, '.glb');
    try { fs.writeFileSync(sourceTemp, model); }
    catch (error) { fs.rmSync(sourceTemp, { force: true }); fs.rmSync(outputTemp, { force: true }); throw error; }
    return new Promise<string>((resolve, reject) => {
      try { execFileValidated(python, ['-c', script, sourceTemp, outputTemp], { cwd: projectRoot, windowsHide: true, timeout: 2 * 60_000 }, (error) => {
        try { if (error) throw new Error('GLB → OBJ dönüşümü başarısız oldu.'); commitTemporarySibling(outputTemp, destination, exportExtensions, 'Dışa aktarma'); resolve(destination); }
        catch (cause) { reject(cause); }
        finally { fs.rmSync(sourceTemp, { force: true }); fs.rmSync(outputTemp, { force: true }); }
      }); } catch (error) { fs.rmSync(sourceTemp, { force: true }); fs.rmSync(outputTemp, { force: true }); reject(error); }
    });
  });
}

function listLibrary(): LibraryAsset[] { try { const indexPath = assertLibraryIndexSafe(); const value: unknown = JSON.parse(readFileOnce(indexPath, 5 * 1024 * 1024).toString('utf8')); if (!Array.isArray(value)) return []; return value.filter((item): item is LibraryAsset => isRecord(item) && typeof item.id === 'string' && item.id.length <= 100 && typeof item.name === 'string' && item.name.length <= 160 && typeof item.modelPath === 'string' && item.modelPath.length <= 4096 && typeof item.createdAt === 'string' && typeof item.engine === 'string' && (item.sourceImage === undefined || typeof item.sourceImage === 'string')); } catch { return []; } }
function addToLibrary(project: ProjectPayload): LibraryAsset {
  requireProject(project);
  requireProjectSources(project);
  if (!project.generation?.glbPath) throw new Error('Kütüphaneye eklenecek gerçek GLB model bulunamadı.');
  const model = resolveProjectModelBytes(project.generation.glbPath, project.generation.archiveAsset);
  const indexPath = assertLibraryIndexSafe(); const library = path.dirname(indexPath);
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; const folder = path.join(library, id); fs.mkdirSync(folder);
  const modelPath = path.join(folder, 'model.glb'); validateGlbBytes(model); fs.writeFileSync(modelPath, model, { flag: 'wx', mode: 0o600 });
  const asset: LibraryAsset = { id, name: project.metadata.name || 'Adsız Model', modelPath, createdAt: new Date().toISOString(), sourceImage: project.sources[0], engine: 'hunyuan3d' };
  const indexTemp = createTemporarySibling(indexPath, '.json');
  try { fs.writeFileSync(indexTemp, JSON.stringify([asset, ...listLibrary()], null, 2)); fs.renameSync(indexTemp, indexPath); }
  finally { fs.rmSync(indexTemp, { force: true }); }
  return asset;
}

if (hasSingleInstanceLock) app.whenReady().then(() => {
  installCsp();
  const jobExecutor = new JobExecutor({
    'geometry-generation': async (job, context) => {
      const project = requireProjectSources(requireProject(job.input.project));
      const sources = project.generationMode === 'batch' ? project.sources : project.sources.slice(0, 1);
      if (!sources.length) throw new Error('Önce görsel ekleyin.');
      const results = [];
      for (let index = 0; index < sources.length; index += 1) {
        context.progress(Math.min(95, Math.floor(index / sources.length * 90)), `Görsel ${index + 1}/${sources.length} kuyruğa alındı`);
        results.push(await generateHunyuanGeometry(project, sources[index], index + 1, sources.length, context));
      }
      return { results };
    },
    'texture-generation': async (job, context) => {
      const project = requireProjectSources(requireProject(job.input.project));
      return { texture: await generateTexture(project, context) };
    },
    'texture-bake': async (job, context) => bakeBaseColor(requireProject(job.input.project), context),
    'pbr-map-generation': async (job, context) => generatePbrMaps(requireProject(job.input.project), context),
    'model-quality': async (job, context) => {
      const scope = job.projectScopeId;
      const assetId = job.input.assetId;
      if (!scope || !assetId || job.input.analyzerVersion !== QUALITY_ANALYZER_VERSION || job.input.analysisProfile !== 'default-v1') throw new Error('QUALITY_JOB_INPUT_INVALID');
      const asset = resolveAuthorizedQualityAsset(assetId, scope);
      if (!asset) throw new Error('QUALITY_ASSET_UNAVAILABLE');
      const snapshot = await captureQualitySource(ensureControlledDirectory(generatedRoot), asset.path, context.signal);
      context.progress(5, 'Model kaynağı doğrulandı; analiz worker başlatılıyor');
      let lastProgress = 5;
      const report = await runQualityAnalysisWorker({
        workerScript: path.join(__dirname, 'quality-worker.js'),
        jobId: job.id,
        bytes: snapshot.bytes,
        context: { analysisId: randomUUID(), projectScopeId: scope, assetId, analysisProfile: job.input.analysisProfile },
        signal: context.signal,
        onProgress: (progress, message) => { if (progress >= lastProgress + 5 || progress === 100) { lastProgress = progress; context.progress(progress, message); } },
        onWorker: context.worker,
        timeoutMs: QUALITY_LIMITS.totalMs + 5_000,
      });
      if (report.status === 'cancelled' || context.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (report.status !== 'completed') throw new Error('QUALITY_ANALYSIS_FAILED');
      const currentAsset = resolveAuthorizedQualityAsset(assetId, scope);
      if (!currentAsset || currentAsset.path !== snapshot.path) throw new Error('SOURCE_CHANGED_DURING_ANALYSIS');
      const currentHash = await verifyQualitySourceUnchanged(ensureControlledDirectory(generatedRoot), snapshot, context.signal);
      if (currentHash !== report.sourceHash) throw new Error('SOURCE_CHANGED_DURING_ANALYSIS');
      return validateQualityJobResult(job, report, true);
    },
  });
  let jobRepository: FileJobRepository;
  let projectOwnership: ProjectOwnershipRepository;
  try {
    jobRepository = new FileJobRepository(app.getPath('userData'));
    projectOwnership = new ProjectOwnershipRepository(app.getPath('userData'));
    jobManager = new JobManager(jobRepository, jobExecutor, 1, (message) => dialog.showErrorBox('Görev geçmişi kaydedilemedi', message));
    jobManager.initialize();
  } catch (error) {
    dialog.showErrorBox('Görev geçmişi açılamadı', error instanceof Error ? error.message : 'Görev geçmişi güvenli biçimde açılamadı.');
    app.quit();
    return;
  }
  if (jobRepository.getRecoveryNotice()) void dialog.showMessageBox({ type: 'warning', title: 'Görev geçmişi onarıldı', message: jobRepository.getRecoveryNotice()!, detail: 'Karantinaya alınan özgün dosya korunmuştur.' });
  const legacyJobCount = jobManager.legacyJobCount(projectOwnership.knownScopeIds());
  if (legacyJobCount > 0) void dialog.showMessageBox({ type: 'warning', title: 'Eski görev geçmişi korunuyor', message: `${legacyJobCount} eski veya artık dosya sahipliği doğrulanamayan görev güvenli proje kapsamıyla eşleştirilemediği için erişime kapatıldı. Kayıtlar silinmedi.` });
  jobManager.subscribe(() => publishScopedJobs());
  handle('hardware:inspect', (_event, ...args) => { noArgs(args); return inspectHardware(); });
  handle('engine:status', (_event, ...args) => { noArgs(args); return hunyuanStatus(); });
  handle('engine:texture-status', (_event, ...args) => { noArgs(args); return textureStatus(); });
  handle('jobs:list', (_event, ...args) => { noArgs(args); return (activeProjectScopeId ? jobManager?.list(activeProjectScopeId) ?? [] : []).map(toJobSummary); });
  handle('jobs:result', createJobResultIpcHandler(() => jobManager!, () => activeProjectScopeId, validatedJobResult));
  handle('textures:read-generated', (_event, id, role) => {
    if (!activeProjectScopeId || typeof role !== 'string' || !['base-color', 'metallic-roughness', 'normal'].includes(role)) throw new Error('Texture önizleme isteği geçersiz.');
    const job = jobManager?.get(validateJobId(id));
    if (!job || job.projectScopeId !== activeProjectScopeId || job.status !== 'completed' || !job.result) throw new Error('Bu projede doğrulanmış texture çıktısı bulunamadı.');
    const result = validatedJobResult(job, job.result);
    const filePath = generatedTexturePath(job.type, result, role as 'base-color' | 'metallic-roughness' | 'normal');
    if (!filePath) throw new Error('Seçilen texture haritası bu görevde bulunmuyor.');
    const safePath = assertContainedFile(ensureControlledDirectory(generatedRoot), filePath, new Set(['.png']), 'Önizleme texture');
    const bytes = readFileOnce(safePath, 32 * 1024 * 1024);
    const { width, height } = validatePreviewPng(bytes);
    return { bytes: new Uint8Array(bytes), width, height, byteSize: bytes.length };
  });
  handle('quality:assets', createQualityAssetsIpcHandler(() => activeProjectScopeId, listAuthorizedQualityAssets));
  handle('quality:create', createQualityJobIpcHandler(() => activeProjectScopeId, resolveAuthorizedQualityAsset, (project, projectScopeId, request) => toJobSummary(jobManager!.create('model-quality', project, projectScopeId, request))));
  handle('quality:retry', createQualityRetryIpcHandler(() => activeProjectScopeId, (id) => jobManager?.get(id), resolveAuthorizedQualityAsset, (id, project, projectScopeId) => toJobSummary(jobManager!.retry(id, project, projectScopeId))));
  handle('jobs:create', createScopedJobCreateIpcHandler(() => activeProjectId, () => activeProjectScopeId, validateJobRequest, (type, payload, projectScopeId) => {
    const project = type === 'texture-bake' || type === 'pbr-map-generation' ? requireProject(payload) : requireProjectSources(payload);
    if (type === 'geometry-generation' && !hunyuanStatus().ready) throw new Error(hunyuanStatus().message);
    if (type === 'texture-generation' && !project.generation?.approved) throw new Error('Doku görevi için önce geometriyi onaylayın.');
    if (type === 'texture-bake' && (!project.generation?.approved || !project.generation.texture?.uv)) throw new Error('Base Color bake için onaylı ve UV atlaslı model gerekli.');
    if (type === 'pbr-map-generation' && (!project.generation?.approved || !project.generation.texture?.uv)) throw new Error('PBR map üretimi için onaylı ve UV atlaslı model gerekli.');
    return toJobSummary(jobManager!.create(type, project, projectScopeId));
  }));
  handle('jobs:cancel', (_event, id) => { if (!activeProjectScopeId) throw new Error('Önce bir proje açın.'); jobManager!.cancel(validateJobId(id), activeProjectScopeId); return jobManager!.list(activeProjectScopeId).map(toJobSummary); });
  handle('jobs:retry', createScopedJobRetryIpcHandler(() => activeProjectId, () => activeProjectScopeId, requireProject, (id, payload, projectScopeId) => {
    const existing = jobManager!.get(id);
    if (!existing || existing.projectScopeId !== projectScopeId || existing.projectId !== payload.projectId) throw new Error('Görev bu proje oturumunda bulunamadı.');
    if (existing.type === 'geometry-generation') {
      const project = requireProjectSources(payload);
      return toJobSummary(jobManager!.retryGeneration(id, project, projectScopeId));
    }
    if (existing.type === 'model-quality') throw new Error('Kalite analizi görevi kendi güvenli yeniden deneme yolunu kullanmalıdır.');
    const project = validateJobRequest(existing.type, payload).project;
    return toJobSummary(jobManager!.retry(id, existing.type === 'texture-generation' ? requireProjectSources(project) : project, projectScopeId));
  }));
  handle('jobs:resume', (_event, ...args) => { noArgs(args); if (!activeProjectScopeId) throw new Error('Önce bir proje açın.'); jobManager!.resumeQueue(activeProjectScopeId); return jobManager!.list(activeProjectScopeId).map(toJobSummary); });
  handle('images:choose', async (_event, ...args) => {
    noArgs(args);
    const result = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], filters: [{ name: 'Hunyuan3D görselleri', extensions: [...HUNYUAN_IMAGE_EXTENSIONS].map((ext) => ext.slice(1)) }] });
    if (result.canceled) return [];
    const selected = result.filePaths.map(validateHunyuanImageSelection);
    for (const file of selected) await createImagePreview(file);
    selected.forEach((file) => approvedSources.authorizeDialogSelection(file));
    return selected;
  });
  handle('images:choose-folder', async (_event, ...args) => {
    noArgs(args);
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return [];
    const files = fs.readdirSync(result.filePaths[0], { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.isSymbolicLink() && HUNYUAN_IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())).map((entry) => validateHunyuanImageSelection(path.join(result.filePaths[0], entry.name)));
    files.forEach((file) => approvedSources.authorizeDialogSelection(file));
    return files;
  });
  handle('images:preview', async (_event, filePath) => {
    if (typeof filePath !== 'string' || filePath.length > 4096) throw new Error('Görsel yolu geçersiz.');
    const safe = requireSource(filePath);
    const stat = fs.statSync(safe);
    const cached = imagePreviewCache.get(safe);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.dataUrl;
    return createImagePreview(safe);
  });
  handle('project:new', (_event, ...args) => { if (args.length !== 1 || typeof args[0] !== 'string' || args[0].length > 160) throw new Error('Yeni proje adı geçersiz.'); activeProjectPath = null; const project = createNewProject(args[0], app.getVersion()); activeProjectId = project.projectId; activeProjectScopeId = randomUUID(); publishScopedJobs(); return project; });
  handle('project:save', createSessionProjectPayloadHandler(() => activeProjectId, async (project) => {
    if (!activeProjectScopeId) throw new Error('Proje görev kapsamı bulunamadı.');
    let destination = activeProjectPath;
    if (!destination) {
      const safeName = project.metadata.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100) || 'Untitled Model';
      const result = await dialog.showSaveDialog({ defaultPath: `${safeName}.my3d`, properties: ['showOverwriteConfirmation'], filters: [{ name: 'Mesh AI Projesi', extensions: ['my3d'] }] });
      if (result.canceled || !result.filePath) return null;
      destination = result.filePath;
    }
    const saved = saveProjectFile(destination, project, app.getVersion(), undefined, resolveProjectModelBytes);
    projectOwnership.bindSavedFile(saved.path, activeProjectScopeId);
    activeProjectPath = saved.path;
    try { rememberProject(app.getPath('userData'), saved.path, saved.project); } catch (error) { console.error('[PROJECT:RECENT] Kayıt güncellenemedi.'); }
    return saved;
  }));
  handle('project:save-as', createSessionProjectPayloadHandler(() => activeProjectId, async (project) => {
    if (!activeProjectScopeId) throw new Error('Proje görev kapsamı bulunamadı.');
    const safeName = project.metadata.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100) || 'Untitled Model';
    const result = await dialog.showSaveDialog({ defaultPath: `${safeName}.my3d`, properties: ['showOverwriteConfirmation'], filters: [{ name: 'Mesh AI Projesi', extensions: ['my3d'] }] });
    if (result.canceled || !result.filePath) return null;
    const saved = saveProjectFile(result.filePath, project, app.getVersion(), undefined, resolveProjectModelBytes);
    activeProjectScopeId = projectOwnership.saveAs(saved.path, activeProjectPath, activeProjectScopeId);
    activeProjectPath = saved.path;
    publishScopedJobs();
    try { rememberProject(app.getPath('userData'), saved.path, saved.project); } catch { console.error('[PROJECT:RECENT] Kayıt güncellenemedi.'); }
    return saved;
  }));
  handle('project:open', async (_event, ...args) => {
    noArgs(args);
    const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Mesh AI Projesi', extensions: ['my3d'] }] });
    if (result.canceled || !result.filePaths[0]) return null;
    const opened = openProjectFile(result.filePaths[0], app.getVersion());
    const scopeId = projectOwnership.getOrCreate(opened.path);
    activeProjectPath = opened.path;
    activeProjectId = opened.project.projectId;
    activeProjectScopeId = scopeId;
    publishScopedJobs();
    try { rememberProject(app.getPath('userData'), opened.path, opened.project); } catch { console.error('[PROJECT:RECENT] Kayıt güncellenemedi.'); }
    return opened;
  });
  handle('project:open-recent', (_event, id) => {
    if (typeof id !== 'string') throw new Error('Son proje kimliği geçersiz.');
    const opened = openRecentProject(app.getPath('userData'), id, app.getVersion());
    const scopeId = projectOwnership.getOrCreate(opened.path);
    activeProjectPath = opened.path;
    activeProjectId = opened.project.projectId;
    activeProjectScopeId = scopeId;
    publishScopedJobs();
    try { rememberProject(app.getPath('userData'), opened.path, opened.project); } catch { console.error('[PROJECT:RECENT] Kayıt güncellenemedi.'); }
    return opened;
  });
  handle('project:recent', (_event, ...args) => { noArgs(args); return listRecentProjects(app.getPath('userData'), app.getVersion()); });
  handle('project:close', (_event, ...args) => { noArgs(args); activeProjectPath = null; activeProjectId = null; activeProjectScopeId = null; publishScopedJobs(); });
  handle('app:renderer-ready', (_event, ...args) => { noArgs(args); rendererReady = true; });
  handle('app:close-request-ack', (_event, ...args) => { noArgs(args); closeGuard?.acknowledge(); });
  handle('app:approve-window-close', (_event, ...args) => { noArgs(args); closeGuard?.approve(); });
  handle('project:export', (_event, payload) => exportGeneratedModel(requireProject(payload)));
  handle('project:export-edited:begin', async (event, payload) => {
    const project = requireProject(payload);
    if (!project.generation?.glbPath || project.projectId !== activeProjectId) throw new Error('Düzenlenmiş model için açık proje bulunamadı.');
    if (editedGlbExports.size >= 2) throw new Error('Eşzamanlı GLB dışa aktarma sınırına ulaşıldı.');
    const result = await dialog.showSaveDialog({ defaultPath: `${project.metadata.name || 'mesh'}-duzenlenmis.glb`, properties: ['showOverwriteConfirmation'], filters: [{ name: 'GLB model', extensions: ['glb'] }] });
    if (result.canceled || !result.filePath) return null;
    const id = randomUUID();
    const stream = beginGlbExport(result.filePath);
    const timer = setTimeout(() => { const pending = editedGlbExports.get(id); if (pending) { abortGlbExport(pending.stream); editedGlbExports.delete(id); } }, 5 * 60_000);
    timer.unref();
    editedGlbExports.set(id, { owner: event.sender.id, stream, timer });
    return id;
  });
  handleEditedGlbChunk('project:export-edited:chunk', (event, id, offset, chunk) => {
    if (typeof id !== 'string' || !Number.isSafeInteger(offset) || !(chunk instanceof Uint8Array)) throw new Error('GLB aktarım isteği geçersiz.');
    const pending = editedGlbExports.get(id);
    if (!pending || pending.owner !== event.sender.id) throw new Error('GLB aktarım oturumu bulunamadı.');
    appendGlbExportChunk(pending.stream, offset as number, chunk);
    return pending.stream.size;
  });
  handle('project:export-edited:finish', (event, id) => {
    if (typeof id !== 'string') throw new Error('GLB aktarım kimliği geçersiz.');
    const pending = editedGlbExports.get(id);
    if (!pending || pending.owner !== event.sender.id) throw new Error('GLB aktarım oturumu bulunamadı.');
    clearTimeout(pending.timer);
    editedGlbExports.delete(id);
    return finishGlbExport(pending.stream);
  });
  handle('project:export-edited:abort', (event, id) => {
    if (typeof id !== 'string') return;
    const pending = editedGlbExports.get(id);
    if (pending?.owner === event.sender.id) { clearTimeout(pending.timer); abortGlbExport(pending.stream); editedGlbExports.delete(id); }
  });
  handle('library:add', (_event, payload) => addToLibrary(requireProject(payload)));
  handle('library:list', (_event, ...args) => { noArgs(args); return listLibrary(); });
  // Send a cloneable typed array rather than Node's Buffer object. Buffer can be
  // serialized as { type, data } and then results in an empty GLB in Three.js.
  handle('project:read-asset', (_event, assetId) => {
    if (typeof assetId !== 'string' || !/^[a-f0-9]{64}$/.test(assetId) || !activeProjectPath) throw new Error('Proje model isteği geçersiz.');
    return new Uint8Array(readProjectAssetFile(activeProjectPath, assetId));
  });
  handle('project:read-texture', (_event, assetId, role) => {
    if (typeof assetId !== 'string' || !/^[a-f0-9]{64}$/.test(assetId) || !activeProjectPath || typeof role !== 'string' || !['base-color', 'metallic-roughness', 'normal'].includes(role)) throw new Error('Proje texture isteği geçersiz.');
    const texture = readProjectTextureFile(activeProjectPath, assetId, role as 'base-color' | 'metallic-roughness' | 'normal');
    return { bytes: new Uint8Array(texture.bytes), width: texture.width, height: texture.height, byteSize: texture.bytes.length };
  });
  handle('model:read', (_event, filePath) => {
    if (typeof filePath !== 'string' || filePath.length > 4096) throw new Error('Model yolu geçersiz.');
    const safePath = resolveReadableModelPath(filePath, ensureControlledDirectory(libraryRoot), ensureControlledDirectory(generatedRoot), isAuthorizedGeneratedModel);
    return new Uint8Array(readValidatedModel(safePath));
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
let shutdownStarted = false;
let shutdownComplete = false;
app.on('before-quit', (event) => {
  if (!jobManager || shutdownComplete) return;
  event.preventDefault();
  if (shutdownStarted) return;
  shutdownStarted = true;
  void jobManager.shutdown().then(() => { shutdownComplete = true; app.quit(); }, (error) => {
    console.error(`[JOBS:STORE] Kapanış kalıcılık hatası (${error instanceof Error ? error.name : 'UNKNOWN'}).`);
    dialog.showErrorBox('Görev geçmişi kaydedilemedi', 'Uygulama kapanırken görev geçmişi diske kaydedilemedi.');
    shutdownComplete = true;
    app.quit();
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
