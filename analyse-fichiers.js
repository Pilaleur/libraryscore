// analyse-fichiers.js
// Analyse d'un fichier vidéo du NAS : nom, MediaInfo, fiche TMDB, titre au format C411 et contrôles des règles de C411
// (refonte, étape 3, 08/11/2026). Utilisée par la base du NAS (base-nas.js) et par Préparer les uploads (preparer-uploads.js).
// Avant, tout ce code était dans preparer-uploads.js.
//
//   scanner(racine, dossier, "", liste)    fichiers vidéo d'un dossier (≥ 50 Mo, sans les échantillons)
//   initialiserAnalyse(rl)                 MediaInfo, anciens .torrent, clé TMDB, mémoires ; renvoie les corrections TMDB
//   analyserFichier(f, corrections)        { nom (titre C411), statut, erreurs, alertes, n (nom lu), oeuvre (TMDB), mi, attendu… }
//   sauverMemoire()                        enregistre les mémoires (MediaInfo et fiches TMDB)
//
// D'où viennent les informations d'un fichier :
//   1. son nom (et celui de son dossier s'il est plus complet) ;
//   2. MediaInfo (mediainfo.js, avec sa mémoire cache-mediainfo.json) ;
//   3. les noms d'origine : torrent de qBittorrent qui partage le fichier, anciens .torrent de même taille
//      (anciens-torrents.js), titre caché du MKV, titre de la piste vidéo, NFO à côté du fichier ;
//   4. la fiche TMDB : correction à la main (tmdb-corrections.txt, ou page Préparer les uploads), sinon la fiche de Plex
//      (base du NAS), sinon une recherche TMDB par le titre et l'année.
// Mémoire des fiches TMDB trouvées : cache-tmdb.json (VERSION_RECONNAISSANCE augmentée -> fiches recherchées à nouveau).
//
// CORRECTIONS À LA MAIN : fichier tmdb-corrections.txt (dans le dossier des scripts), une ligne par fichier :
//     Matrix 2.mkv = https://www.themoviedb.org/movie/604
//   (nom exact du fichier ou du dossier d'un pack, « = », puis le lien de la fiche TMDB ou movie/604, tv/1399)

const config = require("./config.js"); // en premier : réglages et dossier des scripts (lot 3c)
const fs = require("fs");
const path = require("path");
const MI = require(path.join(__dirname, "mediainfo.js"));
// anciens .torrent (anciens-torrents.js) : facultatif depuis le lot 4d (absent de l'outil diffusé : rien d'ancien)
const A = (() => {
  const f = path.join(__dirname, "anciens-torrents.js");
  if (!fs.existsSync(f)) return { taillesDossier: () => new Map(), anciensTracker: () => [] };
  return require(f);
})();
const { resolution, tagHdr, codecAudio, canaux, encodeur, varianteFr, estFr, estForce, largeurAffichee } = MI;

// ---- Réglages ----
const BASE = process.env.CS_BASE || __dirname;
const DOSSIERS = config.dossiers(); // dossiers Films / Séries : configuration/reglages.json (lot 4a)
const TMDB_API = process.env.TMDB_URL || "https://api.themoviedb.org/3";
// ------------------

const EXT_VIDEO = new Set([".mkv", ".mp4", ".m4v", ".avi", ".ts", ".m2ts", ".mov", ".wmv", ".flv"]);
const EXT_AUTORISEES = new Set([".mkv", ".mp4", ".m4v", ".avi", ".ts", ".m2ts"]);
// Sous-dossiers ignorés : dossiers techniques du NAS + ceux des réglages (Réglages, étape « Dossiers » ; 15/11/2026, point 12 de la revue)
const IGNORES = config.dossiersIgnores();
const TAILLE_MIN = 50 * 1024 * 1024;

