# M04 — Model Kalite Kontrolü: Test Planı

**Durum:** M04-Core ve M04-Integration testleri kısmen uygulanmıştır. `tests/quality-analysis.test.ts` GLB analizini, `tests/quality-integration.test.ts` production IPC handlers/asset resolver/source verification/compiled worker thread'i ve `tests/job-manager.test.ts` job state/retry davranışını kapsar. React etkileşim testleri, gerçek Electron IPC yaşam döngüsü, Windows junction/runtime testleri ve bellek benchmark'ları Verification aşamasında gereklidir.

## 1. Test katmanları

1. **Parser fixture testleri:** Sabit ve küçük binary GLB fixture'ları gerçek parser ile açılır. Mock geometri veya beklenen sonucu kendi kendine üreten test helper'ı kullanılmaz.
2. **Analyzer unit/integration:** Gerçek parser çıktısı gerçek analiz fonksiyonuna verilir; metric değerleri, finding code/severity ve deterministik sıralama birlikte doğrulanır.
3. **Worker protocol:** Üretim kalite analiz worker'ı `worker_threads` ile; Python üretim worker'ları mevcut `WorkerManager` ile çalışır. İki protokol aynı altyapı değildir.
4. **JobManager:** Gerçek `JobManager`, geçici gerçek `FileJobRepository` ve test executor ile kalıcılık, recovery, cancel/retry ve scope izolasyonu test edilir.
5. **IPC integration:** Üretimdeki `registerSecureIpcHandler` ve gerçek M04 handler factory'leri test adapter kayıt noktasından çağrılır; sender frame/origin, payload schema/size ve main-owned scope doğrulanır. Electron BrowserWindow ve gerçek IPC event lifecycle kapsamı ayrıca Windows runtime smoke test ister.
6. **UI:** Sonuç yok, running, partial, failed, cancelled, unsupported check ve severity/finding detayları Türkçe UI testleriyle doğrulanır. Hiçbir state placeholder kalite raporu göstermemelidir.

Planlanan kalıcı fixture dosyaları `tests/fixtures/quality/` altında tutulabilir. Mevcut Core testleri `tests/quality-fixtures.ts` ile deterministik binary GLB byte dizilerini bellekte üretir; dosya tabanlı fixture manifesti henüz eklenmemiştir. Üretim modeli/kişisel kaynak fotoğrafı kullanılmaz.

## 2. Geometri fixture matrisi

İlk profil GLB triangle primitive ve koordinat birimi için fixture tanımını kullanır. Tüm testler `analysisProfile`, `analyzerVersion` ve `parserVersion` sabitler; başarılı analizde M03 job sonucu `completed`, kaynak/parse/limit hatasında `failed`, iptal testinde `cancelled` beklenir.

