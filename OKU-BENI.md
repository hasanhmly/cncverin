# Sünger Kesim ve Plaka CNC Günlüğü (Cloudflare sürümü)

Aynı site, Cloudflare Workers üzerinde çalışır. Kayıtlar Cloudflare D1 veritabanında tutulur.

## Kurulum (bir kez)

1. **Cloudflare hesabı:** dash.cloudflare.com adresinden ücretsiz hesap aç.
2. **Veritabanı:** Sol menüde **Storage & databases → D1 SQL database → Create database**. Adı `kesim` olsun. Oluşunca sayfada görünen **Database ID** değerini kopyala.
3. **Kimliği yaz:** GitHub'da bu projenin `wrangler.jsonc` dosyasını aç, kalem simgesine bas. `BURAYA-D1-KIMLIGINI-YAZ` yazısını kopyaladığın ID ile değiştir, **Commit changes**'e bas.
4. **GitHub deposu:** Bu zip'in içindekileri (`public`, `src`, `wrangler.jsonc`, `package.json`) bir GitHub deposunun **ana dizinine** yükle. Klasörün kendisi değil, içindekiler yüklenmeli.
5. **Siteyi bağla:** Cloudflare'de **Workers & Pages → Create application → Import a repository**. GitHub'ı bağla, depoyu seç. Proje adı `sungerveri` olsun (wrangler.jsonc'deki ad ile aynı olmalı). Build command boş kalsın, deploy command `npx wrangler deploy` olsun. **Save and Deploy**'a bas.
6. **Şifreler:** Deploy bitince Worker'ı aç, **Settings → Variables and secrets → Add**:
   - `KULLANICILAR` = `hasan:SIFREN:yonetici` (birden fazla kişi için virgülle ayır). Türü **Secret** olsun.
   - `TOKEN_SECRET` = en az 32 karakterlik rastgele bir yazı. Türü **Secret** olsun.
   - İstersen `SUNGER_KODU` ve `PLAKA_KODU` = ekran giriş kodları.
   Kaydedince Worker kendiliğinden yenilenir.
7. Adresin `https://sungerveri.HESAP-ADIN.workers.dev` olur. Sünger ekranı `/sunger`, plaka ekranı `/plaka`.

## Güncelleme

GitHub'da dosyayı değiştirip Commit'le. Cloudflare kendiliğinden yeniden yayınlar.

## Notlar

- Netlify'daki eski kayıtlar bu siteye taşınmaz, kayıtlar boş başlar.
- Sunucu mantığı `src/api.mjs` dosyasındadır, ekranlar `public/app.html` içindedir.
