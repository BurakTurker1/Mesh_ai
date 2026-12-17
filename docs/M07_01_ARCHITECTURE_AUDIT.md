# M07-01 — Model Editing & Export Mimari Denetimi

## Görev özeti

- Proje: `C:\Mesh\Mesh_ai`
- İncelenen branch: `feature/m04-quality-control`
- Başlangıç ve bitiş HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a`
- Remote: `origin` → `https://github.com/BurakTurker1/Mesh_ai.git`
- Başlangıç çalışma ağacı: `tests/quality-integration.test.ts` modified; `docs/M00_ENVIRONMENT_RECOVERY.md`, `docs/M00_HUNYUAN_FIRST_GENERATION.md`, `docs/M00_HUNYUAN_RUNTIME.md`, `docs/M00_RECOVERY_AUDIT.md` untracked.
- Kaynak kod, test veya mevcut kullanıcı dosyası değiştirilmedi. Yalnız bu rapor eklendi.

`git status -sb` başlangıçta branch'in `origin/feature/m04-quality-control` ile eşit olduğunu bildirdi. Bu incelemede fetch, branch değiştirme, commit veya push yapılmadı.

## Durum tanımları

- **READY:** Mevcut mimari ilk uygulama adımı için hazır; ürün davranışının kapsamı belirtilmiştir.
- **PARTIAL:** İlgili altyapı var, istenen kullanıcı özelliği/bağlantısı eksik.
- **MISSING:** Bu özellik için uygulama veya veri modeli yok.
- **BLOCKED:** Mevcut sözleşme özelliği doğrudan engelliyor; önce uyumlu şema/protokol genişletmesi gerekiyor.

## 1. Mevcut mimarinin özeti

| Alan | Durum | Kodda görülen davranış |
|---|---|---|
| Three.js sahnesi | PARTIAL | `src/Viewport.tsx` içinde `THREE.Scene`, perspektif kamera, renderer, grid, hemisphere/directional ışık ve placeholder kuruluyor. |
| GLB yükleme | READY | Main process güvenli IPC ile `Uint8Array` döndürüyor; renderer bunu `GLTFLoader.parse` ile yüklüyor. `projectAssetId` varsa arşivdeki SHA-256 kimliği üzerinden `readProjectAsset`, aksi halde `readModel` çağrılıyor. |
| Aktif model / seçim | PARTIAL | `src/App.tsx` generation projesindeki GLB'yi bir viewport'a, seçili kütüphane asset'ini ayrı bir viewport'a veriyor. Fakat Three.js scene graph içinde seçilebilir mesh/node state'i veya seçili düzenleme hedefi yok. |
| Kamera | PARTIAL | `OrbitControls` döndürme, zoom ve varsayılan pan davranışını sağlıyor. Kontrol her viewport effect'inde yeniden oluşturuluyor; edit gizmo etkileşimiyle koordinasyonu yok. |
| Transform gizmo | MISSING | Uygulama kodunda `TransformControls` kullanılmıyor. Three.js 0.180 içindeki `three/examples/jsm/controls/TransformControls.js` mevcut bağımlılık altında bulunuyor; ayrı npm paketi gerekmiyor. |
| Transform UI / undo-redo | MISSING | Konum/dönüş/ölçek alanları, edit komut geçmişi veya undo/redo state'i yok. |
| GLB materyal görüntüleme | PARTIAL | `GLTFLoader` GLB materyallerini sahneye yükler. `applyWire` mesh materyaline `wireframe` ayarı uygular; kullanıcıya dönük materyal düzenleme yok. |
| PBR materyal düzenleme | MISSING | Renk, metalness, roughness için düzenleme state'i ve UI kontrolü yok. |
| `.my3d` kaynak GLB saklama | READY | `.my3d` v2 `generation.archiveAsset` ile GLB'yi `models/<sha256>.glb` içine gömer; boyut ve SHA-256 metadata'sı doğrulanır. v1 projeler okunur ve sonraki save v2 yazar. |
| Düzenleme metadata'sı | BLOCKED | `src/project-core.ts` yeni projede `{version:1, objects:[]}` üretir. `electron/project-management.ts` ve `electron/security.ts` non-empty `sceneData.objects` verisini açıkça reddeder. Bugünkü sceneData alanına edit nesnesi yazılamaz. |
| GLB export | PARTIAL | `project:export` gerçek GLB baytlarını olduğu gibi kaydedebilir. Bu, Three.js sahnesindeki değişiklikleri export etmez; çünkü henüz edit state'i yoktur. Aynı dialogda OBJ de sunulur ve Python `trimesh` ile dönüştürülür. |
| GLTFExporter | PARTIAL | `GLTFExporter` uygulama kodunda import edilmemiştir; kurulu `three@0.180.x` paketinin `examples/jsm/exporters/GLTFExporter.js` modülü ve async `parseAsync` API'si vardır. Entegrasyon ve round-trip doğrulaması yoktur. |

