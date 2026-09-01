import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import AdmZip from 'adm-zip';

type ProjectPayload = { metadata: { name: string; createdAt: string; updatedAt: string }; sources: string[]; generationMode?: 'single' | 'batch'; focus?: { label?: string; left?: number; top?: number; right?: number; bottom?: number }; generation?: { output: string; glbPath: string; generatedAt: string; approved?: boolean; texture?: { objPath: string; texturePath: string; glbPath: string; generatedAt: string } }; [key: string]: unknown };
const isDev = !app.isPackaged;
const projectRoot = path.resolve(__dirname, '..');
const tripoRoot = path.join(projectRoot, 'engines', 'TripoSR');
const tripoPython = path.join(projectRoot, 'runtime', 'triposr', 'Scripts', 'python.exe');
const hunyuanRoot = path.join(projectRoot, 'engines', 'Hunyuan3D-2');
// Hunyuan shares the already policy-compatible CUDA runtime with TripoSR.
const hunyuanPython = path.join(projectRoot, 'runtime', 'triposr', 'Scripts', 'python.exe');
const hunyuanWorker = path.join(projectRoot, 'scripts', 'hunyuan-shape.py');
const libraryRoot = path.join(projectRoot, 'library');
type LibraryAsset = { id: string; name: string; modelPath: string; createdAt: string; sourceImage?: string; engine: string };

function createWindow() {
  const window = new BrowserWindow({ width: 1440, height: 920, minWidth: 1100, minHeight: 700, backgroundColor: '#10131a', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false } });
  if (isDev) window.loadURL('http://localhost:5173'); else window.loadFile(path.join(__dirname, '../dist/index.html'));
}

