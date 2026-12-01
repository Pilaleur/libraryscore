// recherche-c411.js — page « Rechercher sur C411 » du projet Cross-seed (chargé par server.js).
//
// 16/11/2026 : pendant la frappe, la page propose les œuvres TMDB qui ressemblent au texte (GET /api/recherche-c411/suggestions,
// les plus populaires d'abord, sans rien demander à C411) ; l'œuvre choisie est cherchée SEULE sur C411 (&tmdb=<id>&seul=1),
// avec les packs de sa saga si TMDB dit qu'elle en fait partie (&saga=1 : tous les films de la saga aussi). Le fonctionnement ci-dessous
// (toutes les œuvres du titre) reste disponible par le lien en bas de la liste des suggestions.
//
// Recherche par titre (film ou série) :
//   1. TMDB trouve les œuvres qui portent ce titre (5 par page, bouton « Voir les œuvres suivantes » pour les autres) ;
//      un film d'une saga TMDB (Harry Potter, Dune...) amène tous les films sortis de la saga, plus un bloc « Packs de
//      plusieurs films » : le nom de la saga cherché dans la catégorie Collection de C411 (Torznab 2010), plus les packs
//      liés à un film (titre Nom.COLLECTION..., règle de nommage de C411) ;
//   2. la base du NAS dit si tu les as (en partage ou non) et décrit ta version (caractéristiques, débits réels) ;
//   3. C411 donne toutes les versions de chaque œuvre (Torznab par identifiant TMDB ; by-tmdb si Torznab ne répond rien),
//      au rythme de c411.js (75 % des limites). Résultats gardés dans recherche-c411-cache.json (24 h, puis redemandés : lot vitesse B) ;
//   4. la page note chaque version (note v2) et la compare à ta version.
// Bouton « + qBittorrent » : le .torrent est téléchargé sur C411 puis ajouté à l'arrêt à qBittorrent par son API, dans un des
// dossiers des réglages (15/11/2026, voir « destinations » : un seul dossier possible = ajout direct ; plusieurs = la page
// les propose ; sans dossier réglé : le dossier par défaut de qBittorrent). Rangement des séries activé (Réglages, étape
// « Automatismes ») : une série part dans le dossier Films et rangement.js la range. Sa fiche TMDB est notée dans
// ajouts-recherche.json, pour que Remplacer retrouve les anciennes versions de la même œuvre dans la base du NAS.
//
// Notes (nouvelle notation du 08/11/2026, note.js → v2) : la page calcule note vidéo, note audio et note globale (ton profil)
// à partir des FAITS de chaque version :
//   - lus dans le MediaInfo de la fiche C411 (fiches-c411.js, lecture en arrière-plan, gardés sans limite de durée) ;
//   - à défaut (fiche pas encore lue, ou sans MediaInfo), estimés d'après la taille et le titre (faitsTitre, affichés « estimé ») ;
//   - pour ta version : les débits réels de la base du NAS (faitsBase), ou la fiche C411 si ton fichier y est (même empreinte).
//
// Adresses : /libraryscore/recherche (la page ; avant le 18/11/2026 : /cross-seed/recherche, redirigée par server.js), /api/recherche-c411?q=...&type=movie|tv[&actualiser=1|autres|c411][&memoire=1],
//            GET /api/recherche-c411/faits?h=<empreinte,empreinte…> (faits lus dans les fiches C411),
//            POST /api/recherche-c411/lire { fiches: [{ hash, vo }] } (fiches à lire, dans l'ordre de la page ; 22/11/2026),
//            GET /api/recherche-c411/dossiers?h=<empreinte> (dossiers où ce torrent peut être ajouté),
//            POST /api/recherche-c411/ajouter { hash, titre[, dossier][, jumeaux] } (dossier : un des chemins « qbit » proposés ;
//            jumeaux : la même release sur d'autres trackers, partagée à la fin du téléchargement si le partage automatique est activé),
//            POST /api/recherche-c411/penalites { c411, ygg, tr4ker, estime } (points retirés aux notes, 24/11/2026 ; lus dans INSTALLATION),
//            POST /api/recherche-c411/partager { hash, jumeaux } (« Partager aussi sur… »), GET /api/partages-auto[?h=<empreintes>]
//            (file et journal, ou état de versions), POST /api/partages-auto/retirer { hash } (22/11/2026, lot 2 : partages-auto.js)
//            /profils.js (choix du profil, commun avec Ma bibliothèque), GET /api/profils, POST /api/profils { action, nom, r } (profils.json ;
//            action « enregistrer », « supprimer », ou « original » pour un profil de base enregistré)
//            (page suivante : &depuis=<rang TMDB>&exclure=<id,id...> des films déjà affichés)
//            &tmdb=<id> (lot 3d) : œuvre précise venue de Ma bibliothèque, affichée en premier
// 18/11/2026 : les versions d'une autre œuvre que C411 range sous le même identifiant TMDB qu'un film (une série du même numéro,
// ex. Sex and the City sous Retour vers le futur) sont retirées (autreOeuvre, sansAutreOeuvre), et les films rangés sous l'identifiant
// d'une série (filmDansSerie, sansFilmsDansSerie) ; une ligne dans le journal de l'interface.
// 22/11/2026 : autres trackers (autres-trackers.js) : YggReborn et TR4KER, cochés dans la page (&trackers=c411,ygg,tr4ker ; C411
// seul par défaut). TR4KER par identifiant TMDB (films) ou TVDB / IMDb (séries) ; YggReborn par titre (français et original), les
// réponses gardées seulement si elles contiennent tous les mots d'un des titres et, pour un film, une année à un an près.
// Versions gardées dans recherche-autres-cache.json (lien de téléchargement sans la passkey, jamais envoyé à la page). Fiches lues
// en arrière-plan comme celles de C411 (fiches-ygg.json, fiches-tr4ker.json ; Ygg seulement avec le cookie de session).
// Une version d'un autre tracker de même taille (à 0,05 % près) et de même résolution qu'une version de C411 est la même release :
// marquée « doublon » (la page la range à part) ; de même entre TR4KER et YggReborn (TR4KER gardé). Packs de films : C411 seulement.
// Lot vitesse B (24/11/2026) : versions gardées 1 an (memoire-versions.js), plus 24 h. Recherche en deux parties : la page demande
// d'abord &memoire=1 (relevés d'avant affichés tout de suite, même vieux de plusieurs jours ; C411 interrogé seulement pour une
// œuvre jamais cherchée ; YggReborn et TR4KER jamais), puis, si la réponse liste des trackers dans « aActualiser », la même
// recherche sans memoire : seuls les relevés de plus de 24 h (ou absents) sont redemandés, 1 requête Torznab par tracker et par
// œuvre ; les fiches déjà lues ne sont pas relues. Un relevé qui ne peut pas être redemandé (pause après un 429, tracker
// injoignable) reste affiché avec son erreur.
// Lot vitesse C (24/11/2026) : surveillance des nouveautés (nouveautes.js). Les derniers uploads de chaque tracker, relevés toutes
// les 30 min, sont rattachés aux œuvres de la bibliothèque et à celles déjà cherchées, et ajoutés à leur mémoire des versions
// (« nouveau » pendant 7 jours ; œuvre jamais cherchée : relevé « partiel »). Tant que la surveillance d'un tracker tourne sans
// trou depuis un relevé, celui-ci n'est redemandé qu'au bout de 7 jours au lieu de 24 h (« couvert »). Réglage dans reglages.json
// (« surveillance » : { actif, minutes, trackers }), GET / POST /api/recherche-c411/surveillance (bloc « Nouveautés » de la page).
// Lot D (24/11/2026) : téléchargement semi-automatique (telechargement-auto.js) : oeuvrePour (même réponse que la page pour une
// œuvre), demanderFiches (fiches en fin de file), ajouter(…, { demarrer }) ; notes calculées avec jugement.js, comme la page.
// 25/11/2026 : jumeaux de ta bibliothèque (jumeaux-bibliotheque.js) : versionsPourJumeaux (versions d'une œuvre sur un tracker,
// relevé de moins de 7 jours repris), téléchargement des .torrent par versionPartout ; adresses /api/jumeaux…
// Coût : rien tant que la page ne sert pas ; une recherche = quelques requêtes TMDB + 1 à 2 requêtes C411 par œuvre
// (+ 1 à 2 par saga pour les packs) ; 25 films au plus par page (≈ 17 s de C411 la première fois, puis le cache).

const fs = require("fs");
const path = require("path");

const VALIDITE_C411 = 24 * 3600 * 1000;   // versions C411 gardées 24 h (bouton « Actualiser » pour forcer) ; 7 jours si la surveillance des nouveautés les couvre
const NOUVEAU = require("./nouveautes.js").NOUVEAU; // pastille « nouveau » : 7 jours
const MAX_OEUVRES = 5;                     // œuvres TMDB par page de résultats (une saga compte pour une)
const MAX_SUGGESTIONS = 8;                 // suggestions TMDB proposées pendant la frappe
// genres TMDB (films et séries), pour distinguer deux œuvres du même titre dans les suggestions
const GENRES = { 28: "Action", 12: "Aventure", 16: "Animation", 35: "Comédie", 80: "Crime", 99: "Documentaire", 18: "Drame", 10751: "Familial", 14: "Fantastique", 36: "Histoire",
  27: "Horreur", 10402: "Musique", 9648: "Mystère", 10749: "Romance", 878: "Science-fiction", 10770: "Téléfilm", 53: "Thriller", 10752: "Guerre", 37: "Western",
  10759: "Action et aventure", 10762: "Enfants", 10763: "Actualités", 10764: "Téléréalité", 10765: "Science-fiction et fantastique", 10766: "Feuilleton", 10767: "Débat", 10768: "Guerre et politique" };
const MAX_FILMS = 25;                      // films d'une page au plus, sagas comprises (une requête C411 par film)
// note vidéo (note v2, d'après les faits seuls, sans profil) : sert à choisir ta version de référence quand tu as plusieurs fichiers
const V2 = require("./note.js").v2;
const noteVideo = (f, anim) => (f ? V2.noteVideo(f, { anim })?.note ?? null : null);
const LM = require("./lecteur-mediainfo.js");

const sansAccent = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const arrondi = (x, n = 1) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** n) / 10 ** n);

// Pack de plusieurs films : C411 les nomme Nom.COLLECTION.Année.Année... (wiki « Le nommage de l'upload ») ;
// les autres mots servent aux anciens uploads. « SAGA » n'en fait pas partie (« The Twilight Saga » est un film seul).
const MOTS_PACK = /\s(COLLECTION|INTEGRALE|TRILOGIE|TRILOGY|QUADRILOGIE|QUADRILOGY|PENTALOGIE|HEXALOGIE|OCTALOGIE|DUOLOGIE|COFFRET|BOXSET)\s/;
const estPack = (titre) => MOTS_PACK.test(" " + sansAccent(titre).toUpperCase().replace(/[^A-Z0-9]+/g, " ") + " ");
const MOTS_VIDES = new Set(["the", "le", "la", "les", "l", "des", "de", "du", "d", "of", "and", "et", "a", "an", "un", "une"]);
const motsDe = (x) => sansAccent(x).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((w) => w.length >= 2 && !MOTS_VIDES.has(w));
// ---------- Versions d'une autre œuvre rangées sous le même identifiant TMDB (18/11/2026) ----------
// C411 range parfois sous l'identifiant d'un film la série dont l'identifiant TMDB « tv » porte le même numéro (Sex and the City
// sous Retour vers le futur, 105 ; NYPD Blue sous Amélie ; Torchwood, Dans la chaleur de la nuit, Long Way Round : 24 versions
// sur 5 des 41 films de la collecte du 18/11). Ces versions sont retirées de Rechercher (ni affichées, ni notées, ni gardées en cache) :
//   - un nom de série (S01, S01E02, Saison 2, Season 2, Complete Series), sauf si le titre du film a lui-même cette allure ;
//   - un nom sans aucun mot du titre du film (français, original, titres alternatifs TMDB) mais avec un mot du nom de la série
//     TMDB du même numéro (Sex.And.The.City.1998.INTEGRAL…). « Aucun mot en commun » seul ne suffit pas : LOdyssee, Gladiator2000
//     (mots collés, reconnus par morceau) ou Le.Parc.Jurassique (titre québécois) sont de vraies versions.
const estNomSerie = (t) => /\sS\d{1,2}(E\d{1,3})?\s|\s(SAISON|SEASON)\s\d{1,2}\s|\sCOMPLETE SERIES\s/.test(" " + sansAccent(t).toUpperCase().replace(/[^A-Z0-9]+/g, " ") + " ");
// mots du titre d'un nom de release : ceux avant l'année (Sex.And.The.City.1998.INTEGRAL… -> sex and the city), sinon tous
function motsTitreRelease(nom) {
  const l = sansAccent(nom).replace(/[^a-z0-9]+/g, " ").trim().split(" ");
  const i = l.findIndex((w, k) => k > 0 && /^(19|20)\d{2}$/.test(w));
  return i > 0 ? l.slice(0, i) : l;
}
const motsUtiles = (l) => l.filter((w) => w.length >= 2 && !MOTS_VIDES.has(w) && !/^\d+$/.test(w));
// le titre du nom de release a-t-il un mot d'un de ces titres ? (mot entier, ou morceau d'au moins 4 lettres d'un nom collé)
function aUnMotDe(nom, titres) {
  const brut = motsTitreRelease(nom), n = new Set(motsUtiles(brut)), colle = brut.join("");
  return titres.some((t) => motsUtiles(motsDe(t)).some((w) => n.has(w) || (w.length >= 4 && colle.includes(w))));
}
// Cas inverse (vu le 18/11 : Retour vers le futur sous Sex and the City, groupe « Saison non précisée ») : sous l'identifiant d'une
// série, un nom sans saison ni épisode, sans aucun mot du titre de la série, mais avec un mot du film TMDB du même numéro.
function filmDansSerie(nom, titresSerie, nomsFilm = []) {
  const sd = saisonsDe(nom);
  if (sd.episode || (sd.saisons && sd.saisons.length)) return false;
  if (!titresSerie.some((t) => motsUtiles(motsDe(t)).length)) return false;
  return !aUnMotDe(nom, titresSerie) && nomsFilm.length > 0 && aUnMotDe(nom, nomsFilm);
}
function autreOeuvre(nom, titresFilm, nomsSerie = []) {
  if (estNomSerie(nom)) return !titresFilm.some(estNomSerie);
  if (!titresFilm.some((t) => motsUtiles(motsDe(t)).length)) return false; // titre sans mot utilisable (« M », « 1917 ») : on garde
  return !aUnMotDe(nom, titresFilm) && nomsSerie.length > 0 && aUnMotDe(nom, nomsSerie);
}

// années citées dans un titre de release (Nom.COLLECTION.2001.2011... -> [2001, 2011])
const anneesDe = (titre) => [...new Set((" " + String(titre).replace(/[^0-9]+/g, " ") + " ").match(/ (19\d{2}|20\d{2})(?= )/g) || [])].map(Number);

// ---------- Lecture d'un titre de release ----------
function lireTitre(titre) {
  const t = " " + String(titre).toUpperCase().replace(/[._()\[\]+-]+/g, " ") + " ";
  const res = /\s(2160P|4K|UHD)\s/.test(t) ? 2160 : /\s1080[PI]\s/.test(t) ? 1080 : /\s720P\s/.test(t) ? 720 : /\s576P\s/.test(t) ? 576 : /\s(480P|DVDRIP|SD)\s/.test(t) ? 480 : null;
  const codec = /\sAV1\s/.test(t) ? "AV1" : /\s(X265|H265|HEVC)\s|\sH 265\s/.test(t) ? "H.265" : /\s(X264|H264|AVC)\s|\sH 264\s/.test(t) ? "H.264" : /\s(XVID|DIVX)\s/.test(t) ? "XviD" : null;
  const dv = /\s(DV|DOVI|DOLBY VISION|DOLBYVISION)\s/.test(t), hdr = /\s(HDR|HDR10|HDR10PLUS)\s/.test(t);
  const source = (t.match(/\s(REMUX|BDMV|HDLIGHT|4KLIGHT|BLURAY|BDRIP|BRRIP|WEB DL|WEBDL|WEBRIP|WEB|HDTV|DVDRIP)\s/) || [])[1] || null;
  let vf = "VO ?";
  if (/\sVFQ\s/.test(t) && !/\s(VFF|TRUEFRENCH|VF2)\s/.test(t)) vf = "VFQ";
  else if (/\sVFB\s/.test(t) && !/\s(VFF|TRUEFRENCH|VF2)\s/.test(t)) vf = "VFB";
  else if (/\s(VFF|TRUEFRENCH|VF2|VOF|VFI|MULTI|FRENCH)\s/.test(t)) vf = "VFF";
  else if (/\sVOSTFR\s/.test(t)) vf = "VOSTFR";
  const multi = /\sMULTI\s/.test(t);
  // audio : débit courant d'une piste (Mb/s) selon le format et les canaux annoncés (vérifié sur des MediaInfo de C411 :
  // DDP 7.1 = 768 kb/s, TrueHD Atmos ≈ 3,2 Mb/s). Sans perte (TrueHD / Atmos, DTS-HD MA) : en MULTI, une seule piste l'est
  // en général, l'autre est en E-AC3 / AC3 ; avec perte : 2 pistes identiques en MULTI.
  const canaux = /\s7 1\s|DDP7|DD7/.test(t) ? 7.1 : /\s5 1\s|DDP5|DD5/.test(t) ? 5.1 : /\s2 0\s|STEREO/.test(t) ? 2 : null;
  // « Atmos » seul ne veut pas dire sans perte : en E-AC3 / DDP (« EAC3 Atmos », « DDP Atmos »), c'est une piste avec perte
  // d'environ 768 kb/s ; Atmos est sans perte seulement avec TrueHD (ou sans autre format annoncé)
  const atmos = /\sATMOS\s/.test(t), avecPerte = /\s(EAC3|E AC3|DDP|DDP5|DDP7|DD|AC3)\s/.test(t);
  // sans perte d'après le wiki C411 « Films & Vidéos » : TrueHD (Atmos), DTS-HD MA, DTS:X (« DTSX »), LPCM
  const sansPerte = /\sTRUEHD\s/.test(t) || (atmos && !avecPerte) ? 3.3 : /\sDTSX\s|\sDTS X\s/.test(t) ? 3.5
    : /\sDTS HD|\sDTS MA|\sDTSHD/.test(t) ? 3 : /\sL?PCM\s/.test(t) ? (canaux === 2 ? 1.5 : 4.6) : 0;
  const eac3 = canaux === 7.1 || atmos ? 0.768 : canaux === 2 ? 0.224 : 0.64;
  const piste = /\sDTS\s/.test(t) && !sansPerte ? 1.5 : /\s(EAC3|E AC3|DDP|DDP5|DDP7|DD\+)/.test(t) ? eac3
    : /\s(AC3|DD5|DD)\s?/.test(t) ? (canaux === 2 ? 0.192 : 0.448)
    // HE-AAC : AAC « haute efficacité », plus léger que l'AAC courant (vérifié sur un MediaInfo QTZ : 5.1 = 228 kb/s ; stéréo ≈ 80 kb/s)
    : /\sHE\s?AAC|\sAAC\s?HE\s|\sHEAAC\s/.test(t) ? (canaux === 2 ? 0.08 : 0.224) : /\s(AAC|OPUS)\s/.test(t) ? (canaux === 2 ? 0.16 : 0.32) : 0.45;
  // Le wiki C411 : le codec du titre est celui de la piste VF la plus riche (lossy), ou de la piste sans perte (souvent la VO) ;
  // les autres pistes sont donc au mieux du même format avec perte.
  // nombre de pistes audio : MULTI = la VO + le français ; VF2 = deux pistes françaises (VFF + VFQ, « MULTI.VF2 obligatoire »).
  // MULTI.VF2 = 3 pistes (vérifié sur les NFO de PopHD et Monsterjp, Cinquante Nuances de Grey) ; VF2 seul = 2 ; sinon 1.
  // (Un film français en MULTI.VF2 peut n'en avoir que 2, la VO étant déjà la VFF : le titre ne permet pas de le savoir.)
  const vf2 = /\sVF2\s/.test(t);
  const nbPistes = (multi ? 1 : 0) + (vf2 ? 2 : 1);
  // sans perte : une seule piste l'est en général, les autres sont en E-AC3 / AC3 ; avec perte : pistes identiques
  const audioMbps = sansPerte ? sansPerte + (nbPistes - 1) * (piste === 0.45 ? eac3 : piste) : piste * nbPistes;
  return { res, codec, hdr: dv ? (hdr ? "HDR / DV" : "DV") : hdr ? "HDR" : null, dvSeul: dv && !hdr, source: source ? ({ "WEB DL": "WEB-DL", WEBDL: "WEB-DL", WEBRIP: "WEBRip", BLURAY: "BluRay", BDRIP: "BDRip", BRRIP: "BRRip", HDLIGHT: "HDLight", "4KLIGHT": "4KLight", REMUX: "REMUX", BDMV: "BDMV", WEB: "WEB", HDTV: "HDTV", DVDRIP: "DVDRip" }[source] || source) : null, vf, audioMbps, nbPistes, sansPerte: !!sansPerte,
    // audio lourd : sans perte, ou DTS (1,5 Mb/s par piste) : en MULTI, l'audio peut dépasser la moitié du fichier
    audioLourd: !!sansPerte || piste >= 1.5 };
}