## 2. Viewport, scene graph ve model referansı

`src/Viewport.tsx` tek bir React component içinde scene, camera, renderer, ışık/grid, placeholder, loader, OrbitControls ve render loop'u kurar. Effect bağımlılıkları `[modelPath, projectAssetId, wire]`; wireframe toggling effect'i temizleyip renderer ve kontrolleri yeniden kurar, GLB verilmişse asset'i yeniden okur ve parse eder. Bu basit önizleme için çalışır; edit sırasında object/control referanslarını effect dışı kararlı bir lifecycle ile yönetmek gerekir.

Yüklenen `gltf.scene` `displayed` olarak tutulup doğrudan sahneye ekleniyor. Yüklemeden sonra bounding box merkezi `displayed.position.sub(center)` ile sıfırlanıyor ve `displayed.scale.setScalar(2.4 / diagonal)` ile normalize ediliyor. Bu kod modelin gerçek Three.js root transform'unu değiştirir. M07'de bu otomatik görüntüleme fit'ini kullanıcının düzenlediği/export ettiği transform sanmamak gerekir.

Önerilen sade scene ayrımı:

```text
scene
├── viewport environment (grid, lights, placeholder)
└── modelFrame (yalnız görüntüleme/fit katmanı gerekiyorsa)
    └── editableModelRoot (yüklenen GLB root; kullanıcı dönüşümleri)
```

Gereksiz bir frame varsa tamamen kaçınılmalı; kamera hedefi ve uzaklığı bounding box'a göre ayarlanarak modelin kendi koordinatları korunabilir. GLB exporter'a yalnız `editableModelRoot` verilmeli; grid, ışıklar, placeholder ve TransformControls gizmo dışarı aktarılan modele karışmamalıdır. Model kaynak bytes/ref'i `modelPath` veya `projectAssetId` düzeyinde tutulmalı; render anındaki Object3D instance'ı kalıcı kimlik olarak kullanılmamalıdır.

`src/App.tsx` generation sonucu geldiğinde `setProje` ile `generation`/`batchGenerations` değerini ve `edits` kaydını güncelliyor. `g()` proje alanlarını günceller ve metadata tarihini yeniler. `dirty` hesaplaması `hasUnsavedChanges(proje, savedSnapshot)` üzerinden JSON snapshot karşılaştırmasıdır. Viewport'ta edit gerçekleştiğinde dönüşüm/material state'i typed bir callback ile React proje state'ine aktarılırsa mevcut kaydetme/dirty akışına bağlanabilir.

## 3. Kullanılabilecek mevcut bileşenler ve eksikler

