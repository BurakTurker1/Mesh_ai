# M07-02 — Editable Model Foundation

## Görev ve Git başlangıcı

- Proje: `C:\Mesh\Mesh_ai`
- Başlangıç branch: `feature/m04-quality-control`
- Başlangıç HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a`
- Remote: `origin` → `https://github.com/BurakTurker1/Mesh_ai.git`
- Başlangıçtaki mevcut çalışma ağacı değişiklikleri: `tests/quality-integration.test.ts` modified; dört M00 raporu ve `docs/M07_01_ARCHITECTURE_AUDIT.md` untracked.

Kullanıcıya ait mevcut dosyalar korunmuştur. Branch değiştirilmedi, commit/push yapılmadı. M04 Quality Control API'si veya Hunyuan3D worker/IPC/proje arşivi değiştirilmedi.

## Mimari değişiklikler

### Viewport yaşam döngüsü

`src/Viewport.tsx` artık iki bağımsız React effect kullanır:

- Boş dependency listeli ilk effect bir kez `Scene`, kamera, WebGL renderer, `OrbitControls`, model root'u, placeholder ve grid/ışıkları kurar. Animasyon döngüsü, resize observer ve OrbitControls cleanup fonksiyonları aynı effect'in cleanup'ında durdurulur/dispose edilir; sahne geometri, materyal ve texture kaynakları da dispose edilir.
- Model effect'i yalnız model yolu/asset ID'si veya loading/error girdileri değiştiğinde çalışır. `wire` toggle model kaynağını yeniden okumaz, GLB'yi yeniden parse etmez veya renderer/controls yaratmaz.
- Eski bir IPC okuması/GLTF parse sonucu yeni model isteğinden sonra tamamlanırsa sonuç sahneye bağlanmaz ve kaynakları dispose edilir.

### Editable root ve import edilen GLB

Yeni `src/model-scene.ts` modülü `EditableModelRoot` isimli bir `THREE.Group` kurar. Yüklenen `gltf.scene` bu root'un tek child'ı olan `ImportedGLB` olarak eklenir:

```text
Scene
├── Grid / lights / placeholder
└── EditableModelRoot (başlangıç transformu: identity)
    └── ImportedGLB (GLTFLoader içeriği ve kendi alt dönüşümleri korunur)
```

Gelecekte kullanıcı transformlarının uygulanacağı root açıkça ayrılmıştır. Her yeni model yüklemesinde root'un eski child'ı kaldırılır, root transformu identity'ye sıfırlanır ve yeni imported scene bağlanır. Başlangıç position/rotation/scale snapshot'ı `root.userData.initialTransform` içinde saklanır ve `readTransform()` ile okunabilir. GLB geometry veya alt node transformları normalize edilmez.

### Kamera kadrajı ve model transformu

`frameCameraOnObject()` world-space bounding box'ı hesaplar; değerleri ve boyutu finite/boş kontrolünden geçirir. Geçerli sınırlar için kamera mesafesi FOV, viewport aspect ve bounds boyutuna göre ayarlanır; OrbitControls hedefi bounds merkezine alınır. Fonksiyon `EditableModelRoot` veya import edilmiş modelin position/rotation/scale değerlerine yazmaz. Boş/NaN/zero-size bounds durumunda `false` döner; component modeli kaldırıp placeholder ve anlaşılır hata durumuna geçer.

OrbitControls kamera ve hedef üzerinde çalışır; model root üzerinde dönüşüm yapmaz. Grid, ışıklar ve placeholder editable root'un dışında kalır.

### Kaynak temizliği

`disposeObjectResources()` scene ağacındaki geometry, material ve material property'lerinde bulunan texture'ları Set ile tekilleştirip dispose eder. Model değiştirme sırasında yalnız eski root child'ı; unmount sırasında kalan tüm scene kaynakları temizlenir. `startViewportAnimation()` tek bir aktif `requestAnimationFrame` zinciri kurup teardown'da son frame'i iptal eder. `observeViewportResize()` tek observer oluşturur ve idempotent cleanup ile disconnect eder. Component teardown ayrıca OrbitControls ve WebGLRenderer dispose eder, canvas'ı mount node'undan kaldırır.

## Değiştirilen ve eklenen dosyalar

- Değiştirildi: `src/Viewport.tsx` — renderer/model effect'lerinin ayrılması, editable root, kamera kadrajı, loading/replacement/error ve cleanup akışı.
- Eklendi: `src/model-scene.ts` — editable root, transform snapshot, camera frame, wireframe, kaynak disposal ve lifecycle yardımcıları.
- Eklendi: `tests/model-scene.test.ts` — 9 Three.js unit testi.
- Eklendi: `docs/M07_02_EDITABLE_MODEL_FOUNDATION.md` — bu rapor.