// Saisons couvertes par un titre : épisode seul, liste de saisons, ou null = intégrale
function saisonsDe(titre) {
  const t = " " + String(titre).toUpperCase().replace(/[._()\[\]]+/g, " ") + " ";
  if (/\sS\d{1,2}\s?E\d{1,3}/.test(t) || /\s\d{1,2}X\d{2}\s/.test(t)) return { episode: true, saisons: [] };
  const plage = t.match(/\sS(\d{1,2})\s?-?\s?S(\d{1,2})\s/);
  if (plage) { const a = +plage[1], b = +plage[2], l = []; for (let i = Math.min(a, b); i <= Math.max(a, b); i++) l.push(i); return { episode: false, saisons: l }; }
  const seules = [...t.matchAll(/\s(?:S|SAISON\s|SEASON\s)(\d{1,2})(?=\s)/g)].map((m) => +m[1]);
  if (seules.length) return { episode: false, saisons: [...new Set(seules)] };
  if (/\s(INTEGRALE|INTÉGRALE|INTEGRAL|COMPLETE|COMPLETE SERIES)\s/.test(t)) return { episode: false, saisons: null }; // INTEGRAL (sans E) : 18/11/2026
  return { episode: false, saisons: [] };
}

// classe de résolution d'un fichier : d'après sa largeur, sinon son libellé (1080p...)
function classeRes(t) {
  const l = Number(t?.largeur) || 0;
  if (l) return l >= 3000 ? 2160 : l >= 1700 ? 1080 : l >= 1100 ? 720 : l >= 700 ? 576 : 480;
  const m = String(t?.res || "").match(/(2160|1080|720|576|480)/);
  return m ? Number(m[1]) : /4K|UHD/i.test(t?.res || "") ? 2160 : null;
}

// ---------- Faits estimés d'après le titre (version sans MediaInfo lu) ----------
// global : débit total (Mb/s) d'après la taille et la durée. Même estimation de l'audio que l'ancienne note (lireTitre).
const LARGEUR = { 2160: 3840, 1080: 1920, 720: 1280, 576: 720, 480: 720 };
function faitsTitre(titre, global) {
  const l = lireTitre(titre);
  const t = " " + String(titre).toUpperCase().replace(/[._()\[\]+-]+/g, " ") + " ";
  const w = LARGEUR[l.res] || 1920, h = Math.round(w * 9 / 16);
  const video = global ? global - Math.min(l.audioMbps, global * (l.audioLourd ? 0.7 : l.nbPistes >= 3 ? 0.6 : 0.4)) : null;
  const plus = /\s(HDR10PLUS|HDR10P|HDR10 PLUS)\s/.test(t) || /HDR10\+/i.test(titre);
  const hdr = l.dvSeul ? "DV seul" : l.hdr === "HDR / DV" ? (plus ? "DV + HDR10+" : "DV + HDR10") : l.hdr === "HDR" ? (plus ? "HDR10+" : "HDR10") : "SDR";
  const canaux = /\s7 1\s|DDP7|DD7/.test(t) ? 8 : /\s2 0\s|STEREO/.test(t) ? 2 : 6;
  const atmos = /\sATMOS\s/.test(t);
  // format de la piste annoncée dans le titre
  const annonce = /\sTRUEHD\s/.test(t) || (atmos && !/\s(EAC3|E AC3|DDP|DDP5|DDP7|DD|AC3)\s/.test(t)) ? { format: `Dolby TrueHD${atmos ? " with Dolby Atmos" : ""}`, brut: atmos ? "MLP FBA" : "MLP", debit: 3300, sansPerte: true }
    : /\sDTSX\s|\sDTS X\s/.test(t) ? { format: "DTS:X", brut: "DTS XLL X", debit: 3500, sansPerte: true }
    : /\sDTS HD|\sDTS MA|\sDTSHD/.test(t) ? { format: "DTS-HD Master Audio", brut: "DTS XLL", debit: 3000, sansPerte: true }
    : /\sL?PCM\s/.test(t) ? { format: "PCM", brut: "PCM", debit: canaux === 2 ? 1536 : 4608, sansPerte: true }
    : /\sDTS\s/.test(t) ? { format: "DTS", brut: "DTS", debit: 1509 }
    : /\s(EAC3|E AC3|DDP|DDP5|DDP7|DD\+)/.test(t) ? { format: `Dolby Digital Plus${atmos ? " with Dolby Atmos" : ""}`, brut: atmos ? "E-AC-3 JOC" : "E-AC-3", debit: canaux === 8 || atmos ? 768 : canaux === 2 ? 224 : 640 }
    : /\s(AC3|DD5|DD)\s?/.test(t) ? { format: "Dolby Digital", brut: "AC-3", debit: canaux === 2 ? 192 : 448 }
    : /\sHE\s?AAC|\sAAC\s?HE\s|\sHEAAC\s/.test(t) ? { format: "HE-AAC", brut: "HE-AAC", debit: canaux === 2 ? 80 : 224 }
    : /\sAAC\s/.test(t) ? { format: "AAC", brut: "AAC", debit: canaux === 2 ? 160 : 320 } : /\sOPUS\s/.test(t) ? { format: "Opus", brut: "Opus", debit: canaux === 2 ? 128 : 256 }
    : { format: "", brut: "", debit: null };
  const avecPerte = annonce.sansPerte ? { format: "Dolby Digital Plus", brut: "E-AC-3", debit: 640 } : annonce;
  const piste = (a, langue) => ({ format: a.format, brut: a.brut, canaux: a.sansPerte ? Math.max(canaux, 6) : canaux, debit: a.debit, langue, role: "" });
  // langues : VFF / VFQ / VFB annoncée, + la VO si MULTI, + la VFQ si VF2 ; sans perte en MULTI : en général la VO (wiki C411)
  const vf = { VFF: "vff", VFQ: "vfq", VFB: "vfb" }[l.vf] || (l.vf === "VO ?" ? "?" : "vo");
  const multi = /\sMULTI\s/.test(t), vf2 = /\sVF2\s/.test(t);
  const pistes = [];
  if (vf !== "vo") pistes.push(piste(multi && annonce.sansPerte ? avecPerte : annonce, vf2 ? "vff" : vf));
  if (vf2) pistes.push(piste(avecPerte, "vfq"));
  if (multi || vf === "vo") pistes.push(piste(annonce, "vo"));
  // sous-titres (lot VOSTFR) : « VOSTFR » dans le titre = sous-titres français ; sinon inconnus (non pénalisé)
  const st = /\s(VOSTFR|SUBFRENCH|STFR)\s/.test(t) ? [{ langue: "fr", force: false, sdh: false }] : undefined;
  // H.264 10 bits (Hi10P, surtout les animés) d'après le nom : « Hi10P », ou « 10bits » avec x264 / H264 (22/11/2026)
  const hi10 = /\sHI10P?\s/.test(t);
  return { estime: true, w, h, bits: /\s10 ?BITS?\s/.test(t) || hi10 ? 10 : 8, hdr, codec: l.codec || (hi10 ? "H.264" : null), video: video > 0 ? arrondi(video, 2) : null, lib: "", enc: null, pistes, st };
}

// ---------- Faits de ta version, d'après la base du NAS (débits réels lus par MediaInfo) ----------
// Formats audio de la base (preparer-uploads.js, codecAudio) -> noms MediaInfo, compris par la note v2
const FORMATS_BASE = { "EAC3.ATMOS": ["Dolby Digital Plus with Dolby Atmos", "E-AC-3 JOC"], EAC3: ["Dolby Digital Plus", "E-AC-3"], AC3: ["Dolby Digital", "AC-3"],
  DTS: ["DTS", "DTS"], DTSX: ["DTS:X", "DTS XLL X"], "DTS.HD.MA": ["DTS-HD Master Audio", "DTS XLL"], "TRUEHD.ATMOS": ["Dolby TrueHD with Dolby Atmos", "MLP FBA"],
  TRUEHD: ["Dolby TrueHD", "MLP"], AAC: ["AAC", "AAC"], OPUS: ["Opus", "Opus"], LPCM: ["PCM", "PCM"], FLAC: ["FLAC", "FLAC"], MP3: ["MPEG Audio", "MPEG Audio"] };
const HDR_BASE = { "DV.HDR10PLUS": "DV + HDR10+", "DV.HDR10": "DV + HDR10", DV: "DV seul", HDR10PLUS: "HDR10+", HDR10: "HDR10", HDR: "HLG" };
const codecNorme = (c) => /AV1/i.test(c || "") ? "AV1" : /265|HEVC/i.test(c || "") ? "H.265" : /264|AVC/i.test(c || "") ? "H.264" : /XVID|DIVX|MPEG-4/i.test(c || "") ? "XviD" : c || null;
const canauxNb = (c) => { const m = String(c || "").match(/(\d+)\.(\d)/); return m ? +m[1] + +m[2] : parseInt(c, 10) || null; };