| Bileşen | Durum | Tasarım kararı |
|---|---|---|
| `three`, `GLTFLoader`, `OrbitControls` | READY | Mevcut Three.js instance'ını sürdür; yeni 3B framework ekleme. |
| `TransformControls` | READY | Kurulu Three.js example modülünü kullan; `OrbitControls` ile drag sırasında karşılıklı kilitleme yap. |
| `GLTFExporter` | READY (bağımlılık) / MISSING (ürün entegrasyonu) | Aynı Three.js sürümündeki `parseAsync(root, {binary:true})` ile GLB üret; ayrıca exporter round-trip testi yaz. |
| Model seçim/picking | MISSING | İlk sürüm tek editable GLB root varsayımıyla otomatik seçimi kullanabilir. Birden çok alt mesh için ayrı seçim ağacı bu kapsamda gerekli değil. |
| Transform metadata/type/validation | MISSING | `src/types.ts`, `electron/security.ts`, `electron/project-management.ts` ve proje snapshot testleri genişletilmeli. |
| Generic IPC payload | READY / kısıt | `electron/secure-ipc.ts` tüm kanallarda `assertPayloadSize` uygular; varsayılan `MAX_IPC_BYTES` 2 MiB'dir. Bunu genel olarak yükseltmek büyük GLB belleği ve keyfi payload riskini artırır. |
| Güvenli save dialog ve atomik dosya işlemleri | READY | `electron/main.ts` mevcut `dialog.showSaveDialog`, `assertSafeDestination`, temporary sibling ve `commitTemporarySibling` akışlarını kullanıyor. |

M07 için `package.json` bağımlılık eklemesi gerekmiyor. `three` zaten doğrudan dependency; Three.js example exporter/control modülleri bu pakette mevcut. `GLTFExporter` bazı materyal/texture ve browser image API durumlarında hata verebilir; hedef destek kümesi gerçek export testiyle netleştirilmelidir.

## 4. Önerilen düzenleme ve materyal UI mimarisi

**İlk model düzenleme kapsamı tek GLB modeli ve tek editable root olmalıdır.** Renderer viewport model referansını, seçili root'u ve geçici drag durumunu tutar. Toolbar `translate / rotate / scale` modunu ve world/local alanını seçer. TransformControls drag başladığında OrbitControls geçici kapanır; drag bittiğinde tek edit komutu üretilir. Sayısal alanlar X/Y/Z değerlerini aynı state'e yazar; gizmo ve alanlar aynı dönüşüm nesnesine bağlı kalır.

Kullanıcı dönüşümleri explicit `{position:[x,y,z], rotation:[x,y,z], scale:[x,y,z]}` biçiminde saklanmalı; tüm değerler finite olmalı, scale sıfır/negatif kabul politikasına karar verilmeli ve UI sınırları test edilmeli. İlk sürüm Euler rotation alanları kullanabilir. Her model açılışında varsayılan `Object3D` transform'unu proje override'ı ile kur; kaynak GLB buffer'ını değiştirme.

Materyal UI'si ilk adımda GLB'nin `MeshStandardMaterial` üzerinde mevcut temel renk, metalness ve roughness alanlarını düzenlesin. İlk MVP'de tüm model için tek override seçmek, ayrı mesh/material seçimi ve texture edit'ten daha düşük risklidir. Renderer, `material.clone()` ile düzenlenebilir material instance yaratmalı ve PBR alanlarının sabit/lokal bir alt kümesini expose etmelidir. ShaderMaterial, özel glTF extension, texture paint, UV edit ve texture üretimi kapsam dışıdır.

## 5. `.my3d` kayıt ve geriye dönük uyumluluk

`electron/project-archive.ts` arşivi sınırlar altında okur: archive 128 MiB, tek entry 100 MiB, toplam expanded payload 128 MiB, 256 entry. `electron/project-management.ts::saveProjectFile` current `generation` ve `batchGenerations` GLB'lerini güvenli resolver ile alır, GLB başlığını doğrular, SHA-256 ile `models/<sha>.glb` içine yazar. `readProjectAssetFile` proje metadata'sında tanımlı asset'i ve hash'i doğrular. `electron/main.ts` `project:read-asset` kanalını yalnız açık proje oturumunda kullanır. Bu M06 yolu korunmalı; edit için GLB'yi renderer'a keyfi filesystem path ile açtırma.

Öneri: v2 içinde **opsiyonel, additive `modelEdits` metadata alanı** ekle; `sceneData.version:1` placeholder'ını non-empty yapmak yerine mevcut yasakla uyumlu tut. Örnek kavramsal şema:

```json
{
  "modelEdits": {
    "sourceAssetSha256": "<generation.archiveAsset.sha256>",
    "transform": { "position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1] },
    "materialOverrides": { "baseColor": "#c8d0dc", "metalness": 0.1, "roughness": 0.65 }
  }
}
```

