import { useEffect, useRef, useState } from "react";
import { EngineStatus, LibraryAsset, OpenedProject, Project, RecentProject, TextureStatus } from "./types";
import type { JobSummary } from "./job-types";
import type { QualityAnalysis, QualityAssetRef, QualityFinding, QualityMetric } from "./quality-types";
import { QUALITY_ANALYZER_VERSION } from "./quality-types";
import { selectQualityReportForAsset } from "./quality-report-selection";
import { Viewport } from "./Viewport";
import { TextureEditor } from "./TextureEditor";
import { createProjectDocument, hasUnsavedChanges, projectSnapshot } from "./project-core";

const yeni = (): Project => createProjectDocument("Adsız Model", crypto.randomUUID(), "0.3.0");
type ProjectAction = { type: "new"; name: string } | { type: "open" } | { type: "recent"; id: string } | { type: "close" } | { type: "quit" };

export function App() {
  const [initial] = useState(() => { const project = yeni(); return { project, snapshot: projectSnapshot(project) }; });
  const [proje, setProje] = useState<Project>(initial.project);
  const [hasProject, setHasProject] = useState(true);
  const [projectSessionReady, setProjectSessionReady] = useState(false);
  const initialProjectSession = useRef<Promise<Project> | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState(initial.snapshot);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [recents, setRecents] = useState<RecentProject[]>([]);
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("Yeni Proje");
  const [pendingAction, setPendingAction] = useState<ProjectAction | null>(null);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = hasProject && hasUnsavedChanges(proje, savedSnapshot);
  useEffect(() => { void window.meshApi.rendererReady().catch(() => undefined); }, []);
  useEffect(() => {
    let active = true;
    initialProjectSession.current ??= window.meshApi.createProject(initial.project.metadata.name);
    void initialProjectSession.current.then((project) => {
      if (!active) return;
      setProje(project);
      setSavedSnapshot(projectSnapshot(project));
      setProjectPath(null);
      setHasProject(true);
      setProjectSessionReady(true);
    }).catch((error: unknown) => {
      if (active) setNot(error instanceof Error ? error.message : "Proje oturumu açılamadı.");
    });
    return () => { active = false; };
  }, [initial.project.metadata.name]);
  const [motor, setMotor] = useState<EngineStatus | null>(null);
  const [dokuMotoru, setDokuMotoru] = useState<TextureStatus | null>(null);
  const [sayfa, setSayfa] = useState<"Oluştur" | "Kütüphane" | "İşler" | "Kalite Kontrolü" | "Texture Editor">(
    "Oluştur",
  );
  const [not, setNot] = useState("Yerel-öncelikli mod aktif.");
  const [kutuphane, setKutuphane] = useState<LibraryAsset[]>([]);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [jobOutputs, setJobOutputs] = useState<Record<string, string>>({});
  const [jobResultErrors, setJobResultErrors] = useState<Record<string, string>>({});
  const [viewerStatus, setViewerStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const [imagePreviews, setImagePreviews] = useState<Record<string, string>>({});
  const [qualityAssets, setQualityAssets] = useState<QualityAssetRef[]>([]);
  const [qualityReports, setQualityReports] = useState<Record<string, Omit<QualityAnalysis, "projectScopeId">>>({});
  const [selectedQualityAssetId, setSelectedQualityAssetId] = useState("");
  const appliedJobs = useRef(new Set<string>());
  const requestedJobResults = useRef(new Set<string>());
  const activeProjectId = useRef(proje.projectId);
  activeProjectId.current = proje.projectId;
  const activeProjectPath = useRef(projectPath);
  activeProjectPath.current = projectPath;
  const refreshRecents = async () => { try { setRecents(await window.meshApi.recentProjects()); } catch { setNot("Son projeler listesi okunamadı."); } };
  useEffect(() => {
    window.meshApi.engineStatus().then(setMotor);
    window.meshApi.textureStatus().then(setDokuMotoru);
    window.meshApi.libraryList().then(setKutuphane);
    void refreshRecents();
  }, []);
  useEffect(() => {
    const applyJobs = (next: JobSummary[]) => {
      setJobs(next);
      for (const job of next) {
        if (job.status !== "completed" || !job.hasResult || job.projectId !== proje.projectId || appliedJobs.current.has(job.id) || requestedJobResults.current.has(job.id)) continue;
        requestedJobResults.current.add(job.id);
        const requestedPath = projectPath;
        void window.meshApi.jobResult(job.id).then((value) => {
          if (activeProjectId.current !== job.projectId || activeProjectPath.current !== requestedPath) { requestedJobResults.current.delete(job.id); return; }
          const result = value as { results?: Array<NonNullable<Project["generation"]> & { qualityReport?: Project["qualityReport"] }>; texture?: NonNullable<Project["generation"]>["texture"]; bake?: NonNullable<NonNullable<Project["generation"]>["texture"]>["bake"]; pbr?: { glbPath: string; metallicRoughnessPath: string; normalPath: string; resolution: 512 | 1024 | 2048; paddingPixels: number; meshCount: number; faceCount: number; coveredTexelCount: number; elapsedMs: number; peakWorkingSetBytes: number } };
          if (job.type === "geometry-generation" && result?.results?.[0]) {
            const first = result.results[0];
            if (first.glbPath) setJobOutputs((current) => ({ ...current, [job.id]: first.glbPath! }));
            setProje((current) => current.projectId === job.projectId ? { ...current, generation: first, batchGenerations: result.results as NonNullable<Project["batchGenerations"]>, modelEdit: undefined, qualityReport: first.qualityReport, edits: [...current.edits, `v${current.edits.length + 1} Hunyuan3D görev sonucu`] } : current);
            setNot("Geometri görevi tamamlandı. İlk modeli inceleyip onaylayın.");
            appliedJobs.current.add(job.id);
          } else if (job.type === "texture-generation" && result?.texture) {
            setProje((current) => current.projectId === job.projectId && current.generation ? { ...current, generation: { ...current.generation, texture: result.texture }, edits: [...current.edits, `v${current.edits.length + 1} UV atlası hazırlandı`] } : current);
            setNot("Doku görevi tamamlandı.");
            appliedJobs.current.add(job.id);
          } else if (job.type === "texture-bake" && result?.bake) {
            setProje((current) => {
              if (current.projectId !== job.projectId || !current.generation?.texture || !result.bake) return current;
              const bake = result.bake;
              const materials = current.modelEdit?.materials?.map((material) => ({ ...material, baseColor: '#ffffff', opacity: 1 }));
              return { ...current, generation: { ...current.generation, texture: { ...current.generation.texture, glbPath: bake.glbPath, texturePath: bake.texturePath, archiveAsset: undefined, bake } }, modelEdit: current.modelEdit ? { ...current.modelEdit, source: bake.glbPath, ...(materials ? { materials } : {}) } : undefined, edits: [...current.edits, `v${current.edits.length + 1} Base Color atlası oluşturuldu`] };
            });
            setNot(`Base Color bake tamamlandı · ${result.bake.resolution}×${result.bake.resolution}`);
            appliedJobs.current.add(job.id);
          } else if (job.type === "pbr-map-generation" && result?.pbr) {
            setProje((current) => {
              if (current.projectId !== job.projectId || !current.generation?.texture || !result.pbr) return current;
              const pbr = result.pbr;
              const materials = current.modelEdit?.materials?.map((material) => ({ ...material, roughness: 1, metalness: 1 }));
              return { ...current, generation: { ...current.generation, texture: { ...current.generation.texture, glbPath: pbr.glbPath, archiveAsset: undefined } }, modelEdit: current.modelEdit ? { ...current.modelEdit, source: pbr.glbPath, ...(materials ? { materials } : {}) } : undefined, edits: [...current.edits, `v${current.edits.length + 1} Metallic-Roughness ve normal atlası üretildi`] };
            });
            setNot(`Metallic-Roughness ve Normal map tamamlandı · ${result.pbr.resolution}×${result.pbr.resolution}`);
            appliedJobs.current.add(job.id);
          } else if (job.type === "model-quality") {
            setQualityReports((current) => ({ ...current, [job.id]: value as Omit<QualityAnalysis, "projectScopeId"> }));
            setNot("Model kalite analizi tamamlandı.");
            appliedJobs.current.add(job.id);
          }
        }).catch(() => { requestedJobResults.current.delete(job.id); setJobResultErrors((current) => ({ ...current, [job.id]: "Tamamlanan görev sonucu main process'ten alınamadı." })); setNot("Tamamlanan görev sonucu yüklenemedi."); });
      }
    };
    const unsubscribe = window.meshApi.onJobsUpdated(applyJobs);
    void window.meshApi.jobs().then(applyJobs).catch(() => setNot("Görev geçmişi okunamadı."));
    return unsubscribe;
  }, [proje.projectId, projectPath]);
  useEffect(() => {
    setQualityReports({}); setSelectedQualityAssetId("");
    if (!hasProject || !projectSessionReady) { setQualityAssets([]); return; }
    void window.meshApi.qualityAssets().then((assets) => { setQualityAssets(assets); setSelectedQualityAssetId((current) => assets.some((asset) => asset.assetId === current) ? current : assets[0]?.assetId ?? ""); }).catch(() => { setQualityAssets([]); setNot("Bu proje için analiz edilebilir modeller yüklenemedi."); });
  }, [projectPath, proje.projectId, hasProject, projectSessionReady]);
  useEffect(() => {
    if (!hasProject || !projectSessionReady) return;
    void window.meshApi.qualityAssets().then((assets) => { setQualityAssets(assets); setSelectedQualityAssetId((current) => assets.some((asset) => asset.assetId === current) ? current : assets[0]?.assetId ?? ""); }).catch(() => undefined);
  }, [jobs, hasProject, projectSessionReady]);
  useEffect(() => window.meshApi.onRequestClose(() => {
    if (dirty) { setPendingAction({ type: "quit" }); setShowUnsaved(true); }
    else void window.meshApi.approveWindowClose();
  }), [dirty]);

  const acceptProject = (opened: OpenedProject) => {
    setProje(opened.project);
    setHasProject(true);
    setProjectSessionReady(true);
    setSavedSnapshot(projectSnapshot(opened.project));
    setProjectPath(opened.path);
    setNot(`Proje açıldı: ${opened.project.metadata.name}`);
    void refreshRecents();
  };
  const save = async (saveAs = false): Promise<boolean> => {
    setBusy(true);
    try {
      const result = saveAs ? await window.meshApi.saveProjectAs(proje) : await window.meshApi.saveProject(proje);
      if (!result) return false;
      acceptProject(result);
      setSavedSnapshot(projectSnapshot(result.project));
      setNot(`Kaydedildi: ${result.path}`);
      return true;
    } catch (error) {
      setNot(error instanceof Error ? error.message : "Proje kaydedilemedi.");
      return false;
    } finally { setBusy(false); }
  };
  const executeAction = async (action: ProjectAction): Promise<void> => {
    setBusy(true);
    try {
      if (action.type === "new") {
        const project = await window.meshApi.createProject(action.name);
        setProje(project); setSavedSnapshot(projectSnapshot(project)); setProjectPath(null); setHasProject(true); setProjectSessionReady(true); setNot("Yeni proje oluşturuldu.");
      } else if (action.type === "open") {
        const opened = await window.meshApi.openProject(); if (opened) acceptProject(opened);
      } else if (action.type === "recent") {
        acceptProject(await window.meshApi.openRecentProject(action.id));
      } else if (action.type === "close") {
        await window.meshApi.closeProject();
        const project = yeni(); setProje(project); setSavedSnapshot(projectSnapshot(project)); setProjectPath(null); setHasProject(false); setProjectSessionReady(false); setNot("Proje kapatıldı.");
      } else {
        await window.meshApi.approveWindowClose();
      }
    } catch (error) {
      setNot(error instanceof Error ? error.message : "Proje işlemi tamamlanamadı.");
      void refreshRecents();
    } finally { setBusy(false); }
  };
  const requestAction = async (action: ProjectAction) => {
    if (dirty) { setPendingAction(action); setShowUnsaved(true); return; }
    await executeAction(action);
  };
  const resolveUnsaved = async (choice: "save" | "discard" | "cancel") => {
    const action = pendingAction;
    if (choice === "cancel") { setPendingAction(null); setShowUnsaved(false); return; }
    if (choice === "save" && !await save()) return;
    setPendingAction(null); setShowUnsaved(false);
    if (action) await executeAction(action);
  };
  const g = (v: Partial<Project>) =>
    setProje((x) => ({
      ...x,
      ...v,
      metadata: { ...x.metadata, updatedAt: new Date().toISOString() },
    }));
  const ekle = async (klasor = false) => {
    if (!projectSessionReady) return setNot("Proje oturumu hazırlanıyor.");
    try {
      const d = klasor ? await window.meshApi.chooseImageFolder() : await window.meshApi.chooseImages();
      if (!d.length) return;
      const previewPaths = klasor ? d.slice(0, 1) : d;
      const previews = await Promise.all(previewPaths.map(async (source) => [source, await window.meshApi.imagePreview(source)] as const));
      setImagePreviews((current) => ({ ...current, ...Object.fromEntries(previews) }));
      g({ sources: [...proje.sources, ...d] });
      setNot(`${d.length} doğrulanmış görsel eklendi.`);
    } catch (error) {
      setNot(error instanceof Error ? error.message : "Görsel doğrulanamadı.");
    }
  };
  const gorselSil = (index: number) => {
    g({ sources: proje.sources.filter((_, i) => i !== index) });
    setNot("Görsel kaldırıldı.");
  };
  const uret = async () => {
    if (!projectSessionReady) return setNot("Proje oturumu hazırlanıyor.");
    if (!proje.sources.length) return setNot("Önce görsel ekleyin.");
    try {
      const durum = await window.meshApi.engineStatus();
      setMotor(durum);
      if (!durum.ready) return setNot(durum.message);
      const job = await window.meshApi.createJob("geometry-generation", proje);
      setJobs((items) => [job, ...items.filter((item) => item.id !== job.id)]);
      setNot(`Gerçek Hunyuan3D üretimi kuyruğa eklendi · ${job.id}`);
      setSayfa("İşler");
    } catch (e) {
      setNot(e instanceof Error ? e.message : "Üretim hatası");
    }
  };
  const retryJob = async (id: string) => {
    const previous = jobs.find((job) => job.id === id);
    if (!previous) throw new Error("Yeniden denenecek görev geçmişte bulunamadı.");
    if (previous.type === "model-quality") {
      const retried = await window.meshApi.retryQualityJob(id);
      setJobs((items) => items.map((item) => item.id === id ? retried : item));
      setNot("Kalite analizi yeniden kuyruğa alındı.");
      return;
    }
    const retried = await window.meshApi.retryJob(id, proje);
    setJobs((items) => [retried, ...items.filter((item) => item.id !== retried.id)]);
    setNot(`Üretim yeniden kuyruğa alındı · yeni görev ${retried.id}`);
  };
  const generationJob = jobs.filter((job) => job.projectId === proje.projectId && job.type === "geometry-generation").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const generationInFlight = generationJob?.status === "queued" || generationJob?.status === "running";
  const generationResultLoading = generationJob?.status === "completed" && !jobOutputs[generationJob.id] && !jobResultErrors[generationJob.id];
  const modelLoadingMessage = generationInFlight ? generationJob.progressMessage ?? "Yeni model üretiliyor…" : generationResultLoading ? "Üretim tamamlandı; GLB sonucu yükleniyor…" : undefined;
  const modelErrorMessage = generationJob?.status === "completed" ? jobResultErrors[generationJob.id] ?? (viewerStatus === "error" ? "Üretim tamamlandı ancak GLB viewport'ta görüntülenemedi." : undefined) : undefined;
  const modeliOnayla = () => {
    if (!proje.generation) return;
    g({
      generation: { ...proje.generation, approved: true },
      edits: [...proje.edits, `v${proje.edits.length + 1} Geometri onaylandı`],
    });
    setNot("Model onaylandı. UV atlası oluşturulabilir.");
  };
  const dokuUret = async () => {
    if (!proje.generation?.approved) return setNot("Önce modeli onaylayın.");
    if (!dokuMotoru?.ready)
      return setNot(dokuMotoru?.message ?? "UV worker hazırlanıyor.");
    try {
      const job = await window.meshApi.createJob("texture-generation", proje);
      setNot(`Görev kuyruğa eklendi: ${job.name}`);
      setSayfa("İşler");
    } catch (e) {
      setNot(e instanceof Error ? e.message : "Doku üretim hatası");
    }
  };
  const baseColorBake = async () => {
    if (!proje.generation?.approved || !proje.generation.texture?.uv) return setNot("Önce modeli onaylayıp UV atlası oluşturun.");
    try {
      const job = await window.meshApi.createJob("texture-bake", proje);
      setNot(`Base Color bake kuyruğa eklendi: ${job.name}`);
      setSayfa("İşler");
    } catch (e) { setNot(e instanceof Error ? e.message : "Base Color bake başlatılamadı."); }
  };
  const pbrMapBake = async () => {
    if (!proje.generation?.approved || !proje.generation.texture?.uv) return setNot("Önce modeli onaylayıp UV atlası oluşturun.");
    try {
      const job = await window.meshApi.createJob("pbr-map-generation", proje);
      setNot(`PBR map bake kuyruğa eklendi: ${job.name}`);
      setSayfa("İşler");
    } catch (e) { setNot(e instanceof Error ? e.message : "PBR map üretimi başlatılamadı."); }
  };
  const kutuphaneyeEkle = async () => {
    try {
      const asset = await window.meshApi.libraryAdd(proje);
      setKutuphane((x) => [asset, ...x]);
      setNot("Model kütüphaneye eklendi.");
    } catch (e) {
      setNot(e instanceof Error ? e.message : "Kütüphane hatası");
    }
  };
  const disaAktar = async () => {
    try {
      const p = await window.meshApi.exportProject(proje);
      if (p) setNot(`Gerçek model dışa aktarıldı: ${p}`);
    } catch (e) {
      setNot(e instanceof Error ? e.message : "Dışa aktarma hatası");
    }
  };
  return (
    <main>
      <aside>
        <div className="brand">
          <span className="mark">◈</span>
          <div>
            Mesh <b>AI</b>
            <small>YEREL 3B STÜDYO</small>
          </div>
        </div>
        <nav>
          {(["Oluştur", "Kütüphane", "İşler", "Texture Editor", "Kalite Kontrolü"] as const).map((x) => (
            <button
              key={x}
              className={sayfa === x ? "selected" : ""}
              onClick={() => setSayfa(x)}
            >
              {x}
            </button>
          ))}
        </nav>
      </aside>
      <div className="workspace">
        <header>
          <div>
            <span className="eyebrow">MVP 9</span>
            <h1>{sayfa}</h1>
          </div>
          <div className="project-actions">
            <button disabled={busy || !projectSessionReady} onClick={() => { setNewProjectName("Yeni Proje"); setShowNewProject(true); }}>Yeni</button>
            <button disabled={busy || !projectSessionReady} onClick={() => void requestAction({ type: "open" })}>Aç</button>
            <button className="primary" disabled={busy || !hasProject || !projectSessionReady} onClick={() => void save()}>Kaydet</button>
            <button disabled={busy || !hasProject || !projectSessionReady} onClick={() => void save(true)}>Farklı Kaydet</button>
            <button disabled={busy || !hasProject || !projectSessionReady} onClick={() => void requestAction({ type: "close" })}>Projeyi Kapat</button>
          </div>
        </header>
        <div className="notice">{not}</div>
        <section className="project-manager">
          <div className="project-summary">
            <label>PROJE ADI<input disabled={!hasProject} maxLength={160} value={proje.metadata.name} onChange={(event) => g({ metadata: { ...proje.metadata, name: event.target.value } })} /></label>
            <div className="project-state"><span className={`save-state ${dirty ? "dirty" : "saved"}`}>{!hasProject ? "● Açık proje yok" : dirty ? "● Kaydedilmemiş değişiklikler" : projectPath ? "● Kaydedildi" : "● Yeni · henüz kaydedilmedi"}</span><small>{projectPath ?? "Proje konumu henüz belirlenmedi"}</small></div>
          </div>
          <details className="recent-projects">
            <summary>Son projeler <span>{recents.length}</span></summary>
            {recents.length ? recents.map((recent) => <div className="recent-project" key={recent.id}><button disabled={busy || recent.status !== "ready"} onClick={() => void requestAction({ type: "recent", id: recent.id })}><b>{recent.name}</b><small>{recent.path}</small></button><span className={recent.status === "ready" ? "ready" : "broken"}>{recent.status === "ready" ? "Hazır" : recent.status === "missing" ? "Eksik" : "Bozuk"}</span></div>) : <p className="muted">Henüz açılan proje yok.</p>}
          </details>
        </section>
        {sayfa === "İşler" ? <JobsPanel jobs={jobs} project={proje} jobOutputs={jobOutputs} onRefresh={async () => setJobs(await window.meshApi.jobs())} onCancel={async (id) => setJobs(await window.meshApi.cancelJob(id))} onRetry={retryJob} onResume={async () => setJobs(await window.meshApi.resumeJobs())} onError={(message) => setNot(message)} /> : !hasProject ? <section className="project-empty"><span className="eyebrow">PROJE YÖNETİMİ</span><h2>Açık proje yok</h2><p>Yeni bir proje oluşturun veya var olan bir `.my3d` dosyasını açın.</p><div><button className="primary" onClick={() => { setNewProjectName("Yeni Proje"); setShowNewProject(true); }}>Yeni Proje</button><button onClick={() => void requestAction({ type: "open" })}>Proje Aç</button></div></section> : sayfa === "Texture Editor" ? (
          <TextureEditor project={proje} jobs={jobs} onResolution={(uvResolution) => g({ uvResolution })} onPadding={(paddingPixels) => { const texture = proje.generation?.texture; if (!texture?.uv) return; g({ generation: { ...proje.generation!, texture: { ...texture, uv: { ...texture.uv, paddingPixels } } } }); }} onBakeBase={baseColorBake} onBakePbr={pbrMapBake} onCancel={async (id) => setJobs(await window.meshApi.cancelJob(id))} onGoJobs={() => setSayfa("İşler")} />
        ) : sayfa === "Kalite Kontrolü" ? (
          <QualityControlPanel assets={qualityAssets} jobs={jobs} reports={qualityReports} selectedAssetId={selectedQualityAssetId} onSelectAsset={setSelectedQualityAssetId} onAnalyze={async () => { const job = await window.meshApi.createQualityJob(selectedQualityAssetId, "default-v1", QUALITY_ANALYZER_VERSION); setJobs((items) => [job, ...items.filter((item) => item.id !== job.id)]); setNot("Kalite analizi kuyruğa eklendi."); }} onRetry={async (id) => { const job = await window.meshApi.retryQualityJob(id); setJobs((items) => items.map((item) => item.id === id ? job : item)); }} onCancel={async (id) => setJobs(await window.meshApi.cancelJob(id))} onError={setNot} />
        ) : sayfa === "Oluştur" ? (
          <Olustur
            proje={proje}
            motor={motor}
            dokuMotoru={dokuMotoru}
            g={g}
            ekle={ekle}
            gorselSil={gorselSil}
            imagePreviews={imagePreviews}
            generationJob={generationJob}
            generationLoadError={modelErrorMessage}
            generationLoadingMessage={modelLoadingMessage}
            onViewportStatus={setViewerStatus}
            onModelEditChange={(modelEdit) => g({ modelEdit })}
            onExportEditedModel={(bytes) => window.meshApi.exportEditedModel(proje, bytes)}
            projectSessionReady={projectSessionReady}
            uret={uret}
            modeliOnayla={modeliOnayla}
            dokuUret={dokuUret}
            baseColorBake={baseColorBake}
            pbrMapBake={pbrMapBake}
          />
        ) : (
          <Kutuphane
            proje={proje}
            varliklar={kutuphane}
            disaAktar={disaAktar}
            kutuphaneyeEkle={kutuphaneyeEkle}
          />
        )}
      </div>
      {showNewProject && <div className="modal-backdrop"><section className="project-modal" role="dialog" aria-modal="true" aria-labelledby="new-project-title"><span className="eyebrow">PROJE YÖNETİMİ</span><h2 id="new-project-title">Yeni proje oluştur</h2><p>Proje adı ve ayarları kaydedilebilir; sahne düzenleme bu sürümde desteklenmiyor.</p><label>Proje adı<input autoFocus maxLength={160} value={newProjectName} onChange={(event) => setNewProjectName(event.target.value)} /></label><div className="modal-actions"><button onClick={() => setShowNewProject(false)}>İptal</button><button className="primary" disabled={!newProjectName.trim() || busy} onClick={() => { setShowNewProject(false); void requestAction({ type: "new", name: newProjectName }); }}>Oluştur</button></div></section></div>}
      {showUnsaved && <div className="modal-backdrop"><section className="project-modal" role="dialog" aria-modal="true" aria-labelledby="unsaved-title"><span className="eyebrow">KAYIT GEREKİYOR</span><h2 id="unsaved-title">Kaydedilmemiş değişiklikler var</h2><p>Devam etmeden önce bu projeyi kaydetmek ister misiniz?</p><div className="modal-actions"><button onClick={() => void resolveUnsaved("cancel")}>Vazgeç</button><button onClick={() => void resolveUnsaved("discard")}>Kaydetmeden devam et</button><button className="primary" onClick={() => void resolveUnsaved("save")}>Kaydet</button></div></section></div>}
    </main>
  );
}

function formatMetric(metric?: QualityMetric): string {
  if (!metric || metric.state === 'unsupported') return 'Desteklenmiyor';
  if (metric.state === 'not_applicable') return 'Uygulanamaz';
  if (metric.state === 'failed') return 'Hesaplanamadı';
  if (metric.value === null) return 'Veri yok';
  return Array.isArray(metric.value) ? metric.value.map((value) => value.toLocaleString('tr-TR', { maximumFractionDigits: 4 })).join(' × ') : metric.value.toLocaleString('tr-TR');
}

function QualityControlPanel({ assets, jobs, reports, selectedAssetId, onSelectAsset, onAnalyze, onRetry, onCancel, onError }: { assets: QualityAssetRef[]; jobs: JobSummary[]; reports: Record<string, Omit<QualityAnalysis, 'projectScopeId'>>; selectedAssetId: string; onSelectAsset(id: string): void; onAnalyze(): Promise<void>; onRetry(id: string): Promise<void>; onCancel(id: string): Promise<void>; onError(message: string): void }) {
  const [severityFilter, setSeverityFilter] = useState<'all' | QualityFinding['severity']>('all');
  const qualityJobs = jobs.filter((job) => job.type === 'model-quality');
  const active = qualityJobs.find((job) => job.status === 'queued' || job.status === 'running');
  const report = selectQualityReportForAsset(qualityJobs, reports, selectedAssetId);
  const run = async (action: () => Promise<void>) => { try { await action(); } catch (error) { onError(error instanceof Error ? error.message : 'Kalite kontrolü tamamlanamadı.'); } };
  const stats = report?.modelStatistics;
  const findings = report?.findings.filter((finding) => severityFilter === 'all' || finding.severity === severityFilter) ?? [];
  const metric = (key: string) => formatMetric(stats?.[key]);
  const findingCount = (code: string) => report?.findings.find((finding) => finding.code === code)?.affectedElementCount.toLocaleString('tr-TR') ?? '0';
  const labels: Record<QualityFinding['severity'], string> = { critical: 'Kritik', error: 'Hata', warning: 'Uyarı', info: 'Bilgi' };
  return <section className="quality-control">
    <div className="panel quality-intro"><div><span className="eyebrow">M04 · GLB KALİTE ANALİZİ</span><h2>Model kalite kontrolü</h2><p>Analiz kaynak modeli değiştirmez. Puan bir kalite özeti olup üretim veya 3B baskı uygunluğu garantisi değildir.</p></div><div className="quality-start"><label>Bu projedeki analiz edilebilir model<select value={selectedAssetId} onChange={(event) => onSelectAsset(event.target.value)} disabled={!assets.length || !!active}><option value="">Model seçin</option>{assets.map((asset) => <option key={asset.assetId} value={asset.assetId}>{asset.name} · {new Date(asset.createdAt).toLocaleDateString('tr-TR')}</option>)}</select></label><button className="primary" disabled={!selectedAssetId || !!active} onClick={() => void run(onAnalyze)}>{active ? active.status === 'running' ? 'Analiz sürüyor…' : 'Kuyrukta…' : 'Analiz başlat'}</button></div></div>
    {!assets.length && <div className="card"><h3>Bu projede analiz edilebilir model yok</h3><p>Şu an yalnızca bu proje kapsamındaki tamamlanmış geometri görevlerinin GLB çıktıları analiz edilebilir. Harici içe aktarma ve bağımsız kütüphane asset analizi henüz bağlı değil.</p></div>}
    {active && <div className="card quality-running"><div><span className={`job-status status-${active.status}`}>{active.status === 'running' ? 'Çalışıyor' : 'Kuyrukta'}</span><h3>{active.name}</h3><p>{active.progressMessage ?? 'Analiz hazırlanıyor'} · %{active.progress}</p></div><div className="quality-actions"><div className="job-progress"><span style={{ width: `${active.progress}%` }} /></div><button onClick={() => void run(() => onCancel(active.id))}>İptal et</button></div></div>}
    {report && <>
      <div className="quality-overview">
        <article className="stat"><span>GENEL PUAN</span><b>{report.summary.overallScore === null ? '—' : `${report.summary.overallScore}/100`}</b></article>
        <article className="stat"><span>RAPOR KAPSAMI</span><b>{report.summary.completeness === 'complete' ? 'Tam' : 'Kısmi'} · %{report.summary.scoreCoveragePercent}</b></article>
        <article className="stat"><span>TOPLAM BULGU TÜRÜ</span><b>{report.findings.length}</b></article>
        <article className="stat"><span>ANALİZ DURUMU</span><b>{report.status === 'completed' ? 'Tamamlandı' : report.status === 'cancelled' ? 'İptal edildi' : 'Analiz başarısız'}</b></article>
      </div>
      {report.status !== 'completed' && <div className="notice">Analiz raporu tamamlanmadı; puan sonuç olarak değerlendirilmemelidir.</div>}
      <div className="quality-severity-counts">{(['critical', 'error', 'warning', 'info'] as const).map((severity) => <span className={`severity severity-${severity}`} key={severity}>{labels[severity]} <b>{report.summary.severityCounts[severity]}</b></span>)}</div>
      <section className="panel"><div className="panel-head"><h3>Geometri ve topoloji</h3><span className="muted">Koordinat: GLB birimi</span></div><div className="quality-metrics">
        {[['Vertex', 'vertexCount'], ['Edge', 'edgeCount'], ['Face', 'faceCount'], ['Triangle', 'triangleCount'], ['Sınır kenarı', 'boundaryEdgeCount'], ['Non-manifold kenar', 'nonManifoldEdgeCount'], ['Bağlı bileşen', 'connectedComponentCount'], ['Degenerate yüzey', 'degenerateFaceCount'], ['Yinelenen vertex', 'duplicateVertexCount'], ['Yinelenen yüzey', 'duplicateFaceCount'], ['Bounds min', 'boundingBoxMin'], ['Bounds max', 'boundingBoxMax'], ['Boyutlar', 'dimensions']].map(([label, key]) => <div className="quality-metric" key={key}><span>{label}</span><b>{metric(key)}</b></div>)}
      </div></section>
      <section className="panel"><h3>Normaller, UV, material ve texture</h3><div className="quality-metrics">
        {[['Eksik normal', 'missingNormalCount'], ['Bozuk normal', 'invalidNormalCount'], ['Sıfır uzunluklu normal', findingCount('NORMAL_ZERO_LENGTH')], ['Normalize edilmemiş normal', findingCount('NORMAL_NOT_NORMALIZED')], ['UV içeren primitive', 'uvPrimitiveCount'], ['Geçersiz UV koordinatı', 'uvInvalidCoordinateCount'], ['Material', 'materialCount'], ['Texture referansı', 'textureReferenceCount'], ['Eksik/geçersiz texture', 'missingTextureCount']].map(([label, value]) => <div className="quality-metric" key={label}><span>{label}</span><b>{stats?.[value] ? metric(value) : value}</b></div>)}
      </div><p className="muted">Harici texture dosyaları okunmaz; gömülü texture byte imzası doğrulanır, görüntü raster’ı çözülmez.</p></section>
      <section className="panel"><div className="panel-head"><h3>Bulgular</h3><label className="quality-filter">Önem<select value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value as typeof severityFilter)}><option value="all">Tümü</option><option value="critical">Kritik</option><option value="error">Hata</option><option value="warning">Uyarı</option><option value="info">Bilgi</option></select></label></div>{!findings.length ? <p className="muted">Bu filtrede bulgu yok.</p> : <div className="quality-findings">{findings.map((finding, index) => <article className="quality-finding" key={`${finding.code}-${index}`}><div className="finding-heading"><span className={`severity severity-${finding.severity}`}>{labels[finding.severity]}</span><span className="badge">{finding.category}</span><b>{finding.title}</b><small>{finding.affectedElementCount.toLocaleString('tr-TR')} öğe</small></div><p>{finding.description}</p><small>Öneri: {finding.suggestedAction}</small></article>)}</div>}</section>
    </>}
    {!report && qualityJobs.length > 0 && <div className="card"><h3>Henüz tamamlanmış rapor yok</h3><p>{qualityJobs.length} kalite görevi bu proje kapsamında kayıtlı.</p></div>}
    {qualityJobs.filter((job) => ['failed', 'cancelled'].includes(job.status)).map((job) => <div className="quality-history" key={job.id}><span className={`job-status status-${job.status}`}>{job.status === 'failed' ? 'Başarısız' : 'İptal edildi'}</span><span>{job.name} · {job.error?.message}</span><button onClick={() => void run(() => onRetry(job.id))}>Yeniden dene</button></div>)}
    <p className="muted">Model yüzeylerini viewport üzerinde vurgulama bu sürümde sunulmuyor; rapordaki örnek kimlikler renderer geometrisiyle doğrulanmış seçim eşlemesi değildir.</p>
  </section>;
}