// Faits de ta version (un fichier, ou les épisodes d'une saison) pour la note v2, d'après la base du NAS.
// Faits complets (« faits v2 » de base-nas.js, depuis le 08/11/2026) : bits, encodeur et réglages d'encodage (effort), conteneur,
// HDR exact, débit vidéo d'après la taille réelle de la piste, langue / titre / rôle de chaque piste (audiodescription et
// commentaires écartés, comme pour les fiches C411). Anciennes entrées (avant la mise à jour de la base) : bits et effort comptés × 1.
// Épisodes d'une saison : débit vidéo moyen pondéré par la durée, réglages et caractéristiques les plus fréquents,
// pistes regroupées (même langue, même rôle, même format, mêmes canaux) avec leur débit moyen.
// langue : champ « langue » de la base (VFF, VFQ, MULTi.VF2…) : langue d'une piste « French » sans précision (comme lireLangue).
// IMAX / Open Matte dans le nom du fichier ou du torrent : image pleine (format variable), les bandes noires ne sont pas retirées
const PLEIN_CADRE = /(^|[^a-z])(imax|open[ ._-]?matte)([^a-z]|$)/i;
const LIB_CONNUE = /x26[45]|nvenc|qsv|quick ?sync|amf|vce|videotoolbox|svt|rav1e|aom|xvid|divx/i;
function faitsBase(fichiers, { vo = null } = {}) {
  const T = (e) => e.analyse?.technique || {};
  const avec = fichiers.filter((e) => T(e).duree > 0);
  if (!avec.length) return null;
  const majoritaire = (fn, liste = fichiers) => { const c = new Map(); for (const e of liste) { const v = fn(e); if (v != null && v !== "") c.set(v, (c.get(v) || 0) + 1); } return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; };
  const D = (e) => T(e).debits || {};
  const complets = avec.every((e) => D(e).v >= 2);
  const dureeTot = avec.reduce((t, e) => t + T(e).duree, 0);
  const global = avec.reduce((t, e) => t + (e.taille || 0), 0) * 8 / (dureeTot * 60) / 1e6; // Mb/s
  let vSomme = 0, vDuree = 0, aSomme = 0, aDuree = 0;
  const mesures = new Set();
  for (const e of avec) {
    const d = D(e), du = T(e).duree;
    const audio = (d.audios || []).reduce((t, a) => t + (a.debit || 0), 0) / 1000;
    if (audio) { aSomme += audio * du; aDuree += du; }
    if (d.video > 0) { vSomme += d.video / 1000 * du; vDuree += du; mesures.add(d.videoMesure || (d.videoEstime ? "estime" : "etiquette")); }
  }
  let video = vDuree ? vSomme / vDuree : null;
  if (!video && global) { video = Math.max(global - (aDuree ? aSomme / aDuree : 0.64), global * 0.5); mesures.add("estime"); }
  if (!(video > 0)) return null;
  const langueRelease = majoritaire((e) => T(e).langue) || "";
  const vf2 = /VF2/i.test(langueRelease);
  const ctx = { vo, vfDefaut: LM.vfDefaut(langueRelease, []) };
  // pistes de chaque fichier, puis regroupées entre épisodes
  const pistes = new Map();
  for (const e of avec) {
    const vues = new Map();
    let nFrSansPrecision = 0;
    for (const a of D(e).audios || []) {
      const titre = a.titre || "", code = a.code || (a.langue && a.langue !== "?" ? a.langue : "");
      const service = String(a.service || "").replace(/impair/i, "visually impaired ").replace(/\bVI\b/, "visually impaired").replace(/\bCO\b|comment\w*/i, "commentary");
      let l;
      if (!code && !titre) l = { langue: "?", role: "" };                      // langue inconnue : pas pénalisée
      else {
        l = LM.lireLangue(code, titre, service, ctx);
        // MULTi.VF2 sans précision sur les pistes : la première piste française est la VFF, la seconde la VFQ
        const precise = /-|\(|vf[fqb]|québ|queb|canad|belg|france/i.test(`${code} ${titre}`);
        if (vf2 && ["vff", "vfq", "vfb"].includes(l.langue) && !precise && !l.role) l.langue = nFrSansPrecision++ === 0 ? "vff" : "vfq";
      }
      const f = FORMATS_BASE[String(a.format || "").toUpperCase()] || [a.format || "", a.format || ""];
      const p = { format: a.commercial || f[0], brut: a.brut || f[1], canaux: canauxNb(a.canaux), langue: l.langue, role: l.role, titre: titre.slice(0, 60) };
      const k0 = `${p.langue}|${p.role}|${p.brut}|${p.canaux}`;
      const rang = (vues.get(k0) || 0) + 1; vues.set(k0, rang);
      const k = `${k0}#${rang}`;
      if (!pistes.has(k)) pistes.set(k, { ...p, s: 0, nd: 0 });
      const x = pistes.get(k); if (a.debit) { x.s += a.debit; x.nd++; }
    }
  }
  const lib = majoritaire((e) => D(e).lib, avec) || "";
  const { enc, reglages } = LM.lireReglages(majoritaire((e) => D(e).reglages, avec), lib);
  const res = majoritaire((e) => classeRes(T(e)));
  const mesure = mesures.has("estime") ? "estime" : mesures.size === 1 ? [...mesures][0] : "etiquette";
  // sous-titres (lot VOSTFR, faits « v 3 » de la base) : ceux présents dans au moins la moitié des fichiers (épisodes d'une saison) ;
  // inconnus (undefined, critère non pénalisé) tant qu'un fichier n'a pas été complété par la mise à jour de la base
  let st;
  if (avec.every((e) => Array.isArray(D(e).st))) {
    const n = new Map();
    for (const e of avec) for (const x of LM.unique(D(e).st)) { const k = `${x.langue}|${x.force}|${x.sdh}|${x.img}`; n.set(k, { x, c: (n.get(k)?.c || 0) + 1 }); }
    st = [...n.values()].filter((y) => y.c * 2 >= avec.length).map((y) => y.x);
  }
  return {
    base: true, complets, conteneur: majoritaire((e) => D(e).conteneur, avec),
    pleinCadre: avec.some((e) => PLEIN_CADRE.test(`${e.nom || ""} ${e.qbit?.nom || ""}`)) || undefined,
    w: majoritaire((e) => T(e).largeur) || LARGEUR[res] || 1920, h: majoritaire((e) => T(e).hauteur) || null,
    par: majoritaire((e) => D(e).par, avec) || undefined, // anamorphique (faits « v 4 » de la base, 12/11/2026)
    bits: complets ? majoritaire((e) => D(e).bits, avec) || 8 : null,
    hdr: majoritaire((e) => D(e).hdr, avec) || HDR_BASE[majoritaire((e) => T(e).hdr)] || "SDR",
    // Ton équipement (faits « v 6 » de la base, 22/11/2026) : profil Dolby Vision, 3D
    dvp: majoritaire((e) => D(e).dvp, avec) || undefined, d3: avec.some((e) => D(e).d3) || undefined,
    codec: codecNorme(majoritaire((e) => T(e).codec)), video: arrondi(video, 2), videoMesure: mesure,
    lib: LIB_CONNUE.test(lib) ? lib.slice(0, 60) : "", enc: enc && Object.values(enc).some((x) => x != null) ? enc : null, reglages,
    // notation poussée (18/11/2026) : MaxFALL et réglages complets (faits « v 5 » de la base), source d'après le nom du fichier
    // ou du torrent (REMUX, BDMV, WEB-DL, WEBRip, HDTV)
    maxfall: majoritaire((e) => D(e).maxfall, avec) || undefined, pousse: avec.every((e) => D(e).v >= 5),
    source: majoritaire((e) => V2.sourceDe(`${e.nom || ""} ${e.qbit?.nom || ""}`), avec) || undefined,
    pistes: [...pistes.values()].map(({ s, nd, ...p }) => ({ ...p, debit: nd ? Math.round(s / nd) : null })), st,
  };
}


function creer({ base, env, scriptEnCours, journal = () => {} }) {
  process.env.CS_BASE = process.env.CS_BASE || base; // dossier des données (lot 4d : le code, lui, est à côté de ce fichier)
  const CODE = path.join(__dirname, "..");
  const config = require(path.join(CODE, "config.js"));
  const c411 = require(path.join(CODE, "c411.js"));
  const TMDB_URL = process.env.TMDB_URL || "https://api.themoviedb.org/3";
  const QBIT_URL = env.QB_URL || "http://127.0.0.1:8080";
  // Pas de qBittorrent (lot 4b : "QBIT": "non" dans les réglages) : la recherche et les notes marchent, sans « + qBittorrent »
  const SANS_QBIT = /^(non|no|0|false)$/i.test(env.QBIT || "");
  const CACHE = path.join(base, "recherche-c411-cache.json");
  const CACHE_AUTRES = path.join(base, "recherche-autres-cache.json"); // versions de YggReborn et TR4KER (22/11/2026)
  const AT = require(path.join(CODE, "autres-trackers.js"));
  AT.brancherJournal((t) => journal(`Rechercher : ${t}`)); // pauses après un refus « trop de requêtes » (429), 23/11/2026
  // 27/11/2026 : vraie empreinte des .torrent (parfois différente de celle annoncée par le tracker) ; correspondance gardée
  const EMP = require("./empreintes.js");
  const VRAIES = EMP.memoire(base);
  const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
  // Mémoire durable des versions relevées (lot vitesse B, 24/11/2026 : memoire-versions.js), lue une fois, index par empreinte.
  // Lien YggReborn gardé sans la passkey : « {passkey} » à sa place, remise juste avant le téléchargement (lienReel).
  const PASSKEY = "{passkey}";
  const cleYgg = () => AT.TRACKERS.ygg ? AT.TRACKERS.ygg.cle() : "";
  const sansPasskey = (l) => { const c = cleYgg(); if (!l || !c || c.length < 8) return l; return String(l).split(c).join(PASSKEY).split(encodeURIComponent(c)).join(PASSKEY); };
  const lienReel = (l) => (l && l.includes(PASSKEY) ? l.split(PASSKEY).join(cleYgg()) : l);
  const MEM = require("./memoire-versions.js");
  const MC = MEM.creer({ fichier: CACHE, journal });
  const MA = MEM.creer({ fichier: CACHE_AUTRES, max: 20000, journal, nettoyer: (e) => {
    if (!(e.liste || []).some((v) => v.lien && sansPasskey(v.lien) !== v.lien)) return e;
    return { ...e, liste: e.liste.map((v) => (v.lien ? { ...v, lien: sansPasskey(v.lien) } : v)) };
  } });

  // ---------- Un seul accès à C411 à la fois ----------
  let file = Promise.resolve(), occupe = 0;
  const enFile = (fn) => { occupe++; const p = file.then(fn).finally(() => { occupe--; }); file = p.catch(() => {}); return p; };
  // Un script qui interroge C411 tourne-t-il ? (deux rythmes séparés dépasseraient les limites de C411)
  // 01/12/2026 : seul un vrai chargement de c411.js compte (avant : le nom « chercher-c411.js » cité dans base-nas.js bloquait Rechercher
  // pendant « Mettre à jour la base du NAS », qui n'interroge pas C411)
  function scriptC411() {
    const s = scriptEnCours();
    if (!s) return null;
    try { return /["'](?:\.{1,2}\/)?c411\.js["']/.test(fs.readFileSync(path.join(CODE, s.script), "utf8")) ? s.titre : null; } catch (e) { return null; }
  }
  let cleOk = false;
  async function cleC411() {
    if (cleOk) return true;
    const rl = { question: async () => "" }; // pas de question dans l'interface : la clé doit déjà être enregistrée
    cleOk = await c411.preparerCle(rl);
    return cleOk;
  }

  // ---------- Fiches C411 (MediaInfo), lues en arrière-plan ----------
  const lesFiches = require("./fiches-c411.js").creer({ base, c411, enFile, scriptC411, cleC411, journal });
  // fiches de YggReborn et TR4KER : même lecteur, une file par tracker (Ygg : seulement avec le cookie de session)
  const fichesAutres = {};
  for (const T of Object.values(AT.TRACKERS)) fichesAutres[T.id] = require("./fiches-c411.js").creer({ base, journal, source: {
    id: T.id, nom: T.nom, fichier: `fiches-${T.id}.json`, pause: null,
    pret: async () => T.disponible() && T.fichesPossibles(),
    lire: (h, c) => T.fiche({ ref: c.ref, titre: c.nom }),
  } });
  // Session YggReborn (22/11/2026) : une visite par jour au plus, seulement avec un cookie enregistré, pour garder la session
  // vivante et ses cookies à jour (autres-trackers.js) ; session expirée -> signalée dans la page Rechercher et le journal.
  const entretien = async () => {
    if (!AT.TRACKERS.ygg.fichesPossibles() || AT.visiteRecente(20 * 3600 * 1000)) return;
    const r = await AT.entretenirYgg().catch(() => null);
    if (!r) return;
    if (r.ok) { if (fichesAutres.ygg.etat().arret) fichesAutres.ygg.signaler(null); }
    else { fichesAutres.ygg.signaler(r.texte); journal(`Rechercher : ${r.texte}.`); }
  };
  setTimeout(entretien, 5 * 60 * 1000).unref?.();
  setInterval(entretien, 3600 * 1000).unref?.();
  // faits d'une empreinte, quel que soit le tracker (une empreinte n'existe que sur un tracker : chacun modifie le .torrent)
  const faitsTous = (h) => { const f = lesFiches.faits(h); if (f !== undefined) return f; for (const x of Object.values(fichesAutres)) { const g = x.faits(h); if (g !== undefined) return g; } return undefined; };
  const enAttenteTous = (hs) => [...lesFiches.enAttente(hs), ...Object.values(fichesAutres).flatMap((x) => x.enAttente(hs))];
  const tailleFiles = () => lesFiches.taille() + Object.values(fichesAutres).reduce((t, x) => t + x.taille(), 0);

  // ---------- TMDB ----------
  const cacheTmdb = new Map();
  async function tmdb(chemin, params = {}) {
    const k = chemin + JSON.stringify(params);
    const c = cacheTmdb.get(k);
    if (c && Date.now() - c.t < 6 * 3600 * 1000) return c.v;
    const cle = config.secrets().tmdbCle;
    if (!cle) throw new Error("clé TMDB non enregistrée (configuration/secrets.json)");
    const url = new URL(TMDB_URL + chemin);
    for (const [a, b] of Object.entries(params)) url.searchParams.set(a, b);
    const headers = {};
    if (cle.length > 40) headers.Authorization = `Bearer ${cle}`; else url.searchParams.set("api_key", cle);
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`TMDB : erreur HTTP ${r.status}`);
    const v = await r.json();
    if (cacheTmdb.size > 300) cacheTmdb.clear();
    cacheTmdb.set(k, { t: Date.now(), v });
    return v;
  }

  // ---------- Base du NAS (relue seulement quand elle change) ----------
  let baseNas = { mtime: 0, parOeuvre: new Map(), majLe: null };
  function lireBase() {
    const f = path.join(base, "base-nas.json");
    let st; try { st = fs.statSync(f); } catch (e) { return baseNas; }
    if (st.mtimeMs === baseNas.mtime) return baseNas;
    const b = lireJson(f, null);
    const parOeuvre = new Map();
    for (const e of Object.values(b?.fichiers || {})) {
      const tm = e.analyse?.tmdb;
      if (!tm?.id) continue;
      const k = `${tm.type}|${tm.id}`;
      if (!parOeuvre.has(k)) parOeuvre.set(k, []);
      parOeuvre.get(k).push(e);
    }
    baseNas = { mtime: st.mtimeMs, parOeuvre, majLe: b?.majLe || null };
    return baseNas;
  }
  // Ta version (un fichier, ou plusieurs épisodes) : caractéristiques, débits réels, qualité estimée
  function decrire(fichiers, anim = false, vo = null) {
    const avec = fichiers.filter((e) => e.analyse?.technique?.duree > 0);
    const taille = fichiers.reduce((t, e) => t + (e.taille || 0), 0);
    const T = (e) => e.analyse?.technique || {};
    const majoritaire = (fn) => { const c = new Map(); for (const e of fichiers) { const v = fn(e); if (v != null && v !== "") c.set(v, (c.get(v) || 0) + 1); } return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; };
    const melange = (fn) => new Set(fichiers.map(fn).filter((v) => v != null && v !== "")).size > 1;
    const dureeTot = avec.reduce((t, e) => t + T(e).duree, 0);
    const global = dureeTot ? avec.reduce((t, e) => t + (e.taille || 0), 0) * 8 / (dureeTot * 60) / 1e6 : null; // Mb/s
    // débit vidéo : moyenne pondérée par la durée ; à défaut, global moins l'audio mesuré
    let vSomme = 0, vDuree = 0, estime = false, aSomme = 0, aDuree = 0;
    for (const e of avec) {
      const d = T(e).debits || {}, du = T(e).duree;
      const audio = (d.audios || []).reduce((t, a) => t + (a.debit || 0), 0) / 1000;
      if (audio) { aSomme += audio * du; aDuree += du; }
      if (d.video > 0) { vSomme += d.video / 1000 * du; vDuree += du; if (d.videoEstime) estime = true; }
    }
    const audioMbps = aDuree ? aSomme / aDuree : null;
    let video = vDuree ? vSomme / vDuree : null;
    if (!video && global) { video = Math.max(global - (audioMbps ?? 0.64), global * 0.5); estime = true; }
    const res = majoritaire((e) => classeRes(T(e)));
    const codec = majoritaire((e) => T(e).codec);
    // pistes audio (langue, titre de la piste s'il est connu, format, canaux, débit moyen). Les pistes de même langue et
    // même format d'un fichier restent séparées (VFF + VFQ = deux « fr ») ; seuls les épisodes d'une saison sont regroupés.
    const pistes = new Map();
    for (const e of avec) {
      const vues = new Map();
      for (const a of T(e).debits?.audios || []) {
        const titre = a.titre || a.nom || a.title || null;
        const libelle = [a.langue, titre ? `(${titre})` : null, a.format, a.canaux].filter(Boolean).join(" ");
        const rang = (vues.get(libelle) || 0) + 1; vues.set(libelle, rang);
        const k = `${libelle}#${rang}`;
        if (!pistes.has(k)) pistes.set(k, { libelle, langue: a.langue, format: a.format, canaux: a.canaux, n: 0, s: 0, nd: 0 });
        const x = pistes.get(k); x.n++; if (a.debit) { x.s += a.debit; x.nd++; }
      }
    }
    const duree = avec.length ? Math.round(dureeTot / avec.length) : null;
    // langue de ta version : champ « langue » de la base, sinon d'après les pistes audio (comme la page « Ma bibliothèque »)
    const langue = majoritaire((e) => T(e).langue);
    const francais = avec.some((e) => (T(e).debits?.audios || []).some((a) => /^(fr|fre|fra|french|fran)/i.test(a.langue || "")));
    const audiosConnus = avec.some((e) => (T(e).debits?.audios || []).some((a) => a.langue));
    let vf = langue ? lireTitre(langue).vf : "VO ?";
    if (vf === "VO ?") vf = francais ? "VF ?" : audiosConnus ? "VO" : "?";
    // faits pour la note v2 (faitsBase : faits complets de la base, ou anciens débits seulement)
    const faits = faitsBase(fichiers, { vo });
    return {
      faits,
      vf, goh: dureeTot ? avec.reduce((t, e) => t + (e.taille || 0), 0) / 1e9 / (dureeTot / 60) : null,
      chemins: fichiers.map((e) => e.rel || e.chemin), nb: fichiers.length, taille,
      // téléchargement semi-automatique (24/11/2026) : chemins sur le disque et dossiers réglés de ces fichiers
      absolus: fichiers.map((e) => e.chemin).filter(Boolean), dossiers: [...new Set(fichiers.map((e) => config.dossierEntree(e)?.windows).filter(Boolean))],
      caracteristiques: [majoritaire((e) => T(e).res), codec, majoritaire((e) => T(e).hdr) || "SDR", majoritaire((e) => T(e).source), majoritaire((e) => T(e).langue), majoritaire((e) => T(e).audio)].filter(Boolean),
      melange: ["res", "codec", "source"].filter((k) => melange((e) => T(e)[k])),
      duree, dureeTotale: dureeTot || null,
      debits: { global: arrondi(global), video: arrondi(video), videoEstime: estime, audio: [...pistes.values()].map((x) => ({ piste: x.libelle, debit: x.nd ? Math.round(x.s / x.nd) : null })) },
      audioMbps, res, codec,
      noteVideo: arrondi(noteVideo(faits, anim), 1), // note vidéo des faits : choisit le fichier de référence quand il y en a plusieurs
      enPartage: fichiers.filter((e) => e.qbit).length,
      hashes: [...new Set(fichiers.map((e) => e.qbit?.hash).filter(Boolean).map((h) => String(h).toLowerCase()))],
    };
  }

  // ---------- qBittorrent ----------
  let cookie = null;
  async function connexion() {
    const id = config.secrets();
    if (id.qbitUtilisateur === undefined) { cookie = ""; return; }
    const rep = await fetch(`${QBIT_URL}/api/v2/auth/login`, { method: "POST", headers: { Referer: QBIT_URL }, body: new URLSearchParams({ username: id.qbitUtilisateur, password: id.qbitMotDePasse || "" }), signal: AbortSignal.timeout(5000) });
    const sc = rep.headers.get("set-cookie");
    cookie = sc ? sc.split(";")[0] : "";
  }
  async function qbit(chemin, { params, corps } = {}) {
    if (cookie === null) await connexion();
    for (let essai = 0; essai < 2; essai++) {
      const url = `${QBIT_URL}/api/v2/${chemin}${params ? "?" + new URLSearchParams(params) : ""}`;
      const rep = await fetch(url, corps
        ? { method: "POST", body: corps, headers: { Referer: QBIT_URL, ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(20000) }
        : { headers: { Referer: QBIT_URL, ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(5000) });
      if (rep.status === 403 && essai === 0) { await connexion(); continue; }
      if (!rep.ok) throw new Error(`qBittorrent ${chemin} : erreur HTTP ${rep.status}`);
      const t = await rep.text();
      try { return JSON.parse(t); } catch (e) { return t; }
    }
  }
  async function hashesQbit() {
    if (SANS_QBIT) return null;
    try {
      const l = await qbit("torrents/info");
      const s = new Set(), alias = VRAIES.alias();
      // 27/11/2026 : aussi l'empreinte annoncée par le tracker quand le .torrent envoyé en a une autre (empreintes.js)
      for (const t of l) for (const h of [t.hash, t.infohash_v1]) if (h) { const k = String(h).toLowerCase(); s.add(k); for (const a of alias.get(k) || []) s.add(a); }
      return s;
    } catch (e) { return null; }
  }

  // ---------- Mode d'une recherche (lot vitesse B, 24/11/2026) ----------
  // mode = { refaire: Set des trackers à redemander quel que soit l'âge de leur relevé (bouton « Actualiser »),
  //          memoire: true = relevés de plus de 24 h servis tels quels (marqués « perime »), et YggReborn / TR4KER jamais
  //          interrogés (marqués « aChercher » s'ils n'ont aucun relevé) : la page affiche tout de suite, puis redemande }.
  // Sans memoire : comme avant, un relevé de moins de 24 h sert, sinon le tracker est interrogé.
  // Relevé à redemander qui échoue (tracker en pause, injoignable) : le relevé d'avant sert, avec l'erreur (« erreur »).
  // Lot vitesse C : relevé « partiel » (fait par la surveillance des nouveautés, jamais une vraie recherche) : toujours à redemander ;
  // relevé couvert par la surveillance (sans trou depuis sa date) : à jour 7 jours au lieu de 24 h (couvrable : pas pour les packs).
  const couvert = (e, id, couvrable) => couvrable && !e.partiel && MC.age(e) >= VALIDITE_C411 && NV.couvre(id, e.date);
  const estPerime = (e, id, couvrable = true) => !!e.partiel || MC.age(e) >= (couvert(e, id, couvrable) ? NV.VALIDITE_COUVERT : VALIDITE_C411);
  const servir = (e, id, mode, couvrable = true) => {
    if (!e || mode.refaire.has(id)) return null;
    const perime = estPerime(e, id, couvrable);
    return !perime || mode.memoire ? { ...e, depuisCache: true, perime, ...(!perime && couvert(e, id, couvrable) ? { couvert: true } : {}) } : null;
  };
  const replier = (e, err, id, couvrable = true) => { if (!e) throw err; return { ...e, depuisCache: true, perime: estPerime(e, id, couvrable), erreur: err.message, ...(err.code === "pause" ? { pause: true } : {}) }; };
  // pastille « nouveau » (nouveauté trouvée par la surveillance, 7 jours) gardée quand le relevé est refait
  const garderNouveau = (avant, liste) => {
    const n = new Map((avant?.liste || []).filter((v) => v.nouveau && v.hash && Date.now() - Date.parse(v.nouveau) < NOUVEAU).map((v) => [String(v.hash).toLowerCase(), v.nouveau]));
    return n.size ? liste.map((v) => (v.hash && n.has(String(v.hash).toLowerCase()) ? { ...v, nouveau: n.get(String(v.hash).toLowerCase()) } : v)) : liste;
  };

  // ---------- Versions de C411 d'une œuvre ----------
  async function versionsC411(type, id, mode) {
    const k = `${type}|${id}`, avant = MC.lire(k);
    const s = servir(avant, "c411", mode);
    if (s) return s;
    try {
      let liste = await c411.torznab({ t: type === "movie" ? "movie" : "tvsearch", tmdbid: String(id) });
      let source = "Torznab";
      if (!liste.length) { liste = (await c411.parTmdb(id, type)).liste; source = "by-tmdb"; }
      const vus = new Set();
      liste = garderNouveau(avant, liste.filter((v) => { const c = v.hash || v.titre; if (vus.has(c)) return false; vus.add(c); return true; })
        .map(({ titre, taille, seeders, hash, page }) => ({ titre, taille, seeders: seeders ?? -1, hash: hash || null, page: page || null })));
      const entree = { date: new Date().toISOString(), source, liste };
      MC.ecrire(k, entree);
      return { ...entree, depuisCache: false, perime: false };
    } catch (e) { return replier(avant, e, "c411"); }
  }
  const garder = (k, entree) => MC.ecrire(k, entree);

  // ---------- Versions de YggReborn et TR4KER d'une œuvre (22/11/2026) ----------
  const texteRecherche = (n) => sansAccent(n).replace(/[^a-z0-9]+/g, " ").trim().slice(0, 90); // Ygg : 100 caractères au plus
  // tous les mots utiles d'un titre dans le nom de la release (mot entier, ou morceau de 4 lettres et plus d'un nom collé) ;
  // titre sans mot utile (« M », « 1917 ») : le titre entier, lettres et chiffres collés, au début du nom
  function contientTitre(nom, titre) {
    const brut = sansAccent(nom).replace(/[^a-z0-9]+/g, " ").trim().split(" "), n = new Set(brut), colle = brut.join("");
    const mots = motsUtiles(motsDe(titre));
    if (!mots.length) { const t = sansAccent(titre).replace(/[^a-z0-9]+/g, ""); return !!t && colle.startsWith(t); }
    return mots.every((w) => n.has(w) || (w.length >= 4 && colle.includes(w)));
  }
  // une réponse de recherche par texte est-elle bien cette œuvre ? film : un titre entier + une année à un an près (si le nom en a)
  function correspond(v, titres, annee, film) {
    if (!titres.some((t) => contientTitre(v.titre, t))) return false;
    if (!film) return true;
    if (estNomSerie(v.titre) && !titres.some(estNomSerie)) return false;
    const an = anneesDe(v.titre).filter((y) => !titres.some((t) => anneesDe(t).includes(y))); // « 2001, l'Odyssée… (1968) » : 2001 est dans le titre
    return !annee || !an.length || an.some((y) => Math.abs(y - annee) <= 1);
  }
  async function versionsAutres(T, type, fiche, details, mode) {
    const k = `${T.id}|${type}|${fiche.id}`, avant = MA.lire(k);
    const s = servir(avant, T.id, mode);
    if (s) return s;
    // première partie de la recherche (lot vitesse B) : pas encore cherché sur ce tracker, la seconde partie s'en charge
    if (mode.memoire && !mode.refaire.has(T.id) && !avant) return { date: null, requetes: [], liste: [], aChercher: true, depuisCache: true };
    try { return await releverAutres(T, type, fiche, details, k); } catch (e) { return replier(avant, e, T.id); }
  }
  async function releverAutres(T, type, fiche, details, k) {
    const film = type === "movie";
    const titres = [...new Set([fiche.title || fiche.name, fiche.original_title || fiche.original_name, details.title || details.name, details.original_title || details.original_name].filter(Boolean))];
    const annee = Number(String(fiche.release_date || details.release_date || "").slice(0, 4)) || null;
    let brutes = [], requetes = [];
    if (T.id === "v3x") {
      // V3X (28/11/2026) : par l'identifiant TMDB, films comme séries (une requête le plus souvent ; séries : 3 pages de 100 au plus)
      requetes.push(`TMDB ${fiche.id}`);
      brutes = (await T.torznab(film ? { t: "movie", tmdbid: String(fiche.id), cat: "2000" } : { t: "tvsearch", tmdbid: String(fiche.id), cat: "5000" }, { pages: film ? 2 : 3 }))
        .filter((v) => !v.tmdb || v.tmdb === fiche.id);
      if (!film && !brutes.length) {
        const ext = await tmdb(`/tv/${fiche.id}/external_ids`).catch(() => ({}));
        if (ext.tvdb_id) { requetes.push(`TVDB ${ext.tvdb_id}`); brutes = await T.torznab({ t: "tvsearch", tvdbid: String(ext.tvdb_id), cat: "5000" }, { pages: 3 }); }
      }
    } else if (T.id === "tr4ker") {
      if (film) { requetes.push(`TMDB ${fiche.id}`); brutes = (await T.torznab({ t: "movie", tmdbid: String(fiche.id) })).filter((v) => !v.tmdb || v.tmdb === fiche.id); }
      else {
        const ext = await tmdb(`/tv/${fiche.id}/external_ids`).catch(() => ({}));
        if (ext.tvdb_id) { requetes.push(`TVDB ${ext.tvdb_id}`); brutes = await T.torznab({ t: "tvsearch", tvdbid: String(ext.tvdb_id) }); }
        if (!brutes.length && ext.imdb_id) { requetes.push(`IMDb ${ext.imdb_id}`); brutes = await T.torznab({ t: "tvsearch", imdbid: String(ext.imdb_id) }); }
        if (!brutes.length) for (const t of titres.slice(0, 2)) { requetes.push(`« ${texteRecherche(t)} »`); brutes.push(...(await T.torznab({ t: "tvsearch", q: texteRecherche(t) })).filter((v) => correspond(v, titres, null, false))); }
      }
    } else {
      // YggReborn : par titre seulement (français, puis original s'il est différent)
      const vus = new Set();
      for (const t of titres) {
        const q = texteRecherche(t);
        if (!q || vus.has(q)) continue;
        vus.add(q); requetes.push(`« ${q} »`);
        brutes.push(...(await T.torznab(film ? { t: "movie", q, cat: "2000" } : { t: "tvsearch", q, cat: "5000" })).filter((v) => correspond(v, titres, annee, film)));
        if (vus.size >= 2) break;
      }
    }
    const deja = new Set();
    const liste = garderNouveau(MA.lire(k), brutes.filter((v) => { const c = v.hash || v.ref || v.titre; if (deja.has(c)) return false; deja.add(c); return !(film && estPack(v.titre)); })
      .map(({ titre, taille, seeders, hash, page, ref, lien, danger, dl, ul }) => ({ titre, taille, seeders: seeders ?? -1, hash: hash || null, page: page || null, ref: ref || null, lien: lien || null,
        ...(danger ? { danger: true } : {}), ...(dl != null ? { dl } : {}), ...(ul != null ? { ul } : {}) }))); // V3X : release signalée, bonus de ratio (28/11/2026)
    const entree = { date: new Date().toISOString(), requetes, liste };
    MA.ecrire(k, entree);
    return { ...entree, depuisCache: false, perime: false };
  }
  // Versions des autres trackers cochés (en même temps : une file par tracker), chacune marquée de son tracker.
  // sources : état de chaque tracker pour la page (date, cache, erreur).
  async function autresVersions(type, fiche, details, mode, sel) {
    const liste = [], sources = {};
    await Promise.all(Object.values(AT.TRACKERS).filter((T) => sel.has(T.id)).map(async (T) => {
      if (!T.disponible()) { sources[T.id] = { erreur: "clé absente (Réglages -> Clés)" }; return; }
      const t0 = Date.now(); // durée de la recherche sur ce tracker, attente de sa file comprise (ligne « Mesure » de la page, 23/11/2026)
      try {
        const c = await versionsAutres(T, type, fiche, details, mode);
        sources[T.id] = { date: c.date, depuisCache: c.depuisCache, n: c.liste.length, requetes: c.requetes, ms: Date.now() - t0,
          ...(c.perime ? { perime: true } : {}), ...(c.couvert ? { couvert: true } : {}), ...(c.partiel ? { partiel: true } : {}), ...(c.aChercher ? { aChercher: true } : {}), ...(c.erreur ? { erreur: c.erreur, ...(c.pause ? { pause: true } : {}) } : {}) };
        liste.push(...c.liste.map(({ lien, ...v }) => ({ ...v, tracker: T.id })));
      } catch (e) { sources[T.id] = { erreur: e.message, ms: Date.now() - t0, ...(e.code === "pause" ? { pause: true } : {}) }; }
    }));
    return { liste, sources };
  }
  // C411 + autres trackers ; même release sur deux trackers : même résolution annoncée et même taille à 0,05 % près (au moins
  // 1 Mo : NFO ajouté ou non). Seule la version du tracker préféré (choisi dans la page, C411 par défaut ; puis C411, TR4KER,
  // YggReborn) est affichée ; les autres sont marquées « doublon » (la page ne les montre pas) et deviennent ses « jumeaux » :
  // leurs trackers sont cités au survol du badge, et la fiche d'un jumeau sert quand celle de la version gardée ne peut pas
  // être lue (YggReborn sans cookie de session) ou n'a pas de MediaInfo.
  // prefere « seeders » (22/11/2026) : la version du tracker qui a le plus de seeders (à égalité : C411, TR4KER, V3X, YggReborn)
  function combiner(listeC411, autres, prefere = "c411") {
    const l = [...(listeC411 || []).map((v) => ({ ...v, tracker: "c411" })), ...autres.liste];
    const ordre = (t) => ({ c411: 0, tr4ker: 1, v3x: 2, ygg: 3 }[t] ?? 9);
    const proches = (a, b) => Math.abs(a.taille - b.taille) <= Math.max(1e6, a.taille * 0.0005) && (lireTitre(a.titre).res || 0) === (lireTitre(b.titre).res || 0);
    const vus = new Set();
    for (const v of l) {
      if (vus.has(v) || !(v.taille > 0)) continue;
      const groupe = l.filter((x) => !vus.has(x) && x.taille > 0 && x.tracker !== v.tracker && proches(x, v));
      if (!groupe.length) continue;
      const tous = [v, ...groupe].filter((x, i, a) => a.findIndex((y) => y.tracker === x.tracker) === i) // un seul par tracker
        .sort(prefere === "seeders" ? (a, b) => (b.seeders || 0) - (a.seeders || 0) || ordre(a.tracker) - ordre(b.tracker)
          : (a, b) => (a.tracker === prefere ? -1 : ordre(a.tracker)) - (b.tracker === prefere ? -1 : ordre(b.tracker)) || (b.seeders || 0) - (a.seeders || 0));
      const garde = tous[0];
      garde.jumeaux = tous.slice(1).map((x) => ({ tracker: x.tracker, hash: x.hash, ref: x.ref, titre: x.titre, seeders: x.seeders, page: x.page, ...(x.danger ? { danger: true } : {}) }));
      for (const x of tous.slice(1)) x.doublon = garde.tracker;
      for (const x of tous) vus.add(x);
    }
    return { liste: l, sources: autres.sources };
  }

  // ---------- Packs d'une saga sur C411 : nom de la saga cherché dans la catégorie Collection (cache 24 h) ----------
  // Un pack n'est rattaché à aucun film précis : la recherche par identifiant TMDB ne le trouve pas, et l'API ne connaît
  // pas les collections TMDB (by-tmdb refuse le type « collection », vérifié le 04/11/2026). La catégorie « Collection »
  // de C411 (sous-catégorie 54) s'appelle 2010 « Movies/Other » dans Torznab (vérifié : 18 packs Harry Potter, rien d'autre).
  // Nom français et anglais de TMDB ; gardés : les titres qui ont tous les mots du nom de la saga.
  // Si la catégorie ne donne rien (C411 aurait changé ses numéros), une recherche « Nom COLLECTION » toutes catégories prend le relais.
  const CAT_COLLECTION = process.env.C411_CAT_COLLECTION || "2010";
  async function packsC411(sagaId, noms, mode) {
    const k = `pack|${sagaId}`, avant = MC.lire(k);
    const s = servir(avant, "c411", mode, false); // packs : pas surveillés (rangés par saga), toujours 24 h
    if (s) return s;
    try { return await releverPacks(k, noms); } catch (e) { return replier(avant, e, "c411", false); }
  }
  async function releverPacks(k, noms) {
    const vus = new Set(), liste = [], requetes = [];
    const chercher = async (params, n, exigerMot) => {
      const mots = motsDe(n);
      for (const v of await c411.torznab({ t: "search", ...params })) {
        const c = v.hash || v.titre;
        if (vus.has(c) || (exigerMot && !estPack(v.titre))) continue;
        const dansTitre = new Set(motsDe(v.titre));
        if (!mots.every((w) => dansTitre.has(w))) continue;
        vus.add(c);
        liste.push({ titre: v.titre, taille: v.taille, seeders: v.seeders ?? -1, hash: v.hash || null, page: v.page || null });
      }
    };
    const texte = (n) => sansAccent(n).replace(/[^a-z0-9]+/g, " ").trim();
    for (const n of noms) { requetes.push(`« ${texte(n)} » dans la catégorie Collection`); await chercher({ cat: CAT_COLLECTION, q: texte(n) }, n, false); }
    if (!liste.length) for (const n of noms) { requetes.push(`« ${texte(n)} COLLECTION »`); await chercher({ q: `${texte(n)} COLLECTION` }, n, true); }
    const entree = { date: new Date().toISOString(), source: "Torznab, catégorie Collection", requetes, liste };
    garder(k, entree);
    return { ...entree, depuisCache: false };
  }

  // Une version de C411, mesurée et comparée à une référence (ta version / ta saison), sur une durée donnée (minutes)
  function mesurer(v, dureeMin, ref, { film, anim = false }) {
    const l = lireTitre(v.titre);
    const global = dureeMin > 0 && v.taille ? v.taille * 8 / (dureeMin * 60) / 1e6 : null;
    // audio : 40 % du total au plus (70 % avec une piste sans perte ou en DTS, qui peut peser plus que la vidéo d'une release
    // légère : QTZ 4KLight MULTI DTS 5.1 = 2 × 1,5 Mb/s d'audio pour 5,2 Mb/s au total, vérifié sur MediaInfo)
    // 3 pistes (MULTI.VF2) : 60 % au plus (Monsterjp WEB MULTI.VF2 : 3 × 640 kb/s pour 3,2 Mb/s au total, vérifié sur le NFO)
    const video = global ? global - Math.min(l.audioMbps, global * (l.audioLourd ? 0.7 : l.nbPistes >= 3 ? 0.6 : 0.4)) : null;
    const o = {
      titre: v.titre, taille: v.taille, hash: v.hash, seeders: v.seeders, page: v.page,
      // tracker de la version (22/11/2026) ; refTr : sa fiche sur ce tracker (numéro Ygg, page TR4KER). Pas « ref » : ce nom est pris
      // par la référence de comparaison (ta version), plus bas ; l'un écrasait l'autre quand l'œuvre est sur ton NAS (corrigé le 22/11)
      tracker: v.tracker || "c411", refTr: v.ref || null, ...(v.doublon ? { doublon: v.doublon } : {}),
      ...(v.nouveau && Date.now() - Date.parse(v.nouveau) < NOUVEAU ? { nouveau: v.nouveau } : {}), // trouvée par la surveillance des nouveautés (lot vitesse C)
      ...(v.danger ? { danger: true } : {}), ...(v.dl != null ? { dl: v.dl } : {}), ...(v.ul != null ? { ul: v.ul } : {}), // V3X (28/11/2026)
      ...(v.jumeaux?.length ? { jumeaux: v.jumeaux.map((x) => ({ tracker: x.tracker, hash: x.hash, refTr: x.ref || null, titre: x.titre, seeders: x.seeders ?? -1, page: x.page || null, faits: x.hash ? faitsTous(x.hash) : undefined, ...(x.danger ? { danger: true } : {}) })) } : {}),
      estimation: faitsTitre(v.titre, global), faits: v.hash ? faitsTous(v.hash) : undefined, // faits lus (undefined : pas encore lue)
      res: l.res, codec: l.codec, source: l.source, vf: l.vf, film,
      duree: dureeMin > 0 ? Math.round(dureeMin) : null, // durée du contenu (film, saison, pack) : sert aux plafonds en Go par heure de la page
    };
    // référence (ta version / ta saison) : la page en recalcule la note avec tes réglages, puis l'écart et le verdict
    if (ref) o.ref = { taille: ref.taille ?? null, goh: ref.goh ?? null, vf: ref.vf ?? null, faits: ref.faits ?? null, duree: ref.duree ?? null, hashes: ref.hashes || [] };
    if (ref?.taille) o.ecartTaille = Math.round((v.taille / ref.taille - 1) * 100);
    if (ref?.hashes?.includes(String(v.hash || "").toLowerCase())) o.taVersion = true;
    return o;
  }
  // ordre de départ (la page reclasse selon ton profil) : les plus partagées d'abord
  const trier = (l) => l.sort((a, b) => (b.seeders || 0) - (a.seeders || 0));

  // ---------- Une œuvre : film ----------
  // sansC411 : film décrit sans interroger C411 (durée, ta version), pour mesurer les packs de sa saga quand un autre film est choisi
  async function film(fiche, mode, dansQbit, sansC411 = false, sel = new Set(["c411"])) {
    const details = await tmdb(`/movie/${fiche.id}`, { language: "fr-FR" }).catch(() => ({}));
    const anim = (fiche.genre_ids || []).includes(16) || (details.genres || []).some((g) => g.id === 16);
    const miens = (lireBase().parOeuvre.get(`movie|${fiche.id}`) || []).filter((e) => !e.chemin || fs.existsSync(e.chemin));
    // plusieurs fichiers du même film : chacun décrit ; la référence est celui de meilleure note vidéo
    const versionsNas = miens.map((e) => ({ ...decrire([e], anim, fiche.original_language || null), qbit: !!e.qbit }));
    const ref = versionsNas.slice().sort((a, b) => (b.noteVideo || 0) - (a.noteVideo || 0))[0] || null;
    const duree = ref?.duree || details.runtime || null;
    // titres de l'œuvre pour la surveillance des nouveautés (lot vitesse C) : une nouveauté de ce film y sera rattachée
    if (!sansC411) NV.connaitre("movie", fiche.id, { titres: [fiche.title, fiche.original_title, details.title, details.original_title], annee: String(fiche.release_date || details.release_date || "").slice(0, 4), vo: fiche.original_language || details.original_language || null });
    // autres trackers en même temps que C411 (chacun sa file)
    const pAutres = sansC411 ? Promise.resolve({ liste: [], sources: {} }) : autresVersions("movie", fiche, details, mode, sel);
    const t0 = Date.now();
    const c = sansC411 || !sel.has("c411") ? { liste: [], date: null, source: null, depuisCache: true } : await enFile(() => versionsC411("movie", fiche.id, mode));
    const msC411 = Date.now() - t0;
    if (c.liste.length) c.liste = await sansAutreOeuvre(fiche, details, c);
    const tv = combiner(c.liste, await pAutres, sel.prefere);
    const refCmp = ref ? { taille: ref.taille, goh: ref.goh, vf: ref.vf, faits: ref.faits, duree: ref.dureeTotale || ref.duree, hashes: versionsNas.flatMap((x) => x.hashes) } : null;
    const versions = trier(tv.liste.map((v) => ({ ...mesurer(v, duree, refCmp, { film: true, anim }), dansQbit: !!(dansQbit && v.hash && dansQbit.has(v.hash.toLowerCase())) })));
    return {
      type: "movie", id: fiche.id, titre: fiche.title, original: fiche.original_title !== fiche.title ? fiche.original_title : null, vo: fiche.original_language || details.original_language || null,
      annee: (fiche.release_date || "").slice(0, 4) || null, animation: anim, duree, dureeSource: ref?.duree ? "ta version" : details.runtime ? "TMDB" : null,
      nas: !miens.length ? { etat: "absent", libelle: "Pas sur ton NAS" }
        : miens.some((e) => e.qbit) ? { etat: "partage", libelle: miens.length > 1 ? `Sur ton NAS · ${miens.length} fichiers, ${miens.filter((e) => e.qbit).length} en partage` : "Sur ton NAS · en partage" }
        : { etat: "hors", libelle: miens.length > 1 ? `Sur ton NAS · ${miens.length} fichiers hors partage` : "Sur ton NAS · hors partage" },
      mesVersions: versionsNas, ref: ref ? { taille: ref.taille, goh: ref.goh, vf: ref.vf, faits: ref.faits, duree: ref.dureeTotale || ref.duree, hashes: ref.hashes } : null,
      versions, c411: sel.has("c411") ? { date: c.date, source: c.source, depuisCache: c.depuisCache, ms: msC411, ...(c.perime ? { perime: true } : {}), ...(c.couvert ? { couvert: true } : {}), ...(c.partiel ? { partiel: true } : {}), ...(c.erreur ? { erreur: c.erreur } : {}) } : null, sources: tv.sources,
    };
  }

  // Versions d'une autre œuvre (voir autreOeuvre) retirées de la liste d'un film, et du cache (Ma bibliothèque le relit).
  // Requêtes TMDB seulement si une version n'a aucun mot du titre : la série du même numéro, puis les titres alternatifs du film.
  async function sansAutreOeuvre(fiche, details, c) {
    const titres = [fiche.title, fiche.original_title, details.title, details.original_title].filter(Boolean);
    let series = [];
    if (c.liste.some((v) => !estNomSerie(v.titre) && !aUnMotDe(v.titre, titres))) {
      const tv = await tmdb(`/tv/${fiche.id}`, { language: "fr-FR" }).catch(() => null);
      series = tv ? [tv.name, tv.original_name].filter(Boolean) : [];
      if (series.length && c.liste.some((v) => autreOeuvre(v.titre, titres, series))) {
        const alt = await tmdb(`/movie/${fiche.id}/alternative_titles`).catch(() => null);
        titres.push(...(alt?.titles || []).map((x) => x.title).filter(Boolean));
      }
    }
    const ecartees = c.liste.filter((v) => autreOeuvre(v.titre, titres, series));
    if (!ecartees.length) return c.liste;
    const liste = c.liste.filter((v) => !ecartees.includes(v));
    garder(`movie|${fiche.id}`, { date: c.date, source: c.source, liste });
    journal(`Rechercher sur C411 : ${ecartees.length} version${ecartees.length > 1 ? "s" : ""} d'une autre œuvre écartée${ecartees.length > 1 ? "s" : ""} pour « ${fiche.title} »`
      + `${series.length ? ` (série TMDB du même numéro : ${series[0]})` : ""}, ex. ${ecartees[0].titre}.`);
    return liste;
  }

  // Cas inverse : films rangés sous l'identifiant d'une série (voir filmDansSerie). Requêtes TMDB seulement si une version sans
  // saison n'a aucun mot du titre de la série : le film du même numéro, puis les titres alternatifs de la série.
  async function sansFilmsDansSerie(fiche, details, c) {
    const titres = [fiche.name, fiche.original_name, details.name, details.original_name].filter(Boolean);
    const sansSaison = (v) => { const sd = saisonsDe(v.titre); return !sd.episode && !(sd.saisons && sd.saisons.length); };
    if (!c.liste.some((v) => sansSaison(v) && !aUnMotDe(v.titre, titres))) return c.liste;
    const film = await tmdb(`/movie/${fiche.id}`, { language: "fr-FR" }).catch(() => null);
    const films = film ? [film.title, film.original_title].filter(Boolean) : [];
    if (films.length && c.liste.some((v) => filmDansSerie(v.titre, titres, films))) {
      const alt = await tmdb(`/tv/${fiche.id}/alternative_titles`).catch(() => null);
      titres.push(...(alt?.results || []).map((x) => x.title).filter(Boolean));
    }
    const ecartees = c.liste.filter((v) => filmDansSerie(v.titre, titres, films));
    if (!ecartees.length) return c.liste;
    const liste = c.liste.filter((v) => !ecartees.includes(v));
    garder(`tv|${fiche.id}`, { date: c.date, source: c.source, liste });
    journal(`Rechercher sur C411 : ${ecartees.length} version${ecartees.length > 1 ? "s" : ""} d'une autre œuvre écartée${ecartees.length > 1 ? "s" : ""} pour la série « ${fiche.name} »`
      + ` (film TMDB du même numéro : ${films[0]}), ex. ${ecartees[0].titre}.`);
    return liste;
  }

  // ---------- Une œuvre : série, rangée par saison ----------
  async function serie(fiche, mode, dansQbit, sel = new Set(["c411"])) {
    const details = await tmdb(`/tv/${fiche.id}`, { language: "fr-FR" }).catch(() => ({}));
    const anim = (fiche.genre_ids || []).includes(16) || (details.genres || []).some((g) => g.id === 16);
    const miens = lireBase().parOeuvre.get(`tv|${fiche.id}`) || [];
    const parSaison = new Map();
    for (const e of miens) { const s = e.analyse?.saison; if (s == null) continue; if (!parSaison.has(+s)) parSaison.set(+s, []); parSaison.get(+s).push(e); }
    const nbEpTmdb = new Map((details.seasons || []).map((s) => [s.season_number, s.episode_count]));
    const dureesMiennes = miens.map((e) => e.analyse?.technique?.duree).filter((d) => d > 0);
    const dureeEp = dureesMiennes.length ? dureesMiennes.reduce((a, b) => a + b, 0) / dureesMiennes.length
      : (details.episode_run_time || [])[0] || (details.last_episode_to_air?.runtime) || 45;
    const nbEp = (s) => nbEpTmdb.get(s) || (parSaison.get(s) || []).length || 0;
    NV.connaitre("tv", fiche.id, { titres: [fiche.name, fiche.original_name, details.name, details.original_name], annee: String(fiche.first_air_date || details.first_air_date || "").slice(0, 4), vo: fiche.original_language || details.original_language || null });
    const pAutres = autresVersions("tv", fiche, details, mode, sel);
    const t0 = Date.now();
    const c = sel.has("c411") ? await enFile(() => versionsC411("tv", fiche.id, mode)) : { liste: [], date: null, source: null, depuisCache: true };
    const msC411 = Date.now() - t0;
    if (c.liste.length) c.liste = await sansFilmsDansSerie(fiche, details, c);
    const tv = combiner(c.liste, await pAutres, sel.prefere);
    c.liste = tv.liste;
    const enQbit = (v) => !!(dansQbit && v.hash && dansQbit.has(v.hash.toLowerCase()));

    const saisonsMiennes = new Map([...parSaison].map(([s, l]) => {
      const d = decrire(l, anim, fiche.original_language || null);
      const nums = l.map((e) => e.analyse?.episode).filter((x) => x != null);
      d.episodes = nums.length ? { de: Math.min(...nums), a: Math.max(...nums) } : null;
      d.attendus = nbEpTmdb.get(s) || null;
      return [s, d];
    }));
    const groupesSaison = new Map(), integrales = [], episodes = [], autres = [];
    for (const v of c.liste) {
      const sd = saisonsDe(v.titre);
      if (sd.episode) { episodes.push(v); continue; }
      if (sd.saisons && sd.saisons.length === 1) { const s = sd.saisons[0]; if (!groupesSaison.has(s)) groupesSaison.set(s, []); groupesSaison.get(s).push(v); continue; }
      if (sd.saisons === null || sd.saisons.length > 1) { integrales.push({ v, couvre: sd.saisons }); continue; }
      autres.push(v);
    }
    const groupes = [];
    const numeros = [...new Set([...groupesSaison.keys(), ...saisonsMiennes.keys()])].sort((a, b) => (a === 0) - (b === 0) || a - b);
    for (const s of numeros) {
      const mienne = saisonsMiennes.get(s) || null;
      const duree = (nbEp(s) || 0) * dureeEp;
      // saison incomplète chez toi : ta taille ramenée à la saison complète (même débit), pour comparer à un pack entier
      const ref = mienne ? { taille: nbEp(s) > mienne.nb ? mienne.taille * nbEp(s) / mienne.nb : mienne.taille, goh: mienne.goh, vf: mienne.vf, hashes: mienne.hashes,
        faits: mienne.faits, duree: duree || mienne.dureeTotale } : null;
      groupes.push({
        cle: `s${s}`, titre: s === 0 ? "Épisodes spéciaux" : `Saison ${s}`, saison: s, nbEpisodes: nbEp(s) || null, maSaison: mienne,
        versions: trier((groupesSaison.get(s) || []).map((v) => ({ ...mesurer(v, duree, ref, { film: false, anim }), dansQbit: enQbit(v) }))),
      });
    }
    if (integrales.length) {
      const toutes = (details.seasons || []).map((x) => x.season_number).filter((n) => n > 0);
      const mesNum = [...saisonsMiennes.keys()].filter((n) => n > 0);
      const versions = integrales.map(({ v, couvre }) => {
        const saisons = couvre || toutes;
        const epsPack = saisons.reduce((t, n) => t + nbEp(n), 0), duree = epsPack * dureeEp;
        // référence : tes saisons couvertes par ce pack (toutes, si tu les as toutes)
        const miennesCouvertes = mesNum.filter((n) => saisons.includes(n));
        const fichiers = miennesCouvertes.flatMap((n) => parSaison.get(n));
        const d = fichiers.length ? decrire(fichiers, anim, fiche.original_language || null) : null;
        const manque = mesNum.filter((n) => !saisons.includes(n));
        // taille de référence : tes épisodes ramenés au contenu du pack (même débit), pour comparer à contenu égal
        const o = mesurer(v, duree, d && !manque.length ? { taille: epsPack > d.nb ? d.taille * epsPack / d.nb : d.taille, goh: d.goh, vf: d.vf, hashes: d.hashes, faits: d.faits, duree } : null, { film: false, anim });
        o.couvre = couvre ? `S${String(Math.min(...couvre)).padStart(2, "0")} à S${String(Math.max(...couvre)).padStart(2, "0")}` : "intégrale (saisons non précisées)";
        if (manque.length) o.manque = manque.map((n) => "S" + String(n).padStart(2, "0"));
        o.dansQbit = enQbit(v);
        return o;
      });
      const d = mesNum.length ? decrire(mesNum.flatMap((n) => parSaison.get(n)), anim, fiche.original_language || null) : null;
      groupes.push({ cle: "integrales", titre: "Intégrales et packs de plusieurs saisons", resume: d ? { nbSaisons: mesNum.length, nb: d.nb, taille: d.taille } : null, versions: trier(versions) });
    }
    if (episodes.length) groupes.push({ cle: "episodes", titre: `Épisodes seuls`, replie: true, versions: trier(episodes.map((v) => ({ ...mesurer(v, dureeEp, null, { film: false, anim }), dansQbit: enQbit(v) }))) });
    if (autres.length) groupes.push({ cle: "autres", titre: "Saison non précisée dans le titre", replie: true, versions: autres.map((v) => ({ ...mesurer(v, null, null, { film: false, anim }), dansQbit: enQbit(v) })) });
    const nbPartage = miens.filter((e) => e.qbit).length;
    return {
      type: "tv", id: fiche.id, titre: fiche.name, original: fiche.original_name !== fiche.name ? fiche.original_name : null, vo: fiche.original_language || details.original_language || null,
      annee: (fiche.first_air_date || "").slice(0, 4) || null, animation: anim, dureeEpisode: Math.round(dureeEp),
      nas: !miens.length ? { etat: "absent", libelle: "Pas sur ton NAS" }
        : { etat: nbPartage === miens.length ? "partage" : "hors", libelle: `Sur ton NAS · ${saisonsMiennes.size} saison(s), ${miens.length} épisodes${nbPartage ? `, ${nbPartage} en partage` : ", hors partage"}` },
      groupes, nbVersions: c.liste.length, c411: sel.has("c411") ? { date: c.date, source: c.source, depuisCache: c.depuisCache, ms: msC411, ...(c.perime ? { perime: true } : {}), ...(c.couvert ? { couvert: true } : {}), ...(c.partiel ? { partiel: true } : {}), ...(c.erreur ? { erreur: c.erreur } : {}) } : null, sources: tv.sources,
    };
  }

  // ---------- Saga (collection TMDB) ----------
  // Films déjà sortis, dans l'ordre de sortie ; noms courts (sans « - Saga », « Collection ») pour chercher les packs
  async function lireSaga(id) {
    const [fr, en] = await Promise.all([tmdb(`/collection/${id}`, { language: "fr-FR" }), tmdb(`/collection/${id}`, { language: "en-US" }).catch(() => ({}))]);
    const auj = new Date().toISOString().slice(0, 10);
    const parts = (fr.parts || []).filter((p) => !p.adult && p.release_date && p.release_date <= auj).sort((a, b) => a.release_date.localeCompare(b.release_date));
    const court = (n) => String(n || "").replace(/\s*[-–:]\s*(la\s+)?(saga|collection|trilogie|trilogy)\s*$/i, "").replace(/\s+(saga|collection|trilogie|trilogy)$/i, "").replace(/^(saga|collection)\s+/i, "").trim();
    const noms = [...new Map([fr.name, en.name].map(court).filter((n) => motsDe(n).length).map((n) => [motsDe(n).join(" "), n])).values()];
    return { id, nom: fr.name || en.name || `Saga ${id}`, noms, parts };
  }

  // Les films d'une saga, puis son bloc de packs (placé avant eux dans la liste)
  // seulId (16/11/2026) : film choisi dans les suggestions. Lui seul est cherché sur C411 et renvoyé à la page, avec le bloc
  // des packs ; les autres films de la saga ne servent qu'à mesurer les packs (durées TMDB, tes versions : aucune requête C411).
  async function saga(s, parts, mode, dansQbit, seulId = null, sel = new Set(["c411"])) {
    const films = [];
    if (seulId != null) await Promise.all(parts.map((p) => tmdb(`/movie/${p.id}`, { language: "fr-FR" }).catch(() => null))); // durées, en une fois
    for (const p of parts) {
      try { films.push(await film(p, mode, dansQbit, seulId != null && p.id !== seulId, sel)); }
      catch (e) { films.push({ type: "movie", id: p.id, titre: p.title, annee: (p.release_date || "").slice(0, 4), erreur: e.message }); }
    }
    // packs liés à un film sur C411 (même identifiant TMDB) : retirés de ce film, ajoutés au bloc de la saga
    const bruts = [];
    for (const o of films) {
      o.saga = s.id;
      if (!o.versions) continue;
      bruts.push(...o.versions.filter((v) => estPack(v.titre)));
      o.versions = o.versions.filter((v) => !estPack(v.titre));
    }
    let c = null, erreurPacks = null;
    // 16/11/2026 : un pack trouvé par le NOM de la saga, dont le titre donne deux années (Nom.COLLECTION.1979.1997), n'est gardé
    // que si un film de la saga est sorti entre ces années : écarte les packs d'une autre saga au nom voisin.
    const anneesSaga = s.parts.map((p) => Number((p.release_date || "").slice(0, 4))).filter(Boolean);
    const deLaSaga = (v) => { const an = anneesDe(v.titre); if (an.length < 2 || !anneesSaga.length) return true; const a = Math.min(...an), b = Math.max(...an); return anneesSaga.some((y) => y >= a && y <= b); };
    if (sel.has("c411")) {
      try { c = await enFile(() => packsC411(s.id, s.noms, mode)); bruts.push(...c.liste.filter(deLaSaga)); }
      catch (e) { erreurPacks = e.message; }
    } else erreurPacks = "C411 n'est pas coché : les packs de films ne sont cherchés que sur C411";
    const vus = new Set(), packs = bruts.filter((v) => { const k = String(v.hash || v.titre).toLowerCase(); if (vus.has(k)) return false; vus.add(k); return true; });

    const ok = films.filter((f) => !f.erreur);
    const anim = ok.filter((f) => f.animation).length > ok.length / 2;
    const parId = new Map(ok.map((f) => [f.id, f]));
    const annee = (p) => Number((p.release_date || "").slice(0, 4));
    const miens = ok.filter((f) => f.ref);
    const versions = packs.map((v) => {
      // films couverts : ceux sortis entre les deux années du titre (Nom.COLLECTION.2001.2011), sinon toute la saga
      const an = anneesDe(v.titre), plage = an.length >= 2 ? [Math.min(...an), Math.max(...an)] : null;
      let couverts = plage ? s.parts.filter((p) => annee(p) >= plage[0] && annee(p) <= plage[1]) : [];
      const precis = couverts.length > 1;
      if (!precis) couverts = s.parts;
      const ids = new Set(couverts.map((p) => p.id));
      const fl = [...ids].map((id) => parId.get(id)).filter(Boolean);
      const duree = fl.reduce((t, f) => t + (f.duree || 120), 0);
      // référence : tes films contenus dans le pack (le meilleur fichier de chacun), ta taille ramenée à la durée du pack
      const mesCouverts = fl.filter((f) => f.ref);
      let ref = null;
      if (mesCouverts.length) {
        const dMienne = mesCouverts.reduce((t, f) => t + (f.duree || 120), 0);
        const taille = mesCouverts.reduce((t, f) => t + (f.ref.taille || 0), 0);
        const compte = new Map();
        for (const f of mesCouverts) compte.set(f.ref.vf, (compte.get(f.ref.vf) || 0) + 1);
        const vf = [...compte].sort((a, b) => b[1] - a[1])[0][0]; // langue de la majorité de tes films
        // faits du pack côté toi : ceux de ton film le plus long (la note est celle d'un fichier ; le poids, celui du pack)
        const long = mesCouverts.slice().sort((a, b) => (b.duree || 0) - (a.duree || 0))[0];
        ref = { taille: taille * duree / dMienne, goh: taille / 1e9 / (dMienne / 60), vf, duree,
          faits: long.ref.faits || null,
          hashes: mesCouverts.flatMap((f) => f.mesVersions.flatMap((x) => x.hashes)) };
      }
      const o = mesurer({ ...v, tracker: v.tracker || "c411" }, duree, ref, { film: false, anim });
      o.couvre = precis ? `${fl.length} films (${plage[0]} à ${plage[1]})` : `films non précisés : toute la saga supposée (${fl.length} films)`;
      const manque = miens.filter((f) => !ids.has(f.id));
      if (manque.length) o.manque = manque.map((f) => f.titre);
      o.dansQbit = !!(dansQbit && v.hash && dansQbit.has(String(v.hash).toLowerCase()));
      return o;
    });
    const tailleMienne = miens.reduce((t, f) => t + (f.ref.taille || 0), 0);
    const bloc = {
      type: "saga", id: s.id, titre: s.nom, animation: anim, films: films.map((f) => f.id), nbFilms: films.length,
      nas: !miens.length ? { etat: "absent", libelle: "Aucun film de la saga sur ton NAS" }
        : { etat: miens.length === ok.length ? "partage" : "hors", libelle: `Sur ton NAS · ${miens.length} film${miens.length > 1 ? "s" : ""} sur ${films.length}` },
      groupes: [{ cle: "packs", titre: "Packs de plusieurs films", resume: miens.length ? { nb: miens.length, taille: tailleMienne } : null, versions: trier(versions) }],
      c411: c ? { date: c.date, source: c.source, depuisCache: c.depuisCache, requetes: c.requetes || [], ...(c.perime ? { perime: true } : {}), ...(c.erreur ? { erreur: c.erreur } : {}) } : null, erreurPacks,
    };
    if (seulId == null) return [bloc, ...films];
    bloc.filmSeul = seulId;
    return [bloc, ...films.filter((x) => x.id === seulId)];
  }

  // ---------- Trackers disponibles (cases de la page) ----------
  // c411 : clé enregistrée ; ygg / tr4ker : clé enregistrée, fiches lisibles (Ygg : cookie de session), arrêt de la lecture des fiches
  function etatTrackers() {
    const o = { c411: { nom: "C411", cle: !!c411.lireCle(), fiches: true, arret: lesFiches.etat().arret } };
    // pause : refus « trop de requêtes » (429) en cours { jusqua, raison } ; ralenti : rythme divisé par deux jusqu'à cette heure (23/11/2026)
    for (const T of Object.values(AT.TRACKERS)) o[T.id] = { nom: T.nom, cle: T.disponible(), fiches: T.disponible() && T.fichesPossibles(), arret: fichesAutres[T.id].etat().arret, ...T.etat() };
    return o;
  }

  // ---------- Recherche ----------
  // depuis : rang TMDB où reprendre (page suivante) ; exclure : films déjà affichés (par une saga, par exemple)
  // cible : identifiant TMDB de l'œuvre précise demandée par Ma bibliothèque (lien « Chercher sur C411 ») : mise en premier
  // Suggestions pendant la frappe (16/11/2026) : les œuvres TMDB qui ressemblent au texte tapé, les plus populaires d'abord.
  // Aucune requête à C411 (seulement TMDB, et la base du NAS pour le badge « Sur ton NAS »).
  const titreEtAnnee = (q) => {
    let titre = String(q).trim(), annee = null;
    const m = titre.match(/^(.*?)[\s(]+((?:19|20)\d{2})\)?$/);
    if (m && m[1].length >= 2) { titre = m[1].trim(); annee = m[2]; }
    return { titre, annee };
  };
  async function suggestions(q, type) {
    const { titre, annee } = titreEtAnnee(q);
    const r = await tmdb(type === "tv" ? "/search/tv" : "/search/movie", { query: titre, language: "fr-FR", include_adult: "false",
      ...(annee ? (type === "tv" ? { first_air_date_year: annee } : { primary_release_year: annee }) : {}) });
    const nas = lireBase().parOeuvre;
    return (r.results || []).slice().sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, MAX_SUGGESTIONS).map((x) => {
      const t = x.title || x.name || "", o = x.original_title || x.original_name || "", miens = nas.get(`${type}|${x.id}`) || [];
      return { id: x.id, titre: t, original: o && o !== t ? o : null, annee: (x.release_date || x.first_air_date || "").slice(0, 4) || null, affiche: x.poster_path || null,
        genres: (x.genre_ids || []).map((g) => GENRES[g]).filter(Boolean).slice(0, 2), nas: !miens.length ? null : miens.some((e) => e.qbit) ? "partage" : "hors" };
    });
  }

  // seul (16/11/2026) : œuvre choisie dans les suggestions (cible = son identifiant TMDB) : elle seule est cherchée sur C411.
  //   Film d'une saga TMDB (fait certain : la fiche du film nomme sa saga) : ce film, et le bloc des packs de sa saga. Les autres
  //   films de la saga ne sont ni cherchés ni affichés ; la page propose un bouton pour les voir (sagaVoulue = ce bouton).
  async function rechercher(q, type, mode, depuis = 0, exclure = new Set(), cible = null, seul = false, sagaVoulue = false, sel = new Set(["c411"])) {
    const debut = Date.now();
    // fin commune : réponse à la page, durée notée dans le journal si un tracker a été interrogé (rien quand toutes les versions
    // viennent du cache de 24 h). 22/11/2026 : la recherche ne lance plus la lecture des fiches : la page la demande
    // (POST /api/recherche-c411/lire), les mieux notées d'abord, sans celles estimées loin sous sa note minimale.
    const terminer = ({ oeuvres, dansQbit, total, proposes, suivant, sagaPossible = null }) => {
      for (const o of oeuvres) for (const v of [...(o.versions || []), ...(o.groupes || []).flatMap((g) => g.versions || [])]) // même release ailleurs déjà dans qBittorrent (partagée)
        for (const j of v.jumeaux || []) j.dansQbit = !!(dansQbit && j.hash && dansQbit.has(String(j.hash).toLowerCase()));
      const nbO = oeuvres.filter((o) => o.type !== "saga").length;
      if (oeuvres.some((o) => (o.c411 && o.c411.depuisCache === false) || Object.values(o.sources || {}).some((x) => x.depuisCache === false))) journal(`Rechercher (${[...sel].join(", ")}) : « ${q} » en ${Math.round((Date.now() - debut) / 100) / 10} s (${nbO} œuvre${nbO > 1 ? "s" : ""}).`);
      // partage sur les autres trackers (22/11/2026, lot 2) : réglage, et état des versions déjà dans la file
      const lesHashes = oeuvres.flatMap((o) => [...(o.versions || []), ...(o.groupes || []).flatMap((g) => g.versions || [])]).map((v) => v.hash).filter(Boolean);
      // lot vitesse B : trackers que la seconde partie de la recherche doit redemander (relevé de plus de 24 h, ou pas encore cherché)
      const aActualiser = new Set();
      if (mode.memoire) for (const o of oeuvres) {
        if (o.c411?.perime && !o.c411.erreur) aActualiser.add("c411");
        for (const [t, x] of Object.entries(o.sources || {})) if ((x.perime && !x.erreur) || x.aChercher) aActualiser.add(t);
      }
      return { q, type, total, proposes, suivant, seul: !!seul, sagaPossible, trackers: [...sel], etatTrackers: etatTrackers(), ms: Date.now() - debut,
        memoire: !!mode.memoire, aActualiser: [...aActualiser],
        oeuvres, qbit: !!dansQbit, sansQbit: SANS_QBIT, baseMaj: lireBase().majLe,
        partageAuto: SANS_QBIT ? null : reglagePartage(), partages: SANS_QBIT ? {} : PA.etat(lesHashes) };
    };
    if (!sel.size) { const e = new Error("Coche au moins un tracker."); e.code = 400; throw e; }
    if (sel.has("c411")) {
      const bloque = scriptC411();
      if (bloque) { const e = new Error(`« ${bloque} » interroge C411 en ce moment : attends la fin du script (deux recherches en même temps dépasseraient les limites de C411), ou décoche C411.`); e.code = 409; throw e; }
      if (!(await enFile(cleC411))) { const e = new Error("Clé C411 absente ou refusée : saisis-la dans Réglages -> Clés (lien « Réglages » de l'accueil), ou décoche C411."); e.code = 400; throw e; }
    }
    if (seul && cible) {
      let f;
      try { f = await tmdb(`/${type}/${cible}`, { language: "fr-FR" }); } catch (e) { f = null; }
      if (!f || f.id !== cible) { const e = new Error("TMDB ne retrouve pas cette œuvre : relance la recherche par son titre."); e.code = 404; throw e; }
      const dansQbit = await hashesQbit();
      const oeuvres = [];
      let s = null, sagaPossible = null;
      if (type === "movie" && f.belongs_to_collection?.id) { try { s = await lireSaga(f.belongs_to_collection.id); } catch (e) { s = null; } }
      if (s && s.parts.length > 1) {
        const parts = s.parts.slice();
        if (!parts.some((p) => p.id === f.id)) parts.push(f);
        oeuvres.push(...await saga(s, parts, mode, dansQbit, sagaVoulue ? null : f.id, sel));
        if (!sagaVoulue) sagaPossible = { id: s.id, nom: s.nom, nb: parts.length };
      } else {
        try { oeuvres.push(type === "tv" ? await serie(f, mode, dansQbit, sel) : await film(f, mode, dansQbit, false, sel)); }
        catch (e) { oeuvres.push({ type, id: f.id, titre: f.title || f.name, annee: (f.release_date || f.first_air_date || "").slice(0, 4), erreur: e.message }); }
      }
      return terminer({ oeuvres, dansQbit, total: 1, proposes: 1, suivant: null, sagaPossible });
    }
    const { titre, annee } = titreEtAnnee(q);
    const r = await tmdb(type === "tv" ? "/search/tv" : "/search/movie", { query: titre, language: "fr-FR", include_adult: "false",
      ...(annee ? (type === "tv" ? { first_air_date_year: annee } : { primary_release_year: annee }) : {}) });
    let fiches = r.results || [];
    // œuvres que tu as sur le NAS en premier, puis l'ordre de TMDB (pertinence)
    const nas = lireBase().parOeuvre;
    fiches = fiches.map((f, i) => ({ f, i, a: nas.has(`${type}|${f.id}`) ? 0 : 1 })).sort((x, y) => x.a - y.a || x.i - y.i).map((x) => x.f);
    if (cible && !depuis) {
      const k = fiches.findIndex((f) => f.id === cible);
      if (k > 0) fiches.unshift(fiches.splice(k, 1)[0]);
      else if (k < 0) { try { const d = await tmdb(`/${type}/${cible}`, { language: "fr-FR" }); if (d?.id === cible) fiches.unshift(d); } catch (e) { /* fiche introuvable : recherche normale */ } }
    }
    const dansQbit = await hashesQbit();
    const oeuvres = [], deja = new Set(exclure);
    let i = Math.max(0, depuis), nbOeuvres = 0, nbFilms = 0;
    while (i < fiches.length && nbOeuvres < MAX_OEUVRES) {
      const f = fiches[i];
      if (deja.has(f.id)) { i++; continue; }
      // film d'une saga : tous les films sortis de la saga (sauf ceux déjà affichés), et ses packs
      if (type === "movie") {
        let s = null;
        try { const d = await tmdb(`/movie/${f.id}`, { language: "fr-FR" }); if (d.belongs_to_collection?.id) s = await lireSaga(d.belongs_to_collection.id); } catch (e) { s = null; }
        // seulement si la recherche vise ce film ou sa saga : tous les mots cherchés dans le titre du film (français ou original)
        // ou dans le nom de la saga, ou tout le nom de la saga dans la recherche (« Harry Potter Azkaban »).
        // Un film trouvé par TMDB sur un mot approchant reste seul (« Le Jeu » trouve « Maya l'abeille 2 : Les Jeux du miel »).
        const cherches = motsDe(titre);
        const contient = (nom) => { const mn = motsDe(nom); return mn.length && cherches.every((w) => mn.includes(w)); };
        const visee = s && cherches.length && ([f.title, f.original_title, ...s.noms].some((n) => n && contient(n))
          || s.noms.some((n) => motsDe(n).every((w) => cherches.includes(w))));
        if (s && s.parts.length > 1 && visee) {
          const parts = s.parts.filter((p) => !deja.has(p.id));
          if (!parts.some((p) => p.id === f.id)) parts.push(f);
          if (nbFilms && nbFilms + parts.length > MAX_FILMS) break; // trop de films pour cette page : à la suivante
          oeuvres.push(...await saga(s, parts, mode, dansQbit, null, sel));
          for (const p of parts) deja.add(p.id);
          nbFilms += parts.length; nbOeuvres++; i++;
          continue;
        }
      }
      try { oeuvres.push(type === "tv" ? await serie(f, mode, dansQbit, sel) : await film(f, mode, dansQbit, false, sel)); }
      catch (e) { oeuvres.push({ type, id: f.id, titre: f.title || f.name, annee: (f.release_date || f.first_air_date || "").slice(0, 4), erreur: e.message }); }
      deja.add(f.id); nbFilms++; nbOeuvres++; i++;
    }
    while (i < fiches.length && deja.has(fiches[i].id)) i++;
    return terminer({ oeuvres, dansQbit, total: r.total_results || 0, proposes: fiches.length, suivant: i < fiches.length ? i : null });
  }

  // ---------- Ajout à qBittorrent ----------
  // Fiche TMDB de chaque version ajoutée depuis la page, notée pour Remplacer (ajouts-recherche.json : empreinte -> fiche) :
  // il retrouve ainsi à coup sûr les anciennes versions de la même œuvre dans la base du NAS. Retrouvée dans le cache
  // des versions C411 (la page n'affiche que des versions de ce cache). Entrées de plus d'un an retirées.
  const AJOUTS = path.join(base, "ajouts-recherche.json");
  // Un pack de plusieurs films n'est pas noté : il ne remplace pas un film précis (Remplacer ne sait pas le traiter).
  // Version d'un autre tracker retrouvée par son empreinte dans recherche-autres-cache.json : { T, v (avec son lien), type, id }
  // tr (27/11/2026) : tracker voulu ; deux trackers peuvent annoncer la même empreinte (sans lui : le premier trouvé)
  function versionAutre(hash, voulu = null) {
    const a = MA.parHash(hash, voulu ? (c) => c.startsWith(`${voulu}|`) : null);
    if (!a) return null;
    const [tr, type, id] = a.cle.split("|");
    return { T: AT.TRACKERS[tr], v: { ...a.v, lien: lienReel(a.v.lien) }, type, id: Number(id) }; // passkey remise (lot vitesse B)
  }
  function noterAjout(hash, titre) {
    try {
      if (titre && estPack(titre)) return;
      const k = MC.parHash(hash, (c) => !c.startsWith("pack|"))?.cle
        || (() => { const a = versionAutre(hash); return a ? `${a.type}|${a.id}` : null; })(); // YggReborn, TR4KER (22/11/2026)
      if (!k) return;
      const [type, id] = k.split("|");
      const a = lireJson(AJOUTS, {});
      a[hash] = { type, id: Number(id), titre: titre || null, date: new Date().toISOString() };
      for (const [h, x] of Object.entries(a)) if (Date.now() - Date.parse(x.date) > 365 * 24 * 3600 * 1000) delete a[h];
      fs.writeFileSync(AJOUTS + ".tmp", JSON.stringify(a, null, 1), "utf8"); fs.renameSync(AJOUTS + ".tmp", AJOUTS);
    } catch (e) { /* Remplacer se rabattra sur la base du NAS ou le nom du torrent */ }
  }
  // ---------- Dossiers où « + qBittorrent » peut ajouter un torrent (15/11/2026) ----------
  // -> [{ type: "films" | "series", local (chemin vu par l'outil), qbit (chemin vu par qBittorrent), note }], le premier = le choix par défaut.
  //   Film (ou pack de films) : les dossiers Films des réglages, le principal d'abord (config.dossierFilms).
  //   Série, rangement automatique activé : le dossier Films principal seulement (rangement.js la déplace dans Séries, comme avant).
  //   Série, rangement désactivé : le dossier de la série si tu l'as déjà (« à côté de ses saisons », d'après la base du NAS),
  //     puis les dossiers Séries ; sans dossier Séries : les dossiers Films.
  //   Aucun dossier réglé : liste vide (dossier par défaut de qBittorrent).
  const sansBarre = (x) => String(x || "").replace(/\/+$/, "") || "/";
  function oeuvreDe(hash) {
    const k = MC.parHash(hash, (c) => !c.startsWith("pack|"))?.cle;
    if (!k) { const a = versionAutre(hash); return a ? { type: a.type === "tv" ? "tv" : "movie", id: a.id } : { type: "movie", id: null }; }
    const [type, id] = k.split("|");
    return { type: type === "tv" ? "tv" : "movie", id: Number(id) };
  }
  function dossierDeLaSerie(id, series) {
    const compte = new Map();
    for (const e of lireBase().parOeuvre.get(`tv|${id}`) || []) {
      const de = config.dossierEntree(e); // le dossier réglé qui contient le fichier (règle commune, 15/11/2026)
      const d = de && de.type === "series" ? series.find((s) => sansBarre(s.windows) === sansBarre(de.windows)) : null;
      if (!d) continue;
      const parts = String(de.rel).split("/");
      if (parts.length < 2) continue; // fichier posé à la racine de Séries : pas de dossier de série
      const rel = /^anim[eé]s$/i.test(parts[0]) && parts.length >= 3 ? parts.slice(0, 2).join("/") : parts[0];
      const cle = `${series.indexOf(d)}|${rel}`;
      compte.set(cle, (compte.get(cle) || 0) + 1);
    }
    if (!compte.size) return null;
    const [i, rel] = [...compte].sort((a, b) => b[1] - a[1])[0][0].split(/\|(.*)/s);
    const d = series[Number(i)];
    return { type: "series", local: `${sansBarre(d.windows)}/${rel}`, qbit: `${sansBarre(d.conteneur)}/${rel}`, note: "à côté de ses saisons" };
  }
  function destinations(hash) {
    const tous = config.dossiers(), principal = config.dossierFilms();
    const D = (d, type) => ({ type, local: sansBarre(d.windows), qbit: sansBarre(d.conteneur), note: null });
    const films = [principal, ...tous.filter((d) => d.type === "films")].filter(Boolean).map((d) => D(d, "films"));
    const series = tous.filter((d) => d.type === "series");
    const o = oeuvreDe(hash);
    let l;
    if (o.type !== "tv") l = films;
    else if (config.reglages().rangerSeries === true && series.length) l = films.slice(0, 1);
    else if (series.length) l = [dossierDeLaSerie(o.id, series), ...series.map((d) => D(d, "series"))].filter(Boolean);
    else l = films;
    return l.filter((d, i) => l.findIndex((x) => x.qbit === d.qbit) === i);
  }

  // demarrer (24/11/2026) : ajouté démarré quoi qu'il arrive (téléchargement semi-automatique)
  async function ajouter(hash, titre, dossier, jumeaux = [], { demarrer = false, origine = "Rechercher" } = {}) {
    if (!/^[0-9a-f]{40}$/i.test(String(hash))) { const e = new Error("empreinte du torrent attendue"); e.code = 400; throw e; }
    hash = hash.toLowerCase();
    if (SANS_QBIT) { const e = new Error("qBittorrent n'est pas configuré (Réglages, étape « qBittorrent »)"); e.code = 400; throw e; }
    const dest = destinations(hash);
    let cible = dest[0] || null;
    if (dossier !== undefined && dossier !== null && dossier !== "") {
      cible = dest.find((d) => d.qbit === sansBarre(dossier));
      if (!cible) { const e = new Error("ce dossier n'est plus proposé : recharge la page"); e.code = 400; throw e; }
    }
    const avant = await hashesQbit();
    if (!avant) throw new Error("qBittorrent injoignable");
    if (avant.has(hash)) { noterAjout(hash, titre); return { deja: true }; }
    const R = reglagePartage(); // partage automatique sur les autres trackers (22/11/2026, lot 2)
    // version de YggReborn ou TR4KER (22/11/2026) : .torrent téléchargé sur son tracker, au rythme de autres-trackers.js
    const autre = versionAutre(hash);
    let buf;
    if (autre?.T) {
      buf = await autre.T.telecharger(autre.v);
      if (buf[0] !== 0x64) throw new Error(`${autre.T.nom} n'a pas renvoyé un .torrent`);
    } else {
      const bloque = scriptC411();
      if (bloque) { const e = new Error(`« ${bloque} » interroge C411 en ce moment : réessaie à la fin du script.`); e.code = 409; throw e; }
      if (!(await enFile(cleC411))) throw new Error("clé C411 absente ou refusée");
      buf = await enFile(() => c411.telecharger(hash));
    }
    // 27/11/2026 : vraie empreinte du .torrent (celle de qBittorrent), parfois différente de celle annoncée par le tracker
    let qh = hash;
    try { qh = EMP.empreinte(Buffer.from(buf)).id; } catch (e) { /* .torrent illisible : qBittorrent le refusera */ }
    if (qh !== hash) {
      VRAIES.noter(hash, qh);
      if (avant.has(qh)) { noterAjout(hash, titre); return { deja: true }; }
    }
    const corps = new FormData();
    corps.append("torrents", new Blob([buf], { type: "application/x-bittorrent" }), `${String(titre || hash).replace(/[\\/:*?"<>|]+/g, " ").slice(0, 150)}.torrent`);
    // ajouté à l'arrêt : tu le démarres toi-même dans qBittorrent (le rangement automatique déplace quand même les séries) ;
    // 22/11/2026 (lot 2) : démarré tout de suite quand le partage automatique est activé (choix retenu)
    if (!R.actif && !demarrer) {
      corps.append("paused", "true");  // qBittorrent 4
      corps.append("stopped", "true"); // qBittorrent 5
    }
    // 22/11/2026 (lot 2) : disposition « Originale » (chemins du .torrent), quel que soit le réglage de qBittorrent : sinon, avec
    // « Créer un sous-dossier », un film seul arrive dans Nom/fichier.mkv et le même fichier d'un autre tracker ne s'y retrouve plus
    corps.append("contentLayout", "Original");
    // 15/11/2026 (point 10 de la revue) : dans un dossier des réglages (chemin vu par qBittorrent), pour que Remplacer
    // retrouve le fichier ; avant : le dossier par défaut de qBittorrent, qui peut ne pas faire partie des dossiers réglés.
    // Gestion automatique désactivée pour ce torrent, sinon qBittorrent ignore le dossier demandé (comme « Ajouter à qBittorrent »).
    // Le dossier vient de la page seulement s'il y avait un choix, et doit être un de ceux proposés (jamais un chemin libre).
    if (cible) { corps.append("savepath", cible.qbit); corps.append("autoTMM", "false"); }
    const rep = await qbit("torrents/add", { corps });
    if (/fail/i.test(String(rep))) throw new Error("qBittorrent a refusé le torrent");
    noterAjout(hash, titre);
    if (autre?.T?.id === "v3x") V3XR.proteger(qh).catch(() => {}); // règle des 48 h de V3X (regle-v3x.js)
    journal(`${origine} : « ${titre} » (${autre?.T ? autre.T.nom : "C411"}) ajouté à qBittorrent (${R.actif || demarrer ? "démarré" : "à l'arrêt"})${cible && dest.length > 1 ? `, dans ${cible.local}` : ""}.`);
    // la même release sur les trackers cochés dans les réglages : comparée tout de suite, ajoutée à la fin du téléchargement
    let partage = null;
    if (R.actif) {
      const voulus = [...new Set((Array.isArray(jumeaux) ? jumeaux : []).map((h) => String(h || "").toLowerCase()))]
        .filter((h) => /^[0-9a-f]{40}$/.test(h) && h !== hash).slice(0, 5)
        .filter((h) => { const s = versionPartout(h); return s && R.trackers.includes(s.tracker); });
      if (voulus.length) partage = { ...PA.planifier({ principal: qh, titre, jumeaux: voulus, origine: "auto" }), trackers: [...new Set(voulus.map((h) => versionPartout(h).nom))] };
    }
    return { ok: true, hashQbit: qh, dossier: cible ? cible.local : null, demarre: R.actif || demarrer, partage, partages: partage ? PA.etat([hash]) : {} };
  }

  // ---------- Partage sur les autres trackers (22/11/2026 ; lot 2 : partages-auto.js) ----------
  // « Partager aussi sur… » (version déjà dans qBittorrent) et le partage automatique (« + qBittorrent ») passent par la même
  // file : le .torrent de chaque jumeau est comparé fichier par fichier (tailles à l'octet près ; noms différents = fichiers
  // pointés sur les tiens), ajouté dans le même dossier quand ta version est complète, vérifié, démarré seulement à 100 %.
  // Réglage (Réglages, étape « Automatismes ») : "partageAuto": { "actif": true | false, "trackers": ["c411", "ygg", "tr4ker", "v3x"] }.
  const TOUS_TRACKERS = ["c411", ...Object.keys(AT.TRACKERS)];
  function reglagePartage() {
    const p = config.reglages().partageAuto || {};
    const l = Array.isArray(p.trackers) ? p.trackers.filter((x) => TOUS_TRACKERS.includes(x)) : TOUS_TRACKERS;
    return { actif: p.actif === true && !SANS_QBIT, trackers: l };
  }
  // où trouver une version par son empreinte : C411 (cache des versions) ou un autre tracker (cache des autres)
  function versionPartout(hash, voulu = null) {
    const a = voulu === "c411" ? null : versionAutre(hash, voulu);
    if (a?.T) return { tracker: a.T.id, nom: a.T.nom, telecharger: () => a.T.telecharger(a.v) };
    if (voulu && voulu !== "c411") return null; // tracker demandé, version inconnue sur ce tracker
    if (MC.parHash(hash)) return { tracker: "c411", nom: "C411",
      telecharger: async () => {
        const bloque = scriptC411();
        if (bloque) throw new Error(`« ${bloque} » interroge C411 en ce moment : réessai à la fin du script`);
        if (!(await enFile(cleC411))) throw new Error("clé C411 absente ou refusée");
        return enFile(() => c411.telecharger(hash));
      } };
    return null;
  }
  // ---------- Règle des 48 h de seed de V3X (28/11/2026, regle-v3x.js) : limites de partage de qBittorrent, toutes les 15 min ----------
  const V3XR = require(path.join(CODE, "regle-v3x.js")).creer({ base, journal, actif: () => !SANS_QBIT && !!AT.TRACKERS.v3x?.disponible(),
    get: (c, params) => qbit(c, { params }), post: (c, params) => qbit(c, { corps: new URLSearchParams(params) }) });
  setTimeout(() => V3XR.passer(), 3 * 60 * 1000).unref?.();
  setInterval(() => V3XR.passer(), 15 * 60 * 1000).unref?.();
  const PA = require("./partages-auto.js").creer({ base, journal, reglage: reglagePartage, source: (h) => versionPartout(String(h).toLowerCase()),
    qbit: (chemin, o) => qbit(chemin, o), memoire: VRAIES });
  async function partager(hash, jumeaux) {
    const ok = (h) => /^[0-9a-f]{40}$/.test(h);
    hash = String(hash || "").toLowerCase();
    jumeaux = [...new Set((Array.isArray(jumeaux) ? jumeaux : []).map((h) => String(h || "").toLowerCase()).filter(ok))].filter((h) => h !== hash).slice(0, 5);
    if (!ok(hash) || !jumeaux.length) { const e = new Error("empreintes attendues"); e.code = 400; throw e; }
    if (SANS_QBIT) { const e = new Error("qBittorrent n'est pas configuré (Réglages, étape « qBittorrent »)"); e.code = 400; throw e; }
    const info = (await qbit("torrents/info", { params: { hashes: VRAIES.id(hash) } }))?.[0];
    if (!info) { const e = new Error("cette version n'est pas (ou plus) dans qBittorrent"); e.code = 409; throw e; }
    const connus = jumeaux.filter((h) => versionPartout(h));
    if (!connus.length) { const e = new Error("versions inconnues : relance la recherche"); e.code = 409; throw e; }
    const r = PA.planifier({ principal: String(info.hash).toLowerCase(), titre: info.name, jumeaux: connus, origine: "bouton" });
    return { ...r, partages: PA.etat([hash]) };
  }

  // ---------- Adresses ----------
  // ---------- Tes profils de notation (profils.json), communs aux pages Rechercher et Ma bibliothèque ----------
  const FICHIER_PROFILS = path.join(base, "profils.json");
  const { v2: V2 } = require("./note.js");
  function profilValide(r) {
    const o = {};
    for (const [k, , choix, min, max] of V2.CHAMPS) {   // réglages retirés du profil (dv, avi, d3, opus, noteMin) : non gardés
      const v = r?.[k] ?? V2.NEUTRES[k]; // réglage ajouté après l'enregistrement du profil (« st ») : sa valeur neutre
      if (choix === "nombre") { const n = Number(v); if (!(n >= min && n <= max)) throw Object.assign(new Error(`réglage « ${k} » invalide`), { code: 400 }); o[k] = n; }
      else { if (!choix.some(([c]) => c === String(v))) throw Object.assign(new Error(`réglage « ${k} » invalide`), { code: 400 }); o[k] = String(v); }
    }
    return o;
  }
  function changerProfils(o) {
    const profils = lireJson(FICHIER_PROFILS, {});
    const nom = String(o.nom || "").trim().slice(0, 40);
    if (!nom) throw Object.assign(new Error("nom vide"), { code: 400 });
    // 22/11/2026 : un profil de base peut être enregistré (ta version, sous son nom) ; « original » efface cette version
    const base = !!V2.PROFILS[nom];
    if (o.action === "enregistrer") profils[nom] = profilValide(o.r);
    else if (o.action === "original" && base) delete profils[nom];
    else if (o.action === "supprimer" && !base) delete profils[nom];
    else throw Object.assign(new Error(base ? "action impossible sur un profil de base" : "action inconnue"), { code: 400 });
    fs.writeFileSync(FICHIER_PROFILS + ".tmp", JSON.stringify(profils, null, 1), "utf8");
    fs.renameSync(FICHIER_PROFILS + ".tmp", FICHIER_PROFILS);
    return { profils };
  }

  // Lot 4b : l'équipement de l'installation (questionnaire « Ton équipement ») et le profil conseillé, donnés aux deux pages
  // avec les profils : critères « Selon ton équipement » de la note (note.js), profil choisi par défaut dans un navigateur neuf.
  const EQUIPEMENT = require("./equipement.js");
  function installation() {
    const R = config.reglages(), profils = lireJson(FICHIER_PROFILS, {});
    // profil de base enregistré (22/11/2026) : ta version d'abord
    const nom = typeof R.profilDefaut === "string" ? R.profilDefaut : null, r = nom ? (profils[nom] && { ...(V2.PROFILS[nom] || {}), ...profils[nom] }) || V2.PROFILS[nom] || null : null;
    return { equipement: EQUIPEMENT.nettoyer(R.equipement || {}), profilDefaut: r ? { nom, r } : null, penalites: penalites() };
  }

  // ---------- Pénalités des trackers (24/11/2026) ----------
  // Points retirés de la note globale d'une version, selon le tracker dont la fiche (ou le nom, pour une estimation) a servi à la
  // noter : une release identique sur C411 et YggReborn, notée d'après la fiche C411, ne prend pas la pénalité de YggReborn.
  // « estime » : points retirés en plus à toute note estimée d'après le nom (sans fiche lue). Gardé sur le NUC dans reglages.json
  // (« penalites »), pour toute l'installation : servira aussi au téléchargement semi-automatique (qui tourne sans page ouverte).
  // La page s'en sert pour l'ordre, l'affichage, la note minimale et la comparaison à ta version ; la lecture des fiches et la marge
  // de lecture restent calculées sur la note sans pénalité.
  const PENALITES_DEFAUT = { c411: 0, ygg: 0, tr4ker: 0, v3x: 0, estime: 5 };
  const PENALITE_MAX = 50;
  function penalites() {
    const p = config.reglages().penalites, o = { ...PENALITES_DEFAUT };
    if (p && typeof p === "object") for (const k of Object.keys(o)) { const n = Number(p[k]); if (Number.isFinite(n) && n >= 0 && n <= PENALITE_MAX) o[k] = Math.round(n); }
    return o;
  }
  function changerPenalites(nouvelles) {
    if (config.etatReglages().illisible) throw Object.assign(new Error("le fichier des réglages (configuration/reglages.json) est illisible : rien n'est enregistré tant qu'il n'est pas réparé"), { code: 409 });
    const o = {};
    for (const k of Object.keys(PENALITES_DEFAUT)) {
      const n = Number(nouvelles?.[k] ?? PENALITES_DEFAUT[k]);
      if (!(Number.isFinite(n) && n >= 0 && n <= PENALITE_MAX)) throw Object.assign(new Error(`pénalité « ${k} » : un nombre de 0 à ${PENALITE_MAX} est attendu`), { code: 400 });
      o[k] = Math.round(n);
    }
    const brut = lireJson(config.FICHIER_REGLAGES, null);
    if (!brut || typeof brut !== "object" || Array.isArray(brut)) throw Object.assign(new Error("réglages introuvables"), { code: 409 });
    brut.penalites = o;
    const tmp = `${config.FICHIER_REGLAGES}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(brut, null, 2), "utf8"); fs.renameSync(tmp, config.FICHIER_REGLAGES);
    config.garderCopieLisible();
    journal(`Rechercher : pénalités enregistrées (C411 ${o.c411}, YggReborn ${o.ygg}, TR4KER ${o.tr4ker}, V3X ${o.v3x}, notes estimées ${o.estime}).`);
    return { penalites: o };
  }

  // ---------- Surveillance des nouveautés (lot vitesse C, 24/11/2026 : nouveautes.js) ----------
  // Œuvres de la bibliothèque (base du NAS) : titres, année ; langue originale d'après Ma bibliothèque (bibliotheque-tmdb.json)
  let oeuvresNas = { cle: "", oeuvres: new Map() };
  function oeuvresBase() {
    const b = lireBase();
    let mt = 0; try { mt = fs.statSync(path.join(base, "bibliotheque-tmdb.json")).mtimeMs; } catch (e) { /* page jamais ouverte */ }
    const cle = `${b.mtime}|${mt}`;
    if (cle === oeuvresNas.cle) return oeuvresNas;
    const infos = mt ? lireJson(path.join(base, "bibliotheque-tmdb.json"), {}) : {};
    const oeuvres = new Map();
    for (const [k, l] of b.parOeuvre) {
      const tm = l[0]?.analyse?.tmdb || {};
      oeuvres.set(k, { titres: [...new Set(l.flatMap((e) => [e.analyse?.tmdb?.titre, e.analyse?.tmdb?.original]).filter(Boolean))], annee: tm.annee || null, vo: infos[k]?.vo || null });
    }
    oeuvresNas = { cle, oeuvres };
    return oeuvresNas;
  }
  const SURV_DEFAUT = { actif: true, minutes: 30, trackers: ["c411", ...Object.keys(AT.TRACKERS)] };
  const NV = require("./nouveautes.js").creer({
    base, journal,
    trackers: {
      c411: { nom: "C411", parPage: 100, disponible: () => !!c411.lireCle(), occupe: scriptC411, pause: () => false, fiches: () => true,
        caps: async () => { if (!(await enFile(cleC411))) throw new Error("clé C411 absente ou refusée"); return enFile(() => c411.caps()); },
        page: async (params, n) => { if (!(await enFile(cleC411))) throw new Error("clé C411 absente ou refusée"); return enFile(() => c411.torznab(params, { pages: 1, debut: n })); } },
      ...Object.fromEntries(Object.values(AT.TRACKERS).map((T) => [T.id, { nom: T.nom, parPage: T.parPage, disponible: () => T.disponible(), occupe: () => null,
        pause: () => !!T.etat().pause, fiches: () => T.disponible() && T.fichesPossibles(),
        caps: () => T.caps(), page: (params, n) => T.torznab(params, { pages: 1, debut: n }) }])),
    },
    memoire: { c411: MC, autres: MA },
    fiches: (tr, l) => tr === "c411" ? lesFiches.demander(l, { derriere: true })
      : AT.TRACKERS[tr] && AT.TRACKERS[tr].disponible() && AT.TRACKERS[tr].fichesPossibles() ? fichesAutres[tr].demander(l, { derriere: true }) : 0,
    oeuvresBase, tmdb, reglage: () => ({ ...SURV_DEFAUT, ...(config.reglages().surveillance || {}) }),
    outils: { saisonsDe, estPack, lireTitre },
  });
  function changerSurveillance(o) {
    if (config.etatReglages().illisible) throw Object.assign(new Error("le fichier des réglages (configuration/reglages.json) est illisible : rien n'est enregistré tant qu'il n'est pas réparé"), { code: 409 });
    const minutes = Number(o?.minutes ?? 30);
    if (!NV.RYTHMES.includes(minutes)) throw Object.assign(new Error(`rythme attendu : ${NV.RYTHMES.join(", ")} minutes`), { code: 400 });
    const tr = Array.isArray(o?.trackers) ? [...new Set(o.trackers.filter((x) => NV.TOUS.includes(x)))] : SURV_DEFAUT.trackers;
    const r = { actif: o?.actif !== false, minutes, trackers: tr };
    const brut = lireJson(config.FICHIER_REGLAGES, null);
    if (!brut || typeof brut !== "object" || Array.isArray(brut)) throw Object.assign(new Error("réglages introuvables"), { code: 409 });
    brut.surveillance = r;
    const tmp = `${config.FICHIER_REGLAGES}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(brut, null, 2), "utf8"); fs.renameSync(tmp, config.FICHIER_REGLAGES);
    config.garderCopieLisible();
    journal(`Nouveautés : surveillance ${r.actif ? `activée, toutes les ${r.minutes} min (${r.trackers.map((x) => x === "c411" ? "C411" : AT.TRACKERS[x]?.nom || x).join(", ") || "aucun tracker"})` : "arrêtée"}.`);
    return NV.resume();
  }

  // Fiches à lire : [{ hash, vo }] ; le tracker, la fiche et le nom de la release sont retrouvés dans la mémoire des versions
  // (jamais pris dans la demande). derriere : en fin de file, derrière celles demandées par la page (téléchargement automatique).
  function demanderFiches(liste, { derriere = false } = {}) {
    const parTracker = {};
    for (const x of liste) {
      const h = String(x?.hash || "").toLowerCase(), vo = /^[a-z]{2}$/.test(String(x?.vo || "")) ? x.vo : null;
      if (!/^[0-9a-f]{40}$/.test(h)) continue;
      const c = MC.parHash(h);
      if (c) { (parTracker.c411 ||= []).push({ hash: h, vo, nom: c.v.titre }); continue; }
      const b = MA.parHash(h), a = b && { tr: b.cle.split("|")[0], v: b.v }, T = a && AT.TRACKERS[a.tr];
      if (T && T.disponible() && T.fichesPossibles()) (parTracker[T.id] ||= []).push({ hash: h, vo, ref: a.v.ref || null, nom: a.v.titre });
    }
    let demandees = lesFiches.demander(parTracker.c411 || [], { derriere });
    for (const [id, F] of Object.entries(fichesAutres)) demandees += F.demander(parTracker[id] || [], { derriere });
    return { demandees, file: tailleFiles() };
  }

  // ---------- Une œuvre pour le téléchargement semi-automatique (24/11/2026) ----------
  // Même réponse que Rechercher pour cette seule œuvre (film seul, sans sa saga ; série rangée par saison).
  // sel : trackers (Set, avec sel.prefere) ; mode : { refaire, memoire } (voir « Mode d'une recherche »).
  async function oeuvrePour(type, id, sel, mode) {
    if (sel.has("c411")) {
      const bloque = scriptC411();
      if (bloque) throw Object.assign(new Error(`« ${bloque} » interroge C411 en ce moment`), { code: "occupe" });
      if (!(await enFile(cleC411))) sel = new Set([...sel].filter((t) => t !== "c411"));
    }
    const f = await tmdb(`/${type === "tv" ? "tv" : "movie"}/${id}`, { language: "fr-FR" });
    const dansQbit = await hashesQbit();
    if (!dansQbit && !SANS_QBIT) throw new Error("qBittorrent injoignable");
    return type === "tv" ? serie(f, mode, dansQbit, sel) : film(f, mode, dansQbit, false, sel);
  }
  const TA = require("./telechargement-auto.js").creer({
    base, journal, config, SANS_QBIT, oeuvrePour, faitsTous, enAttenteTous, demanderFiches, ajouter, qbit: (chemin, o) => qbit(chemin, o),
    installation, profils: () => lireJson(FICHIER_PROFILS, {}), destinations, nouveautes: NV, etatTrackers, estPack, saisonsDe, lireBase,
    rechercheEnCours: () => occupe > 0, scriptC411, tmdb, nomsTrackers: { c411: "C411", ...Object.fromEntries(Object.values(AT.TRACKERS).map((T) => [T.id, T.nom])) },
  });
  // ---------- Jumeaux de ta bibliothèque (25/11/2026) : jumeaux-bibliotheque.js ----------
  // Versions d'une œuvre sur un tracker, pour les jumeaux : relevé de moins de maxAge repris tel quel (aucune requête) ; sinon
  // une vraie recherche (la même que Rechercher, gardée dans la même mémoire des versions). -> { liste, requetes, depuisCache, erreur }
  // Erreurs : code « cle » (clé absente), « pause » (tracker en pause après un 429, ou script qui interroge C411).
  async function versionsPourJumeaux(tr, type, id, maxAge) {
    const t = type === "tv" ? "tv" : "movie";
    if (tr === "c411") {
      const bloque = scriptC411();
      if (bloque) throw Object.assign(new Error(`« ${bloque} » interroge C411 en ce moment`), { code: "pause" });
      if (!(await enFile(cleC411))) throw Object.assign(new Error("clé C411 absente ou refusée"), { code: "cle" });
      const avant = MC.lire(`${t}|${id}`);
      if (avant && !avant.partiel && MC.age(avant) < maxAge) return { liste: avant.liste || [], requetes: 0, depuisCache: true };
      const r = await enFile(() => versionsC411(t, id, { refaire: new Set(["c411"]), memoire: false }));
      return { liste: r.liste || [], requetes: r.depuisCache ? 0 : 1, depuisCache: !!r.depuisCache, erreur: r.erreur || null };
    }
    const T = AT.TRACKERS[tr];
    if (!T || !T.disponible()) throw Object.assign(new Error(`${T?.nom || tr} : clé absente (Réglages -> Clés)`), { code: "cle" });
    if (T.etat().pause) throw Object.assign(new Error(`${T.nom} en pause`), { code: "pause" });
    const avant = MA.lire(`${T.id}|${t}|${id}`);
    if (avant && !avant.partiel && MA.age(avant) < maxAge) return { liste: avant.liste || [], requetes: 0, depuisCache: true };
    const fiche = await tmdb(`/${t}/${id}`, { language: "fr-FR" });
    const r = await versionsAutres(T, t, fiche, fiche, { refaire: new Set([T.id]), memoire: false });
    if (r.pause && !(r.liste || []).length) throw Object.assign(new Error(r.erreur || `${T.nom} en pause`), { code: "pause" });
    return { liste: r.liste || [], requetes: r.depuisCache ? 0 : (r.requetes || []).length, depuisCache: !!r.depuisCache, erreur: r.erreur || null };
  }
  const FINIS_PA = ["fait", "partiel", "refuse", "erreur", "deja", "abandon"];
  const JB = require("./jumeaux-bibliotheque.js").creer({
    base, journal, config, SANS_QBIT, qbit: (chemin, o) => qbit(chemin, o), lireBase, versions: versionsPourJumeaux, memoire: VRAIES,
    telecharger: (h, tr) => { const s = versionPartout(String(h).toLowerCase(), tr || null); if (!s) throw new Error("version inconnue (relevé effacé) : nouvelle recherche plus tard"); return s.telecharger(); },
    // (27/11/2026 : aussi par l'empreinte du tracker quand qBittorrent en a une autre)
    trackerDeHash: (h0) => { for (const h of [h0, ...(VRAIES.alias().get(String(h0).toLowerCase()) || [])]) { const t = MC.parHash(h) ? "c411" : MA.parHash(h)?.cle.split("|")[0] || null; if (t) return t; } return null; },
    disponible: (tr) => {
      if (tr === "c411") { const ok = !!c411.lireCle(), b = scriptC411(); return { ok, pause: !!b, texte: !ok ? "clé absente (Réglages -> Clés)" : b ? `« ${b} » interroge C411` : null }; }
      const T = AT.TRACKERS[tr];
      if (!T) return { ok: false, pause: false, texte: "tracker inconnu" };
      const e = T.etat();
      return { ok: T.disponible(), pause: !!e.pause, texte: !T.disponible() ? "clé absente (Réglages -> Clés)" : e.pause ? `en pause jusqu'à ${new Date(e.pause.jusqua).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} (trop de requêtes)` : null };
    },
    partagesEnCours: (h) => { const e = PA.etat([h])[String(h).toLowerCase()]; return e ? e.jumeaux.filter((x) => !FINIS_PA.includes(x.etat)).map((x) => x.tracker).filter(Boolean) : []; },
    nouveautes: NV, fichiersTorrent: require("./partages-auto.js").fichiersTorrent,
  });
  // Rangement ponctuel des 4K HDR d'un dossier Films vers un autre (lot D4, 24/11/2026) : voir rangement-4k.js
  const R4K = require("./rangement-4k.js").creer({ base, config, journal, qbit: (chemin, o) => qbit(chemin, o), SANS_QBIT, faitsBase, classeRes, scriptEnCours,
    suivis: () => TA.etat().suivis });

  function route(req, res, p, url, envoyer, lireCorps) {
    if (TA.route(req, res, p, url, envoyer, lireCorps)) return true;
    if (JB.route(req, res, p, url, envoyer, lireCorps)) return true;
    if (R4K.route(req, res, p, url, envoyer, lireCorps)) return true;
    if (req.method === "GET" && p === "/api/recherche-c411/surveillance") { try { envoyer(res, 200, NV.resume()); } catch (e) { envoyer(res, 500, { erreur: e.message }); } return true; }
    if (req.method === "POST" && p === "/api/recherche-c411/surveillance") {
      lireCorps(req).then((t) => changerSurveillance(JSON.parse(t || "{}"))).then((r) => envoyer(res, 200, r)).catch((e) => envoyer(res, e.code || 500, { erreur: e.message }));
      return true;
    }
    if (req.method === "GET" && p === "/profils.js") {
      envoyer(res, 200, `var INSTALLATION = ${JSON.stringify(installation()).replace(/</g, "\\u003c")};\n` + fs.readFileSync(path.join(__dirname, "profils.js"), "utf8"), "text/javascript; charset=utf-8");
      return true;
    }
    if (req.method === "POST" && p === "/api/recherche-c411/penalites") {
      lireCorps(req).then((t) => changerPenalites(JSON.parse(t || "{}")))
        .then((r) => envoyer(res, 200, r))
        .catch((e) => envoyer(res, e.code || 500, { erreur: e.message }));
      return true;
    }
    if (req.method === "GET" && p === "/api/profils") { envoyer(res, 200, { profils: lireJson(FICHIER_PROFILS, {}), ...installation() }); return true; }
    if (req.method === "POST" && p === "/api/profils") {
      lireCorps(req).then((t) => changerProfils(JSON.parse(t || "{}")))
        .then((r) => envoyer(res, 200, r))
        .catch((e) => envoyer(res, e.code || 500, { erreur: e.message }));
      return true;
    }
    if (req.method === "GET" && (p === "/libraryscore/recherche" || p === "/libraryscore/recherche/")) {
      envoyer(res, 200, fs.readFileSync(path.join(__dirname, "recherche-c411.html")), "text/html; charset=utf-8");
      return true;
    }
    if (req.method === "GET" && p === "/api/recherche-c411") {
      const q = (url.searchParams.get("q") || "").trim(), type = url.searchParams.get("type") === "tv" ? "tv" : "movie";
      if (q.length < 2) { envoyer(res, 400, { erreur: "titre trop court" }); return true; }
      const depuis = Math.max(0, parseInt(url.searchParams.get("depuis") || "0", 10) || 0);
      const exclure = new Set((url.searchParams.get("exclure") || "").split(",").map(Number).filter((n) => n > 0));
      const cible = /^\d+$/.test(url.searchParams.get("tmdb") || "") ? Number(url.searchParams.get("tmdb")) : null;
      // trackers cochés (22/11/2026) : c411, ygg, tr4ker ; sans le paramètre, C411 seul (comme avant)
      const sel = new Set((url.searchParams.get("trackers") ?? "c411").split(",").filter((t) => t === "c411" || AT.TRACKERS[t]));
      sel.prefere = ["c411", "seeders", ...Object.keys(AT.TRACKERS)].includes(url.searchParams.get("prefere")) ? url.searchParams.get("prefere") : "c411"; // tracker préféré pour une même release
      // actualiser : 1 = tous les trackers redemandés ; « autres » (23/11/2026) = YggReborn et TR4KER seulement ; « c411 » (lot vitesse B)
      // = C411 seulement. memoire=1 (lot vitesse B) : relevés de plus de 24 h affichés tels quels, autres trackers jamais interrogés.
      const act = url.searchParams.get("actualiser"), autresIds = Object.keys(AT.TRACKERS);
      const mode = { refaire: new Set(act === "1" ? ["c411", ...autresIds] : act === "autres" ? autresIds : act === "c411" ? ["c411"] : []),
        memoire: url.searchParams.get("memoire") === "1" };
      rechercher(q, type, mode, depuis, exclure, cible, url.searchParams.get("seul") === "1", url.searchParams.get("saga") === "1", sel)
        .then((r) => envoyer(res, 200, r))
        .catch((e) => envoyer(res, e.code || 500, { erreur: e.message }));
      return true;
    }
    // suggestions pendant la frappe : TMDB seulement, jamais C411
    if (req.method === "GET" && p === "/api/recherche-c411/suggestions") {
      const q = (url.searchParams.get("q") || "").trim(), type = url.searchParams.get("type") === "tv" ? "tv" : "movie";
      if (q.length < 2) { envoyer(res, 200, { q, suggestions: [] }); return true; }
      suggestions(q, type).then((l) => envoyer(res, 200, { q, type, suggestions: l })).catch((e) => envoyer(res, e.code || 500, { erreur: e.message }));
      return true;
    }
    // faits lus dans les fiches C411 (la page les redemande toutes les quelques secondes tant que des fiches sont en lecture)
    if (req.method === "GET" && p === "/api/recherche-c411/faits") {
      const hashes = [...new Set((url.searchParams.get("h") || "").toLowerCase().split(",").filter((h) => /^[0-9a-f]{40}$/.test(h)))].slice(0, 500);
      const faits = {};
      for (const h of hashes) { const f = faitsTous(h); if (f !== undefined) faits[h] = f; }
      envoyer(res, 200, { faits, enAttente: enAttenteTous(hashes).length, file: tailleFiles(), etatTrackers: etatTrackers() });
      return true;
    }
    // Lecture des fiches demandée par la page (22/11/2026) : { fiches: [{ hash, vo }] } dans l'ordre voulu (les mieux notées d'abord).
    // Le tracker, la fiche à lire et le nom de la release sont retrouvés ici, dans les versions gardées 24 h (jamais pris dans la
    // demande) ; une empreinte inconnue, ou d'un tracker dont les fiches ne se lisent pas (Ygg sans cookie), est ignorée.
    if (req.method === "POST" && p === "/api/recherche-c411/lire") {
      lireCorps(req).then((t) => {
        const o = JSON.parse(t || "{}"), liste = (Array.isArray(o.fiches) ? o.fiches : []).slice(0, 500);
        return demanderFiches(liste);
      }).then((r) => envoyer(res, 200, r)).catch((e) => envoyer(res, e.code || 500, { erreur: e.message }));
      return true;
    }
    // trackers disponibles (cases de la page, 22/11/2026)
    if (req.method === "GET" && p === "/api/recherche-c411/trackers") { envoyer(res, 200, etatTrackers()); return true; }
    if (req.method === "GET" && p === "/api/recherche-c411/dossiers") {
      const h = String(url.searchParams.get("h") || "").toLowerCase();
      if (!/^[0-9a-f]{40}$/.test(h)) { envoyer(res, 400, { erreur: "empreinte du torrent attendue" }); return true; }
      envoyer(res, 200, { choix: SANS_QBIT ? [] : destinations(h) });
      return true;
    }
    if (req.method === "POST" && p === "/api/recherche-c411/partager") {
      lireCorps(req).then((t) => { const o = JSON.parse(t || "{}"); return partager(o.hash, o.jumeaux); })
        .then((r) => envoyer(res, 200, r))
        .catch((e) => envoyer(res, e.code || 500, { erreur: e.message }));
      return true;
    }
    // partages sur les autres trackers (22/11/2026, lot 2) : état de versions (page Rechercher), file et journal (tableau de bord)
    if (req.method === "GET" && p === "/api/partages-auto") {
      const hashes = [...new Set((url.searchParams.get("h") || "").toLowerCase().split(",").filter((h) => /^[0-9a-f]{40}$/.test(h)))].slice(0, 500);
      envoyer(res, 200, hashes.length || url.searchParams.has("reglage") ? { partages: PA.etat(hashes), reglage: SANS_QBIT ? null : reglagePartage() } : PA.liste());
      return true;
    }
    if (req.method === "POST" && p === "/api/partages-auto/retirer") {
      lireCorps(req).then((t) => PA.retirer(JSON.parse(t || "{}").hash)).then((r) => envoyer(res, 200, r)).catch((e) => envoyer(res, e.code || 500, { erreur: e.message }));
      return true;
    }
    if (req.method === "POST" && p === "/api/recherche-c411/ajouter") {
      lireCorps(req).then(async (t) => {
        const o = JSON.parse(t || "{}"), r = await ajouter(o.hash, o.titre, o.dossier, o.jumeaux);
        // 28/11/2026 : œuvre suivie -> cette version devient le téléchargement du suivi, qui quitte l'onglet Suivis (telechargement-auto.js)
        if (r && r.ok && !r.deja) try {
          const h = String(o.hash).toLowerCase(), a = lireJson(AJOUTS, {})[h];
          if (a?.id) TA.versionChoisie({ hash: h, qh: r.hashQbit, titre: o.titre, type: a.type, id: a.id, dossier: r.dossier, tracker: versionAutre(h)?.T?.id || "c411" });
        } catch (e) { journal(`Rechercher : suivi pas mis à jour après l'ajout (${e.message}).`); }
        return r;
      })
        .then((r) => envoyer(res, 200, r))
        .catch((e) => envoyer(res, e.code || 500, { erreur: e.message }));
      return true;
    }
    return false;
  }

  return { route, occupe: () => occupe > 0, nouveautes: NV, telechargementAuto: TA, rangement4k: R4K };
}

module.exports = { creer, lireTitre, faitsTitre, saisonsDe, classeRes, faitsBase, estNomSerie, autreOeuvre, filmDansSerie };