Bu alanı gerçek uygulamada `src/types.ts` içinde typed ve `electron/security.ts` içinde sıkı doğrulanmış hale getir. `sourceAssetSha256` aktif `generation.archiveAsset` ile eşleşmeli; böylece başka model açılınca eski override yanlışlıkla uygulanmaz. Metadata payload mevcut 2 MiB IPC sınırının çok altında tutulmalıdır. v1/v2 eski projelerde alan yoksa varsayılan transform/material kullan; save, v1'i bugünkü gibi v2'ye normalize eder. Mevcut source asset hash/bytes korunur. Format sürümünü değiştirmek gerekmez; ancak yeni writer/reader ve eski proje testleri additive şemanın backward compatibility'sini doğrulamalıdır.

`projectSnapshot` tüm Project'i JSON'a çevirdiği için edit metadata'sı `Project` içine eklendiğinde dirty tracking kendiliğinden değişiklikleri algılayabilir. Her pointer hareketinde `edits` metin dizisine yazma; `edits` audit/not listesi olarak kalabilir, gerçek değer `modelEdits` içinde tutulmalıdır.

## 6. Undo / Redo

İlk sürüm için command stack kullanın; geometry/GLB snapshot kopyalamayın. `TransformCommand` eski/yeni root position, rotation, scale; `MaterialCommand` eski/yeni desteklenen değerleri taşır. Drag sırasında UI geçici state ile güncellenir; `mouseUp` tek command commit eder. Numeric input bir kullanıcı düzenlemesi tamamlandığında tek command oluşturur. Undo/redo stack cursor'ı state değiştirir ve model/project metadata'sını günceller. Kaydetme command history'yi persist etmek zorunda değildir; uygulama kapanınca undo geçmişi sıfırlanabilir. Save sonrasında undo yapılırsa proje dirty olmalıdır.

## 7. GLB dışa aktarma ve güvenlik

Mevcut `electron/main.ts::exportGeneratedModel` model bytes'ını `resolveProjectModelBytes` ile alır, native save dialogı açar, `assertSafeDestination`/temporary sibling üzerinden yazar; GLB'yi olduğu gibi taşır. Bu davranış düzenlenmiş renderer scene'ini export etmez. Mevcut `project:export` IPC `electron/preload.ts` içindeki dar `exportProject(project)` API'siyle çağrılır. `registerSecureIpcHandler` güvenilir sender denetimi ve 2 MiB JSON payload limiti uygular.

Önerilen yeni export akışı:

1. Renderer yalnız GLTFExporter'dan aldığı editable root'un binary GLB `ArrayBuffer` çıktısını üretir; view helper'larını export etmez.
2. Main-process export başlangıç IPC'si trusted sender ve açık proje session'ını doğrular, native `.glb` save dialogını açar ve renderer'a dosya yolu yerine tek kullanımlık opaque export ID döndürür.
3. Büyük buffer tek IPC payload olarak gönderilmez. Renderer `Uint8Array`'i küçük, sıralı ve bounded parçalara (ör. 512 KiB) ayırır. Dedicated chunk handler ID, offset/sequence ve toplam boyutu (mevcut M06 100 MiB GLB limiti içinde) doğrular. Generic 2 MiB IPC sınırı değiştirilmez; JSON/base64 kullanılırsa chunk boyutu serialized veri sınırının altında ayrıca test edilir.
4. Main süreci sadece kendisinin oluşturduğu temporary sibling dosyaya yazar; renderer path veremez. Finish çağrısında beklenen uzunluk, GLB magic/version/declared length ve SHA-256 doğrulanır; dosya flush edilip mevcut atomik commit yardımcılarıyla hedefe alınır. Abort, timeout, pencere kapanışı ve hatada geçici dosya temizlenir; teknik ayrıntı logda, kısa hata UI'de gösterilir.
5. Başarılı kayıttan sonra export edilen byte'lar `GLTFLoader.parse` ile round-trip test edilir; doğrulama tamamlanmadan başarı bildirimi verilmez.

