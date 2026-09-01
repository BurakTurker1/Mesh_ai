# Geometri ve doku ayrımı

Varsayılan geometri motoru Hunyuan3D Shape'tir. İlk aşama yalnızca kapalı 3B mesh üretir; kaynak fotoğrafı UV olarak projekte etmez. Kullanıcı modeli onayladığında ayrı doku motoru mesh üzerinde UV/PBR atlası üretir.

RTX 4070 12 GB için geometri işçisi Hunyuan3D-2mini Turbo kullanılır. Hunyuan Paint PBR, resmi gereksinimlerine göre geometri+doku için yaklaşık 16 GB VRAM ister; bu nedenle 12 GB cihazda doku motoru yanlış sonuç üretecek şekilde zorlanmaz. Daha fazla VRAM ya da uygun bir ayrı doku motoru sağlanana dek UV düğmesi bu durumu açıkça bildirir.