const TEAMS_BANNIES = ["wawacity", "k0re", "kore", "p2p", "rarbg", "wawa", "fyr3n", "arkas", "r3z", "byplex", "webvision", "agroaqc"];
const TEAMS_SURVEILLEES = ["mickey"];
const EDITIONS = [
  [/\bextended\b/i, "EXTENDED"], [/\buncut\b/i, "UNCUT"], [/\btheatrical\b/i, "THEATRICAL"],
  [/\bdirector'?s[ .]?cut\b|\bdc\b/i, "DC"], [/\bimax\b/i, "IMAX"], [/\bopen[ .]?matte\b/i, "OPEN.MATTE"],
  [/\bhybrid\b/i, "HYBRID"], [/\bunrated\b/i, "UNRATED"], [/\bremastered\b/i, "REMASTERED"],
  [/\b3d\b/i, "3D"], [/\breal[ .]proper\b/i, "REAL.PROPER"], [/\bproper\b/i, "PROPER"],
  [/\brepack\b/i, "REPACK"], [/\brerip\b/i, "RERIP"],
];
// Débits vidéo minimums (kb/s) selon le guide C411
// Tag de langue d'un film dont la VERSION ORIGINALE est en français (pas de doublage, donc pas de VFF/VFQ).
// À adapter si le wiki C411 demande un autre tag (ex. "VOF").
const TAG_VO_FRANCAISE = "FRENCH";
const DEBITS_MIN = { "1080p|x264": 2500, "1080p|x265": 1200, "1080p|AV1": 800, "2160p|x265": 2800, "2160p|AV1": 2200, "SD|XVID": 1500 };

// ---------- Outils ----------
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const sansAccents = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const go = (o) => (o / 1024 ** 3).toFixed(2).replace(".", ",") + " Go";
const num = (v) => (v === undefined || v === null || v === "" ? 0 : Number(String(v).split(/[ /]/)[0]) || 0);

// Titre au format C411 : sans accents ni caractères spéciaux, mots séparés par des points
function titrePoints(titre) {
  return sansAccents(titre)
    .replace(/&/g, " and ")
    .replace(/[^A-Za-z0-9]+/g, ".")
    .replace(/\.+/g, ".")
    .replace(/^\.|\.$/g, "");
}

// ---------- Lecture du NAS ----------
function scanner(racine, dossier, relatif, resultats) {
  let entrees;
  try { entrees = fs.readdirSync(dossier, { withFileTypes: true }); }
  catch (e) { console.log(`  (dossier illisible, ignoré : ${dossier})`); return; }
  for (const e of entrees) {
    if (e.name.startsWith(".")) continue;
    const complet = path.join(dossier, e.name);
    const rel = relatif ? `${relatif}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!IGNORES.has(e.name)) scanner(racine, complet, rel, resultats); continue; }
    if (!EXT_VIDEO.has(path.extname(e.name).toLowerCase()) || /\bsample\b/i.test(e.name)) continue;
    try {
      const taille = fs.statSync(complet).size;
      if (taille >= TAILLE_MIN) resultats.push({ racine, rel, nom: e.name, taille, complet });
    } catch (err) { /* inaccessible */ }
  }
}

// ---------- Anciens .torrent : noms d'origine des releases ----------
// Leur nom est le nom d'ORIGINE de la release, même si le fichier a été renommé depuis sur le NAS. Ils sont retrouvés
// par la taille exacte du fichier. Lus dans anciens-torrents.json (anciens-torrents.js), ou dans les dossiers tant que
// l'import n'est pas fait.
const nomsAnciens = new Map(); // taille -> [{ origine, texte, type }]
const torrentDe = new Map();   // taille -> { id, nom, videos } : l'ancien torrent qui contenait ce fichier
function chargerAnciensTorrents() {
  nomsAnciens.clear(); torrentDe.clear();
  let nb = 0;
  for (const t of A.anciensTracker()) {
    nb++;
    const videos = t.f.map(([chemin, taille]) => ({ nom: String(chemin).split("/").pop(), taille }))
      .filter((x) => EXT_VIDEO.has(path.extname(x.nom).toLowerCase()) && x.taille >= TAILLE_MIN);
    const infoTorrent = { id: path.join(t.d, t.fichier), nom: t.nom, videos };
    for (const v of videos) {
      if (!torrentDe.has(v.taille)) torrentDe.set(v.taille, infoTorrent);
      if (nomsAnciens.has(v.taille)) continue;
      const textes = [];
      // Pour un torrent de plusieurs fichiers (saison), le nom du fichier précise l'épisode
      if (t.f.length > 1) textes.push({ origine: "ancien .torrent", texte: v.nom.replace(/\.[a-z0-9]{2,4}$/i, ""), type: "release" });
      textes.push({ origine: "ancien .torrent", texte: t.nom.replace(/\.[a-z0-9]{2,4}$/i, ""), type: "release" });
      nomsAnciens.set(v.taille, textes);
    }
  }
  return nb;
}

// ---------- Analyse du nom actuel ----------
const MARQUEURS = /\b(2160p|1080p|720p|576p|480p|4k|uhd|multi|vff|vfq|vfi|vf2|vfb|vof|vf|vostfr|truefrench|french|subfrench|bluray|blu ray|bdrip|brrip|webrip|web dl|webdl|web|hdtv|dvdrip|hdlight|4klight|remux|x264|x265|h264|h265|hevc|avc|10bit|10bits|hdr|hdr10|dv|ac3|eac3|aac|dts|repack|proper|extended|unrated|remastered|custom|integrale|complete|mkv|mp4|avi)\b/i;

function analyserNom(nom) {
  let s = nom.replace(/\.[a-z0-9]{2,4}$/i, "");
  // Team : le dernier mot après un tiret ("...x265-QTZ" ou "... x265 - QTZ"), s'il ne ressemble pas à une étiquette technique
  let team = (s.match(/-\s*([A-Za-z0-9@]+)\s*$/) || [])[1] || null;
  if (team && (MARQUEURS.test(team) || /^(\d+|dl|rip|ray|hd|ma|x)$/i.test(team))) team = null;
  // Pas une team : un code d'épisode (« ...-S03E02 ») ou le titre d'un épisode (« S03E01 - Nuit ») :
  // un nom de release avec team contient toujours des étiquettes techniques (1080p, x264, WEB...)
  if (team && (/^S\d{1,2}E\d{1,4}$/i.test(team) || !MARQUEURS.test(s.slice(0, s.lastIndexOf("-")).replace(/[._]+/g, " ")))) team = null;
  if (team) s = s.slice(0, s.lastIndexOf("-"));
  // Sinon, team entre crochets : à la fin ("... x265 [GWEN]") ou au début ("[Tsundere-Raws] Titre ...")
  if (!team) {
    const crochet = (x) => {
      if (!x || /\s/.test(x.trim())) return null;
      const t = x.trim();
      if (MARQUEURS.test(t.replace(/[-_]/g, " ")) || /^(fr|en|vo|vf|st|sub|multi)([-_ ]|$)/i.test(t) || /\d{3,4}p$/i.test(t) || /^\d+$/.test(t)) return null;
      return t;
    };
    team = crochet((s.match(/\[([^\]]+)\]\s*$/) || [])[1]) || crochet((s.match(/^\s*\[([^\]]+)\]/) || [])[1]);
  }
  // Sinon, team collée à la fin sans tiret (« ... 1080p x265 10Bits T0M ») : dernier mot, s'il suit une étiquette
  // technique et n'en est pas une lui-même
  if (!team) {
    const mots = s.replace(/[._]+/g, " ").trim().split(/\s+/);
    const der = mots[mots.length - 1] || "", avant = mots[mots.length - 2] || "";
    const pasTeam = /^(\d+|dl|rip|ray|hd|ma|x|br|vo|vf|fr|en|eng|sub|subs|dual|audio|light|bits|final|cut|version|edition|imax|doc|s\d{1,2}(e\d{1,4})?|e\d{1,4})$/i;
    if (mots.length >= 4 && /^[A-Za-z0-9@]{2,15}$/.test(der) && !MARQUEURS.test(der) && !pasTeam.test(der)
      && (MARQUEURS.test(avant) || /^\d{1,2}bits?$/i.test(avant))) {
      team = der;
      s = s.slice(0, s.lastIndexOf(der));
    }
  }
  // un code d'épisode entre crochets (« [S03E01] ») est gardé ; le reste entre crochets est retiré
  s = s.replace(/\[([^\]]*)\]/g, (m, x) => (/^\s*S\d{1,2}\s?E\d{1,4}\s*$/i.test(x) ? ` ${x} ` : " ")).replace(/[._]+/g, " ").replace(/[()"«»]/g, " ").replace(/\s+/g, " ").trim();
  const se = s.match(/\bS(\d{1,2})\s?E(\d{1,4})\b/i);
  const saisonSeule = s.match(/\bS(\d{1,2})\b(?!\s?E\d)/i); // « ...S03.MULTI... » (nom d'un pack de saison)
  const an = s.match(/\b(19[2-9]\d|20[0-4]\d)\b/);
  const coupures = [];
  for (const m of [se, saisonSeule, an, s.match(MARQUEURS)]) if (m && m.index > 0) coupures.push(m.index);
  let titre = (coupures.length ? s.slice(0, Math.min(...coupures)) : s).replace(/\s+-\s*$/, "").trim();
  // Nom qui commence par l'épisode (« S03 E01 La servante écarlate - Nuit ») : le titre est ce qui suit,
  // jusqu'au tiret qui annonce le titre de l'épisode
  if (se && se.index === 0) {
    const reste = s.slice(se[0].length);
    const fin = [reste.match(/\b(19[2-9]\d|20[0-4]\d)\b/), reste.match(MARQUEURS)].filter(Boolean).map((m) => m.index);
    titre = (fin.length ? reste.slice(0, Math.min(...fin)) : reste).split(/\s+-\s+|^\s*-\s+/)[0].replace(/\s+-\s*$/, "").replace(/^\s*-\s*/, "").trim();
  }

  // Source
  let source = null, sourceBR = false;
  const t = " " + s.toUpperCase() + " ";
  const uhd = /\bUHD\b/.test(t) && /\bBLU[ -]?RAY\b|\bBDRIP\b/.test(t);
  if (/\bREMUX\b/.test(t)) source = (uhd ? "UHD.BluRay" : "BluRay") + ".REMUX";
  else if (/\bBDMV\b/.test(t)) source = (uhd ? "UHD.BluRay" : "BluRay") + ".BDMV";
  else if (/\bBLU[ -]?RAY\b|\bBDRIP\b|\bBRRIP\b/.test(t)) source = uhd ? "UHD.BluRay" : "BluRay";
  else if (/\bBR\b/.test(t) && MARQUEURS.test(s)) { source = "BluRay"; sourceBR = true; } // « BR » = Blu-ray (abréviation courante)
  else if (/\bWEB[ -]?RIP\b/.test(t)) source = "WEBRip";
  else if (/\bWEB[ -]?DL\b|\bWEB\b/.test(t)) source = "WEB";
  else if (/\bHDTV\b/.test(t)) source = "HDTV";
  else if (/\bDVD[ -]?RIP\b/.test(t)) source = "DVDRip";
  const hdrDansNom = /\b(HDR|HDR10|HDR10PLUS|DV|DOVI)\b/.test(t);
  const light = /\b4K ?LIGHT\b/.test(t) ? "4KLight" : /\bHD ?LIGHT\b/.test(t) ? "HDLight" : null;

  // Langue indiquée dans le nom
  let langue = null;
  for (const [re, tag] of [[/\bVF2\b/, "VF2"], [/\bTRUEFRENCH\b/, "TRUEFRENCH"], [/\bVFF\b/, "VFF"], [/\bVFQ\b/, "VFQ"],
    [/\bVFI\b/, "VFI"], [/\bVFB\b/, "VFB"], [/\bVOF\b/, "VOF"], [/\bVOSTFR\b/, "VOSTFR"], [/\bFRENCH\b/, "FRENCH"]]) {
    if (re.test(t)) { langue = tag; break; }
  }
  const editions = EDITIONS.filter(([re]) => re.test(s)).map(([, tag]) => tag)
    .filter((tag, i, l) => !(tag === "PROPER" && l.includes("REAL.PROPER")) && l.indexOf(tag) === i);

  return {
    titre, annee: an ? an[1] : null, serie: !!se,
    saison: se ? Number(se[1]) : null, episode: se ? Number(se[2]) : null,
    source, sourceBR, light, langue, editions, hdrDansNom, nomComplet: nom,
    // jamais un code de saison ou d'épisode comme team (S03E01, S03, E01)
    team: team && !/^(S\d{1,2}(E\d{1,4})?|E\d{1,4})$/i.test(team.replace(/[^A-Za-z0-9]/g, "")) ? team.replace(/[^A-Za-z0-9]/g, "") : null,
  };
}

// ---------- Infos cachées : titre du MKV, titres des pistes, fichier NFO ----------
const PLATEFORMES = [
  [/\b(NF|Netflix)\b/i, "Netflix"], [/\b(AMZN|Amazon|Prime ?Video)\b/i, "Amazon"], [/\b(DSNP|Disney\+?)\b/i, "Disney+"],
  [/\b(ATVP|Apple ?TV\+?)\b/i, "Apple TV+"], [/\b(HMAX|MAX)\b/, "Max"], [/\b(PMTP|Paramount\+?)\b/i, "Paramount+"],
  [/\b(CR|Crunchyroll)\b/, "Crunchyroll"], [/\bADN\b/, "ADN"], [/\b(MyCanal|Canal\+|CNLP)\b/i, "Canal+"], [/\bHULU\b/i, "Hulu"],
];
// Plateforme : code court seulement à côté de WEB (ex. "NF.WEB-DL"), nom complet partout
function plateformeDe(texte) {
  const t = " " + String(texte).replace(/[._]/g, " ") + " ";
  for (const [re, nom] of PLATEFORMES) {
    const m = t.match(new RegExp(re.source, re.flags.includes("i") ? "gi" : "g"));
    if (!m) continue;
    for (const x of m) {
      if (x.length > 4) return nom; // nom complet (Netflix, Crunchyroll...)
      if (new RegExp(`\\b${x}\\s+WEB|WEB[ -]?(DL|RIP)?\\s+${x}\\b`, "i").test(t)) return nom;
    }
  }
  return null;
}

// Cherche le NFO qui correspond au fichier : même nom, ou seul NFO d'un dossier qui ne contient qu'une vidéo
function trouverNfo(f) {
  const dossier = path.dirname(f.complet);
  let entrees;
  try { entrees = fs.readdirSync(dossier); } catch (e) { return null; }
  const nfos = entrees.filter((x) => x.toLowerCase().endsWith(".nfo"));
  if (!nfos.length) return null;
  const base = path.basename(f.nom, path.extname(f.nom)).toLowerCase();
  const memeNom = nfos.find((x) => path.basename(x, ".nfo").toLowerCase() === base);
  if (memeNom) return path.join(dossier, memeNom);
  const estRacine = DOSSIERS.some((d) => path.resolve(d.windows) === path.resolve(dossier));
  const videos = entrees.filter((x) => EXT_VIDEO.has(path.extname(x).toLowerCase()) && !/\bsample\b/i.test(x));
  if (!estRacine && nfos.length === 1 && videos.length === 1) return path.join(dossier, nfos[0]);
  return null;
}

// Rassemble les textes qui peuvent contenir le nom d'origine de la release ou la source
function textesCaches(f, mi) {
  // nom du torrent de qBittorrent qui partage CE fichier (base du NAS) : le nom exact de la release, en premier
  const res = [...(f.torrent ? [{ origine: "torrent qBittorrent", texte: String(f.torrent).replace(/\.[a-z0-9]{2,4}$/i, ""), type: "release" }] : []), ...(nomsAnciens.get(f.taille) || [])];
  const g = mi.general || {};
  for (const champ of ["Title", "Movie", "Original_Movie"]) if (g[champ]) res.push({ origine: "titre caché du fichier", texte: String(g[champ]), type: "release" });
  if (mi.video?.Title) res.push({ origine: "titre de la piste vidéo", texte: String(mi.video.Title), type: "release" });
  const nfo = trouverNfo(f);
  if (nfo) {
    try {
      const contenu = fs.readFileSync(nfo).subarray(0, 256 * 1024).toString("latin1");
      for (const ligne of contenu.split(/\r?\n/)) {
        const rel = ligne.match(/([A-Za-z0-9][\w'&+-]*(?:\.[\w'&+-]+)*\.(?:19|20)\d{2}\.[\w.+-]+-[A-Za-z0-9]+)/);
        if (rel) res.push({ origine: "NFO", texte: rel[1], type: "release" });
        const src = ligne.match(/^\W*(source|origine|format source|video source)\b[^:]*[:]\s*(.+)$/i);
        if (src) res.push({ origine: "NFO", texte: src[2], type: "source" });
      }
      res.push({ origine: "NFO", texte: contenu, type: "plateforme" });
    } catch (e) { /* NFO illisible */ }
  }
  return res;
}

// Complète l'analyse du nom avec les infos cachées ; note d'où vient chaque info et les contradictions
const dans = (o) => (/^[aeiouy]/i.test(o) ? `dans l'${o}` : `dans le ${o}`);
// Un titre caché ou un NFO peut décrire la release d'ORIGINE alors que le fichier a été ré-encodé depuis
// (le titre est souvent gardé tel quel). On compare donc ce texte au fichier réel (MediaInfo).
const familleAudio = (t) => {
  const x = " " + String(t).toUpperCase().replace(/[._]/g, " ") + " ";
  if (/\b(DDP|EAC3|E-AC-3|DD\+)/.test(x)) return "EAC3";
  if (/\bTRUEHD\b/.test(x)) return "TRUEHD";
  if (/\bDTS/.test(x)) return "DTS";
  if (/\b(AC3|DD|DD5|DD2)\b|\bDD\d/.test(x)) return "AC3";
  if (/\bAAC/.test(x)) return "AAC";
  if (/\bOPUS\b/.test(x)) return "OPUS";
  return null;
};
function differencesAvecFichier(texte, mi) {
  const raisons = [];
  if (!mi?.video) return raisons;
  const t = " " + String(texte).toUpperCase().replace(/[._]/g, " ") + " ";
  const res = (t.match(/\b(2160|1080|720|576|480)P\b/) || [])[1];
  const resFichier = resolution(mi.video);
  if (res && `${res}p` !== resFichier && !(resFichier === "SD" && Number(res) < 720)) raisons.push(`le titre annonce ${res}p, le fichier est en ${resFichier}`);
  const fa = familleAudio(texte);
  const audiosFichier = new Set(mi.audios.map((a) => codecAudio(a).tag.split(".")[0]));
  if (fa && audiosFichier.size && !audiosFichier.has(fa)) raisons.push(`le titre annonce un son ${fa}, le fichier a ${[...audiosFichier].join(", ")}`);
  const enc = encodeur(mi.video);
  if (/\bWEB[ -]?DL\b|\bWEB\b/.test(t) && !/\bWEB[ -]?RIP\b/.test(t) && /\b(H264|H 264|H265|H 265)\b/.test(t) && (enc === "x264" || enc === "x265")) {
    raisons.push(`le titre annonce un WEB-DL non ré-encodé, le fichier a été encodé en ${enc}`);
  }
  return raisons;
}

function completer(n, textes, mi) {
  n.origines = {}; n.conflits = [];
  const nomSource = (x) => (x || "").replace(/^UHD\./, "").split(".")[0].toUpperCase();
  for (const t of textes) {
    if (t.type === "plateforme") { if (!n.plateforme) n.plateforme = plateformeDe(t.texte); continue; }
    // Le nom d'un ancien .torrent décrit forcément CE fichier (retrouvé par sa taille exacte) ; les autres textes, pas toujours
    if (t.type === "release" && t.origine !== "ancien .torrent" && t.origine !== "torrent qBittorrent" && mi) {
      const raisons = differencesAvecFichier(t.texte, mi);
      if (raisons.length) {
        if (!n.reencodeDe) n.reencodeDe = { texte: t.texte, origine: t.origine, raisons };
        const a0 = analyserNom(t.texte + ".mkv");
        if (!n.langue && a0.langue && !["FRENCH", "VOSTFR"].includes(a0.langue)) { n.langue = a0.langue; n.origines["variante de la VF"] = t.origine; }
        continue; // ni la source, ni la team de la release d'origine ne valent pour ce fichier
      }
    }
    const a = analyserNom(t.type === "source" ? `x ${t.texte}` : t.texte + ".mkv");
    if (a.source) {
      if (!n.source) { n.source = a.source; n.origines.source = t.origine; }
      else if (nomSource(a.source) !== nomSource(n.source) && !n.conflits.some((c) => c.startsWith("source"))) {
        n.conflits.push(`source ${n.source} dans le nom, mais ${a.source} ${dans(t.origine)} : à vérifier`);
      }
    }
    if (t.type !== "release") continue;
    if (!n.light && a.light) n.light = a.light;
    if (a.langue && !["FRENCH", "VOSTFR"].includes(a.langue)) {
      if (!n.langue || n.langue === "FRENCH") { n.langue = a.langue; n.origines["variante de la VF"] = t.origine; }
      else if (a.langue !== n.langue && !n.conflits.some((c) => c.startsWith("langue"))) {
        n.conflits.push(`langue ${n.langue} dans le nom, mais ${a.langue} ${dans(t.origine)} : à vérifier`);
      }
    }
    if (!n.team && a.team) { n.team = a.team; n.origines.team = t.origine; }
    else if (n.team && a.team && a.team.toLowerCase() !== n.team.toLowerCase() && !n.conflits.some((c) => c.startsWith("team"))) {
      n.conflits.push(`team ${n.team} dans le nom, mais ${a.team} ${dans(t.origine)} : à vérifier (fichier détagué ?)`);
    }
    if (!n.editions.length && a.editions.length) n.editions = a.editions;
    if (!n.plateforme) n.plateforme = plateformeDe(t.texte);
  }
  if (!n.plateforme) n.plateforme = plateformeDe(n.nomComplet || "");
  if (n.sourceBR && n.source === "BluRay" && !n.origines.source) n.conflits.push("source « BR » dans le nom, lue comme BluRay : à vérifier");
  return n;
}

// ---------- Construction du nom et contrôles ----------
// n : analyse du nom actuel ; mi : MediaInfo ; oeuvre : résultat TMDB (ou null) ; ext : extension
function construire(n, mi, oeuvre, ext) {
  const erreurs = [], alertes = [];
  // rappel = simple information (ne bloque pas le renommage automatique) ; les autres alertes sont des doutes
  const rappels = new Set();
  const rappel = (m) => { alertes.push(m); rappels.add(m); };
  // deCote = info obligatoire qu'on ne retrouvera presque jamais : le fichier est mis de côté
  const cote = new Set();
  const deCote = (m) => { alertes.push(m); cote.add(m); };
  const v = mi.video;
  if (!v) return { nom: null, erreurs: ["aucune piste vidéo lue"], alertes, bloquants: [], technique: "" };
  for (const c of n.conflits || []) alertes.push(c);
  if (n.reencodeDe) {
    erreurs.push(`fichier ré-encodé par un particulier à partir de « ${n.reencodeDe.texte} » (${n.reencodeDe.raisons.join(" ; ")}) : ré-encodage d'une release, refusé par C411`);
  }
  const appli = String(mi.general?.Encoded_Application || mi.general?.Writing_application || "");
  if (/handbrake/i.test(appli)) erreurs.push(`fichier créé avec HandBrake (${appli.split(" ").slice(0, 2).join(" ")}) : transcodage fait par un particulier, refusé par C411 (transcodages et « optimisations Plex » interdits)`);

  // Titre et année
  let titre = oeuvre?.titre || n.titre;
  let annee = n.annee;
  if (oeuvre) {
    const anTmdb = (oeuvre.date || "").slice(0, 4);
    if (!n.serie) {
      if (anTmdb && annee && anTmdb !== annee) alertes.push(`année ${annee} dans le nom, ${anTmdb} sur TMDB : à vérifier`);
      annee = anTmdb || annee;
    }
    if (oeuvre.ambigu && !oeuvre.approximatif) alertes.push(`${oeuvre.ambigu} œuvres s'appellent « ${oeuvre.titre} » sur TMDB et le nom du fichier n'a pas d'année : fiche choisie ${(oeuvre.date || "").slice(0, 4) || "?"}, vérifie-la ; si elle est fausse, ajoute une ligne dans tmdb-corrections.txt`);
    if (oeuvre.approximatif) alertes.push(`fiche TMDB trouvée de façon approximative (« ${oeuvre.titre} », recherche « ${n.titre} ») : vérifie-la ; si elle est fausse, ajoute une ligne dans tmdb-corrections.txt`);
    if (oeuvre.original && sansAccents(oeuvre.original).toLowerCase() !== sansAccents(oeuvre.titre).toLowerCase()) {
      rappel(`titre original « ${oeuvre.original} » : à mettre dans la description`);
    }
  } else {
    deCote("titre inconnu de TMDB : titre français et année introuvables");
  }
  if (!n.serie && !annee) deCote("année introuvable");

  // Vidéo
  const res = resolution(v);
  const fmt = String(v.Format || "").toUpperCase();
  const enc = encodeur(v);
  let source = n.source;
  // Un fichier ré-encodé (x264/x265) n'est pas un REMUX/BDMV : un NFO qui dit « Source : BluRay Remux »
  // décrit la source de l'encode, la source à indiquer est alors BluRay (ou UHD.BluRay)
  if (/REMUX|BDMV/.test(source || "") && (enc === "x265" || enc === "x264")) {
    if (!n.origines?.source) alertes.push(`le nom indique ${source.split(".").pop()}, mais le fichier est un encode ${enc} : à vérifier`);
    source = source.replace(/\.(REMUX|BDMV)$/, "");
  }
  const pure = /REMUX|BDMV/.test(source || "");
  let codec;
  if (fmt === "HEVC") codec = pure ? "HEVC" : enc === "x265" ? "x265" : "H265";
  else if (fmt === "AVC") codec = pure ? "AVC" : enc === "x264" ? "x264" : "H264";
  else if (fmt === "AV1") codec = "AV1";
  else if (fmt === "MPEG-4 VISUAL") { codec = "XVID"; deCote("XviD : accepté seulement pour un vieux film sans meilleure version (difficile à prouver)"); }
  else if (fmt === "MPEG VIDEO") { codec = "MPEG2"; deCote("MPEG-2 : accepté seulement pour un vieux film sans meilleure version (difficile à prouver)"); }
  else if (fmt === "VC-1") { codec = "VC1"; if (!pure) erreurs.push("VC-1 interdit en encode (seulement REMUX/BDMV/ISO)"); }
  else { codec = fmt || "?"; erreurs.push(`codec vidéo ${fmt || "inconnu"} non accepté`); }
  if (enc === "GPU") erreurs.push("encodé avec la carte graphique (NVENC/QSV/AMF) : interdit");

  if (!source) deCote("source (BluRay, WEB, WEBRip...) introuvable : ni dans le nom, ni dans l'ancien .torrent, ni dans le titre du fichier, ni dans un NFO");
  // C411 : « WEB » = WEB-DL sans ré-encodage (codec H264/H265/AV1). Un WEB ré-encodé (x264/x265) se déclare WEBRip.
  if (source === "WEB" && (codec === "x264" || codec === "x265")) source = "WEBRip";
  if (source === "WEB" || source === "WEBRip") {
    if (n.plateforme) rappel(`plateforme ${n.plateforme} : à indiquer dans la description`);
    else if (codec === "x265" || codec === "x264") alertes.push("WEBRip (WEB ré-encodé en x264/x265) : plateforme VOD introuvable (obligatoire en principe ; la Team Pending peut l'accepter pour une œuvre absente de C411, à préciser dans le message)");
    else rappel("WEB : plateforme VOD (Netflix, Prime...) recommandée dans la description");
  }

  // Débit vidéo
  let debit = num(v.BitRate) / 1000;
  let debitApprox = false;
  if (!debit) {
    const total = num(mi.general.OverallBitRate) / 1000;
    const audio = mi.audios.reduce((s, a) => s + num(a.BitRate) / 1000, 0);
    if (total) { debit = total - audio; debitApprox = true; }
  }
  const cleDebit = `${res}|${codec === "H265" ? "x265" : codec === "H264" ? "x264" : codec}`;
  const exempte = source === "WEB" && (codec === "H265" || codec === "H264");
  if (DEBITS_MIN[cleDebit] && debit && !exempte && debit < DEBITS_MIN[cleDebit]) {
    erreurs.push(`débit vidéo ${Math.round(debit)} kb/s, sous le minimum de ${DEBITS_MIN[cleDebit]} kb/s pour ${res} ${codec}`);
  }

  // HDR
  const h = tagHdr(v);
  if (!h.tag && n.hdrDansNom) alertes.push("le nom indique HDR/DV, mais MediaInfo n'en trouve pas : à vérifier");
  if (h.dv && codec === "x265" && h.profil && h.profil !== "8") erreurs.push(`Dolby Vision profil ${h.profil} : le profil 8 est obligatoire pour un rip x265`);

  // Audio
  const audios = mi.audios.map((a) => ({ ...codecAudio(a), canaux: canaux(a), n: num(a.Channels), fr: estFr(a), variante: varianteFr(a), langue: a.Language || "?", titre: a.Title || "" }));
  const fr = audios.filter((a) => a.fr);
  const autres = audios.filter((a) => !a.fr && !/^(und|zxx|mul)?$/i.test(a.langue));
  let tagLangue;
  if (!audios.length) {
    tagLangue = "MUET";
  } else if (!fr.length) {
    const stFr = mi.textes.filter((p) => estFr(p) && !estForce(p));
    if (stFr.length) tagLangue = "VOSTFR";
    else { tagLangue = "VO"; erreurs.push("aucune piste audio FR et pas de sous-titres FR complets : interdit"); }
  } else {
    const variantes = [...new Set(fr.map((a) => a.variante).filter(Boolean))];
    let tag;
    if (oeuvre?.langueOriginale === "fr" && fr.length === 1) {
      tag = TAG_VO_FRANCAISE; // œuvre française : la piste FR est la VO, il n'y a pas de variante de VF
      alertes.push(`œuvre en VO française d'après TMDB : tag ${TAG_VO_FRANCAISE} (vérifie le tag attendu par le wiki C411)`);
    } else if (fr.length >= 2 && variantes.includes("VFQ") && variantes.some((x) => x === "VFF" || x === "TRUEFRENCH")) tag = "VF2";
    else if (n.langue && !["FRENCH", "VOSTFR"].includes(n.langue)) tag = n.langue;
    else if (variantes.length === 1) tag = variantes[0];
    else if (n.langue === "FRENCH") { tag = "VFF"; deCote("variante de la VF introuvable (le nom indique seulement FRENCH)"); }
    else { tag = "VFF"; deCote("variante de la VF (VFF, VFQ, VFI, TRUEFRENCH...) introuvable"); }
    if (variantes.length === 1 && tag !== variantes[0] && tag !== "VF2" && tag !== TAG_VO_FRANCAISE) alertes.push(`le nom indique ${tag} mais la piste audio indique ${variantes[0]} : à vérifier`);
    tagLangue = (autres.length ? "MULTI." : "") + tag;
  }
  // Codec audio du titre : lossless -> piste lossless avec le plus de canaux ; sinon piste VF avec le plus de canaux
  let audioTitre = null;
  const parCanaux = (l) => l.slice().sort((a, b) => b.n - a.n)[0];
  const lossless = audios.filter((a) => a.lossless);
  if (lossless.length) audioTitre = parCanaux(lossless);
  else if (fr.length) audioTitre = parCanaux(fr);
  else if (audios.length) audioTitre = parCanaux(audios);
  if (audioTitre?.inconnu) erreurs.push(`codec audio ${audioTitre.tag} absent de la liste de C411`);
  if (audios.length && !audios.some((a) => a.n >= 2)) deCote("son mono uniquement : accepté seulement pour un vieux film (difficile à prouver)");
  if (audios.some((a) => a.tag === "MP3") && res !== "SD") erreurs.push("audio MP3 : accepté seulement pour les vidéos SD");
  if (fr.length && autres.length && Math.max(...fr.map((a) => a.n)) < 6 && audios.some((a) => a.n >= 6)) {
    rappel("release multilingue : la piste FR devrait être en 5.1 si elle existe en 5.1");
  }

  // Conteneur et team
  if (!EXT_AUTORISEES.has(ext.toLowerCase())) erreurs.push(`conteneur ${ext} interdit`);
  let team = n.team;
  if (!team) { team = "NOTAG"; rappel("team d'origine introuvable : -NOTAG (obligatoire dans ce cas)"); }
  else if (TEAMS_BANNIES.includes(team.toLowerCase())) erreurs.push(`team ${team} bannie de C411`);
  else if (TEAMS_SURVEILLEES.includes(team.toLowerCase())) alertes.push(`team ${team} : détag connu, à vérifier avec attention`);

  // Séries
  if (n.serie) rappel("épisode isolé : publiable seul, mais pas en saison incomplète");

  // Nom final
  const pad = (x) => String(x).padStart(2, "0");
  const morceaux = [titrePoints(titre)];
  if (n.serie) { if (annee) morceaux.push(annee); morceaux.push(`S${pad(n.saison)}E${pad(n.episode)}`); }
  else if (annee) morceaux.push(annee);
  if (oeuvre?.doc && !n.serie) morceaux.push("DOC");
  morceaux.push(...n.editions, tagLangue);
  if (res !== "SD") morceaux.push(res);
  if (source) morceaux.push(source); else morceaux.push("SOURCE");
  if (n.light) morceaux.push(n.light);
  if (h.tag) morceaux.push(h.tag);
  if (audioTitre) morceaux.push(audioTitre.tag, audioTitre.canaux);
  morceaux.push(codec);
  const nom = morceaux.join(".") + "-" + team + ext.toLowerCase();

  const technique = [
    `${num(v.Width)}x${num(v.Height)}${largeurAffichee(v) > num(v.Width) + 8 ? ` (affiché en ${largeurAffichee(v)}x${num(v.Height)})` : ""} ${v.Format || "?"}${num(v.BitDepth) ? " " + num(v.BitDepth) + " bits" : ""}${enc && enc !== "AV1enc" ? " (" + enc + ")" : ""}${h.tag ? " " + h.tag : ""}`,
    debit ? `${Math.round(debit).toLocaleString("fr-FR")} kb/s${debitApprox ? " (estimé)" : ""}` : "débit inconnu",
    "Audio : " + (audios.map((a) => `${a.langue} ${a.tag} ${a.canaux}${a.titre ? " « " + a.titre + " »" : ""}`).join(", ") || "aucun"),
    "Sous-titres : " + (mi.textes.map((p) => `${p.Language || "?"}${estForce(p) ? " (forcés)" : ""}`).join(", ") || "aucun"),
    ...Object.entries(n.origines || {}).map(([champ, o]) => `${champ} trouvée ${dans(o)}`),
  ].join("\n");
  const attendu = {
    titre: titrePoints(titre), annee: n.serie ? null : annee, langue: tagLangue, res: res !== "SD" ? res : null,
    hdr: h.tag, audio: audioTitre ? `${audioTitre.tag}.${audioTitre.canaux}` : null, codec, source,
    frPresent: fr.length > 0, varianteFr: [...new Set(fr.map((a) => a.variante).filter(Boolean))],
  };
  return { nom, erreurs, alertes, bloquants: alertes.filter((a) => !rappels.has(a)), decote: [...cote], technique, attendu };
}

// ---------- TMDB ----------
let cleTmdb = "";
async function tmdb(chemin, params) {
  const url = new URL(TMDB_API + chemin);
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const headers = {};
  if (cleTmdb.length > 40) headers.Authorization = `Bearer ${cleTmdb}`;
  else url.searchParams.set("api_key", cleTmdb);
  const rep = await fetch(url, { headers, signal: AbortSignal.timeout(30000) }); // 30 s au plus (15/11/2026 : avant, environ 5 minutes)
  if (rep.status === 401) throw new Error("clé TMDB refusée");
  if (!rep.ok) throw new Error(`TMDB : erreur HTTP ${rep.status}`);
  await attendre(250);
  return rep.json();
}
// Corrections faites sur la page et enregistrées sur le PC (bouton « Enregistrer sur le PC »)
const FICHIER_PAGE = path.join(BASE, "corrections-page.json");
function lireCorrectionsPage() {
  try { const c = JSON.parse(fs.readFileSync(FICHIER_PAGE, "utf8")); return { date: c.date || null, modifs: c.modifs || {}, faits: c.faits || [] }; }
  catch (e) { return { date: null, modifs: {}, faits: [] }; }
}
const cleCheminCorr = (c) => "chemin|" + String(c).replace(/\\/g, "/").replace(/\/+$/, "").normalize("NFC").toLowerCase();
// Noms de dossier trop courants pour désigner une œuvre (« Saison 1 », « Season 02 », « S01 », « Specials »...)
const DOSSIER_GENERIQUE = /^(saison|season|s|staffel|temporada|series|serie)\s*[._-]?\s*\d{1,3}$|^(specials?|extras?|bonus|ova|oav|films?|movies?)$/i;
// Fiches TMDB imposées à la main (tmdb-corrections.txt, et celles corrigées sur la page)
const FICHIER_CORRECTIONS = path.join(BASE, "tmdb-corrections.txt");
function lireCorrections() {
  const m = new Map();
  let contenu = "";
  try { contenu = fs.readFileSync(FICHIER_CORRECTIONS, "utf8").replace(/^\uFEFF/, ""); } catch (e) { contenu = ""; }
  for (const ligne of contenu.split(/\r?\n/)) {
    if (!ligne.trim() || ligne.trim().startsWith("#")) continue;
    const i = ligne.lastIndexOf("=");
    if (i < 0) continue;
    const nom = ligne.slice(0, i).trim().toLowerCase();
    const cible = ligne.slice(i + 1).trim();
    const t = cible.match(/\b(movie|tv)\/(\d+)/i);
    const seul = cible.match(/^(\d+)$/);
    if (nom && (t || seul)) m.set(nom, t ? { type: t[1].toLowerCase(), id: Number(t[2]) } : { type: null, id: Number(seul[1]) });
  }
  // fiches corrigées sur la page : clé = CHEMIN COMPLET du fichier (ou du dossier d'un pack), jamais son seul nom :
  // un dossier « Saison 1 » corrigé ne doit pas imposer sa fiche à tous les dossiers « Saison 1 » des autres séries
  for (const [chemin, mod] of Object.entries(lireCorrectionsPage().modifs)) {
    if (mod?.tmdb?.id) m.set(cleCheminCorr(chemin), { type: mod.tmdb.type || null, id: Number(mod.tmdb.id) });
  }
  return m;
}
async function ficheImposee(c, serie) {
  let type = c.type || (serie ? "tv" : "movie");
  // fiche connue seulement par son identifiant IMDb (« tt0107048 », ex. vieil agent de Plex) : TMDB la retrouve
  if (c.imdb && !c.id) {
    const f = await tmdb(`/find/${c.imdb}`, { external_source: "imdb_id", language: "fr-FR" });
    const r = (f.movie_results || [])[0] || (f.tv_results || [])[0];
    if (!r) throw new Error(`fiche IMDb ${c.imdb} inconnue de TMDB`);
    c = { ...c, id: r.id }; type = (f.movie_results || [])[0] ? "movie" : "tv";
  }
  // mémoire : une même fiche n'est demandée qu'une fois (base du NAS : des centaines d'épisodes d'une même série)
  const cleM = `fiche|${type}|${c.id}`;
  if (memoire.tmdb[cleM]) return memoire.tmdb[cleM];
  const o = await tmdb(`/${type}/${c.id}`, { language: "fr-FR" });
  const genres = (o.genres || []).map((g) => g.id);
  const res = type === "movie"
    ? { id: o.id, type, genres, titre: o.title, original: o.original_title, langueOriginale: o.original_language, date: o.release_date, approximatif: false, impose: true, doc: genres.includes(99) }
    : { id: o.id, type, genres, titre: o.name, original: o.original_name, langueOriginale: o.original_language, date: o.first_air_date, approximatif: false, impose: true };
  memoire.tmdb[cleM] = res;
  return res;
}
// Nom du fichier pauvre (sans année, ex. « Matrix 2.mkv ») : reprend titre et année du nom d'origine
// (ancien .torrent, titre caché, NFO) s'il partage au moins un mot avec le nom du fichier
function titreDepuisTextes(n, textes) {
  if (n.annee || !n.titre) return null;
  const mots = (x) => new Set(sansAccents(String(x)).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3));
  const motsFichier = mots(n.titre);
  for (const t of textes) {
    if (t.type !== "release") continue;
    const a = analyserNom(t.texte + ".mkv");
    if (!a.titre || !a.annee || a.titre.length < 2 || !!a.serie !== !!n.serie) continue;
    if (![...mots(a.titre)].some((w) => motsFichier.has(w))) continue;
    return { titre: a.titre, annee: a.annee, origine: t.origine };
  }
  return null;
}
// ---------- Mémoire des fiches TMDB (cache-tmdb.json) ----------
// Fiches TMDB trouvées. VERSION_RECONNAISSANCE est augmentée quand la façon de reconnaître les titres change : les fiches TMDB
// sont alors recherchées à nouveau (les MediaInfo, eux, restent valables : mediainfo.js).
const VERSION_RECONNAISSANCE = 6;
const memoire = { tmdb: {} };
const stats = MI.stats;
let memoireChargee = false;
function chargerMemoire() {
  MI.chargerMemoire(); // reprend aussi, une seule fois, l'ancien cache-uploads.json
  memoireChargee = true;
  try {
    const m = JSON.parse(fs.readFileSync(MI.FICHIER_TMDB, "utf8"));
    if (m.version === VERSION_RECONNAISSANCE) memoire.tmdb = m.tmdb || {};
    else console.log("Reconnaissance TMDB améliorée depuis le dernier lancement : les fiches TMDB sont recherchées à nouveau (MediaInfo gardés).");
  } catch (e) { /* premier lancement */ }
}
function sauverMemoire() {
  MI.sauverMemoire();
  if (!memoireChargee) return;
  try {
    fs.writeFileSync(MI.FICHIER_TMDB + ".tmp", JSON.stringify({ version: VERSION_RECONNAISSANCE, tmdb: memoire.tmdb }), "utf8");
    fs.renameSync(MI.FICHIER_TMDB + ".tmp", MI.FICHIER_TMDB);
  } catch (e) { console.log(`\n  (mémoire des fiches TMDB non enregistrée : ${e.message})`); }
}
const cacheTmdb = new Map();
async function reconnaitre(n) {
  const cle = `${n.serie}|${n.titre}|${n.serie ? "" : n.annee}|${n.langueVO || ""}`;
  if (!cacheTmdb.has(cle)) {
    if (memoire.tmdb[cle]) { stats.tmdbMemoire++; cacheTmdb.set(cle, memoire.tmdb[cle]); }
    else {
      const o = await reconnaitreSansCache(n);
      stats.tmdbCherches++;
      if (o) memoire.tmdb[cle] = o; // une œuvre non trouvée est recherchée à nouveau la prochaine fois
      cacheTmdb.set(cle, o);
    }
  }
  return cacheTmdb.get(cle);
}
// Nombre d'épisodes d'une saison sur TMDB (pour vérifier qu'une saison est complète)
const cacheSaisons = new Map();
async function nbEpisodesTmdb(idSerie, saison) {
  const cle = `${idSerie}|${saison}`;
  if (!cacheSaisons.has(cle)) {
    try { const r = await tmdb(`/tv/${idSerie}/season/${saison}`, { language: "fr-FR" }); cacheSaisons.set(cle, r.episodes?.length || null); }
    catch (e) { cacheSaisons.set(cle, null); }
  }
  return cacheSaisons.get(cle);
}
// Choix du bon résultat TMDB : un titre identique à la recherche passe avant les autres, et parmi eux
// l'œuvre la plus connue (ex. « Wall E » : WALL·E, et non un court métrage bonus de la même année)
// Comparaison de titres : accents, ponctuation et nombres écrits en lettres ignorés
// (« Ocean's 11 » = « Ocean's Eleven », « Les 4 Fantastiques » = « Les Quatre Fantastiques »)
const NOMBRES = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13 };
const ENGLISH = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen"];
const normTitre = (x) => sansAccents(String(x || "")).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  .map((w) => (w in NOMBRES ? String(NOMBRES[w]) : w)).join("");
// Sans année et avec plusieurs œuvres du même titre (ex. « Five » : téléfilm US 2011, film français 2016),
// la langue de la piste audio départage (fichier seulement en français -> œuvre en VO française)
function meilleurResultat(resultats, requete, type, langues) {
  if (!resultats.length) return { o: null, exact: false };
  const norm = normTitre;
  const q = norm(requete);
  const titres = (o) => (type === "movie" ? [o.title, o.original_title] : [o.name, o.original_name]);
  const exacts = resultats.filter((o) => titres(o).some((t) => norm(t) === q));
  if (!exacts.length) return { o: resultats[0], exact: false };
  let choix = exacts;
  if (exacts.length > 1 && langues?.length === 1) {
    const memeLangue = exacts.filter((o) => o.original_language === langues[0]);
    if (memeLangue.length) choix = memeLangue;
  }
  return { o: choix.slice().sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0))[0], exact: true, homonymes: exacts.length };
}
async function reconnaitreSansCache(n) {
  const type = n.serie ? "tv" : "movie";
  const mots = n.titre.split(" ").filter(Boolean);
  const variantes = [...new Set([n.titre, mots.slice(0, 4).join(" "), mots.slice(0, 3).join(" ")])].filter((x) => x.length >= 2);
  for (let i = 0; i < variantes.length; i++) {
    const params = { query: variantes[i], language: "fr-FR" };
    if (n.annee && !n.serie) params.year = n.annee;
    if (n.annee && n.serie) params.first_air_date_year = n.annee; // série : année de la 1re diffusion (Utopia 2013 ≠ Utopia 2020)
    let r = await tmdb(`/search/${type}`, params);
    if (!r.results?.length && (params.year || params.first_air_date_year)) { delete params.year; delete params.first_air_date_year; r = await tmdb(`/search/${type}`, params); }
    let resultats = r.results || [];
    // Nombre dans le titre (« Ocean's 11 ») : on cherche aussi la forme en lettres (« Ocean's Eleven »)
    if (i === 0 && /\b([1-9]|1[0-3])\b/.test(variantes[i])) {
      const enLettres = variantes[i].replace(/\b([1-9]|1[0-3])\b/g, (m) => ENGLISH[Number(m)]);
      const r2 = await tmdb(`/search/${type}`, { ...params, query: enLettres });
      resultats = resultats.concat((r2.results || []).filter((o) => !resultats.some((x) => x.id === o.id)));
    }
    // Sans année, l'œuvre cherchée peut être après la 1re page (« Five » : 20 résultats populaires avant le film
    // français) : si le fichier n'a qu'une langue et qu'aucun titre exact n'est dans cette langue, on lit 2 pages de plus
    if (!params.year && !params.first_air_date_year && n.langueVO && i === 0) {
      const norm = normTitre;
      const trouve = () => resultats.some((o) => o.original_language === n.langueVO && [o.title, o.original_title, o.name, o.original_name].some((t) => t && norm(t) === norm(variantes[i])));
      for (let page = 2; page <= Math.min(3, r.total_pages || 1) && !trouve(); page++) {
        resultats = resultats.concat((await tmdb(`/search/${type}`, { ...params, page: String(page) })).results || []);
      }
    }
    const { o, exact, homonymes } = meilleurResultat(resultats, variantes[i], type, n.langueVO ? [n.langueVO] : []);
    if (o) {
      const approximatif = i > 0 || !exact; // titre TMDB différent de la recherche (ex. « Matrix 2 ») : à vérifier
      const ambigu = !params.year && !params.first_air_date_year && homonymes > 1 ? homonymes : 0; // pas d'année et plusieurs œuvres de ce titre
      return type === "movie"
        ? { id: o.id, type: "movie", genres: o.genre_ids || [], titre: o.title, original: o.original_title, langueOriginale: o.original_language, date: o.release_date, approximatif, ambigu, doc: (o.genre_ids || []).includes(99) }
        : { id: o.id, type: "tv", genres: o.genre_ids || [], titre: o.name, original: o.original_name, langueOriginale: o.original_language, date: o.first_air_date, approximatif, ambigu };
    }
  }
  return null;
}