| Fixture / girdi | Beklenen istatistik | Beklenen finding | Severity | Beklenen job sonucu |
|---|---|---|---|---|
| Geçerli kapalı küp, 8 unique position, 12 üçgen | V=8, E=18, F=12, T=12; boyut fixture ölçüsü; boundary=0; non-manifold=0; components=1 | Geometri/topoloji hatası yok; normals/UV/material fixture'a göre measured veya N/A | finding yok | `completed`, completeness `complete` |
| Geçerli açık kare, 4 vertex, 2 triangle | V=4, E=5, F=2, T=2; boundary=4; component=1 | `TOPO_BOUNDARY_EDGE` | warning | `completed`, açık yüzey sonucu |
| Collinear degenerate triangle | V=3, E=3, F=1, T=1; degenerate=1 | `GEO_DEGENERATE_FACE` | error | `completed`; alan skoru fail, hiçbir onarım yok |
| Üç yüzün ortak bir edge'i (5 vertex, 3 triangle) | E=7; non-manifold=1; boundary=6 | `TOPO_NON_MANIFOLD_EDGE`, ayrıca sınır kenarları | error | `completed`, topoloji domain fail |
| Birbirinden kopuk iki kapalı küp | V=16, E=36, F=24, T=24; components=2 | `GEO_MULTIPLE_COMPONENTS` | info (default profil) | `completed`; bileşen metriği açıkça 2 |
| Bir zero/NaN/non-unit normal içeren GLB | invalidNormalCount fixture'da tanımlı adet | `NORMAL_INVALID` veya nonfinite accessor için `FILE_ACCESSOR_INVALID_VALUE` | warning; yapı/parse bozuksa error | Ölçülebilir değerlerde `completed`; parse ihlalinde `failed` |
| UV'siz ama dokusuz/vertex-color mesh | UV state `not_applicable` veya `unsupported`; sayı `0` olarak uydurulmaz | Gerekli doku yoksa `UV_MISSING_REQUIRED` bulgusu yok | — | `completed`, doğru completeness |
| Texture kullanan material, TEXCOORD_0 yok | Eksik UV primitive sayısı=1 | `UV_MISSING_REQUIRED` | error | `completed`, UV domain fail |
| NaN/Infinity veya hatalı count UV accessor | UV invalid koordinat/primitive sayısı fixture'a göre | `UV_INVALID_COORDINATE` veya `FILE_ACCESSOR_OUT_OF_BOUNDS` | error | Değerler okunabilir ama geçersizse `completed`; bounds ihlalinde `failed` |
| URI ile dışarıya referans veren texture | Texture referans=1; external resource inspected=false | `TEX_EXTERNAL_REFERENCE` | warning | `completed`, completeness `partial`; dış dosya okunmaz |
| Geçerli material ve BIN bufferView'de gömülü PNG/JPEG | Material/texture adetleri beklenen; image range geçerli | Finding yok | — | `completed`, ilgili katman `measured` |
| Eksik/yanlış texture veya material index | Referans zinciri geçersiz | `TEX_INVALID_REFERENCE` / `MAT_INVALID_REFERENCE` | error | Güvenli parse mümkünse `completed` bulguyla, aksi halde `failed` |
| Boş mesh / sıfır primitive | V=E=F=T=0 ölçülebilir; dimensions N/A | `GEO_EMPTY_MESH` | error | `completed`, overall score `null`, ilgili geometri alanı fail; hiçbir durumda pass değil |
| Bozuk GLB header, yanlış magic/version/length | Metrik yok | `FILE_GLB_INVALID_HEADER` | error | `failed`, worker sonucu kalite başarısı içermez |
| Chunk/accessor ortasında kesilmiş GLB | Metrik yok ya da yalnız parser güvenle ölçebildiği değerler | `FILE_GLB_TRUNCATED` | error | `failed` |
| Vertex veya triangle limitini aşan geometri | Parser allocation öncesi limit tespiti; tam sayı kısmi değil | `RESOURCE_VERTEX_LIMIT` / `RESOURCE_TRIANGLE_LIMIT` job error code | error | Worker iptal edilir, `failed`, başarılı QC raporu yok |
| GLTF JSON / OBJ / STL dosyası | GLB metriği çıkarılmaz | `FILE_UNSUPPORTED_FORMAT` veya IPC preflight rejection | warning/error policy ile açık unsupported state | Tercih: kuyruğa job ekleme; worker başlamadığı doğrulanır |

Severity'ler fixture manifestinde beklenen olarak sabitlenmeli; limit/eşik değişikliği profile version değişikliği ve golden test güncellemesi gerektirir. Boundary edge her zaman hata değildir: profil default'u warning; hedef kullanım watertight baskı gerektiriyorsa profil bunu error'a yükseltebilir.

## 3. Güvenlik ve hata senaryoları

