// remplacer-films.js
// Met à la corbeille des scripts les anciennes versions d'un film ou des épisodes d'une saison, une fois la nouvelle
// téléchargée. Saisons : seuls les épisodes présents dans le nouveau pack sont proposés. Le plus récent est gardé.
//
// 1. Par la base du NAS (base-nas.json) : chaque torrent réellement téléchargé (ces 30 derniers jours, ou ajouté depuis
//    la page Rechercher quelle que soit la date) est identifié par sa fiche TMDB :
//      a) notée par la page Rechercher au moment de l'ajout (ajouts-recherche.json : empreinte -> fiche) : sûre ;
//      b) sinon celle de ses fichiers dans la base (après une mise à jour de la base) ;
//      c) sinon recherche TMDB d'après le nom du torrent (« oui » en entier exigé).
//    Anciennes versions = fichiers de la base avec la MÊME fiche (série : même saison et épisode présent dans le pack) :
//      - hors partage : mis à la corbeille des scripts ;
//      - en partage : le torrent est retiré de qBittorrent (copie du .torrent dans torrents-retires, fichiers non effacés
//        par qBittorrent) puis ses fichiers vont à la corbeille des scripts, s'il ne contient QUE d'anciennes versions de
//        cette œuvre, qu'il est plus ancien que le nouveau et ne partage aucun fichier avec lui.
//    Un torrent non identifié est seulement signalé : l'ajouter depuis la page Rechercher, ou mettre la base à jour.
//    (Les anciennes étapes « liste d'Équivalents » et « association à la main » ont été retirées avec la page Équivalents.)
//
// Sécurités :
//   - ne touche JAMAIS à un fichier utilisé par un torrent de qBittorrent (par son chemin, même renommé,
//     et par sa taille actuelle) ;
//   - ne supprime rien sans ta confirmation (o = oui, n = non, t = oui pour tous les suivants, q = arrêter) ; retirer un
//     torrent se confirme œuvre par œuvre ;
//   - ne supprime pas directement : déplace dans Films/.corbeille-scripts ou Séries/.corbeille-scripts (la Corbeille du NAS
//     ne reçoit rien depuis le NUC), vidées seulement pour les fichiers de plus de 7 jours, sur confirmation ;
//   - films : durée de l'ancien et du nouveau comparée (à 4 min près, sinon « oui » en entier) ;
//   - chaque suppression est notée dans journaux/remplacements.json.
//
// Lancement : action « Remplacer » de l'interface du NUC (projet Cross-seed).
// Une seule œuvre (lot 3d, bouton « Remplacer l'ancienne » de Ma bibliothèque) : node remplacer-films.js oeuvre=movie|123
//   (ou tv|456) : seuls les nouveaux torrents de cette fiche TMDB sont traités, sans recherche TMDB d'après le nom ;
//   la corbeille des scripts n'est pas proposée au vidage dans ce mode (elle l'est au lancement complet).
// Sort de l'ancien fichier (lot D3, 24/11/2026 ; règle 15 du plan du téléchargement automatique) : pour une œuvre SUIVIE (nouveau
//   torrent ajouté par le téléchargement automatique ou depuis l'onglet Suivis, telechargement-auto.json), un ancien fichier noté
//   sous le seuil des réglages (50 par défaut ; note gardée au téléchargement, avec le profil du suivi) est SUPPRIMÉ DÉFINITIVEMENT,
//   seulement si le nouveau fichier est vérifié : torrent à 100 % et contrôlé par qBittorrent (aucune vérification en cours, aucun
//   fichier manquant), fichiers complets sur le disque (taille à l'octet près), même durée à 4 min près (film ; série : épisode par
//   épisode), bonne œuvre (notée par la page Rechercher, celle du suivi ; ancien fichier identifié de façon sûre dans la base).
//   Sinon, ou note de 50 et plus : corbeille, comme avant. Le panneau montre le sort de chaque fichier avant la confirmation ; « t »
//   ne confirme jamais une suppression définitive. Réglage « remplacement » de reglages.json (Ma bibliothèque → Suivis → Réglages).
//   Les corbeilles sont vidées chaque jour des fichiers de plus de 7 jours par l'interface (interface/corbeille.js), si c'est réglé.
// Simulation (lot 4c, case « Simuler » de l'interface) : node remplacer-films.js simulation [oeuvre=…]
//   même parcours, mais rien n'est déplacé, retiré de qBittorrent, effacé ni noté dans remplacements.json ; les questions
//   ne sont pas posées : elles sont affichées avec la réponse « oui » supposée, pour montrer tout ce qui partirait.

const config = require("./config.js"); // en premier : réglages et dossier des scripts (lot 3c)
const fs = require("fs");
const path = require("path");
const readline = require("readline/promises");
const { execFileSync } = require("child_process");
const { connexionQbit } = require(path.join(__dirname, "identifiants.js"));
const V3X = require("./regle-v3x.js"); // 28/11/2026 : un torrent V3X n'est jamais retiré avant 48 h de seed (règle du site)

const BASE = config.BASE;
const QBIT_URL = config.qbUrl(); // configuration/reglages.json (lot 4a)
const JOURNAL = require("./journaux.js").chemin("remplacements.json"); // avant le lot 3c : remplacements-journal.json
const EXT_VIDEO = /\.(mkv|mp4|avi|m4v|ts|m2ts|mov|wmv)$/i;
// Dossiers du NAS : chemin vu par ce script <-> même dossier vu par qBittorrent (conteneur)
const DOSSIERS = config.dossiers(); // dossiers Films / Séries : configuration/reglages.json (lot 4a)
const RACINE_FILMS = process.env.CS_FILMS || (DOSSIERS.find((d) => d.type === "films" || d.conteneur === "/films") || DOSSIERS[0] || {}).windows;
// Chemin d'un fichier de qBittorrent (« /films/Comédie/x.mkv ») -> chemin vu par ce script (« /mnt/films/Comédie/x.mkv »)
const versLocal = config.versLocal; // règle commune à tous les scripts (15/11/2026, point 2 de la revue)
const cleChemin = (c) => path.resolve(String(c)).normalize("NFC").toLowerCase();
// Retrouve le vrai chemin d'un fichier quand les accents ne sont pas écrits de la même façon
// (« ï » en une lettre, ou « i » + tréma séparé : invisible à l'œil, mais deux noms différents pour le système)
// CORBEILLE DES SCRIPTS : la Corbeille du NAS ne reçoit PAS ce qui est supprimé depuis le NUC (accès NFS).
// Les anciens fichiers sont donc DÉPLACÉS dans un dossier caché de Films ou de Séries (ignoré par Plex car il commence
// par un point), en gardant leur chemin, et ne sont vraiment effacés qu'après 7 jours, à ta demande.
// (une corbeille par dossier : un déplacement d'un partage à l'autre serait une copie complète)
// 15/11/2026 (point 2 de la revue) : une corbeille dans CHAQUE dossier des réglages. Avant : seulement le premier dossier Films et
// le premier dossier Séries ; un ancien fichier d'un autre dossier partait dans la corbeille du premier dossier Films, hors de son
// dossier (copie complète entre deux partages, ou échec), et sa corbeille n'était jamais proposée au vidage.
const RACINE_SERIES = process.env.CS_SERIES || (DOSSIERS.find((d) => d.type === "series" || d.conteneur === "/series") || {}).windows || RACINE_FILMS;
const RACINES = [...new Map([...DOSSIERS.map((d) => d.windows), RACINE_FILMS, RACINE_SERIES].filter(Boolean).map((r) => [path.resolve(r), path.resolve(r)])).values()];
// Le dossier qui contient ce chemin ; s'ils sont plusieurs (un dossier dans un autre), le plus profond
const racineDe = (chemin) => RACINES.filter((r) => { const x = path.relative(r, chemin); return x && !x.startsWith("..") && !path.isAbsolute(x); })
  .sort((a, b) => b.length - a.length)[0] || RACINE_FILMS;
