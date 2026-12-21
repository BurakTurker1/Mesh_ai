import { useEffect, useMemo, useRef, useState } from 'react';
import type { JobSummary } from './job-types';
import type { Project } from './types';
import { Viewport } from './Viewport';

type Role = 'base-color' | 'metallic-roughness' | 'normal';
type TextureData = { bytes: Uint8Array; width: number; height: number; byteSize: number };
type Channel = 'RGB' | 'R' | 'G' | 'B' | 'A';

function TextureCanvas({ data, channel, zoom }: { data: TextureData; channel: Channel; zoom: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const imageBytes = data.bytes.buffer.slice(data.bytes.byteOffset, data.bytes.byteOffset + data.bytes.byteLength) as ArrayBuffer;
    const blobUrl = URL.createObjectURL(new Blob([imageBytes], { type: 'image/png' }));
    const image = new Image();
    image.onload = () => {
      const node = canvas.current; if (!node) return;
      node.width = image.naturalWidth; node.height = image.naturalHeight;
      const context = node.getContext('2d', { willReadFrequently: true }); if (!context) return;
      context.drawImage(image, 0, 0);
      if (channel !== 'RGB') {
        const pixels = context.getImageData(0, 0, node.width, node.height);
        for (let i = 0; i < pixels.data.length; i += 4) {
          if (channel === 'A') { const alpha = pixels.data[i + 3]; pixels.data[i] = alpha; pixels.data[i + 1] = alpha; pixels.data[i + 2] = alpha; pixels.data[i + 3] = 255; }
          else { const selected = pixels.data[i + (channel === 'R' ? 0 : channel === 'G' ? 1 : 2)]; pixels.data[i] = selected; pixels.data[i + 1] = selected; pixels.data[i + 2] = selected; }
        }
        context.putImageData(pixels, 0, 0);
      }
    };
    image.src = blobUrl;
    return () => { image.onload = null; URL.revokeObjectURL(blobUrl); const node = canvas.current; if (node) { node.width = 0; node.height = 0; } };
  }, [data, channel]);
  return <div className="texture-canvas-wrap" style={{ overflow: 'auto' }}><canvas ref={canvas} className="texture-map-image" aria-label={`Texture ${channel} kanalı`} style={{ width: `${zoom}%`, maxHeight: zoom === 100 ? '100%' : 'none', height: 'auto', imageRendering: zoom > 100 ? 'pixelated' : 'auto' }} /></div>;
}

