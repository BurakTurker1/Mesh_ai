# Güvenlik modeli

## Electron penceresi

Renderer penceresinde `contextIsolation`, `sandbox` ve `webSecurity` etkindir; Node entegrasyonu ve güvensiz içerik çalıştırma kapalıdır. Üretimde CSP yalnızca yerel dosya uygulamasına izin verir. Geliştirme CSP'si ayrıca Vite için `127.0.0.1:5173` ve WebSocket bağlantısını sınırlar. Uygulama dışı gezinme, yeni pencere ve webview istekleri engellenir.

## IPC

Preload yalnızca `window.meshApi` içindeki uygulama işlemlerini sunar; `ipcRenderer`, dosya sistemi veya kanal adı seçme yetkisi renderer'a verilmez. Ana süreç her istekte ana frame ve beklenen uygulama URL'sini doğrular. Proje verisi biçim, enum, sayısal aralık ve 2 MB IPC boyutu bakımından doğrulanır.

## Proje kaynaklarının yetkilendirilmesi

Görsel yolları `.my3d` dosyasında kaynak başvurusu olarak saklanabilir, fakat projeyi açmak bu dosyalara erişim yetkisi vermez. Görseli üretimde kullanmak için kullanıcının dosyayı veya klasörü uygulamanın işletim sistemi seçicisinden seçmesi gerekir. Eksik dosya, erişim reddi ve henüz seçilmemiş kaynak ayrı hata mesajlarıyla bildirilir. Proje içindeki bir yol hiçbir zaman sessizce yetkilendirilmez.

## Dosya erişimi

Görseller, işletim sistemi dosya seçicisiyle seçilir. Kaynak imzası desteklenen yaygın biçimlerde dosya başlığıyla kontrol edilir; RAW biçimleri bu genel başlık kontrolünün istisnasıdır. Üretim GLB'si yalnızca uygulamanın `generated` klasöründen, önizleme modeli yalnızca uygulamanın `library` klasöründen okunur. Gerçek yollar çözülür; klasör dışına çıkan yollar ve depolama kökündeki sembolik bağlantılar reddedilir. GLB önizlemesi tek dosya tanıtıcısı üzerinden okunur, dosya boyutu `fstat` ile sınırlandırılır ve başlık/sürüm/beyan edilen uzunluk aynı okunan baytlar üzerinde doğrulanır.

Proje açma, seçilen `.my3d` dosyasını tek dosya tanıtıcısından en çok 20 MB olarak okur; arşiv hiçbir zaman diske çıkarılmaz. ZIP64, çok diskli ve şifreli arşivler desteklenmez. Arşiv kütüphanesine geçmeden önce merkez ve yerel başlıklar karşılaştırılır; en çok 256 girdi, tek girdi için 5 MB, toplam açılmış veri için 8 MB ve sıkıştırma oranı için 100:1 sınırı uygulanır. Mutlak, sürücü belirten, nokta/nokta-nokta bileşenli yollar; yinelenen/eşdeğer adlar; sembolik bağlantı ve Windows reparse-point girdileri reddedilir. Yalnızca kök `project.json` kullanılır. `adm-zip` 0.6.1'in gerçek açılmış veri sınırı ve CRC kontrolü de uygulanır. Proje JSON'u sonra IPC proje şemasına göre ayrıca doğrulanır.

Proje ve model dışa aktarma hedefleri yerel kaydetme iletişim kutusundan alınır; yalnızca `.my3d`, `.glb` ve `.obj` hedefleri kabul edilir. Mevcut hedefler için yerel üzerine yazma onayı açıktır. Yazım aynı hedef klasörde rastgele ve özel izinli geçici dosyaya yapılır; hedef yeniden doğrulandıktan sonra rename ile yerleştirilir. Kütüphane model kopyası yeni dosyada `wx` ile oluşturulur.

## Alt süreçler

Python ve PowerShell çağrıları `execFile` ile sabit yürütülebilir dosya yolları ve doğrulanan argüman dizileri üzerinden başlatılır; kullanıcı metni komut satırı koduna eklenmez. Argüman sayısı 32, tek argüman uzunluğu 32 KB ve toplam argüman boyutu 128 KB ile sınırlıdır. Python yolu uygulama klasörünün içinde ve normal `.exe` dosyası olmalıdır. İşlemler için çalışma klasörü ve zaman aşımı belirlenmiştir. PowerShell komutları donanım bilgisi almak için sabit metinlerdir.

## Hata ve günlük kaydı