const corbeilleDe = (racine) => path.join(racine, ".corbeille-scripts");
const CORBEILLE = corbeilleDe(RACINE_FILMS);
const RM = config.reglageRemplacement(); // lot D3 : { supprimer, seuil, vider, jours }
const JOURS_CORBEILLE = RM.jours;
// Œuvres suivies par le téléchargement automatique (lot D3) : dernier téléchargement de chaque suivi, par empreinte
const SUIVIS = (() => { try { return Object.values(JSON.parse(fs.readFileSync(path.join(BASE, "telechargement-auto.json"), "utf8")).suivis || {}); } catch (e) { return []; } })()
  .filter((s) => s && s.dernier && /^[0-9a-f]{40}$/i.test(String(s.dernier.hash || "")));
const CONFIANCES = new Set(["Plex", "corrigée", "sûre"]); // identification sûre d'un fichier dans la base (comme Réorganiser les séries)
const ETATS_VERIFIES = new Set(["uploading", "stalledUP", "pausedUP", "stoppedUP", "queuedUP", "forcedUP"]); // terminé, rien en cours de vérification
// Une seule œuvre (argument oeuvre=movie|123 ou oeuvre=tv|456), sinon toutes
const OEUVRE = (process.argv.slice(2).map((a) => (String(a).match(/^oeuvre=((?:movie|tv)\|\d+)$/) || [])[1]).find(Boolean)) || null;
// Simulation (lot 4c) : fichiers « mis à la corbeille » pour de faux pendant ce lancement (ils restent en place sur le disque,
// mais le reste du parcours les considère comme partis, comme après un vrai remplacement)
const SIMULATION = process.argv.slice(2).includes("simulation");
const partisSimules = new Set();
const SIM = "[simulation] ";
// Encore là ? (en simulation, un fichier déjà « mis à la corbeille » ne l'est plus)
const present = (c) => fs.existsSync(c) && !(SIMULATION && partisSimules.has(path.resolve(String(c)).normalize("NFC").toLowerCase()));
// Question o/n : en simulation, affichée sans attendre de réponse, avec la réponse supposée
async function demander(texte, supposee = "o") {
  if (!SIMULATION) return rl.question(texte);
  console.log(`${texte}${SIM}${supposee === "oui" ? "« oui » supposé" : `« ${supposee} » supposé`}`);
  return supposee;
}
function versCorbeille(chemin) {
  const racine = racineDe(chemin);
  if (SIMULATION) { // chemin qu'il aurait dans la corbeille ; rien ne bouge
    const relS = path.relative(racine, chemin);
    partisSimules.add(path.resolve(String(chemin)).normalize("NFC").toLowerCase());
    return path.join(corbeilleDe(racine), relS.startsWith("..") ? path.basename(chemin) : relS);
  }
  const rel = path.relative(racine, chemin);
  const dest = path.join(corbeilleDe(racine), rel.startsWith("..") ? path.basename(chemin) : rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const libre = (d) => { let f = d, k = 1; while (fs.existsSync(f)) f = d.replace(/(\.[^./]+)?$/, (m) => ` (${k++})${m}`); return f; };
  const estDossier = (c) => { try { return fs.lstatSync(c).isDirectory(); } catch (e) { return false; } };
  // 16/11/2026 : un dossier dont la corbeille contient déjà le dossier du même nom (ses vidéos y sont parties juste avant) est
  // versé DANS celui-ci, au lieu d'arriver à côté sous le nom « Dossier (1) ». Un fichier du même nom garde la règle « (1) ».
  const verser = (src, d) => {
    for (const x of fs.readdirSync(src)) {
      const a = path.join(src, x), b = path.join(d, x);
      if (estDossier(a) && estDossier(b)) verser(a, b); else fs.renameSync(a, libre(b));
    }
    fs.rmdirSync(src);
  };
  let final = dest;
  if (estDossier(chemin) && estDossier(dest)) verser(chemin, dest);
  else { final = libre(dest); fs.renameSync(chemin, final); } // même partage : déplacement instantané, rien n'est recopié
  // Date de mise en corbeille : c'est elle qui fait attendre 7 jours avant l'effacement définitif. Pour un dossier, la date de
  // chacun de ses fichiers aussi (correction du 15/11/2026) : le vidage regarde les fichiers, qui gardaient leur vieille date.
  const now = new Date();
  const dater = (c) => {
    try { fs.utimesSync(c, now, now); } catch (e) { /* date de mise en corbeille */ }
    let contenu = [];
    try { if (fs.lstatSync(c).isDirectory()) contenu = fs.readdirSync(c); } catch (e) { /* illisible : laissé tel quel */ }
    for (const x of contenu) dater(path.join(c, x));
  };
  dater(final);
  return final;
}
// Suppression définitive (lot D3) : seulement pour un ancien fichier dont le sort est « effacé » (voir sortDe)
function effacer(chemin) {
  if (SIMULATION) { partisSimules.add(path.resolve(String(chemin)).normalize("NFC").toLowerCase()); return; }
  fs.unlinkSync(chemin);
}
// Durée d'une vidéo en minutes (MediaInfo), pour vérifier que l'ancien et le nouveau sont bien le même film
function duree(chemin) {
  try {
    const ms = Number(String(execFileSync(process.env.MEDIAINFO || "mediainfo", ["--Inform=General;%Duration%", chemin], { timeout: 60000 })).trim());
    return ms > 0 ? Math.round(ms / 60000) : null;
  } catch (e) { return null; }
}
const lectures = new Map();
function trouverFichier(chemin) {
  if (SIMULATION && !present(chemin) && fs.existsSync(chemin)) return null; // déjà « mis à la corbeille » dans cette simulation
  if (fs.existsSync(chemin)) return chemin;
  // comparaison sans les accents : « Vaïana », « Vai¨ana » et « Vaiana » sont reconnus comme le même nom
  const memeNom = (x) => String(x).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const morceaux = path.resolve(chemin).split(path.sep);
  let actuel = morceaux[0] || path.sep;
  for (const m of morceaux.slice(1)) {
    const essai = path.join(actuel, m);
    if (fs.existsSync(essai)) { actuel = essai; continue; }
    if (!lectures.has(actuel)) { try { lectures.set(actuel, fs.readdirSync(actuel)); } catch (e) { lectures.set(actuel, []); } }
    const vrai = lectures.get(actuel).find((x) => memeNom(x) === memeNom(m));
    if (!vrai) return null;
    actuel = path.join(actuel, vrai);
  }
  return SIMULATION && !present(actuel) ? null : actuel;
}
// « S02E05 », « 2x05 » -> "2|5" (numéros d'épisode d'un nom de fichier)
function episodeDe(nom) {
  const m = String(nom).match(/S(\d{1,2})[ ._-]?E(\d{1,3})/i) || String(nom).match(/(?:^|[^0-9])(\d{1,2})x(\d{2,3})(?:[^0-9]|$)/i);
  return m ? `${Number(m[1])}|${Number(m[2])}` : null;
}
// Le dossier contient-il encore une vidéo (sous-dossiers compris) ?
function contientVideo(d) {
  let l = [];
  try { l = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return true; } // illisible : on ne touche à rien
  return l.some((x) => (x.isDirectory() ? contientVideo(path.join(d, x.name)) : EXT_VIDEO.test(x.name) && (!SIMULATION || present(path.join(d, x.name)))));
}
const tailleSurDisque = (c) => { try { return fs.statSync(c).size; } catch (e) { return null; } };
// En simulation, la « destination » n'existe pas : la taille est lue à l'ancienne place
const tailleDeplace = (avant, apres) => tailleSurDisque(SIMULATION ? avant : apres);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const go = (o) => (o ? (o / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " Go" : "?");

let cookie = "";
async function api(chemin, params) {
  let url = `${QBIT_URL}/api/v2/${chemin}`;
  if (params) url += "?" + new URLSearchParams(params);
  const rep = await fetch(url, { headers: { Referer: QBIT_URL, ...(cookie ? { Cookie: cookie } : {}) } });
  if (!rep.ok) throw new Error(`qBittorrent ${chemin} : erreur HTTP ${rep.status}`);
  return rep.json();
}

// Requête qui MODIFIE qBittorrent (retrait d'un torrent) : POST, formulaire
async function apiPost(chemin, params) {
  if (SIMULATION) throw new Error(`simulation : ${chemin} non envoyé`); // sécurité : jamais de modification en simulation
  const rep = await fetch(`${QBIT_URL}/api/v2/${chemin}`, { method: "POST", body: new URLSearchParams(params),
    headers: { Referer: QBIT_URL, "Content-Type": "application/x-www-form-urlencoded", ...(cookie ? { Cookie: cookie } : {}) } });
  if (!rep.ok) throw new Error(`qBittorrent ${chemin} : erreur HTTP ${rep.status}`);
}

// Clé TMDB enregistrée (configuration/secrets.json), pour identifier un torrent d'après son nom
const lireCleTmdb = () => config.secrets().tmdbCle || null;

const JOURS_RECENTS = 30; // torrents terminés depuis moins de 30 jours
// Titre et année lus dans un nom de release (« Moana.2.2024.MULTi.1080p... » -> « Moana 2 », 2024)
function titreAnnee(nom) {
  const s = String(nom).replace(/\.(mkv|mp4|avi|m4v|ts)$/i, "").replace(/\[[^\]]*\]/g, " ").replace(/[._()]+/g, " ").replace(/\s+/g, " ").trim();
  const an = s.match(/\b(19[2-9]\d|20[0-4]\d)\b/);
  const m = s.match(/\b(2160p|1080p|720p|576p|480p|multi|vff|vfq|vf2|vfi|truefrench|french|vostfr|bluray|blu ray|web|webrip|web dl|webdl|hdlight|4klight|remux|x264|x265|h264|h265|hevc)\b/i);
  const coupes = [an && an.index, m && m.index].filter((x) => x > 0);
  return { titre: (coupes.length ? s.slice(0, Math.min(...coupes)) : s).replace(/[\s-]+$/, "").trim(), annee: an ? an[1] : null };
}
// Titre d'une série lu dans un nom de release (« The.Bear.S02.MULTi.1080p... » -> « The Bear »)
function titreSerie(nom) {
  const s = String(nom).replace(/\.(mkv|mp4|avi|m4v|ts)$/i, "").replace(/\[[^\]]*\]/g, " ").replace(/[._()]+/g, " ").replace(/\s+/g, " ").trim();
  const m = s.match(/\b(S\d{1,2}(E\d{1,3})?|saison|season|int[ée]grale|integrale|complete|19[2-9]\d|20[0-4]\d|2160p|1080p|720p|multi|vff|vfq|truefrench|french|vostfr|bluray|web|webrip|hdlight|x264|x265|h264|h265|hevc)\b/i);
  return (m && m.index > 0 ? s.slice(0, m.index) : s).replace(/[\s-]+$/, "").trim();
}
const estDans = (chemin, racine) => { const x = path.relative(racine, chemin); return !!x && !x.startsWith("..") && !path.isAbsolute(x); };
const dateFr = (s) => (s > 0 ? new Date(s * 1000).toLocaleDateString("fr-FR") : "?");
// Fiche TMDB d'un film à partir de son titre et de son année : titre français, titre original, année
async function chercherTmdb(cle, titre, annee) {
  try {
    const url = new URL("https://api.themoviedb.org/3/search/movie");
    url.searchParams.set("query", titre); url.searchParams.set("language", "fr-FR");
    if (annee) url.searchParams.set("year", annee);
    const headers = {};
    if (cle.length > 40) headers.Authorization = `Bearer ${cle}`; else url.searchParams.set("api_key", cle);
    const r = await fetch(url, { headers });
    if (!r.ok) return null;
    const res = (await r.json()).results || [];
    const c = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const o = res.find((x) => c(x.title) === c(titre) || c(x.original_title) === c(titre)) || res[0];
    return o ? { id: o.id, titre: o.title, original: o.original_title, annee: (o.release_date || "").slice(0, 4) || null } : null;
  } catch (e) { return null; }
}
// Fiche TMDB d'une série à partir de son titre
async function chercherTmdbSerie(cle, titre) {
  try {
    const url = new URL("https://api.themoviedb.org/3/search/tv");
    url.searchParams.set("query", titre); url.searchParams.set("language", "fr-FR");
    const headers = {};
    if (cle.length > 40) headers.Authorization = `Bearer ${cle}`; else url.searchParams.set("api_key", cle);
    const r = await fetch(url, { headers });
    if (!r.ok) return null;
    const res = (await r.json()).results || [];
    const c = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const o = res.find((x) => c(x.name) === c(titre) || c(x.original_name) === c(titre)) || res[0];
    return o ? { id: o.id, titre: o.name, annee: (o.first_air_date || "").slice(0, 4) || null } : null;
  } catch (e) { return null; }
}

