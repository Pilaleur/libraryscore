// assistant.js — configuration de l'installation depuis l'interface (lot 4b, 10/11/2026), chargé par server.js.
//
//   /reglages              la page (assistant.html) : assistant au premier lancement, puis « Réglages » (lien de l'accueil)
//   GET  /api/reglages     les réglages actuels, SANS aucun secret (seulement « enregistré : oui / non »)
//   POST /api/reglages/tester   { quoi: "qbit" | "dossiers" | "tmdb" | "c411" | "plex", … } -> { ok, texte }
//   POST /api/reglages     enregistre (configuration/reglages.json et configuration/secrets.json) -> { ok, redemarrage, profil }
//   POST /api/reglages/reprendre   reglages.json illisible : remet sa dernière version lisible (config.js), puis redémarre l'interface
//   /equipement.js         règles du questionnaire « Ton équipement », communes à la page et au serveur
//
// Premier lancement : tant qu'aucun mot de passe n'est enregistré, l'interface n'ouvre que cette page (voir server.js).
// Mot de passe oublié : supprimer la ligne « interfaceMotDePasse » de configuration/secrets.json, l'assistant revient.
// Le mot de passe est enregistré sous forme d'empreinte (scrypt), jamais en clair ; un ancien mot de passe en clair reste accepté.
//
// Ce qui est écrit dans reglages.json : "prenom", "env" (QB_URL, QB_ROOTS, CS_FILMS ; "QBIT": "non" = pas de qBittorrent ;
//   "PLEX": "non" = sans Plex ; PLEX_URL), "lieu" { nom, lat, lon }, "decor": "masquer", "liens" (première configuration seulement),
//   "equipement" (réponses du questionnaire), "profilDefaut" (profil conseillé), "assistant" { fait, modifie },
//   et depuis le 15/11/2026 (points 5, 7 et 12 de la revue) : "dossiersIgnores" [noms] (étape « Dossiers »), "rangerSeries" true / false
//   et "majBase" { mode, jour, heure } (étape « Automatismes » ; "majBaseAuto", le texte affiché, en est déduit) ;
//   22/11/2026 (lot 2) : "partageAuto" { actif, trackers: ["c411", "ygg", "tr4ker", "v3x"] } (étape « Automatismes », partages-auto.js).
// Dans secrets.json : interfaceMotDePasse (empreinte), qbitUtilisateur, qbitMotDePasse, tmdbCle, c411Cle, plexJeton,
//   et depuis le 22/11/2026 (facultatifs, page Rechercher) : yggCle (passkey YggReborn), yggCookie (session YggReborn), tr4kerCle, et v3xCle (clé V3X « à droits limités », 28/11/2026) ;
//   depuis le 24/11/2026 (facultatifs, alertes du téléchargement automatique) : telegramJeton, telegramChat.
// Un changement d'adresse, de dossier, de clé C411 ou d'automatisme redémarre l'interface (comme une mise à jour) ; le reste s'applique tout de suite.
//
// Installation d'avant le lot 4b (migrer) : rien ne change. Son équipement est pré-rempli « ne lit pas le DV, ne lit pas les .avi »
// (ce que tous les profils supposaient jusque-là), pour que les notes restent identiques ; une installation sans mot de passe le reste.

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const EQ = require("./equipement.js");
// Version des règles du questionnaire « Ton équipement » (2 : 17/11/2026, HDR préféré, 4K gardée pour le HDR, « Mon équipement »
// toujours créé). Plus haute que celle des réglages enregistrés → le profil conseillé est recalculé une fois.
const REGLES_EQUIPEMENT = 2;
const { v2: V2 } = require("./note.js");

const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
function ecrireJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), "utf8");
  fs.renameSync(tmp, f);
}
const erreur = (texte, etape, code = 400) => Object.assign(new Error(texte), { code, etape });
const NON = /^(non|no|0|false)$/i;

// ---------- Mot de passe de l'interface ----------
function hacher(mdp) {
  const sel = crypto.randomBytes(16);
  return `scrypt:${sel.toString("hex")}:${crypto.scryptSync(String(mdp), sel, 32).toString("hex")}`;
}
function verifier(mdp, stocke) {
  const s = String(stocke || ""), m = s.match(/^scrypt:([0-9a-f]{32}):([0-9a-f]{64})$/);
  const egal = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!m) return egal(Buffer.from(String(mdp)), Buffer.from(s)); // ancien mot de passe en clair
  return egal(crypto.scryptSync(String(mdp), Buffer.from(m[1], "hex"), 32), Buffer.from(m[2], "hex"));
}

// ---------- Installation d'avant le lot 4b : reprise, une seule fois, au premier démarrage ----------
// Renvoie le texte à noter dans le journal de l'interface, ou null si rien n'a été fait.
function migrer(config) {
  const f = config.FICHIER_REGLAGES, brut = lireJson(f, null);
  if (!brut || typeof brut !== "object" || brut.assistant !== undefined) return null;
  const s = config.secrets();
  const existante = Object.keys(s).some((k) => s[k] !== undefined && s[k] !== "") || fs.existsSync(path.join(config.BASE, "base-nas.json"));
  if (!existante) { ecrireJson(f, { ...brut, assistant: {} }); return null; } // installation neuve : l'assistant s'en occupe
  try { fs.copyFileSync(f, f + ".avant-4b"); } catch (e) { /* la copie de secours est facultative */ }
  const ajoutEquipement = brut.equipement === undefined;
  ecrireJson(f, { ...brut, ...(ajoutEquipement ? { equipement: { dv: "non", avi: "non" } } : {}),
    assistant: { reprise: new Date().toISOString(), ...(s.interfaceMotDePasse ? {} : { sansMotDePasse: true }) } });
  return `Lot 4b : installation existante reprise telle quelle${ajoutEquipement ? " ; équipement pré-rempli (ne lit pas le Dolby Vision seul ni les .avi) : notes inchangées" : ""}${s.interfaceMotDePasse ? "" : " ; pas de mot de passe, comme avant (à définir dans Réglages)"}. Copie de l'ancien fichier : configuration/reglages.json.avant-4b`;
}

