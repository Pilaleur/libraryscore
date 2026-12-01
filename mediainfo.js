// mediainfo.js
// Lecture des fichiers vidéo du NAS par MediaInfo, et mémoire des MediaInfo déjà lus (refonte, étape 3, 08/11/2026).
// Avant, ce code était dans preparer-uploads.js, et la base du NAS devait charger Préparer les uploads pour lire un fichier.
//
//   lire(f)              MediaInfo d'un fichier { complet, taille } : repris de la mémoire si le fichier n'a pas changé
//                        (même chemin, même taille, même date), sinon lu sur le NAS (seul l'en-tête du fichier est lu)
//   debitsDe(mi)         faits techniques d'un MediaInfo (« faits v2 » : débits, bits, HDR, encodeur, pistes audio…)
//   faitsEnMemoire(chemin, taille, modifie)   faits d'un fichier déjà lu, sans toucher au NAS (null si absent de la mémoire)
//   relireDebits(chemin) faits d'un fichier, MediaInfo relancé
//   + l'interprétation commune : resolution, tagHdr, codecAudio, canaux, encodeur, varianteFr, estFr, estForce, largeurAffichee
//
// Mémoire : cache-mediainfo.json (dans le dossier des scripts). Elle reprend automatiquement, une seule fois, la partie
// MediaInfo de l'ancien cache-uploads.json (la partie TMDB va dans cache-tmdb.json, voir analyse-fichiers.js) ;
// l'ancien fichier est alors renommé cache-uploads.json.migre (à supprimer une fois la vérification faite).
// Supprimer cache-mediainfo.json force la relecture de tous les fichiers sur le NAS (long).
//
// Les fiches C411 ont leur propre lecteur (interface/lecteur-mediainfo.js) : là, le MediaInfo est un TEXTE collé dans
// la fiche (anglais ou français, colonnes, cadres, BDInfo), ici c'est la sortie JSON de MediaInfo sur le vrai fichier.
// Les deux donnent les mêmes faits (mêmes noms de HDR, débit vidéo = taille réelle de la piste ÷ durée, mêmes pistes audio),
// et la langue des pistes est lue par la même fonction (lireLangue de lecteur-mediainfo.js, dans faitsBase).

const config = require("./config.js"); // en premier : réglages et dossier des scripts (lot 3c)
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const BASE = process.env.CS_BASE || __dirname;
const LM = require(path.join(__dirname, "interface", "lecteur-mediainfo.js")); // sous-titres : même lecture que les fiches C411
// MediaInfo en ligne de commande : le paquet « mediainfo » du NUC (ou le chemin donné par MEDIAINFO)
const MEDIAINFO = [process.env.MEDIAINFO, "mediainfo"].filter(Boolean);
const sansAccents = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const num = (v) => (v === undefined || v === null || v === "" ? 0 : Number(String(v).split(/[ /]/)[0]) || 0);

// ---------- MediaInfo ----------
let cheminMediaInfo = null;
function executerMediaInfo(exe, fichier) {
  return new Promise((resolve, reject) => {
    execFile(exe, ["--Output=JSON", fichier], { maxBuffer: 50 * 1024 * 1024, windowsHide: true }, (err, sortie) => {
      if (err) reject(err); else resolve(sortie);
    });
  });
}
async function trouverMediaInfo() {
  for (const exe of MEDIAINFO) {
    if (exe !== "mediainfo" && !fs.existsSync(exe)) continue;
    try { await executerMediaInfo(exe, "--Version"); return exe; } catch (e) { /* suivant */ }
  }
  return null;
}
async function lireMediaInfo(fichier) {
  const json = JSON.parse(await executerMediaInfo(cheminMediaInfo, fichier));
  const pistes = [].concat(json.media?.track || json[0]?.media?.track || []);
  return {
    general: pistes.find((p) => p["@type"] === "General") || {},
    video: pistes.find((p) => p["@type"] === "Video") || null,
    audios: pistes.filter((p) => p["@type"] === "Audio"),
    textes: pistes.filter((p) => p["@type"] === "Text"),
  };
}

