// rangement.js — range automatiquement les SÉRIES ajoutées à qBittorrent dans le dossier Films (par « + qBittorrent » de
// Rechercher, ou à la main), chargé par l'interface (server.js).
//
// Toutes les 30 s : torrents ajoutés depuis la mise en place de ce rangement, encore dans le dossier Films des réglages
// (chemin vu par qBittorrent ; 15/11/2026, point 10 de la revue : avant, le dossier par défaut de qBittorrent, qui sert
// encore s'il n'y a aucun dossier Films) et sans catégorie. Si le nom est celui d'une série (S01, S01E05, Saison 2, INTEGRALE...) :
//   - la série est identifiée sur TMDB (clé enregistrée dans configuration/secrets.json) ;
//   - si elle existe déjà sur le NAS : dans son dossier, à côté de ses saisons (base du NAS, sinon nom du dossier) ;
//   - sinon : Séries/<Titre> (ou Séries/Animés/<Titre> pour un animé, animation d'origine japonaise, seulement si le dossier
//     Séries/Animés existe déjà : 15/11/2026, point 7 de la revue) ;
//   - qBittorrent déplace le torrent lui-même (setLocation) : instantané tant que rien n'est téléchargé.
// Les films ne bougent pas. En cas de doute (nom illisible, série introuvable), rien n'est fait et c'est noté.
// Journal : journaux/rangement.json (300 dernières entrées). Coût : une requête à qBittorrent toutes les 30 s.
// Activé seulement si « Rangement des séries » l'est dans Réglages, étape « Automatismes » (server.js ; désactivé par défaut).
// Plusieurs dossiers Films : tous sont surveillés.
// 22/11/2026 (lot 2) : les torrents ajoutés par le partage sur les autres trackers (partages-auto.json) ne sont jamais déplacés.
// Plusieurs dossiers Séries (15/11/2026, point 2 de la revue) : une série que tu as déjà va dans SON dossier Séries, à côté de ses
// saisons (avant : toujours dans le premier, même si la série était dans un autre) ; une nouvelle série va dans le premier.

const fs = require("fs");
const path = require("path");