async function main() {
  if (SIMULATION) console.log(`${SIM}SIMULATION : rien ne sera déplacé, retiré de qBittorrent ni effacé. Les questions sont affichées avec la réponse « oui » supposée.\n`);
  if (OEUVRE) console.log(`Une seule œuvre, choisie depuis Ma bibliothèque : TMDB ${OEUVRE.replace("|", " ")} (vidage de la corbeille des scripts non proposé dans ce mode).`);
  else await viderCorbeille();
  cookie = await connexionQbit(rl, QBIT_URL);
  console.log("Lecture des torrents de qBittorrent...");
  const torrents = await api("torrents/info");
  // Toutes les tailles de fichiers utilisées par qBittorrent : un ancien fichier qui en fait partie n'est jamais supprimé
  // Fichiers utilisés par qBittorrent : par leur chemin (même renommés) et par leur taille
  const taillesQbit = new Set();
  const cheminsQbit = new Map(); // chemin local -> nom du torrent
  const videosTorrent = new Map(); // hash -> chemin local de sa plus grosse vidéo (pour la durée)
  const episodesTorrent = new Map(); // hash -> épisodes contenus ("saison|épisode"), pour les packs de saisons
  const torrentsParChemin = new Map(); // chemin local -> hashs des torrents qui utilisent ce fichier
  const fichiersTorrent = new Map(); // hash -> [{ chemin local, vidéo, épisode }]
  const torrentParHash = new Map(torrents.map((t) => [t.hash, t]));
  let k = 0;
  for (const t of torrents) {
    if (++k % 25 === 0) process.stdout.write(`  ${k}/${torrents.length}\r`);
    for (const f of await api("torrents/files", { hash: t.hash })) {
      taillesQbit.add(f.size);
      const ep = EXT_VIDEO.test(f.name) ? episodeDe(path.posix.basename(String(f.name).replace(/\\/g, "/"))) : null;
      if (ep) { if (!episodesTorrent.has(t.hash)) episodesTorrent.set(t.hash, new Set()); episodesTorrent.get(t.hash).add(ep); }
      const local = versLocal(path.posix.join(String(t.save_path || "").replace(/\\/g, "/"), String(f.name).replace(/\\/g, "/")));
      if (local) cheminsQbit.set(cleChemin(local), t.name);
      if (local) {
        if (!torrentsParChemin.has(cleChemin(local))) torrentsParChemin.set(cleChemin(local), new Set());
        torrentsParChemin.get(cleChemin(local)).add(t.hash);
        if (!fichiersTorrent.has(t.hash)) fichiersTorrent.set(t.hash, []);
        fichiersTorrent.get(t.hash).push({ chemin: local, video: EXT_VIDEO.test(f.name), episode: EXT_VIDEO.test(f.name) ? episodeDe(path.posix.basename(String(f.name).replace(/\\/g, "/"))) : null,
          taille: f.size, priorite: f.priority }); // taille et priorité : garde-fou de la suppression définitive (lot D3)
      }
      if (local && EXT_VIDEO.test(f.name) && (!videosTorrent.has(t.hash) || f.size > videosTorrent.get(t.hash).taille)) videosTorrent.set(t.hash, { chemin: local, taille: f.size });
    }
  }
  console.log(`${torrents.length} torrents lus.`.padEnd(40));
  const termines = torrents.filter((t) => t.progress >= 1);

  const cleTmdbNas = lireCleTmdb();

  let journal = [];
  try { journal = JSON.parse(fs.readFileSync(JOURNAL, "utf8")); } catch (e) { /* premier lancement */ }
  const etat = { journal, tous: false, nb: 0, libere: 0, arret: false, nbEfface: 0, libereEfface: 0 };

  // 1. PAR LA BASE DU NAS : chaque film ou pack réellement téléchargé (ces 30 derniers jours, ou ajouté depuis la page
  //    Rechercher quelle que soit la date) est identifié par sa fiche TMDB ; ses anciennes versions sont les fichiers de
  //    la base qui ont la MÊME fiche (et, pour une série, un épisode présent dans le nouveau pack). Le plus récent est gardé.
  await parLaBase(etat);

  fin(etat.journal, etat.nb, etat.libere, etat);

  // Dossier (pas une racine Films / Séries) qui ne contient plus aucune vidéo, sous-dossiers compris : proposer de le supprimer
  async function proposerDossier(dossier, nouveau, e) {
    if (RACINES.some((r) => path.resolve(dossier).toLowerCase() === path.resolve(r).toLowerCase())) return;
    if (!present(dossier) || contientVideo(dossier)) return;
    let reste = [];
    try { reste = fs.readdirSync(dossier); } catch (err) { /* */ }
    if (SIMULATION) reste = reste.filter((x) => present(path.join(dossier, x))); // fichiers « mis à la corbeille » de cette simulation
    const r2 = e.tous ? "o" : (await demander(`  Le dossier ${path.basename(dossier)} ne contient plus de vidéo (${reste.length} autres éléments : NFO, images, sous-titres...). Le supprimer aussi ? (o/n) : `)).trim().toLowerCase();
    if (r2 === "o" || r2 === "oui") {
      const destD = versCorbeille(dossier);
      e.journal.push({ date: new Date().toISOString(), supprime: dossier + "/", deplaceVers: destD, remplacePar: nouveau.name });
      console.log(SIMULATION ? `  ${SIM}Dossier qui irait à la corbeille des scripts.` : "  Dossier mis à la corbeille des scripts.");
    }
  }
  // Retire des torrents de qBittorrent SANS que qBittorrent efface les fichiers (copie du .torrent avant), puis met
  // leurs fichiers à la corbeille des scripts, sauf ceux encore utilisés par un autre torrent (cross-seed)
  async function retirerTorrents(retirables, nouveau, e, dossiers) {
        for (const t of retirables) {
          try {
            // copie du .torrent avant le retrait (pour pouvoir le remettre en partage) : cross-seed/torrents-retires/
            let copie = null;
            if (SIMULATION) copie = path.join(BASE, "torrents-retires", `${String(t.name).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 150)} [${t.hash.slice(0, 8)}].torrent`);
            else try {
              const rep = await fetch(`${QBIT_URL}/api/v2/torrents/export?hash=${t.hash}`, { headers: { Referer: QBIT_URL, ...(cookie ? { Cookie: cookie } : {}) } });
              if (rep.ok) {
                const dossierT = path.join(BASE, "torrents-retires"); fs.mkdirSync(dossierT, { recursive: true });
                copie = path.join(dossierT, `${String(t.name).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 150)} [${t.hash.slice(0, 8)}].torrent`);
                fs.writeFileSync(copie, Buffer.from(await rep.arrayBuffer()));
              }
            } catch (err) { /* copie impossible : le retrait continue, la sauvegarde hebdomadaire peut l'avoir */ }
            if (!SIMULATION) await apiPost("torrents/delete", { hashes: t.hash, deleteFiles: "false" });
            torrentParHash.delete(t.hash);
            let n = 0, enUsage = 0, nEff = 0;
            for (const x of fichiersTorrent.get(t.hash) || []) {
              // fichier encore utilisé par un AUTRE torrent (cross-seed du même fichier) : laissé en place
              const autresT = [...(torrentsParChemin.get(cleChemin(x.chemin)) || [])].filter((h) => h !== t.hash && torrentParHash.has(h));
              if (autresT.length && present(x.chemin)) { enUsage++; continue; }
              if (!present(x.chemin)) continue;
              // lot D3 : vidéo notée sous le seuil, nouveau fichier vérifié : supprimée définitivement
              const so = e.sorts?.get(cleChemin(x.chemin));
              if (x.video && so?.efface) {
                const taille = tailleSurDisque(x.chemin) || 0;
                effacer(x.chemin);
                nEff++; e.nb++; e.libere += taille; e.nbEfface++; e.libereEfface += taille;
                dossiers.add(path.dirname(x.chemin));
                e.journal.push({ date: new Date().toISOString(), supprime: x.chemin, efface: true, note: so.note, seuil: RM.seuil, taille, remplacePar: nouveau.name, torrentRetire: t.name, hash: t.hash, copieTorrent: copie });
                continue;
              }
              const dest = versCorbeille(x.chemin);
              const taille = tailleDeplace(x.chemin, dest) || 0;
              n++; if (x.video) { e.nb++; e.libere += taille; }
              dossiers.add(path.dirname(x.chemin));
              e.journal.push({ date: new Date().toISOString(), supprime: x.chemin, deplaceVers: dest, taille, remplacePar: nouveau.name, torrentRetire: t.name, hash: t.hash, copieTorrent: copie });
            }
            const eff = nEff ? `, ${nEff} supprimé(s) définitivement` : "";
            if (SIMULATION) console.log(`  ${SIM}Serait retiré de qBittorrent : ${t.name} (${n} fichier(s) à la corbeille${eff}${enUsage ? `, ${enUsage} laissé(s) en place car encore utilisé(s) par un autre torrent` : ""}). Copie du .torrent prévue : ${copie}`);
            else console.log(`  Retiré de qBittorrent : ${t.name} (${n} fichier(s) à la corbeille${eff}${enUsage ? `, ${enUsage} laissé(s) en place car encore utilisé(s) par un autre torrent` : ""}).${copie ? ` Copie du .torrent : ${copie}` : " (copie du .torrent impossible)"}`);
          } catch (err) { console.log(`  Échec pour ${t.name} : ${err.message}`); }
        }
  }

  // ---------- 1. Par la base du NAS ----------
  // Renvoie les empreintes des torrents identifiés (fiche TMDB connue).
  async function parLaBase(e) {
    const identifies = new Set();
    let base = null;
    try { base = JSON.parse(fs.readFileSync(path.join(BASE, "base-nas.json"), "utf8")); }
    catch (err) { console.log("\nBase du NAS introuvable (base-nas.json) : étape « par la base » passée. Lance « Mettre à jour la base du NAS »."); return identifies; }
    let ajouts = {};
    try { ajouts = JSON.parse(fs.readFileSync(path.join(BASE, "ajouts-recherche.json"), "utf8")); } catch (err) { /* aucun ajout depuis Rechercher */ }

    // fichiers de la base, rangés par œuvre (« movie|123 », « tv|456 ») ; ceux de la corbeille des scripts sont ignorés
    const parOeuvre = new Map(), ficheParChemin = new Map();
    for (const x of Object.values(base.fichiers || {})) {
      const tm = x.analyse?.tmdb;
      if (!tm?.id || !tm.type || !x.chemin || /[\\/]\.corbeille-scripts([\\/]|$)/.test(x.chemin)) continue;
      const ent = { cle: `${tm.type}|${tm.id}`, chemin: x.chemin, taille: x.taille, tmdb: tm, confiance: x.analyse.confiance || null,
        saison: x.analyse.saison ?? null, episode: x.analyse.episode ?? null, duree: x.analyse.technique?.duree || null,
        vuLe: x.vuLe || null }; // vuLe : première fois que la base a vu ce fichier (date d'arrivée d'une version sans torrent, 28/11/2026)
      if (!parOeuvre.has(ent.cle)) parOeuvre.set(ent.cle, []);
      parOeuvre.get(ent.cle).push(ent);
      ficheParChemin.set(cleChemin(x.chemin), ent);
    }
    const majBase = base.majLe ? new Date(base.majLe).toLocaleString("fr-FR") : "?";

    const fichiersDe = (h) => fichiersTorrent.get(h) || [];
    const videosDe = (h) => fichiersDe(h).filter((x) => x.video);
    const estSerie = (t) => (episodesTorrent.get(t.hash)?.size || 0) > 0;
    const ajoutDe = (t) => ajouts[String(t.hash).toLowerCase()] || (t.infohash_v1 && ajouts[String(t.infohash_v1).toLowerCase()]) || null;
    const depuis = Date.now() - JOURS_RECENTS * 24 * 3600 * 1000;
    const vraimentTelecharge = (t) => (t.downloaded || 0) >= 0.5 * (t.total_size || t.size || 1);
    const infoSeed = (t) => {
      const j = t.seeding_time != null ? Math.floor(t.seeding_time / 86400) : null;
      const bouts = [`terminé le ${dateFr(t.completion_on)}`];
      if (j != null) bouts.push(`partagé depuis ${j} j`);
      if (t.ratio != null) bouts.push(`ratio ${Number(t.ratio).toLocaleString("fr-FR", { maximumFractionDigits: 2 })}`);
      if (t.num_complete >= 0) bouts.push(`${t.num_complete} seeder(s)`);
      return bouts.join(" · ") + (t.num_complete >= 0 && t.num_complete <= 1 ? "  ⚠ tu es peut-être le seul à le partager" : "");
    };

    // 28/11/2026 : date d'ARRIVÉE de l'ancienne version (secondes), pour « plus récent que le nouveau ». Un jumeau (étiquette
    // « jumeau » : la même release d'un autre tracker, pointée sur ton fichier) est « terminé » le jour où il a été vérifié, pas le
    // jour où le fichier est arrivé : il ne compte pas. Date = fin du plus ancien torrent non jumeau de ses vidéos ; s'il n'y a
    // que des jumeaux, date du fichier sur le disque (ou de sa première apparition dans la base, si plus tôt) ; à défaut, la fin
    // du torrent comme avant.
    // (Avant : un jumeau YggReborn ajouté à l'ancien fichier de « Le Drôle de Noël de Scrooge » après le téléchargement de la
    // nouvelle version le faisait passer pour plus récent : rien n'était remplacé.)
    const estJumeau = (o) => String(o?.tags || "").split(",").map((x) => x.trim().toLowerCase()).includes("jumeau");
    function dateVersion(h) {
      let d = Infinity;
      for (const x of videosDe(h)) for (const h2 of torrentsParChemin.get(cleChemin(x.chemin)) || []) {
        const o2 = torrentParHash.get(h2);
        if (o2 && !estJumeau(o2) && Number(o2.completion_on) > 0) d = Math.min(d, Number(o2.completion_on));
      }
      if (d === Infinity) for (const x of videosDe(h)) {
        // date du fichier sur le disque, ou première fois que la base l'a vu si c'est plus tôt (les petits morceaux réécrits par
        // un jumeau avec un NFO en plus changent la date du fichier)
        try { d = Math.min(d, Math.floor(fs.statSync(x.chemin).mtimeMs / 1000)); } catch (e) { /* absent */ }
        const vu = Date.parse(ficheParChemin.get(cleChemin(x.chemin))?.vuLe || "");
        if (vu > 0) d = Math.min(d, Math.floor(vu / 1000));
      }
      return d === Infinity ? Number(torrentParHash.get(h)?.completion_on) || 0 : d;
    }

    // Lot D3 : suivi du téléchargement automatique dont le dernier téléchargement est ce torrent
    const suiviDe = (t) => { const h = [t.hash, t.infohash_v1].filter(Boolean).map((x) => String(x).toLowerCase()); return SUIVIS.find((s) => h.includes(String(s.dernier.hash).toLowerCase())) || null; };
    // Garde-fou de la suppression définitive : le nouveau fichier est-il vérifié ? -> { ok, raison }
    function nouveauVerifie(t, fiche, suivi) {
      if (!(Number(t.progress) >= 1) || Number(t.amount_left || 0) > 0) return { ok: false, raison: "nouveau torrent pas terminé à 100 %" };
      if (!ETATS_VERIFIES.has(t.state)) return { ok: false, raison: `nouveau torrent dans l'état « ${t.state} » de qBittorrent (vérification en cours, fichier manquant ou erreur)` };
      if (fiche.source !== "page Rechercher" || fiche.incertain) return { ok: false, raison: "œuvre du nouveau torrent pas notée par la page Rechercher" };
      if (fiche.cle !== `${suivi.type}|${suivi.id}`) return { ok: false, raison: "le nouveau torrent n'est pas l'œuvre du suivi" };
      if (suivi.type === "tv" && ![...(episodesTorrent.get(t.hash) || [])].some((x) => x.startsWith(`${suivi.saison}|`))) return { ok: false, raison: "saison du suivi absente du nouveau pack" };
      const v0 = videosDe(t.hash)[0], dT = v0 ? config.dossierDe(v0.chemin) : null;
      if (suivi.dossier && dT && path.resolve(dT.windows) !== path.resolve(suivi.dossier)) return { ok: false, raison: "nouveau torrent dans un autre dossier que celui du suivi" };
      const voulus = fichiersDe(t.hash).filter((x) => x.priorite !== 0);
      if (!voulus.some((x) => x.video)) return { ok: false, raison: "aucune vidéo téléchargée dans le nouveau torrent" };
      for (const x of voulus) {
        const tl = tailleSurDisque(x.chemin);
        if (tl !== x.taille) return { ok: false, raison: `fichier du nouveau torrent ${tl == null ? "absent" : "incomplet"} sur le disque (${path.basename(x.chemin)})` };
      }
      return { ok: true };
    }

    // Fiche TMDB du nouveau torrent : 1) notée par la page Rechercher (sûre) ; 2) celle de ses fichiers dans la base
    // (après une mise à jour de la base) ; 3) recherche TMDB d'après son nom (à vérifier : « oui » en entier exigé)
    async function ficheDe(t) {
      const a = ajoutDe(t);
      if (a?.id && a.type) return { cle: `${a.type}|${a.id}`, type: a.type, source: "page Rechercher" };
      const vues = new Set(videosDe(t.hash).map((x) => ficheParChemin.get(cleChemin(x.chemin))?.cle).filter(Boolean));
      if (vues.size === 1) { const c = [...vues][0]; return { cle: c, type: c.split("|")[0], source: "base du NAS" }; }
      if (vues.size > 1) return { erreur: "ses fichiers ont plusieurs fiches TMDB dans la base" };
      if (OEUVRE) return { autre: true }; // une seule œuvre : pas de recherche TMDB d'après le nom (le bouton vient d'un ajout depuis Rechercher)
      if (!cleTmdbNas) return { erreur: "pas noté par la page Rechercher, absent de la base et clé TMDB non enregistrée" };
      if (estSerie(t)) {
        const f = await chercherTmdbSerie(cleTmdbNas, titreSerie(t.name));
        return f ? { cle: `tv|${f.id}`, type: "tv", source: `nom du torrent (« ${f.titre} » sur TMDB)`, incertain: true } : { erreur: "série introuvable sur TMDB d'après son nom" };
      }
      const lu = titreAnnee(t.name);
      const f = lu.titre ? await chercherTmdb(cleTmdbNas, lu.titre, lu.annee) : null;
      return f ? { cle: `movie|${f.id}`, type: "movie", source: `nom du torrent (« ${f.titre} »${f.annee ? ` ${f.annee}` : ""} sur TMDB)`, incertain: true } : { erreur: "film introuvable sur TMDB d'après son nom" };
    }

    // nouveaux : terminés, réellement téléchargés, récents ou ajoutés depuis Rechercher ; du plus récent au plus ancien
    const nouveaux = termines.filter((t) => vraimentTelecharge(t) && videosDe(t.hash).length
      && ((t.completion_on || 0) * 1000 >= depuis || ajoutDe(t)))
      .sort((a, b) => (b.completion_on || 0) - (a.completion_on || 0));
    const pris = new Set(); // torrents déjà rangés comme « ancienne version » d'un plus récent
    const groupes = [], nonIdentifies = [];
    for (const t of nouveaux) {
      if (pris.has(t.hash)) continue;
      const fiche = await ficheDe(t);
      if (OEUVRE && (fiche.autre || fiche.erreur || fiche.cle !== OEUVRE)) continue; // une seule œuvre : les autres sont ignorés
      if (fiche.erreur) { nonIdentifies.push(`${t.name} : ${fiche.erreur}`); continue; }
      identifies.add(t.hash);
      const serie = fiche.type === "tv";
      const fichiersT = new Set(fichiersDe(t.hash).map((x) => cleChemin(x.chemin)));
      const tailleT = videosTorrent.get(t.hash)?.taille;
      const epsT = episodesTorrent.get(t.hash) || new Set();
      const entrees = parOeuvre.get(fiche.cle) || [];
      const tm = entrees[0]?.tmdb;
      const titre = tm ? `${tm.titre}${tm.annee ? ` (${tm.annee})` : ""}${serie ? " — série" : ""}` : t.name;
      const notes = [];
      if (serie && !epsT.size) notes.push("numéros d'épisode du nouveau pack non reconnus : rien proposé");
      // anciennes versions : même fiche, pas un fichier du nouveau torrent, encore sur le disque ;
      // série : seulement les épisodes présents dans le nouveau pack
      // 20/11/2026 (bibliothèque Films4k) : un dossier réglé = une bibliothèque à part. Seules les versions du MÊME dossier que le
      // nouveau torrent sont remplacées (un film en 1080p dans Films et en 4K dans Films4k : chacun garde sa version).
      // Torrent hors des dossiers réglés : comme avant (toutes les versions de la fiche).
      const videoT = videosDe(t.hash)[0];
      const dossierT = videoT ? config.dossierDe(videoT.chemin) : null;
      const anciens = [];
      for (const en of entrees) {
        if (fichiersT.has(cleChemin(en.chemin))) continue;
        // 27/11/2026 : épisodes filtrés AVANT le contrôle du dossier, pour ne plus lister « gardé, dans un autre dossier » des
        // épisodes qui ne sont pas dans le nouveau pack (toutes les saisons d'une série défilaient)
        if (serie) {
          if (en.saison == null || en.episode == null) { notes.push(`gardé, numéro d'épisode inconnu dans la base : ${en.chemin}`); continue; }
          if (!epsT.has(`${en.saison}|${en.episode}`)) continue;
        }
        if (dossierT) {
          const d = config.dossierDe(en.chemin);
          if (d && d.i !== dossierT.i) { notes.push(`gardé, dans un autre dossier (${d.windows}) : ${en.chemin}`); continue; }
        }
        const vrai = trouverFichier(en.chemin);
        if (!vrai) continue; // déjà supprimé ou déplacé depuis la mise à jour de la base
        anciens.push({ ...en, chemin: vrai });
      }
      const horsPartage = [], retirables = new Map(), gardes = new Map();
      for (const a of anciens) {
        const k = cleChemin(a.chemin);
        const hashs = [...(torrentsParChemin.get(k) || [])].filter((h) => torrentParHash.has(h) && h !== t.hash);
        if (!hashs.length) {
          const taille = tailleSurDisque(a.chemin) ?? a.taille;
          // même taille à l'octet près qu'un fichier de qBittorrent : sans doute ce même fichier sous un autre chemin
          if (taillesQbit.has(taille)) { notes.push(`gardé, même taille qu'un fichier de qBittorrent : ${a.chemin}`); continue; }
          horsPartage.push({ ...a, taille });
          continue;
        }
        for (const h of hashs) {
          if (retirables.has(h) || gardes.has(h) || pris.has(h)) continue;
          const o = torrentParHash.get(h);
          // le torrent ne doit contenir QUE d'anciennes versions de cette œuvre
          const ok = videosDe(h).every((x) => {
            const f = ficheParChemin.get(cleChemin(x.chemin));
            if (f && f.cle !== fiche.cle) return false;
            if (!serie) return !!f; // film : chaque vidéo doit être connue de la base, avec la même fiche
            return !!x.episode && epsT.has(x.episode); // série : épisode dans le nouveau pack (fichier connu de la base ou non)
          });
          if (fichiersDe(h).some((x) => fichiersT.has(cleChemin(x.chemin)))) gardes.set(h, { o, raison: "partage un fichier avec le nouveau torrent" });
          else if (dateVersion(h) >= (t.completion_on || 0)) gardes.set(h, { o, raison: "plus récent que le nouveau" });
          else if (tailleT && videosTorrent.get(h)?.taille === tailleT) gardes.set(h, { o, raison: "même vidéo à l'octet près que le nouveau" });
          else if (!ok) gardes.set(h, { o, raison: serie ? "contient des épisodes absents du nouveau pack, ou d'une autre œuvre" : "contient une vidéo inconnue de la base ou d'un autre film" });
          // V3X (28/11/2026) : 48 h de seed exigées ; le torrent et ses fichiers restent, le remplacement se refait après
          else if (V3X.resteSeed(o) > 0 && await V3X.estV3x(o, (x) => api("torrents/trackers", { hash: x }))) gardes.set(h, { o, raison: V3X.texteAttente(o) });
          else retirables.set(h, o);
        }
      }
      for (const h of retirables.keys()) pris.add(h);
      if (horsPartage.length || retirables.size || gardes.size || notes.length) groupes.push({ t, fiche, titre, horsPartage, retirables: [...retirables.values()], gardes: [...gardes.values()], notes });
    }

    const aFaire = groupes.filter((g) => g.horsPartage.length || g.retirables.length);
    if (OEUVRE && !identifies.size) {
      console.log(`\nAucun torrent terminé de cette œuvre parmi ceux téléchargés ces ${JOURS_RECENTS} derniers jours ou ajoutés depuis Rechercher : rien à remplacer.`);
      return identifies;
    }
    console.log(`\nPar la base du NAS (mise à jour le ${majBase}) : ${nouveaux.length} torrent(s) téléchargé(s) récemment ou ajouté(s) depuis Rechercher ; ${identifies.size} identifié(s), ${aFaire.length} avec une ancienne version sur le NAS.`);
    if (nonIdentifies.length) {
      console.log(`${nonIdentifies.length} non identifié(s) (pour les traiter : ajoute-les depuis la page Rechercher, ou mets la base du NAS à jour puis relance) :`);
      for (const x of nonIdentifies) console.log(`  - ${x}`);
    }
    for (const g of groupes.filter((x) => !x.horsPartage.length && !x.retirables.length)) {
      for (const n of g.notes) console.log(`  (${g.titre} : ${n})`);
      for (const { o, raison } of g.gardes) console.log(`  (${g.titre} : torrent gardé, ${raison} : ${o.name})`);
    }
    if (!aFaire.length) return identifies;
    console.log("Le plus récent est gardé. Hors partage : l'ancien fichier va à la corbeille des scripts.");
    console.log("En partage : le torrent est retiré de qBittorrent (copie du .torrent gardée) et ses fichiers vont à la corbeille des scripts.");
    console.log("Retirer un torrent arrête son partage : vérifie qu'aucun n'est encore soumis à un temps de seed minimum (V3X : gardé tout seul tant qu'il n'a pas 48 h de seed).");
    console.log("Réponses : o = oui, n = garder, t = oui pour tous les suivants sans torrent à retirer ni alerte, q = arrêter.\n");

    for (const { t, fiche, titre, horsPartage, retirables, gardes, notes } of aFaire) {
      if (e.arret) return identifies;
      const serie = fiche.type === "tv";
      console.log("─".repeat(70));
      console.log(`${titre}   [TMDB ${fiche.cle.replace("|", " ")} · identifié par : ${fiche.source}]`);
      console.log(`  Nouveau, gardé : ${t.name} · ${go(t.total_size || t.size)} · terminé le ${dateFr(t.completion_on)}`);
      if (serie) {
        const parSaison = new Map();
        for (const x of episodesTorrent.get(t.hash)) { const [s] = x.split("|"); parSaison.set(s, (parSaison.get(s) || 0) + 1); }
        console.log(`  Il contient : ${[...parSaison].map(([s, n]) => `saison ${s} (${n} épisode(s))`).join(", ")}`);
      }
      let alerte = !!fiche.incertain;
      if (fiche.incertain) console.log("  ⚠ Œuvre reconnue seulement d'après le nom du torrent : vérifie que c'est bien la bonne.");
      // durées (films) : l'ancien et le nouveau doivent durer pareil, à 4 min près
      const dNouveau = !serie && videosTorrent.has(t.hash) ? duree(videosTorrent.get(t.hash).chemin) : null;
      const verifDuree = (dAncien) => {
        if (serie) return "";
        const ecart = dAncien && dNouveau ? Math.abs(dAncien - dNouveau) : null;
        if (ecart === null || ecart > 4) alerte = true;
        return ` · ${dAncien ?? "?"} min (nouveau ${dNouveau ?? "?"} min)${ecart === null ? "  ⚠ durée impossible à comparer" : ecart > 4 ? `  ⚠ ${ecart} min d'écart : sans doute PAS le même film (ou une autre version, longue/courte)` : ""}`;
      };
      const parEp = (a, b) => (a.saison ?? 0) - (b.saison ?? 0) || (a.episode ?? 0) - (b.episode ?? 0);
      // ---- Lot D3 : sort de chaque ancien fichier d'une œuvre suivie (suppression définitive sous le seuil, garde-fou) ----
      const suivi = suiviDe(t);
      const sorts = new Map(); // chemin -> { efface, note, raison }
      if (suivi && RM.supprimer) {
        const verif = nouveauVerifie(t, fiche, suivi);
        const notesS = new Map(Object.entries(suivi.dernier.notes || {}).map(([c, n]) => [cleChemin(c), Number(n)]));
        const dureesN = new Map(); // épisode -> durée du nouveau fichier (MediaInfo, une fois)
        const dureeNouvelEp = (ep) => {
          if (!dureesN.has(ep)) { const x = fichiersDe(t.hash).find((y) => y.video && y.episode === ep); dureesN.set(ep, x ? duree(x.chemin) : null); }
          return dureesN.get(ep);
        };
        const juger = (chemin, en) => {
          // note de l'ancien fichier gardée au téléchargement (profil du suivi) ; avant le lot D3 : la meilleure de tes fichiers
          const note = notesS.has(cleChemin(chemin)) ? notesS.get(cleChemin(chemin)) : suivi.dernier.ancienne ?? null;
          if (note == null || !Number.isFinite(note)) return { efface: false, note: null, raison: "note inconnue" };
          if (note >= RM.seuil) return { efface: false, note, raison: `note ${note}` };
          if (!verif.ok) return { efface: false, note, raison: `note ${note}, mais garde-fou : ${verif.raison}` };
          if (!en || !CONFIANCES.has(en.confiance)) return { efface: false, note, raison: `note ${note}, mais garde-fou : ancien fichier pas identifié de façon sûre dans la base` };
          const dA = en.duree || duree(chemin);
          const dN = serie ? (en.saison != null && en.episode != null ? dureeNouvelEp(`${en.saison}|${en.episode}`) : null) : dNouveau;
          if (!dA || !dN) return { efface: false, note, raison: `note ${note}, mais garde-fou : durée impossible à comparer` };
          if (Math.abs(dA - dN) > 4) return { efface: false, note, raison: `note ${note}, mais garde-fou : ${Math.abs(dA - dN)} min d'écart de durée` };
          return { efface: true, note };
        };
        for (const a of horsPartage) sorts.set(cleChemin(a.chemin), juger(a.chemin, a));
        for (const o of retirables) for (const x of videosDe(o.hash)) {
          const en = ficheParChemin.get(cleChemin(x.chemin));
          sorts.set(cleChemin(x.chemin), juger(x.chemin, en));
        }
        console.log(`  Œuvre suivie (profil « ${suivi.profil} ») : un ancien fichier noté sous ${RM.seuil} est supprimé définitivement si le nouveau est vérifié ; sinon corbeille.`);
        console.log(verif.ok ? "  Nouveau fichier vérifié : terminé à 100 %, contrôlé par qBittorrent, fichiers complets sur le disque, œuvre notée par la page Rechercher."
          : `  ⚠ Nouveau fichier pas vérifié (${verif.raison}) : tout va à la corbeille.`);
      }
      e.sorts = sorts;
      const libSort = (chemin) => { const so = sorts.get(cleChemin(chemin)); return !so ? "" : so.efface ? `  → SUPPRIMÉ DÉFINITIVEMENT (note ${so.note}, sous ${RM.seuil})` : `  → corbeille (${so.raison})`; };
      if (horsPartage.length) {
        console.log(`  Hors partage → corbeille des scripts${sorts.size ? " ou suppression définitive" : ""} :`);
        for (const a of horsPartage.sort(parEp)) {
          const ep = serie ? `S${String(a.saison).padStart(2, "0")}E${String(a.episode).padStart(2, "0")} ` : "";
          console.log(`    - ${ep}${a.chemin} · ${go(a.taille)}${verifDuree(a.duree || duree(a.chemin))}${libSort(a.chemin)}`);
        }
      }
      if (retirables.length) {
        console.log(`  En partage → torrent retiré de qBittorrent, fichiers à la corbeille des scripts${sorts.size ? " (vidéos notées sous " + RM.seuil + " : suppression définitive)" : ""} :`);
        for (const o of retirables) {
          const v = videosTorrent.get(o.hash);
          const f = v ? ficheParChemin.get(cleChemin(v.chemin)) : null;
          console.log(`    - ${o.name} · ${go(o.total_size || o.size)} · ${videosDe(o.hash).length} vidéo(s)${serie ? "" : verifDuree((f && f.duree) || (v ? duree(v.chemin) : null))}`);
          console.log(`      ${infoSeed(o)}`);
          if (sorts.size) for (const x of videosDe(o.hash).slice(0, 30)) console.log(`      ${path.basename(x.chemin)}${libSort(x.chemin)}`);
        }
      }
      const effaces = [...sorts.values()].filter((x) => x.efface).length;
      for (const { o, raison } of gardes) console.log(`  (torrent gardé, ${raison} : ${o.name})`);
      for (const n of notes) console.log(`  (${n})`);

      let r;
      // « t » ne vaut jamais pour une suppression définitive (lot D3) : chaque œuvre concernée se confirme
      const question = effaces
        ? `  ${retirables.length ? "Retirer ces torrents, supprimer" : "Supprimer"} définitivement ${effaces} ancien(s) fichier(s) et mettre le reste à la corbeille des scripts ? (o/n/q) : `
        : `  ${retirables.length ? "Retirer ces torrents et mettre" : "Mettre"} ces anciennes versions à la corbeille des scripts ? (o/n${retirables.length ? "" : "/t"}/q) : `;
      if (alerte) r = (await demander("  ⚠ Tape « oui » en entier pour continuer quand même, sinon Entrée : ", "oui")).trim().toLowerCase() === "oui" ? "o" : "n";
      else if (e.tous && !retirables.length && !effaces) r = "o";
      else {
        r = (await demander(question)).trim().toLowerCase();
        if (r === "q") { console.log("Arrêt demandé."); e.arret = true; return identifies; }
        if (r === "t" && !retirables.length && !effaces) { e.tous = true; r = "o"; }
        else if (r === "t") r = "n"; // « t » sans objet ici : rien n'est fait, la question se repose au prochain lancement
      }
      if (r !== "o" && r !== "oui") { console.log("  Gardé(s)."); continue; }
      const dossiers = new Set();
      let nHp = 0, nHpEff = 0;
      for (const a of horsPartage) {
        try {
          const so = sorts.get(cleChemin(a.chemin));
          if (so?.efface) { // lot D3 : supprimé définitivement
            effacer(a.chemin);
            e.nb++; e.libere += a.taille || 0; e.nbEfface++; e.libereEfface += a.taille || 0; nHpEff++; dossiers.add(path.dirname(a.chemin));
            e.journal.push({ date: new Date().toISOString(), supprime: a.chemin, efface: true, note: so.note, seuil: RM.seuil, taille: a.taille, remplacePar: t.name, tmdb: fiche.cle });
            continue;
          }
          const dest = versCorbeille(a.chemin);
          e.nb++; e.libere += a.taille || 0; nHp++; dossiers.add(path.dirname(a.chemin));
          e.journal.push({ date: new Date().toISOString(), supprime: a.chemin, deplaceVers: dest, taille: a.taille, remplacePar: t.name, tmdb: fiche.cle });
        } catch (err) { console.log(`  Échec pour ${a.chemin} : ${err.message}`); }
      }
      if (nHp) console.log(SIMULATION ? `  ${SIM}${nHp} ancien(s) fichier(s) hors partage iraient à la corbeille des scripts.` : `  ${nHp} ancien(s) fichier(s) hors partage mis à la corbeille des scripts.`);
      if (nHpEff) console.log(SIMULATION ? `  ${SIM}${nHpEff} ancien(s) fichier(s) hors partage seraient supprimés définitivement.` : `  ${nHpEff} ancien(s) fichier(s) hors partage supprimé(s) définitivement.`);
      if (retirables.length) await retirerTorrents(retirables, t, e, dossiers);
      for (const d of dossiers) await proposerDossier(d, t, e);
    }
    return identifies;
  }
}