function JobsPanel({ jobs, project, jobOutputs, onRefresh, onCancel, onRetry, onResume, onError }: { jobs: JobSummary[]; project: Project; jobOutputs: Record<string, string>; onRefresh(): Promise<void>; onCancel(id: string): Promise<void>; onRetry(id: string): Promise<void>; onResume(): Promise<void>; onError(message: string): void }) {
  const labels: Record<JobSummary["status"], string> = { queued: "Kuyrukta", running: "Çalışıyor", completed: "Tamamlandı", failed: "Başarısız", cancelled: "İptal edildi" };
  const run = async (action: () => Promise<void>) => { try { await action(); } catch (error) { onError(error instanceof Error ? error.message : "Görev işlemi tamamlanamadı."); } };
  return <section className="jobs-panel">
    <div className="jobs-heading"><div><h2>Görev yöneticisi</h2><p>Görev geçmişi bu cihazda saklanır. Kuyruk aynı anda tek görev çalıştırır.</p></div><div><button onClick={() => void run(onResume)}>Bekleyen kuyruğu başlat</button><button onClick={() => void run(onRefresh)}>Yenile</button></div></div>
    {!jobs.length ? <div className="card"><h3>Henüz görev yok</h3><p>Geometri üretimi veya onaylanmış model için doku oluşturma görevleri burada görünür.</p></div> : <div className="job-list">{jobs.map((job) => {
      const active = job.status === "queued" || job.status === "running";
      const retryable = (job.status === "failed" || job.status === "cancelled") && job.projectId === project.projectId;
      return <article className={`job-card job-${job.status}`} key={job.id}>
        <div className="job-title"><div><span className={`job-status status-${job.status}`}>{labels[job.status]}</span><h3>{job.name}</h3></div>{active && <button disabled={job.cancelRequested} onClick={() => void run(() => onCancel(job.id))}>{job.cancelRequested ? "İptal ediliyor…" : "İptal et"}</button>}{retryable && <button onClick={() => void run(() => onRetry(job.id))}>Yeniden dene</button>}</div>
        <div className="job-meta"><span>{job.type === "geometry-generation" ? "Geometri üretimi" : job.type === "texture-generation" ? "UV atlası oluşturma" : job.type === "texture-bake" ? "Base Color bake" : job.type === "pbr-map-generation" ? "PBR map bake" : "Model kalite analizi"}</span>{job.retryOf && <span>Önceki deneme: {job.retryOf}</span>}</div>
        {job.type === "geometry-generation" ? <><p className="job-meta">Aşama: {job.progressMessage ?? labels[job.status]}</p>{job.progress > 0 && <><div className="job-progress" role="progressbar" aria-label="Gerçek üretim ilerlemesi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.progress}><span style={{ width: `${job.progress}%` }} /></div><p className="job-meta">Gerçek worker ilerlemesi: %{job.progress}</p></>}</> : <><div className="job-progress" role="progressbar" aria-label="Görev ilerlemesi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.progress}><span style={{ width: `${job.progress}%` }} /></div><div className="job-meta"><span>İlerleme %{job.progress} · {job.progressMessage ?? labels[job.status]}</span></div></>}<div className="job-meta"><span>Oluşturuldu {new Date(job.createdAt).toLocaleString("tr-TR")}</span><span>Süre {jobDuration(job)}</span>{job.startedAt && <span>Başladı {new Date(job.startedAt).toLocaleString("tr-TR")}</span>}{job.completedAt && <span>Bitti {new Date(job.completedAt).toLocaleString("tr-TR")}</span>}</div>
        {jobOutputs[job.id] && <details className="job-details"><summary>Oluşturulan GLB</summary><code>{jobOutputs[job.id]}</code></details>}{job.workerId && <small>Worker: {job.workerId}</small>}{job.error && <><p className="job-error">{job.error.message}</p><details className="job-details"><summary>Teknik hata ayrıntısı</summary><code>{job.error.code}</code></details></>}<details className="job-details"><summary>Görev ayrıntıları</summary><code>{job.id}</code><span>Proje: {job.projectId}</span></details>
      </article>;
    })}</div>}
    {jobs.some((job) => job.status === "queued") && <p className="muted">Uygulama yeniden başlatıldığında kaynak görselleri tekrar yetkilendirmeniz gerekebilir. Kuyruğu başlatmadan önce ilgili projeyi açıp görselleri yeniden seçin.</p>}
  </section>;
}

