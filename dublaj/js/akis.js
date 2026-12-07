// Sesten dublaj akışı: döküm → dolgu kesme → bloklar → (çeviri) → seslendirme → yerleştirme → birebir süre.
// Masaüstü StudioFlow'daki "Araçlar › Sesten dublaja" ile aynı sıra ve kurallar.
import { zamanAsimi, zamanAsimiMi, geminiHatasi, hizmetIstegi } from "../../js/ag.js";
import { hesaplarla, hesapVar } from "../../js/hesap.js";
import { seslendirDayanikli } from "../../js/gemini.js";
import { dinle } from "../../js/hizalama.js";
import { kesimNoktalari, dinlemeYeterli, metinAgirligi } from "./kesim.js";
import { gecisleriYumusat } from "./gecis.js";
import { tempoDegistir } from "../../js/tempo.js";
import { dok } from "./dokum.js";
import {
  dolgulariAyikla, sesliBosluklar, bloklariKur, pencereler, kelimeButcesi, kisaButce, yerlestir, kisaltilacaklar, sesParcalari,
  kenarKirp, CEVIRI_SISTEM, ceviriIstegi, ceviriParcalari, karistir, srtYaz, SON_BLOK_AZAMI_HIZ,
} from "./bloklar.js";

const KOK = "https://generativelanguage.googleapis.com/v1beta";
const METIN_MODELLERI = ["gemini-flash-latest", "gemini-3.6-flash", "gemini-flash-lite-latest"];
const CEVIRI_GRUBU = 15;

// Oturum önbelleği: aynı dosya ve aynı metin yeniden basıldığında kota harcanmaz.
const dokumOnbellek = new Map();
const sesOnbellek = new Map();

// Gemini yoğun saatlerde bütün modellerde 503 ("high demand") verebiliyor: turlar arasında bekleyip yeniden denenir.
const YOGUN_BEKLEMELERI = [0, 10, 20, 40, 60];
const YOGUN = /high demand|overloaded|unavailable|try again later/i;

async function geminiMetin(anahtar, sistem, kullanici, bildir, iptal) {
  let son = "";
  for (const [tur, bekle] of YOGUN_BEKLEMELERI.entries()) {
    if (bekle) {
      bildir?.(`Gemini yoğun; ${bekle} sn bekleyip yeniden deneniyor (${tur}/${YOGUN_BEKLEMELERI.length - 1})…`);
      for (let g = 0; g < bekle * 2; g++) {
        if (iptal?.()) throw new Error("Durduruldu.");
        await new Promise((coz) => setTimeout(coz, 500));
      }
    }
    for (const model of METIN_MODELLERI) {
      const yol = `/models/${model}:generateContent`;
      let yanit;
      try {
        yanit = await hizmetIstegi(anahtar, "/gemini/v1beta" + yol, { adres: KOK + yol, basliklar: { "x-goog-api-key": String(anahtar).trim() } }, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: zamanAsimi(90_000),
          body: JSON.stringify({ systemInstruction: { parts: [{ text: sistem }] }, contents: [{ parts: [{ text: kullanici }] }],
                                 generationConfig: { temperature: 0.4, responseMimeType: "application/json" } }),
        });
      } catch (hata) {
        if (/^Kasa: /.test(hata.message)) throw hata;
        if (zamanAsimiMi(hata)) { son = `${model}: yanıt vermedi`; continue; }
        throw new Error("Gemini'ye bağlanılamadı (internet bağlantısını denetle).");
      }
      const veri = await yanit.json().catch(() => null);
      if (yanit.ok) {
        const metin = (veri?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
        if (metin.trim()) return metin;
        son = `${model}: boş yanıt`;
        continue;
      }
      const mesaj = veri?.error?.message || "";
      if (yanit.status === 404 || yanit.status >= 500 || YOGUN.test(mesaj)) { son = `${model}: ${mesaj || yanit.status}`; continue; }
      throw geminiHatasi(yanit.status, veri);
    }
  }
  throw new Error("Gemini şu an çok yoğun, çeviri yapılamadı; birkaç dakika sonra yeniden bas (döküm hazır, tekrar yapılmaz). " + son);
}

