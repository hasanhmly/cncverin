import crypto from "node:crypto";
import { VARSAYILAN } from "./varsayilan.mjs";

let ENV = {};

/* Cloudflare D1 üzerinde basit anahtar-değer deposu (Netlify Blobs yerine). */
function d1Store(db) {
  let hazir;
  const init = () => hazir || (hazir = db.prepare("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)").run());
  return {
    async get(k) {
      await init();
      const r = await db.prepare("SELECT v FROM kv WHERE k = ?").bind(k).first();
      return r ? JSON.parse(r.v) : null;
    },
    async setJSON(k, v) {
      await init();
      await db.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, JSON.stringify(v)).run();
    },
    async delete(k) {
      await init();
      await db.prepare("DELETE FROM kv WHERE k = ?").bind(k).run();
    },
    /* [alt, ust] aralığındaki tüm kayıtları tek sorguda getirir */
    async aralik(alt, ust) {
      await init();
      const r = await db.prepare("SELECT k, v FROM kv WHERE k >= ? AND k <= ? ORDER BY k").bind(alt, ust).all();
      return (r.results || []).map((x) => ({ key: x.k, value: JSON.parse(x.v) }));
    },
  };
}

const json = (d, s = 200) =>
  new Response(JSON.stringify(d), {
    status: s,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/* ---------- Kullanıcılar (Netlify ortam değişkeni) ----------
   KULLANICILAR="Ahmet:1111:operator,Mehmet:2222:operator,Mudur:9999:yonetici"
   Şifrede ":" ve "," kullanma. Rol yazılmazsa operator sayılır. */
/* Roller: yonetici (her yer), operator (kayıt + raporlar), kesim / SungerKesim (yalnızca kayıt + bu haftanın listesi, fiyat yok) */
function rolAdi(r) {
  const x = String(r || "").toLowerCase();
  if (x === "yonetici" || x === "mudur") return "yonetici";
  if (x === "kesim" || x === "sungerkesim") return "kesim";
  return "operator";
}
function kullanicilar() {
  return (ENV.KULLANICILAR || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [ad, sifre, rol] = s.split(":").map((x) => (x || "").trim());
      return { ad, sifre, rol: rolAdi(rol) };
    })
    .filter((u) => u.ad && u.sifre);
}

const SECRET = () => ENV.TOKEN_SECRET || "";
const imza = (body) => crypto.createHmac("sha256", SECRET()).update(body).digest("base64url");

function tokenYap(p) {
  const body = Buffer.from(JSON.stringify(p)).toString("base64url");
  return body + "." + imza(body);
}
function tokenDogrula(t) {
  if (!t || !SECRET()) return null;
  const [body, sig] = t.split(".");
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(imza(body));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}
function sifreEsit(u, girilen) {
  const ozet = (v) => crypto.createHash("sha256").update(String(v)).digest();
  return crypto.timingSafeEqual(ozet(girilen), ozet(u.sifre));
}

const TARIH = /^\d{4}-\d{2}-\d{2}$/;
const bugunTR = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" });
const pozitif = (v) => typeof v === "number" && isFinite(v) && v > 0;
const metin = (v, n) => String(v ?? "").trim().slice(0, n);

async function ayarOku(store) {
  const a = await store.get("ayar", { type: "json" });
  return a || { sungerler: VARSAYILAN, urunler: [] };
}

export async function isle(req, env) {
  ENV = env;
  const url = new URL(req.url);
  const yol = url.pathname.replace(/^\/api/, "").replace(/\/+$/, "");
  const store = d1Store(env.DB);

  try {
    /* --- giriş --- */
    if (yol === "/giris" && req.method === "POST") {
      if (!SECRET()) return json({ hata: "Sunucu ayarı eksik: Netlify'da TOKEN_SECRET değişkeni tanımlı değil." }, 500);
      const b = await req.json().catch(() => ({}));
      /* Şifresiz giriş: kısıtlı "kesim" rolü. Kapatmak için Netlify'da ACIK_GIRIS=kapali yaz. */
      if (b.acik) {
        if (String(ENV.ACIK_GIRIS || "").toLowerCase() === "kapali") return json({ hata: "Şifresiz giriş kapalı." }, 403);
        const exp = Date.now() + 30 * 24 * 3600 * 1000;
        const bolum = b.bolum === "plaka" ? "plaka" : "sunger";
        /* Ekran kodu: SUNGER_KODU / PLAKA_KODU tanımlıysa o ekrana girmek için kod gerekir. */
        const beklenen = String(ENV[bolum === "plaka" ? "PLAKA_KODU" : "SUNGER_KODU"] || "").trim();
        if (beklenen && !sifreEsit({ sifre: beklenen }, String(b.kod || "").trim())) {
          await new Promise((r) => setTimeout(r, 500));
          return json({ hata: b.kod ? "Kod yanlış." : "Bu ekran için giriş kodu gerekli.", kodGerekli: true }, 401);
        }
        return json({ token: tokenYap({ ad: "Kesim", rol: "kesim", acik: true, bolum, exp }), ad: "Kesim", rol: "kesim", acik: true, bolum });
      }
      const u = kullanicilar().find((x) => x.ad.toLowerCase() === String(b.ad || "").trim().toLowerCase());
      if (!u || !sifreEsit(u, b.sifre || "")) {
        await new Promise((r) => setTimeout(r, 500));
        return json({ hata: "Kullanıcı adı ya da şifre yanlış." }, 401);
      }
      const exp = Date.now() + 14 * 24 * 3600 * 1000;
      return json({ token: tokenYap({ ad: u.ad, rol: u.rol, exp }), ad: u.ad, rol: u.rol });
    }

    /* --- bundan sonrası oturum ister --- */
    const kisi = tokenDogrula((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
    if (!kisi) return json({ hata: "Oturum süresi doldu, yeniden giriş yap." }, 401);

    if (yol === "/ben" && req.method === "GET") return json({ ad: kisi.ad, rol: kisi.rol, acik: !!kisi.acik, bolum: kisi.bolum || null });

    /* --- ayarlar --- */
    if (yol === "/ayar" && req.method === "GET") {
      const a = await ayarOku(store);
      if (kisi.rol === "kesim") {
        a.sungerler = (a.sungerler || []).map(({ blokFiyat, m3Fiyat, ...geri }) => geri);
      }
      return json(a);
    }
    if (yol === "/ayar" && req.method === "PUT") {
      if (kisi.rol !== "yonetici") return json({ hata: "Bu işlem için yönetici olmalısın." }, 403);
      const b = await req.json().catch(() => ({}));
      const sungerler = (Array.isArray(b.sungerler) ? b.sungerler : []).slice(0, 500).map((s) => ({
        kod: metin(s.kod, 80),
        dansite: pozitif(s.dansite) ? s.dansite : null,
        en: pozitif(s.en) ? s.en : null,
        boy: pozitif(s.boy) ? s.boy : null,
        yuk: pozitif(s.yuk) ? s.yuk : null,
        blokFiyat: pozitif(s.blokFiyat) ? s.blokFiyat : null,
        m3Fiyat: pozitif(s.m3Fiyat) ? s.m3Fiyat : null,
      })).filter((s) => s.kod);
      const urunler = (Array.isArray(b.urunler) ? b.urunler : []).slice(0, 2000).map((x) => metin(x, 60)).filter(Boolean);
      const plakaUrunler = (Array.isArray(b.plakaUrunler) ? b.plakaUrunler : []).slice(0, 2000).map((x) => metin(x, 60)).filter(Boolean);
      await store.setJSON("ayar", { sungerler, urunler, plakaUrunler, guncelleme: Date.now() });
      return json({ ok: true });
    }

    /* --- kayıtlar: okuma --- */
    if (yol === "/kayitlar" && req.method === "GET") {
      const bas = url.searchParams.get("bas") || "";
      const bit = url.searchParams.get("bit") || "";
      if (!TARIH.test(bas) || !TARIH.test(bit) || bas > bit) return json({ hata: "Tarih aralığı geçersiz." }, 400);
      if ((Date.parse(bit) - Date.parse(bas)) / 864e5 > 62) return json({ hata: "Aralık en çok 62 gün olabilir." }, 400);
      if (kisi.rol === "kesim") {
        const sinir = new Date(Date.now() - 8 * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" });
        if ((Date.parse(bit) - Date.parse(bas)) / 864e5 > 7 || bas < sinir) {
          return json({ hata: "Bu hesap yalnızca son bir haftanın kayıtlarını görebilir." }, 403);
        }
      }

      const satirlar = await store.aralik("k/" + bas, "k/" + bit + "\uffff");
      const kayitlar = satirlar.map((x) => ({ ...x.value, _id: x.key.slice(2) }));
      if (kisi.rol === "kesim") kayitlar.forEach((k) => { delete k.m3Fiyat; delete k.deger; });
      /* Şifresiz ekranlar yalnızca kendi bölümlerinin kayıtlarını görür. */
      const gorunen = kisi.bolum ? kayitlar.filter((k) => (k.bolum === "plaka" ? "plaka" : "sunger") === kisi.bolum) : kayitlar;
      return json({ kayitlar: gorunen });
    }

    /* --- kayıt ekleme --- */
    const duzMatch = req.method === "PUT" ? yol.match(/^\/kayit\/(\d{4}-\d{2}-\d{2}_[a-f0-9]{10})$/) : null;
    if ((yol === "/kayit" && req.method === "POST") || duzMatch) {
      let duzenle = null, eskiKayit = null;
      if (duzMatch) {
        if (kisi.rol !== "yonetici") return json({ hata: "Düzenleme için yönetici olmalısın." }, 403);
        duzenle = duzMatch[1];
        eskiKayit = await store.get("k/" + duzenle, { type: "json" });
        if (!eskiKayit) return json({ hata: "Kayıt bulunamadı." }, 404);
      }
      const yaz = async (r) => {
        const id = duzenle && duzenle.slice(0, 10) === r.tarih ? duzenle : r.tarih + "_" + crypto.randomBytes(5).toString("hex");
        if (duzenle) {
          r.olusturma = eskiKayit.olusturma || r.olusturma;
          r.kaydeden = eskiKayit.kaydeden || r.kaydeden;
          r.duzenleyen = kisi.ad;
          r.duzenleme = Date.now();
        }
        await store.setJSON("k/" + id, r);
        if (duzenle && id !== duzenle) await store.delete("k/" + duzenle);
        return json({ ok: true, id });
      };
      const b = await req.json().catch(() => ({}));
      if (duzenle && (b.bolum === "plaka") !== (eskiKayit.bolum === "plaka")) return json({ hata: "Kayıt başka bir bölüme taşınamaz." }, 400);
      if (kisi.bolum && (b.bolum === "plaka" ? "plaka" : "sunger") !== kisi.bolum) {
        return json({ hata: "Bu ekran yalnızca " + (kisi.bolum === "plaka" ? "plaka CNC" : "sünger kesim") + " kaydı girebilir." }, 403);
      }

      /* --- Plaka CNC (Raptor / KDT) kaydı: MDF ve kontra --- */
      if (b.bolum === "plaka") {
        const p = {
          bolum: "plaka",
          tur: "plaka",
          tarih: String(b.tarih || ""),
          makine: b.makine === "KDT" ? "KDT" : b.makine === "Raptor" ? "Raptor" : "",
          malzeme: b.malzeme === "Kontra" ? "Kontra" : b.malzeme === "MDF" ? "MDF" : "",
          urunKodu: metin(b.urunKodu, 60),
          adet: Math.round(Number(b.adet)),
          plaka: Number(b.plaka),
        };
        const eksik = [];
        if (!TARIH.test(p.tarih)) eksik.push("tarih");
        if (!p.makine) eksik.push("makine");
        if (!p.malzeme) eksik.push("malzeme");
        if (!p.urunKodu) eksik.push("ürün");
        if (!(p.adet >= 1)) eksik.push("ürün adedi");
        if (!pozitif(p.plaka) || p.plaka > 1000) eksik.push("plaka sayısı");
        if (b.plakaKalinlik != null && b.plakaKalinlik !== "") {
          const k = Number(b.plakaKalinlik);
          if (!pozitif(k) || k > 200) eksik.push("kalınlık"); else p.plakaKalinlik = k;
        }
        if ((b.plakaEn != null && b.plakaEn !== "") || (b.plakaBoy != null && b.plakaBoy !== "")) {
          const e = Number(b.plakaEn), bo = Number(b.plakaBoy);
          if (!pozitif(e) || !pozitif(bo) || e > 1000 || bo > 1000) eksik.push("plaka eni ve boyu");
          else { p.plakaEn = e; p.plakaBoy = bo; }
        }
        if (b.sure != null && b.sure !== "") {
          const sr = Number(b.sure);
          if (!pozitif(sr)) eksik.push("süre"); else p.sure = Math.round(sr);
        }
        if (eksik.length) return json({ hata: "Eksik ya da hatalı alan: " + eksik.join(", ") }, 400);
        p.operator = metin(b.operator, 60) || kisi.ad;
        p.kaydeden = kisi.ad;
        p.olusturma = Date.now();
        return await yaz(p);
      }

      if (b.tur === "blok") {
        const r = {
          tarih: String(b.tarih || ""),
          tur: "blok",
          sungerKodu: metin(b.sungerKodu, 80),
          dansite: Number(b.dansite),
          en: Number(b.en),
          boy: Number(b.boy),
          yuk: Number(b.yuk),
          blokAdet: Math.round(Number(b.blokAdet)),
        };
        const hatalar = [];
        if (!TARIH.test(r.tarih)) hatalar.push("tarih");
        if (!r.sungerKodu) hatalar.push("sünger kodu");
        if (!pozitif(r.dansite)) hatalar.push("dansite");
        if (![r.en, r.boy, r.yuk].every(pozitif)) hatalar.push("blok ölçüsü");
        if (!(r.blokAdet >= 1)) hatalar.push("blok adedi");
        const ham = Array.isArray(b.satirlar) ? b.satirlar : [];
        if (ham.length < 1 || ham.length > 20) hatalar.push("çıktı satırları");
        const satirlar = [];
        for (const x of ham.slice(0, 20)) {
          const adet = Math.round(Number(x && x.adet)), sure = Number(x && x.sure);
          if (!(adet >= 1) || !pozitif(sure)) { hatalar.push("satır adet/süre"); continue; }
          if (x.tur === "cnc") {
            const urunKodu = metin(x.urunKodu, 60);
            if (!urunKodu) { hatalar.push("satır ürün kodu"); continue; }
            satirlar.push({ tur: "cnc", urunKodu, adet, sure });
          } else if (x.tur === "dilim") {
            const kalinlik = Number(x.kalinlik), dEn = Number(x.dEn), dBoy = Number(x.dBoy);
            const yon = ["yuk", "en", "boy"].includes(x.yon) ? x.yon : "yuk";
            if (!pozitif(kalinlik) || !pozitif(dEn) || !pozitif(dBoy)) { hatalar.push("satır dilim ölçüsü"); continue; }
            const hacim = Math.round(((dEn * dBoy * (kalinlik / 10)) / 1e6) * adet * 1e4) / 1e4;
            satirlar.push({ tur: "dilim", kalinlik, adet, sure, yon, dEn, dBoy, hacim });
          } else hatalar.push("satır türü");
        }
        r.m3 = Math.round(((r.en * r.boy * r.yuk) / 1e6) * r.blokAdet * 1e4) / 1e4;
        const dilimHacim = satirlar.filter((q) => q.tur === "dilim").reduce((a, q) => a + q.hacim, 0);
        if (dilimHacim > r.m3 * 1.02) hatalar.push("dilim hacmi blok hacmini aşıyor");
        if (hatalar.length) return json({ hata: "Eksik ya da hatalı alan: " + [...new Set(hatalar)].join(", ") }, 400);
        r.satirlar = satirlar;
        r.sure = satirlar.reduce((a, q) => a + q.sure, 0);
        const ayar = await ayarOku(store);
        const sg = (ayar.sungerler || []).find((q) => String(q.kod).toLowerCase() === r.sungerKodu.toLowerCase());
        r.m3Fiyat = sg && sg.m3Fiyat ? sg.m3Fiyat : 0;
        r.deger = Math.round(r.m3 * r.m3Fiyat * 100) / 100;
        r.operator = metin(b.operator, 60) || kisi.ad;
        r.kaydeden = kisi.ad;
        r.olusturma = Date.now();
        return await yaz(r);
      }

      const tur = b.tur === "dilim" ? "dilim" : b.tur === "cnc" ? "cnc" : "";
      const r = {
        tarih: String(b.tarih || ""),
        tur,
        sungerKodu: metin(b.sungerKodu, 80),
        dansite: Number(b.dansite),
        en: Number(b.en),
        boy: Number(b.boy),
        yuk: Number(b.yuk),
        blokAdet: Math.round(Number(b.blokAdet)),
        sure: Number(b.sure),
        adet: Math.round(Number(b.adet)),
      };
      const hatalar = [];
      if (!TARIH.test(r.tarih)) hatalar.push("tarih");
      if (!tur) hatalar.push("kesim türü");
      if (!r.sungerKodu) hatalar.push("sünger kodu");
      if (!pozitif(r.dansite)) hatalar.push("dansite");
      if (![r.en, r.boy, r.yuk].every(pozitif)) hatalar.push("blok ölçüsü");
      if (!(r.blokAdet >= 1)) hatalar.push("blok adedi");
      if (!pozitif(r.sure)) hatalar.push("süre");
      if (!(r.adet >= 1)) hatalar.push("adet");
      if (tur === "cnc") {
        r.urunKodu = metin(b.urunKodu, 60);
        if (!r.urunKodu) hatalar.push("ürün kodu");
      }
      if (tur === "dilim") {
        r.kalinlik = Number(b.kalinlik);
        if (!pozitif(r.kalinlik)) hatalar.push("kalınlık");
      }
      if (hatalar.length) return json({ hata: "Eksik ya da hatalı alan: " + hatalar.join(", ") }, 400);

      r.m3 = Math.round(((r.en * r.boy * r.yuk) / 1e6) * r.blokAdet * 1e4) / 1e4;
      const ayar = await ayarOku(store);
      const sg = (ayar.sungerler || []).find((s) => String(s.kod).toLowerCase() === r.sungerKodu.toLowerCase());
      r.m3Fiyat = sg && sg.m3Fiyat ? sg.m3Fiyat : 0;
      r.deger = Math.round(r.m3 * r.m3Fiyat * 100) / 100;
      r.operator = metin(b.operator, 60) || kisi.ad;
      r.kaydeden = kisi.ad;
      r.olusturma = Date.now();

      return await yaz(r);
    }

    /* --- kayıt silme --- */
    if (yol.startsWith("/kayit/") && req.method === "DELETE") {
      const id = decodeURIComponent(yol.slice(7));
      if (!/^\d{4}-\d{2}-\d{2}_[a-f0-9]{10}$/.test(id)) return json({ hata: "Geçersiz kayıt." }, 400);
      if (kisi.rol !== "yonetici" && id.slice(0, 10) !== bugunTR()) {
        return json({ hata: "Yalnızca bugünkü kayıtları silebilirsin." }, 403);
      }
      if (kisi.rol === "kesim") {
        const kayit = await store.get("k/" + id, { type: "json" });
        if (!kayit || kayit.kaydeden !== kisi.ad) return json({ hata: "Yalnızca kendi kayıtlarını silebilirsin." }, 403);
        if (kisi.bolum && (kayit.bolum === "plaka" ? "plaka" : "sunger") !== kisi.bolum) return json({ hata: "Bu kayıt başka bir ekrana ait." }, 403);
      }
      await store.delete("k/" + id);
      return json({ ok: true });
    }

    return json({ hata: "Bulunamadı." }, 404);
  } catch (e) {
    console.error(e);
    return json({ hata: "Sunucu hatası." }, 500);
  }
}
