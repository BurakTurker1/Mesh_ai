import { useEffect, useRef, useState } from "react";
import { EngineStatus, LibraryAsset, OpenedProject, Project, RecentProject, TextureStatus } from "./types";
import type { JobSummary } from "./job-types";
import { Viewport } from "./Viewport";
import { createProjectDocument, hasUnsavedChanges, projectSnapshot } from "./project-core";

const yeni = (): Project => createProjectDocument("Adsız Model", crypto.randomUUID(), "0.3.0");
type ProjectAction = { type: "new"; name: string } | { type: "open" } | { type: "recent"; id: string } | { type: "close" } | { type: "quit" };

export function App() {
  const [initial] = useState(() => { const project = yeni(); return { project, snapshot: projectSnapshot(project) }; });
  const [proje, setProje] = useState<Project>(initial.project);
  const [hasProject, setHasProject] = useState(true);
  const [savedSnapshot, setSavedSnapshot] = useState(initial.snapshot);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [recents, setRecents] = useState<RecentProject[]>([]);
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("Yeni Proje");
  const [pendingAction, setPendingAction] = useState<ProjectAction | null>(null);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = hasProject && hasUnsavedChanges(proje, savedSnapshot);
  const [motor, setMotor] = useState<EngineStatus | null>(null);
  const [dokuMotoru, setDokuMotoru] = useState<TextureStatus | null>(null);
  const [sayfa, setSayfa] = useState<"Oluştur" | "Kütüphane" | "İşler">(
    "Oluştur",
  );
  const [not, setNot] = useState("Yerel-öncelikli mod aktif.");
  const [kutuphane, setKutuphane] = useState<LibraryAsset[]>([]);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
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
          const result = value as { results?: Array<NonNullable<Project["generation"]> & { qualityReport?: Project["qualityReport"] }>; texture?: NonNullable<Project["generation"]>["texture"] };
          if (job.type === "geometry-generation" && result?.results?.[0]) {
            const first = result.results[0];
            setProje((current) => current.projectId === job.projectId ? { ...current, generation: first, batchGenerations: result.results as NonNullable<Project["batchGenerations"]>, qualityReport: first.qualityReport, edits: [...current.edits, `v${current.edits.length + 1} Hunyuan3D görev sonucu`] } : current);
            setNot("Geometri görevi tamamlandı. İlk modeli inceleyip onaylayın.");
            appliedJobs.current.add(job.id);
          } else if (job.type === "texture-generation" && result?.texture) {
            setProje((current) => current.projectId === job.projectId && current.generation ? { ...current, generation: { ...current.generation, texture: result.texture }, edits: [...current.edits, `v${current.edits.length + 1} Doku görevi sonucu`] } : current);
            setNot("Doku görevi tamamlandı.");
            appliedJobs.current.add(job.id);
          }
        }).catch(() => { requestedJobResults.current.delete(job.id); setNot("Tamamlanan görev sonucu yüklenemedi."); });
      }
    };
    const unsubscribe = window.meshApi.onJobsUpdated(applyJobs);
    void window.meshApi.jobs().then(applyJobs).catch(() => setNot("Görev geçmişi okunamadı."));
    return unsubscribe;
  }, [proje.projectId, projectPath]);
  useEffect(() => window.meshApi.onRequestClose(() => {
    if (dirty) { setPendingAction({ type: "quit" }); setShowUnsaved(true); }
    else void window.meshApi.approveWindowClose();
  }), [dirty]);

  const acceptProject = (opened: OpenedProject) => {
    setProje(opened.project);
    setHasProject(true);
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
        setProje(project); setSavedSnapshot(projectSnapshot(project)); setProjectPath(null); setHasProject(true); setNot("Yeni proje oluşturuldu.");
      } else if (action.type === "open") {
        const opened = await window.meshApi.openProject(); if (opened) acceptProject(opened);
      } else if (action.type === "recent") {
        acceptProject(await window.meshApi.openRecentProject(action.id));
      } else if (action.type === "close") {
        await window.meshApi.closeProject();
        const project = yeni(); setProje(project); setSavedSnapshot(projectSnapshot(project)); setProjectPath(null); setHasProject(false); setNot("Proje kapatıldı.");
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
    const d = klasor
      ? await window.meshApi.chooseImageFolder()
      : await window.meshApi.chooseImages();
    if (d.length) {
      g({ sources: [...proje.sources, ...d] });
      setNot(`${d.length} görsel eklendi.`);
    }
  };
  const gorselSil = (index: number) => {
    g({ sources: proje.sources.filter((_, i) => i !== index) });
    setNot("Görsel kaldırıldı.");
  };
  const uret = async () => {
    if (!proje.sources.length) return setNot("Önce görsel ekleyin.");
    const durum = await window.meshApi.engineStatus();
    setMotor(durum);
    if (!durum.ready) return setNot(durum.message);
    const adet = proje.generationMode === "batch" ? proje.sources.length : 1;
    try {
      const job = await window.meshApi.createJob("geometry-generation", proje);
      setNot(`Görev kuyruğa eklendi: ${job.name}`);
      setSayfa("İşler");
    } catch (e) {
      setNot(e instanceof Error ? e.message : "Üretim hatası");
    }
  };
  const modeliOnayla = () => {
    if (!proje.generation) return;
    g({
      generation: { ...proje.generation, approved: true },
      edits: [...proje.edits, `v${proje.edits.length + 1} Geometri onaylandı`],
    });
    setNot("Model onaylandı. Doku adımı artık kullanılabilir.");
  };
  const dokuUret = async () => {
    if (!proje.generation?.approved) return setNot("Önce modeli onaylayın.");
    if (!dokuMotoru?.ready)
      return setNot(dokuMotoru?.message ?? "Doku motoru hazırlanıyor.");
    try {
      const job = await window.meshApi.createJob("texture-generation", proje);
      setNot(`Görev kuyruğa eklendi: ${job.name}`);
      setSayfa("İşler");
    } catch (e) {
      setNot(e instanceof Error ? e.message : "Doku üretim hatası");
    }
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
          {(["Oluştur", "Kütüphane", "İşler"] as const).map((x) => (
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
            <button disabled={busy} onClick={() => { setNewProjectName("Yeni Proje"); setShowNewProject(true); }}>Yeni</button>
            <button disabled={busy} onClick={() => void requestAction({ type: "open" })}>Aç</button>
            <button className="primary" disabled={busy || !hasProject} onClick={() => void save()}>Kaydet</button>
            <button disabled={busy || !hasProject} onClick={() => void save(true)}>Farklı Kaydet</button>
            <button disabled={busy || !hasProject} onClick={() => void requestAction({ type: "close" })}>Projeyi Kapat</button>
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
        {sayfa === "İşler" ? <JobsPanel jobs={jobs} project={proje} onRefresh={async () => setJobs(await window.meshApi.jobs())} onCancel={async (id) => setJobs(await window.meshApi.cancelJob(id))} onRetry={async (id) => { const retried = await window.meshApi.retryJob(id, proje); setJobs((items) => items.map((item) => item.id === id ? retried : item)); }} onResume={async () => setJobs(await window.meshApi.resumeJobs())} onError={(message) => setNot(message)} /> : !hasProject ? <section className="project-empty"><span className="eyebrow">PROJE YÖNETİMİ</span><h2>Açık proje yok</h2><p>Yeni bir proje oluşturun veya var olan bir `.my3d` dosyasını açın.</p><div><button className="primary" onClick={() => { setNewProjectName("Yeni Proje"); setShowNewProject(true); }}>Yeni Proje</button><button onClick={() => void requestAction({ type: "open" })}>Proje Aç</button></div></section> : sayfa === "Oluştur" ? (
          <Olustur
            proje={proje}
            motor={motor}
            dokuMotoru={dokuMotoru}
            g={g}
            ekle={ekle}
            gorselSil={gorselSil}
            uret={uret}
            modeliOnayla={modeliOnayla}
            dokuUret={dokuUret}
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

function JobsPanel({ jobs, project, onRefresh, onCancel, onRetry, onResume, onError }: { jobs: JobSummary[]; project: Project; onRefresh(): Promise<void>; onCancel(id: string): Promise<void>; onRetry(id: string): Promise<void>; onResume(): Promise<void>; onError(message: string): void }) {
  const labels: Record<JobSummary["status"], string> = { queued: "Kuyrukta", running: "Çalışıyor", completed: "Tamamlandı", failed: "Başarısız", cancelled: "İptal edildi" };
  const run = async (action: () => Promise<void>) => { try { await action(); } catch (error) { onError(error instanceof Error ? error.message : "Görev işlemi tamamlanamadı."); } };
  return <section className="jobs-panel">
    <div className="jobs-heading"><div><h2>Görev yöneticisi</h2><p>Görev geçmişi bu cihazda saklanır. Aynı anda bir Python worker çalıştırılır.</p></div><div><button onClick={() => void run(onResume)}>Bekleyen kuyruğu başlat</button><button onClick={() => void run(onRefresh)}>Yenile</button></div></div>
    {!jobs.length ? <div className="card"><h3>Henüz görev yok</h3><p>Geometri üretimi veya onaylanmış model için doku oluşturma görevleri burada görünür.</p></div> : <div className="job-list">{jobs.map((job) => {
      const active = job.status === "queued" || job.status === "running";
      const retryable = (job.status === "failed" || job.status === "cancelled") && job.projectId === project.projectId;
      return <article className={`job-card job-${job.status}`} key={job.id}>
        <div className="job-title"><div><span className={`job-status status-${job.status}`}>{labels[job.status]}</span><h3>{job.name}</h3></div>{active && <button onClick={() => void run(() => onCancel(job.id))}>İptal et</button>}{retryable && <button onClick={() => void run(() => onRetry(job.id))}>Yeniden dene</button>}</div>
        <div className="job-progress"><span style={{ width: `${job.progress}%` }} /></div><div className="job-meta"><span>İlerleme {job.progress}% · {job.progressMessage ?? labels[job.status]}</span><span>Oluşturuldu {new Date(job.createdAt).toLocaleString("tr-TR")}</span>{job.startedAt && <span>Başladı {new Date(job.startedAt).toLocaleString("tr-TR")}</span>}{job.completedAt && <span>Bitti {new Date(job.completedAt).toLocaleString("tr-TR")}</span>}</div>
        {job.workerId && <small>Worker: {job.workerId}</small>}{job.error && <p className="job-error">{job.error.message}</p>}<details className="job-details"><summary>Görev ayrıntıları</summary><code>{job.id}</code><span>Proje: {job.projectId}</span>{job.error && <span>Hata kodu: {job.error.code}</span>}</details>
      </article>;
    })}</div>}
    {jobs.some((job) => job.status === "queued") && <p className="muted">Uygulama yeniden başlatıldığında kaynak görselleri tekrar yetkilendirmeniz gerekebilir. Kuyruğu başlatmadan önce ilgili projeyi açıp görselleri yeniden seçin.</p>}
  </section>;
}

function Olustur({
  proje,
  motor,
  dokuMotoru,
  g,
  ekle,
  gorselSil,
  uret,
  modeliOnayla,
  dokuUret,
}: {
  proje: Project;
  motor: EngineStatus | null;
  dokuMotoru: TextureStatus | null;
  g(v: Partial<Project>): void;
  ekle(k?: boolean): void;
  gorselSil(i: number): void;
  uret(): void;
  modeliOnayla(): void;
  dokuUret(): void;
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
              <button onClick={() => ekle()}>+ Görsel Ekle</button>
              <button onClick={() => ekle(true)}>Klasör İçe Aktar</button>
            </span>
          </div>
          <div className="dropzone" onClick={() => ekle()}>
            Görselleri buraya bırakın veya seçmek için tıklayın
            <br />
            <small>JPG · PNG · WEBP · TIFF · BMP · RAW</small>
          </div>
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
        <button className="primary wide" onClick={uret}>
          1. Tam 3B geometri üret
        </button>
      </div>
      <div className="preview-area">
        <Viewport modelPath={proje.generation?.texture?.glbPath ?? proje.generation?.glbPath} />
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
            <button className="primary" disabled={!dokuMotoru?.ready} onClick={dokuUret}>
                3. UV Doku Oluştur
              </button>
              <p className="muted">
                {dokuMotoru?.message ?? "UV doku motoru kontrol ediliyor."}
              </p>
              {proje.generation.texture && (
                <p className="muted">
                  Doku hazır: {proje.generation.texture.texturePath}
                </p>
              )}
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
      {secili && <Viewport modelPath={secili.modelPath} />}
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
