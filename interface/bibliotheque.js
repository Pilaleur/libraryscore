// bibliotheque.js — page « Ma bibliothèque » du projet Cross-seed (chargé par server.js).
//
// Nouvelle notation (note v2, depuis le 08/11/2026) : le serveur envoie les FAITS de chaque film (fichier par fichier) et de chaque
// saison (ses épisodes regroupés), tirés de base-nas.json par faitsBase (recherche-c411.js, la même fonction que « ta version » sur
// la page Rechercher) ; la page calcule note vidéo, note audio et note globale avec le profil choisi (note.js → v2, profil commun
// avec la page Rechercher) et range chaque ligne : qualité insuffisante, trop lourd, à garder, non noté.
//
// Format de l'image (option A, 08/11/2026) : celui déduit des versions C411 quand l'œuvre a déjà été cherchée sur la page Rechercher
// (versions de recherche-c411-cache.json + faits de fiches-c411.json, gardé ensuite dans formats-oeuvres.json), sinon celui du fichier.
//
// TMDB : une requête par œuvre, une seule fois, pour savoir si c'est de l'animation (la note en dépend) et, pour une série,
// combien d'épisodes compte chaque saison. Réponses gardées dans bibliotheque-tmdb.json (séries revues tous les 30 jours).
// Les œuvres manquantes sont demandées en arrière-plan, une à la fois (environ 10 par seconde) ; la page se met à jour seule.
//
// Lot 3d (10/11/2026) : Rechercher et Remplacer accessibles depuis la page :
//   - films : versions C411 déjà lues par la page Rechercher (recherche-c411-cache.json + fiches-c411.json), la page en tire
//     « C411 : meilleure version de ton profil » ; aucune requête à C411 ;
//   - nouvelle version prête : torrent ajouté depuis Rechercher (ajouts-recherche.json), terminé et vraiment téléchargé dans
//     qBittorrent, rattaché aux lignes de la même œuvre (série : saisons lues dans le nom) qui n'en font pas partie ;
//     la page propose alors « Remplacer l'ancienne » (action Remplacer limitée à cette œuvre) ;
//   - fichiers déjà mis à la corbeille par Remplacer depuis la dernière mise à jour de la base : retirés de la liste.
//
// Un profil par dossier (20/11/2026, bibliothèque Films4k) : chaque dossier réglé (Réglages → Dossiers) est une bibliothèque à part.
//   - chaque ligne porte « dossier » (chemin du dossier réglé vu par l'outil) ; la réponse donne la liste « dossiers »
//     ({ cle, nom, type }, dans l'ordre des réglages ; nom = dernier morceau du chemin, première lettre en majuscule) ;
//   - « N fichiers de ce film » ne compte que les fichiers du même dossier (un film en 1080p dans Films et en 4K dans Films4k
//     n'est pas un doublon) ;
//   - une nouvelle version prête n'est rattachée qu'aux lignes du dossier où elle a été téléchargée (comme Remplacer).
//
// Adresses : /libraryscore/bibliotheque (la page ; avant le 18/11/2026 : /cross-seed/bibliotheque, redirigée par server.js), /api/bibliotheque (les lignes et leurs faits),
//            /api/bibliotheque/remplacements (nouvelles versions prêtes ; la page la redemande toutes les 30 s)
// Coût : base-nas.json relue seulement quand elle change (1 à 2 s, quelques Mo de mémoire) ; formats recalculés quand le cache
// de la page Rechercher change (lecture de deux fichiers de quelques Mo) ; aucune requête au NAS ni à C411.
// Remplacements : une requête à qBittorrent limitée aux torrents ajoutés depuis Rechercher (quelques Ko), au plus toutes les 15 s,
// seulement quand la page est ouverte.

