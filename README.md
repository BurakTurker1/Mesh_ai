# Mesh AI

> Sürüm kapsamı, güvenlik ve bilinen sınırlamalar için [Değişiklik Günlüğü](CHANGELOG.md) dosyasına bakın.

Windows üzerinde çalışan, fotoğraflardan yerel 3B varlık üretimi için masaüstü stüdyosu.

Mesh AI üretimi iki aşamaya ayırır: önce dokusuz geometri üretilir ve onaylanır; doku işlemi daha sonra uygun UV/PBR motoruyla uygulanır. Kaynak fotoğrafı rastgele bir şeklin üzerine kaplamaz.

## Özellikler

- Hunyuan3D ile fotoğraftan dokusuz GLB geometri üretimi
- Tek görsel ve toplu üretim modları
- Nesne odağı için kırpma alanı
- Three.js ile gerçek GLB mesh önizlemesi ve tel kafes görünümü
- Geometri kalite kontrolü, GLB/OBJ dışa aktarma ve `.my3d` proje kapsayıcısı
- Yerel varlık kütüphanesi: modeli kalıcı olarak kaydeder ve tekrar görüntüler
- Tamamen Türkçe arayüz, yerel öncelikli çalışma

## Üretim akışı

1. Fotoğraf ekleyin ve hedef nesneyi kırpın.
2. **Tek görsel** modunda bir model; **Toplu üretim** modunda her fotoğraf için ayrı model üretin.
3. Dokusuz mesh'i önizlemede inceleyip onaylayın.
4. Modeli kütüphaneye ekleyin veya GLB/OBJ olarak dışa aktarın.

> Tek fotoğrafta görünmeyen yüzeyler tahmin edilir. İnsan için baştan ayağa tek kişi, sade arka plan ve doğru kırpma en iyi sonucu verir.

## Gereksinimler

- Windows 10/11
- NVIDIA CUDA uyumlu GPU (test edilen: RTX 4070, 12 GB VRAM)
- Python 3.10
- Node.js 20+

## Çalıştırma

```powershell
npm install
npm run dev
```

```powershell
npm run typecheck
npm test
npm run build
```

## Git ve yerel modeller

`runtime/`, `engines/`, `generated/`, `library/` ve yerel yedekler Git'e gönderilmez. İlk üretimde model ağırlıkları yerel önbelleğe indirilir.

## Doku durumu

Bu sürüm, hatalı fotoğraf projeksiyonunu engellemek için UV/PBR motoru hazır değilse doku düğmesini devre dışı tutar. Geometri üretimi doku üretiminden bağımsızdır.

## Lisans notu

Hunyuan3D kaynak kodu ve ağırlıkları Tencent lisans koşullarına tabidir. Ticari kullanımdan önce bu koşulları inceleyin.