function creer({ config, base, scriptEnCours = () => null, apresEnregistrement = () => {}, journal = () => {} }) {
  const TMDB_URL = process.env.TMDB_URL || "https://api.themoviedb.org/3";
  const C411_URL = process.env.C411_URL || "https://c411.org";
  const PLEX_DEFAUT = "http://127.0.0.1:32400";
  const PLEX_PREFS = process.env.PLEX_PREFS || path.join(os.homedir(), "plex/config/Library/Application Support/Plex Media Server/Preferences.xml");
  const FICHIER_PROFILS = path.join(base, "profils.json");
  // contenu de reglages.json ; fichier illisible : sa dernière version lisible (config.js), et rien n'est enregistré par-dessus
  const brut = () => JSON.parse(JSON.stringify(config.reglagesBruts()));

  // ---------- Automatismes et sous-dossiers ignorés (15/11/2026) ----------
  const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  function majValide(m) { // -> { mode, jour, heure "HH:MM" } ou null (jamais)
    if (!m || (m.mode !== "semaine" && m.mode !== "jour")) return null;
    const h = String(m.heure ?? "").trim().match(/^(\d{1,2})\s*(?::|h)\s*(\d{2})$/i);
    if (!h || Number(h[1]) > 23 || Number(h[2]) > 59) throw erreur("Mise à jour de la base : heure attendue sous la forme 23:30.", "auto");
    const jour = Number(m.jour ?? 0);
    if (m.mode === "semaine" && !(Number.isInteger(jour) && jour >= 0 && jour <= 6)) throw erreur("Mise à jour de la base : jour inconnu.", "auto");
    return { mode: m.mode, ...(m.mode === "semaine" ? { jour } : {}), heure: `${h[1].padStart(2, "0")}:${h[2]}` };
  }
  // partage sur les autres trackers (22/11/2026, lot 2) : lu à chaque ajout, sans redémarrage
  const TRACKERS_PARTAGE = ["c411", "ygg", "tr4ker", "v3x"];
  const partageValide = (p) => ({ actif: p?.actif === true,
    trackers: Array.isArray(p?.trackers) ? TRACKERS_PARTAGE.filter((x) => p.trackers.includes(x)) : [...TRACKERS_PARTAGE] });
  const texteMaj = (m) => { const [h, mn] = m.heure.split(":"); return `chaque ${m.mode === "jour" ? "jour" : JOURS[m.jour]} à ${Number(h)} h ${mn}`; };
  function ignoresValides(x) { // texte « a, b » ou liste -> noms sans doublon
    const l = (Array.isArray(x) ? x : String(x ?? "").split(/[,;\n]/)).map((n) => String(n).trim()).filter(Boolean);
    for (const n of l) if (/[\\/]/.test(n) || n.length > 100) throw erreur(`Sous-dossiers ignorés : « ${n.slice(0, 40)} » doit être un nom de dossier, pas un chemin (sans /).`, "dossiers");
    return [...new Set(l)].filter((n) => !config.TOUJOURS_IGNORES.includes(n)).slice(0, 50);
  }

  // Assistant obligatoire : aucun mot de passe enregistré (sauf installation d'avant le lot 4b qui n'en avait pas)
  const requis = () => !config.secrets().interfaceMotDePasse && !brut().assistant?.sansMotDePasse;
  // Jamais configurée : les valeurs par défaut de config.js (adresse, dossiers) ne sont pas proposées comme si elles étaient les tiennes
  const vierge = (b) => !b.assistant || (!b.assistant.fait && !b.assistant.reprise);

  // ---------- Lecture des réglages actuels ----------
  const normUrl = (u) => String(u ?? "").trim().replace(/\/+$/, "");
  const normChemin = (c) => { const x = String(c ?? "").trim().replace(/\\/g, "/"); return x.length > 1 ? x.replace(/\/+$/, "") : x; };
  function dossiersDe(env) {
    let l; try { l = JSON.parse(env.QB_ROOTS || "[]"); } catch (e) { l = []; }
    return (Array.isArray(l) ? l : []).filter((d) => d && (d.windows || d.local))
      .map((d) => ({ type: d.type === "series" ? "series" : "films", local: normChemin(d.windows || d.local), qbit: normChemin(d.conteneur || d.windows || d.local) }));
  }
  function lieuTheme() { // le lieu écrit dans theme.js (celui du ciel tant qu'aucun lieu n'est réglé)
    try {
      const m = fs.readFileSync(path.join(__dirname, "theme.js"), "utf8").match(/var LAT = ([-\d.]+), LON = ([-\d.]+);\s*\/\/\s*([^\n(]*)/);
      return m ? { nom: m[3].trim() || "lieu par défaut", lat: Number(m[1]), lon: Number(m[2]) } : null;
    } catch (e) { return null; }
  }
  const lieuValide = (l) => { const lat = Number(l?.lat), lon = Number(l?.lon); return l && l.lat !== "" && l.lon !== "" && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { nom: String(l.nom || "").replace(/[\r\n]/g, " ").trim().slice(0, 60) || "Lieu choisi", lat, lon } : null; };
  function jetonPlexAuto() { try { return (fs.readFileSync(PLEX_PREFS, "utf8").match(/PlexOnlineToken="([^"]+)"/) || [])[1] || ""; } catch (e) { return ""; } }

  function etat() {
    const b = brut(), R = config.reglages(), s = config.secrets(), env = R.env || {}, v = vierge(b);
    const sansQbit = v || NON.test(env.QBIT || "");
    return {
      premier: requis(), vierge: v,
      motDePasse: !!s.interfaceMotDePasse, sansMotDePasse: !s.interfaceMotDePasse,
      prenom: b.prenom || "",
      qbit: { url: sansQbit ? "" : env.QB_URL || "", utilisateur: sansQbit ? "" : s.qbitUtilisateur || "", motDePasse: !sansQbit && s.qbitMotDePasse !== undefined && s.qbitMotDePasse !== "" },
      dossiers: v ? [] : dossiersDe(env),
      cles: { tmdb: !!s.tmdbCle, c411: !!s.c411Cle, ygg: !!s.yggCle, yggCookie: !!s.yggCookie, tr4ker: !!s.tr4kerCle, v3x: !!s.v3xCle, telegramJeton: !!s.telegramJeton, telegramChat: !!s.telegramChat },
      plex: { mode: v || NON.test(env.PLEX || "") ? "sans" : "avec", url: v ? "" : env.PLEX_URL || PLEX_DEFAUT, jeton: !!s.plexJeton, jetonAuto: !s.plexJeton && !!jetonPlexAuto() },
      lieu: lieuValide(b.lieu) || (v ? null : lieuTheme()),
      decor: b.decor === "masquer" ? "masquer" : "afficher",
      liens: Array.isArray(b.liens) ? b.liens : null,
      equipement: EQ.nettoyer(b.equipement || {}),
      profilDefaut: b.profilDefaut || null,
      ignores: ignoresValides(Array.isArray(b.dossiersIgnores) ? b.dossiersIgnores.filter((n) => !/[\\/]/.test(String(n))) : []),
      ranger: b.rangerSeries === true,
      partage: partageValide(b.partageAuto),
      maj: (() => { try { return majValide(b.majBase); } catch (e) { return null; } })(),
      illisible: (() => { const e = config.etatReglages(); return e.illisible ? { ligne: e.ligne, copie: e.copie } : null; })(),
      enCours: scriptEnCours()?.titre || null,
    };
  }

  // ---------- « Tester » ----------
  const delai = (ms) => AbortSignal.timeout(ms);
  const PANNES = { ECONNREFUSED: "connexion refusée : rien n'écoute à cette adresse", ENOTFOUND: "nom de machine introuvable", EAI_AGAIN: "nom de machine introuvable", EHOSTUNREACH: "machine injoignable",
    ENETUNREACH: "réseau injoignable", ETIMEDOUT: "pas de réponse", ECONNRESET: "connexion coupée", UND_ERR_CONNECT_TIMEOUT: "pas de réponse" };
  const panne = (e) => (e.name === "TimeoutError" ? "pas de réponse" : PANNES[e.cause?.code] || e.cause?.code || (e.cause?.message === "bad port" ? "port refusé" : e.cause?.message) || e.message);
  async function testerQbit(o) {
    const url = normUrl(o.url), s = config.secrets(), R = config.reglages();
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return { ok: false, texte: "Adresse attendue : http://… (celle que tu ouvres dans ton navigateur)" };
    const utilisateur = String(o.utilisateur ?? "").trim();
    let mdp = String(o.motDePasse ?? "");
    // mot de passe laissé vide : celui déjà enregistré, seulement pour la même adresse et le même identifiant
    if (!mdp && utilisateur && utilisateur === s.qbitUtilisateur && url === normUrl(R.env.QB_URL)) mdp = s.qbitMotDePasse || "";
    let cookie = "";
    try {
      if (utilisateur) {
        const rep = await fetch(`${url}/api/v2/auth/login`, { method: "POST", headers: { Referer: url }, body: new URLSearchParams({ username: utilisateur, password: mdp }), signal: delai(8000) });
        const texte = (await rep.text()).trim(), sc = rep.headers.get("set-cookie");
        cookie = sc ? sc.split(";")[0] : "";
        if (rep.status === 403) return { ok: false, texte: "qBittorrent bloque les connexions après plusieurs essais ratés : redémarre-le, puis réessaie" };
        if (texte === "Fails." || (!rep.ok && rep.status !== 204)) return { ok: false, texte: texte === "Fails." ? "Identifiant ou mot de passe refusé (attention aux majuscules)" : `Réponse inattendue de qBittorrent (HTTP ${rep.status}) : est-ce bien son adresse ?` };
      }
      const h = { Referer: url, ...(cookie ? { Cookie: cookie } : {}) };
      const rv = await fetch(`${url}/api/v2/app/version`, { headers: h, signal: delai(8000) });
      if (rv.status === 403 || rv.status === 401) return { ok: false, texte: utilisateur ? "Identifiant ou mot de passe refusé" : "qBittorrent demande un identifiant et un mot de passe" };
      if (!rv.ok) return { ok: false, texte: `Réponse inattendue (HTTP ${rv.status}) : est-ce bien l'adresse de qBittorrent ?` };
      const version = (await rv.text()).trim().slice(0, 30);
      if (!/^v?\d/.test(version)) return { ok: false, texte: "Cette adresse répond, mais ce n'est pas l'interface web de qBittorrent" };
      let n = null;
      try { const l = await (await fetch(`${url}/api/v2/torrents/info`, { headers: h, signal: delai(15000) })).json(); if (Array.isArray(l)) n = l.length; } catch (e) { /* version lue : la connexion est bonne */ }
      return { ok: true, texte: `Connecté · qBittorrent ${version}${n != null ? ` · ${n.toLocaleString("fr-FR")} torrent${n > 1 ? "s" : ""}` : ""}` };
    } catch (e) { return { ok: false, texte: `qBittorrent injoignable à cette adresse (${panne(e)})` }; }
  }

  const EXT_VIDEO = new Set([".mkv", ".mp4", ".m4v", ".avi", ".ts", ".m2ts", ".mov", ".wmv", ".flv"]);
  async function compterVideos(racine) {
    let n = 0, vus = 0;
    const pile = [racine], t0 = Date.now();
    while (pile.length) {
      const d = pile.pop();
      let l; try { l = await fs.promises.readdir(d, { withFileTypes: true }); } catch (e) { continue; }
      for (const e of l) {
        if (e.name.startsWith(".") || e.name.startsWith("@") || e.name.startsWith("#")) continue; // corbeilles, @eaDir du NAS…
        if (e.isDirectory()) pile.push(path.join(d, e.name));
        else if (EXT_VIDEO.has(path.extname(e.name).toLowerCase())) n++;
        if (++vus > 300000 || Date.now() - t0 > 8000) return { n, coupe: true };
      }
    }
    return { n, coupe: false };
  }
  async function testerDossiers(o) {
    const l = (Array.isArray(o.dossiers) ? o.dossiers : []).map((d) => normChemin(d?.local)).filter(Boolean).slice(0, 12);
    if (!l.length) return { ok: false, texte: "Aucun dossier à tester" };
    const parties = []; let ok = true;
    for (const c of [...new Set(l)]) {
      let st = null; try { st = await fs.promises.stat(c); } catch (e) { /* introuvable */ }
      if (!c.startsWith("/")) { ok = false; parties.push(`${c} : chemin complet attendu (il commence par /)`); }
      else if (!st || !st.isDirectory()) { ok = false; parties.push(`${c} : introuvable pour l'outil`); }
      else { const r = await compterVideos(c); parties.push(`${c} : ${r.coupe ? "plus de " : ""}${r.n.toLocaleString("fr-FR")} vidéo${r.n > 1 ? "s" : ""}`); }
    }
    return { ok, texte: parties.join(" · ") };
  }
  async function testerTmdb(o) {
    const cle = String(o.cle ?? "").trim() || config.secrets().tmdbCle || "";
    if (!cle) return { ok: false, texte: "Saisis d'abord la clé" };
    try {
      const url = new URL(TMDB_URL + "/configuration"), headers = {};
      if (cle.length > 40) headers.Authorization = `Bearer ${cle}`; else url.searchParams.set("api_key", cle);
      const r = await fetch(url, { headers, signal: delai(10000) });
      if (r.status === 401) return { ok: false, texte: "Clé refusée par TMDB (« Clé d'API » ou « Jeton d'accès en lecture »)" };
      if (!r.ok) return { ok: false, texte: `TMDB répond une erreur (HTTP ${r.status})` };
      return { ok: true, texte: "Clé valide" };
    } catch (e) { return { ok: false, texte: `TMDB injoignable (${panne(e)})` }; }
  }
  async function testerC411(o) {
    const cle = String(o.cle ?? "").trim() || config.secrets().c411Cle || "";
    if (!cle) return { ok: false, texte: "Saisis d'abord la clé" };
    try {
      // une seule requête, au rythme des autres (c411.js : 75 % des limites)
      try { await require(path.join(__dirname, "..", "c411.js")).patienter(); } catch (e) { /* module absent : requête directe */ }
      const r = await fetch(`${C411_URL}/api/categories`, { headers: { Authorization: `Bearer ${cle}`, Accept: "application/json" }, signal: delai(10000) });
      if (r.status === 401 || r.status === 403) return { ok: false, texte: "Clé refusée par C411 (copie complète, sans espace)" };
      if (r.status === 429) return { ok: false, texte: "C411 demande de ralentir : réessaie dans une minute" };
      if (!r.ok) return { ok: false, texte: `C411 répond une erreur (HTTP ${r.status})` };
      return { ok: true, texte: "Clé valide" };
    } catch (e) { return { ok: false, texte: `C411 injoignable (${panne(e)})` }; }
  }
  async function testerPlex(o) {
    const url = normUrl(o.url) || PLEX_DEFAUT, s = config.secrets(), R = config.reglages();
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return { ok: false, texte: "Adresse attendue : http://…:32400" };
    // jeton laissé vide : celui déjà enregistré (ou lu dans le fichier de Plex), seulement pour l'adresse déjà réglée
    const memeAdresse = url === normUrl(R.env.PLEX_URL || PLEX_DEFAUT);
    const jeton = String(o.jeton ?? "").trim() || (memeAdresse ? s.plexJeton || jetonPlexAuto() : "");
    if (!jeton) return { ok: false, texte: "Saisis d'abord le jeton" };
    try {
      const h = { "X-Plex-Token": jeton, Accept: "application/json" };
      const r = await fetch(`${url}/library/sections`, { headers: h, signal: delai(8000) });
      if (r.status === 401) return { ok: false, texte: "Jeton refusé par Plex" };
      if (!r.ok) return { ok: false, texte: `Réponse inattendue (HTTP ${r.status}) : est-ce bien l'adresse de Plex ?` };
      const sections = (await r.json())?.MediaContainer?.Directory || [];
      let nom = "";
      try { nom = (await (await fetch(`${url}/`, { headers: h, signal: delai(8000) })).json())?.MediaContainer?.friendlyName || ""; } catch (e) { /* nom facultatif */ }
      return { ok: true, texte: `Plex${nom ? ` « ${nom} »` : ""} · ${sections.length} bibliothèque${sections.length > 1 ? "s" : ""}` };
    } catch (e) { return { ok: false, texte: `Plex injoignable à cette adresse (${panne(e)})` }; }
  }
  // autres trackers (22/11/2026) : champ vide = la clé déjà enregistrée
  const AT = () => require(path.join(__dirname, "..", "autres-trackers.js"));
  const testerYgg = (o) => AT().tester("ygg", String(o.cle ?? "").trim() || config.secrets().yggCle || "", String(o.cookie ?? "").trim() || config.secrets().yggCookie || "");
  const testerTr4ker = (o) => AT().tester("tr4ker", String(o.cle ?? "").trim() || config.secrets().tr4kerCle || "");
  const testerV3x = (o) => AT().tester("v3x", String(o.cle ?? "").trim() || config.secrets().v3xCle || "");
  const TESTS = { qbit: testerQbit, dossiers: testerDossiers, tmdb: testerTmdb, c411: testerC411, plex: testerPlex, ygg: testerYgg, tr4ker: testerTr4ker, v3x: testerV3x };

  // ---------- Enregistrement ----------
  // Lien de l'accueil d'après une adresse saisie : une adresse locale à la machine devient « {hote} » (l'adresse de la page)
  function lien(nom, adresse, suffixe = "") {
    try {
      const u = new URL(adresse), h = u.hostname;
      // host.docker.internal : nom connu du conteneur seulement (la machine elle-même) ; le navigateur, lui, doit recevoir l'adresse de la page
      const local = h === "localhost" || h === "[::1]" || /^127\./.test(h) || !h.includes(".") || h === "host.docker.internal";
      return [nom, `${u.protocol}//${local ? "{hote}" : h}${u.port ? ":" + u.port : ""}${suffixe}`];
    } catch (e) { return null; }
  }
  const trie = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));

  function enregistrer(o) {
    if (!o || typeof o !== "object") throw erreur("contenu inattendu");
    if (config.etatReglages().illisible) throw erreur("Le fichier des réglages (configuration/reglages.json) est illisible : rien n'est enregistré tant qu'il n'est pas réparé.", null, 409);
    const b = brut(), s = config.secrets(), eff = config.reglages().env || {}, v = vierge(b), etaitRequis = requis();
    const env0 = { ...(b.env || {}) }, env = { ...env0 }, sec = {};
    const assistant = { ...(b.assistant || {}) };

    // 1. Mot de passe et prénom
    const mdp = String(o.motDePasse ?? "");
    if (mdp) {
      if (mdp.length < 8) throw erreur("Mot de passe : 8 caractères au moins.", "acces");
      sec.interfaceMotDePasse = hacher(mdp);
      delete assistant.sansMotDePasse;
    } else if (etaitRequis) throw erreur("Choisis un mot de passe : il est obligatoire.", "acces");
    if (o.prenom !== undefined) { const p = String(o.prenom).replace(/[\r\n<>]/g, " ").trim().slice(0, 40); if (p) b.prenom = p; else delete b.prenom; }

    // 2. qBittorrent (facultatif : sans adresse, « QBIT » = non)
    let avecQbit = !v && !NON.test(eff.QBIT || "");
    if (o.qbit !== undefined) {
      const url = normUrl(o.qbit?.url);
      if (!url) { env.QBIT = "non"; avecQbit = false; }
      else {
        if (!/^https?:\/\/[^\s/]+$/i.test(url)) throw erreur("qBittorrent : adresse attendue sous la forme http://adresse:port, sans rien après.", "qbit");
        delete env.QBIT; avecQbit = true;
        if (url !== normUrl(eff.QB_URL) || v) env.QB_URL = url;
        const u = String(o.qbit.utilisateur ?? "").trim(), m = String(o.qbit.motDePasse ?? "");
        if (!u) { if (s.qbitUtilisateur !== undefined) sec.qbitUtilisateur = null; if (s.qbitMotDePasse !== undefined) sec.qbitMotDePasse = null; }
        else {
          if (u !== s.qbitUtilisateur) sec.qbitUtilisateur = u;
          if (m) { if (m !== s.qbitMotDePasse) sec.qbitMotDePasse = m; }
          else if (u !== s.qbitUtilisateur || s.qbitMotDePasse === undefined) sec.qbitMotDePasse = ""; // nouvel identifiant sans mot de passe
        }
      }
    } else if (v) env.QBIT = "non";

    // 3. Dossiers Films / Séries (facultatifs). Inchangés : la ligne QB_ROOTS du fichier n'est pas réécrite.
    let dossiers = v ? [] : dossiersDe(eff);
    if (o.dossiers !== undefined || v) {
      const l = (Array.isArray(o.dossiers) ? o.dossiers : []).map((d) => ({ type: d?.type === "series" ? "series" : "films", local: normChemin(d?.local), qbit: normChemin(d?.qbit) }))
        .filter((d) => d.local).map((d) => ({ ...d, qbit: d.qbit || d.local })).slice(0, 12);
      for (const d of l) if (!d.local.startsWith("/") || !d.qbit.startsWith("/")) throw erreur(`Dossier « ${d.local} » : chemin complet attendu (il commence par /).`, "dossiers");
      if (v || JSON.stringify(l) !== JSON.stringify(dossiers)) {
        // 15/11/2026 (point 2 de la revue) : plusieurs dossiers du même type sont possibles, mais pas deux fois le même, ni un dossier
        // à l'intérieur d'un autre (ses fichiers seraient lus deux fois) : le dossier du dessus suffit, il contient déjà l'autre.
        for (let a = 0; a < l.length; a++) for (let b = 0; b < l.length; b++) {
          if (a === b) continue;
          const dedans = config.relatifA(l[b].local, l[a].local);
          if (dedans === "" && a > b) throw erreur(`Le dossier « ${l[a].local} » est indiqué deux fois : garde une seule ligne.`, "dossiers");
          if (dedans) throw erreur(`Le dossier « ${l[a].local} » est à l'intérieur de « ${l[b].local} » : garde seulement « ${l[b].local} », il contient déjà l'autre.`, "dossiers");
        }
        env.QB_ROOTS = JSON.stringify(l.map((d) => ({ windows: d.local, conteneur: d.qbit, type: d.type })));
        env.CS_FILMS = (l.find((d) => d.type === "films") || l[0] || {}).local || "";
        delete env.CS_SERIES; // repris de la liste des dossiers par les scripts
        dossiers = l;
      }
    }

    // 4. Clés TMDB et C411 (obligatoires pour terminer la première configuration)
    const tmdb = String(o.cles?.tmdb ?? "").trim(), c411 = String(o.cles?.c411 ?? "").trim();
    if (tmdb && tmdb !== s.tmdbCle) sec.tmdbCle = tmdb;
    if (c411 && c411 !== s.c411Cle) sec.c411Cle = c411;
    // autres trackers (facultatifs) : vide = inchangé ; « - » seul = effacer
    for (const [champ, cleSec] of [["ygg", "yggCle"], ["yggCookie", "yggCookie"], ["tr4ker", "tr4kerCle"], ["v3x", "v3xCle"], ["telegramJeton", "telegramJeton"], ["telegramChat", "telegramChat"]]) { // Telegram : 24/11/2026
      const v = champ === "yggCookie" ? AT().nettoyerCookie(o.cles?.[champ] ?? "") : String(o.cles?.[champ] ?? "").trim(); // cookie : sans « cookie: » ni retour à la ligne
      if (v === "-") { if (s[cleSec]) sec[cleSec] = null; }
      else if (v && v !== s[cleSec]) sec[cleSec] = v;
    }
    if (etaitRequis && !(tmdb || s.tmdbCle)) throw erreur("Il manque la clé TMDB.", "cles");
    if (etaitRequis && !(c411 || s.c411Cle)) throw erreur("Il manque la clé C411.", "cles");

    // 5. Plex (facultatif)
    let avecPlex = !v && !NON.test(eff.PLEX || ""), urlPlex = eff.PLEX_URL || PLEX_DEFAUT;
    if (o.plex !== undefined || v) {
      if (o.plex?.mode === "avec") {
        const url = normUrl(o.plex.url) || PLEX_DEFAUT;
        if (!/^https?:\/\/[^\s/]+$/i.test(url)) throw erreur("Plex : adresse attendue sous la forme http://adresse:32400.", "plex");
        delete env.PLEX; avecPlex = true;
        if (url !== normUrl(eff.PLEX_URL || PLEX_DEFAUT)) env.PLEX_URL = url;
        urlPlex = url;
        const j = String(o.plex.jeton ?? "").trim();
        if (j && j !== s.plexJeton) sec.plexJeton = j;
      } else { env.PLEX = "non"; avecPlex = false; }
    }

    // 6. Apparence : lieu du ciel, décor, liens de l'accueil (déduits des adresses, à la première configuration seulement)
    if (o.lieu !== undefined && o.lieu !== null) {
      const l = lieuValide(o.lieu);
      if (!l) throw erreur("Lieu du ciel : latitude entre -90 et 90, longitude entre -180 et 180.", "apparence");
      const actuel = lieuValide(b.lieu) || (v ? null : lieuTheme());
      if (!actuel || actuel.lat !== l.lat || actuel.lon !== l.lon || (b.lieu && actuel.nom !== l.nom)) b.lieu = l;
    }
    if (o.decor !== undefined) { if (o.decor === "masquer") b.decor = "masquer"; else delete b.decor; }
    if (v) b.liens = [avecQbit ? lien("qBittorrent", env.QB_URL || eff.QB_URL) : null, avecPlex ? lien("Plex", urlPlex, "/web") : null].filter(Boolean);

    // 7. Ton équipement : critères d'équipement (tous les profils) et profil conseillé
    let profil = null;
    if (o.equipement !== undefined) {
      const E = EQ.nettoyer(o.equipement), avant = EQ.nettoyer(b.equipement || {});
      if (Object.keys(E).length) b.equipement = E; else delete b.equipement;
      const cles = [...EQ.DU_PROFIL];
      // Règles du questionnaire changées (REGLES_EQUIPEMENT) : le profil conseillé est recalculé une fois, même sans nouvelle réponse
      const reglesAnciennes = Object.keys(E).length > 0 && !(b.reglesEquipement >= REGLES_EQUIPEMENT);
      if (reglesAnciennes || cles.some((k) => String(E[k] ?? "") !== String(avant[k] ?? ""))) {
        const c = EQ.conseiller(E, V2);
        b.reglesEquipement = REGLES_EQUIPEMENT;
        if (!c.profil) delete b.profilDefaut; // plus aucune réponse qui règle le profil : retour aux profils de base
        else { // 17/11/2026 : « Mon équipement » toujours créé, même quand les réponses donnent exactement un profil de base (c.base)
          const profils = lireJson(FICHIER_PROFILS, {});
          profils[EQ.NOM_PROFIL] = c.r;
          ecrireJson(FICHIER_PROFILS, profils);
          b.profilDefaut = EQ.NOM_PROFIL; profil = { nom: EQ.NOM_PROFIL, r: c.r };
        }
      }
    }

    // 8. Sous-dossiers ignorés (étape « Dossiers ») : lus par les scripts à chaque lancement, sans redémarrage
    if (o.ignores !== undefined || v) b.dossiersIgnores = ignoresValides(o.ignores);
    // 9. Automatismes : rangement des séries et mise à jour de la base (lancés par l'interface : un changement la redémarre)
    let autoChange = false, rangementActive = false;
    if (o.ranger !== undefined || v) {
      const ranger = o.ranger === true;
      if (ranger !== (b.rangerSeries === true)) { autoChange = true; rangementActive = ranger; }
      b.rangerSeries = ranger;
    }
    if (o.partage !== undefined || v) b.partageAuto = partageValide(o.partage);
    if (o.maj !== undefined || v) {
      const m = majValide(o.maj), avant = (() => { try { return majValide(b.majBase); } catch (e) { return null; } })();
      if (JSON.stringify(m) !== JSON.stringify(avant)) autoChange = true;
      if (m) { b.majBase = m; b.majBaseAuto = texteMaj(m); }
      else { delete b.majBase; if (avant) delete b.majBaseAuto; }
    }

    // Un changement d'adresse, de dossier, de clé C411 ou d'automatisme demande de redémarrer l'interface : pas pendant un script
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
    const redemarrage = trie(env) !== trie(env0) || "c411Cle" in sec || "qbitUtilisateur" in sec || "qbitMotDePasse" in sec || autoChange;
    const tourne = scriptEnCours();
    if (redemarrage && tourne) throw erreur(`« ${tourne.titre} » tourne en ce moment : ces réglages redémarrent l'interface, enregistre-les à la fin du script.`, null, 409);

    const maintenant = new Date().toISOString();
    b.env = env;
    b.assistant = { ...assistant, fait: assistant.fait || maintenant, modifie: maintenant };
    if (Object.keys(sec).length) config.enregistrerSecrets(sec);
    ecrireJson(config.FICHIER_REGLAGES, b);
    // rangement des séries (ré)activé : il ne concerne que les torrents ajoutés à partir de maintenant
    if (rangementActive) { try { fs.rmSync(path.join(base, "rangement-etat.json"), { force: true }); } catch (e) { /* il repartira de son état */ } }
    journal(`Réglages enregistrés depuis l'interface${redemarrage ? " (redémarrage)" : ""}.`);
    return { ok: true, redemarrage, premier: etaitRequis, profil };
  }

  // ---------- Adresses ----------
  const OUVERTES = new Set(["/reglages", "/reglages/", "/equipement.js", "/theme.css", "/theme.js", "/note.js", "/api/reglages", "/api/reglages/tester", "/api/reglages/reprendre"]);
  const json = (req) => /^application\/json\b/i.test(req.headers["content-type"] || "");
  function route(req, res, p, url, envoyer, lireCorps) {
    if (req.method === "GET" && (p === "/reglages" || p === "/reglages/")) { envoyer(res, 200, fs.readFileSync(path.join(__dirname, "assistant.html")), "text/html; charset=utf-8"); return true; }
    if (req.method === "GET" && p === "/equipement.js") { envoyer(res, 200, fs.readFileSync(path.join(__dirname, "equipement.js")), "text/javascript; charset=utf-8"); return true; }
    if (req.method === "GET" && p === "/api/reglages") { envoyer(res, 200, etat()); return true; }
    if (req.method === "POST" && p === "/api/reglages/reprendre") {
      if (!json(req)) { envoyer(res, 415, { erreur: "contenu JSON attendu" }); return true; }
      try {
        const tourne = scriptEnCours();
        if (tourne) throw erreur(`« ${tourne.titre} » tourne en ce moment : l'interface doit redémarrer, réessaie à la fin du script.`, null, 409);
        const date = config.reprendreReglagesLisibles();
        journal(`Réglages : dernière version lisible reprise (celle du ${new Date(date).toLocaleString("fr-FR")}) ; le fichier illisible est gardé dans configuration/reglages.json.illisible. Redémarrage.`);
        const r = { ok: true, redemarrage: true };
        res.on("finish", () => { try { apresEnregistrement(r); } catch (e) { journal(`Réglages : ${e.message}`); } });
        envoyer(res, 200, r);
      } catch (e) { envoyer(res, typeof e.code === "number" ? e.code : 409, { erreur: e.message }); }
      return true;
    }
    if (req.method === "POST" && (p === "/api/reglages" || p === "/api/reglages/tester")) {
      if (!json(req)) { envoyer(res, 415, { erreur: "contenu JSON attendu" }); return true; }
      const tester = p.endsWith("/tester");
      lireCorps(req, 200 * 1024).then(async (t) => {
        const o = JSON.parse(t || "{}");
        if (tester) { const f = TESTS[o?.quoi]; if (!f) throw erreur("test inconnu"); return f(o); }
        const r = enregistrer(o);
        // la réponse part d'abord ; le serveur relit ensuite ses réglages, et redémarre si une adresse ou un dossier a changé
        res.on("finish", () => { try { apresEnregistrement(r); } catch (e) { journal(`Réglages : ${e.message}`); } });
        return r;
      }).then((r) => envoyer(res, 200, r))
        .catch((e) => envoyer(res, e.code || (e instanceof SyntaxError ? 400 : 500), { erreur: e.message, etape: e.etape || null }));
      return true;
    }
    return false;
  }

  return { route, requis, etat, ouverte: (p) => OUVERTES.has(p) };
}

// ---------- Installation d'avant le lot 4d : reprise, une seule fois ----------
// Le lot 4d rend neutres des valeurs qui étaient écrites dans le code (pour l'outil diffusé) : lieu du ciel (-> Paris),
// nom de la machine sur l'accueil (NUC -> Serveur), liens par défaut (Cockpit retiré). Une installation reprise au lot 4b
// (« assistant.reprise » : l'installation d'origine) reçoit dans reglages.json les valeurs qu'elle avait, seulement celles qui
// n'y sont pas déjà : son affichage ne change pas. Copie de l'ancien fichier : configuration/reglages.json.avant-4d.
function migrer4d(config) {
  const f = config.FICHIER_REGLAGES, brut = lireJson(f, null);
  if (!brut || typeof brut !== "object" || !brut.assistant?.reprise || brut.accueil !== undefined) return null;
  try { fs.copyFileSync(f, f + ".avant-4d"); } catch (e) { /* la reprise se fait quand même */ }
  const ajouts = { accueil: { machine: "NUC", disque: "SSD du NUC" } };
  // (18/11/2026 : le lieu de l'installation d'origine n'est plus écrit ici ; il est dans ses réglages depuis le lot 4d)
  if (brut.liens === undefined) ajouts.liens = [["Plex", "http://{hote}:32400/web"], ["qBittorrent", "http://{hote}:8080"], ["Cockpit", "https://{hote}:9090"]];
  if (brut.majBaseAuto === undefined) ajouts.majBaseAuto = "chaque dimanche à 23 h 30";
  // anciens dossiers par défaut de config.js (retirés au lot 4d) : écrits s'ils ne l'étaient pas déjà (normalement, ils le sont)
  const env = { ...(brut.env || {}) };
  if (env.QB_ROOTS === undefined) {
    env.QB_ROOTS = JSON.stringify([{ windows: "/mnt/films", conteneur: "/films", type: "films" }, { windows: "/mnt/series", conteneur: "/series", type: "series" }]);
    if (env.CS_FILMS === undefined) env.CS_FILMS = "/mnt/films";
  }
  if (JSON.stringify(env) !== JSON.stringify(brut.env || {})) ajouts.env = env;
  ecrireJson(f, { ...brut, ...ajouts });
  return `Lot 4d : réglages complétés pour garder l'affichage d'avant (${Object.keys(ajouts).join(", ")}). Copie de l'ancien fichier : configuration/reglages.json.avant-4d`;
}

// ---------- Installation d'avant l'étape « Automatismes » (15/11/2026, points 5, 7 et 12 de la revue) : reprise, une seule fois ----------
// Avant : le rangement automatique des séries était actif chez tout le monde, trois sous-dossiers de l'installation d'origine étaient
// ignorés dans le code, et la mise à jour automatique de la base était une tâche planifiée de la machine (texte « majBaseAuto »).
// Une installation déjà configurée garde ce qu'elle avait : ces valeurs sont écrites dans ses réglages, seulement celles qui n'y sont pas.
// Une installation neuve part de zéro (rien de rangé, rien d'ignoré, pas de mise à jour automatique) : l'assistant s'en occupe.
// Copie de l'ancien fichier : configuration/reglages.json.avant-automatismes.
function migrerAutomatismes(config) {
  const f = config.FICHIER_REGLAGES, brut = lireJson(f, null);
  if (!brut || typeof brut !== "object" || Array.isArray(brut) || brut.rangerSeries !== undefined) return null;
  if (!brut.assistant?.fait && !brut.assistant?.reprise) return null; // jamais configurée
  try { fs.copyFileSync(f, f + ".avant-automatismes"); } catch (e) { /* la reprise se fait quand même */ }
  const ajouts = { rangerSeries: true }, notes = ["rangement des séries activé, comme avant"];
  if (brut.dossiersIgnores === undefined) { ajouts.dossiersIgnores = ["Divers", "a_telecharger", "a-telecharger-series"]; notes.push("sous-dossiers ignorés : Divers, a_telecharger, a-telecharger-series, comme avant"); }
  if (brut.majBase === undefined) {
    // « chaque dimanche à 23 h 30 », « chaque jour à 4 h 00 »… : c'est maintenant l'interface qui lance la mise à jour
    const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
    const m = String(brut.majBaseAuto || "").toLowerCase().match(/chaque\s+(jour|dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi)\s+à\s+(\d{1,2})\s*h\s*(\d{2})?/);
    if (m && Number(m[2]) <= 23 && Number(m[3] || 0) <= 59) {
      const heure = `${m[2].padStart(2, "0")}:${m[3] || "00"}`;
      ajouts.majBase = m[1] === "jour" ? { mode: "jour", heure } : { mode: "semaine", jour: JOURS.indexOf(m[1]), heure };
      notes.push(`mise à jour de la base ${brut.majBaseAuto} : lancée maintenant par l'interface (la tâche planifiée de la machine peut être supprimée)`);
    }
  }
  ecrireJson(f, { ...brut, ...ajouts });
  return `Automatismes : réglages complétés pour garder le fonctionnement d'avant (${notes.join(" ; ")}). Copie de l'ancien fichier : configuration/reglages.json.avant-automatismes`;
}

module.exports = { creer, migrer, migrer4d, migrerAutomatismes, hacher, verifier };