function fin(journal, nb, libere, e = {}) {
  const nEff = e.nbEfface || 0, oEff = e.libereEfface || 0;
  nb -= nEff; libere -= oEff;
  if (SIMULATION) {
    console.log(`\n${SIM}${nb} anciens fichiers iraient à la corbeille des scripts (${libere ? go(libere) : "0 Go"}).`);
    if (nEff) console.log(`${SIM}${nEff} anciens fichiers seraient supprimés définitivement (${go(oEff)} libérés tout de suite).`);
    console.log(`${SIM}Simulation terminée : rien n'a été déplacé, retiré de qBittorrent ni effacé. Pour le faire vraiment : relance sans « Simuler ».`);
    return;
  }
  fs.writeFileSync(JOURNAL, JSON.stringify(journal.slice(-5000), null, 1), "utf8"); // les 5 000 dernières suppressions
  console.log(`\n${nb} anciens fichiers mis à la corbeille des scripts (${libere ? go(libere) : "0 Go"}).`);
  if (nEff) console.log(`${nEff} anciens fichiers supprimés définitivement (${go(oEff)} libérés tout de suite).`);
  if (nb) {
    const corbeilles = RACINES.map(corbeilleDe).filter((c) => fs.existsSync(c));
    console.log(`Ils sont dans ${(corbeilles.length ? corbeilles : RACINES.map(corbeilleDe)).join(" et ")} (la corbeille du dossier où ils étaient) : pour en récupérer un, déplace-le à son ancienne place (chemin identique).`);
    console.log(RM.vider ? `La place est libérée quand ${corbeilles.length > 1 ? "ces corbeilles sont vidées" : "cette corbeille est vidée"} : chaque jour vers 4 h, des fichiers qui y sont depuis plus de ${JOURS_CORBEILLE} jours (réglage de Ma bibliothèque → Suivis → Réglages).`
      : `La place n'est libérée qu'en vidant ${corbeilles.length > 1 ? "ces corbeilles" : "cette corbeille"} : Remplacer le propose au lancement pour les fichiers de plus de ${JOURS_CORBEILLE} jours.`);
  }
  if (nb || nEff) console.log("Plex retirera les anciennes versions à sa prochaine analyse (puis « Vider la corbeille » de la bibliothèque).");
}
// Vider la corbeille des scripts : seulement ce qui y est depuis plus de JOURS_CORBEILLE jours, sur confirmation
async function viderCorbeille() {
  for (const r of RACINES) await viderUneCorbeille(corbeilleDe(r));
}
async function viderUneCorbeille(CORBEILLE) {
  if (!fs.existsSync(CORBEILLE)) return;
  const limite = Date.now() - JOURS_CORBEILLE * 24 * 3600 * 1000;
  const vieux = [];
  const parcourir = (d) => { for (const x of fs.readdirSync(d, { withFileTypes: true })) { const c = path.join(d, x.name); if (x.isDirectory()) parcourir(c); else { const st = fs.statSync(c); vieux.push({ c, taille: st.size, ancien: st.mtimeMs < limite }); } } };
  try { parcourir(CORBEILLE); } catch (e) { return; }
  const aEffacer = vieux.filter((x) => x.ancien);
  const total = vieux.reduce((t, x) => t + x.taille, 0);
  if (!vieux.length) return;
  console.log(`Corbeille des scripts (${RACINES.length > 2 ? path.dirname(CORBEILLE) : path.basename(path.dirname(CORBEILLE))}) : ${vieux.length} fichiers, ${go(total)} ; ${aEffacer.length} y sont depuis plus de ${JOURS_CORBEILLE} jours (${go(aEffacer.reduce((t, x) => t + x.taille, 0))}).`);
  if (!aEffacer.length) return;
  if (RM.vider) console.log(`(Elle est aussi vidée automatiquement chaque jour vers 4 h des fichiers de plus de ${JOURS_CORBEILLE} jours.)`);
  if (SIMULATION) { console.log(`Les effacer définitivement ? (o/n) : ${SIM}question posée au vrai lancement ; rien n'est effacé en simulation.`); return; }
  const r = (await rl.question(`Les effacer définitivement ? (o/n) : `)).trim().toLowerCase();
  if (r !== "o" && r !== "oui") return;
  for (const x of aEffacer) { try { fs.unlinkSync(x.c); } catch (e) { /* */ } }
  // dossiers vides
  const nettoyer = (d) => { for (const x of fs.readdirSync(d, { withFileTypes: true })) if (x.isDirectory()) nettoyer(path.join(d, x.name)); if (d !== CORBEILLE && !fs.readdirSync(d).length) fs.rmdirSync(d); };
  try { nettoyer(CORBEILLE); } catch (e) { /* */ }
  console.log(`${aEffacer.length} fichiers effacés définitivement.\n`);
}

main().catch((e) => { console.log(`\nERREUR : ${e.message}`); process.exitCode = 1; }).finally(() => rl.close()); // code 1 : « terminé avec une erreur » dans l'interface
