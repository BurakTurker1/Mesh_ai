# M06-02-R1 — Electron Crash ve Windows Test Ortamı Düzeltmesi

> Tarihsel R1 sonucu. Electron UI ve generation akışı sonraki [M06-02-R3](M06_02_R3_RUNTIME_RECOVERY.md) masaüstü doğrulamasında çalışır olarak gözlemlendi.

Tarih: 2026-12-17
Proje: `C:\Mesh\Mesh_ai`
Branch: `feature/m04-quality-control`
Başlangıç/bitiş HEAD: `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`

## Karar

**FAIL / kısmi düzeltme.** Hard-link testi artık Windows sandbox'ta yalnızca desteklenmediği görülen capability hatalarında açıklamalı skip veriyor; link oluşturulabilirse ürünün hard-link savunması mutlaka test ediliyor. Tam test paketi 137 geçti, 4 skip ile exit code 0 aldı. Electron ise app main koduna girmeden, Electron CLI `--version` aşamasında aynı `0x80000003` ile kapanıyor. Bu nedenle uygulama açılışı, React, preload, dialog ve gerçek Electron içi generation IPC doğrulanamadı.

## Electron kapanma incelemesi

`2147483651` unsigned kodu `0x80000003`; signed karşılığı `-2147483645` olarak raporlanır. Tek başına belirli bir dosya veya kök neden göstermez.

- `npm run dev` sırasında Vite `127.0.0.1:5173` üzerinde hazır oldu. Sonra `scripts/dev-electron.mjs` Electron child sürecinden `2147483651` çıkış kodunu aldı.
- Daha erken bir aşama deneyi olarak `node_modules/.bin/electron --version`, `--help` ve `npx electron --version` çağrılarının tamamı `-2147483645` ile kapandı. Bunlar `main.ts`, IPC kaydı veya BrowserWindow kodunu çalıştırmadan başarısız oldu. İlk saptanan başarısız aşama Electron native runtime/CLI başlangıcıdır; main process initialization öncesidir.
- Main process çalışsaydı `app.whenReady()` içinde CSP, `JobExecutor`, JobManager repository/init ve IPC handler kayıtları BrowserWindow'dan önce; sonra `createWindow()` ve renderer yüklemesi gerçekleşirdi. Runtime bu koda ulaşmadı. Main initialization, pencere, preload, renderer mount, seçim diyaloğu ve generation IPC aşamaları **çalıştırılamadı / doğrulanamadı**.
- Main/preload, renderer, IPC kayıtları, JobManager sırası ve `scripts/dev-electron.mjs` incelendi. Native başlangıç çökmesinden önce bunlardan herhangi birinin çağrıldığına dair log yok. `0x80000003` kök nedeni bu çalışma alanından çıkarılamadı; hata M06 app kodundaki belirli bir satıra atfedilemez.
- Sandbox Windows Application Event Log ve `fsutil` volume sorgusuna erişimi engelledi. Temp yolunu proje altına yönlendirmek sonucu değiştirmedi. Rastgele Electron güvenlik ayarı değiştirilmedi; hata gizlenmedi.

Electron startup kök nedeni **belirsiz ve çözülmemiştir**. Normal masaüstü Windows oturumunda aynı binary/npm kurulumuyla tekrar denenip Application/WER logu toplanmalı; Electron CLI orada da açılmıyorsa binary/runtime kurulumu ayrıca doğrulanmalıdır.

## Hard-link EPERM ve düzeltme

