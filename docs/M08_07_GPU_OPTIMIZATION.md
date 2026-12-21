# M08-07 — GPU Optimization ve Texture Bellek Profili

## Sonuç

**PARTIAL PASS** — CPU texture worker’larındaki dilation ara bellekleri ölçülerek azaltıldı. 2048×2048 deterministik atlas fixture’ında önceki SciPy algoritmasıyla çıktı byte’ları aynı kaldı; örneklenen tepe working set ve süre düştü. Typecheck, tam test paketi ve build geçti. GPU texture yolu zaten kullanılmadığından VRAM optimizasyonu, GPU OOM fallback’i ve gerçek Electron renderer belleği doğrulanmadı. Büyük R4 modelinde güvenli profil alınmadığı için bu ölçekte performans iddiası yoktur.

## Başlangıç Git durumu

- Branch: `feature/m04-quality-control`
- HEAD (başlangıç ve bitiş): `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`
- Başlangıçta M08/M06/M07 çalışmasından çok sayıda dirty ve untracked dosya vardı. Bunlar değiştirilmeden korundu; `tests/quality-integration.test.ts` de başlangıçta değiştirilmişti.
- Başlangıçta RTX 4070: 12,282 MiB toplam, 1,464 MiB kullanım, 10,547 MiB boş. Bu sistem genelidir, texture worker’a ait VRAM sayılmaz.

## Önceki performans tabanı

Aşağıdaki değerler M08-02–04 raporlarındaki küçük deterministik fixture ölçümleridir. Windows worker working set’i toplam süreç belleği olarak 100 ms örnekleme ile ölçülmüştür; atlasın tek başına eklediği bellek değildir. R4 GLB’ye genellenemez.

| İşlem | Çözünürlük | Süre | Tepe working set |
|---|---:|---:|---:|
| UV atlas (xatlas) | 512 | 35 ms | 91.2 MB |
| UV atlas (xatlas) | 1024 | 91 ms | 92.1 MB |
| UV atlas (xatlas) | 2048 | 352 ms | 93.5 MB |
| Base Color bake | 512 | 47 ms | 62,033,920 B |
| Base Color bake | 1024 | 144 ms | 70,881,280 B |
| Base Color bake | 2048 | 560 ms | 188,968,960 B |
| Metallic-Roughness + Normal bake | 512 | 69 ms | 61,636,608 B |
| Metallic-Roughness + Normal bake | 1024 | 266 ms | 121,212,928 B |
| Metallic-Roughness + Normal bake | 2048 | 1,065 ms | 288,096,256 B |

Bu profiller dört yüzlü ya da benzer küçük fixture’lardan gelir. Base Color ve PBR worker ölçümleri JSON/GLB yazımı, PNG encode ve texture embedding dahil bütün worker süresini kapsar; GLB embedding süresi ayrıca ayrıştırılmamıştır. Önceki raporlarda GLTFLoader round-trip için süre/RAM metriği yoktu. Bu görevde round-trip test edildi, ancak zaman ve tepe renderer RAM’i bağımsız olarak örneklenmedi. Dolayısıyla bu aşamalar için yeni performans kazanımı iddia edilmiyor.

## Ölçülen darboğaz ve optimizasyon

Base Color ve PBR worker’ları padding sırasında SciPy’den aynı anda float64 tam boy mesafe atlası, iki kanallı int32 nearest-index atlası ve tam boy dilation maskesi alıyordu. Yeni ortak `dilate_texture` fonksiyonu `distance_transform_edt` çağrısında yalnızca nearest-index alanını ister; piksel eşik kontrolünü satır satır yapar ve sadece o satırın padding maskesini oluşturur. Base Color alpha ve PBR piksel değerleri aynı kaynak texelden kopyalanır.

2048×2048, 11 px padding’li deterministik sparse RGBA fixture, ayrı Python süreçlerinde eski ve yeni algoritmayla ölçüldü:

| Ölçüm | Önce | Sonra | Fark |
|---|---:|---:|---:|
| Örneklenen tepe working set | 177,512,448 B | 109,805,568 B | −67,706,880 B (−38.1%) |
| Dilation süresi | 261 ms | 187 ms | −74 ms (−28.4%) |
| RGBA pixel SHA-256 | `02260f10a9429490c5f66f6b3387b61afe7a4f56aeea0c3138e1358d59ca4ee7` | Aynı | Byte eşit |

Bu tek makine ve sentetik maskede alınmış örnek ölçümdür. Tepe working set örneklemesi 100 ms olduğundan kısa anlık sıçramaları kaçırabilir; kazanım gerçek mesh üzerinde garanti değildir. Teorik olarak 2048’de kaldırılan float64 mesafe atlası yaklaşık 32 MiB, tam boy bool maskesi yaklaşık 4 MiB’dir; ölçülen farkın bunlarla tam eşleşmesi beklenmez, çünkü süreç tahsisleri ve örnekleme de ölçüme dahildir.

UV atlas oluşturma, PNG encode/decode, GLB JSON/binary kopyaları ve Electron texture yaşam döngüsünde bu görevde kanıtlanabilir düşük riskli ikinci bir kazanç ölçülmedi; değiştirilmediler. Hunyuan3D/runtime bağımlılıkları ve `runtime/uv` paketleri değiştirilmedi.

## CPU / GPU ve kaynak yönetimi

- `runtime/uv` texture worker’ları NumPy/SciPy/Pillow ile CPU üzerinde çalışır; CUDA/PyTorch kullanmaz. CPU-only çalışma ve RTX 4070 mevcutken aynı CPU yolu, worker testlerinde doğrulandı. GPU-OOM fallback senaryosu uygulanabilir değil; GPU allocation yolu yoktur.
- GPU kullanımı ölçüm başlangıcında 1,464 MiB, testler sonrasında 1,591 MiB idi. `nvidia-smi` son örneğinde GPU utilization %15’ti. Sürekli örnekleme yapılmadığı ve sistemdeki diğer GPU süreçleri ayrıştırılmadığı için bu fark texture işine bağlanamaz. Bake sırasında VRAM tepe değeri ölçülmüş sayılmaz.
- Texture worker testleri iş iptalini, kontrollü başarısızlığı ve geçici çıktı temizliğini doğruladı. Her görev ayrı Python sürecinde çalıştığından süreç kapandığında worker içi NumPy dizileri serbest kalır. Uzun ömürlü aynı Python sürecinde worker yeniden kullanım/sızıntı testi yapılmadı.
- 512, 1024 ve 2048 çözünürlüklerde Base Color ve PBR worker round-trip testleri geçti. Yeni parity testi eski Euclidean dilation ile bütün RGBA baytlarını her çözünürlükte karşılaştırdı. Geometri/UV/transform ve GLTFLoader round-trip mevcut fixture testlerinde geçti.

## Büyük R4 modelinin güvenli değerlendirmesi

Raporlarda R4 GLB 40,666,068 bayt, yaklaşık 1,129,613 vertex ve 2,259,160 yüz olarak tanımlanıyor. M08-02 xatlas denemesi %30 aşamasında uzun süre ilerlemedi ve durduruldu. Büyük modelde UV unwrap veya bake çalıştırılmadı; bu aşamada sistem RAM/VRAM tepe değeri ölçülmedi.

Önerilen sonraki kontrollü plan:

1. Kaynak R4 GLB’yi salt okunur tutup yalnızca ayrı bir geçici iş dizinine kopyalayın; önce 100k ve 250k yüzlü temsilî GLB’lerde süre/RAM ve iptal kontrolünü doğrulayın.
2. Gerçek R4 UV çalışmasını 512 atlasla başlatın; 250 ms aralıkla worker working set’i, sistem kullanılabilir RAM’i ve `nvidia-smi` değerlerini örnekleyin. GPU kullanılmasa da genel kaynak gözlemi alın.
3. Worker için 8 GiB süreç working-set üst sınırı ve 5 dakika ilerleme olmaması durumunda kontrollü iptal uygulayın; sistem belleği kritik eşiğe yaklaşırsa işi durdurun. Limitleri aşarsa daha yüksek kaynak varsaymak yerine hata raporlayın.
4. İptal/başarısızlıkta sadece işin benzersiz geçici dizinini temizleyin; kaynak GLB hash’ini önce/sonra karşılaştırın. UV tamamlanıp mesh doğrulanmadan bake’e geçmeyin.

Bu plan uygulama/ölçüm değildir; büyük model desteği doğrulanmış değildir.

## Test ve kontrol sonuçları

- `npm run typecheck`: **PASS**
- İlgili UV/Base Color/PBR/persistence ve yeni dilation parity testleri: **PASS**, 5 dosya / 12 test.
- `npm test`: **PASS**, 28 dosyanın 27’si geçti, 197 test geçti ve 4 test atlandı. Atlananlar: gerçek Hunyuan inference entegrasyonu etkinleştirilmedi; Windows ortamındaki hard-link/symlink güvenlik senaryoları `EPERM` nedeniyle çalıştırılamadı. Atlananlar optimizasyon sonucu başarı olarak sayılmadı.
- `npm run build`: **PASS**. Vite büyük bundle (>500 kB) uyarısı verdi; build tamamlandı.
- `git diff --check`: **PASS**. Mevcut satır sonu dönüşüm uyarıları dışında whitespace hatası yok.
- Büyük R4 unwrap/bake: **ÇALIŞTIRILMADI**, önceki xatlas deneyiminin ilerleme sorunu nedeniyle güvenli ölçüm planına bırakıldı.
- GPU VRAM tepe profili: **ÖLÇÜLMEDİ**; texture worker CPU-only ve GPU süreçlerini ayıran sürekli örnekleme yapılmadı.

## Korunan alanlar ve değiştirilen dosyalar

Bu görevde değiştirilen/eklenen dosyalar:

- `scripts/uv-mapping-worker.py` — bellek kontrollü ortak padding/dilation fonksiyonu.
- `scripts/texture-bake-worker.py` — Base Color padding için yeni fonksiyon.
- `scripts/pbr-map-worker.py` — MR/Normal padding için yeni fonksiyon.
- `tests/texture-dilation.test.ts` — 512/1024/2048 byte eşitliği regression testi.
- `docs/M08_07_GPU_OPTIMIZATION.md` — bu rapor.

M04 QC kaynak/API dosyalarına dokunulmadı. `tests/quality-integration.test.ts` başlangıçta dirty durumdaydı ve bu görevde değiştirilmedi. M06/M07, Hunyuan3D, checkpoint ve kaynak GLB’ler değiştirilmedi. Başlangıçta dirty/untracked olan diğer dosyalar korundu. Branch ve HEAD değişmedi; commit/push yapılmadı.

## Bilinen sınırlamalar ve M08-08’e giriş

- Dilation optimizasyonu büyük R4 mesh üzerinde benchmark edilmedi. Worker’ın triangle başına UV raster geçici dizileri, GLB JSON/binary kopyaları ve PNG encode bellek maliyeti devam eder.
- GLB texture embedding ve GLTFLoader turu için bağımsız süre/renderer RAM örneklemesi sonraki perform çalışmasında eklenmeli.
- 3D texture preview ek WebGL renderer açabilir; RTX VRAM etkisi masaüstü uygulamasında ölçülmedi.
- M08-08’e geçmeden önce kontrollü R4 UV benchmark’ı ve Electron üzerinde renderer/texture dispose ile GPU VRAM profili alınması önerilir. CPU fallback mevcut varsayılan olarak korunmalıdır.
