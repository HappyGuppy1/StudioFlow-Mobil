// Sesten yazıya: Gemini `gemini-3.5-transcribe` ile kelime zamanlı döküm (masaüstündeki
// `saglayicilar/yazi_gemini.py` ile aynı istek). Ses ~5 dakikalık parçalara sessiz yerlerden bölünür.
import { zamanAsimi, zamanAsimiMi, geminiHatasi, hizmetIstegi } from "../../js/ag.js";
import { hesaplarla } from "../../js/hesap.js";
import { yenidenOrnekle, sessizKesim, wavBase64 } from "../../js/hizalama.js";
import { zamanlariDuzelt } from "./bloklar.js";

const MODEL = "gemini-3.5-transcribe";
const KOK = "https://generativelanguage.googleapis.com/v1beta";
const HIZ = 16000;               // 16 kHz tek kanal WAV: 5 dk ≈ 9,6 MB (istek sınırı 20 MB)
const PARCA = 300;               // hedef parça süresi (sn)
const GECICI = /\((500|502|503|504)\)|high demand|overloaded|unavailable|internal error/i;

const saniye = (d) => (typeof d === "number" ? d : Number(String(d ?? "0").replace(/s$/, "")) || 0);

/** Tek parçayı döker: `[[bas, son, kelime]]` (parçanın başına göre). */
async function parcaDok(anahtar, b64, dil) {
  const yol = `/models/${MODEL}:generateContent`;
  const govde = {
    contents: [{ parts: [{ inlineData: { mimeType: "audio/wav", data: b64 } }] }],
    generationConfig: { audioTranscriptionConfig: { languageCodes: [dil], wordTimestamp: true } },
  };
  let yanit;
  try {
    yanit = await hizmetIstegi(anahtar, "/gemini/v1beta" + yol,
      { adres: KOK + yol, basliklar: { "x-goog-api-key": String(anahtar).trim() } },
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(govde), signal: zamanAsimi(300_000) });
  } catch (hata) {
    if (/^Kasa: /.test(hata.message)) throw hata;
    if (zamanAsimiMi(hata)) throw new Error("Gemini 5 dakikada yanıt vermedi (döküm).");
    throw new Error("Gemini'ye bağlanılamadı (internet bağlantısını denetle).");
  }
  const veri = await yanit.json().catch(() => null);
  if (!yanit.ok) throw geminiHatasi(yanit.status, veri);
  const kelimeler = [];
  for (const aday of veri?.candidates || []) {
    for (const parca of aday?.content?.parts || []) {
      const d = parca.audioTranscription || parca.audio_transcription;
      for (const k of d?.words || []) {
        const kelime = String(k.word || "").trim();
        if (kelime) kelimeler.push([saniye(k.startOffset ?? k.start_offset), saniye(k.endOffset ?? k.end_offset), kelime]);
      }
    }
  }
  return kelimeler;
}

/**
 * Sesi yazıya döker: `[[bas, son, kelime]]` (dosyanın başına göre saniye; dolgular dahil).
 * `bildir(metin)` ilerleme yazar.
 */
export async function dok({ pcm, hiz, dil, bildir, iptal }) {
  const mono = yenidenOrnekle(pcm, hiz, HIZ);
  const toplam = mono.length / HIZ;
  const adet = Math.max(1, Math.round(toplam / PARCA));
  const sinirlar = [0];
  for (let i = 1; i < adet; i++) sinirlar.push(sessizKesim(mono, HIZ, toplam * i / adet, 0.1, 30));
  sinirlar.push(mono.length);
  const sonuc = [];
  for (let i = 0; i < adet; i++) {
    if (iptal?.()) throw new Error("Durduruldu.");
    const [a, b] = [sinirlar[i], sinirlar[i + 1]];
    bildir?.(`Yazıya dökülüyor: parça ${i + 1}/${adet}…`);
    const b64 = wavBase64(mono.subarray(a, b), HIZ);
    let kelimeler;
    for (let deneme = 0; ; deneme++) {
      try {
        kelimeler = await hesaplarla("gemini", (d) => parcaDok(d.gemini_key, b64, dil), { bildir, iptal });
        break;
      } catch (hata) {
        if (!GECICI.test(hata.message) || deneme >= 3) throw hata;
        bildir?.("Gemini yoğun; 20 sn sonra yeniden deneniyor…");
        await new Promise((coz) => setTimeout(coz, 20_000));
      }
    }
    const taban = a / HIZ;
    for (const [x, y, k] of zamanlariDuzelt(kelimeler, (b - a) / HIZ)) sonuc.push([taban + x, taban + y, k]);
  }
  return sonuc;
}
