// Tek okumayı blok sınırlarından kesme: masaüstü StudioFlow `proje/katmanlar/sahne_dublaji.py`
// (kesim_noktalari, _duraklamaya_oturt, _duraklama_atamasi, belirtecler) ile aynı algoritma.
//
// Bloklar büyük parçalar hâlinde **tek seferde** okunur (tını sabit kalır, istek sayısı ~20 kat düşer);
// okuma whisper ile dinlenir ve blok sınırlarından kesilir. Whisper yoksa ya da yanlış duyduysa sınırlar
// gerçek duraklamalara, bütün sınırlar birlikte değerlendirilerek (dinamik programlama) oturtulur.
import { CUMLE_SONU } from "./bloklar.js";

const CJK = /[぀-ヿ㐀-鿿豈-﫿ｦ-ﾟ]/u;
const CJK_G = /[぀-ヿ㐀-鿿豈-﫿ｦ-ﾟ]/gu;
const CJK_AGIRLIK = 3;
const ESLESME_ONEKI = 4;          // whisper çekim ekini farklı yazabiliyor: ilk 4 harf karşılaştırılır
const KESIM_ARAMA = 4;            // tahmini noktanın iki yanında bakılan whisper kelimesi
const EN_KISA_DURAKLAMA = 0.15;
const DURAKLAMA_ARAMA = 2.5;
const SAPMA_CEZASI = 2.0;
const SESSIZ_ORAN = 0.04;

/** Okuma süresiyle orantılı uzunluk: Çince/Japonca karakter 3 sayılır. */
export const metinAgirligi = (m) => m.length + (CJK_AGIRLIK - 1) * (m.match(CJK_G) || []).length;
const cumleSonuMu = (k) => CUMLE_SONU.test(String(k).trim());

/** Eşleştirme birimleri: boşluklu dillerde kelime, Çince/Japoncada tek tek karakter. */
export function belirtecler(metin) {
  const sonuc = [];
  for (const kelime of String(metin).split(/\s+/).filter(Boolean)) {
    if (!CJK.test(kelime)) { sonuc.push(kelime); continue; }
    const harfler = [...kelime].filter((h) => /[\p{L}\p{N}]/u.test(h));
    if (harfler.length && cumleSonuMu(kelime)) harfler[harfler.length - 1] += kelime[kelime.length - 1];
    sonuc.push(...(harfler.length ? harfler : [kelime]));
  }
  return sonuc;
}

export function belirtecZamanlari(kelimeler) {
  const sonuc = [];
  for (const [bas, son, kelime] of kelimeler) {
    const p = belirtecler(kelime);
    const parcalar = p.length ? p : [kelime];
    const adim = (son - bas) / parcalar.length;
    parcalar.forEach((x, i) => sonuc.push([bas + i * adim, bas + (i + 1) * adim, x]));
  }
  return sonuc;
}

const sade = (k) => String(k).normalize("NFD").replace(/\p{M}+/gu, "").toLocaleLowerCase("tr").replace(/[^\p{L}\p{N}]+/gu, "");
const anahtar = (k) => sade(k).slice(0, ESLESME_ONEKI);

/** Metin belirteci sırası → whisper kelimesi sırası (en uzun ortak alt dizi; yalnız eşleşenler). */
function kelimeEslesmesi(metin, duyulan) {
  const a = metin.map(anahtar), b = duyulan.map(anahtar);
  const n = a.length, m = b.length, en = m + 1, t = new Uint16Array((n + 1) * en);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    t[i * en + j] = a[i] && a[i] === b[j] ? t[(i + 1) * en + j + 1] + 1 : Math.max(t[(i + 1) * en + j], t[i * en + j + 1]);
  }
  const es = new Map();
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i] && a[i] === b[j]) { es.set(i, j); i++; j++; }
    else if (t[(i + 1) * en + j] >= t[i * en + j + 1]) i++;
    else j++;
  }
  return es;
}

function eslesenKonum(es, sira, adet) {
  if (es.has(sira)) return Math.min(adet - 2, es.get(sira));
  let onceki = null, sonraki = null;
  for (const i of es.keys()) {
    if (i < sira && (onceki === null || i > onceki)) onceki = i;
    if (i > sira && (sonraki === null || i < sonraki)) sonraki = i;
  }
  if (onceki === null && sonraki === null) return 0;
  if (onceki === null) return Math.max(0, es.get(sonraki) - (sonraki - sira));
  if (sonraki === null) return Math.min(adet - 2, es.get(onceki) + (sira - onceki));
  const oran = (sira - onceki) / (sonraki - onceki);
  return Math.min(adet - 2, Math.round(es.get(onceki) + oran * (es.get(sonraki) - es.get(onceki))));
}