const INTERVALLE = 30 * 1000;
const MOTIF_SERIE = /(?:^|[ ._\-[(])(?:S\d{1,2}(?:[ ._-]?E\d{1,3})?|\d{1,2}x\d{2,3}|saison[ ._-]?\d{1,2}|season[ ._-]?\d{1,2}|int[eé]grale|complete)(?=$|[ ._\-\])])/i;
const sansAccent = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const compact = (x) => sansAccent(x).replace(/[^a-z0-9]+/g, "");
const nomDossier = (x) => String(x).replace(/\s*:\s*/g, " - ").replace(/[\\/*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");

function demarrer({ base, env, journal }) {
  const QBIT_URL = env.QB_URL || "http://127.0.0.1:8080";
  // modules communs : dans le dossier du code (lot 4d : il peut être séparé du dossier des données, comme dans Docker)
  const config = require(path.join(__dirname, "..", "config.js"));
  const lesSeries = config.dossiers().map((d, i) => ({ ...d, i })).filter((r) => r.type === "series"); // tous les dossiers Séries
  const series = lesSeries[0]; // le premier : celui des nouvelles séries
  // lot 4d : plus de dossier Séries par défaut (/mnt/series était celui du NUC) ; sans dossier Séries, rien à ranger
  if (!series) { console.log("Rangement automatique des séries : désactivé (aucun dossier Séries dans les réglages)."); return; }
  const ETAT = path.join(base, "rangement-etat.json");
  const J = require(path.join(__dirname, "..", "journaux.js"));
  const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
  const etat = lireJson(ETAT, null) || { depuis: Math.floor(Date.now() / 1000), traites: {} };
  const sauver = () => { try { fs.writeFileSync(ETAT, JSON.stringify(etat), "utf8"); } catch (e) { /* */ } };
  sauver();
  const noter = (texte, details = {}) => {
    const l = J.lireListe("rangement.json");
    l.push({ date: new Date().toISOString(), texte, ...details });
    try { J.ecrireListe("rangement.json", l, 300); } catch (e) { /* */ }
    journal(`Rangement : ${texte}`);
  };

  const DELAI = 30000; // ms : attente maximale d'une réponse de qBittorrent ou de TMDB (15/11/2026)
  let cookie = null;
  async function connexion() {
    const id = config.secrets();
    if (id.qbitUtilisateur === undefined) { cookie = ""; return; }
    const rep = await fetch(`${QBIT_URL}/api/v2/auth/login`, { method: "POST", headers: { Referer: QBIT_URL }, body: new URLSearchParams({ username: id.qbitUtilisateur, password: id.qbitMotDePasse || "" }), signal: AbortSignal.timeout(DELAI) });
    const sc = rep.headers.get("set-cookie");
    cookie = sc ? sc.split(";")[0] : "";
  }
  async function api(chemin, params, post = false) {
    if (cookie === null) await connexion();
    for (let essai = 0; essai < 2; essai++) {
      const url = `${QBIT_URL}/api/v2/${chemin}${!post && params ? "?" + new URLSearchParams(params) : ""}`;
      const rep = await fetch(url, post
        ? { method: "POST", body: new URLSearchParams(params), headers: { Referer: QBIT_URL, "Content-Type": "application/x-www-form-urlencoded", ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(DELAI) }
        : { headers: { Referer: QBIT_URL, ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(DELAI) });
      if (rep.status === 403 && essai === 0) { await connexion(); continue; }
      if (!rep.ok) throw new Error(`qBittorrent ${chemin} : HTTP ${rep.status}`);
      const t = await rep.text();
      try { return JSON.parse(t); } catch (e) { return t; }
    }
  }
  async function tmdb(chemin, params) {
    const cle = config.secrets().tmdbCle;
    if (!cle) throw new Error("clé TMDB non enregistrée");
    const url = new URL(`https://api.themoviedb.org/3${chemin}`);
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
    const headers = {};
    if (cle.length > 40) headers.Authorization = `Bearer ${cle}`; else url.searchParams.set("api_key", cle);
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(DELAI) });
    if (!r.ok) throw new Error(`TMDB HTTP ${r.status}`);
    return r.json();
  }

  // Titre (et année) d'une série lus dans le nom de la release : tout ce qui précède S01 / Saison / INTEGRALE...
  function titreDe(nom) {
    const s = String(nom).replace(/\.(mkv|mp4|avi)$/i, "").replace(/\[[^\]]*\]/g, " ");
    const m = s.match(MOTIF_SERIE);
    if (!m) return null;
    let t = s.slice(0, m.index).replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
    const an = (t.match(/\(?((?:19|20)\d{2})\)?\s*$/) || [])[1] || null;
    if (an) t = t.replace(/\(?(?:19|20)\d{2}\)?\s*$/, "").trim();
    t = t.replace(/[\s-]+$/, "").trim();
    return t.length >= 2 ? { titre: t, annee: an } : null;
  }

  // Dossier existant de la série sur le NAS : base du NAS (fiche TMDB), sinon dossier au nom de la série.
  // -> { racine: le dossier Séries des réglages où elle se trouve, rel: son dossier à l'intérieur } ou null
  function dossierExistant(id, noms) {
    const b = lireJson(path.join(base, "base-nas.json"), null);
    const compte = new Map();
    if (b) for (const e of Object.values(b.fichiers || {})) {
      if (e.racine !== "series" || e.analyse?.tmdb?.id !== id) continue;
      const de = config.dossierEntree(e);
      const racine = de && lesSeries.find((s) => s.i === de.i);
      if (!racine) continue;
      const parts = String(de.rel || "").split("/").filter(Boolean);
      if (parts.length < 2) continue;
      const d = /^anim[eé]s$/i.test(sansAccent(parts[0])) && parts.length >= 3 ? parts.slice(0, 2).join("/") : parts[0];
      const cle = `${racine.i}|${d}`;
      compte.set(cle, { racine, rel: d, n: (compte.get(cle)?.n || 0) + 1 });
    }
    if (compte.size) { const { racine, rel } = [...compte.values()].sort((a, b) => b.n - a.n)[0]; return { racine, rel }; }
    const cles = noms.map(compact).filter((x) => x.length >= 3);
    for (const racine of lesSeries) for (const sous of ["", "Animés"]) {
      let l = [];
      try { l = fs.readdirSync(path.join(racine.windows, sous), { withFileTypes: true }); } catch (e) { continue; }
      const t = l.find((x) => x.isDirectory() && cles.includes(compact(x.name.replace(/\(?(?:19|20)\d{2}\)?/g, ""))));
      if (t) return { racine, rel: sous ? `${sous}/${t.name}` : t.name };
    }
    return null;
  }

  // Dossier de départ : le dossier Films des réglages, le même que « + qBittorrent » de Rechercher (config.dossierFilms) ;
  // sans dossier Films : le dossier par défaut de qBittorrent, demandé au premier tour
  const sansBarre = (x) => String(x || "").replace(/\/+$/, "");
  const films = config.dossiers().filter((d) => d.type === "films").map((d) => sansBarre(d.conteneur));
  if (!films.length && config.dossierFilms()) films.push(sansBarre(config.dossierFilms().conteneur)); // ancien dossier sans type
  let enCours = false, departs = films.length ? new Set(films) : null, alerte = false;
  async function tour() {
    if (enCours) return;
    enCours = true;
    try {
      if (departs === null) departs = new Set([sansBarre((await api("app/preferences")).save_path || "/films")]);
      const torrents = await api("torrents/info", { sort: "added_on", reverse: "true", limit: "50" });
      alerte = false;
      // 22/11/2026 (lot 2) : la même release d'un autre tracker, ajoutée par le partage (partages-auto.js), pointe sur les fichiers
      // d'une autre version : jamais déplacée (le déplacer emporterait les fichiers que l'autre torrent utilise)
      const jumeaux = new Set(Object.values(lireJson(path.join(base, "partages-auto.json"), {})?.entrees || {}).flatMap((e) => (e.jumeaux || []).flatMap((x) => [x.hash, x.qh].filter(Boolean))));
      for (const t of torrents) {
        if ((t.added_on || 0) < etat.depuis || etat.traites[t.hash]) continue;
        // 25/11/2026 : aussi les jumeaux de la bibliothèque (jumeaux-bibliotheque.js), reconnus à leur étiquette « jumeau »
        if (jumeaux.has(String(t.hash).toLowerCase()) || String(t.tags || "").split(",").map((x) => x.trim()).includes("jumeau")) { etat.traites[t.hash] = "jumeau"; continue; }
        if (!departs.has(sansBarre(t.save_path)) || t.category) { etat.traites[t.hash] = "ignore"; continue; }
        const lu = titreDe(t.name);
        if (!lu) { etat.traites[t.hash] = "film"; continue; } // film : reste dans Films
        etat.traites[t.hash] = "en-cours";
        try {
          const r = await tmdb("/search/tv", { query: lu.titre, language: "fr-FR", ...(lu.annee ? { first_air_date_year: lu.annee } : {}) });
          const res = r.results || [];
          const c = compact(lu.titre);
          const fiche = res.find((x) => compact(x.name) === c || compact(x.original_name) === c) || (res.length === 1 ? res[0] : null);
          if (!fiche) { etat.traites[t.hash] = "introuvable"; noter(`« ${t.name} » : série « ${lu.titre} » introuvable sur TMDB, laissé dans Films (à déplacer à la main).`, { hash: t.hash }); continue; }
          const anime = (fiche.genre_ids || []).includes(16) && (fiche.original_language === "ja" || (fiche.origin_country || []).includes("JP"));
          const existant = dossierExistant(fiche.id, [fiche.name, fiche.original_name, lu.titre]);
          const cible = existant ? existant.racine : series; // le dossier Séries de la série ; nouvelle série : le premier
          const avecAnimes = !existant && anime && (() => { try { return fs.statSync(path.join(series.windows, "Animés")).isDirectory(); } catch (e) { return false; } })();
          const rel = existant ? existant.rel : avecAnimes ? `Animés/${nomDossier(fiche.name)}` : nomDossier(fiche.name);
          // Séries/<Titre>/Saison N : le dossier d'un pack d'UNE saison est renommé « Saison N » par qBittorrent ;
          // un épisode seul va dans Saison N ; une intégrale / plusieurs saisons garde son dossier dans Séries/<Titre>
          const fichiers = await api("torrents/files", { hash: t.hash });
          if (!Array.isArray(fichiers) || !fichiers.length) { delete etat.traites[t.hash]; continue; } // métadonnées pas encore reçues : au prochain tour
          const noms = fichiers.map((f) => String(f.name).replace(/\\/g, "/"));
          const racine = noms.every((n) => n.includes("/")) && new Set(noms.map((n) => n.split("/")[0])).size === 1 ? noms[0].split("/")[0] : null;
          const saisons = new Set();
          for (const n of [t.name, ...noms.filter((x) => /\.(mkv|mp4|avi|m4v|ts)$/i.test(x))]) {
            for (const m of String(n).matchAll(/(?:^|[^a-z0-9])(?:s|saison[ ._-]?|season[ ._-]?)(\d{1,2})(?=e\d|[^0-9]|$)/gi)) saisons.add(Number(m[1]));
          }
          const integrale = /int[eé]grale|complete/i.test(t.name) || /S\d{1,2}[ ._-]*-?[ ._-]*S\d{1,2}/i.test(t.name);
          const uneSaison = saisons.size === 1 && !integrale ? [...saisons][0] : null;
          const nomSaison = uneSaison === 0 ? "Specials" : uneSaison != null ? `Saison ${uneSaison}` : null;
          const dossierSerie = path.join(cible.windows, ...rel.split("/"));
          let destination = `${sansBarre(cible.conteneur)}/${rel}`, renommer = null, detail = "";
          if (nomSaison && racine) {
            if (fs.existsSync(path.join(dossierSerie, nomSaison))) detail = ` (« ${nomSaison} » existe déjà : dossier du torrent gardé tel quel)`;
            else renommer = nomSaison;
          } else if (nomSaison) destination = `${destination}/${nomSaison}`;
          if (renommer) await api("torrents/renameFolder", { hash: t.hash, oldPath: racine, newPath: renommer }, true);
          await api("torrents/setLocation", { hashes: t.hash, location: destination }, true);
          const final = renommer ? `${rel}/${renommer}` : nomSaison && !racine ? `${rel}/${nomSaison}` : rel;
          etat.traites[t.hash] = "range";
          noter(`« ${t.name} » → ${lesSeries.length > 1 ? sansBarre(cible.windows) : "Séries"}/${final}${existant ? " (à côté de ses saisons)" : avecAnimes ? " (animé, nouvelle série)" : " (nouvelle série)"}${detail}.`, { hash: t.hash, tmdb: fiche.id, destination, renomme: renommer ? { de: racine, en: renommer } : null });
        } catch (e) {
          etat.traites[t.hash] = "erreur";
          noter(`« ${t.name} » : rangement impossible (${e.message}), laissé dans Films.`, { hash: t.hash });
        }
      }
      // mémoire des torrents déjà vus : on oublie ceux qui ne sont plus dans les 50 derniers ajouts
      const vus = new Set(torrents.map((t) => t.hash));
      if (Object.keys(etat.traites).length > 500) for (const h of Object.keys(etat.traites)) if (!vus.has(h)) delete etat.traites[h];
      sauver();
    } catch (e) {
      if (!alerte) journal(`Rangement : qBittorrent injoignable (${e.message}), nouvel essai dans 30 s.`);
      alerte = true; cookie = null;
    } finally { enCours = false; }
  }
  setTimeout(tour, 5000);
  setInterval(tour, INTERVALLE);
}

module.exports = { demarrer };