Renderer'a dosya sistemi hatalarının tam yolu veya çağrı yığını gönderilmez. IPC günlüğü kanal ve hata kodunu içerir; dosya içeriği ve kaynak yolu yazılmaz. Arşiv, model ve IPC girdileri boyut sınırlarına tabidir.

## Kalan sınırlamalar

- Uygulamanın geliştirme sunucusu yerel `127.0.0.1:5173` adresinde çalıştığından, geliştirme oturumunda aynı origin'e erişebilen yerel bir süreç Vite içeriğini etkileyebilir. Üretim CSP'si geliştirme istisnalarını içermez.
- Arşiv ve GLB okumaları tek açık tanıtıcıdan yapılır ve boyut/zaman damgası değişiklikleri kontrol edilir. Windows'ta Node.js tüm reparse-point durumlarında `O_NOFOLLOW` garantisi sunmadığından, dosya seçimi ile açma arasındaki eşzamanlı yerel dosya değiştirme yarışı tümüyle ortadan kaldırılamaz. Dışa aktarmada geçici dosya ve rename kullanılır; hedefin son kontrolü ile rename arasında platformlar arası atomik “yalnızca aynı hedefse değiştir” işlemi yoktur. Bu nedenle yerel, aynı kullanıcı yetkisine sahip saldırganlara karşı tam yarış koruması iddia edilmez.
- `raw` görsellerin biçim doğrulaması uzantı ve dosya türü kontrolüyle sınırlıdır; içerik çözümleme Python görüntü kütüphanesine bırakılır.
- Python paketleri ve motor işçi betikleri yerel kurulumdur. İmzalı dağıtım, paket bütünlüğü ve model kaynağı doğrulaması ayrı dağıtım güvenliği çalışması gerektirir.

## Bağımlılıklar

`adm-zip` 0.5.18, proje açma akışında bellek tüketimi açıklarına sahipti; uyumlu 0.6.1 sürümüne yükseltildi ve uygulama düzeyinde arşiv ön denetimi eklendi. 2026-12-02 tarihli `npm audit` bu sürüm için advisory bildirmedi. Arşiv çıkarma hiç yapılmadığı için çıkarma izinleri ve çıkarma-hedefi bağlantı advisories bu akışta kullanılmıyor.

2026-12-02 tarihli, Electron yükseltmesinden önce alınan tam `npm audit` anlık görüntüsü **12 paket advisory'si** bildirdi: 1 Low, 1 Moderate, 6 High, 4 Critical. Bildirilen paketler `@vitest/mocker`, `concurrently`, `electron`, `esbuild`, `extract-zip`, `follow-redirects`, `joi`, `shell-quote`, `source-map-js`, `tinypool`, `vite` ve `vitest` idi. Critical sonuçlar `concurrently`/`shell-quote` ile `vitest`/`tinypool` test-geliştirme araç zincirindeydi. O tarihteki `npm audit --omit=dev` çıktısı sıfır advisory gösterdi; bu uygulamanın Electron riskini dışarıda bıraktı. Bu audit çıktısı yükseltme öncesi kayıttır, mevcut bağımlılık ağacının durumu değildir.

M01-R3 kapsamında `package.json` ve lockfile Electron'u `45.6.0` sürümüne yükseltti. Bu sürüm için güncel advisory durumu bu belgede doğrulanmamıştır; yayın öncesinde güncel `npm audit` çalıştırılmalıdır. Windows sandbox/preload IPC, CSP, dosya seçicileri, WebGL/Three.js ve gerçek uygulama başlangıç-kapanış akışı runtime ortamında ayrıca doğrulanmalıdır.

Vite ve esbuild yerel geliştirme/build araçlarıdır. Vitest, concurrently ve bunların alt bağımlılıkları geliştirme/test komutlarında kullanılır. Paket üretim runtime'ında bu araçlar yoktur; ancak geliştirici makinesi ve CI için advisories olarak kalırlar.

## Güvenlik testlerinin kapsamı

Vitest testleri ZIP arşiv sınırlarını, traversal/absolute/drive yollarını, yinelenen girdileri, sembolik bağlantı/reparse özniteliklerini, sıkıştırma oranını, beyan edilen sıfır boyutlu decompression bomb durumunu, kaynak yetki kaydını, IPC sender URL/frame karar yardımcısını, dosya hedefi ve GLB doğrulayıcılarını kapsar. Uygulama gerçek IPC event'leri, BrowserWindow olayları/CSP başlıkları veya eşzamanlı Windows TOCTOU yarışı için Electron entegrasyon testi içermez. Junction testi platform izin vermezse atlanır; bu çalıştırmada atlandı.
