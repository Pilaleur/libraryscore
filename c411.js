// c411.js
// Accès direct à l'API de C411, partagé par les scripts de recherche.
//
// Ce que l'API apporte par rapport à Torznab (Prowlarr) :
//   - /api/torrents/by-tmdb (documenté) : les releases d'un film ou d'une série en UNE requête,
//     10 au maximum (30 requêtes par minute) : complété par Torznab quand la liste est pleine ;
//   - /api/torrents/{hash} (non documenté, utilisé par TorrentLinker) : la fiche d'un torrent avec
//     la liste de ses fichiers, sans télécharger le .torrent. Si C411 la refuse, on revient
//     automatiquement au téléchargement du .torrent ;
//   - /api/torrents/{hash}, fiche complète (fiche()) : MediaInfo / NFO de la release, pour la note des versions (page Rechercher) ;
//   - /api?t=... : Torznab, directement sur C411 avec la même clé (pas besoin de Prowlarr).
//
// Rythme : 75 % de chaque limite de C411 (120 requêtes/min par clé partagées avec Torznab ;
//   by-tmdb 30/min ; .torrent ~30/min), voir RYTHME ci-dessous.
//   Si C411 répond 429 (trop de requêtes), on attend puis on réessaie.

const config = require("./config.js");

const C411 = process.env.C411_URL || "https://c411.org";
// Clé : configuration/secrets.json (« c411Cle »), depuis le lot 3c (avant : cle-c411.json)
const FICHIER_CLE = config.FICHIER_SECRETS;

// ---- RYTHME : 75 % de chaque limite de C411 (un quart de marge), modifiable ici ----
const MARGE = Number(process.env.C411_MARGE ?? 0.75);   // part de la limite utilisée
const RYTHME = {
  ecartSecondes: Number(process.env.C411_ECART ?? 60 / (120 * MARGE)),   // 120/min par clé (guide)        -> 0,67 s
  ecartByTmdb: Number(process.env.C411_ECART ?? 60 / (30 * MARGE)),      // by-tmdb : 30/min (guide)       -> 2,7 s
  ecartTorrent: Number(process.env.C411_ECART ?? 60 / (30 * MARGE)),     // .torrent : ~30/min (mesuré)    -> 2,7 s
  maxParHeure: Number(process.env.C411_MAX_HEURE ?? Math.floor(1200 * MARGE)), // ~1 200/heure (mesuré) -> 900
  attente429: 60,                                       // secondes d'attente si C411 répond « trop de requêtes »
  essais429: 5,                                         // au-delà, le script s'arrête (il reprendra au prochain lancement)
};
// ---------------------------------

const attendre = (s) => new Promise((r) => setTimeout(r, s * 1000));
const DELAI_REPONSE = 30000; // ms : attente maximale d'une réponse de C411
let cle = "";
let derniere = 0;
const dernieres = {}; // dernière requête par type (by-tmdb, .torrent)
const historique = []; // horodatage des requêtes de la dernière heure
const compteur = { requetes: 0, fiches: 0, torrents: 0 };

// ---------- Clé API ----------
function lireCle() {
  if (process.env.C411_KEY) return process.env.C411_KEY.trim();
  return String(config.secrets().c411Cle || "").trim();
}
// Demande la clé si besoin, la vérifie par une petite requête, propose de l'enregistrer.
// Script lancé par l'interface (CS_INTERFACE=1) : aucune question (personne ne répond à un lancement automatique, et l'action
// resterait « en cours ») ; la clé se corrige dans Réglages -> Clés TMDB et C411. Renvoie alors false, comme une saisie vide.
const PAR_INTERFACE = process.env.CS_INTERFACE === "1";
async function preparerCle(rl) {
  cle = lireCle();
  if (cle && (await cleValide())) return true;
  if (PAR_INTERFACE) {
    console.log(cle ? "La clé API C411 enregistrée est refusée par C411 : corrige-la dans Réglages -> Clés TMDB et C411 (lien « Réglages » de l'accueil)."
      : "Aucune clé API C411 enregistrée : saisis-la dans Réglages -> Clés TMDB et C411 (lien « Réglages » de l'accueil).");
    cle = "";
    return false;
  }
  if (cle) console.log("La clé C411 enregistrée est refusée par C411.");
  console.log("\nClé API C411 : sur c411.org, ton avatar (en haut à droite) -> Intégrations API -> créer une clé (le droit Torznab/RSS, accordé par défaut, suffit).");
  console.log("(Laisse vide pour arrêter : sans clé, pas de recherche sur C411.)");
  for (let essai = 0; essai < 3; essai++) {
    const saisie = (await rl.question("Clé API C411 : ")).trim();
    if (!saisie) { cle = ""; return false; }
    cle = saisie;
    if (await cleValide()) {
      const r = (await rl.question("Clé acceptée. L'enregistrer pour les prochains lancements ? (o/n) : ")).trim().toLowerCase();
      if (r === "o" || r === "oui") {
        config.enregistrerSecrets({ c411Cle: cle });
        console.log(`Clé enregistrée dans ${FICHIER_CLE} (en clair, lisible seulement par toi).`);
      }
      return true;
    }
    console.log("Clé refusée par C411. Vérifie-la (copie complète, sans espace).");
  }
  cle = "";
  return false;
}
async function cleValide() {
  try { await requete("/api/categories"); return true; }
  catch (e) { if (/HTTP (401|403)/.test(e.message)) return false; throw e; }
}
const disponible = () => !!cle;