/** Blokları gruplar hâlinde, bütçeleriyle çevirir; eksik gelen bloklar yeniden istenir. */
async function cevir(bloklar, butceler, dilAdi, bildir, iptal) {
  const sonuc = [];
  for (let bas = 0; bas < bloklar.length; bas += CEVIRI_GRUBU) {
    const grup = bloklar.slice(bas, bas + CEVIRI_GRUBU), butce = butceler.slice(bas, bas + CEVIRI_GRUBU);
    const bulunan = {};
    for (let deneme = 0; deneme < 4 && Object.keys(bulunan).length < grup.length; deneme++) {
      const eksik = grup.map((_, i) => i).filter((i) => !(i in bulunan));
      bildir?.(`Çevriliyor: ${bas + 1}–${bas + grup.length}. bloklar…`);
      let parcalar;
      try {
        const cevap = await hesaplarla("gemini", (d) => geminiMetin(d.gemini_key, CEVIRI_SISTEM,
          ceviriIstegi(eksik.map((i) => grup[i]), eksik.map((i) => butce[i]), dilAdi), bildir, iptal), { bildir, iptal });
        parcalar = ceviriParcalari(cevap, eksik.length);
      } catch (hata) {
        if (!/JSON/.test(hata.message)) throw hata;
        continue;
      }
      for (const [yerel, metin] of Object.entries(parcalar)) bulunan[eksik[yerel]] = metin;
    }
    if (Object.keys(bulunan).length < grup.length) throw new Error(`${bas + 1}–${bas + grup.length}. bloklar çevrilemedi.`);
    sonuc.push(...grup.map((_, i) => bulunan[i]));
  }
  return sonuc;
}

async function seslendir(metin, secenek, bildir, iptal) {
  const anahtar = JSON.stringify([metin, secenek.model, secenek.ses, secenek.dil, secenek.stil]);
  if (!sesOnbellek.has(anahtar)) {
    sesOnbellek.set(anahtar, await hesaplarla("gemini", (d) => seslendirDayanikli({ anahtar: d.gemini_key, metin, ...secenek }), { bildir, iptal }));
  }
  return sesOnbellek.get(anahtar);
}

/**
 * Tek okumayı blok sınırlarından keser (masaüstündeki gibi): okuma whisper ile dinlenir, kelimeler metinle
 * eşlenir, sınır en sessiz noktaya oturur. Whisper yoksa ya da yanlış duyduysa sınırlar gerçek duraklamalara
 * (bütün sınırlar birlikte, dinamik programlama) oturtulur. Her bloğun kenar sessizliği kırpılır.
 */
async function okumayiBol(okuma, metinler, dil, notlar, bildir, iptal) {
  const { pcm, hiz } = okuma;
  if (metinler.length === 1) return [kenarKirp(pcm, hiz)];
  let kelimeler = [];
  if (hesapVar("cloudflare")) {
    try {
      bildir?.("Okuma dinleniyor (blok sınırları bulunuyor)…");
      kelimeler = await hesaplarla("cloudflare", (d) => dinle({ hesap: { token: d.cf_token, hesap: d.cf_account_id }, pcm, hiz, dil, iptal }), { bildir, iptal });
      if (!dinlemeYeterli(metinler, kelimeler)) {
        kelimeler = [];
        notlar.add("whisper bir okumayı eksik duydu; o okumanın sınırları duraklamalardan bulundu");
      }
    } catch (hata) {
      notlar.add("whisper kullanılamadı (" + String(hata.message).slice(0, 80) + "); sınırlar duraklamalardan bulundu");
    }
  } else {
    notlar.add("Cloudflare hesabı yok: blok sınırları duraklamalardan bulundu (whisper ile daha isabetli)");
  }
  const kesimler = kesimNoktalari(metinler, kelimeler, pcm, hiz);
  const sinirlar = [0, ...kesimler.map((t) => Math.round(t * hiz)), pcm.length];
  return metinler.map((_, i) => kenarKirp(pcm.slice(sinirlar[i], Math.max(sinirlar[i] + 1, sinirlar[i + 1])), hiz));
}

