// Sesten dublaj · saf hesaplar (DOM ve ağ yok; Node'da da test edilir).
// Masaüstü StudioFlow'daki `altyazi/sesten_yazi.py`, `altyazi/sesten_dublaj.py` ve
// `proje/katmanlar/sahne_dublaji.py` ile aynı kurallar.

// ── Dolgular ────────────────────────────────────────────────────────────────
// "eee", "ııı", "hmm", "aa", "ıh", "ööm" ve uzatmaları. Noktalama atılıp karşılaştırılır.
const DOLGU = /^(?:e{2,}[hm]*|ı{2,}[hm]*|ı+h+m*|a{2,}h?|ö{2,}m*|h?m{2,}|hı+m*|ı?mm+|eh+)$/u;
export const CUMLE_SONU = /[.!?…。！？]["'”’)\]」』]*$/u;

export function dolguMu(kelime) {
  const sade = String(kelime).toLocaleLowerCase("tr").replace(/[^\p{L}\p{N}]+/gu, "");
  return !!sade && DOLGU.test(sade);
}

const buyut = (k) => (k ? (k[0] === "i" ? "İ" : k[0].toLocaleUpperCase("tr")) + k.slice(1) : k);

/** Dolguları atar: `{ kelimeler, dolgular: [[bas, son]] }`. Cümle başındaki "Eee, …" atılınca sonraki kelime büyür. */
export function dolgulariAyikla(kelimeler) {
  const sonuc = [], dolgular = [];
  let cumleBasi = true;
  for (const [bas, son, kelime] of kelimeler) {
    if (dolguMu(kelime)) { dolgular.push([bas, son]); continue; }
    sonuc.push([bas, son, cumleBasi ? buyut(kelime) : kelime]);
    cumleBasi = CUMLE_SONU.test(kelime);
  }
  return { kelimeler: sonuc, dolgular };
}

/**
 * Dökümde yazılmamış dolguları sesten bulur. Gemini kelime zamanlı kipte "ııı"ları çoğu zaman metne hiç
 * koymuyor; o anlar iki kelime arasında **sesli bir boşluk** olarak kalır. Boşluk en az `enAz` saniyeyse ve
 * içindeki 20 ms'lik pencerelerin yarısından çoğu konuşma seviyesindeyse orası dolgu sayılır.
 * Döner: `[[bas, son]]` (sesin dolu olduğu kısım).
 */
export function sesliBosluklar(kelimeler, pcm, hiz, enAz = DOLGU_BOSLUGU) {
  const pen = Math.max(1, Math.round(hiz * 0.02)), adet = Math.floor(pcm.length / pen);
  if (adet < 10 || kelimeler.length < 2) return [];
  const rms = new Float32Array(adet);
  for (let i = 0; i < adet; i++) {
    let t = 0;
    for (let j = i * pen; j < (i + 1) * pen; j++) t += pcm[j] * pcm[j];
    rms[i] = Math.sqrt(t / pen);
  }
  const kare = (sn) => Math.max(0, Math.min(adet - 1, Math.floor(sn / 0.02)));
  const konusma = [];
  for (const [a, b] of kelimeler) for (let i = kare(a); i <= kare(b); i++) konusma.push(rms[i]);
  const sirali = Float32Array.from(rms).sort();
  konusma.sort((x, y) => x - y);
  const gurultu = sirali[Math.floor(sirali.length * 0.1)], ses = konusma[Math.floor(konusma.length / 2)] || 0;
  if (!(ses > gurultu * 1.5)) return [];
  const esik = gurultu + 0.3 * (ses - gurultu);
  const sonuc = [];
  for (let k = 1; k < kelimeler.length; k++) {
    const a = kelimeler[k - 1][1] + 0.05, b = kelimeler[k][0] - 0.05;
    if (b - a < enAz - 0.1) continue;
    let dolu = 0, ilk = -1, son = -1;
    for (let i = kare(a); i <= kare(b); i++) if (rms[i] > esik) { dolu++; if (ilk < 0) ilk = i; son = i; }
    const toplamKare = kare(b) - kare(a) + 1;
    if (dolu / toplamKare >= 0.5 && (son - ilk + 1) * 0.02 >= enAz) sonuc.push([ilk * 0.02, (son + 1) * 0.02]);
  }
  return sonuc;
}

/** Bozuk kelime zamanlarını komşularından düzeltir (bkz. masaüstü `yazi_gemini.zamanlari_duzelt`). */
export function zamanlariDuzelt(kelimeler, sure) {
  const bas = kelimeler.map((k) => k[0]), son = kelimeler.map((k) => k[1]);
  const aykiri = new Set();
  bas.forEach((d, i) => {
    const ileri = bas.slice(i + 1, i + 3), geri = bas.slice(Math.max(0, i - 2), i);
    const yuksek = ileri.length && d > Math.max(...ileri) + 2 && (!geri.length || d > Math.max(...geri) + 5);
    const alcak = geri.length && d < Math.min(...geri) - 2 && (!ileri.length || d < Math.min(...ileri) - 5);
    if (yuksek || alcak || d > sure + 1) aykiri.add(i);
  });
  for (const i of aykiri) {
    let once = 0, sonra = sure;
    for (let j = i - 1; j >= 0; j--) if (!aykiri.has(j)) { once = bas[j]; break; }
    for (let j = i + 1; j < bas.length; j++) if (!aykiri.has(j)) { sonra = bas[j]; break; }
    bas[i] = (once + sonra) / 2;
  }
  for (let i = 0; i < son.length; i++) {
    const sonraki = i + 1 < bas.length ? bas[i + 1] : sure;
    if (son[i] > sonraki + 0.3 || son[i] < bas[i]) son[i] = Math.max(bas[i] + 0.05, Math.min(sonraki, bas[i] + 1.5));
  }
  return kelimeler.map((k, i) => [bas[i], son[i], k[2]]);
}

// ── Bloklar ─────────────────────────────────────────────────────────────────
export const DOLGU_BOSLUGU = 0.25;   // atılan dolgunun bıraktığı bu kadarlık boşlukta blok bölünür (sn)
export const DURAKLAMA = 0.7;        // dolgu olmasa da bu kadar duraklama yeni blok başlatır (sn)
export const DOLGU_PAYI = 0.15;      // dolgudan önce biten blok en fazla bu kadar uzayabilir (sn)
export const AZAMI_KELIME = 40;      // duraklamasız uzun konuşma en uzun aradan bölünür

const aradaDolgu = (a, b, dolgular) => dolgular.some(([x, y]) => (x + y) / 2 >= a - 0.05 && (x + y) / 2 <= b + 0.05);

function uzunuBol(grup) {
  if (grup.length <= AZAMI_KELIME) return [grup];
  const alt = Math.max(1, grup.length >> 2), ust = Math.max(alt + 1, grup.length - (grup.length >> 2));
  let k = alt;
  for (let i = alt; i < ust; i++) if (grup[i][0] - grup[i - 1][1] > grup[k][0] - grup[k - 1][1]) k = i;
  return [...uzunuBol(grup.slice(0, k)), ...uzunuBol(grup.slice(k))];
}

/**
 * Zamanlı kelimelerden bloklar: `[{ text, bas, son, bitis? }]`. Blok cümle sonunda, atılan dolgunun yerinde
 * ya da uzun duraklamada biter. Arkasında dolgu olan blokta `bitis` vardır: dublaj o boşluğa taşmasın.
 */
export function bloklariKur(kelimeler, dolgular = []) {
  const gruplar = [], dolgulu = new Set();
  let acik = [];
  for (const kelime of kelimeler) {
    if (acik.length) {
      const onceki = acik[acik.length - 1], bosluk = kelime[0] - onceki[1];
      const dolgu = bosluk >= DOLGU_BOSLUGU && aradaDolgu(onceki[1], kelime[0], dolgular);
      if (CUMLE_SONU.test(onceki[2]) || bosluk >= DURAKLAMA || dolgu) {
        if (dolgu) dolgulu.add(gruplar.length);
        gruplar.push(acik);
        acik = [];
      }
    }
    acik.push(kelime);
  }
  if (acik.length) gruplar.push(acik);
  const bloklar = [];
  gruplar.forEach((grup, sira) => {
    const parcalar = uzunuBol(grup);
    parcalar.forEach((parca, alt) => {
      const text = parca.map((k) => k[2]).join(" ").replace(/\s+/g, " ").trim();
      if (!text) return;
      const blok = { text, bas: parca[0][0], son: Math.max(parca[parca.length - 1][1], parca[0][0]) };
      if (dolgulu.has(sira) && alt === parcalar.length - 1) blok.bitis = blok.son + DOLGU_PAYI;
      bloklar.push(blok);
    });
  });
  return bloklar;
}

// ── Pencere, bütçe, yerleştirme ─────────────────────────────────────────────
export const AZAMI_HIZ = 1.12;        // kulağa doğal gelen en yüksek hızlandırma
export const SON_BLOK_AZAMI_HIZ = 1.35;
export const TASMA_SINIRI = 0.75;
const KELIME_HIZI = 2.2;              // ~130 kelime/dk
const EN_AZ_KELIME = 2;

export function pencereSonu(bloklar, sira, toplam) {
  const blok = bloklar[sira];
  let bitis = sira + 1 < bloklar.length ? bloklar[sira + 1].bas : Math.max(toplam, blok.son);
  if (blok.bitis != null) bitis = Math.min(bitis, Math.max(blok.bitis, blok.son));
  return bitis;
}

export const pencereler = (bloklar, toplam) => bloklar.map((b, i) => Math.max(0.1, pencereSonu(bloklar, i, toplam) - b.bas));
export const kelimeButcesi = (sure) => Math.max(EN_AZ_KELIME, Math.floor(sure * KELIME_HIZI));
export const kisaButce = (kelime, sure, pencere) => Math.max(EN_AZ_KELIME, Math.floor(kelime * (pencere * AZAMI_HIZ) / Math.max(0.1, sure) * 0.9));

/**
 * Blokları çakışmadan yerleştirir: `[{ bas, hiz, sure, tasma, asim }]`. Blok kendi başlangıcında ya da önceki ses
 * bitince başlar; penceresine sığmıyorsa `AZAMI_HIZ`'a kadar hızlanır. Sesler asla üst üste binmez.
 */
export function yerlestir(bloklar, sureler, toplam, azami = AZAMI_HIZ) {
  const sonuc = [];
  let oncekiSon = 0;
  bloklar.forEach((blok, sira) => {
    const sure = sureler[sira];
    const bas = Math.max(blok.bas, oncekiSon);
    const bitis = pencereSonu(bloklar, sira, toplam);
    const kullanilabilir = Math.max(0.1, bitis - bas);
    const hiz = sure > kullanilabilir ? Math.min(azami, sure / kullanilabilir) : 1;
    const gercek = sure / hiz, pencere = Math.max(0.1, bitis - blok.bas);
    sonuc.push({ bas, hiz, sure: gercek, tasma: Math.max(0, bas + gercek - bitis), asim: Math.max(0, sure / azami - pencere) });
    oncekiSon = bas + gercek;
  });
  return sonuc;
}

export const kisaltilacaklar = (yerlesim) => yerlesim.flatMap((y, i) => (y.asim > TASMA_SINIRI ? [i] : []));

// ── Seslendirme parçaları ───────────────────────────────────────────────────
export const PARCA_KARAKTER = 1500;

/** Ardışık blokları en fazla `sinir` karakterlik okumalara gruplar (tek okuma = sabit tını, az istek). */
export function sesParcalari(metinler, agirlik = (m) => m.length, sinir = PARCA_KARAKTER) {
  const parcalar = [];
  let acik = [], boy = 0;
  metinler.forEach((m, i) => {
    const uzunluk = agirlik(m) + 1;
    if (acik.length && boy + uzunluk > sinir) { parcalar.push(acik); acik = []; boy = 0; }
    acik.push(i);
    boy += uzunluk;
  });
  if (acik.length) parcalar.push(acik);
  return parcalar;
}

/** Bloğun başındaki ve sonundaki sessizliği kırpar (sonu daha yumuşak kırpılır, alçalan hece kesilmesin). */
export function kenarKirp(pcm, hiz) {
  let tepe = 0;
  for (let i = 0; i < pcm.length; i++) tepe = Math.max(tepe, Math.abs(pcm[i]));
  if (!tepe) return pcm;
  const esik = tepe * 0.04, sonEsik = tepe * 0.015;
  let ilk = -1, son = -1, sonda = -1;
  for (let i = 0; i < pcm.length; i++) {
    const a = Math.abs(pcm[i]);
    if (a > esik) { if (ilk < 0) ilk = i; son = i; }
    if (a > sonEsik) sonda = i;
  }
  if (ilk < 0) return pcm;
  const bitis = Math.min(Math.max(son, sonda), son + Math.round(0.35 * hiz));
  return pcm.slice(Math.max(0, ilk - Math.round(0.06 * hiz)), Math.min(pcm.length, bitis + Math.round(0.15 * hiz) + 1));
}

// ── Çeviri ──────────────────────────────────────────────────────────────────
export const CEVIRI_SISTEM =
  "You are a professional dubbing scriptwriter. You receive a narration split into numbered blocks; each block "
  + "is spoken over its own time window and has a word budget. Translate every block into the target language so it "
  + "can be read aloud naturally within its budget: keep the meaning, tone and facts, keep proper names, keep numbers "
  + "speakable. If a literal translation would exceed the budget, shorten it by dropping filler words, never by "
  + "dropping facts. Translate each block on its own (do not move words between blocks), but keep terminology "
  + "consistent across blocks. Never add commentary, notes, stage directions or markup. Reply ONLY with a JSON "
  + 'array: [{"id": <int>, "text": "<translation>"}, ...] with exactly one element per block.';

export function ceviriIstegi(bloklar, butceler, dilAdi) {
  return [`Target language: ${dilAdi}`, "Blocks:",
    ...bloklar.map((b, i) => JSON.stringify({ id: i, max_words: butceler[i], text: b.text }))].join("\n");
}

/** Yanıttaki sağlam blokları `{ sıra: metin }` olarak verir; yanıt hiç dizi değilse hata. */
export function ceviriParcalari(cevap, adet) {
  const sade = String(cevap).replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  let liste = null;
  try { liste = JSON.parse(sade); } catch {
    const a = sade.indexOf("["), b = sade.lastIndexOf("]");
    if (a >= 0 && b > a) { try { liste = JSON.parse(sade.slice(a, b + 1)); } catch { /* aşağıda */ } }
  }
  if (!Array.isArray(liste)) throw new Error("Çeviri yanıtı JSON dizisi değil.");
  const metinler = {};
  for (const oge of liste) {
    const sira = Number(oge?.id), metin = String(oge?.text || "").replace(/\s+/g, " ").trim();
    if (Number.isInteger(sira) && sira >= 0 && sira < adet && metin) metinler[sira] = metin;
  }
  return metinler;
}

// ── Karışım ve süre ─────────────────────────────────────────────────────────
/**
 * Blok seslerini zamanlarına koyar ve **tam `toplam` saniyelik** (örneğine kadar) tek ses verir.
 * Sona taşan kısım kırpılıp son 40 ms kısılır. Döner: `{ pcm, kirpilan }`.
 */
export function karistir(sesler, yerlesim, toplam, hiz) {
  const n = Math.round(toplam * hiz);
  const pcm = new Float32Array(n);
  let kirpilan = 0;
  sesler.forEach((ses, i) => {
    const bas = Math.round(yerlesim[i].bas * hiz);
    for (let j = 0; j < ses.length; j++) {
      const k = bas + j;
      if (k >= n) { if (Math.abs(ses[j]) > 1e-3) kirpilan = Math.max(kirpilan, (bas + ses.length - n) / hiz); break; }
      pcm[k] += ses[j];
    }
  });
  if (kirpilan > 0) {
    const m = Math.min(n, Math.round(0.04 * hiz));
    for (let j = 0; j < m; j++) pcm[n - m + j] *= 1 - j / m;
  }
  for (let i = 0; i < n; i++) pcm[i] = Math.max(-1, Math.min(1, pcm[i]));
  return { pcm, kirpilan };
}

// ── Altyazı ─────────────────────────────────────────────────────────────────
const zamanSrt = (t) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (x, n = 2) => String(x).padStart(n, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

/** Her bloğu en fazla 2×42 karakterlik altyazılara böler; süre blok içinde harf sayısıyla paylaştırılır. */
export function srtYaz(metinler, yerlesim) {
  const kartlar = [];
  metinler.forEach((metin, i) => {
    const kelimeler = metin.split(/\s+/).filter(Boolean);
    const gruplar = [];
    let satirlar = [""];
    for (const k of kelimeler) {
      const son = satirlar[satirlar.length - 1];
      if ((son + " " + k).trim().length <= 42) satirlar[satirlar.length - 1] = (son + " " + k).trim();
      else if (satirlar.length < 2) satirlar.push(k);
      else { gruplar.push(satirlar); satirlar = [k]; }
    }
    if (satirlar[0]) gruplar.push(satirlar);
    const toplamHarf = gruplar.reduce((t, g) => t + g.join(" ").length, 0) || 1;
    let t = yerlesim[i].bas;
    for (const g of gruplar) {
      const sure = yerlesim[i].sure * g.join(" ").length / toplamHarf;
      kartlar.push([t, t + sure, g.join("\n")]);
      t += sure;
    }
  });
  return kartlar.map(([a, b, m], i) => `${i + 1}\n${zamanSrt(a)} --> ${zamanSrt(b)}\n${m}\n`).join("\n");
}

export function sureYaz(sn) {
  const dk = Math.floor(sn / 60), kalan = sn - dk * 60;
  return `${String(dk).padStart(2, "0")}:${kalan.toFixed(3).padStart(6, "0")}`;
}
