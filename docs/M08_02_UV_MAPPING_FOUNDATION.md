# M08-02 — UV Mapping Foundation

## Sonuç

**PARTIAL PASS.** CPython 3.10 x64 üzerinde xatlas tabanlı UV atlas worker’ı eklendi. Deterministik GLB fixture’larında unwrap, çoklu mesh/tek atlas, mevcut UV’yi aynen koruma, GLB round-trip, transform/vertex color/materyal saklama, 512/1024/2048 çözünürlük ve boş geometri hatası doğrulandı. Büyük R4 Hunyuan GLB’sinde yaklaşık 1,13 milyon vertex ve 2,26 milyon yüz için atlas hesaplaması gözlem penceresinde tamamlanmadı; gerçek Electron masaüstü akışı da bu görevde açılıp denenmedi. Bu iki doğrulama başarılı sayılmamıştır.

## Git başlangıç ve bitiş durumu

- Branch: `feature/m04-quality-control`
- Başlangıç HEAD: `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`
- Bitiş HEAD: `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`
- Başlangıçta zaten modified: `tests/quality-integration.test.ts`.
- Başlangıçta zaten untracked M00 raporları: `docs/M00_ENVIRONMENT_RECOVERY.md`, `docs/M00_HUNYUAN_FIRST_GENERATION.md`, `docs/M00_HUNYUAN_RUNTIME.md`, `docs/M00_RECOVERY_AUDIT.md`. Önceki M08-01 raporu da başlangıçta untracked durumdaydı.
- Bitişte bu kullanıcı dosyalarının durumu korundu. Yeni M08-02 kaynak, test ve raporları eklendi; branch/HEAD değişmedi. Reset, clean, checkout, commit veya push yapılmadı.

## Bağımlılık ve ortam