| Senaryo | Test girdisi / işlem | Beklenen güvenlik sonucu |
|---|---|---|
| Path traversal | `assetId` yerine `..\\..\\outside.glb`, mutlak dış yol veya sahte renderer path | Şema reddi; path renderer'dan kabul edilmez; worker başlamaz. |
| Yetkisiz asset | Bilinen asset ID, başka kullanıcı seçimi/izin kaydı veya başka proje dosyası | Main resolver `assetId + activeScope` eşleşmesini reddeder. |
| Proje kapsam ihlali | Scope A'daki asset/job, aktif scope B | create/list/result/retry erişimi reddedilir; scope renderer payload'ından alınmaz. |
| Kopyalanmış projectId | Baytları aynı veya değiştirilmiş iki farklı `.my3d` yolu; aynı `projectId` | Farklı path scope'ları ayrıdır; B, A analizini göremez veya tekrar deneyemez. |
| Save As / proje değiştirme | Scope A'dan başka dosyaya Save As, kapat, B aç | A işi A scope'ta kalır; B ekranında sonuç yok; kapalı session sonuç okuyamaz. |
| Worker scope/job/hash manipülasyonu | JSON completion içindeki farklı jobId/assetId/hash/scope | Worker mesajı reddedilir; job güvenli failed olur; persisted sonuç kabul edilmez. |
| Aşırı büyük JSON | 16 KiB completion limitini aşan JSON, 32 KiB satır, 1 MiB stdout | Sınır aşımında child kill ve failed; JSON kırpılıp tamamlandı sayılmaz. |
| Timeout | Parser/analyzer test worker'ı süre limitini aşar | Child süreç sonlandırılır, job failed `WORKER_TIMEOUT`; temp snapshot cleanup denenir. |
| Cancellation | Parse ve analiz aşamalarında AbortSignal | Süreç kapanır, job cancelled; sonradan gelen completion/progress kabul edilmez. |
| Dosya yarışı/değişimi | Hash alındıktan sonra kaynak byte/mtime/inode değişikliği | Snapshot/hash tutarsızlığıyla analiz reddedilir; farklı byte için eski result kullanılmaz. |
| Path symlink/junction | Authorized asset path analiz sırasında bağlantıya çevrilir | Canonical path/reparse check ile reddedilir. Windows'a bağlı test açıkça işaretlenir. |
| Kaynak değişmezliği | Başarılı/başarısız/iptal analizden önce ve sonra kaynak hash'i | Kaynak hash'i ve baytları aynı; analyzer yalnız read-only snapshot kullanır. |
| Zararlı output shape | `NaN`, Infinity, negative count, uzun string, fazla finding/IDs | Main schema validator reddeder; JobManager result commit etmez. |
| Parser crash/worker crash | Gerçek worker executable nonzero exit, malformed GLB | Job `failed`, kod allowlist; exception traceback/absolute source path renderer'a aktarılmaz. |

## 4. Deterministiklik, skor ve sınır testleri

- Aynı fixture ve aynı parser/analyzer/profile sürümünde `modelStatistics`, finding codes, severity, counts ve element ID örnekleri byte-normalize edilmiş JSON'da eşit olmalıdır; timestamp'ler karşılaştırmadan çıkarılır.
- Bir fixture'ın source hash'i değiştiğinde cache/önceki analiz sonucu kullanılmamalıdır.
- `not_applicable`, `unsupported` ve `failed` metric değerleri skor paydasına başarı olarak katılmaz; score coverage azalır.
- Geometri/topoloji/normal/UV/materyal alan skorları ayrı doğrulanır. Overall score tek başına completed/pass üretmez; herhangi critical finding varken UI “Geçti” göstermez.
- En büyük izinli dosya, accessor count, vertex, triangle, finding ve element ID örnek limitlerinde limit-1/limit/limit+1 testleri yapılır.
- Çok yüksek sayıdaki defekt finding başına aggregate edilir; JSON 12 KiB hedefi ve mutlak 16 KiB completion limiti doğrulanır. Fazla rapor başarısızlık/özetleme politikasıyla ele alınır, sessiz truncation olmaz.
- Bellek benchmark fixture'ları Windows hedefinde peak RSS/Private Bytes kaydeder. 1.5 GiB hedefi önce benchmark ve desteklenen kaynak limit mekanizmasıyla doğrulanır; OS hard limit yoksa test bunu soft budget olarak raporlar.

