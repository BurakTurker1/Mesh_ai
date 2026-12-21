# M07-03-R2 — Project Session Recovery & Desktop Transform Verification

Tarih: 2026-12-17
Proje: `C:\Mesh\Mesh_ai`

## Sonuç

**PARTIAL PASS.** Native Windows’ta Electron/React/Three.js açıldı. Açılışta main process’in gösterdiği “Eski görev geçmişi korunuyor” modal uyarısı kapatılınca proje işlemleri etkinleşti; renderer bir başlangıç projesiyle kullanılabilir duruma geldi. Gerçek GLB’nin uygulama içinden açılması ve Move/Rotate/Scale etkileşimleri bu çalıştırmada doğrulanamadı. Native UI otomasyon servisi `CreateProcessSecurityEnvironment failed (HRESULT = 0x8007000F)` hatasıyla sona erdi; komut çalıştırma servisi de kısa süre aynı hatayı verdi. Kaynakta varsayımsal bir değişiklik yapılmadı.

## 1. Başlangıç durumu ve koruma

- Branch: `feature/m04-quality-control`
- Başlangıç ve bitiş HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a`
- Başlangıç çalışma ağacı: `src/App.tsx`, `src/Viewport.tsx`, `src/styles.css`, `tests/quality-integration.test.ts` modified; M00/M07 raporları, `src/model-scene.ts` ve `tests/model-scene.test.ts` untracked.
- Bunların tümü korunmuştur. R2 sırasında kaynak dosyalara, M04 testlerine, M06 erişim koduna veya proje verilerine müdahale edilmedi. Yalnızca bu rapor eklendi. Branch değiştirme, reset, clean, checkout, commit veya push yapılmadı.

İncelenen belgeler: `docs/M06_02_R3_RUNTIME_RECOVERY.md`, `docs/M07_03_TRANSFORM_TOOLS.md`, `docs/M07_03_R1_DESKTOP_VERIFICATION.md`.

## 2. Oturum yaşam döngüsü ve teşhis

İlgili akış ve gerçek semboller:

1. `electron/main.ts` içindeki `app.whenReady()` ana süreci başlatır; `registerSecureIpcHandler` üzerinden IPC handler’ları kurulur.
2. `createWindow()` güvenli BrowserWindow’u oluşturur. Preload `dist-electron/preload.js`; dev renderer `http://127.0.0.1:5173/` adresinden yüklenir. `contextIsolation`, `sandbox` ve `nodeIntegration: false` korunur.
3. `src/main.tsx` React ağacını `<StrictMode><App /></StrictMode>` ile mount eder.
4. `src/App.tsx` içindeki başlangıç effect’i `initialProjectSession.current ??= window.meshApi.createProject(initial.project.metadata.name)` ile tek bir `project:new` Promise’i oluşturur. Başarılı yanıtta proje/snapshot state’lerini kurup `projectSessionReady` değerini true yapar; hata `setNot(...)` ile UI’ye yansıtılır. Effect cleanup yalnızca o effect instance’ının `active` bayrağını kapatır. Bu, StrictMode effect tekrarında aynı Promise’in iki kez proje yaratmasını önlemek için R3’te eklenmiş davranıştır.
5. `electron/preload.ts` `createProject` fonksiyonunu dar IPC çağrısı `ipcRenderer.invoke('project:new', name)` olarak sunar. `electron/main.ts` handler’ı yeni projeyi oluşturur, `activeProjectId` ve `activeProjectScopeId` atar, işleri yayımlar ve projeyi renderer’a döndürür.
6. `src/App.tsx` proje işlemlerini ve görsel/generation kontrollerini `projectSessionReady` ile kapılandırır. `Viewport` GLB istemini ancak model path/asset geldiğinde yapar; yükleme `window.meshApi.readModel`/`readProjectAsset`, ardından `GLTFLoader.parse` yoluyla yapılır. Başarılı mesh `replaceImportedModel` ile `EditableModelRoot` içine alınır ve editable viewport’ta `TransformControls` bağlanır.

