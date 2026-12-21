# M07-04 — Undo / Redo ve Düzenleme Geçmişi

## Sonuç

**PARTIAL PASS.** Transform geçmişi, kısayollar, `.my3d` metadata round-trip’i, TypeScript, testler ve build otomatik olarak doğrulandı. Native masaüstü üzerinde gerçek model ile buton/gizmo etkileşimi bu görevde elle doğrulanmadı; UI gözlemleri ve saf state testleri bu kontrolün yerine geçirilmedi.

## Başlangıç Git durumu

- Proje: `C:\Mesh\Mesh_ai`
- Başlangıç branch: `feature/m04-quality-control`
- Başlangıç HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a`
- Başlangıçta modified: `src/App.tsx`, `src/Viewport.tsx`, `src/styles.css`, `tests/quality-integration.test.ts`.
- Başlangıçta untracked: M00/M07 önceki raporları ile `src/model-scene.ts` ve `tests/model-scene.test.ts`.

Başlangıçtaki kullanıcı değişiklikleri korunmuştur. Branch değiştirilmedi; reset, clean, checkout, commit veya push yapılmadı.

## Mimari ve davranış

### Transform geçmişi

Yeni `src/transform-history.ts`, Three.js sahne nesnesinden bağımsız, yalnızca `{position, rotation, scale}` snapshot’ları tutan saf bir `TransformHistory` sınıfıdır. Varsayılan geçmiş sınırı 100 işlemdir. `commit` aynı transformu tekrar kaydetmez; yeni değişiklik redo kuyruğunu temizler. `undo`, `redo` ve model değişiminde `reset` mevcut transform snapshot’ını döndürür.

Gizmo sürüklemesinde başlangıç snapshot’ı `mouseDown` anında alınır, aradaki `objectChange` olayları yalnız UI’yi canlı günceller ve tek geçmiş kaydı `mouseUp` anında yapılır. Sayısal alanlar ve Reset de aynı `TransformHistory` örneğine commit eder. Undo/Redo butonları ile kısayollar aynı fonksiyonları çağırır. Kamera ve `OrbitControls` snapshot’ı geçmiş sınıfına hiç verilmediğinden kamera hareketleri model geçmişine girmez. Farklı proje/model kimliği yüklendiğinde geçmiş temizlenir. Aynı proje/modelin diske kaydıyla arşiv asset ID’si değişse bile mevcut viewport/history korunur.

Kısayollar `Ctrl+Z` ve `Ctrl+Y`’dir. Input, textarea, select ve contenteditable hedeflerinde çalışmaz; Shift/Alt/Meta kombinasyonları da bu handler tarafından ele alınmaz. Bu davranış saf yardımcı fonksiyon üzerinden test edilmiştir.

### `.my3d` ve GLB güvenliği

`.my3d` sürümü 2 olarak kalmıştır. `Project` modeline opsiyonel `modelEdit: { source, transform }` alanı eklendi. `source`, o proje içindeki generation/texture GLB path’lerinden biriyle eşleşir; `electron/security.ts::validateProject` transform vektörlerini finite ve `model-scene` sınırlarıyla uyumlu doğrular, ayrıca metadata’nın başka bir proje modeline bağlanmasını reddeder.

Mevcut `projectSnapshot` JSON yaklaşımı bu alanı otomatik olarak dirty state’e katar. `electron/project-management.ts`’in mevcut `.my3d` v2 kaydet/aç akışı additive alanı taşır; mevcut resolver, archive hash ve GLB baytları aynı kalır. Renderer düzenlenmiş GLB’yi kaynak dosyanın üzerine yazmaz. Model düzenlemesi renderer’dan `App` proje state’ine bildirilir ve mevcut save API’sine gider. V1 projede alan yoksa varsayılan transform kullanılır; mevcut legacy normalization ve sonraki v2 kaydı korunur.

Gelen transform, ana model kaynağı ile eşleşmek zorundadır. Yeni generation veya texture sonucu geldiğinde önceki modelin override’ı silinir; eski transform yeni modele taşınmaz. IPC payload boyutu limiti veya preload yetkileri genişletilmemiştir.

## Değiştirilen ve oluşturulan dosyalar

Bu görevde düzenlenen dosyalar:

- `src/Viewport.tsx` — history entegrasyonu, gizmo tek-işlem kaydı, butonlar, kısayollar ve model/proje kimliğine göre reset/restore.
- `src/model-scene.ts` — `EditableTransform` tipini ortak proje transform tipine bağlama.
- `src/types.ts` — `ModelTransform`, `ModelEdit` ve opsiyonel `Project.modelEdit`.
- `src/App.tsx` — transform değişikliklerini Project state’ine bağlama; yeni generation/texture sonucunda eski override’ı temizleme.
- `electron/security.ts` — transform metadata’sı ve model kaynağı eşleşmesi doğrulaması.
- `tests/project-management.test.ts` — GLB korunurken v2 transform save/open ve geçersiz kaynak bağı testi.
- `tests/transform-history.test.ts` — yeni geçmiş ve shortcut testleri.

Yeni dosyalar:

- `src/transform-history.ts`
- `tests/transform-history.test.ts`
- `docs/M07_04_UNDO_REDO.md`

`src/App.tsx`, `src/Viewport.tsx`, `src/model-scene.ts` ve `tests/quality-integration.test.ts` görevden önce zaten kullanıcı değişikliği içeriyordu; mevcut içerik korunarak üzerine dar kapsamlı M07-04 ekleri işlendi.

## Testler ve doğrulama

- `npm run typecheck`: PASS, exit 0.
- Hedefli `npx vitest run tests/transform-history.test.ts tests/model-scene.test.ts tests/project-management.test.ts`: PASS, 33/33.
- Son tam `npm test`: PASS, **163 geçti / 2 atlandı / 0 başarısız** (18 test dosyası; 17 dosya geçti, Hunyuan integration dosyası opt-in olduğu için atlandı).
- `npm run build`: PASS, exit 0. Vite ana JS chunk’ı 500 kB uyarı sınırının üzerinde; build başarılı.
- `git diff --check`: PASS, exit 0. Git, mevcut `Viewport.tsx`/`styles.css` için LF→CRLF bilgilendirme uyarısı verdi.

Atlanan testler:

1. `tests/hunyuan-generation.integration.test.ts`: gerçek GPU inference entegrasyon testi opt-in olduğu için varsayılan tam pakette atlandı.
2. `tests/quality-integration.test.ts` — “rejects a symlink source when the Windows filesystem permits creating one”: Windows symlink oluşturma izin/ortam koşulu sağlanmadığı için testin kendi koşullu atlama yolu çalıştı.

`tests/quality-integration.test.ts` içindeki hard-link source reddetme testi bu koşuda geçti. M04 testi silinmedi, değiştirilmedi veya koşulsuz skip yapılmadı. `model-scene.test.ts`’te NaN geometri için Three.js stderr uyarısı beklenen invalid-geometri senaryosundan çıktı; test geçti. M06 model-access ve `.my3d` project-management gerçek GLB testi tam pakette geçti.

Yeni history testleri Position/Rotation/Scale undo-redo, çok adımlı sıra, aynı değer noop, undo sonrası redo temizleme, boş yığın, sınır aşımı, kamera bağımsızlığı, model değişimi ve metin alanlarında shortcut engellemesini kapsar. Proje yönetimi testi v2 dosyasına model transformunu kaydedip açar, arşivlenmiş GLB baytlarının değişmediğini doğrular ve modelle eşleşmeyen metadata’yı reddeder.

## Masaüstünde elle doğrulanması gerekenler

Bu görevde gerçek model üzerinde UI düğmelerine basma, `TransformControls` gizmosunu sürükleme ve kısayol tuşlarını native Electron penceresinde deneme yapılmadı. Üretim renderer’ında aşağıdakiler tamamlanmalıdır:

- Model yüklüyken Geri Al/Yinele’nin enabled durumunun değişmesi; butonların pozisyon/dönüş/ölçek değişimini geri alıp yinelemesi.
- Gizmo sürüklemesinin tek undo adımı olması.
- Sayısal alan ile Ctrl+Z/Ctrl+Y’nin aynı state’i kullanması; alan odaklı yazarken global shortcut’ın devreye girmemesi.
- Düzenlenmiş projeyi kaydet/açınca transformun GLB üzerinde tekrar uygulanması ve kaynak GLB’nin değişmediğinin doğrulanması.
- Yeni modele geçince eski undo/redo yığınının boşalması; kamera orbit/zoom’un geçmişi değiştirmemesi.

## Bilinen sınırlamalar

- Undo geçmişi uygulama oturumu belleğindedir; yalnızca en son model transformu projeye yazılır. Geçmişin kendisi yeniden açılışta yüklenmez.
- Sayısal alanın her geçerli `onChange` güncellemesi ayrı bir işlem olarak kaydedilir. Girdi sırasında tek bir undo’da çok karakteri birleştirme/coalescing bu kapsamda eklenmedi.
- Transform snapshot’ı GLB içeriğini değil uygulamanın `EditableModelRoot` değerlerini temsil eder. Dışa aktarma henüz bu M07-04 kapsamına dahil değildir.
- Saf geçmiş ve save/open mantığı otomatik doğrulandı; gerçek Electron/WebGL etkileşim testi yapılmadı.

## Son Git durumu

- Branch: `feature/m04-quality-control` (değişmedi).
- HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a` (değişmedi).
- Başlangıç kullanıcı değişiklikleri ve untracked dosyaları korunmuştur. Commit/push yoktur.

**Karar: PARTIAL PASS** — otomatik history, proje round-trip, typecheck, tam test ve build kontrolleri başarılı; native masaüstü gizmo/kısayol akışı elle doğrulamaya kalmıştır.