// ---------- Analyse complète d'un fichier : nom, MediaInfo, identification TMDB, titre C411, contrôles ----------
// f : { racine, rel, nom, taille, complet } ; corrections : fiches TMDB imposées (lireCorrections)
// Utilisée par l'option « Préparer les uploads » et par la base du NAS (base-nas.js).
async function analyserFichier(f, corrections) {
  // Nom à analyser : celui du fichier, ou du dossier s'il est plus complet (contient une année)
  // Nom du fichier sans année : on complète avec le dossier (« Utopia 2013 saison 1 et 2 ») SANS perdre ce que
  // le nom du fichier contient (épisode S01E01, VFF, WEB-DL...)
  const dossier = f.rel.split("/").slice(-2, -1)[0];
  let n = analyserNom(f.nom);
  // Série sans titre dans le nom du fichier (« S03E01 - Nuit.mkv ») : titre du dossier de la série
  if (n.serie && (!n.titre || n.titre.length < 2) && DOSSIERS[f.racine].type === "series" && f.rel.includes("/")) {
    n.titre = analyserNom(f.rel.split("/")[0] + ".mkv").titre;
  }
  if (dossier && !n.annee && /\b(19|20)\d{2}\b/.test(dossier)) {
    const nd = analyserNom(dossier + path.extname(f.nom));
    if (n.serie) { n.annee = nd.annee; if (!n.titre) n.titre = nd.titre; }
    else { const nf = n; n = nd; for (const k of Object.keys(nf)) if (n[k] == null && nf[k] != null) n[k] = nf[k]; }
  }
  try {
    const mi = await MI.lire(f);
    const textes = textesCaches(f, mi);
    completer(n, textes, mi);
    n.languesAudio = [...new Set((mi.audios || []).map((a) => String(a.Language || "").slice(0, 2).toLowerCase()).filter((x) => /^[a-z]{2}$/.test(x)))];
    // Langue probable de la VO : la seule langue du fichier, ou la seule langue autre que le français (MULTI)
    const autresLangues = n.languesAudio.filter((x) => x !== "fr");
    n.langueVO = n.languesAudio.length === 1 ? n.languesAudio[0] : autresLangues.length === 1 ? autresLangues[0] : null;
    const mieux = titreDepuisTextes(n, textes);
    if (mieux) { n.titreFichier = n.titre; n.titre = mieux.titre; n.annee = mieux.annee; n.origines["titre et année"] = mieux.origine; }
    let oeuvre = null;
    // fiche imposée : correction à la main d'abord, sinon fiche de Plex (base du NAS : f.fiche = { type, id | imdb, source })
  // ordre : ce fichier précis (page), son dossier précis (pack corrigé sur la page), son nom (tmdb-corrections.txt),
  // le nom de son dossier s'il n'est pas générique (« Saison 1 » : jamais), puis la fiche de Plex
  const correction = (f.complet && (corrections.get(cleCheminCorr(f.complet)) || corrections.get(cleCheminCorr(path.dirname(f.complet)))))
    || corrections.get(f.nom.toLowerCase())
    || (dossier && !DOSSIER_GENERIQUE.test(dossier.trim()) && corrections.get(dossier.toLowerCase()))
    || f.fiche || null;
    try {
      if (correction) { oeuvre = await ficheImposee(correction, n.serie); n.origines["fiche TMDB"] = correction.source || "fichier tmdb-corrections.txt"; }
      else oeuvre = n.titre ? await reconnaitre(n) : null;
    } catch (e) {
      if (/refusée/.test(e.message)) throw e;
      if (correction?.source === "Plex") {
        // fiche de Plex inconnue de TMDB (souvent une mauvaise association dans Plex, ou une œuvre très récente) :
        // on la signale, puis on essaie la reconnaissance par le nom
        n.alertePlex = `fiche Plex (${correction.imdb ? "IMDb " + correction.imdb : "TMDB " + correction.id}, « ${correction.titrePlex || "?"} ») inconnue de TMDB : association à vérifier dans Plex`;
        console.log(`\n  ${f.nom} : ${n.alertePlex} ; identification par le nom à la place.`);
        try { oeuvre = n.titre ? await reconnaitre(n) : null; } catch (e2) { if (/refusée/.test(e2.message)) throw e2; }
      } else if (correction) console.log(`\n  Correction TMDB impossible pour ${f.nom} (${e.message}) : vérifie la ligne dans tmdb-corrections.txt`);
    }
    const r = construire(n, mi, oeuvre, path.extname(f.nom));
    if (r.nom) r.nom = r.nom.replace(/\.[a-z0-9]{2,4}$/i, ""); // titre d'upload : sans extension
    if (DOSSIERS[f.racine].type === "series" && !n.serie) { const m = "numéro d'épisode (SxxEyy) introuvable"; r.alertes.push(m); r.bloquants.push(m); r.decote.push(m); }
    // « Prêt » = toutes les infos sont sûres (les simples rappels, comme NOTAG, ne comptent pas)
    // « Mis de côté » = il manque une info obligatoire qu'on ne retrouvera presque jamais
    const statut = r.erreurs.length ? "refus" : r.decote.length ? "cote" : r.bloquants.length ? "verifier" : "pret";
    return { fichier: f, ...r, statut, n, oeuvre, mi };
  } catch (e) {
    if (/refusée/.test(e.message)) throw e;
    return { fichier: f, nom: null, erreurs: [`lecture impossible : ${e.message}`], alertes: [], bloquants: [], decote: [], technique: "", statut: "erreur", n, oeuvre: null };
  }
}
// Préparation commune (MediaInfo, anciens .torrent, clé TMDB, mémoires) : renvoie les corrections TMDB
async function initialiserAnalyse(rl) {
  const { cleTmdb: demanderCleTmdb } = require(path.join(__dirname, "identifiants.js"));
  await MI.preparer();
  chargerAnciensTorrents();
  if (process.env.TMDB_KEY) cleTmdb = process.env.TMDB_KEY;
  else {
    cleTmdb = await demanderCleTmdb(rl, async (cle) => {
      const ancienne = cleTmdb; cleTmdb = cle;
      try { await tmdb("/configuration", {}); return true; } catch (e) { return false; } finally { cleTmdb = ancienne; }
    });
  }
  chargerMemoire();
  return lireCorrections();
}

module.exports = { BASE, DOSSIERS, EXT_VIDEO, EXT_AUTORISEES, TAILLE_MIN, TEAMS_BANNIES, TEAMS_SURVEILLEES,
  scanner, analyserNom, construire, completer, plateformeDe, titrePoints, sansAccents, esc, go, attendre,
  analyserFichier, initialiserAnalyse, chargerAnciensTorrents, sauverMemoire, chargerMemoire, stats, torrentDe, nomsAnciens,
  tmdb, setCleTmdb: (c) => { cleTmdb = c; }, nbEpisodesTmdb, lireCorrections, lireCorrectionsPage, ficheImposee, reconnaitre, FICHIER_CORRECTIONS, FICHIER_PAGE };
