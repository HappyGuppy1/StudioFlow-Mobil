// Sesten Dublaj · test sayfası. StudioFlow Mobil ile aynı adreste çalışır; kasa bağlantısı ve hesaplar ortaktır.
import { h, secenekler, durumYaz, ekranAcik } from "../../js/dom.js";
import { ayar, ayarGuncelle } from "../../js/ayar.js";
import { kasaAcik, kasaBaglan, kasaAyril, kasaYenile, hesapAdlari } from "../../js/hesap.js";
import { MODELLER, SESLER, DILLER } from "../../js/gemini.js";
import { dosyadanSes, wavBlob } from "../../js/ses.js";
import { sestenDublaj } from "./akis.js";
import { sureYaz } from "./bloklar.js";

const kok = document.getElementById("gorunum");
const DIL_ADLARI = { tr: "Türkçe", en: "İngilizce", de: "Almanca", es: "İspanyolca", fr: "Fransızca",
                     pt: "Portekizce", it: "İtalyanca", ar: "Arapça", ru: "Rusça", ja: "Japonca" };
const dilListesi = Object.keys(DILLER).map((k) => [k, DIL_ADLARI[k] || k]);
const indirmeler = [];

// ── Kasa ────────────────────────────────────────────────────────────────────
const kasaDurum = h("p", { class: "durum" });
const kasaAdres = h("input", { type: "url", placeholder: "https://studioflow-kasa.adin.workers.dev", value: ayar.kasaAdres || "", autocomplete: "off" });
const kasaParola = h("input", { type: "password", placeholder: "Kasa parolası", value: ayar.kasaParola || "", autocomplete: "off" });
const kasaFormu = h("div", { class: "hesap-ekle" }, h("label", {}, "Kasa adresi", kasaAdres), h("label", {}, "Kasa parolası", kasaParola));
const baglanDugme = h("button", { class: "dugme birincil", onclick: baglan }, "Kasaya bağlan");
const ayrilDugme = h("button", { class: "dugme kucuk", onclick: () => { kasaAyril(); kasaGoster(); } }, "Bağlantıyı kaldır");

function kasaGoster(mesaj = "") {
  const acik = kasaAcik();
  kasaFormu.hidden = acik;
  baglanDugme.hidden = acik;
  ayrilDugme.hidden = !acik;
  if (!acik) basla.disabled = true;
  if (!acik) return durumYaz(kasaDurum, mesaj || "Kasaya bağlan: adres ve parola StudioFlow Mobil'dekiyle aynı.");
  const g = hesapAdlari("gemini").length, c = hesapAdlari("cloudflare").length;
  durumYaz(kasaDurum, `✅ Bağlı · Gemini: ${g} hesap · Cloudflare: ${c} hesap`
    + (g ? "" : " · Gemini hesabı yok: StudioFlow Mobil › API'den ekle.")
    + (c ? "" : " · Cloudflare yoksa blok sınırları tahmini olur."), g ? "tamam" : "hata");
  basla.disabled = !g;
}

async function baglan() {
  baglanDugme.disabled = true;
  durumYaz(kasaDurum, "Bağlanılıyor…");
  try { await kasaBaglan(kasaAdres.value, kasaParola.value); kasaGoster(); }
  catch (hata) { kasaGoster(hata.message); kasaDurum.className = "durum hata"; }
  finally { baglanDugme.disabled = false; }
}

// ── Dublaj ayarları ─────────────────────────────────────────────────────────
const dosyaGirdi = h("input", { type: "file", accept: "audio/*,video/*" });
const kaynakDil = h("select", {}, secenekler(dilListesi, ayar.dublajKaynak || "tr"));
const hedefDil = h("select", {}, secenekler(dilListesi, ayar.dublajHedef || "tr"));
const model = h("select", {}, secenekler(MODELLER.map((m) => [m, m]), ayar.model && MODELLER.includes(ayar.model) ? ayar.model : MODELLER[0]));
const sesSec = h("select", {}, secenekler(SESLER.map((s) => [s, s]), ayar.dublajSes || "Charon"));
const stil = h("input", { type: "text", value: ayar.dublajStil || "Doğal, sıcak, sohbet eder gibi; YouTube anlatımı.", placeholder: "Ses yönergesi" });
const basla = h("button", { class: "dugme birincil genis", onclick: calistir }, "🎙 Dublajı oluştur");
const durdur = h("button", { class: "dugme kucuk", hidden: true, onclick: () => { iptalEt = true; } }, "Durdur");
const durum = h("p", { class: "durum" });
const gunluk = h("pre", { class: "gunluk" });
const sonuc = h("div", { class: "kart", hidden: true });
let iptalEt = false;