function powershell(command: string): Promise<string> {
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-Command', command], { windowsHide: true }, (error, stdout) => resolve(error ? '' : stdout)));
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

function saveContainer(filePath: string, project: ProjectPayload) {
  const zip = new AdmZip();
  zip.addFile('project.json', Buffer.from(JSON.stringify({ formatVersion: 1, ...project }, null, 2)));
  zip.addFile('metadata/README.txt', Buffer.from('Mesh AI project container. Source image locations are referenced and are not copied automatically.'));
  zip.addFile('models/.keep', Buffer.alloc(0)); zip.addFile('textures/.keep', Buffer.alloc(0)); zip.addFile('history/.keep', Buffer.alloc(0)); zip.addFile('checkpoints/.keep', Buffer.alloc(0)); zip.writeZip(filePath);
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
  return Promise.resolve({ ready: true, message: 'Yerel renk-paleti doku motoru hazır.' });
}

function generateHunyuanGeometry(project: ProjectPayload, sourceImage?: string, ordinal = 1): Promise<{ output: string; glbPath: string; generatedAt: string; engine: 'hunyuan3d'; sourceImage: string; approved: false; qualityReport: unknown }> {
  const status = hunyuanStatus();
  if (!status.ready) return Promise.reject(new Error(status.message));
  const image = sourceImage ?? project.sources[0];
  if (!image || !fs.existsSync(image)) return Promise.reject(new Error('Geçerli bir kaynak görsel bulunamadı.'));
  const output = path.join(projectRoot, 'generated', `${Date.now()}-${project.metadata.name.replace(/[^a-z0-9_-]+/gi, '-')}-${ordinal}`);
  fs.mkdirSync(output, { recursive: true });
  const focus = project.focus ?? {}; const left = Math.max(0, Math.min(99, Number(focus.left ?? 0))); const top = Math.max(0, Math.min(99, Number(focus.top ?? 0))); const right = Math.max(left + 1, Math.min(100, Number(focus.right ?? 100))); const bottom = Math.max(top + 1, Math.min(100, Number(focus.bottom ?? 100)));
  const processedImage = path.join(output, 'processed-input.png'); const glbPath = path.join(output, 'geometry', 'mesh.glb');
  const cropScript = "from PIL import Image; import sys; im=Image.open(sys.argv[1]).convert('RGBA'); w,h=im.size; l,t,r,b=map(float,sys.argv[3:]); im.crop((round(w*l/100),round(h*t/100),round(w*r/100),round(h*b/100))).save(sys.argv[2])";
  fs.writeFileSync(path.join(output, 'generation-manifest.json'), JSON.stringify({ schemaVersion: 3, engine: { id: 'hunyuan3d', model: 'tencent/Hunyuan3D-2mini Turbo', stage: 'geometry-only' }, projectName: project.metadata.name, sourceImages: project.sources, selectedObject: focus.label ?? 'Tüm fotoğraf', cropPercent: { left, top, right, bottom }, processedImage, generatedAt: new Date().toISOString(), texture: 'deliberately-not-generated-before-user-approval' }, null, 2));
  return new Promise((resolve, reject) => execFile(hunyuanPython, ['-c', cropScript, image, processedImage, String(left), String(top), String(right), String(bottom)], { windowsHide: true }, (cropError) => {
    if (cropError) return reject(new Error('Seçilen nesne alanı hazırlanamadı.'));
    execFile(hunyuanPython, [hunyuanWorker, processedImage, glbPath], { cwd: projectRoot, windowsHide: true, maxBuffer: 1024 * 1024 }, (error) => {
      if (error || !fs.existsSync(glbPath)) return reject(new Error('Hunyuan3D tam geometri üretimi başarısız oldu. Kurulum ve GPU günlüklerini kontrol edin.'));
      const qcScript = "import sys,json,trimesh; m=trimesh.load(sys.argv[1],force='mesh'); v=len(m.vertices); f=len(m.faces); w=[]; w += ([] if m.is_watertight else ['Mesh kapalı değil']); print(json.dumps({'geometry':max(0,min(100,70+(20 if m.is_watertight else 0)+(10 if f>1000 else 0))),'texture':0,'similarity':0,'watertight':bool(m.is_watertight),'vertices':v,'faces':f,'warnings':w}))";
      execFile(hunyuanPython, ['-c', qcScript, glbPath], { windowsHide: true }, (qcError, stdout) => { let qualityReport: unknown = { geometry: 0, texture: 0, similarity: 0, watertight: false, vertices: 0, faces: 0, warnings: ['QC çalıştırılamadı'] }; try { if (!qcError) qualityReport = JSON.parse(stdout); } catch { /* fallback */ } resolve({ output, glbPath, generatedAt: new Date().toISOString(), engine: 'hunyuan3d', sourceImage: image, approved: false, qualityReport }); });
    });
  }));
}

function generateWithTripoSR(project: ProjectPayload): Promise<{ output: string; glbPath: string; generatedAt: string; approved: false; qualityReport: unknown }> {
  const status = tripoStatus();
  if (!status.ready) return Promise.reject(new Error('TripoSR kurulumu tamamlanmadı. scripts/setup-triposr.ps1 dosyasını çalıştırın.'));
  const image = project.sources[0];
  if (!image || !fs.existsSync(image)) return Promise.reject(new Error('Geçerli bir kaynak görsel bulunamadı.'));
  const output = path.join(projectRoot, 'generated', `${Date.now()}-${project.metadata.name.replace(/[^a-z0-9_-]+/gi, '-')}`);
  fs.mkdirSync(output, { recursive: true });
  const focus = project.focus ?? {}; const left = Math.max(0, Math.min(99, Number(focus.left ?? 0))); const top = Math.max(0, Math.min(99, Number(focus.top ?? 0))); const right = Math.max(left + 1, Math.min(100, Number(focus.right ?? 100))); const bottom = Math.max(top + 1, Math.min(100, Number(focus.bottom ?? 100)));
  const processedImage = path.join(output, 'processed-input.png');
  const cropScript = "from PIL import Image; import sys; im=Image.open(sys.argv[1]).convert('RGB'); w,h=im.size; l,t,r,b=map(float,sys.argv[3:]); im.crop((round(w*l/100),round(h*t/100),round(w*r/100),round(h*b/100))).save(sys.argv[2])";
  fs.writeFileSync(path.join(output, 'generation-manifest.json'), JSON.stringify({ schemaVersion: 2, engine: { id: 'triposr', model: 'stabilityai/TripoSR', license: 'MIT' }, projectName: project.metadata.name, sourceImages: project.sources, selectedObject: focus.label ?? 'Tüm fotoğraf', cropPercent: { left, top, right, bottom }, processedImage, generatedAt: new Date().toISOString(), training: { consent: false, eligible: false, reason: 'Explicit project-level consent is required before a dataset export.' } }, null, 2));
  const args = ['run.py', processedImage, '--output-dir', output, '--model-save-format', 'glb', '--no-remove-bg'];
  const rawGlbPath = path.join(output, '0', 'mesh.glb');
  const glbPath = path.join(output, '0', 'mesh-geometry.glb');
  const generatedAt = new Date().toISOString();
  return new Promise((resolve, reject) => execFile(tripoPython, ['-c', cropScript, image, processedImage, String(left), String(top), String(right), String(bottom)], { windowsHide: true }, (cropError) => {
    if (cropError) return reject(new Error('Seçilen nesne alanı hazırlanamadı.'));
    execFile(tripoPython, args, { cwd: tripoRoot, windowsHide: true, maxBuffer: 1024 * 1024 }, (error) => {
      if (error) return reject(error);
      if (!fs.existsSync(rawGlbPath)) return reject(new Error('TripoSR üretimi tamamlandı ancak GLB dosyası bulunamadı.'));
      // Geometry review must be neutral: never use the source photograph as an automatic decal.
      const neutralizeScript = "import sys,trimesh,numpy as np; m=trimesh.load(sys.argv[1],force='mesh'); m.visual=trimesh.visual.ColorVisuals(mesh=m,vertex_colors=np.tile([185,194,207,255],(len(m.vertices),1))); m.export(sys.argv[2])";
      execFile(tripoPython, ['-c', neutralizeScript, rawGlbPath, glbPath], { windowsHide: true }, (neutralizeError) => {
      if (neutralizeError || !fs.existsSync(glbPath)) return reject(new Error('İnceleme için dokusuz geometri hazırlanamadı.'));
      const qcScript = "import sys,json,trimesh; m=trimesh.load(sys.argv[1],force='mesh'); v=len(m.vertices); f=len(m.faces); w=[]; w += ([] if m.is_watertight else ['Mesh kapalı değil']); w += ([] if f>=100 else ['Düşük yüz sayısı']); print(json.dumps({'geometry':max(0,min(100,70+(20 if m.is_watertight else 0)+(10 if f>1000 else 0))),'texture':0,'similarity':0,'watertight':bool(m.is_watertight),'vertices':v,'faces':f,'warnings':w}))";
      execFile(tripoPython, ['-c', qcScript, glbPath], { windowsHide: true }, (qcError, stdout) => { let qualityReport: unknown = { geometry: 0, texture: 0, similarity: 0, watertight: false, vertices: 0, faces: 0, warnings: ['QC çalıştırılamadı'] }; try { if (!qcError) qualityReport = JSON.parse(stdout); } catch { /* fallback */ } resolve({ output, glbPath, generatedAt, approved: false, qualityReport }); });
      });
    });
  }));
}

async function generateTexture(project: ProjectPayload): Promise<{ objPath: string; texturePath: string; glbPath: string; generatedAt: string }> {
  if (!project.generation?.approved) throw new Error('Önce geometriyi inceleyip “Modeli Onayla” düğmesine basın.');
  const textureEngine = await textureStatus();
  if (!textureEngine.ready) throw new Error(`${textureEngine.message} Fotoğraf, onaylanmış modelin üstüne de kaplanmadı.`);
  const image = project.sources[0]; const output = project.generation.output;
  if (!image || !output || !fs.existsSync(image)) throw new Error('Doku için kaynak görsel veya model çıktısı bulunamadı.');
  const processedImage = path.join(output, 'processed-input.png'); const textureDir = path.join(output, 'texture'); fs.mkdirSync(textureDir, { recursive: true });
  const glbPath = path.join(textureDir, 'mesh-textured.glb'); const texturePath = path.join(textureDir, 'palette.png'); const worker = path.join(projectRoot, 'scripts', 'apply-palette-texture.py');
  return new Promise((resolve, reject) => execFile(tripoPython, [worker, project.generation!.glbPath, processedImage, glbPath, texturePath], { cwd: projectRoot, windowsHide: true, maxBuffer: 1024 * 1024 }, (error) => {
    if (error || !fs.existsSync(glbPath) || !fs.existsSync(texturePath)) return reject(new Error('Doku malzemesi üretilemedi; geometri değişmeden korundu.'));
    resolve({ objPath: '', texturePath, glbPath, generatedAt: new Date().toISOString() });
  }));
}

function exportGeneratedModel(project: ProjectPayload): Promise<string | null> {
  const glbPath = project.generation?.glbPath;
  if (!glbPath || !fs.existsSync(glbPath)) return Promise.reject(new Error('Dışa aktarılacak gerçek bir üretim bulunamadı. Önce TripoSR ile üretim yapın.'));
  return dialog.showSaveDialog({ defaultPath: `${project.metadata.name || 'mesh'}.glb`, filters: [{ name: 'GLB model', extensions: ['glb'] }, { name: 'Wavefront OBJ', extensions: ['obj'] }] }).then((result) => {
    if (result.canceled || !result.filePath) return null;
    if (path.extname(result.filePath).toLowerCase() !== '.obj') { fs.copyFileSync(glbPath, result.filePath); return result.filePath; }
    const script = "import sys,trimesh; mesh=trimesh.load(sys.argv[1], force='mesh'); mesh.export(sys.argv[2])";
    return new Promise<string>((resolve, reject) => execFile(tripoPython, ['-c', script, glbPath, result.filePath], { windowsHide: true }, (error) => error ? reject(new Error('GLB → OBJ dönüşümü başarısız oldu.')) : resolve(result.filePath)));
  });
}

function listLibrary(): LibraryAsset[] { try { return JSON.parse(fs.readFileSync(path.join(libraryRoot, 'index.json'), 'utf8')); } catch { return []; } }
function addToLibrary(project: ProjectPayload): LibraryAsset {
  if (!project.generation?.glbPath || !fs.existsSync(project.generation.glbPath)) throw new Error('Kütüphaneye eklenecek gerçek GLB model bulunamadı.');
  fs.mkdirSync(libraryRoot, { recursive: true });
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; const folder = path.join(libraryRoot, id); fs.mkdirSync(folder);
  const modelPath = path.join(folder, 'model.glb'); fs.copyFileSync(project.generation.glbPath, modelPath);
  const asset: LibraryAsset = { id, name: project.metadata.name || 'Adsız Model', modelPath, createdAt: new Date().toISOString(), sourceImage: project.sources[0], engine: 'hunyuan3d' };
  fs.writeFileSync(path.join(libraryRoot, 'index.json'), JSON.stringify([asset, ...listLibrary()], null, 2)); return asset;
}

app.whenReady().then(() => {
  ipcMain.handle('hardware:inspect', inspectHardware);
  ipcMain.handle('engine:status', hunyuanStatus);
  ipcMain.handle('engine:texture-status', textureStatus);
  ipcMain.handle('engine:generate-geometry', async (_event, project: ProjectPayload) => {
    const sources = project.generationMode === 'batch' ? project.sources : project.sources.slice(0, 1);
    const results = [];
    for (let index = 0; index < sources.length; index += 1) results.push(await generateHunyuanGeometry(project, sources[index], index + 1));
    return { results };
  });
  ipcMain.handle('engine:generate-texture', (_event, project: ProjectPayload) => generateTexture(project));
  ipcMain.handle('images:choose', async () => { const result = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff', 'bmp', 'raw', 'dng'] }] }); return result.canceled ? [] : result.filePaths; });
  ipcMain.handle('images:choose-folder', async () => { const result = await dialog.showOpenDialog({ properties: ['openDirectory'] }); if (result.canceled || !result.filePaths[0]) return []; const allowed = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.bmp', '.raw', '.dng']); return fs.readdirSync(result.filePaths[0], { withFileTypes: true }).filter((entry) => entry.isFile() && allowed.has(path.extname(entry.name).toLowerCase())).map((entry) => path.join(result.filePaths[0], entry.name)); });
  ipcMain.handle('project:save', async (_event, project: ProjectPayload) => { const result = await dialog.showSaveDialog({ defaultPath: `${project.metadata.name || 'Untitled Model'}.my3d`, filters: [{ name: 'Mesh AI Project', extensions: ['my3d'] }] }); if (result.canceled || !result.filePath) return null; saveContainer(result.filePath, project); return result.filePath; });
  ipcMain.handle('project:open', async () => { const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Mesh AI Project', extensions: ['my3d'] }] }); if (result.canceled || !result.filePaths[0]) return null; const zip = new AdmZip(result.filePaths[0]); const entry = zip.getEntry('project.json'); if (!entry) throw new Error('Invalid .my3d file: project.json is missing.'); return { path: result.filePaths[0], project: JSON.parse(entry.getData().toString('utf8')) }; });
  ipcMain.handle('project:export', async (_event, project: ProjectPayload) => exportGeneratedModel(project));
  ipcMain.handle('library:add', async (_event, project: ProjectPayload) => addToLibrary(project));
  ipcMain.handle('library:list', () => listLibrary());
  // Send a cloneable typed array rather than Node's Buffer object. Buffer can be
  // serialized as { type, data } and then results in an empty GLB in Three.js.
  ipcMain.handle('model:read', async (_event, filePath: string) => new Uint8Array(fs.readFileSync(filePath)));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