// ---------- Requêtes, au rythme choisi ----------
// type : "bytmdb" ou "torrent" pour les limites propres à ces requêtes, sinon limite générale seule
async function patienter(type) {
  const ecartType = type === "bytmdb" ? RYTHME.ecartByTmdb : type === "torrent" ? RYTHME.ecartTorrent : 0;
  for (;;) {
    const maintenant = Date.now();
    while (historique.length && maintenant - historique[0] > 3600 * 1000) historique.shift();
    const attenteEcart = Math.max(
      derniere ? RYTHME.ecartSecondes - (maintenant - derniere) / 1000 : 0,
      type && dernieres[type] ? ecartType - (maintenant - dernieres[type]) / 1000 : 0);
    const attenteHeure = historique.length >= RYTHME.maxParHeure ? (historique[0] + 3600 * 1000 - maintenant) / 1000 + 1 : 0;
    const a = Math.max(attenteEcart, attenteHeure);
    if (a <= 0) break;
    if (attenteHeure > 5) console.log(`  (plafond de ${RYTHME.maxParHeure} requêtes par heure atteint : pause de ${Math.ceil(attenteHeure / 60)} min)`);
    await attendre(a);
  }
  derniere = Date.now();
  if (type) dernieres[type] = derniere;
  historique.push(derniere);
  compteur.requetes++;
}
// chemin : "/api/..." ; renvoie la réponse (fetch) ; gère 429
async function requete(chemin, params, { brut = false, type } = {}) {
  let url = C411 + chemin;
  if (params) url += (url.includes("?") ? "&" : "?") + new URLSearchParams(params);
  for (let essai = 1; ; essai++) {
    await patienter(type);
    // délai maximal (15/11/2026) : sans lui, une connexion qui ne répond plus bloquait le script environ 5 minutes
    const rep = await fetch(url, { headers: { Authorization: `Bearer ${cle}`, Accept: brut ? "*/*" : "application/json" }, signal: AbortSignal.timeout(DELAI_REPONSE) })
      .catch((e) => { throw e.name === "TimeoutError" ? new Error(`C411 ${chemin.split("?")[0]} : pas de réponse en ${DELAI_REPONSE / 1000} s`) : e; });
    if (rep.status === 429 && essai <= RYTHME.essais429) {
      const apres = Number(rep.headers.get("retry-after")) || RYTHME.attente429;
      console.log(`  (C411 demande de ralentir : attente de ${apres} s, essai ${essai}/${RYTHME.essais429})`);
      await attendre(apres);
      continue;
    }
    if (!rep.ok) throw new Error(`C411 ${chemin.split("?")[0]} : erreur HTTP ${rep.status}`);
    return rep;
  }
}

// ---------- Fonctions de l'API ----------
// Releases approuvées d'une œuvre (10 au maximum). type : "movie" ou "tv".
// Renvoie { liste: [{ titre, taille, hash }], complete } (complete = moins de 10 : il n'y en a pas d'autres)
const MAX_BY_TMDB = 10;
async function parTmdb(idTmdb, type) {
  const r = await (await requete("/api/torrents/by-tmdb", { tmdbId: String(idTmdb), tmdbType: type }, { type: "bytmdb" })).json();
  const items = Array.isArray(r) ? r : r?.releases || r?.data || r?.torrents || [];
  const liste = items
    .filter((x) => x && (x.name || x.title) && x.infoHash)
    .map((x) => ({ titre: String(x.name || x.title), taille: Number(x.size) || 0, hash: String(x.infoHash).toLowerCase(), seeders: Number(x.seeders ?? -1),
      resolution: x.resolution || null, codec: x.codec || null, source: x.source || null }));
  const total = Number(r?.count);
  return { liste, complete: liste.length < MAX_BY_TMDB && !(total > liste.length) };
}