const fs = require("fs");
const path = require("path");
const { faitsBase, estNomSerie } = require("./recherche-c411.js");
const { v2: V2 } = require("./note.js");
const config = require(path.join(__dirname, "..", "config.js"));
// nom affiché d'un dossier réglé : « /mnt/films4k » -> « Films4k »
const nomDossier = (d) => { const n = String(d.windows || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || String(d.windows || "?"); return n.charAt(0).toUpperCase() + n.slice(1); };
const listeDossiers = () => config.dossiers().map((d) => ({ cle: d.windows, nom: nomDossier(d), type: d.type || null }));

const REVOIR_SERIE = 30 * 24 * 3600 * 1000;   // nombre d'épisodes d'une série : revu tous les 30 jours (séries en cours)
const REESSAYER = 7 * 24 * 3600 * 1000;       // œuvre que TMDB n'a pas trouvée : retentée au bout de 7 jours
const PAUSE_TMDB = 100;                       // ms entre deux requêtes TMDB (TMDB tolère bien plus)

const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
const arrondi = (x, n = 1) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** n) / 10 ** n);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function creer({ base, journal = () => {}, qbit = null }) {
  const FICHIER_BASE = path.join(base, "base-nas.json");
  const FICHIER_TMDB = path.join(base, "bibliotheque-tmdb.json");
  const TMDB_URL = process.env.TMDB_URL || "https://api.themoviedb.org/3";
  let infos = lireJson(FICHIER_TMDB, {});      // "movie|123" -> { anim, vo (langue originale, lot VOSTFR), saisons: { "1": 22 }, date, erreur }
  let versionInfos = 0;                         // change quand infos change (le calcul est alors refait)
  let remplissage = null;                       // { faits, total } pendant les requêtes TMDB en arrière-plan
  let calcul = { mtime: 0, version: -1, formats: null, c411: null, retires: null, donnees: null, chemins: new Map() };

  const sauverInfos = () => { try { fs.writeFileSync(FICHIER_TMDB + ".tmp", JSON.stringify(infos), "utf8"); fs.renameSync(FICHIER_TMDB + ".tmp", FICHIER_TMDB); } catch (e) { /* */ } };
  const aJour = (k) => {
    const i = infos[k];
    if (!i) return false;
    const age = Date.now() - Date.parse(i.date || 0);
    if (i.erreur) return age < REESSAYER;
    if (i.vo === undefined) return false; // demandée avant le lot VOSTFR : sans la langue originale, redemandée une fois
    return !k.startsWith("tv|") || age < REVOIR_SERIE;
  };

  // ---------- TMDB : animation ? épisodes par saison ? ----------
  async function demander(k) {
    const cle = require(path.join(__dirname, "..", "config.js")).secrets().tmdbCle;
    if (!cle) throw new Error("clé TMDB non enregistrée (configuration/secrets.json)");
    const [type, num] = k.split("|");
    const url = new URL(`${TMDB_URL}/${type === "tv" ? "tv" : "movie"}/${num}`);
    url.searchParams.set("language", "fr-FR");
    const headers = {};
    if (cle.length > 40) headers.Authorization = `Bearer ${cle}`; else url.searchParams.set("api_key", cle);
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
    if (r.status === 404) return { erreur: true, date: new Date().toISOString() };
    if (!r.ok) throw new Error(`TMDB : erreur HTTP ${r.status}`);
    const d = await r.json();
    const o = { anim: (d.genres || []).some((g) => g.id === 16), vo: d.original_language || null, date: new Date().toISOString() };
    if (type === "tv") o.saisons = Object.fromEntries((d.seasons || []).map((s) => [s.season_number, s.episode_count]));
    return o;
  }
  async function remplir(cles) {
    remplissage = { faits: 0, total: cles.length };
    let echecs = 0;
    for (const k of cles) {
      try { infos[k] = await demander(k); echecs = 0; }
      catch (e) {
        if (++echecs >= 5) { journal(`Ma bibliothèque : TMDB ne répond pas (${e.message}), arrêt ; nouvel essai à la prochaine ouverture de la page.`); break; }
      }
      remplissage.faits++;
      if (remplissage.faits % 25 === 0) { sauverInfos(); versionInfos++; }
      await pause(PAUSE_TMDB);
    }
    sauverInfos(); versionInfos++;
    remplissage = null;
  }

  // ---------- Format de l'image de chaque œuvre, d'après les versions C411 déjà lues par la page Rechercher (option A) ----------
  const FICHIER_FORMATS = path.join(base, "formats-oeuvres.json");
  let formats = { cle: "", donnees: lireJson(FICHIER_FORMATS, {}) }; // "movie|123" -> 2.4
  function formatsOeuvres() {
    const mt = (f) => { try { return fs.statSync(path.join(base, f)).mtimeMs; } catch (e) { return 0; } };
    const cle = `${mt("recherche-c411-cache.json")}|${mt("fiches-c411.json")}`;
    if (cle === formats.cle) return formats.donnees;
    const cache = lireJson(path.join(base, "recherche-c411-cache.json"), {});
    const fiches = lireJson(path.join(base, "fiches-c411.json"), {}).faits || {};
    const d = { ...formats.donnees };
    let change = false;
    for (const [k, e] of Object.entries(cache)) {
      if (!/^(movie|tv)\|\d+$/.test(k)) continue;
      const faits = (e.liste || []).filter((v) => !k.startsWith("movie|") || !estNomSerie(v.titre)).map((v) => fiches[String(v.hash || "").toLowerCase()]?.f).filter(Boolean);
      if (!faits.length) continue;
      const a = Math.round(V2.aspectOeuvre(faits) * 1000) / 1000;
      if (Math.abs(a - 16 / 9) > 0.005 && d[k] !== a) { d[k] = a; change = true; } // film large, ou étroit (4:3…) depuis le 12/11/2026
      // 18/11/2026 : format redevenu 16:9 (versions d'une autre œuvre retirées du cache par Rechercher, ex. films sous une série) : on l'oublie
      else if (Math.abs(a - 16 / 9) <= 0.005 && k in d) { delete d[k]; change = true; }
    }
    if (change) { try { fs.writeFileSync(FICHIER_FORMATS + ".tmp", JSON.stringify(d), "utf8"); fs.renameSync(FICHIER_FORMATS + ".tmp", FICHIER_FORMATS); } catch (e) { /* */ } }
    formats = { cle, donnees: d };
    return d;
  }

  // ---------- Lot 3d : versions C411 des films déjà lues par la page Rechercher ----------
  // "movie|123" -> { date, versions: [{ nom, taille, seeders, f }] } (seulement les versions dont la fiche a été lue)
  let c411 = { cle: "", donnees: {} };
  function versionsC411() {
    const mt = (f) => { try { return fs.statSync(path.join(base, f)).mtimeMs; } catch (e) { return 0; } };
    const cle = `${mt("recherche-c411-cache.json")}|${mt("fiches-c411.json")}`;
    if (cle === c411.cle) return c411.donnees;
    const cache = lireJson(path.join(base, "recherche-c411-cache.json"), {});
    const fiches = lireJson(path.join(base, "fiches-c411.json"), {}).faits || {};
    const d = {};
    for (const [k, e] of Object.entries(cache)) {
      if (!/^movie\|\d+$/.test(k)) continue;
      // versions d'une série rangée sous le même numéro (cache d'avant le 18/11/2026 : Rechercher les retire en relisant l'œuvre)
      const versions = (e.liste || []).filter((v) => !estNomSerie(v.titre)).map((v) => ({ nom: v.titre, taille: v.taille, seeders: v.seeders, f: fiches[String(v.hash || "").toLowerCase()]?.f }))
        .filter((v) => v.f && v.f.duree > 0 && v.taille > 0)
        .map((v) => ({ ...v, f: { ...v.f, pistes: (v.f.pistes || []).map(({ titre, ...p }) => p) } })); // titres des pistes : inutiles ici
      if (versions.length) d[k] = { date: e.date, versions };
    }
    c411 = { cle, donnees: d };
    return d;
  }
  // Fichiers mis à la corbeille des scripts par Remplacer APRÈS la dernière mise à jour de la base : encore dans la base, plus sur le NAS
  // Lot D4 (24/11/2026) : aussi les films déplacés ou mis à la corbeille par le rangement des 4K HDR (journaux/rangement-4k.json)
  const FICHIER_REMPLACEMENTS = require(path.join(__dirname, "..", "journaux.js")).chemin("remplacements.json");
  const FICHIER_RANGEMENT = require(path.join(__dirname, "..", "journaux.js")).chemin("rangement-4k.json");
  let retires = { cle: "", donnees: new Set() };
  function fichiersRetires(majLe) {
    const mt = (f) => { try { return fs.statSync(f).mtimeMs; } catch (e) { return 0; } };
    const cle = `${mt(FICHIER_REMPLACEMENTS)}|${mt(FICHIER_RANGEMENT)}|${majLe}`;
    if (cle === retires.cle) return retires.donnees;
    const depuis = Date.parse(majLe || 0) || 0;
    const d = new Set();
    for (const x of [...lireJson(FICHIER_REMPLACEMENTS, []), ...lireJson(FICHIER_RANGEMENT, [])]) if (x?.supprime && Date.parse(x.date) > depuis) d.add(String(x.supprime).replace(/[\\/]+$/, ""));
    retires = { cle, donnees: d };
    return d;
  }

  // ---------- Une ligne : un film (un fichier) ou une saison (ses épisodes) ----------
  function mesurer(fichiers, vo = null) {
    const T = (e) => e.analyse?.technique || {};
    const majoritaire = (fn) => { const c = new Map(); for (const e of fichiers) { const v = fn(e); if (v != null && v !== "") c.set(v, (c.get(v) || 0) + 1); } return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; };
    const melange = (fn) => new Set(fichiers.map(fn).filter((v) => v != null && v !== "")).size > 1;
    const avec = fichiers.filter((e) => T(e).duree > 0);
    return {
      taille: fichiers.reduce((t, e) => t + (e.taille || 0), 0),
      tailleNotee: avec.reduce((t, e) => t + (e.taille || 0), 0), // taille des fichiers de durée connue (celle qui est notée)
      duree: avec.reduce((t, e) => t + T(e).duree, 0) || null,
      source: majoritaire((e) => T(e).source),
      melange: ["res", "codec", "source"].filter((k) => melange((e) => T(e)[k])),
      partage: fichiers.filter((e) => e.qbit).length, nb: fichiers.length,
      faits: faitsBase(fichiers, { vo }), // vo : langue originale TMDB (« VO requise », lot VOSTFR)
      avi: fichiers.some((e) => /\.avi$/i.test(e.nom || e.chemin || "")),
      hashes: [...new Set(fichiers.map((e) => e.qbit?.hash).filter(Boolean).map((h) => String(h).toLowerCase()))], // torrents de ces fichiers
    };
  }

  function calculer() {
    let st; try { st = fs.statSync(FICHIER_BASE); } catch (e) { return null; }
    const fmt = formatsOeuvres(), vc = versionsC411();
    const ret = fichiersRetires(calcul.majLe);
    if (st.mtimeMs === calcul.mtime && versionInfos === calcul.version && fmt === calcul.formats && vc === calcul.c411 && ret === calcul.retires) return calcul.donnees;
    const b = lireJson(FICHIER_BASE, null);
    if (!b) return calcul.donnees;
    const retiresBase = fichiersRetires(b.majLe);
    const dansCorbeille = (c) => { // le fichier, ou un de ses dossiers, est parti à la corbeille des scripts
      for (let x = String(c || ""); x && x !== path.dirname(x); x = path.dirname(x)) if (retiresBase.has(x)) return true;
      return false;
    };
    const films = new Map(), saisons = new Map(), oeuvres = new Set();
    for (const e of Object.values(b.fichiers || {})) {
      if (retiresBase.size && dansCorbeille(e.chemin)) continue;
      const tm = e.analyse?.tmdb;
      const type = tm?.type || (e.racine === "series" ? "tv" : "movie");
      if (tm?.id) oeuvres.add(`${type}|${tm.id}`);
      if (type === "movie") { films.set(e.chemin, [e]); continue; }
      const s = e.analyse?.saison;
      const k = `${tm?.id ? "tv|" + tm.id : "dossier|" + path.dirname(e.rel || e.chemin || "")}|${s ?? "?"}`;
      if (!saisons.has(k)) saisons.set(k, []);
      saisons.get(k).push(e);
    }
    const dossierDe = (e) => config.dossierEntree(e)?.windows || null;
    const parFilm = new Map(); // « id|dossier » -> nombre de fichiers (doublons comptés dossier par dossier)
    for (const [, [e]] of films) { const id = e.analyse?.tmdb?.id; if (id) { const k = `${id}|${dossierDe(e)}`; parFilm.set(k, (parFilm.get(k) || 0) + 1); } }
    const lignes = [];
    const chemins = new Map(); // clé de ligne -> chemins de ses fichiers (vus par l'outil), pour « Nouvelle version prête » ; pas envoyé à la page
    const ajouter = (type, fichiers, cle) => {
      chemins.set(cle, fichiers.map((e) => e.chemin).filter(Boolean));
      const e = fichiers[0], tm = e.analyse?.tmdb;
      const info = tm?.id ? infos[`${type}|${tm.id}`] : null;
      const m = mesurer(fichiers, info?.vo || null);
      const s = type === "tv" ? e.analyse?.saison ?? null : null;
      const nomSansExt = String(e.nom || path.basename(e.chemin || "")).replace(/\.[a-z0-9]{2,4}$/i, "");
      const dossier = dossierDe(e);
      const l = {
        cle, type, tmdb: tm?.id || null, identifie: !!tm?.id, dossier,
        titre: tm?.titre || (type === "tv" ? path.basename(path.dirname(e.rel || e.chemin || "")) : nomSansExt), annee: tm?.annee || null,
        saison: s, attendus: type === "tv" && s != null ? info?.saisons?.[s] ?? null : null,
        chemin: type === "tv" ? path.dirname(e.rel || e.chemin || "") : e.rel || e.chemin,
        anim: !!info?.anim, animInconnue: !!tm?.id && !info, vo: info?.vo || null,
        ...m,
        aspectC411: tm?.id ? fmt[`${type}|${tm.id}`] || null : null,
        doublons: type === "movie" && tm?.id ? parFilm.get(`${tm.id}|${dossier}`) || 1 : 1,
        c411: type === "movie" && tm?.id ? vc[`movie|${tm.id}`] || null : null,
      };
      lignes.push(l);
    };
    for (const [c, l] of films) ajouter("movie", l, c);
    for (const [c, l] of saisons) ajouter("tv", l, c);
    // œuvres à demander à TMDB (en arrière-plan, sans faire attendre la page)
    const manquantes = [...oeuvres].filter((k) => !aJour(k));
    if (manquantes.length && !remplissage) remplir(manquantes).catch(() => { remplissage = null; });
    calcul = { mtime: st.mtimeMs, version: versionInfos, formats: fmt, c411: vc, retires: retiresBase, majLe: b.majLe || null, chemins, donnees: { majLe: b.majLe || null, lignes } };
    return calcul.donnees;
  }

  // ---------- Lot 3d : nouvelles versions prêtes (pour « Remplacer l'ancienne ») ----------
  // Torrents ajoutés depuis la page Rechercher (ajouts-recherche.json : empreinte -> fiche TMDB), terminés et vraiment téléchargés
  // (comme Remplacer : au moins la moitié reçue, sinon c'est un cross-seed de ton propre fichier). Rattachés aux lignes de la
  // même œuvre dont les fichiers n'en font pas partie. Série : saisons du pack d'après la base du NAS (saison de ses propres
  // fichiers, une fois la base mise à jour), sinon d'après son nom (S02, Saison 2, Season 2) ; aucune trouvée : rien n'est proposé
  // (correctif du 10/11/2026 : un pack de saison 2 sans « S02 » dans le nom était proposé pour la saison 1).
  // Une ligne qui appartient elle-même à un ajout plus récent n'est pas proposée. Remplacer décide ensuite fichier par fichier.
  let cacheR = { t: 0, v: null };
  const saisonsDuNom = (nom) => {
    const t = " " + String(nom).toUpperCase().replace(/[._()\[\]]+/g, " ") + " ";
    const s = new Set();
    for (const m of t.matchAll(/\bS(\d{1,2})(?:\s?-\s?S?(\d{1,2})|S(\d{1,2}))?(?=E\d|[^A-Z0-9]|$)/g)) {
      const a = Number(m[1]), z = Number(m[2] || m[3] || m[1]);
      for (let i = a; i <= Math.min(z, a + 50); i++) s.add(i);
    }
    for (const m of t.matchAll(/\b(?:SAISON|SEASON)\s(\d{1,2})(?=\s)/g)) s.add(Number(m[1]));
    return s;
  };
  async function remplacements() {
    // 28/11/2026 : refait tout de suite après une annulation (journal des remplacements modifié), sans attendre les 15 s
    let mj = 0; try { mj = fs.statSync(FICHIER_REMPLACEMENTS).mtimeMs; } catch (e) { /* pas encore de journal */ }
    if (cacheR.v && Date.now() - cacheR.t < 15000 && cacheR.mj === mj) return cacheR.v;
    const d = calculer();
    const ajouts = lireJson(path.join(base, "ajouts-recherche.json"), {});
    const hashes = Object.keys(ajouts).filter((h) => /^[0-9a-f]{40}$/.test(h) && ajouts[h]?.id && ["movie", "tv"].includes(ajouts[h].type));
    let v = { lignes: {} };
    if (d && hashes.length && qbit) {
      let ts;
      try { ts = await qbit(`torrents/info?hashes=${encodeURIComponent(hashes.join("|"))}`); }
      catch (e) { v = { lignes: {}, erreur: `qBittorrent : ${e.message}` }; ts = null; }
      if (ts) {
        const fin = new Map(); // empreinte -> date de fin (secondes) des ajouts terminés
        const prets = [];
        for (const t of ts) {
          const h = String(t.hash || "").toLowerCase(), a = ajouts[h] || (t.infohash_v1 && ajouts[String(t.infohash_v1).toLowerCase()]);
          if (!a || !(t.progress >= 1)) continue;
          fin.set(h, t.completion_on || 0);
          if ((t.downloaded || 0) >= 0.5 * (t.total_size || t.size || 1)) prets.push({ t, h, a });
        }
        const fiches = lireJson(path.join(base, "fiches-c411.json"), {}).faits || {};
        for (const { t, h, a } of prets) {
          // dossier où la nouvelle version a été téléchargée (chemin vu par qBittorrent) ; hors des dossiers réglés : toutes les lignes
          const dossierT = config.dossierDe(String(t.content_path || t.save_path || ""), "conteneur")?.windows || null;
          // Correctif du 27/11/2026 : fichiers de la nouvelle version, par leur chemin. La base ne note qu'UN torrent par fichier
          // (le dernier lu) : quand le même fichier est aussi partagé par un jumeau ou une copie d'un autre tracker, la ligne ne
          // porte pas l'empreinte de l'ajout et la nouvelle version était proposée comme remplaçante… d'elle-même.
          // content_path : le fichier (torrent d'un seul fichier) ou le dossier du torrent (pack).
          const contenu = t.content_path ? config.versLocal(String(t.content_path).replace(/\\/g, "/")) : null;
          const norm = (c) => String(c || "").replace(/\\/g, "/").replace(/\/+$/, "").normalize("NFC").toLowerCase();
          // pack sans dossier racine : content_path = dossier d'enregistrement, qui contient aussi tous les autres fichiers -> pas utilisé
          const racineT = t.save_path ? config.versLocal(String(t.save_path).replace(/\\/g, "/")) : null;
          const cN = contenu && (!racineT || norm(contenu) !== norm(racineT)) ? norm(contenu) : null;
          const estDuNouveau = (c) => !!cN && (norm(c) === cN || norm(c).startsWith(cN + "/"));
          let saisons = null;
          if (a.type === "tv") {
            saisons = new Set(d.lignes.filter((l) => l.type === "tv" && l.tmdb === a.id && (l.hashes.includes(h) || (calcul.chemins.get(l.cle) || []).some(estDuNouveau)) && l.saison != null).map((l) => l.saison));
            if (!saisons.size) saisons = saisonsDuNom(t.name);
            if (!saisons.size) continue; // saison inconnue : on ne propose rien plutôt que toutes les saisons
          }
          // lignes de la base qui SONT la nouvelle version (une fois la base mise à jour)
          const nouvelles = d.lignes.filter((l) => l.type === a.type && l.tmdb === a.id && (l.hashes.includes(h) || (calcul.chemins.get(l.cle) || []).some(estDuNouveau)));
          for (const l of d.lignes) {
            if (l.type !== a.type || l.tmdb !== a.id) continue;
            if (dossierT && l.dossier && l.dossier !== dossierT) continue;                  // autre dossier : autre bibliothèque
            if (saisons && !saisons.has(l.saison)) continue;
            if (l.hashes.includes(h)) continue;                                            // c'est la nouvelle version elle-même
            if ((calcul.chemins.get(l.cle) || []).some(estDuNouveau)) continue;            // idem, reconnue par le chemin de ses fichiers
            if (l.hashes.some((x) => fin.has(x) && fin.get(x) >= (t.completion_on || 0))) continue; // la ligne est un ajout plus récent
            const deja = v.lignes[l.cle];
            if (deja && deja.fin >= (t.completion_on || 0)) continue;                       // plusieurs ajouts : le plus récent
            v.lignes[l.cle] = { etat: "pret", nom: t.name, hash: h, taille: t.total_size || t.size || null, fin: t.completion_on || 0,
              termine: t.completion_on > 0 ? new Date(t.completion_on * 1000).toISOString() : null,
              f: a.type === "movie" ? fiches[h]?.f || null : null, // série : pas de note (les faits sont ceux d'un épisode, la taille celle du pack)
              cleNouvelle: nouvelles.find((n) => a.type !== "tv" || n.saison === l.saison)?.cle || null };
              // 28/11/2026 : ligne de la nouvelle version dans la base du NAS (son vrai fichier) : la page la note comme ton fichier,
              // même profil (avant : seulement d'après la fiche C411, absente pour une version d'un autre tracker)
          }
        }
        // V3X (28/11/2026) : ancien torrent sur V3X sans ses 48 h de seed -> Remplacer le gardera ; la page affiche jusqu'à quand
        const anciens = [...new Set(Object.keys(v.lignes).flatMap((c) => d.lignes.find((l) => l.cle === c)?.hashes || []))];
        if (anciens.length) try {
          const V3X = require(path.join(__dirname, "..", "regle-v3x.js"));
          const infos = await qbit(`torrents/info?hashes=${encodeURIComponent(anciens.join("|"))}`);
          const jeunes = new Map();
          for (const t of Array.isArray(infos) ? infos : []) {
            if (!(V3X.resteSeed(t) > 0)) continue;
            const ok = await V3X.estV3x(t, (h) => qbit(`torrents/trackers?hash=${encodeURIComponent(h)}`));
            if (ok) jeunes.set(String(t.hash).toLowerCase(), Date.now() + V3X.resteSeed(t) * 1000);
          }
          if (jeunes.size) for (const [c, x] of Object.entries(v.lignes)) {
            const fins = (d.lignes.find((l) => l.cle === c)?.hashes || []).map((h) => jeunes.get(h)).filter(Boolean);
            if (fins.length) x.v3x = { jusqua: new Date(Math.max(...fins)).toISOString() };
          }
        } catch (e) { /* affichage seulement : Remplacer vérifie de toute façon */ }
      }
    }
    cacheR = { t: Date.now(), v, mj };
    return v;
  }

  function route(req, res, p, url, envoyer) {
    if (req.method === "GET" && (p === "/libraryscore/bibliotheque" || p === "/libraryscore/bibliotheque/")) {
      envoyer(res, 200, fs.readFileSync(path.join(__dirname, "bibliotheque.html")), "text/html; charset=utf-8");
      return true;
    }
    if (req.method === "GET" && p === "/api/bibliotheque") {
      try {
        const d = calculer();
        if (!d) envoyer(res, 404, { erreur: "Base du NAS pas encore construite : lance « Mettre à jour la base du NAS » depuis le tableau de bord." });
        else envoyer(res, 200, { ...d, dossiers: listeDossiers(), tmdb: remplissage ? { ...remplissage } : null });
      } catch (e) { envoyer(res, 500, { erreur: e.message }); }
      return true;
    }
    if (req.method === "GET" && p === "/api/bibliotheque/remplacements") {
      remplacements().then((v) => envoyer(res, 200, v)).catch((e) => envoyer(res, 500, { erreur: e.message }));
      return true;
    }
    return false;
  }

  return { route };
}

module.exports = { creer };