Native çalıştırmada açılışta “Eski görev geçmişi korunuyor” başlıklı main-process modalı görüntülendi. İçeriği, bir eski görevin bilinen proje kapsamına eşleştirilemediğini ve silinmediğini bildiriyordu. Kullanıcı bu uyarıyı kapattıktan sonra Mesh AI penceresi tekrar gözlemlendi: Yeni/Aç/Kaydet/Projeyi Kapat ve görsel ekleme kontrolleri etkin, “Adsız Model” başlangıç projesi mevcut, Hunyuan3D hazır, viewport ve transform paneli görünür durumdaydı. Bu, o çalıştırmada proje oturumunun hazır olduğunu UI düzeyinde kanıtlar. R1’deki devre dışı kontrollerin nedeni kesin olarak aynı modal mıydı, yoksa önceki UI otomasyonunun `GetLastError=87` hatası mıydı, kayıtlar bunu geriye dönük ispatlamıyor.

**Kök neden kararı:** R1 gözlemi için kesin kod kök nedeni saptanmadı. Buna karşılık M06-02-R3’te eklenmiş başlangıç oturumu çözümünün (`App.tsx` başlangıç effect’i ve Promise ref’i) mevcut çalışma ağacında korunduğu doğrulandı. R2 native oturumunda yeni bir kalıcı oturum arızası tekrarlanmadı; başlangıç uyarısının kullanıcı tarafından kapatılmasından sonra oturum kontrolleri çalışır göründü. Bu nedenle R2’de kaynak düzeltmesi gerekmedi ve yapılmadı.

M06-02-R3 geçmiş raporu, bu bootstrap değişikliğinden sonra `createProject` IPC’sinin ve iki generation job’ının çalıştığını, GLB üretildiğini ve önceki `R3 UI smoke.my3d` modelinin yeniden açıldığını kaydediyor. Bu geçmiş başarı mevcut R2 masaüstü testi yerine sayılmamıştır.

## 3. Native masaüstü kontrolleri

| Senaryo | Sonuç | Kanıt / kapsam |
|---|---|---|
| Electron başlatma | PASS | `npm run dev`; Vite `127.0.0.1:5173` hazır ve `mesh-ai` penceresi açıldı. Başlangıçta eski görev geçmişi uyarısı vardı. |
| React renderer | PASS | UI, `Adsız Model` başlangıç durumu ve proje kontrolleri UIA ağacında görüldü. |
| Three.js viewport | PASS | Perspektif grid ve başlangıç icosahedron viewport’ta görüntülendi. |
| Preload / oturum | PASS (sınırlı UI kanıtı) | Proje eylemleri/modal kapatıldıktan sonra etkin; R3’teki `project:new` IPC bootstrap’ı korunmuş. R2 için ayrı IPC trace alınmadı. |
| Yeni proje oluşturma | DOĞRULANMADI | Proje adı ya da oturum kullanıcı verisi değiştirilmedi; butonun etkin olması tek başına işlem testi değildir. |
| Var olan `.my3d` açma/değiştirme/yeniden başlatma | DOĞRULANMADI | Modal kapandıktan sonra masaüstü otomasyonu servisi çöktü. |
| Gerçek Hunyuan3D GLB yükleme | DOĞRULANMADI | Dosya UI’den seçilip viewport’a yüklenmedi. |
| `EditableModelRoot` ve başlangıç transformu | DOĞRULANMADI | Gerçek model yoktu. |
| Move gizmo/sayısal alan | DOĞRULANMADI | Araçlar model yokken disabled idi; mesh etkileşimi denenmedi. |
| Rotate gizmo, derece/radyan | DOĞRULANMADI | Gerçek model üzerinde test edilmedi. |
| Uniform/bağımsız Scale | DOĞRULANMADI | Gerçek model üzerinde test edilmedi. |
| Reset | DOĞRULANMADI | Gerçek model üzerinde test edilmedi. |
| Orbit/zoom ve transform bağımsızlığı | DOĞRULANMADI | Gerçek model üzerinde test edilmedi. |
| Model kaldırma/değiştirme ve eski gizmo referansı | DOĞRULANMADI | İkinci model yükleme akışı çalıştırılmadı. |

