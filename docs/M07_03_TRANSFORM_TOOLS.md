# M07-03 — Transform Tools

## Başlangıç durumu

- Proje: `C:\Mesh\Mesh_ai`
- Başlangıç branch: `feature/m04-quality-control`
- Başlangıç HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a`
- Başlangıç çalışma ağacı: M07-02 `src/Viewport.tsx`, `src/model-scene.ts`, `tests/model-scene.test.ts` değişiklikleri; `tests/quality-integration.test.ts` mevcut kullanıcı değişikliği; M00 ve M07-01/M07-02 raporları untracked durumdaydı.
- M07-01 ve M07-02 raporları incelendi. `three@0.180.x` içinde `TransformControls` mevcut olduğundan yeni bağımlılık eklenmedi.

## Uygulama

- `TransformControls` yalnız düzenlenebilir generation viewport'unda `EditableModelRoot`'a bağlanır. Kütüphane önizlemesine `editable={false}` verilir.
- Translate, rotate ve scale modları eklendi. Gizmo sürüklemesi sırasında `dragging-changed` üzerinden OrbitControls devre dışı bırakılır, sürükleme bitince yeniden etkinleşir.
- Position, Rotation (derece) ve Scale X/Y/Z sayısal alanları eklendi. UI açısal değerleri derece olarak gösterir; `EditableModelRoot.rotation` radyan kullanmaya devam eder.
- Tek tip ölçek açıkken sayısal giriş her üç eksene uygulanır. Gizmo eksen ölçeklemesinde başlangıçtaki eksen oranları korunur. Tek tip ölçek kapalıyken sayısal alanlar eksenleri ayrı değiştirir.
- Sonlu olmayan, aralık dışı ve sıfır/negatif ölçek değerleri sayısal girişten uygulanmaz. Gizmo sürüklemesi geçersiz transform üretirse son geçerli transform geri yüklenir. Geçersiz/boş alan girişi model değerini değiştirmez; odak kaybında alan mevcut modele geri döner.
- Viewport `objectChange` olayında root transformu React panel state'ine aktarır. Sayısal değişiklik ve Reset root'u güncelledikten sonra state'i okur. Model yükleme/boşaltma/yükleme hatası sırasında gizmo detach edilir; yeni modelde tekrar bağlanır. Reset, M07-02 `initialTransform` snapshot'ını kullanır.
- Kamera ve OrbitControls yalnız kamera/hedef üzerinde kalır; grid, ışıklar ve yardımcılar `EditableModelRoot` dışında durur.

## Dosyalar

- `src/Viewport.tsx` — TransformControls yaşam döngüsü, gizmo/panel senkronizasyonu, modlar, devre dışı bırakma ve Reset.
- `src/model-scene.ts` — dönüşüm doğrulama/uygulama, derece-radyan dönüşümü, sayısal eksen güncelleme, reset ve tek tip gizmo ölçeği yardımcıları.
- `src/App.tsx` — kütüphane viewport'unu salt okunur yapma.
- `src/styles.css` — dönüşüm paneli düzeni.
- `tests/model-scene.test.ts` — dönüşüm, eksen, uniform scale, derece/radyan, geçersiz değer, reset ve uniform gizmo scale testleri (12 test toplam; M07-02 testleri korunmuştur).
- `docs/M07_03_TRANSFORM_TOOLS.md` — bu rapor.

`tests/quality-integration.test.ts` M07-03 başlangıcında zaten modified durumdaydı; M07-03 sırasında değiştirilmedi. M04 QC kodu/API/test davranışında M07-03 değişikliği yoktur. M06 IPC, GLB erişimi, `.my3d` arşivi ve generation worker koduna dokunulmadı. Undo/Redo, materyal düzenleme ve GLB export eklenmedi.

## Doğrulama

| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | PASS — 150 passed, 4 skipped, 0 failed (17 dosya); yeni model-scene testleri 12/12 geçti |
| `npm run build` | PASS; Vite 500 kB üstü bundle uyarısı verdi |
| `git diff --check` | PASS; yalnızca Git'in LF→CRLF bilgilendirme uyarıları görüldü |
| M04/M06 regresyon | Tam test paketindeki QC, model erişimi, project-management ve gerçek R4 GLB arşiv testleri geçti; 4 skip test çıktısında korundu |

Test skip'leri: Hunyuan GPU integration opt-in testi ve test ortamının dosya sistemi izinlerine bağlı güvenlik/QC senaryoları. Hard-link oluşturma `EPERM` ile başarısız olduğundan ilgili QC testi koşullu skip oldu; test zayıflatılmadı.

## Manuel Electron/WebGL smoke testi

`npm run dev` Vite sunucusunu `http://127.0.0.1:5173/` üzerinde başlattı; Electron ise exit code `2147483651` (`0x80000003`) ile kapandı. Masaüstü penceresi oluşmadı ve uygulama envanterinde Mesh AI penceresi görünmedi. Dolayısıyla GLB üzerinde fiziksel gizmo sürükleme, sayı alanı, Reset, model değişimi ve kamera etkileşimi manuel olarak doğrulanamadı. Bu durum transform kodunun Electron'da çalıştığına dair kanıt sayılmıyor; önceki runtime recovery kayıtlarında da görülen başlangıç engeli için bu görevde kök neden belirlenmedi.

Otomatik testler dönüşüm yardımcılarının matematiğini ve Three.js root güncellemelerini doğruluyor; React panelinin gerçek Electron/WebGL etkileşimi için manuel smoke testi hâlâ gerekli.

## Bilinen sınırlar ve M07-04 önerisi

- M07-02 initial transform şu anda editable wrapper'ın identity değeridir; Reset bu başlangıç değerine döner. Kaydedilmiş `.my3d` edit metadata'sı bu görevin kapsamı dışındadır.
- Transform UI React state'inde çalışır ancak henüz proje dirty/save state'ine persist edilmez. M07-04'te asset hash'e bağlı transform metadata şeması ve save/reopen uyumu eklenmeli.
- Uniform gizmo ölçeği, sürüklenen X/Y/Z eksenindeki oranı başlangıç ölçeğinin tüm eksenlerine uygular; fiziksel gizmo davranışı Electron açılabildiğinde doğrulanmalıdır.
- Electron startup `0x80000003` engeli çözülmeden gerçek masaüstü etkileşimi doğrulanamaz.

## Son Git durumu

- Bitiş branch: `feature/m04-quality-control` (başlangıçla aynı).
- Bitiş HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a` (başlangıçla aynı).
- M07-03'te değişen mevcut M07 dosyaları ve yeni rapor dışında başlangıçtaki kullanıcı değişiklikleri korundu. Commit veya push yapılmadı.

**Karar: PARTIAL PASS** — transform yardımcıları, panel/gizmo entegrasyonu ve otomatik kontroller başarılı; gerçek Electron/WebGL etkileşimi uygulamanın `0x80000003` başlangıç çökmesi nedeniyle doğrulanamadı.