Mevcut `validateGlbBytes` GLB başlık/sınır kontrolleri için yeniden kullanılabilir, ancak tek başına GLTFExporter round-trip parse veya mesh bütünlüğü kanıtı değildir. Export testi GLTFLoader parse, en az bir mesh, vertex/face sayısı >0 ve finite bounds kontrolü yapmalıdır. Ayrıca materyal overrides ve transformların exportta korunması doğrulanmalıdır.

OBJ mevcut `project:export` seçeneğiyle orijinal mesh'i dışa aktarabilir, fakat M07'nin ilk edit/export kapsamı GLB ile sınırlı tutulmalıdır. OBJ materyal/transform round-trip uyumu ayrı iş olabilir.

## 8. Riskler ve teknik kararlar

| Risk | Seviye | Karar / azaltım |
|---|---|---|
| Görüntüleme fit dönüşümünün edit/export transformuna karışması | Yüksek | Kullanıcı root transformu ile kamera framing/fit'i ayır; export yalnız editable root'u alsın. |
| Sahne rebuild'i sırasında Object3D referansının eskimesi | Yüksek | WebGL scene lifecycle ve model-load lifecycle'ı ayır; GLTF parse bitiminde tek yeni model state'i atomikçe bağla, eski kontrolleri dispose et. |
| 2 MiB IPC sınırını yükseltmek veya büyük model baytlarını tek çağrıda göndermek | Yüksek | Global limiti koru; destination/path main'de, bounded chunk transfer ve one-shot ID kullan. |
| Proje override'ının başka kaynak modele uygulanması | Orta | `sourceAssetSha256` üzerinden asset binding ve strict schema validation. |
| GLTFExporter'ın bazı materyal/texture extension'larını kaybetmesi | Orta | İlk MVP'de standart PBR altkümesini destekle; unsupported materyali export öncesi açık hata/uyarı yap ve round-trip testle. |
| Büyük modelde renderer bellek artışı | Orta | Tek model/root, ölçümlü 100 MiB çıktı üst limiti, chunked main-process yazımı; ek GLB kopyalarını kısa ömürlü tut. |
| Undo her drag frame'inde geçmişi şişirir | Düşük | Drag başlangıç/bitiş snapshot'ı tek command; sayı input'u commit anında tek command. |

## 9. Test stratejisi

- `tests/model-access.test.ts` kontrollü GLB erişimi ve gerçek R4 mesh doğrulamasını zaten kapsar; M07 export erişimini bu test protokolünden ayır.
- Three.js `TransformControls`/OrbitControls etkileşiminde translate/rotate/scale axis değerleri ile controls enable/disable testleri ekle.
- Üç eksende numeric edit ve uniform/non-uniform scale; undo, redo ve reset sonrası model root ve Project state eşleşmesini test et.
- Material baseColor, metalness, roughness override; paylaşılmış materyal clone davranışı ve desteklenmeyen materyal uyarısını test et.
- `.my3d` testleri: v1, edit metadata'sı olmayan mevcut v2, yeni edit'li v2 save/reopen, farklı project asset hash'e edit uygulamama, malformed/non-finite/range-exceed edit rejection.
- Export: file dialog cancel; güvenli hedef, overwrite ve hata; export ID tahmini/geçersiz ID, yanlış sıra/offset, oversized chunk/total, yarıda abort cleanup; doğru GLB magic/version/length/SHA; exporter → GLTFLoader round-trip non-empty mesh/finitely bounded vertex data, beklenen transform ve materyal değerleri.
- M04 Quality Control testlerinin dosyaları değiştirilmeden tam paket içinde çalıştığı doğrulanmalı. M06 generation ve `.my3d` temel testleri de aynı anda yeşil kalmalı.

## 10. M07-02 → M07-06 uygulama sırası

