// Okuma geçişlerinde ses yüksekliği yumuşatma: masaüstü StudioFlow `saglayicilar/ses_gecis.py` ile aynı.
//
// Gemini her okumayı ayrı üretir; yeni okuma çoğu zaman öncekinin sonundan daha yüksek sesle başlar
// (+2,5…+6,9 dB ölçüldü). Her okuma başında önceki 8 sn ile sonraki 8 sn'nin konuşma seviyesi karşılaştırılır;
// yeni okuma 0,5 dB'den fazla yüksekse fark kadar kısılarak başlar ve 12 sn'de yumuşakça normale döner.
// Yalnızca kazanç değişir: süre ve zamanlama aynı kalır.
const OLCUM_SN = 8, DONUS_SN = 12, ESIK_DB = 0.5, AZAMI_DB = 9, EN_KISA_SN = 2, KARE = 0.05;

function seviye(ses, hiz, bas, son) {
  const a = Math.max(0, Math.floor(bas * hiz)), b = Math.max(0, Math.floor(son * hiz));
  const n = Math.max(1, Math.floor(KARE * hiz)), k = Math.floor((b - a) / n);
  if (k < 4) return null;
  const db = [];
  for (let i = 0; i < k; i++) {
    let t = 0;
    for (let j = a + i * n; j < a + (i + 1) * n; j++) t += ses[j] * ses[j];
    db.push(20 * Math.log10(Math.sqrt(t / n) + 1e-9));
  }
  const sirali = [...db].sort((x, y) => x - y);
  const p90 = sirali[Math.min(sirali.length - 1, Math.floor(sirali.length * 0.9))];
  const secili = db.filter((d) => d > p90 - 16);
  if (!secili.length || Math.max(...secili) < -60) return null;
  return 10 * Math.log10(secili.reduce((t, d) => t + 10 ** (d / 10), 0) / secili.length);
}

function ilkKonusma(ses, hiz, t, enCok = 5) {
  const n = Math.max(1, Math.floor(0.02 * hiz));
  let top = 0;
  for (let i = 0; i < ses.length; i++) top += ses[i] * ses[i];
  const esik = Math.sqrt(top / Math.max(1, ses.length)) * 0.1;
  let i = Math.floor(t * hiz);
  const sinir = Math.min(ses.length, Math.floor((t + enCok) * hiz));
  for (; i + n < sinir; i += n) {
    let e = 0;
    for (let j = i; j < i + n; j++) e += ses[j] * ses[j];
    if (Math.sqrt(e / n) >= esik) break;
  }
  return i / hiz;
}

/** `sinirlar` (sn) noktalarında yüksek başlayan okumaları yerinde kısar; kısılan geçiş sayısı ve en büyük dB'yi döndürür. */
export function gecisleriYumusat(ses, hiz, sinirlar) {
  const sure = ses.length / hiz;
  const kazanc = new Float32Array(ses.length);
  let adet = 0, enCok = 0;
  for (const t of [...sinirlar].filter((s) => s > 0 && s < sure).sort((a, b) => a - b)) {
    const bas = ilkKonusma(ses, hiz, t);
    const once = seviye(ses, hiz, Math.max(0, t - OLCUM_SN), t);
    const sonra = seviye(ses, hiz, bas, Math.min(sure, bas + OLCUM_SN));
    if (once === null || sonra === null || t < EN_KISA_SN || sure - bas < EN_KISA_SN) continue;
    const kis = Math.min(AZAMI_DB, sonra - once);
    if (!(kis > ESIK_DB)) continue;
    adet++; enCok = Math.max(enCok, kis);
    const i0 = Math.floor(bas * hiz), i1 = Math.min(ses.length, Math.floor((bas + DONUS_SN) * hiz));
    for (let i = Math.floor(t * hiz); i < i0; i++) kazanc[i] = Math.min(kazanc[i], -kis);
    for (let i = i0; i < i1; i++) {
      const egri = -kis * (0.5 + 0.5 * Math.cos(Math.PI * (i - i0) / Math.max(1, i1 - i0 - 1)));
      kazanc[i] = Math.min(kazanc[i], egri);
    }
  }
  if (adet) for (let i = 0; i < ses.length; i++) if (kazanc[i]) ses[i] = Math.max(-1, Math.min(1, ses[i] * 10 ** (kazanc[i] / 20)));
  return { adet, enCok, toplam: sinirlar.length };
}