function yaz(satir) {
  gunluk.textContent += (gunluk.textContent ? "\n" : "") + `[${new Date().toLocaleTimeString("tr-TR")}] ${satir}`;
  gunluk.scrollTop = gunluk.scrollHeight;
}

const videoMu = (dosya) => dosya.type.startsWith("video") || /\.(mp4|mov|m4v|webm|mkv)$/i.test(dosya.name);

/** Dosyanın oynatıcıdaki süresi (sn); okunamazsa 0. Dublaj tam bu uzunlukta yazılır. */
async function medyaSuresi(dosya) {
  const el = document.createElement(videoMu(dosya) ? "video" : "audio");
  const url = URL.createObjectURL(dosya);
  try {
    return await new Promise((coz) => {
      el.preload = "metadata";
      el.onloadedmetadata = () => coz(Number.isFinite(el.duration) ? el.duration : 0);
      el.onerror = () => coz(0);
      setTimeout(() => coz(0), 15000);
      el.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function indirme(blob, ad, etiket) {
  const url = URL.createObjectURL(blob);
  indirmeler.push(url);
  return h("a", { class: "dugme kucuk", href: url, download: ad }, etiket);
}

async function calistir() {
  const dosya = dosyaGirdi.files?.[0];
  if (!dosya) return durumYaz(durum, "Önce bir ses ya da video dosyası seç.", "hata");
  ayarGuncelle({ dublajKaynak: kaynakDil.value, dublajHedef: hedefDil.value, model: model.value, dublajSes: sesSec.value, dublajStil: stil.value });
  basla.disabled = true; durdur.hidden = false; iptalEt = false;
  sonuc.hidden = true; gunluk.textContent = "";
  indirmeler.splice(0).forEach((u) => URL.revokeObjectURL(u));
  durumYaz(durum, "Çalışıyor… Ekranı açık tut.");
  const t0 = performance.now();
  try {
    await ekranAcik(async () => {
      yaz(`Dosya çözülüyor: ${dosya.name} (${(dosya.size / 1048576).toFixed(1)} MB)…`);
      const hedefSure = await medyaSuresi(dosya);
      const { pcm, hiz } = await dosyadanSes(await dosya.arrayBuffer());
      yaz(`Dosya süresi: ${hedefSure ? sureYaz(hedefSure) : "okunamadı"} · çözülen ses: ${sureYaz(pcm.length / hiz)} · ${hiz} Hz`);
      const s = await sestenDublaj({
        kaynakPcm: pcm, kaynakHiz: hiz, hedefSure, dosyaKimligi: `${dosya.name}|${dosya.size}|${dosya.lastModified}`,
        secenek: { kaynakDil: kaynakDil.value, hedefDil: hedefDil.value, dilAdi: DILLER[hedefDil.value],
                   model: model.value, ses: sesSec.value, stil: stil.value },
        bildir: yaz, iptal: () => iptalEt,
      });
      sonucGoster(s, dosya);
      durumYaz(durum, `✅ Tamam (${Math.round((performance.now() - t0) / 1000)} sn).`, "tamam");
    });
  } catch (hata) {
    yaz("❌ " + hata.message);
    durumYaz(durum, "❌ " + hata.message, "hata");
  } finally {
    basla.disabled = !kasaAcik(); durdur.hidden = true;
  }
}

function sonucGoster(s, dosya) {
  const ad = dosya.name.replace(/\.[^.]+$/, "") + `-dublaj-${hedefDil.value}`;
  const wav = wavBlob(s.pcm, s.hiz);
  const sesUrl = URL.createObjectURL(wav);
  indirmeler.push(sesUrl);
  const dublajSes = h("audio", { controls: true, src: sesUrl });
  const fark = Math.abs(s.cikisSure - s.toplam);
  const ayni = fark <= 1 / s.hiz + 1e-9;
  const kaynakMedya = h(videoMu(dosya) ? "video" : "audio", { controls: true, src: URL.createObjectURL(dosya), playsinline: true });
  indirmeler.push(kaynakMedya.src);
  const kaynakSure = h("b", {}, "…");
  kaynakMedya.addEventListener("loadedmetadata", () => { kaynakSure.textContent = sureYaz(kaynakMedya.duration); }, { once: true });

  // Kaynakla birlikte dinleme: kaynak sessiz, dublaj onunla aynı anda çalar.
  const birlikte = h("button", { class: "dugme kucuk", onclick: () => {
    kaynakMedya.muted = true; kaynakMedya.currentTime = 0; dublajSes.currentTime = 0;
    kaynakMedya.play(); dublajSes.play();
  } }, "▶ Kaynakla birlikte oynat (kaynak sessiz)");

  const satirlar = s.bloklar.map((b, i) => h("tr", {},
    h("td", { class: "zaman" }, `${b.bas.toFixed(2)}→${s.yerlesim[i].bas.toFixed(2)}`),
    h("td", {}, b.text), h("td", {}, s.metinler[i]),
    h("td", { class: "zaman" }, s.yerlesim[i].hiz > 1.001 ? `${s.yerlesim[i].hiz.toFixed(2)}×` : "")));
  const dokumMetni = s.ham.map((k) => k[2]).join(" ");

  sonuc.replaceChildren(
    h("h2", {}, "Sonuç"),
    h("div", { class: "sure-kutu" },
      h("div", {}, h("span", {}, "Kaynak dosya"), kaynakSure),
      h("div", {}, h("span", {}, "Çözülen ses"), h("b", {}, sureYaz(s.sesSure))),
      h("div", { class: ayni ? "tamam" : "hata" }, h("span", {}, "Dublaj"), h("b", {}, sureYaz(s.cikisSure)))),
    h("p", { class: "soluk" }, `${s.dolgular.length} dolgu kesildi (dökümden ${s.yazilanDolgu}, sesten ${s.sestenDolgu}) · ${s.bloklar.length} blok · hedef ${sureYaz(s.toplam)} · dublaj farkı ${(fark * 1000).toFixed(2)} ms (${ayni ? "birebir" : "TUTMADI"})`),
    h("label", {}, "Dublaj", dublajSes),
    h("label", {}, "Kaynak", kaynakMedya),
    h("div", { class: "satir" }, birlikte),
    h("div", { class: "satir" },
      indirme(wav, ad + ".wav", "⬇ WAV"),
      indirme(new Blob([s.srt], { type: "text/plain" }), ad + ".srt", "⬇ SRT"),
      indirme(new Blob([s.metinler.join("\n") + "\n"], { type: "text/plain" }), ad + ".txt", "⬇ Dublaj metni"),
      indirme(new Blob([dokumMetni + "\n"], { type: "text/plain" }), ad + "-dokum.txt", "⬇ Ham döküm")),
    h("ul", { class: "notlar" }, s.notlar.map((n) => h("li", {}, n))),
    h("details", {}, h("summary", {}, "Ham döküm (dökümde yazan dolgular kırmızı)"),
      h("p", {}, s.ham.flatMap((k, i) => [i ? " " : "", s.dolgular.some((d) => d[0] === k[0] && d[1] === k[1])
        ? h("span", { class: "dolgu" }, k[2]) : k[2]]))),
    h("details", {}, h("summary", {}, `Bloklar (${s.bloklar.length})`),
      h("div", { class: "tablo-kap" }, h("table", { class: "tablo" },
        h("thead", {}, h("tr", {}, h("th", {}, "Orijinal → dublaj (sn)"), h("th", {}, "Orijinal"), h("th", {}, "Dublaj"), h("th", {}, "Hız"))),
        h("tbody", {}, satirlar)))),
  );
  sonuc.hidden = false;
  sonuc.scrollIntoView({ behavior: "smooth", block: "start" });
}

// ── Sayfa ───────────────────────────────────────────────────────────────────
kok.append(
  h("section", { class: "kart" }, h("h2", {}, "1 · Kasa"), kasaDurum, kasaFormu, h("div", { class: "satir" }, baglanDugme, ayrilDugme)),
  h("section", { class: "kart" }, h("h2", {}, "2 · Kaynak ve ses"),
    h("label", {}, "Ses ya da video dosyası", dosyaGirdi),
    h("div", { class: "izgara-2" }, h("label", {}, "Konuşma dili", kaynakDil), h("label", {}, "Dublaj dili", hedefDil)),
    h("p", { class: "soluk" }, "Diller aynıysa çeviri yapılmaz: 'ııı'ları kesilmiş metin yeniden seslendirilir."),
    h("div", { class: "izgara-2" }, h("label", {}, "Gemini ses modeli", model), h("label", {}, "Ses", sesSec)),
    h("label", {}, "Ses yönergesi", stil),
    basla, h("div", { class: "satir" }, durdur), durum, gunluk),
  sonuc,
  h("p", { class: "alt-not" }, "Test sürümü · anahtarlar kasada durur · dosya bu cihazdan çıkmaz, yalnız ses parçaları servislere gider."),
);
kasaGoster();
if (kasaAcik()) kasaYenile().then(() => kasaGoster()).catch((hata) => durumYaz(kasaDurum, "Kasa: " + hata.message, "hata"));