// Recherche Torznab directement sur C411 (même clé). params : { t: "movie"|"tvsearch"|"search", tmdbid, season, q... }
// Pages (17/11/2026) : sans « limit », C411 ne renvoie que 25 réponses (t=caps : default="25" max="100"), sans total annoncé.
// Une série avec beaucoup d'épisodes remplissait ces 25 places et ses packs de saison n'arrivaient jamais (Les Anneaux de
// pouvoir : 25 épisodes vus sur 103 releases, dont 23 packs). On demande donc 100 réponses par page, puis la page suivante
// (« offset », vérifié sur C411 le 17/11) tant que la page est pleine, jusqu'à TORZNAB_PAGES pages (500 releases).
// Une page qui n'apporte rien de nouveau arrête la lecture (au cas où C411 ignorerait « offset »).
// Lot vitesse C (24/11/2026, surveillance des nouveautés) : chaque réponse donne aussi sa date (pubDate), ses catégories Torznab
// et, si C411 les fournit, ses identifiants TMDB / IMDb / TVDB ; « debut » : première page lue (0 = la plus récente).
const decodeXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const TORZNAB_PAR_PAGE = 100, TORZNAB_PAGES = Number(process.env.C411_TORZNAB_PAGES || 5);
async function torznab(params, { pages = TORZNAB_PAGES, debut = 0 } = {}) {
  const tous = [], vus = new Set();
  for (let n = debut; n < debut + pages; n++) {
    const { items, bruts } = await torznabPage({ ...params, limit: String(TORZNAB_PAR_PAGE), offset: String(n * TORZNAB_PAR_PAGE) });
    let nouveaux = 0;
    for (const x of items) { const k = x.hash || x.lien || x.titre; if (vus.has(k)) continue; vus.add(k); tous.push(x); nouveaux++; }
    if (bruts < TORZNAB_PAR_PAGE || !nouveaux) break;
  }
  return tous;
}
async function torznabPage(params) {
  const xml = await (await requete("/api", { ...params, apikey: cle }, { brut: true })).text();
  const blocs = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  return { bruts: blocs.length, items: blocs.map((it) => {
    const titre = decodeXml(((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "").trim());
    let taille = Number((it.match(/<size>(\d+)<\/size>/) || [])[1] || 0);
    if (!taille) taille = Number((it.match(/name="size"\s+value="(\d+)"/) || [])[1] || 0);
    if (!taille) taille = Number((it.match(/<enclosure[^>]*length="(\d+)"/) || [])[1] || 0);
    const lien = decodeXml(((it.match(/<enclosure[^>]*url="([^"]+)"/) || [])[1] || (it.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "").trim());
    const hash = ((it.match(/name="infohash"\s+value="([0-9a-fA-F]{40})"/) || [])[1] || (lien.match(/[?&]id=([0-9a-fA-F]{40})/) || [])[1] || "").toLowerCase();
    const seeders = Number((it.match(/name="seeders"\s+value="(\d+)"/) || [])[1] ?? -1);
    // page de la fiche sur C411 (sans la clé API), pour l'ouvrir dans le navigateur
    const page = decodeXml(((it.match(/<comments>([\s\S]*?)<\/comments>/) || [])[1] || (it.match(/<guid[^>]*>(https?:[\s\S]*?)<\/guid>/) || [])[1] || "").trim())
      .replace(/([?&])(apikey|passkey|key)=[^&]*&?/gi, "$1").replace(/[?&]$/, "");
    const date = Date.parse(decodeXml(((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || "").trim())) || null;
    const num = (nom) => Number((it.match(new RegExp(`name="${nom}"\\s+value="(\\d+)"`)) || [])[1]) || null;
    const cats = [...it.matchAll(/name="category"\s+value="(\d+)"/g), ...it.matchAll(/<category>(\d+)<\/category>/g)].map((m) => Number(m[1]));
    return { titre, taille, hash, lien, seeders, page: /^https?:/.test(page) ? page : null,
      date: date ? new Date(date).toISOString() : null, cats: [...new Set(cats)], tmdb: num("tmdbid") || num("tmdb"), imdb: num("imdbid") || num("imdb"), tvdb: num("tvdbid") || num("tvdb") };
  }).filter((x) => x.titre && (x.hash || x.lien)) };
}
// Capacités Torznab (catégories), pour la surveillance des nouveautés : texte XML
async function caps() { return (await requete("/api", { t: "caps", apikey: cle }, { brut: true })).text(); }

// Liste des fichiers d'un torrent sans le télécharger : [{ nom, taille }], ou null si C411 ne donne pas la fiche
// (l'appelant vérifie alors en téléchargeant le .torrent).
//   - 403 / 405 : C411 refuse cette lecture par l'API -> plus aucune fiche demandée pendant ce lancement (comme avant) ;
//   - 404 / 410 : cette fiche-là seulement (torrent retiré de C411 entre la recherche et la lecture de sa fiche) : null pour ce
//     torrent, et les fiches suivantes restent lues. Avant la correction du 15/11/2026, une seule fiche introuvable faisait
//     télécharger tous les .torrent suivants du lancement.
//     Sécurité : si le .torrent d'une fiche « introuvable » se télécharge quand même (telecharger() le remarque), c'est que
//     C411 ne donne plus les fiches par cette adresse ; à la 2e fois, la lecture des fiches est coupée pour ce lancement.
let fichesDisponibles = true;
const fichesIntrouvables = new Set(); // empreintes dont la fiche a répondu 404 / 410 pendant ce lancement
let introuvablesMaisTelecharges = 0;
const SEUIL_FICHES_COUPEES = 2;
const fichesCoupees = () => {
  fichesDisponibles = false;
  console.log("  (C411 ne donne pas la liste des fichiers par l'API : vérification par téléchargement du .torrent)");
};
async function fichiers(hash) {
  if (!fichesDisponibles || !hash) return null;
  try {
    const r = await (await requete(`/api/torrents/${hash}`)).json();
    const item = r?.data && !Array.isArray(r.data) ? r.data : r;
    if (!Array.isArray(item?.files)) { fichesDisponibles = false; return null; }
    compteur.fiches++;
    return item.files
      .filter((f) => Array.isArray(f.path) || typeof f.path === "string")
      .map((f) => ({ nom: Array.isArray(f.path) ? f.path.join("/") : f.path, taille: Number(f.length ?? f.size) || 0 }));
  } catch (e) {
    if (/HTTP (403|405)/.test(e.message)) { fichesCoupees(); return null; }
    if (/HTTP (404|410)/.test(e.message)) {
      fichesIntrouvables.add(String(hash).toLowerCase());
      console.log("  (fiche introuvable sur C411 pour ce torrent, sans doute retiré depuis la recherche : vérification par son .torrent)");
      return null;
    }
    throw e;
  }
}
// Fiche complète d'un torrent (MediaInfo dans metadata.nfoContent, langue C411 dans metadata.options…), au rythme général.
// Erreur « HTTP 404 » si C411 ne connaît pas cette empreinte.
async function fiche(hash) {
  const r = await (await requete(`/api/torrents/${hash}`)).json();
  compteur.fiches++;
  return r?.data && !Array.isArray(r.data) ? r.data : r;
}
// Télécharge le .torrent (compte comme un téléchargement sur C411 : seulement pour ce qui correspond)
async function telecharger(hashOuLien) {
  compteur.torrents++;
  const rep = /^[0-9a-f]{40}$/i.test(hashOuLien)
    ? await requete("/api", { t: "get", id: hashOuLien, apikey: cle }, { brut: true, type: "torrent" })
    : await (async () => { await patienter("torrent"); const r = await fetch(hashOuLien, { signal: AbortSignal.timeout(DELAI_REPONSE) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; })();
  const buf = Buffer.from(await rep.arrayBuffer());
  if (buf[0] !== 0x64) throw new Error("réponse qui n'est pas un .torrent");
  // .torrent obtenu alors que sa fiche était « introuvable » : le torrent existe, c'est la lecture des fiches qui ne répond plus
  if (fichesDisponibles && fichesIntrouvables.has(String(hashOuLien).toLowerCase()) && ++introuvablesMaisTelecharges >= SEUIL_FICHES_COUPEES) fichesCoupees();
  return buf;
}

module.exports = { patienter, preparerCle, disponible, parTmdb, torznab, caps, fichiers, fiche, telecharger, compteur, RYTHME, FICHIER_CLE, lireCle };