/** [bas, son] aralığındaki en sessiz 20 ms'lik noktanın saniyesi. */
export function enSessiz(ses, hiz, bas, son) {
  const pen = Math.max(1, Math.floor(0.02 * hiz));
  const i = Math.max(0, Math.floor(bas * hiz)), j = Math.min(ses.length, Math.floor(son * hiz));
  if (j - i <= pen) return (bas + son) / 2;
  let toplam = 0;
  for (let k = i; k < i + pen; k++) toplam += ses[k] * ses[k];
  let enAz = toplam, yer = 0;
  for (let k = i + pen; k < j; k++) {
    toplam += ses[k] * ses[k] - ses[k - pen] * ses[k - pen];
    if (toplam < enAz) { enAz = toplam; yer = k - pen + 1 - i; }
  }
  return (i + yer + (pen >> 1)) / hiz;
}

/** Sesteki duraklamalar `[[bas, son]]` (20 ms'lik enerji karelerinden; tepenin %4'ü altı). */
export function duraklamalar(ses, hiz, enKisa = EN_KISA_DURAKLAMA) {
  const pen = Math.max(1, Math.floor(0.02 * hiz)), kare = Math.floor(ses.length / pen);
  if (!kare) return [];
  const enerji = new Float32Array(kare);
  let tepe = 0;
  for (let i = 0; i < kare; i++) {
    let t = 0;
    for (let k = i * pen; k < (i + 1) * pen; k++) t += ses[k] * ses[k];
    enerji[i] = Math.sqrt(t / pen);
    tepe = Math.max(tepe, enerji[i]);
  }
  const esik = tepe * SESSIZ_ORAN, sonuc = [];
  let bas = null;
  for (let i = 0; i <= kare; i++) {
    const sessiz = i < kare && enerji[i] <= esik;
    if (sessiz && bas === null) bas = i;
    else if (!sessiz && bas !== null) {
      if ((i - bas) * pen / hiz >= enKisa) sonuc.push([bas * pen / hiz, i * pen / hiz]);
      bas = null;
    }
  }
  return sonuc;
}

function duraklamaAtamasi(uzunluklar, adaylar, ses, hiz) {
  const sure = ses.length / hiz, toplam = uzunluklar.reduce((a, b) => a + b, 0);
  const beklenen = uzunluklar.map((u) => sure * u / toplam);
  const orta = adaylar.map(([a, b]) => (a + b) / 2), odul = adaylar.map(([a, b]) => b - a);
  const n = uzunluklar.length - 1, m = adaylar.length;
  const maliyet = (blok, a, b) => SAPMA_CEZASI * Math.log(Math.max(b - a, 0.05) / beklenen[blok]) ** 2;
  const dp = Array.from({ length: n }, () => new Array(m).fill(Infinity));
  const geri = Array.from({ length: n }, () => new Array(m).fill(-1));
  for (let j = 0; j < m; j++) dp[0][j] = maliyet(0, 0, orta[j]) - odul[j];
  for (let i = 1; i < n; i++) for (let j = i; j < m; j++) {
    let enIyi = Infinity, kaynak = -1;
    for (let k = i - 1; k < j; k++) {
      if (dp[i - 1][k] === Infinity) continue;
      const d = dp[i - 1][k] + maliyet(i, orta[k], orta[j]);
      if (d < enIyi) { enIyi = d; kaynak = k; }
    }
    if (kaynak >= 0) { dp[i][j] = enIyi - odul[j]; geri[i][j] = kaynak; }
  }
  let j = 0, enAz = Infinity;
  for (let x = 0; x < m; x++) {
    const d = dp[n - 1][x] + maliyet(n, orta[x], sure);
    if (d < enAz) { enAz = d; j = x; }
  }
  const secim = [];
  for (let i = n - 1; i >= 0; i--) { secim.push(j); j = geri[i][j]; }
  return secim.reverse().map((x) => enSessiz(ses, hiz, ...adaylar[x]));
}