// ---------- Interprétation technique ----------
// Débits et faits d'un fichier lus dans MediaInfo (« faits v2 », 08/11/2026, pour la nouvelle notation) :
//   global, vidéo, audio (kb/s) comme avant, plus :
//   - vidéo : débit = TAILLE RÉELLE DE LA PISTE ÷ durée (« Stream size »), comme pour les fiches C411 ; l'étiquette « Bit rate »
//     (parfois fausse, écrite à l'encodage) est gardée à part ; si la taille manque ou paraît absurde (plus de 3 fois l'étiquette) :
//     l'étiquette ; sinon global moins l'audio (« estime ») ;
//   - conteneur (Matroska, AVI, MPEG-4…), bits (8 / 10), HDR (SDR, HDR10, HDR10+, HLG, DV + HDR10, DV + HDR10+, DV seul),
//     encodeur (Writing library) et réglages d'encodage utiles à la note (subme, me, trellis, rd, ref, bframes, rc-lookahead,
//     plus CRF / débit visé / passes, psy-rd, aq, SAO pour information : environ 150 octets, le reste n'est pas gardé) ;
//   - chaque piste audio : langue complète (« fr-CA »), titre, genre de service (audiodescription, commentaire), format exact
//     (« E-AC-3 JOC », « DTS XLL », « MLP FBA 16-ch ») et nom commercial (« Dolby Digital Plus with Dolby Atmos »).
// v: 2 marque les faits complets (base-nas.js complète les anciennes entrées, depuis la mémoire des MediaInfo).
// v: 3 (lot VOSTFR, 11/11/2026) : en plus, les sous-titres intégrés au fichier (« st » : langue, forcés, SDH), lus par la même
// fonction que ceux des fiches C411 (lireSousTitre de interface/lecteur-mediainfo.js). Les .srt posés à côté ne comptent pas.
// v: 4 (12/11/2026) : en plus, « par » pour un fichier anamorphique (rapport des pixels : largeur affichée ÷ largeur stockée,
// comme largeurAffichee), pour la note maximale d'après les pixels réels (interface/note.js). Complété depuis la mémoire.
// v: 5 (18/11/2026, notation poussée) : en plus, les réglages qui jouent sur le détail et le débit (deblock, psy-rdoq, psy,
// strong-intra-smoothing, VBV) et « maxfall » (HDR : luminosité moyenne de l'image la plus lumineuse, cd/m²). Complété depuis la mémoire.
// v: 6 (22/11/2026, Ton équipement) : en plus, « dvp » (profil Dolby Vision), « d3 » (3D) et le format de chaque sous-titre
// (« img » : « pgs », « vobsub » ou false). Complété depuis la mémoire.
// Environ 0,5 à 1 Ko par fichier dans base-nas.json (selon le nombre de pistes audio).
const REGLAGES_UTILES = new Set(["subme", "me", "trellis", "rd", "ref", "bframes", "rc-lookahead", "rc_lookahead", "rc", "crf", "bitrate", "stats-read", "pass",
  "psy-rd", "psy_rd", "aq-mode", "aq-strength", "aq", "sao", "no-sao",
  "deblock", "no-deblock", "psy-rdoq", "psy", "strong-intra-smoothing", "no-strong-intra-smoothing", "vbv-maxrate", "vbv_maxrate"]);