1. **M07-02 — Viewport lifecycle ve editable model state:** `src/Viewport.tsx` scene/camera/renderer lifecycle'ını model load state'inden ayır; GLB root'u view helper'lardan ayır; model kimliği/source hash ve typed edit state callback'i tanımla. Kamera framing kullanıcı model transformunu değiştirmesin. Kabul: mevcut GLB preview, wireframe toggle, M06 `model:read`/`readProjectAsset` ve `.my3d` v2 akışı aynı kalır; aktif tek editable root güvenli biçimde seçilir.
2. **M07-03 — Transform controls ve sayısal UI:** TransformControls translate/rotate/scale ve X/Y/Z alanlarını bağla; drag sırasında OrbitControls kilitlensin. Kabul: her eksen değişikliği scene ve UI'de aynı değeri gösterir, scale policy uygulanır, undo/redo en az transform command'lerinde çalışır.
3. **M07-04 — Edit metadata ve `.my3d` persistence:** additive `modelEdits` schema, asset hash binding, validation ve eski v1/v2 compatibility. Kabul: save/close/reopen sonrası aynı transform; source asset GLB hash'i değişmez; mevcut v1 ve v2 fixtures açılır.
4. **M07-05 — Basic PBR material editing:** standard material renk/metalness/roughness controls, cloned material override ve metadata persistence; undo/redo command'leri. Kabul: save/reopen sonrası viewport değerleri korunur; unsupported PBR extension sınırları bildirilir.
5. **M07-06 — Edited GLB export:** GLTFExporter binary export, secure bounded IPC transfer, main save dialog/temp atomic write, round-trip GLTFLoader validation. Kabul: dışa aktarılan GLB'de transform/material değişiklikleri var, GLB parse edilir ve mesh non-empty/finite; cancel/error halinde yarım hedef veya temp dosyası bırakılmaz. OBJ M07-06 kapsamına alınmaz.

## Sonraki adım için kesin kabul kriterleri

M07-02 geliştirmesi başlamadan önce mevcut preview ve generation davranışının regress etmediği gösterilmelidir. M07-02 tamam sayılmak için:

- `src/Viewport.tsx` renderer lifecycle'ı sadece `wire` toggle değişti diye komple yeniden kurmamalı.
- Editable model root açık bir referans olmalı; placeholder/grid/lights/gizmo ile export hedefi karışmamalı.
- Kamera fit'i modelin kalıcı transformunu sessizce değiştirmemeli.
- Yalnız mevcut güvenli `readModel` ve `readProjectAsset` API'leri kullanılarak R4 GLB yüklenmeli.
- Generation viewport ve library viewport temel görüntüleme/wireframe davranışını korumalı.
- M04 QC dosyaları/testleri ve M06 worker/proje formatı davranışı değiştirilmemeli.
- Typecheck, tam test paketi ve build geçmeli; ilgili M04/M06 test sayısı veya skip koşulları sessizce zayıflatılmamalı.

## Kontrol edilen kaynaklar

- `src/Viewport.tsx` — sahne, loader, wireframe, OrbitControls ve root normalization.
- `src/App.tsx` — generation/library viewport kullanımı, project state, save/dirty state, export action.
- `src/types.ts`, `src/project-core.ts` — Project ve `.my3d` metadata tipleri/snapshot.
- `electron/main.ts` — safe model bytes, project save, export save dialog, IPC registration.
- `electron/preload.ts`, `electron/secure-ipc.ts`, `electron/security.ts` — renderer API, trusted sender/payload limit ve GLB validation.
- `electron/project-management.ts`, `electron/project-archive.ts`, `docs/project-format.md` — v1/v2 schema, GLB archive embedding/read integrity/limits.
- `package.json`, `package-lock.json`, `node_modules/three/examples/jsm/controls/TransformControls.js`, `node_modules/three/examples/jsm/exporters/GLTFExporter.js` — mevcut Three.js bağımlılığı ve örnek modüller.
- `tests/model-access.test.ts`, `tests/project-management.test.ts`, `tests/quality-integration.test.ts` — GLB, project archive ve M04 koruma test örnekleri.

## Doğrulama ve dosya durumu

Bu görev yalnızca mimari inceleme ve raporlamadır; test/build çalıştırılmadı. `git status` başlangıç/bitiş karşılaştırmasında aynı mevcut kullanıcı değişiklikleri ve bu yeni rapor görüldü. Kaynak kod, M04 Quality Control ve M06 generation/storage dosyaları değiştirilmedi. Branch ve HEAD başlangıçla aynı kaldı.