Yerel diskte gerçek GLB girdileri ve geçmiş doğrulamalı projeler bulundu: `generated/generation-ZGE5Ye/geometry/mesh.glb` (13,054,004 bayt), `generated/generation-CVYM1q/geometry/mesh.glb` (13,054,004 bayt), `generated/R3 UI smoke.my3d` (4,038,743 bayt) ve `generated/M06-03-R1-final-verification.my3d` (5,129,537 bayt). Bunların R2’deki UI doğrulamasında kullanıldığı iddia edilmemektedir.

## 4. Otomatik kontroller

| Komut | Sonuç |
|---|---|
| `npm run typecheck` | PASS, exit 0 |
| `npm test` | PASS, 152 geçti / 2 atlandı / 0 başarısız, exit 0 |
| `npm run build` | PASS, exit 0; Vite ana bundle için 500 kB üzeri uyarı sürüyor |
| `git diff --check` | PASS, exit 0; `Viewport.tsx` ve `styles.css` için LF→CRLF bilgilendirme uyarısı var |

Atlananlar:

- `tests/hunyuan-generation.integration.test.ts`: gerçek Hunyuan GPU entegrasyon testi opt-in olduğu için atlandı.
- `tests/quality-integration.test.ts` içindeki “rejects paths outside the generated root and hard-linked source files”: Windows hard-link oluşturma `EPERM` verdiği için koşullu atlandı. Test korunmuş, değiştirilmemiş veya zayıflatılmamıştır.

Önceki R1 sonucu 150 geçti / 4 atlandıydı. R2’de iki ilave test koştu ve toplam 152 geçti / 2 atlandı oldu. M04 quality worker entegrasyon senaryosu ve gerçek R4 GLB arşivden yükleme testi bu çalıştırmada geçti.

## 5. Bilinen sorunlar ve sonraki adım

- Eski/proje kapsamı doğrulanamayan görev uyarısı native uygulama açılışında görülüyor. Uyarı kayıtların silinmediğini bildiriyor; R2’de ilgili job geçmişi üzerinde değişiklik yapılmadı.
- Desktop kontrol eklentisi uyarı kapandıktan sonra `CreateProcessSecurityEnvironment failed (HRESULT = 0x8007000F)` ile çöktü. Yeniden başlatma denemesi de aynı hatayı verdi. Bu ortam hatası yüzünden UI üzerinden `.my3d` seçimi ve gerçek transform etkileşimleri tamamlanamadı.
- Proje oturumunun kullanıcı tarafından görünen hazır duruma geçtiği gözlendi; fakat R2 için geçerli proje açma/kaydetme lifecycle’ı veya model yükleme test edilmedi. Bu nedenle oturum akışı tamamen doğrulanmış kabul edilmemelidir.
- Sonraki doğrulamada otomasyon servisi çalışır durumdayken ayrı test kopyası `.my3d` açılmalı; ardından gerçek GLB üzerinde gizmo ve alan işlemleri, reset, kamera ve model değişimi tek tek kaydedilmelidir.

## 6. Kapanış

Branch ve HEAD başlangıçla aynı kaldı. Kaynak kod değişikliği yoktur. Başlangıçtaki kullanıcı değişiklikleri korundu. M04, M06, `.my3d` v2, Hunyuan3D ortamı/checkpoint ve M07 scene/transform kodu R2 kapsamında değiştirilmedi.

**Nihai karar: PARTIAL PASS** — proje oturumu native Windows’ta hazır göründü ve otomatik regresyonlar geçti; gerçek proje/GLB açma ve transform masaüstü doğrulamaları otomasyon ortamı hatası nedeniyle tamamlanamadı.