function reglagesUtiles(texte) {
  if (!texte) return null;
  const garde = String(texte).split(/\s\/\s/).map((x) => x.trim()).filter((x) => REGLAGES_UTILES.has(x.split("=")[0].trim()));
  return garde.length ? garde.join(" / ").slice(0, 500) : null;
}
const HDR_V2 = { "DV.HDR10PLUS": "DV + HDR10+", "DV.HDR10": "DV + HDR10", DV: "DV seul", HDR10PLUS: "HDR10+", HDR10: "HDR10", HDR: "HLG" };
function debitsDe(mi) {
  if (!mi) return null;
  const kb = (x) => (Number(x) > 0 ? Math.round(Number(x) / 1000) : null);
  const g = mi.general || {}, v = mi.video || null;
  const dureeG = Number(g.Duration) || 0;
  const audios = (mi.audios || []).map((a) => {
    const dA = Number(a.Duration) || dureeG;
    const mesure = Number(a.StreamSize) > 0 && dA > 0 ? Math.round(Number(a.StreamSize) * 8 / dA / 1000) : null;
    // genre de service (AC3 / E-AC3 : « VI » = malvoyants, « CO » = commentaire) et drapeaux MKV (« Visual impaired : Yes »…)
    const drapeaux = Object.entries(a).filter(([k, x]) => /impair|comment/i.test(k) && /^(yes|oui|1)$/i.test(String(x))).map(([k]) => k);
    const service = [a.ServiceKind_String || a.ServiceKind, ...drapeaux].filter(Boolean).join(" ") || null;
    const plus = String(a.Format_AdditionalFeatures || "").trim();
    return {
      langue: String(a.Language || "").slice(0, 2).toLowerCase() || "?", code: a.Language ? String(a.Language).slice(0, 12) : null,
      format: codecAudio(a).tag, brut: [a.Format, plus].filter(Boolean).join(" ").slice(0, 40) || null,
      commercial: a.Format_Commercial_IfAny ? String(a.Format_Commercial_IfAny).slice(0, 60) : null,
      canaux: canaux(a), debit: kb(a.BitRate) ?? mesure ?? kb(a.BitRate_Nominal || a.BitRate_Maximum),
      titre: a.Title ? String(a.Title).slice(0, 60) : null, service: service ? service.slice(0, 60) : null,
    };
  });
  let global = kb(g.OverallBitRate);
  if (!global && Number(g.FileSize) > 0 && dureeG > 0) global = Math.round(Number(g.FileSize) * 8 / dureeG / 1000);
  // vidéo : taille réelle de la piste ÷ durée, sinon l'étiquette, sinon global moins l'audio
  const etiquette = kb(v?.BitRate || v?.BitRate_Nominal);
  const dV = Number(v?.Duration) || dureeG;
  const mesure = Number(v?.StreamSize) > 0 && dV > 0 ? Math.round(Number(v.StreamSize) * 8 / dV / 1000) : null;
  const fiable = mesure && (!etiquette || (mesure < etiquette * 3 && mesure > etiquette / 3));
  let video = fiable ? mesure : etiquette, estime = false, source = fiable ? "taille" : etiquette ? "etiquette" : null;
  if (!video && global) { video = global - audios.reduce((t, a) => t + (a.debit || 0), 0); estime = true; source = "estime"; }
  // sous-titres intégrés (drapeaux MKV « Forced », « Hearing impaired » ; titre « Forcés », « SDH »…)
  const st = LM.unique((mi.textes || []).map((t) => {
    const drapeaux = Object.entries(t).filter(([k, x]) => /impair/i.test(k) && /^(yes|oui|1)$/i.test(String(x))).map(() => "hearing impaired");
    return LM.lireSousTitre(t.Language, t.Title, [t.ServiceKind_String || t.ServiceKind, ...drapeaux].filter(Boolean).join(" "), t.Forced, [t.Format, t.CodecID].filter(Boolean).join(" "));
  }));
  // anamorphique : rapport des pixels (absent pour des pixels carrés)
  const lA = v ? largeurAffichee(v) : 0, lS = v ? num(v.Width) : 0;
  const par = lS > 0 && lA > 0 && Math.abs(lA / lS - 1) > 0.03 && lA / lS > 0.5 && lA / lS < 2.5 ? Math.round(lA / lS * 1000) / 1000 : null;
  const lib = v ? String(v.Encoded_Library || [v.Encoded_Library_Name, v.Encoded_Library_Version].filter(Boolean).join(" ") || "").trim() : "";
  // v 6 (22/11/2026, Ton équipement) : profil Dolby Vision (« dvp » : 7 = double couche), 3D (« d3 ») et format des sous-titres (« img »)
  const dvp = v ? Number(tagHdr(v).profil) || null : null;
  const d3 = !!v && (/MVC/i.test(String(v.Format || "")) || Number(v.MultiView_Count) >= 2 || /stereo high/i.test(String(v.Format_Profile || "")));
  return {
    v: 6, ...(par ? { par } : {}), ...(dvp ? { dvp } : {}), ...(d3 ? { d3: true } : {}), ...(num(v?.MaxFALL || v?.MaxFALL_Original) > 0 ? { maxfall: num(v.MaxFALL || v.MaxFALL_Original) } : {}),
    global, video: video > 0 ? video : null, videoEstime: estime, videoMesure: source, videoEtiquette: etiquette,
    conteneur: g.Format ? String(g.Format).slice(0, 30) : null, bits: num(v?.BitDepth) || null,
    hdr: v ? HDR_V2[tagHdr(v).tag] || "SDR" : null,
    lib: lib ? lib.slice(0, 80) : null, reglages: reglagesUtiles(v?.Encoded_Library_Settings),
    audios, st,
  };
}
function canaux(a) {
  const n = num(a.Channels);
  return { 1: "1.0", 2: "2.0", 3: "2.1", 6: "5.1", 7: "6.1", 8: "7.1" }[n] || (n ? `${n}ch` : "?");
}
function codecAudio(a) {
  const f = String(a.Format || "").toUpperCase();
  const plus = String(a.Format_AdditionalFeatures || "").toUpperCase();
  const com = String(a.Format_Commercial_IfAny || a.Format_Commercial || "").toUpperCase();
  const atmos = /ATMOS|JOC|16-CH/.test(plus + " " + com);
  if (f === "E-AC-3") return { tag: atmos ? "EAC3.ATMOS" : "EAC3", lossless: false };
  if (f === "AC-3") return { tag: "AC3", lossless: false };
  if (f === "DTS") {
    if (/XLL X|DTS:X|DTS-X/.test(plus + " " + com)) return { tag: "DTSX", lossless: true };
    if (/XLL|MASTER AUDIO/.test(plus + " " + com)) return { tag: "DTS.HD.MA", lossless: true };
    return { tag: "DTS", lossless: false };
  }
  if (f === "MLP FBA" || f === "TRUEHD" || /TRUEHD/.test(com)) return { tag: atmos ? "TRUEHD.ATMOS" : "TRUEHD", lossless: true };
  if (f === "AAC") return { tag: "AAC", lossless: false };
  if (f === "OPUS") return { tag: "OPUS", lossless: false };
  if (f === "VORBIS") return { tag: "VORBIS", lossless: false };
  if (f === "MPEG AUDIO") return { tag: "MP3", lossless: false };
  if (f === "PCM") return { tag: "LPCM", lossless: true };
  return { tag: f || "?", lossless: f === "FLAC", inconnu: true };
}
const estFr = (p) => /^fr/i.test(p.Language || "") || /\b(vff|vfq|vfi|vfb|vf|truefrench|fran[cç]ais|french)\b/i.test(p.Title || "");
function varianteFr(p) {
  const t = sansAccents(String(p.Title || "")).toUpperCase();
  const l = String(p.Language || "").toLowerCase();
  if (/TRUEFRENCH/.test(t)) return "TRUEFRENCH";
  if (/\bVFQ\b|QUEBEC|CANAD/.test(t) || l === "fr-ca") return "VFQ";
  if (/\bVFB\b|BELG/.test(t) || l === "fr-be") return "VFB";
  if (/\bVFI\b|INTERNATIONAL/.test(t)) return "VFI";
  if (/\bVFF\b|FRANCE/.test(t) || l === "fr-fr") return "VFF";
  if (/\bVOF\b/.test(t)) return "VOF";
  return null;
}
const estForce = (p) => /yes/i.test(p.Forced || "") || /forc/i.test(p.Title || "");

