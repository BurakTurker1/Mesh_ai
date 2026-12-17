# M06-02-R2 — Native Windows Runtime Verification

> Tarihsel R2 sonucu. Bu rapordaki sandbox/host kısıtı [M06-02-R3](M06_02_R3_RUNTIME_RECOVERY.md) Windows masaüstü doğrulamasında giderildi; R2'deki testler o oturumda hâlâ atlanmış/doğrulanamamış olarak kalır.

Tarih: 2026-12-17 (yerel saat Europe/Istanbul, UTC+03:00)
Proje: `C:\Mesh\Mesh_ai`
Branch: `feature/m04-quality-control`
Başlangıç/bitiş HEAD: `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`

## Karar

**FAIL.** Bu oturum normal, kısıtsız Windows masaüstü doğrulaması yapamıyor: PowerShell komutları Codex Windows sandbox/AppContainer altında çalışıyor. Electron CLI, uygulamanın main koduna girmeden `0x80000003` ile kapandı. Hard-link oluşturma `Erişim engellendi`/`EPERM` verdi. Bu yüzden Electron UI aşamaları ve hard-link güvenlik assertion'ı bu oturumda doğrulanamadı. Sonuçlar proje hatasını kanıtlamaz; sandbox hatası da kök nedenin kesin kanıtı değildir. Rapor, Windows masaüstünde yeniden test gereğini açık bırakır.

## Git güvenliği

R2 başlangıcında branch `feature/m04-quality-control`, HEAD `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b` idi. Başlangıçta R1 ve daha önceki M00/M06 çalışmalarından gelen değişiklikler vardı; bunlar korunmuştur. Branch değiştirilmedi; commit/push, reset, clean veya checkout kullanılmadı.

R2 sırasında kaynak kodu değiştirilmedi. Yalnız bu rapor eklendi. Test stdout/stderr günlükleri `generated/r2-*.log` altında tutuldu; bu klasör `.gitignore` kapsamındadır. R1'den önce var olan `tests/quality-integration.test.ts` değişikliği olduğu gibi korundu.

## Electron runtime denemeleri

Saatler yerel saat dilimindedir. Her komut için stdout/stderr `generated/` altındaki belirtilen dosyalara ayrı yönlendirildi. CLI stdout/stderr boştu.

| Test | Başlangıç | Süre | Exit | stdout / stderr | Sonuç |
|---|---|---:|---:|---|---|
| `npx electron --version` | 00:31:08.694 | 1.290 ms | -2147483645 (`0x80000003`) | İkisi de boş; `generated/r2-electron-version.*.log` | FAIL, Electron native CLI başlatılamadı |
| `npx electron --help` | 00:31:15.956 | 1.621 ms | -2147483645 (`0x80000003`) | İkisi de boş; `generated/r2-electron-help.*.log` | FAIL, app main dosyasından önce |
| `npm run dev` | 00:31:24.051 | 1.454 ms | -2147483645 (`0x80000003`); dev script logundaki unsigned gösterim `2147483651` | stdout: npm komutu ve Vite `127.0.0.1:5173` hazır. stderr: `[DEV] Electron çıkış kodu: 2147483651`. `generated/r2-dev.*.log` | FAIL, Vite açıldı; Electron pencere açmadı |
| Electron ana penceresi | dev denemesi | — | — | CUA desktop pencereleri arasında Mesh AI/Electron penceresi yoktu | FAIL / oluşturulamadı |
| React renderer | dev denemesi | — | — | Renderer yükleme logu yok; pencere yok | Doğrulanamadı |
| Preload API | dev denemesi | — | — | Main process başlamadığı için preload yüklenmedi | Doğrulanamadı |
| Native görsel seçim diyaloğu | dev denemesi | — | — | Dialog çağrısına ulaşılmadı | Doğrulanamadı |
| Görsel seçiminin renderer'a aktarılması | dev denemesi | — | — | Renderer/dialog yok | Doğrulanamadı |
| Generation IPC ve Job ID | dev denemesi | — | — | UI/IPC çağrısı yapılamadı. Mevcut unit IPC testleri gerçek Electron renderer turu değildir | Doğrulanamadı |

`--version` ve `--help` app `main.ts` koduna ihtiyaç duymadan aynı HRESULT ile başarısız oldu; önceki rapordaki gibi ilk saptanabilir başarısızlık Electron native runtime/CLI başlatma aşamasıdır. Hatanın Electron binary'si, Windows sandbox veya başka bir host bileşeninden kaynaklandığına dair yeterli kanıt yoktur. Bu nedenle kök neden **belirlenemedi**; proje kaynak kodu hatası olarak sınıflandırılmadı.

