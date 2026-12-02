# M03 — Kalıcı Görev Yöneticisi

## Mimari

Görev yaşam döngüsünü Electron main process içindeki `JobManager` yürütür. `FileJobRepository` kayıtları `app.getPath('userData')/jobs.json` dosyasında atomik yazar. `WorkerManager`, yalnızca main process tarafından seçilmiş Python çalıştırılabilir dosyasını ve doğrulanmış argüman dizisini `shell: false` ile başlatır. React arayüzü `window.meshApi` üzerinden görev ekler, listeler, iptal eder, yeniden dener ve durum olaylarını alır.

Mevcut Hunyuan geometri üretimi ve onaylanmış model için yerel palet dokusu işlemleri görev kuyruğuna bağlanır. Renderer yürütülebilir dosya, betik yolu, çalışma dizini veya ham argüman gönderemez. Eşzamanlılık ana süreçte 1 ile sınırlıdır.

## Veri modeli ve durumlar

Görev kaydı `id`, `type`, `name`, `status`, `progress`, `createdAt`, `startedAt`, `completedAt`, `updatedAt`, mantıksal `projectId`, main process'in atadığı `projectScopeId`, `input`, `result`, `error`, `cancelRequested` ve `workerId` alanlarını taşır. `input` yalnızca görev için gereken proje anlık görüntüsüdür; kaynak dosyalar kopyalanmaz. Dosya yolları kullanıcıya ait olabileceğinden görev kayıtları yerel `userData` klasöründe tutulur.

`projectScopeId`, renderer payload'ından alınmaz ve özetlere eklenmez. Main process sahiplik kaydı, kanonik `.my3d` dosya yolu ile içerik parmak izini eşler: aynı dosya yeniden açıldığında kapsam korunur; başka yola kopya veya Save As yeni kapsam alır. Böylece aynı `projectId` taşıyan kopyalar görev geçmişini paylaşmaz. Kaydedilmemiş yeni projelerin kapsamı yalnızca o oturumda geçerlidir. Eski ve sahipliği doğrulanamayan görevler depoda korunur; listelenmez, yeniden denenemez ve sonuçları açılamaz.

Durumlar `queued`, `running`, `completed`, `failed` ve `cancelled` değerleridir. İlerleme tam sayı olarak 0–100 aralığındadır. Terminal durumdaki işler kendiliğinden çalıştırılmaz. Kullanıcı başarısız/iptal edilmiş bir işi açıkça yeniden deneyebilir.

## Kalıcı depolama, sıra ve kurtarma

JSON deposu aynı klasörde benzersiz geçici dosyaya yazılır, `fsync` edilir ve yeniden adlandırılır. Dosya boyutu, kayıt şeması, dosya türü ve sembolik bağlantı kontrol edilir. Bozuk JSON ve şema dışı kayıtlar içerikleri loglanmadan atlanır. Terminal kayıtlar 30 gün sonra temizlenir; tarihçe 500 kayıtla sınırlandırılır. Aktif görev kuyruğu ayrıca 100 kayıtla sınırlandırılmıştır.

Yeni işler oluşturulma sırasıyla FIFO çalışır. Uygulama açılışında `running` kalan işler `APP_INTERRUPTED` ile başarısız yapılır ve yeniden başlatılmaz. Eski `queued` işler geçmişe yüklenir, ancak kullanıcı “Bekleyen kuyruğu başlat” demeden çalışmaya başlamaz. Açılış sonrası kaynak görsel yetkileri tekrar verilmesi gerektiğinden kullanıcı ilgili projeyi açıp görselleri yeniden seçmelidir.

Uygulama kapanırken çalışan worker iptal edilir ve bekleyen işler JSON deposunda bırakılır. Kapanış, çalışan işlemlerin durması ve son durum yazımı tamamlanana kadar bekler.

## Python worker protokolü

Worker stdout üzerinden satır satır JSON mesajı gönderir. Desteklenen mesajlar:

```json
{"type":"progress","jobId":"<uuid>","progress":45,"message":"Model işleniyor"}
{"type":"completed","jobId":"<uuid>","result":{}}
{"type":"failed","jobId":"<uuid>","error":{"code":"WORKER_ERROR","message":"İşlem başarısız"}}
```

Mesaj türü, görev kimliği, ilerleme aralığı, alan boyutları ve hata kodu doğrulanır. Hatalı JSON, görev kimliği uyuşmazlığı, geçersiz ilerleme, tamamlanma mesajı olmadan çıkış, non-zero exit code, timeout ve iptal ayrı hata kodları üretir. Stdout/stderr içerikleri renderer'a aktarılmaz veya kalıcı göreve yazılmaz; yalnızca çıktı sınırları ve hata kodu loglanır. Kalıcı görev sonuçları ve tekil IPC sonuç aktarımı 1 MiB ile sınırlıdır.

## IPC API ve güvenlik

- `jobs()`: görev özetlerini döndürür; proje girdi anlık görüntüsü ve büyük sonuçlar renderer'a topluca verilmez.
- `jobResult(id)`: yalnızca main process'in etkin proje kapsamındaki tamamlanmış iş için en fazla 1 MiB sonuç döndürür; renderer proje kimliği veya kapsamı gönderemez.
- `createJob(type, project)`: izinli görev türünü, proje şemasını, payload boyutunu ve seçilmiş kaynak yetkilerini doğrular.
- `cancelJob(id)`: bekleyen işi iptal eder veya çalışan worker'a abort sinyali yollar.
- `retryJob(id, project)`: başarısız/iptal edilmiş iş için açık yeniden deneme ister.
- `resumeJobs()`: açılışta geri yüklenmiş bekleyen kuyruğu başlatır.
- `onJobsUpdated(callback)`: durum olaylarını dinler; dönen unsubscribe fonksiyonu listener'ı temizler.

Görev oluşturma ve retry işlemlerinde proje kimliği etkin main-process oturumuyla karşılaştırılır; dosya kapsamı handler tarafından eklenir. Save ve Save As payload'ları da aynı oturum kontrolünden geçer ve renderer'ın eklediği `projectScopeId` alanı atılır. Tüm invoke kanalları ortak IPC sender kontrolünden geçer. `contextBridge` API'si dar kapsamlıdır. `sandbox`, `contextIsolation`, `webSecurity`, `nodeIntegration` ve CSP ayarları değiştirilmemiştir.

## Hata ve kapanış davranışı

Renderer'a worker stderr, dosya içeriği veya yerel traceback gönderilmez. Kullanıcıya kısa görev hata metni ve kodu sunulur; main process günlüğüne yalnızca görev UUID'si ve kod yazılır. İptal child process'i kapatır. Worker timeout sınırları görev türüne göre main process'te belirlenir.

## Test ve geliştirme

`tests/job-manager.test.ts` FIFO/concurrency, ilerleme, tamamlama, hata, iptal, açık retry, yeniden başlatma kurtarması, bozuk kayıt, worker timeout/crash/protokol ve IPC doğrulama sınırlarını mock/yerel Node process ile test eder. Testler GPU veya AI modeli başlatmaz. Electron GUI ve Windows GPU runtime doğrulaması M02-R1'de raporlanan başlangıç hatası nedeniyle ayrıca gerekir.

Geliştirme kontrolleri: `npm run typecheck`, `npm test`, `npm run build`, `git diff --check`.