- Seçim: resmi PyPI `xatlas==0.0.11`; CPython 3.10 x64 Windows wheel’i `cp310-cp310-win_amd64` etiketiyle indirildi. Wheel 206.2 kB; SHA-256 `c6030feb083bd1cead948246445c9b997c80cd1b1300d0f52c3b5e745c294462`.
- Lisans: xatlas ve Python binding MIT. Python binding, `vmapping`, yeni indeksler ve UV koordinatları döndürür; seam oluştuğunda yeni vertex’leri özgün vertex’lere bağlamak için bu eşleme kullanıldı. [xatlas Python binding ve API](https://github.com/mworchel/xatlas-python), [xatlas PyPI wheel’i](https://pypi.org/project/xatlas/)
- Kurulum, var olan Hunyuan shape venv’ini değiştirmek yerine `runtime/uv/` altındaki ayrı CPython 3.10 venv’e yapıldı. Bu venv, Hunyuan ortamının mevcut NumPy/Trimesh/Pillow paketlerini proje içi `.pth` dosyasıyla paylaşır; yalnızca xatlas UV ortamına kurulur. Hunyuan checkpoint ve shape venv paketleri değiştirilmedi. Kurulum `scripts/setup-uv-worker.ps1` ve hash kilitli `scripts/requirements-uv.txt` ile tekrar edilebilir.
- Testte görülen sürümler: Python 3.10.11 x64, xatlas 0.0.11, Trimesh 5.2.5, NumPy 2.2.6, Pillow 12.3.0. Yeni npm bağımlılığı eklenmedi.
- `runtime/` Git tarafından ignore edildiği için sanal ortam ve indirilmiş wheel Git’e eklenmedi; geçici wheelhouse silindi.

## Mimari ve davranış

- M06 `texture-generation` türü ile JobManager/WorkerManager zinciri korundu; yeni job type/IPC kanalı eklenmedi. Görev adı ve UI metni artık “UV atlası oluşturma” der. Worker Python child process olarak çalışır, Electron main thread’ini bloke etmez, progress stage mesajı verir, 10 dakikalık süreç sınırı/iptali kullanır. Worker iptal/başarısızlıkta geçici GLB/PNG’leri kaldırır; main process sonucu doğrulayıp job’a özel yeni dosya adlarıyla yayınlar. İkinci dosyanın commit’i başarısız olursa ilk dosya da temizlenir.
- `scripts/uv-mapping-worker.py` GLB 2 JSON/BIN chunk’larını inceler. POSITION, indeks ve vertex accessor’larını doğrular; xatlas’a tüm üçgen primitive’leri vererek ortak atlas oluşturur. Seam sonrası `vmapping` ile POSITION, NORMAL, TANGENT, COLOR, JOINTS/WEIGHTS ve diğer vertex attribute’ları; varsa morph target attribute’ları yeniden eşlenir. Face sayısı, scene node/transform, material/texture referansları ve geri kalan GLB JSON’u korunur; yeni `TEXCOORD_0` ve indeks accessor’ları eklenir.
- Tüm üçgen primitive’lerinde mevcut UV0 varsa kaynak GLB byte’ları değiştirilmeden aynen kopyalanır; mevcut UV preview hazırlanır. UV0 olmayan veya sonlu olmayan koordinat içeren primitive bulunursa bütün üçgen primitive’ler tek atlas olarak yeniden açılır. Bu kontrollü davranış eski UV0’ı koruyarak kısmi adaların diğer adalarla çakışma riskini önler. Non-triangle primitive’ler değiştirilmeden kalır. Boş/üçgeni olmayan model ve bozuk accessor güvenli hata verir.
- Atlas sınırı için üretilen UV’lerin sonlu ve 0–1 aralığında olduğu doğrulanır. xatlas chart packer çakışmasız ada yerleşimi ve pixel padding üretir. Padding `ceil(resolution × 0.005)` olarak ayarlanır: 512’de 3 px, 1024’te 6 px, 2048’de 11 px; bilinear filtering açık. Atlas doluluk oranı ve chart sayısı sonuç metadata’sında kaydedilir. xatlas dışı bağımsız, üçgen-üçgen overlap test/onarım algoritması bu aşamada eklenmemiştir.
- UV preview, mevcut UV üçgen çizgilerini içeren PNG’dir; bu aşamada base-color, normal veya başka PBR texture değildir.
- Proje UI’sında 512×512, 1024×1024 ve 2048×2048 seçeneği eklendi; varsayılan 1024. `uvResolution` `.my3d` V2 proje metadata’sında opsiyonel alandır; eski V1/V2 projelerde yoksa 1024 uygulanır. Güvenlik şeması yalnızca bu üç değeri kabul eder.
- UV GLB sonucu mevcut texture asset alanıyla `.my3d` model arşivine kaydedilebilir. Model edit metadata ve transform/material değerleri silinmez. Viewport edit identity kaynak shape GLB’de sabit tutulduğu için UV işlemi transform/material undo geçmişini yeni model kaynağı gibi sıfırlamaz; UV GLB ayrı modelPath olarak yüklenir.
- M05 `apply-palette-texture.py` ve M04 Quality Control kodu değiştirilmedi. UV görevi AI texture/palette worker’ını çağırmaz.

## Testler ve performans

| Kontrol | Sonuç |
|---|---|
| Python UV worker self-test | PASS — 2 mesh, 1 ortak atlas, UV eksik girdi, finite/bounds, seam vertex artışı, renk/node/material korunumu, mevcut UV GLB byte-for-byte korunumu ve boş geometri hatası. |
| 512×512 | PASS — 3 px padding; fixture 50→105 vertex, 92 face; yaklaşık 35 ms; worker tepe working set yaklaşık 91.2 MB (87 MiB). |
| 1024×1024 | PASS — 6 px padding; yaklaşık 91 ms; tepe working set yaklaşık 92.1 MB (87.9 MiB). Varsayılan. |
| 2048×2048 | PASS — 11 px padding; yaklaşık 352 ms; tepe working set yaklaşık 93.5 MB (89.1 MiB). |
| GLB round-trip | PASS — Three.js GLTFExporter fixture → Python worker → Three.js GLTFLoader. İki mesh, finite UV0, sınır, transform, vertex color, roughness/metalness ve materyal adları kontrol edildi. |
| Mevcut UV | PASS — worker GLB’yi byte-for-byte korudu; UV preview üretildi. |
| Gerçek R4 GLB ön incelemesi | INCOMPLETE — kaynak GLB yaklaşık 40,666,068 bayt; 1,129,613 vertex ve 2,259,160 triangle içeriyor, UV0 yok. xatlas chart hesaplaması 30% aşama mesajından sonra uzun süre sonuç/progress üretmedi; deneme durduruldu. Kaynak GLB değiştirilmedi, doğrulanmış UV çıktısı oluşmadı. Büyük mesh CPU süre/bellek ölçümü tamamlanmadı. |
| Gerçek Electron UI | NOT RUN — seçme kontrolü, job UI, viewport yeniden yükleme ve `.my3d` kaydet/aç gerçek masaüstünde doğrulanmadı. |
| `npm run typecheck` | PASS |
| `npm test` | PASS — 23 dosyanın 22’si geçti, 1 dosya opt-in/koşullu; 178 test geçti, 4 atlandı, başarısız test yok. Atlananlar: M06 gerçek Hunyuan inference opt-in testi ve Windows ortamında hard-link/symlink izinleri nedeniyle atlanan güvenlik testleri. Test kodları değiştirilmedi veya skip koşulları gevşetilmedi. |
| `npm run build` | PASS — Vite chunk 500 kB uyarısı sürdü; build tamamlandı. |
| `git diff --check` | PASS |

Küçük fixture’larda xatlas CPU kullandı; RTX/GPU kullanılmadı. Yaklaşık 90–94 MB tepe working set Python/xatlas sürecinin toplam Windows working set örnekleridir, sadece atlas ek maliyeti değildir. Yüksek yüzlü gerçek mesh’in sonucu olmadığı için bu ölçümler büyük model performans tahmini olarak kullanılamaz.

## Değiştirilen ve oluşturulan dosyalar

- `scripts/uv-mapping-worker.py` — GLB accessor remap, xatlas atlas, UV doğrulama, PNG UV preview, JSON worker protokolü ve deterministik self-test.
- `scripts/setup-uv-worker.ps1`, `scripts/requirements-uv.txt` — izole Python runtime kurulumu ve hash pin’i.
- `electron/main.ts` — UV runtime kontrolü, JobManager WorkerManager çağrısı, sınırlı/atomik çıktı yönetimi.
- `electron/security.ts` — UV sonuç metadata’sı ve çözünürlük doğrulaması.
- `electron/job-manager.ts` — texture-generation işinin görünür adı UV atlası olarak değiştirildi; job türü aynı.
- `src/App.tsx` — UV çözünürlük seçimi, job/önizleme bilgisi, edit identity korunumu.
- `src/types.ts`, `src/project-core.ts`, `docs/project-format.md` — opsiyonel ve geriye uyumlu V2 `uvResolution` alanı, 1024 varsayılanı.
- `tests/uv-mapping-worker.test.ts` — Python fixture ve Three.js GLTFExporter/GLTFLoader round-trip.
- `tests/security.test.ts`, `tests/project.test.ts` — çözünürlük doğrulaması ve varsayılan testleri.
- `docs/M08_02_UV_MAPPING_FOUNDATION.md` — bu rapor.

`package.json` ve lockfile değişmedi. M04 QC kaynak/test davranışında değişiklik yapılmadı. Başlangıçta kullanıcı tarafından modified olan `tests/quality-integration.test.ts` bu görevde düzenlenmedi.

## Bilinen sınırlamalar ve sonraki işler

1. 2,26 milyon yüzlü R4 mesh’te xatlas chart aşaması performans darboğazı oluşturdu; gerçek model işleme süresi ve tepe belleği ölçülmeli. Gerekiyorsa xatlas chart ayarı, input limit/uyarı ve ilerleme/iptal mekanizması ayrıca iyileştirilmeli.
2. Python test/setup UV worker venv’inin ve `.pth` ile görünen Hunyuan runtime ortak paketlerinin kurulu olmasını bekler. Yeni checkout’ta test bu runtime yoksa koşullu atlanır; `scripts/setup-uv-worker.ps1` çalıştırılınca otomatik test aktif olur.
3. Draco-sıkıştırılmış mesh, sparse accessor ve harici/multiple GLB buffer bu worker’da desteklenmiyor; kullanıcıya kontrollü hata verilir.
4. Mevcut tüm UV’ler byte-for-byte korunur; tiled/out-of-range UV’ler silinmez fakat `withinBounds` false olarak raporlanır. Bu durumda atlas preview yalnız 0–1 kareye düşen kısımları görselleştirir.
5. xatlas packing chart overlap’ını engellemek üzere kullanılır; bağımsız geometrik overlap testi ve görsel distortion/texel-density skoru sonraki UV kalite aşamasına kalmıştır.
6. Desktop Electron UI ve gerçek `.my3d` kaydet/aç kontrolü bir sonraki runtime doğrulamasında yapılmalı. M08-02 AI texture üretmez.

## Son kabul değerlendirmesi

Deterministik GLB testlerinde UV atlas üretimi ve Three.js round-trip geçmiştir; transform, material, vertex color ve mevcut UV kaynak verisi korunmuştur. Büyük gerçek R4 mesh ve Electron masaüstü akışı doğrulanmadığından sonuç **PARTIAL PASS** olarak kaydedilmiştir. Sonraki adım: büyük mesh performansını optimize/benchmark et; ardından gerçek Electron’da 1024 varsayılanı, 512/2048 seçimi, UV GLB görünümü, `.my3d` save/reopen ve M07 undo/material değerlerini kontrol et.