/** Whisper yokken kesimler: bütün sınırlar birlikte gerçek duraklamalara atanır. */
export function duraklamayaOturt(metinler, ses, hiz) {
  const sure = ses.length / hiz;
  const uzunluklar = metinler.map((m) => Math.max(1, metinAgirligi(m)));
  const toplam = uzunluklar.reduce((a, b) => a + b, 0);
  const adaylar = duraklamalar(ses, hiz), gerekli = uzunluklar.length - 1;
  if (gerekli && adaylar.length >= gerekli) return duraklamaAtamasi(uzunluklar, adaylar, ses, hiz);
  const kesimler = [];
  let birikim = 0, alt = 0;
  for (const u of uzunluklar.slice(0, -1)) {
    birikim += u;
    const tahmin = sure * birikim / toplam;
    let enIyi = null, puan = -Infinity;
    for (const [a, b] of adaylar) {
      const o = (a + b) / 2;
      if (o <= alt + 0.1 || Math.abs(o - tahmin) > DURAKLAMA_ARAMA) continue;
      const p = (b - a) - 0.12 * Math.abs(o - tahmin);
      if (p > puan) { puan = p; enIyi = [a, b]; }
    }
    let kesim = enIyi ? enSessiz(ses, hiz, ...enIyi) : enSessiz(ses, hiz, Math.max(alt, tahmin - 0.3), Math.min(sure, tahmin + 0.3));
    kesim = Math.min(Math.max(kesim, alt + 0.1), sure);
    kesimler.push(kesim);
    alt = kesim;
  }
  return kesimler;
}

/**
 * Okumadaki blok sınırlarının saniyeleri (`metinler.length - 1` adet). `kelimeler`: whisper `[[bas, son, kelime]]`.
 * Metin kelimeleri whisper'ınkilerle sıra hizalamasıyla eşlenir; sınır bloğun son kelimesinden hemen sonraya,
 * o aralıktaki en sessiz noktaya düşer. Eşleşmeyen kelimede tahminin çevresindeki en uzun duraklama seçilir.
 */
export function kesimNoktalari(metinler, kelimeler, ses, hiz) {
  const sayilar = metinler.map((m) => belirtecler(m).length), sure = ses.length / hiz;
  if (kelimeler.length < 2) return duraklamayaOturt(metinler, ses, hiz);
  const kel = belirtecZamanlari(kelimeler), adet = kel.length;
  const es = kelimeEslesmesi(metinler.flatMap(belirtecler), kel.map((k) => k[2]));
  const kesimler = [];
  let birikim = 0, alt = 0;
  for (const sayi of sayilar.slice(0, -1)) {
    birikim += sayi;
    const tahmin = eslesenKonum(es, birikim - 1, adet);
    let adayBas, adaySon;
    if (es.has(birikim - 1) && es.get(birikim - 1) + 1 < adet) {
      adayBas = adaySon = Math.max(alt, es.get(birikim - 1));            // bloğun son kelimesi eşleşti: kesin
    } else if (es.has(birikim) && es.get(birikim) > 0 && es.get(birikim) < adet) {
      adayBas = adaySon = Math.max(alt, es.get(birikim) - 1);            // sonraki bloğun ilk kelimesi eşleşti
    } else {
      adayBas = Math.max(alt, tahmin - KESIM_ARAMA);
      adaySon = Math.min(adet - 2, tahmin + KESIM_ARAMA);
    }
    let enIyi = null, puan = -Infinity;
    for (let k = adayBas; k <= Math.max(adayBas, adaySon); k++) {
      if (k >= adet - 1) break;
      const p = (kel[k + 1][0] - kel[k][1]) + (cumleSonuMu(kel[k][2]) ? 0.5 : 0) - 0.03 * Math.abs(k - tahmin);
      if (p > puan) { puan = p; enIyi = k; }
    }
    if (enIyi === null) enIyi = Math.min(Math.max(alt, tahmin), adet - 2);
    let bas = kel[enIyi][1], son = kel[enIyi + 1][0];
    if (son - bas < 0.05) { bas -= 0.15; son += 0.15; }
    let kesim = enSessiz(ses, hiz, bas, son);
    if (kesimler.length) kesim = Math.max(kesim, kesimler[kesimler.length - 1] + 0.1);
    kesimler.push(Math.min(kesim, sure));
    alt = enIyi + 1;
  }
  return kesimler;
}

/** Whisper güvenilir duydu mu? (belirteçlerin en az yarısı kadar kelime) */
export const dinlemeYeterli = (metinler, kelimeler) =>
  belirtecZamanlari(kelimeler).length >= metinler.reduce((t, m) => t + belirtecler(m).length, 0) * 0.5;