/**
 * Ana akış. `kaynak`: ArrayBuffer (ses ya da video). Döner: sonuç nesnesi (bkz. sonda).
 * `secenek`: { kaynakDil, hedefDil, dilAdi, model, ses, stil }.
 */
export async function sestenDublaj({ kaynakPcm, kaynakHiz, hedefSure, dosyaKimligi, secenek, bildir, iptal }) {
  const notlar = new Set();
  // Hedef süre: dosyanın oynatıcıda görünen süresi (video için görüntünün süresi); okunamazsa çözülen sesin süresi.
  const toplam = hedefSure > 0 ? hedefSure : kaynakPcm.length / kaynakHiz;

  // 1) Döküm (kelime zamanlı, dolgular dahil)
  const dokumAnahtari = dosyaKimligi + "|" + secenek.kaynakDil;
  if (!dokumOnbellek.has(dokumAnahtari)) dokumOnbellek.set(dokumAnahtari, await dok({ pcm: kaynakPcm, hiz: kaynakHiz, dil: secenek.kaynakDil, bildir, iptal }));
  const ham = dokumOnbellek.get(dokumAnahtari);
  if (!ham.length) throw new Error("Dosyada konuşma bulunamadı (döküm boş).");

  // 2) Dolgular ve bloklar
  const { kelimeler, dolgular: yazilan } = dolgulariAyikla(ham);
  // Gemini'nin yazmadığı "ııı"lar: kelimeler arasındaki sesli boşluklar.
  const sesten = sesliBosluklar(kelimeler, kaynakPcm, kaynakHiz);
  const dolgular = [...yazilan, ...sesten].sort((x, y) => x[0] - y[0]);
  const bloklar = bloklariKur(kelimeler, dolgular);
  bildir?.(`Döküm tamam: ${kelimeler.length} kelime · dökümde yazan dolgu: ${yazilan.length} · sesten bulunan dolgu: ${sesten.length} · ${bloklar.length} blok.`);

  // 3) Çeviri (dil farklıysa)
  const cevrilecek = secenek.hedefDil !== secenek.kaynakDil;
  const pencere = pencereler(bloklar, toplam);
  let metinler = bloklar.map((b) => b.text);
  if (cevrilecek) metinler = await cevir(bloklar, pencere.map(kelimeButcesi), secenek.dilAdi, bildir, iptal);

  // 4) Seslendirme: bloklar büyük okumalar hâlinde, sonra blok sınırlarından kesilir
  const sesSecenek = { model: secenek.model, ses: secenek.ses, dil: secenek.hedefDil, stil: secenek.stil };
  const parcalar = sesParcalari(metinler, metinAgirligi);
  const okumaBaslari = new Set();     // ayrı bir Gemini okumasıyla başlayan bloklar (geçiş yumuşatma için)
  const sesler = new Array(bloklar.length);
  let hiz = null;
  for (const [no, siralar] of parcalar.entries()) {
    if (iptal?.()) throw new Error("Durduruldu.");
    bildir?.(`Seslendiriliyor: okuma ${no + 1}/${parcalar.length} (${siralar.length} blok)…`);
    const okuma = await seslendir(siralar.map((s) => metinler[s]).join(" "), sesSecenek, bildir, iptal);
    okumaBaslari.add(siralar[0]);
    if (hiz !== null && okuma.hiz !== hiz) throw new Error("Okumaların örnekleme hızları farklı.");
    hiz = okuma.hiz;
    const bolunmus = await okumayiBol(okuma, siralar.map((s) => metinler[s]), secenek.hedefDil, notlar, bildir, iptal);
    siralar.forEach((s, i) => { sesler[s] = bolunmus[i]; });
  }

  // 5) Yerleştirme; çeviride penceresine hiç sığmayan bloklar bir kez daha kısa çevrilir
  let yerlesim = yerlestir(bloklar, sesler.map((s) => s.length / hiz), toplam);
  const kisa = cevrilecek ? kisaltilacaklar(yerlesim) : [];
  if (kisa.length) {
    bildir?.(`${kisa.length} blok süresine sığmadı; daha kısa çevriliyor…`);
    const yeni = await cevir(kisa.map((i) => bloklar[i]),
      kisa.map((i) => kisaButce(metinler[i].split(/\s+/).length, sesler[i].length / hiz, pencere[i])), secenek.dilAdi, bildir, iptal);
    for (const [j, i] of kisa.entries()) {
      metinler[i] = yeni[j];
      const okuma = await seslendir(yeni[j], sesSecenek, bildir, iptal);
      sesler[i] = kenarKirp(okuma.pcm, okuma.hiz);
      okumaBaslari.add(i);
      if (i + 1 < bloklar.length) okumaBaslari.add(i + 1);
    }
    yerlesim = yerlestir(bloklar, sesler.map((s) => s.length / hiz), toplam);
    notlar.add(`${kisa.length} blok kısaltıldı`);
  }

  // 6) Hızlandırma (ton değişmeden) ve son bloğun sona sığdırılması
  const son = yerlesim.length - 1;
  const kalan = toplam - yerlesim[son].bas;
  if (yerlesim[son].bas + yerlesim[son].sure > toplam + 0.005 && kalan > 0.3) {
    const carpan = Math.min(SON_BLOK_AZAMI_HIZ, (sesler[son].length / hiz) / kalan * 1.01);
    yerlesim[son] = { ...yerlesim[son], hiz: carpan, sure: sesler[son].length / hiz / carpan };
    notlar.add(`son blok sona sığsın diye ${carpan.toFixed(2)}× hızlandırıldı`);
  }
  const hizli = sesler.map((s, i) => (yerlesim[i].hiz > 1.001 ? tempoDegistir(s, hiz, yerlesim[i].hiz) : s));
  yerlesim = yerlesim.map((y, i) => ({ ...y, sure: hizli[i].length / hiz }));

  // 7) Karışım: tam olarak kaynağın süresi
  const { pcm, kirpilan } = karistir(hizli, yerlesim, toplam, hiz);
  // Okuma sınırlarında yüksek başlayan okumayı yumuşat (yalnız kazanç değişir; süre ve zamanlama aynı kalır).
  const gecis = gecisleriYumusat(pcm, hiz, [...okumaBaslari].filter((i) => i > 0).map((i) => yerlesim[i].bas));
  if (gecis.adet) notlar.add(`${gecis.adet}/${gecis.toplam} okuma geçişinde ses yumuşatıldı (en çok ${gecis.enCok.toFixed(1)} dB)`);
  if (kirpilan > 0.05) notlar.add(`sondaki ${kirpilan.toFixed(2)} sn kaynağın süresini aştığı için kırpıldı`);
  const hizlanan = yerlesim.filter((y) => y.hiz > 1.001).length, tasan = yerlesim.filter((y) => y.tasma > 0.05).length;
  notlar.add(`${bloklar.length} blok, ${hizlanan} hızlandırıldı, ${tasan} sonraki bloğa taştı (üst üste binme yok)`);

  return {
    yazilanDolgu: yazilan.length, sestenDolgu: sesten.length,
    pcm, hiz, toplam, sesSure: kaynakPcm.length / kaynakHiz, cikisSure: pcm.length / hiz, bloklar, metinler, yerlesim, dolgular, ham, kelimeler,
    notlar: [...notlar], srt: srtYaz(metinler, yerlesim),
    dokum: kelimeler.map((k) => k[2]).join(" "),
  };
}