## 5. Test kabul ölçütleri

- Her supported fixture gerçek parser'dan geçer ve tablo değerleri/finding code/severity beklentisiyle eşleşir.
- Unsupported/bozuk/limit aşımı vakası hiçbir zaman yüksek skor veya completed başarılı geometri raporu üretmez.
- Analyzer aynı input sürüm tuple'ı için deterministiktir.
- JobManager recovery, iptal, retry, worker crash, invalid result ve scope isolation testleri gerçek repository kullanır.
- IPC entegrasyon testleri üretim registration wrapper'ını ve gerçek M04 handler factory'lerini kullanır; renderer path/scope injection reddedilir.
- Parser/worker testleri dış ağ, GPU, gerçek model ağırlığı veya kullanıcı kaynak dosyası gerektirmez.
- Windows runtime testleri ayrıca: symlink/junction, child-process tree kill, file handle cleanup, Electron preload/IPC ve gerçek packaged Python runtime.

## 6. CI ve yerel doğrulama sırası

1. `npm run typecheck`
2. Parser/analyzer fixture testleri ve `npm test`
3. `npm run build`
4. `git diff --check`
5. Worker kaynak/büyük fixture benchmark'ı
6. Windows Electron runtime smoke test (paketlenmiş ve geliştirme modu)

M04-DESIGN aşamasında bu testler çalıştırılmamıştır. Her gerçek çalıştırmanın çıktısı release/PR raporunda ayrıca belirtilmelidir.

## M04-Runtime-Fix test notu (2026-12-02)

- Başlatma betiği testleri Vite bind hatasında Electron'un başlatılmadığını, Vite hazır olmadan Electron'un başlamadığını, sinyal ile kapanışı ve Vite başlarken gelen kesintiyi doğrular.
- Geliştirme CSP testleri React preamble hash'ini ve güvensiz script kaynaklarının bulunmadığını; close-guard testleri renderer hazır/yanıtsız/kapanış onayı senaryolarını doğrular.
- Tam test paketi: 129 başarılı, 2 izin nedeniyle atlandı. Typecheck ve build başarılıdır.
- Gerçek `npm start` testinde Vite IPv4 loopback'te hazırlandı, Electron `0x80000003` ile kapandı. Bu nedenle Electron runtime smoke testlerinin hiçbirisi başarıyla doğrulanmış sayılmaz.


## M04-Verification actual results (2026-12-02)

- npm run typecheck: passed.
- npm test: 120 passed, 2 skipped. tests/security.test.ts skips its combined symlink/junction case when creating the initial link fails with EPERM, EACCES, or ENOTSUP; because the skip occurs at the first link, the destination-link assertions in that test do not run. tests/quality-integration.test.ts similarly skips the source symlink case on those permission errors.
- npm run build: passed and emitted dist-electron/quality-worker.js; Vite reported the >500 kB chunk warning (819.05 kB minified).
- git diff --check: passed; Git emitted only line-ending conversion warnings.
- npm start: failed with exit code 1 and no useful startup log. Electron CLI --version failed with -2147483645 (0x80000003). npm run dev showed Vite ready but did not provide an Electron window. Main/preload, renderer API, real IPC, worker cancellation/timeout in Electron, and app lifecycle were not runtime-verified.
- The integration suite executes the compiled quality worker in a Node worker thread and tests completion, abort, and timeout. It is not a packaged Electron or ASAR test. No Electron Builder/ASAR configuration exists in this repository.
- No Windows junction/reparse-point or memory benchmark was verified; worker heap limits are not an OS-level memory cap.

See QUALITY_CONTROL.md for implementation scope, limitations, and the conditional acceptance status.