## Event Viewer ve crash logları

- Son iki saatin Application log kayıtlarını Electron için sorgulama denemesi: PowerShell `Get-WinEvent` `Attempted to perform an unauthorized operation` ile reddedildi.
- Proje içinde crash dump, `electron*.log` veya `debug.log` adlarıyla eşleşen mevcut dosya bulunmadı. Electron pencere açmadığı için uygulama içi loglar oluşmadı.
- Application/WER kayıtları ile kullanıcı profilindeki crashpad dizinine bu sandbox oturumundan erişilmedi. Windows masaüstünde yetkili oturumla bu kayıtların incelenmesi gerekir.

## Hard-link doğrulaması

- Gerçek Windows filesystem capability denemesi PowerShell `New-Item -ItemType HardLink` ile, proje içindeki aynı klasör/volume'da yapıldı. `00:31:38.096`, 43 ms sonra `Erişim engellendi` sonucu alındı; link dosyası oluşmadı.
- `npx vitest run tests/quality-integration.test.ts --pool=threads --poolOptions.threads.singleThread`: exit 0; 5 geçti, 2 skip. Hard-link testi `Hard links are unavailable in this Windows test environment (EPERM)` açıklamasıyla skip oldu. Symlink testi de izin kısıtı nedeniyle skip oldu.
- Test skip koşulsuz değildir: yalnız `EPERM`, `EACCES`, `ENOTSUP` oluşturma hatalarında. Link oluşturulursa mevcut `QUALITY_SOURCE_HARDLINK` assertion'ı çalışır. Assertion bu ortamda çalışmadı.
- Ürün kontrolü değiştirilmedi: `electron/quality-source.ts` dosya handle'ında `nlink !== 1` ise `QUALITY_SOURCE_HARDLINK` reddi yapmaya devam ediyor. Normal, hard-link oluşturmayı destekleyen Windows hesabı/volume üzerinde skip'siz tekrar çalıştırma gereklidir.
- Host Windows sürümü `10.0.26300.10251` olarak göründü; sistem CIM ve `fsutil fsinfo volumeinfo C:` sorguları sandbox yetki reddi verdiği için filesystem türü bağımsız doğrulanamadı. Test ortamı bu nedenle “normal/kısıtsız Windows” değildir.

## Tam kontroller

| Komut | Başlangıç | Süre | Exit | Sonuç |
|---|---|---:|---:|---|
| `npm run typecheck` | 00:32:04.512 | 2.812 ms | 0 | Başarılı; stdout standart npm/tsc satırları, stderr boş |
| `npm test` | 00:32:12.769 | 5.412 ms | 0 | 15 dosya geçti, 1 dosya opt-in inference nedeniyle skip; 137 geçti, 4 atlandı, başarısız yok |
| `npm run build` | 00:32:24.068 | 4.747 ms | 0 | Başarılı; mevcut renderer chunk 500 kB üzeri uyarısı |
| `git diff --check` | rapor kapanışında | — | 0 | Başarılı |

Hard-link testi tam pakette EPERM nedeniyle skip olduğu için “tüm güvenlik koşulları çalıştı” sonucu çıkarılamaz; tam test komutunun exit 0 olması bu sınırlamayı ortadan kaldırmaz.

## Sonuç ve sınırlamalar

R2, Electron kapanmasının sandbox dışı normal Windows'ta tekrarlanıp tekrarlanmadığını belirleyemedi. Native runtime CLI burada da başlamadı ve Event Viewer erişimi yoktu. Kök neden belirsizdir. React, preload, native dialog, renderer görüntü seçimi ve generation IPC doğrulanamadı. Hard-link koruması test tarafından skip edildi; normal Windows ortamında assertion'ın çalışması gerekiyor.

Bu nedenle R2 **PASS değildir**. Kısıtsız masaüstü Windows oturumunda CLI/UI başlangıç aşamaları ve hard-link testi başarıyla doğrulanmadan Electron arızasının proje kaynaklı olmadığı söylenemez.

R2 sonunda branch ve HEAD değişmedi. Başlangıçta var olan kullanıcı değişiklikleri korundu; kaynak kodu, Python runtime, checkpoint, bağımlılıklar ve M04 QC uygulama davranışı değiştirilmedi. Commit/push yapılmadı.
