# M07-05 — Materyal Düzenleme

## Sonuç

**PARTIAL PASS** — PBR materyal düzenleme, ortak undo/redo, `.my3d` v2 kalıcılığı, typecheck, otomatik testler ve build doğrulandı. Gerçek Electron masaüstü üzerinde elle doğrulama bu görevde yapılmadı. M07-04 raporunda belirtilen masaüstü Undo/Redo doğrulaması da hâlâ açık; otomatik testler bunun yerine geçmez.

## Git durumu

- Başlangıç branch: `feature/m04-quality-control`
- Başlangıç HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a`
- Başlangıç çalışma ağacında M07-05 öncesinden gelen değişiklikler ve untracked rapor/kaynak/test dosyaları vardı. Özellikle `tests/quality-integration.test.ts` başlangıçta zaten değiştirilmişti.
- Bitiş branch ve HEAD başlangıçla aynı kaldı; commit veya push yapılmadı.
- Bu aşamada oluşturulan yeni dosyalar: `src/model-materials.ts`, `tests/model-materials.test.ts`, `docs/M07_05_MATERIAL_EDITING.md`. Diğer değişiklikler önceden kirli olan dosyalardaki M07-05 eklemeleridir; önceki kullanıcı değişiklikleri korunmuştur.

## Mimari kararlar ve davranış

- Mevcut Three.js/GLTFLoader sahnesi kullanılır; ayrı render altyapısı eklenmedi.
- `src/model-materials.ts`, sahne mesh’lerini dolaşıp materyal nesnesine göre benzersiz liste oluşturur. Aynı materyali paylaşan mesh’ler tek satır/ayar kümesi kullanır ve etkilenen mesh sayısı gösterilir. Materyali olmayan mesh’ler sayılır.
- `MeshStandardMaterial` ve `MeshPhysicalMaterial` düzenlenebilir. Diğer Three.js materyal türleri listelenir ancak salt okunur tutulur; eksik materyal ve desteklenmeyen tür hata vermeden açıklanır.
- Base Color, materyal adı, roughness, metalness ve opacity düzenlenir. Renk altı haneli hex; sayılar sonlu ve 0–1 aralığında doğrulanır. Roughness/metalness/opacity HTML arayüzü ve model yardımcıları üzerinden sınırlandırılır. Opacity 1’in altına indiğinde `transparent=true`, `depthWrite=false`; 1’e dönünce kaynağın varsayılan render bayrakları geri yüklenir.
- Düzenleme GLB’den yüklenmiş çalışma zamanı Three.js materyalini değiştirir; özgün GLB baytları yerinde yazılmaz.
- `src/transform-history.ts` mevcut sınıfı ortak, sınırı 100 olan eylem yığınına genişletir. Transform ve materyal eylemleri tek sıralı geçmişte tutulur; aynı değere yeni kayıt yapılmaz, yeni işlem redo kolunu temizler. Kamera hareketleri bu geçmişe bağlanmamıştır. Model yükleme/değişiminde geçmiş ve materyal seçimi sıfırlanır.
- Materyal seçimi transform seçimini/TransformControls davranışını değiştirmez. Panelde her benzersiz materyal seçilebilir; paylaşılan materyalde yapılan değişiklik onu kullanan tüm mesh’lere yansır.

## Proje kaydı ve uyumluluk

- Materyal override’ları mevcut `.my3d` v2 `modelEdit` metadata alanındaki isteğe bağlı `materials` listesinde saklanır. Her kayıt materyal kimliği, ad, renk, roughness, metalness ve opacity taşır.
- `electron/security.ts` metadata doğrulamasına malzeme sayısı, benzersiz kimlik, ad uzunluğu, renk biçimi ve PBR aralıkları için kontroller eklendi. M06 güvenli model IPC/GLB erişimi değiştirilmedi.
- Model tekrar açıldığında aynı kaynak GLB’den materyal envanteri çıkarılıp geçerli override’lar uygulanır. GLB arşiv varlığı ayrı kalır; test özgün GLB baytlarının değişmediğini doğrular.
- `materials` isteğe bağlı olduğundan eski v1/v2 belgelerinde bulunması gerekmez. Mevcut V1 ve eski proje testleri tam pakette geçti.

## Değiştirilen dosyalar

- `src/Viewport.tsx` — materyal envanteri/seçimi, düzenleme paneli, viewport güncellemesi ve ortak geçmiş eylemleri.
- `src/model-materials.ts` — yeni materyal envanteri, doğrulama, uygulama ve geri yükleme yardımcıları.
- `src/transform-history.ts` — transform ve materyal için birleşik, sınırlı geçmiş.
- `src/types.ts` — materyal override ve `ModelEdit.materials` tipleri.
- `electron/security.ts` — model materyal metadata doğrulaması.
- `src/App.tsx` — model düzenleme callback bağlantısı.
- `src/styles.css` — materyal paneli stilleri.
- `tests/model-materials.test.ts` — yeni yardımcı testleri.
- `tests/transform-history.test.ts` — birleşik geçmiş eylemi testleri.
- `tests/project-management.test.ts` — v2 materyal override kalıcılığı ve özgün GLB baytı kontrolü.
- `docs/M07_05_MATERIAL_EDITING.md` — bu rapor.

M04 QC uygulama/API/test mantığında M07-05 değişikliği yapılmadı. `tests/quality-integration.test.ts` zaten başlangıçta kirliydi ve bu iş kapsamında düzenlenmedi.

## Test ve kontrol sonuçları

- `npm run typecheck`: geçti.
- İlgili testler (`model-materials`, `transform-history`, `model-scene`, `project-management`): 4 dosya, 42 test geçti.
- `npm test`: 18 dosya geçti, 1 dosya atlandı; 169 test geçti, 4 test atlandı.
- Atlananlar: 2 ortam koşullu test; M04 hard-link senaryosu Windows ortamında `EPERM` ile hard-link oluşturulamadığından atlandı; ayrıca projede opt-in/koşullu testler vardır. Hard-link testinin kodu değiştirilmedi veya koşulsuz skip yapılmadı.
- `npm run build`: geçti. Vite büyük chunk (500 kB üstü) uyarısı verdi; build başarısını etkilemedi.
- `git diff --check`: geçti. Git yalnızca mevcut `src/Viewport.tsx` ve `src/styles.css` için LF/CRLF dönüşüm uyarısı verdi.
- CUDA/Hunyuan inference bu materyal düzenleme aşamasının testi değildir ve çalıştırılmadı.

## Bilinen sınırlamalar ve masaüstü doğrulaması

- Bu rapor otomatik doğrulama sonuçlarını kapsar; Electron penceresinde materyal seçme, görsel değişiklik, Undo/Redo, kaydetme ve yeniden açma elle denenmedi.
- M07-04 raporundaki gerçek masaüstü Undo/Redo doğrulaması açık kalmıştır. Bu rapor onu tamamlanmış saymaz.
- Material ID’leri GLB sahne dolaşımındaki benzersiz materyal nesnesi sırasından türetilir. Aynı GLB/source için kararlıdır; GLB’nin harici olarak yeniden düzenlenmesi veya aynı içeriğin farklı sahne sırasıyla sunulması materyal kimliklerini değiştirebilir.
- Şeffaf render davranışı Three.js `transparent` ve `depthWrite` temel ayarlarıyla ele alınır; gelişmiş sıralama, alpha mode ve transmission düzenlemesi kapsam dışıdır.
- Gerçek masaüstünde sonraki doğrulama: Standard/Physical materyal seçimi ve paylaşılan mesh sayısı; renk/roughness/metalness/opacity değişiminin viewport’a yansıması; Ctrl+Z/Ctrl+Y ve butonlarla karma transform/materyal geçmişi; `.my3d` kaydetme, uygulamayı kapatıp açma ve override’ların geri gelmesi; eski projelerin yüklenmesi.

## Son kabul değerlendirmesi

Otomatik kapsamda materyal düzenleme ve kalıcılık hazırdır. Gerçek UI ve M07-04 masaüstü doğrulaması yapılmadığından genel sonuç **PARTIAL PASS** olarak bırakılmıştır.