// Largeur réellement affichée : un fichier « anamorphique » (ex. 1440x1080 ou 1440x816 étiré à l'affichage)
// est stocké plus étroit qu'il n'est affiché ; c'est la largeur affichée qui compte (comme sur C411)
function largeurAffichee(v) {
  const l = num(v.Width), h = num(v.Height);
  const par = Number(v.PixelAspectRatio) || 0;
  const dar = Number(v.DisplayAspectRatio) || 0;
  if (par && Math.abs(par - 1) > 0.01) return Math.round(l * par);
  if (dar && h && Math.abs(dar - l / h) > 0.02) return Math.round(h * dar);
  return l;
}
function resolution(v) {
  const l = Math.max(num(v.Width), largeurAffichee(v)), h = num(v.Height);
  if (l >= 3600 || h >= 2000) return "2160p";
  if (l >= 1800 || h >= 1000) return "1080p";
  if (l >= 1200 || h >= 700) return "720p";
  return "SD";
}
function tagHdr(v) {
  const f = String(v.HDR_Format || "") + " " + String(v.HDR_Format_Compatibility || "") + " " + String(v.HDR_Format_Profile || "");
  const dv = /Dolby Vision/i.test(f);
  const hdr10plus = /2094|HDR10\+/i.test(f);
  const hdr10 = /2086|HDR10/i.test(f) || hdr10plus;
  const profil = (f.match(/dvhe\.0?(\d)/i) || [])[1] || null;
  if (dv && hdr10) return { tag: hdr10plus ? "DV.HDR10PLUS" : "DV.HDR10", dv, profil };
  if (dv) return { tag: "DV", dv, profil };
  if (hdr10plus) return { tag: "HDR10PLUS" };
  if (hdr10) return { tag: "HDR10" };
  if (/HLG/i.test(f) || /HLG|arib/i.test(String(v.transfer_characteristics || ""))) return { tag: "HDR" };
  return { tag: null };
}
function encodeur(v) {
  const lib = (String(v.Encoded_Library_Name || "") + " " + String(v.Encoded_Library || "")).toLowerCase();
  if (/nvenc|nvencc|quicksync|qsv|amf|vce|hardware/.test(lib)) return "GPU";
  if (/x265/.test(lib)) return "x265";
  if (/x264/.test(lib)) return "x264";
  if (/svt|aom|rav1e/.test(lib)) return "AV1enc";
  return null;
}