export function TextureEditor({ project, jobs, onResolution, onPadding, onBakeBase, onBakePbr, onCancel, onGoJobs }: { project: Project; jobs: JobSummary[]; onResolution(value: 512 | 1024 | 2048): void; onPadding(value: number): void; onBakeBase(): void; onBakePbr(): void; onCancel(id: string): Promise<void>; onGoJobs(): void }) {
  const [role, setRole] = useState<Role>('base-color');
  const [channel, setChannel] = useState<Channel>('RGB');
  const [zoom, setZoom] = useState(100);
  const [lighting, setLighting] = useState(1);
  const [texture, setTexture] = useState<TextureData | null>(null);
  const [textureError, setTextureError] = useState('');
  const matchingJobs = useMemo(() => jobs.filter((job) => job.projectId === project.projectId && (job.type === 'texture-bake' || job.type === 'pbr-map-generation')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [jobs, project.projectId]);
  const job = matchingJobs.find((entry) => entry.status === 'running' || entry.status === 'queued');
  const completedId = matchingJobs.find((entry) => entry.status === 'completed' && ((role === 'base-color' && entry.type === 'texture-bake') || (role !== 'base-color' && entry.type === 'pbr-map-generation')))?.id;
  const archivedModelId = project.generation?.texture?.archiveAsset?.sha256 ?? project.generation?.archiveAsset?.sha256;
  const previewGlb = project.generation?.texture?.glbPath ?? project.generation?.glbPath;
  const previewAssetId = project.generation?.texture?.archiveAsset?.sha256 ?? project.generation?.archiveAsset?.sha256;
  useEffect(() => {
    let active = true;
    setTexture(null); setTextureError('');
    const archivedTexture = () => archivedModelId ? window.meshApi.readProjectTexture(archivedModelId, role) : Promise.reject(new Error('Projeye gömülü texture bulunamadı.'));
    const source = completedId ? window.meshApi.readGeneratedTexture(completedId, role).catch(archivedTexture) : archivedTexture();
    void source.then((result) => { if (active) setTexture(result); }).catch((error: unknown) => { if (active) setTextureError(error instanceof Error ? error.message : 'Texture dosyası okunamadı.'); });
    return () => { active = false; };
  }, [archivedModelId, completedId, role]);
  const title = role === 'base-color' ? 'Base Color' : role === 'metallic-roughness' ? 'Metallic-Roughness' : 'Normal';
  const available = role === 'base-color'
    ? matchingJobs.some((entry) => entry.type === 'texture-bake' && entry.status === 'completed')
    : matchingJobs.some((entry) => entry.type === 'pbr-map-generation' && entry.status === 'completed');
  return <section className="texture-editor">
    <div className="panel texture-editor-controls"><div className="panel-head"><div><h2>Texture Preview &amp; Editor</h2><p>Üretilen Base Color ve PBR haritalarını inceleyin. Önizleme sahnesi ana viewport'tan bağımsızdır.</p></div></div>
      <div className="texture-settings"><label>Çözünürlük<select value={project.uvResolution ?? 1024} onChange={(event) => onResolution(Number(event.target.value) as 512 | 1024 | 2048)}><option value={512}>512 × 512</option><option value={1024}>1024 × 1024</option><option value={2048}>2048 × 2048</option></select></label><label>Padding (px)<input type="number" min={1} max={32} value={project.generation?.texture?.uv?.paddingPixels ?? project.generation?.texture?.bake?.paddingPixels ?? 8} onChange={(event) => onPadding(Math.max(1, Math.min(32, Number(event.target.value) || 1)))} /></label>
        <button disabled={!project.generation?.approved || !project.generation.texture?.uv || Boolean(job)} onClick={onBakeBase}>Yeniden bake: Base Color</button><button disabled={!project.generation?.approved || !project.generation.texture?.uv || Boolean(job)} onClick={onBakePbr}>Yeniden bake: PBR Maps</button>
      </div>
      {job && <div className="texture-job-status"><span>{job.progressMessage ?? 'Texture bake çalışıyor…'}</span>{job.progress > 0 && <progress max={100} value={job.progress} />}{(job.status === 'running' || job.status === 'queued') && <button onClick={() => { void onCancel(job.id); }}>İptal et</button>}</div>}
      {matchingJobs[0] && ['failed', 'cancelled'].includes(matchingJobs[0].status) && <p className="texture-error">{matchingJobs[0].status === 'failed' ? matchingJobs[0].error?.message ?? 'Texture bake başarısız oldu.' : 'Texture bake iptal edildi. Önceki texture çıktıları kullanılabilir.'}</p>}
      <div className="texture-preview-grid"><div className="texture-map-panel"><div className="texture-toolbar"><label>Harita<select value={role} onChange={(event) => { setRole(event.target.value as Role); setChannel('RGB'); }}><option value="base-color">Base Color</option><option value="metallic-roughness">Metallic-Roughness</option><option value="normal">Normal</option></select></label><label>Kanal<select value={channel} onChange={(event) => setChannel(event.target.value as Channel)}><option>RGB</option><option>R</option><option>G</option><option>B</option>{role === 'base-color' && <option>A</option>}</select></label><label>Zoom<select value={zoom} onChange={(event) => setZoom(Number(event.target.value))}><option value={50}>50%</option><option value={100}>Sığdır</option><option value={200}>200%</option><option value={400}>400%</option></select></label></div>
        <div className="texture-map-stage">{texture ? <TextureCanvas data={texture} channel={channel} zoom={zoom} /> : <div className="empty">{textureError || (available ? 'Harita yükleniyor…' : `${title} için tamamlanmış bake bulunamadı.`)}</div>}</div><p className="muted">{texture ? `${texture.width} × ${texture.height} · ${(texture.byteSize / 1024).toFixed(1)} KiB · ${title} · ${channel}` : 'Önizleme, seçili tamamlanmış işin doğrulanmış PNG çıktısını kullanır.'}</p>
      </div><div className="texture-model-panel"><div className="texture-toolbar"><b>3B materyal önizlemesi</b><span className="muted">Döndürme ve yakınlaştırma için sürükleyin</span></div>{previewGlb ? <Viewport key={previewAssetId ?? previewGlb} modelPath={previewAssetId ? undefined : previewGlb} projectAssetId={previewAssetId} editable={false} previewLighting={lighting} /> : <div className="empty">UV içeren model bulunamadı.</div>}<label className="lighting-control">Işık<input type="range" min={0.3} max={2} step={0.1} value={lighting} onChange={(event) => setLighting(Number(event.target.value))} /></label></div></div>
      <div className="texture-footer"><button onClick={onGoJobs}>Görev ayrıntılarını aç</button><span className="muted">Eski tamamlanmış haritalar, yeni bake sırasında korunur. Çıktılar proje şemasına eklenmeden job çıktısı olarak kalır.</span></div>
    </div>
  </section>;
}
