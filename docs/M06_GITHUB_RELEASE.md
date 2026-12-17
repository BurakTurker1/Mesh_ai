# M06 GitHub Release

## Release durumu

- Proje: `C:\Mesh\Mesh_ai`
- Branch: `feature/m04-quality-control`
- Başlangıç HEAD: `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`
- M06 ana commit: `eb0d5667187b6c28f032904f2abdd2e9253d5dcc` (`feat: complete M06 3D generation integration`)
- Remote: `https://github.com/BurakTurker1/Mesh_ai.git`
- M06 ana commit push sonucu: başarılı, force kullanılmadı.
- M06 ana commit sonrası remote branch HEAD: `eb0d5667187b6c28f032904f2abdd2e9253d5dcc`.

Başlangıç çalışma ağacında M06 kaynak ve rapor değişikliklerine ek olarak `tests/quality-integration.test.ts` değişikliği ile dört M00 raporu bulunuyordu. M04 testi ve M00 dosyaları bu release commit'ine alınmadı; yerel değişiklik olarak korundu.

## Gönderilen değişiklikler

Ana commit, 35 açıkça seçilmiş dosyayı içerir:

- Hunyuan3D image selection, job/worker lifecycle, kontrollü GLB erişimi ve `.my3d` v2 model varlığı saklama altyapısı.
- Generation ekranı, viewport model yükleme durumu ve ilgili tipler.
- Shape-only runtime kurulum ve checkpoint indirme script'leri.
- M06-01, M06-02, M06-03 raporları ve proje formatı dokümantasyonu.
- Generation, image validation, model erişimi ve proje yaşam döngüsü testleri.
- Güncellenmiş Türkçe README ve `.gitignore`.

Değişen dosyaların tam listesi ana commit içinde incelenebilir. `tests/quality-integration.test.ts` içindeki mevcut kullanıcı değişikliği stage edilmedi. M00 recovery raporları da dahil edilmedi.

## README ve `.gitignore`

README Türkçe olarak M06 kapsamını, doğrulanan Windows 11/RTX 4070 12 GB ortamını, sürüm gereksinimlerini, kurulum/çalıştırma komutlarını, Tencent lisansını, gerçek üretim sınırlarını ve M07'nin henüz uygulanmamış kapsamını açıklar. Son doğrulama raporlarına bağlantılar içerir.

`.gitignore` Python venv/cache/bytecode, `.env` varyantları (örnek şablonlar hariç), model ağırlıkları ve kesilmiş indirmeler için kurallar ekler. Mevcut `runtime/`, `generated/`, `library/`, `node_modules/`, build çıktısı ve log ignore kuralları korunur.

## Büyük ve hassas dosyalar

`runtime/`, Hunyuan3D checkpoint/model ağırlıkları, `generated/` üretim çıktıları ve yerel model/proje verileri commit'e alınmadı. Staged dosyalarda büyük model/checkpoint uzantıları veya kullanıcı `.my3d` örnekleri bulunmadı. `.env`, özel anahtar ve bilinen token/parola kalıpları için yapılan taramada staged değişikliklerde eşleşme çıkmadı. Bu release kapsamında model ağırlıkları Git'e veya Git LFS'e yüklenmedi.

## Test sonuçları

Commit öncesi kontroller:

- `npm run typecheck`: PASS.
- `npm test`: PASS — 16 dosyada 138 geçti, 4 atlandı, 0 başarısız.
- `npm run build`: PASS — Vite büyük chunk için 500 kB uyarısı verdi (824.92 kB); build başarısız olmadı.
- `git diff --check`: PASS. M06 raporlarında bulunan trailing whitespace temizlendi.

Atlanan testler: gerçek GPU Hunyuan integration testi varsayılan olarak opt-in; üç Windows link/symlink güvenlik testi ortam izinleri nedeniyle atlandı. Sonuç, M06-03-R1 tabanıyla aynı: 138 passed, 4 skipped. Bu release sırasında gerçek Windows UI/inference testi yeniden çalıştırılmadı; önceki ölçülebilir UI, inference, GLB, `.my3d` save/reopen ve VRAM kanıtları [M06-03-R1 raporunda](M06_03_R1_FINAL_VERIFICATION.md) bulunur.

## GitHub push ve M04 durumu

Push öncesi `git fetch origin` ile uzak branch'in başlangıç HEAD'iyle aynı (`bbe1a8c...`) olduğu doğrulandı; dal yalnızca yerelde bir commit ilerideydi. `git push -u origin feature/m04-quality-control` başarılı oldu. Push sonrasında `git ls-remote` uzak HEAD'i `eb0d5667187b6c28f032904f2abdd2e9253d5dcc` olarak doğruladı.

M04 Quality Control kaynak/API/test dosyaları ana release commit'inde değiştirilmedi. Çalışma ağacındaki `tests/quality-integration.test.ts` değişikliği kullanıcı değişikliği olduğundan release dışında tutuldu.

## Yayın kararı

**PASS — M06 release commit'i mevcut branch'e push edildi ve remote HEAD doğrulandı.** M06 uygulama ve dokümantasyon değişiklikleri gönderildi; M00 ve önceden var olan M04 test değişikliği yerel çalışma ağacında korunuyor.