// ---------- Mémoire des MediaInfo (cache-mediainfo.json) ----------
// Clé : « chemin|taille|date de modification » ; une seule entrée par chemin (les anciennes versions du fichier sont oubliées).
const FICHIER_MEMOIRE = path.join(BASE, "cache-mediainfo.json");
const FICHIER_TMDB = path.join(BASE, "cache-tmdb.json");
const ANCIENNE_MEMOIRE = path.join(BASE, "cache-uploads.json");
const stats = { miMemoire: 0, miLus: 0, tmdbMemoire: 0, tmdbCherches: 0 };
let memoire = null;
const ecrireJson = (fichier, contenu) => { fs.writeFileSync(fichier + ".tmp", JSON.stringify(contenu), "utf8"); fs.renameSync(fichier + ".tmp", fichier); };
// Une seule fois : cache-uploads.json (MediaInfo + fiches TMDB) -> cache-mediainfo.json + cache-tmdb.json
function migrerAncienneMemoire() {
  if (!fs.existsSync(ANCIENNE_MEMOIRE) || fs.existsSync(FICHIER_MEMOIRE)) return false;
  let m;
  try { m = JSON.parse(fs.readFileSync(ANCIENNE_MEMOIRE, "utf8")); } catch (e) { console.log(`  (ancienne mémoire cache-uploads.json illisible : ${e.message})`); return false; }
  ecrireJson(FICHIER_MEMOIRE, { version: 1, mediainfo: m.mediainfo || {} });
  if (!fs.existsSync(FICHIER_TMDB)) ecrireJson(FICHIER_TMDB, { version: m.version ?? null, tmdb: m.tmdb || {} });
  fs.renameSync(ANCIENNE_MEMOIRE, ANCIENNE_MEMOIRE + ".migre");
  console.log(`Mémoire reprise de cache-uploads.json : ${Object.keys(m.mediainfo || {}).length} MediaInfo -> cache-mediainfo.json, ${Object.keys(m.tmdb || {}).length} fiches TMDB -> cache-tmdb.json.`);
  return true;
}
function chargerMemoire() {
  if (memoire) return memoire;
  migrerAncienneMemoire();
  try { memoire = { mediainfo: JSON.parse(fs.readFileSync(FICHIER_MEMOIRE, "utf8")).mediainfo || {} }; }
  catch (e) { memoire = { mediainfo: {} }; }
  return memoire;
}
function sauverMemoire() {
  if (!memoire) return;
  try { ecrireJson(FICHIER_MEMOIRE, { version: 1, mediainfo: memoire.mediainfo }); } catch (e) { console.log(`\n  (mémoire des MediaInfo non enregistrée : ${e.message})`); }
}
// MediaInfo prêt à servir (lève une erreur s'il n'est pas installé)
async function preparer() {
  if (!cheminMediaInfo) cheminMediaInfo = await trouverMediaInfo();
  if (!cheminMediaInfo) throw new Error("MediaInfo introuvable (paquet « mediainfo » : sudo apt install mediainfo ; déjà dans l'image Docker).");
  chargerMemoire();
}
// MediaInfo d'un fichier f = { complet, taille } : mémoire si le fichier n'a pas changé, sinon lecture sur le NAS
async function lire(f) {
  chargerMemoire();
  let date = 0;
  try { date = Math.round(fs.statSync(f.complet).mtimeMs); } catch (e) { /* */ }
  const cle = `${f.complet}|${f.taille}|${date}`;
  if (memoire.mediainfo[cle]) { stats.miMemoire++; return memoire.mediainfo[cle]; }
  await preparer();
  const mi = await lireMediaInfo(f.complet);
  for (const k of Object.keys(memoire.mediainfo)) if (k.startsWith(f.complet + "|")) delete memoire.mediainfo[k];
  memoire.mediainfo[cle] = mi;
  stats.miLus++;
  return mi;
}
// Faits d'un fichier déjà lu (chemin, taille, modifie : ceux de la base du NAS), sans toucher au NAS ; null si absent
function faitsEnMemoire(chemin, taille, modifie) {
  const mi = chargerMemoire().mediainfo[`${chemin}|${taille}|${modifie}`];
  return mi ? debitsDe(mi) : null;
}
// Faits d'un seul fichier, MediaInfo relancé
async function relireDebits(fichier) {
  await preparer();
  return debitsDe(await lireMediaInfo(fichier));
}

module.exports = { lire, preparer, debitsDe, faitsEnMemoire, relireDebits, sauverMemoire, chargerMemoire, migrerAncienneMemoire, stats,
  lireMediaInfo, resolution, tagHdr, codecAudio, canaux, encodeur, varianteFr, estFr, estForce, largeurAffichee, FICHIER_TMDB };