M04/M06 koruma kontrolünde başlangıçta zaten modified olan `tests/quality-integration.test.ts` dışında bu görev tarafından değiştirilmiş QC, worker, IPC veya proje-arşiv dosyası yoktur. `electron/`, `src/types.ts`, `.my3d` formatı ve Hunyuan script'leri değişmedi.

## Test sonuçları

| Kontrol | Sonuç |
|---|---|
| Yeni `tests/model-scene.test.ts` | PASS — 9/9 |
| `npm run typecheck` | PASS, exit 0 |
| `npm test` (this verification run) | PASS — 147 passed, 4 skipped, 0 failed; 17 test files |
| `npm run build` | PASS; Vite 827.26 kB chunk uyarısı verdi |
| `git diff --check` | PASS |

Bu raporun ilk doğrulamasında test sayısı 149 passed / 2 skipped olarak kaydedilmişti. Görev sonundaki yeniden doğrulamada `npm test` 147 passed / 4 skipped / 0 failed verdi. Skip'ler arasında Hunyuan GPU integration opt-in testi ve M04 Windows dosya sistemi izinlerine bağlı senaryolar bulunuyor. Hard-link oluşturma bu çalıştırmada `EPERM` ile başarısız olduğundan M04 testi kendi koşullu skip davranışını kullandı; test değiştirilmedi veya zayıflatılmadı. Bu çalıştırmada hard-link assertion'ının işletim sistemi seviyesinde çalıştığı iddia edilmemektedir.

M06-03-R1 önceki sonucu 138 passed / 4 skipped idi. İlk M07-02 doğrulaması 149 passed / 2 skipped kaydetmişti; güncel yeniden çalıştırmada çevre izinleri nedeniyle 147 passed / 4 skipped sonucu alındı.

Üçüncü taraf Three.js `computeBoundingBox()` test fixture'ındaki NaN vertex için uyarı yazdırdı; test invalid bounds'un güvenli reddedildiğini doğruladı ve başarısız olmadı.

## Bilinen sınırlar

- Bu görevde gerçek Electron penceresinde manuel WebGL smoke test yapılmadı. Testler Three.js root, camera math, kaynak disposal, animation scheduler ve resize observer cleanup birimlerini doğrular; mevcut Three.js GLB parse ve `.my3d` testleri tam suite içinde geçmiştir.
- Renderer teardown ve component React mount/unmount davranışının gerçek GPU/WebGL context'inde uzun süreli soak testi yapılmadı. Lifecycle, tek effect kurulumu ve dispose edilen kaynak yardımcılarıyla güvence altına alındı.
- Seçim tek imported GLB root seviyesindedir; alt-mesh seçimi, TransformControls, numeric transform UI, reset, Undo/Redo, material edit ve GLTFExporter bu aşamada yoktur.
- `initialTransform` şu an editable wrapper'ın identity değeridir; GLB içindeki node dönüşümleri alt ağacında korunur. Gelecek transform UI bu ayrımı kullanıcıya açık şekilde göstermelidir.

## M07-03 önerisi

TransformControls ve numeric transform alanlarını yalnız `EditableModelRoot`'a bağla. Toolbar mode ve axis input'ları tek bir typed transform state'iyle eşleşsin; OrbitControls drag sırasında devre dışı kalsın. Drag başlangıç/bitiş transformunu snapshot edip bir işlem olarak yayınla. Bu görevde eklenen `readTransform()` başlangıç/değer okuma temelini sağlayabilir. GLB source root ve kamera framing davranışına dokunmadan translate/rotate/scale eksenlerini ve UI-scene tutarlılığını test et.

## Son durum

- Bitiş branch: `feature/m04-quality-control`.
- Bitiş HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a` (başlangıçla aynı).
- Başlangıçtaki kullanıcı değişiklikleri ve untracked M00/M07-01 raporları korunmuştur; çalışma ağacına M07-02 kapsamındaki `src/Viewport.tsx`, `src/model-scene.ts`, `tests/model-scene.test.ts` ve bu rapor eklendi.
- Commit veya push yapılmamıştır.

### Yeniden doğrulama — 2026-12-17

TypeScript kontrolü, test paketi, build ve `git diff --check` yeniden çalıştırıldı. Typecheck ve build başarıyla tamamlandı; test sonucu 147 passed / 4 skipped / 0 failed oldu. Build sırasında Vite 500 kB chunk boyutu uyarısı verdi. Başlangıç çalışma ağacında zaten modified olan `tests/quality-integration.test.ts` korunmuş, bu görev sırasında değiştirilmemiştir. Branch ve HEAD değişmedi.

**Karar: PASS** — editable root ve kamera/model transform ayrımı uygulanmış, root replacement ve kaynak disposal test edilmiş, typecheck/test/build/diff-check başarılı olmuştur. Gerçek masaüstü WebGL smoke testi bu görevde yapılmadığından bilinen sınır olarak kaydedilmiştir.