- EPERM veren test `tests/quality-integration.test.ts`, `rejects paths outside the generated root and hard-linked source files`, önceki hata satırı 86 (`fs.linkSync(inside, linked)`) idi.
- Test aynı geçici dizin ve volume içinde hard-link kuruyor. Güvenlik davranışını doğrulamak için hard-link gerekli; testi kaldırmak veya koşulsuz skip etmek doğru olmaz.
- Bu sandbox'ta test yeniden çalıştırıldığında Windows `EPERM` döndürdü. `fsutil fsinfo volumeinfo C:` ve CIM sorguları da sandbox tarafından engellendi; bu nedenle NTFS olduğu bağımsız olarak sorgulanamadı. Link capability yok veya sandbox politikası engelliyor; ikisini sistem izni olmadan ayırmak mümkün olmadı.
- Testte link oluşturma yalnız `EPERM`, `EACCES`, `ENOTSUP` hatalarında açıklamalı `context.skip()` yapıyor. Başka hatalar fail olur. Link kurulursa `captureQualitySource()` çağrısının `QUALITY_SOURCE_HARDLINK` ile reddedildiği assertion çalışır.
- Ürün savunması değişmedi: `electron/quality-source.ts` açık dosya handle'ında `stat().nlink !== 1` olduğunda `QUALITY_SOURCE_HARDLINK` fırlatıyor; path/file identity kontrolleri korunuyor. M04 API ve QC kaynak koduna dokunulmadı.
- Bu ortamda hard-link security assertion'ı **çalıştırılamadı**. Normal hard-link destekli Windows volume/hesabında doğrulama hâlâ gerekir.

## Testler ve değişiklikler

- `npx tsc --noEmit`: başarılı.
- `npx vitest run tests/quality-integration.test.ts`: 5 geçti, 2 skip (hard-link `EPERM`, symlink izin kısıtı).
- `npx vitest run tests/ipc-integration.test.ts tests/dev-electron.test.ts`: 9 geçti. Bu testler Electron native binary'sini açmaz; gerçek UI-to-generation end-to-end testi değildir.
- Tam paket `npx vitest run --pool=threads --poolOptions.threads.singleThread`: 137 geçti, 4 skip, başarısız test yok; exit code 0. Atlananlar: opt-in GPU inference, hard-link, symlink ve security testindeki link capability senaryosu.
- `npm run build`: başarılı; mevcut renderer bundle boyut uyarısı var.
- Electron smoke: başarısız, app katmanına ulaşmadı. `npm run dev` Vite sonrası Electron'dan `2147483651`; CLI `--version`/`--help` signed `-2147483645` ile kapandı.
- Görsel seçim dialogu ve generation IPC gerçek uygulamada denenemedi. IPC wrapper testleri geçti, fakat native dialog veya gerçek renderer `jobs:create` turu değildir.
- `git diff --check`: başarılı.

Değiştirilen tek dosya `tests/quality-integration.test.ts`; hard-link oluşturma adımına dar kapsamlı capability detection eklendi. Electron main/preload, Hunyuan worker/runtime/checkpoint/dependency/CUDA, JobManager ve WorkerManager değiştirilmedi.

## M04 ve Git kontrolü

`electron/quality-*`, `src/quality-*`, M04 API uygulaması ve `docs/QUALITY_CONTROL.md` değişmedi. M04 kapsamındaki tek diff, istenen Windows test capability handling değişikliğidir; hard-link security assertion korunmuştur.

Başlangıçta var olan değişiklikler korundu. Branch `feature/m04-quality-control`, HEAD aynı kaldı. Başlangıçtaki M00/M06 kullanıcı değişiklikleri halen çalışma ağacında; bu R1 aşamasında `tests/quality-integration.test.ts` değişti ve bu rapor eklendi. Python ortamı/checkpoint'e dokunulmadı. Commit/push yapılmadı.

## Sonraki doğrulama

Normal masaüstü Windows ortamında Electron CLI açılışını; ardından main, BrowserWindow, preload, React, native görsel diyaloğu ve renderer `jobs:create` çağrısını doğrula. Aynı ortamda hard-link capability varsa testin skip yerine `QUALITY_SOURCE_HARDLINK` assertion'ını çalıştırdığını doğrula. Bu koşullar sağlanmadan M06-02-R1 PASS verilemez.
