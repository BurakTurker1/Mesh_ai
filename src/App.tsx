import { useEffect, useState } from "react";
import { EngineStatus, LibraryAsset, Project, TextureStatus } from "./types";
import { Viewport } from "./Viewport";

const yeni = (): Project => ({
  metadata: {
    name: "Adsız Model",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  sources: [],
  generationMode: "single",
  quality: "High",
  polygonTarget: 250000,
  textureMode: "PBR / Realistic Texture",
  scale: { value: 82, unit: "cm", confidence: 61 },
  edits: ["v1 İlk proje"],
  engine: { id: "hunyuan3d", status: "unavailable" },
  training: { consent: false, eligible: false, purpose: "Belirlenmedi" },
  focus: { label: "Tüm fotoğraf", left: 0, top: 0, right: 100, bottom: 100 },
});

export function App() {
  const [proje, setProje] = useState<Project>(yeni);
  const [motor, setMotor] = useState<EngineStatus | null>(null);
  const [dokuMotoru, setDokuMotoru] = useState<TextureStatus | null>(null);
  const [sayfa, setSayfa] = useState<"Oluştur" | "Kütüphane" | "İşler">(
    "Oluştur",
  );
  const [not, setNot] = useState("Yerel-öncelikli mod aktif.");
  const [kutuphane, setKutuphane] = useState<LibraryAsset[]>([]);
  useEffect(() => {
    window.meshApi.engineStatus().then(setMotor);
    window.meshApi.textureStatus().then(setDokuMotoru);
    window.meshApi.libraryList().then(setKutuphane);
  }, []);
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
    setNot(`Hunyuan3D ${adet} geometri üretiyor...`);
    try {
      const sonuc = await window.meshApi.generateGeometry(proje);
      const ilk = sonuc.results[0];
      if (!ilk) return setNot("Üretilecek sonuç bulunamadı.");
      g({
        generation: ilk,
        batchGenerations: sonuc.results,
        qualityReport: ilk.qualityReport,
        edits: [
          ...proje.edits,
          `v${proje.edits.length + 1} ${sonuc.results.length} Hunyuan3D dokusuz geometri`,
        ],
      });
      setNot(
        `${sonuc.results.length} dokusuz GLB model hazır. İlk modeli inceleyip onaylayın.`,
      );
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
    setNot("UV doku atlası hazırlanıyor...");
    try {
      const texture = await window.meshApi.generateTexture(proje);
      g({
        generation: { ...proje.generation, texture },
        edits: [...proje.edits, `v${proje.edits.length + 1} UV doku atlası`],
      });
      setNot("UV doku atlası üretildi; OBJ ve PNG çıktı klasöründe hazır.");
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
        </header>
        <div className="notice">{not}</div>
        {sayfa === "Oluştur" ? (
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
        ) : sayfa === "Kütüphane" ? (
          <Kutuphane
            proje={proje}
            varliklar={kutuphane}
            disaAktar={disaAktar}
            kutuphaneyeEkle={kutuphaneyeEkle}
          />
        ) : (
          <section className="card">
            <h2>Kalite kontrolü</h2>
            <p>
              {proje.qualityReport
                ? `Geometri: ${proje.qualityReport.geometry}/100 · ${proje.qualityReport.faces.toLocaleString("tr-TR")} yüz · ${proje.qualityReport.watertight ? "Kapalı mesh" : "Açık mesh"}`
                : "Henüz QC raporu yok."}
            </p>
          </section>
        )}
      </div>
    </main>
  );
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