function jobDuration(job: JobSummary): string {
  if (!job.startedAt) return job.status === "queued" ? "Henüz başlamadı" : "—";
  const end = job.completedAt ? Date.parse(job.completedAt) : Date.now();
  const seconds = Math.max(0, Math.floor((end - Date.parse(job.startedAt)) / 1000));
  return `${Math.floor(seconds / 60)} dk ${seconds % 60} sn`;
}

function Olustur({
  proje,
  motor,
  dokuMotoru,
  g,
  ekle,
  gorselSil,
  imagePreviews,
  generationJob,
  generationLoadError,
  generationLoadingMessage,
  onViewportStatus,
  onModelEditChange,
  onExportEditedModel,
  projectSessionReady,
  uret,
  modeliOnayla,
  dokuUret,
  baseColorBake,
  pbrMapBake,
}: {
  proje: Project;
  motor: EngineStatus | null;
  dokuMotoru: TextureStatus | null;
  g(v: Partial<Project>): void;
  ekle(k?: boolean): void;
  gorselSil(i: number): void;
  imagePreviews: Record<string, string>;
  generationJob?: JobSummary;
  generationLoadError?: string;
  generationLoadingMessage?: string;
  onViewportStatus(status: 'idle' | 'loading' | 'loaded' | 'error'): void;
  onModelEditChange(modelEdit: NonNullable<Project['modelEdit']>): void;
  onExportEditedModel(bytes: Uint8Array): Promise<string | null>;
  projectSessionReady: boolean;
  uret(): void;
  modeliOnayla(): void;
  dokuUret(): void;
  baseColorBake(): Promise<void>;
  pbrMapBake(): Promise<void>;
}) {
  const f = proje.focus;
  const setF = (v: Partial<Project["focus"]>) => g({ focus: { ...f, ...v } });
  return (
    <div className="create-layout">
      <div className="left-panel">
        <label>
          MODEL ADI
          <input
            value={proje.metadata.name}
            onChange={(e) =>
              g({ metadata: { ...proje.metadata, name: e.target.value } })
            }
          />
        </label>
        <section className="card">
          <h3>Üretim modu</h3>
          <div className="quality">
            <label>
              <input
                type="radio"
                checked={proje.generationMode === "single"}
                onChange={() => g({ generationMode: "single" })}
              />{" "}
              Tek görsel
            </label>
            <label>
              <input
                type="radio"
                checked={proje.generationMode === "batch"}
                onChange={() => g({ generationMode: "batch" })}
              />{" "}
              Toplu üretim
            </label>
          </div>
          <p className="muted">
            Tek görsel: ilk fotoğraftan 1 model. Toplu üretim: her fotoğraftan
            ayrı model.
          </p>
        </section>
        <section className="card">
          <div className="panel-head">
            <h3>Kaynak görseller</h3>
            <span>
              <button disabled={!projectSessionReady} onClick={() => ekle()}>+ Görsel Ekle</button>
              <button disabled={!projectSessionReady} onClick={() => ekle(true)}>Klasör İçe Aktar</button>
            </span>
          </div>
          <div className="dropzone" onClick={() => ekle()}>
            Görselleri buraya bırakın veya seçmek için tıklayın
            <br />
              <small>JPG · PNG · WEBP · TIFF · BMP · en çok 100 MiB</small>
          </div>
          {proje.sources[0] && <div className="card" aria-live="polite">
            <h3>Seçilen görselin önizlemesi</h3>
            {imagePreviews[proje.sources[0]] ? <img src={imagePreviews[proje.sources[0]]} alt="Seçilen kaynak görsel" style={{ display: "block", width: "100%", maxHeight: 240, objectFit: "contain", borderRadius: 8, background: "#10151d" }} /> : <p className="muted">Görseli önizlemek için dosya seçicisinden yeniden seçin.</p>}
          </div>}
        {proje.sources.map((x, i) => (
          <div className="file" key={x}>
            ▧ <span>{x.split(/[/\\]/).pop()}</span>
            <button onClick={() => gorselSil(i)}>Sil</button>
            </div>
          ))}
          <p className="analysis">
            {proje.generationMode === "batch"
              ? `${proje.sources.length} görselin her biri için ayrı 3B model üretilecek.`
              : "İlk görselden tek 3B model üretilecek."}
          </p>
        </section>
        <section className="card">
          <h3>Nesne odağı ve kırpma</h3>
          <label>
            Nesne adı
            <input
              value={f.label}
              onChange={(e) => setF({ label: e.target.value })}
            />
          </label>
          <div className="quality">
            <button
              onClick={() =>
                setF({
                  label: "Tüm fotoğraf",
                  left: 0,
                  top: 0,
                  right: 100,
                  bottom: 100,
                })
              }
            >
              Tüm fotoğraf
            </button>
            <button
              onClick={() =>
                setF({
                  label: "Merkezdeki nesne",
                  left: 15,
                  top: 15,
                  right: 85,
                  bottom: 85,
                })
              }
            >
              Merkezdeki nesne
            </button>
          </div>
          <div className="scale">
            <label>
              Sol %
              <input
                type="number"
                value={f.left}
                onChange={(e) => setF({ left: Number(e.target.value) })}
              />
            </label>
            <label>
              Üst %
              <input
                type="number"
                value={f.top}
                onChange={(e) => setF({ top: Number(e.target.value) })}
              />
            </label>
            <label>
              Sağ %
              <input
                type="number"
                value={f.right}
                onChange={(e) => setF({ right: Number(e.target.value) })}
              />
            </label>
            <label>
              Alt %
              <input
                type="number"
                value={f.bottom}
                onChange={(e) => setF({ bottom: Number(e.target.value) })}
              />
            </label>
          </div>
          <p className="muted">
            İnsan için baştan ayağa tek kişi ve sade arka plan kullanın.
            Orijinal fotoğraf değişmez.
          </p>
        </section>
        <button className="primary wide" disabled={!projectSessionReady || !motor?.ready || !proje.sources.length || generationJob?.status === "running" || generationJob?.status === "queued"} onClick={uret}>
          {generationJob?.status === "running" ? "3B üretim çalışıyor" : generationJob?.status === "queued" ? "Üretim kuyruğa alındı" : "3B üretimini başlat"}
        </button>
        {generationJob && <section className="card" aria-live="polite">
          <h3>Üretim durumu</h3>
          <p>{generationLoadError ? "Üretim tamamlandı ancak model yüklenemedi" : ({ queued: "Kuyrukta", running: "Hunyuan3D çalışıyor", completed: "GLB üretimi tamamlandı", failed: "Üretim başarısız", cancelled: "Üretim iptal edildi" } as const)[generationJob.status]}</p>
          <p className="muted">Aşama: {generationJob.progressMessage ?? "Bekleniyor"}{generationJob.type === "geometry-generation" && generationJob.progress > 0 ? ` · gerçek ilerleme %${generationJob.progress}` : ""}</p>
          <details><summary>Görev kimliği</summary><code>{generationJob.id}</code></details>
          {generationJob.error && <p className="job-error">{generationJob.error.message} ({generationJob.error.code})</p>}
          {generationLoadError && <p className="job-error">{generationLoadError}</p>}
        </section>}
      </div>
      <div className="preview-area">
        <Viewport modelPath={generationLoadingMessage ? undefined : proje.generation?.texture?.glbPath ?? proje.generation?.glbPath} projectAssetId={generationLoadingMessage ? undefined : proje.generation?.texture?.archiveAsset?.sha256 ?? proje.generation?.archiveAsset?.sha256} editSource={proje.generation?.glbPath} editSessionId={proje.projectId} modelEdit={proje.modelEdit} onEditChange={onModelEditChange} onExportModel={onExportEditedModel} loadingMessage={generationLoadingMessage} errorMessage={generationLoadError} onStatus={onViewportStatus} />
        <section className="card engine">
          <span className={`badge ${motor?.ready ? "good" : "warn"}`}>
            {motor?.ready ? "HUNYUAN3D HAZIR" : "MOTOR HAZIR DEĞİL"}
          </span>
          <h3>
            {proje.generation
              ? "Geometri incelemeye hazır"
              : "Üretim bekleniyor"}
          </h3>
          <p>
            {proje.batchGenerations && proje.batchGenerations.length > 1
              ? `${proje.batchGenerations.length} ayrı model üretildi. `
              : ""}
            {proje.generation?.approved
              ? "Model onaylandı."
              : "Bu aşamada kaynak fotoğraf doku olarak uygulanmaz; yalnızca şekli inceleyin."}
          </p>
          {proje.generation && !proje.generation.approved && (
            <button className="primary" onClick={modeliOnayla}>
              2. Modeli Onayla
            </button>
          )}
          {proje.generation?.approved && (
            <>
              <label className="uv-resolution">UV atlas çözünürlüğü
                <select aria-label="UV atlas çözünürlüğü" value={proje.uvResolution ?? 1024} onChange={(event) => g({ uvResolution: Number(event.target.value) as 512 | 1024 | 2048 })}>
                  <option value={512}>512 × 512</option><option value={1024}>1024 × 1024</option><option value={2048}>2048 × 2048</option>
                </select>
              </label>
              <button className="primary" disabled={!dokuMotoru?.ready} onClick={dokuUret}>
                3. UV Atlası Oluştur ({proje.uvResolution ?? 1024}×{proje.uvResolution ?? 1024})
              </button>
              <button disabled={!proje.generation.texture?.uv} onClick={() => void baseColorBake()}>
                4. Base Color Bake (UV atlasından PNG)
              </button>
              <button disabled={!proje.generation.texture?.uv} onClick={() => void pbrMapBake()}>
                5. Metallic-Roughness + Normal Map
              </button>
              <p className="muted">
                {dokuMotoru?.message ?? "CPU tabanlı UV worker kontrol ediliyor."}
              </p>
              {proje.generation.texture && (
                <p className="muted">
                  UV atlas önizlemesi: {proje.generation.texture.texturePath}{proje.generation.texture.uv ? ` · ${proje.generation.texture.uv.outputVertexCount} vertex · ${proje.generation.texture.uv.outputFaceCount} yüz${proje.generation.texture.uv.preservedExisting ? ' · mevcut UV korundu' : ' · UV yeniden açıldı'}` : ''}
                </p>
              )}
              {proje.generation.texture?.bake && <p className="muted">Base Color PNG: {proje.generation.texture.bake.texturePath} · {proje.generation.texture.bake.paintedPixelCount.toLocaleString()} texel</p>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
function Kutuphane({
  proje,
  varliklar,
  disaAktar,
  kutuphaneyeEkle,
}: {
  proje: Project;
  varliklar: LibraryAsset[];
  disaAktar(): void;
  kutuphaneyeEkle(): void;
}) {
  const [secili, setSecili] = useState<LibraryAsset | undefined>(varliklar[0]);
  useEffect(() => setSecili(varliklar[0]), [varliklar]);
  return (
    <div className="library">
      <div className="panel-head">
        <div>
          <h2>Yerel varlık kütüphanesi</h2>
          <p>{varliklar.length} kalıcı model kaydı</p>
        </div>
        <span>
          <button
            className="primary"
            disabled={!proje.generation}
            onClick={kutuphaneyeEkle}
          >
            Modeli kütüphaneye ekle
          </button>
          <button disabled={!proje.generation} onClick={disaAktar}>
            GLB / OBJ dışa aktar
          </button>
        </span>
      </div>
      {secili && <Viewport modelPath={secili.modelPath} editable={false} />}
      <div className="asset-grid">
        {varliklar.map((x) => (
          <button className={`asset-card ${secili?.id === x.id ? "active" : ""}`} key={x.id} onClick={() => setSecili(x)}>
            <span className="asset-icon">◈</span>
            <b>{x.name}</b>
            <small>{new Date(x.createdAt).toLocaleString("tr-TR")}</small>
            <small>GLB · {x.engine}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
