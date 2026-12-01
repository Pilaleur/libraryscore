// server.js
// Interface web (installation d'origine sur un NUC, ou conteneur Docker de l'outil diffusé : lot 4d) : page d'accueil (une tuile par projet), puis les projets :
//   /libraryscore/   LibraryScore : tableau de bord, lancement des scripts, console en direct
//   /sante/        santé du NUC : graphiques des relevés de température (voir sante.js)
//   /libraryscore/recherche   rechercher une œuvre sur C411 et la comparer à ta version (voir recherche-c411.js)
//   /libraryscore/bibliotheque   Ma bibliothèque : tes films et saisons notés, ce qui est à remplacer (voir bibliotheque.js)
//   (18/11/2026 : anciennes adresses /cross-seed/… redirigées vers /libraryscore/…, voir ADRESSE_LS)
//   /favicon.ico, /favicon.svg, /favicon-32.png, /favicon-192.png, /apple-touch-icon.png : icônes (dossier icones/)
//   /reglages      configuration de l'installation : assistant au premier lancement, puis « Réglages » (voir assistant.js, lot 4b)
// Aucune dépendance : seulement Node.js (version 18 ou plus).
//
// Lancement :  node ~/cross-seed/interface/server.js     (ou le service systemd « cross-seed-interface »)
// Puis, depuis un navigateur du réseau local :  http://<adresse de la machine>:4111
//
// Réglages (lot 3c) : configuration/reglages.json du dossier des scripts (voir config.js ; ancien interface/interface.json).
//   "port", "env" (variables données aux scripts : QB_URL, QB_ROOTS, CS_FILMS…),
//   "dossierSante" (facultatif) : dossier des relevés de température (par défaut : ~/sante-nuc),
//   "prenom" (facultatif) : prénom de la salutation de l'accueil (par défaut : le nom d'utilisateur Linux),
//   "lieu" (facultatif, lot 4a) : { "nom", "lat", "lon" } pour le ciel du thème (lever et coucher du soleil) ;
//   "liens" (facultatif, lot 4a) : liens de l'accueil, [["Plex", "http://…:32400/web"], …] ; "{hote}" = l'adresse de la page ;
//   "decor": "masquer" (facultatif, lot 4b) : fond uni sur toutes les pages, sans animation ;
//   "equipement", "profilDefaut", "assistant" (lot 4b) : écrits par la page /reglages (voir assistant.js) ;
//   dans "env" (lot 4b) : "QBIT": "non" = pas de qBittorrent (Rechercher fonctionne, sans « + qBittorrent » ni cross-seed).
// Journaux (lot 3c) : journaux/ du dossier des scripts (voir journaux.js) : un fichier par action lancée,
//   interface-AAAA-MM.txt pour les messages de l'interface, historique-actions.json pour l'historique du tableau de bord.
// Sécurité : à n'ouvrir QUE sur le réseau local (ne jamais rediriger ce port sur la box).
//            Mot de passe : "interfaceMotDePasse" dans configuration/secrets.json (choisi dans l'assistant, enregistré sous forme
//            d'empreinte). Sans mot de passe, l'interface n'ouvre que l'assistant de configuration, sauf sur une installation
//            d'avant le lot 4b qui n'en avait pas ("assistant": { "sansMotDePasse": true } dans reglages.json).

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");

// ---------- Réglages (configuration unique, voir config.js) ----------
// Lot 4d : le dossier du code (CODE : ce dossier-ci et son parent) peut être séparé du dossier des données (config.BASE,
// variable CS_BASE), comme dans l'image Docker (code dans /app, données dans /donnees). Installation d'origine : le même dossier.
const CODE = path.join(__dirname, "..");
const DOCKER = /^(1|oui|yes|true)$/i.test(process.env.CS_DOCKER || "");
const config = require(path.join(CODE, "config.js"));
// Docker : le dossier des données (volume /donnees) doit être modifiable par l'utilisateur du conteneur, sinon rien ne s'enregistre
if (DOCKER) {
  try { fs.mkdirSync(config.BASE, { recursive: true }); fs.accessSync(config.BASE, fs.constants.W_OK); }
  catch (e) {
    const id = typeof process.getuid === "function" ? `${process.getuid()}:${process.getgid()}` : "?";
    console.error(`Le dossier des données (${config.BASE}) n'est pas modifiable par l'utilisateur du conteneur (${id}).`);
    console.error("Sur la machine : crée le dossier « donnees » à côté de docker-compose.yml avant de démarrer, avec pour propriétaire l'utilisateur de la ligne « user: » de docker-compose.yml (voir le README, « Dépannage »).");
    process.exit(1);
  }
}
const J = require(path.join(CODE, "journaux.js"));
try { config.creerReglagesSiAbsents(); } catch (e) { console.log(`Réglages non enregistrés : ${e.message}`); }
const A = require("./assistant.js");
// Installation d'avant le lot 4b : reprise telle quelle, une seule fois (équipement pré-rempli, pas d'assistant imposé)
let noteReprise = null;
try { noteReprise = A.migrer(config); } catch (e) { console.log(`Reprise des réglages (lot 4b) impossible : ${e.message}`); }
// Lot 4d : installation d'avant le lot (l'installation d'origine) : ce qui était écrit dans le code est reporté dans ses réglages, une fois
let noteReprise4d = null;
try { noteReprise4d = A.migrer4d(config); } catch (e) { console.log(`Reprise des réglages (lot 4d) impossible : ${e.message}`); }
// 15/11/2026 : installation d'avant l'étape « Automatismes » de Réglages : ce qu'elle faisait déjà est reporté dans ses réglages, une fois
let noteRepriseAuto = null;
try { noteRepriseAuto = A.migrerAutomatismes(config); } catch (e) { console.log(`Reprise des réglages (automatismes) impossible : ${e.message}`); }
config.garderCopieLisible();
// actions.js lit les réglages (mise à jour automatique) : chargé après les reprises
const { ACTIONS, GROUPES, DOSSIERS_ETAT, PAGES, AVEC_CROSS_SEED } = require("./actions.js");
let R = config.reglages(); // relus après un enregistrement depuis la page /reglages (les adresses et dossiers, eux, demandent un redémarrage)
const NON = /^(non|no|0|false)$/i;
const SANS_QBIT = NON.test(R.env.QBIT || "");            // qBittorrent passé dans l'assistant
const SANS_DOSSIERS = config.dossiers().length === 0;    // aucun dossier Films / Séries
// Mot de passe : relu quand secrets.json change (ligne supprimée à la main = mot de passe oublié : l'assistant revient)
let mdp = { mtime: -1, v: "" };
function motDePasse() {
  let m = 0; try { m = fs.statSync(config.FICHIER_SECRETS).mtimeMs; } catch (e) { /* pas encore de fichier */ }
  if (m !== mdp.mtime) { mdp = { mtime: m, v: config.secrets().interfaceMotDePasse || "" }; acces.clear(); }
  return mdp.v;
}
const acces = new Map(); // en-têtes « Authorization » déjà vérifiés (le calcul de l'empreinte n'est fait qu'une fois par navigateur)
const BASE = config.BASE;
const ctx = {
  base: BASE,
  d: (nom) => path.join(BASE, nom),
  nb: (nom) => { try { return fs.readdirSync(path.join(BASE, nom)).filter((f) => f.toLowerCase().endsWith(".torrent")).length; } catch (e) { return 0; } },
  sansQbit: SANS_QBIT, sansDossiers: SANS_DOSSIERS,
};
const FICHIER_HISTORIQUE = J.chemin("historique-actions.json"); // avant le lot 3c : interface-historique.json
const LISTES = new Set(ACTIONS.filter((a) => a.liste).map((a) => a.liste));

// Projet « Santé du NUC » (relevés de ~/scripts/temperature-nuc.sh) : facultatif depuis le lot 4d (absent de l'outil diffusé)
let sante = null;
if (fs.existsSync(path.join(__dirname, "sante.js"))) {
  try { sante = require("./sante.js").creer({ dossier: path.resolve(R.dossierSante || path.join(BASE, "..", "sante-nuc")) }); }
  catch (e) { console.log(`Page « Santé » désactivée : ${e.message}`); }
}
const AVEC_UPLOADS = fs.existsSync(path.join(CODE, "preparer-uploads.js")); // outil de l'installation d'origine (tuile de l'accueil)

// Page « Rechercher sur C411 » du projet Cross-seed (voir recherche-c411.js) : facultative, l'interface marche sans
let recherche = null;
try {
  recherche = require("./recherche-c411.js").creer({ base: BASE, env: R.env,
    scriptEnCours: () => (enCours ? { script: enCours.action.script, titre: enCours.action.titre } : null),
    journal: messageInterface });
} catch (e) { console.log(`Page « Rechercher sur C411 » désactivée : ${e.message}`); }

// Page « Ma bibliothèque » du projet Cross-seed (voir bibliotheque.js) : facultative, l'interface marche sans
let bibliotheque = null;
try {
  bibliotheque = require("./bibliotheque.js").creer({ base: BASE, journal: messageInterface, qbit: (chemin) => qbitApi(chemin) }); // qbit : nouvelles versions prêtes (lot 3d)
} catch (e) { console.log(`Page « Ma bibliothèque » désactivée : ${e.message}`); }

// Corbeilles des scripts (lot D3, 24/11/2026) : vidage automatique chaque jour (fichiers de plus de 7 jours) et taille (voir corbeille.js)
try {
  require("./corbeille.js").demarrer({ config, base: BASE, journal: messageInterface,
    scriptEnCours: () => (enCours ? { script: enCours.action.script, titre: enCours.action.titre } : null) });
} catch (e) { console.log(`Vidage automatique de la corbeille des scripts désactivé : ${e.message}`); }

// ---------- Script en cours ----------
let enCours = null;      // { action, args, debut, proc }
let sortie = "";         // tout ce que le script a affiché (pour un navigateur qui arrive en cours de route)
const MAX_SORTIE = 600 * 1024;
const abonnes = new Set();
function diffuser(evt) {
  const msg = `data: ${JSON.stringify(evt)}\n\n`;
  for (const r of abonnes) { try { r.write(msg); } catch (e) { /* navigateur fermé */ } }
}
// Messages de l'interface hors action (rangement, Rechercher…) : à l'écran si rien ne tourne, et dans journaux/interface-AAAA-MM.txt
function messageInterface(t) {
  J.ligne("interface", t);
  if (!enCours) ajouterSortie(`\n>>> ${t}\n`);
}
function ajouterSortie(texte) {
  if (enCours && enCours.journal) enCours.journal.ecrire(texte);
  sortie += texte;
  if (sortie.length > MAX_SORTIE) sortie = "[…début coupé…]\n" + sortie.slice(-MAX_SORTIE);
  diffuser({ type: "sortie", texte });
}
function lireHistorique() { try { return JSON.parse(fs.readFileSync(FICHIER_HISTORIQUE, "utf8")); } catch (e) { return []; } }
function noterHistorique(e) {
  const h = lireHistorique();
  h.unshift(e);
  try { fs.writeFileSync(FICHIER_HISTORIQUE, JSON.stringify(h.slice(0, 50), null, 1), "utf8"); } catch (err) { /* */ }
}

// Lot 4c : actions déjà lancées au moins une fois sur cette installation (journaux/actions-lancees.json : id -> date).
// Sert à cocher la case « Simuler » au premier lancement seulement. Fichier absent : repris de l'historique du tableau de bord.
const FICHIER_LANCEES = J.chemin("actions-lancees.json");
function actionsLancees() {
  try { return JSON.parse(fs.readFileSync(FICHIER_LANCEES, "utf8")) || {}; } catch (e) { /* pas encore créé */ }
  const l = {};
  for (const h of lireHistorique()) if (h && h.id && !l[h.id]) l[h.id] = h.debut || h.fin || true;
  return l;
}
function noterLancee(id) {
  const l = actionsLancees();
  if (l[id] && fs.existsSync(FICHIER_LANCEES)) return;
  if (!l[id]) l[id] = new Date().toISOString();
  try { fs.writeFileSync(FICHIER_LANCEES, JSON.stringify(l, null, 1), "utf8"); } catch (e) { /* facultatif */ }
}

function lancer(action, valeurs) {
  const args = action.arguments ? action.arguments(ctx, valeurs) : action.args || [];
  const script = path.join(CODE, action.script);
  if (!fs.existsSync(script)) throw new Error(`script introuvable : ${script}`);
  sortie = "";
  const preparation = action.avantLancement ? action.avantLancement(ctx, valeurs) : "";
  const proc = spawn(process.execPath, [script, ...args], {
    cwd: BASE,
    env: { ...process.env, ...R.env, CS_BASE: BASE, CS_INTERFACE: "1", NO_COLOR: "1", FORCE_COLOR: "0" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  // journal de ce lancement : journaux/<script>-<date>.txt (les 20 derniers de chaque script sont gardés)
  const journal = J.nouveau(path.basename(action.script, ".js"));
  enCours = { action, args, debut: new Date().toISOString(), proc, journal, simulation: args.includes("simulation") && (action.parametres || []).some((p) => p.id === "simuler") };
  noterLancee(action.id);
  diffuser({ type: "debut", id: action.id, titre: action.titre, debut: enCours.debut });
  ajouterSortie(`>>> ${action.titre} (${action.script} ${args.join(" ")})\n${preparation ? preparation + "\n" : ""}\n`);
  proc.stdout.setEncoding("utf8"); proc.stderr.setEncoding("utf8");
  proc.stdout.on("data", ajouterSortie);
  proc.stderr.on("data", ajouterSortie);
  const terminer = (code, signal) => {
    if (!enCours || enCours.proc !== proc) return;
    const fin = new Date().toISOString();
    const libelle = signal ? "arrêté" : code === 0 ? "terminé" : `terminé avec une erreur (code ${code})`;
    ajouterSortie(`\n>>> ${action.titre} : ${libelle}.\n`);
    noterHistorique({ id: action.id, titre: action.titre, debut: enCours.debut, fin, resultat: enCours.simulation ? `${libelle.replace(/\.$/, "")} (simulation)` : libelle, journal: path.basename(enCours.journal.chemin) });
    enCours.journal.fermer();
    enCours = null;
    diffuser({ type: "fin", code, signal, libelle });
    if (redemarrageEnAttente) redemarrer();
  };
  proc.on("close", terminer);
  proc.on("error", (e) => { ajouterSortie(`\nImpossible de lancer le script : ${e.message}\n`); terminer(-1); });
}

// ---------- État pour le tableau de bord ----------
function etat() {
  const date = (f) => { try { return fs.statSync(ctx.d(f)).mtime.toISOString(); } catch (e) { return null; } };
  let uploads = null;
  try {
    const l = JSON.parse(fs.readFileSync(ctx.d("preparer-uploads.json"), "utf8"));
    uploads = {};
    for (const u of l) uploads[u.statut] = (uploads[u.statut] || 0) + 1;
  } catch (e) { /* pas encore lancé */ }
  let base = null;
  try {
    const b = JSON.parse(fs.readFileSync(ctx.d("base-nas.json"), "utf8"));
    base = { majLe: b.majLe, resume: b.resume };
  } catch (e) { /* pas encore construite */ }
  const lancees = actionsLancees();
  return {
    base,
    dossiers: DOSSIERS_ETAT.map(([nom, desc]) => ({ nom, desc, n: ctx.nb(nom) })),
    pages: PAGES.map(([fichier, titre]) => ({ fichier, titre, date: date(fichier) })).filter((p) => p.date),
    groupes: GROUPES,
    actions: ACTIONS.map((a) => ({
      id: a.id, groupe: a.groupe, titre: a.titre, court: a.court, explication: a.explication, avant: a.avant, apres: a.apres,
      resultat: a.resultat && date(a.resultat) ? a.resultat : null, liste: a.liste || null,
      bloque: a.prerequis ? a.prerequis(ctx) : null,
      dernier: lireHistorique().find((h) => h.id === a.id) || null,
      parametres: (a.parametres || []).map((p) => ({ id: p.id, type: p.type, libelle: p.libelle, obligatoire: !!p.obligatoire,
        coche: !!(p.premiereFois && !lancees[a.id]), // lot 4c : « Simuler » cochée au premier lancement de l'action
        choix: typeof p.choix === "function" ? p.choix(ctx) : p.choix || null })),
    })),
    enCours: enCours ? { id: enCours.action.id, titre: enCours.action.titre, debut: enCours.debut } : null,
    historique: lireHistorique().slice(0, 10),
    uploads,
    crossSeed: AVEC_CROSS_SEED, // 18/11/2026 : sans cross-seed (outil diffusé), le tableau de bord ne montre pas l'état C411 de la base
  };
}


// ---------- Accueil : informations du NUC ----------
// qBittorrent : état de la connexion et débits (connexion avec configuration/secrets.json, gardé 15 s)
let cookieQbit = null, cacheQbit = { t: 0, v: null };
async function qbitApi(chemin) {
  if (SANS_QBIT) throw new Error("qBittorrent n'est pas configuré");
  const u = R.env.QB_URL;
  const appel = () => fetch(`${u}/api/v2/${chemin}`, { headers: { Referer: u, ...(cookieQbit ? { Cookie: cookieQbit } : {}) }, signal: AbortSignal.timeout(2500) });
  let rep = await appel();
  if (rep.status === 403) {
    let id = {};
    try { id = config.secrets(); } catch (e) { /* pas d'identifiants */ }
    if (id.qbitUtilisateur !== undefined) {
      const l = await fetch(`${u}/api/v2/auth/login`, { method: "POST", headers: { Referer: u }, body: new URLSearchParams({ username: id.qbitUtilisateur, password: id.qbitMotDePasse || "" }), signal: AbortSignal.timeout(2500) });
      const sc = l.headers.get("set-cookie");
      cookieQbit = sc ? sc.split(";")[0] : null;
      rep = await appel();
    }
  }
  if (!rep.ok) throw new Error(`HTTP ${rep.status}`);
  return rep.json();
}
async function etatQbit() {
  if (SANS_QBIT) return { absent: true };
  if (Date.now() - cacheQbit.t < 15000) return cacheQbit.v;
  let v;
  try {
    const i = await qbitApi("transfer/info");
    v = { joignable: true, connexion: i.connection_status || null, envoi: i.up_info_speed ?? null, reception: i.dl_info_speed ?? null };
  } catch (e) { v = { joignable: /^HTTP/.test(e.message), connexion: null }; } // réponse HTTP = joignable, mais sans accès
  cacheQbit = { t: Date.now(), v };
  return v;
}
// Place sur le NAS et le SSD : lue toutes les 60 s au plus, sans jamais bloquer l'interface si le NAS ne répond pas
const disques = { nas: null, ssd: null };
let disquesEnCours = false, disquesT = 0;
function majDisques() {
  if (disquesEnCours || Date.now() - disquesT < 60000) return;
  disquesEnCours = true; disquesT = Date.now();
  const lire = (c) => fs.promises.statfs(c).then((s) => ({ total: s.blocks * s.bsize, libre: s.bavail * s.bsize })).catch(() => null);
  const stockage = R.env.CS_FILMS || (config.dossiers()[0] || {}).windows;
  Promise.all([stockage ? lire(stockage) : null, lire("/")])
    .then(([nas, ssd]) => { disques.nas = nas; disques.ssd = ssd; })
    .finally(() => { disquesEnCours = false; });
}
majDisques();
// Chiffres de la tuile Cross-seed (fichiers relus seulement quand ils changent)
const cacheFichiers = {};
function lireSiChange(nom, extraire) {
  try {
    const f = ctx.d(nom), st = fs.statSync(f);
    if (!cacheFichiers[nom] || cacheFichiers[nom].mtime !== st.mtimeMs) cacheFichiers[nom] = { mtime: st.mtimeMs, date: st.mtime.toISOString(), v: extraire(JSON.parse(fs.readFileSync(f, "utf8"))) };
    return cacheFichiers[nom];
  } catch (e) { return null; }
}
function chiffresCrossSeed() {
  const b = lireSiChange("base-nas.json", (j) => ({ enPartage: j.resume?.enPartage ?? null, horsQbit: j.resume?.horsQbit ?? null }));
  const u = lireSiChange("preparer-uploads.json", (l) => (Array.isArray(l) ? l.filter((x) => x.statut === "pret").length : null));
  return { baseMaj: b?.date || null, enPartage: b?.v.enPartage ?? null, horsQbit: b?.v.horsQbit ?? null, prets: u ? u.v : null };
}
let systeme = "";
try { systeme = (fs.readFileSync("/etc/os-release", "utf8").match(/^PRETTY_NAME="?([^"\n]*)/m) || [])[1] || ""; } catch (e) { /* */ }
// Prénom : celui des réglages, sinon le nom d'utilisateur Linux (pas dans Docker, ni pour root ou node : ce n'est pas un prénom)
const prenom = () => R.prenom || (() => { try { const n = os.userInfo().username; return DOCKER || /^(root|node)$/.test(n) ? "" : n.charAt(0).toUpperCase() + n.slice(1); } catch (e) { return ""; } })();
// Accueil (lot 4d) : noms affichés de la machine et de son disque (« accueil » de reglages.json  ; installation d'origine : NUC, SSD du NUC)
const accueil = () => ({ machine: String(R.accueil?.machine || "").trim() || "Serveur", disque: String(R.accueil?.disque || "").trim() || "Disque système" });

// Ciel du thème : le lieu des réglages remplace celui écrit dans theme.js (lot 4a ; sans réglage, theme.js tel quel)
function themeJs() {
  const t = fs.readFileSync(path.join(__dirname, "theme.js"), "utf8");
  const l = R.lieu, lat = Number(l?.lat), lon = Number(l?.lon);
  if (!l || l.lat === "" || l.lon === "" || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return t;
  return t.replace(/var LAT = [-\d.]+, LON = [-\d.]+;[^\n]*/, `var LAT = ${lat}, LON = ${lon}; // ${String(l.nom || "réglages").replace(/[\r\n]/g, " ")} (configuration/reglages.json)`);
}
// Décor masqué (lot 4b) : réglage de l'installation, donné à theme.js (aucun décor construit, aucune animation)
const themeServi = () => (R.decor === "masquer" ? themeJs().replace("var SANS_DECOR = false;", "var SANS_DECOR = true;") : themeJs());
const liens = () => (Array.isArray(R.liens) ? R.liens.filter((x) => Array.isArray(x) && x.length === 2).map(([n, u]) => [String(n), String(u)]) : null);

// ---------- Serveur HTTP ----------
function envoyer(res, code, corps, type = "application/json; charset=utf-8") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof corps === "string" || Buffer.isBuffer(corps) ? corps : JSON.stringify(corps));
}
// 18/11/2026 : icônes de l'onglet (logo « pellicule »), servies sans mot de passe (le navigateur les demande seul ; rien de personnel).
// Gardées un jour par le navigateur (les pages, elles, ne sont jamais gardées).
const ICONES = { "/favicon.ico": ["favicon.ico", "image/x-icon"], "/favicon.svg": ["favicon.svg", "image/svg+xml"],
  "/favicon-32.png": ["favicon-32.png", "image/png"], "/favicon-192.png": ["favicon-192.png", "image/png"],
  "/apple-touch-icon.png": ["apple-touch-icon.png", "image/png"] };
function icone(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const i = ICONES[req.url.split("?")[0]];
  if (!i) return false;
  let b;
  try { b = fs.readFileSync(path.join(__dirname, "icones", i[0])); } catch (e) { res.writeHead(404); res.end(); return true; }
  res.writeHead(200, { "Content-Type": i[1], "Content-Length": b.length, "Cache-Control": "max-age=86400" });
  res.end(req.method === "HEAD" ? undefined : b);
  return true;
}
// 18/11/2026 : les pages de LibraryScore sont sous /libraryscore/ (avant : /cross-seed/). Une ancienne adresse (favori, lien
// d'une page de résultats, onglet resté ouvert) est renvoyée vers la nouvelle, avec ses paramètres (?q=…). Redirection 302
// (temporaire) : le navigateur ne la retient pas, rien ne reste bloqué si l'interface revient un jour à une version précédente.
const ADRESSE_LS = "/libraryscore";
function ancienneAdresse(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const brut = url.pathname; // encore encodé (accents, espaces) : repris tel quel dans Location
  let cible = null;
  if (brut === "/cross-seed" || brut.startsWith("/cross-seed/")) cible = ADRESSE_LS + brut.slice("/cross-seed".length);
  else if (brut === "/base") cible = `${ADRESSE_LS}/base`;
  if (!cible) return false;
  res.writeHead(302, { Location: cible + url.search, "Cache-Control": "no-store" });
  res.end();
  return true;
}
const pageHtml = (res, fichier) => envoyer(res, 200, fs.readFileSync(path.join(__dirname, fichier)), "text/html; charset=utf-8");
function lireCorps(req, max = 20 * 1024 * 1024) {
  return new Promise((ok, ko) => {
    let t = "";
    req.setEncoding("utf8");
    req.on("data", (c) => { t += c; if (t.length > max) { ko(new Error("trop gros")); req.destroy(); } });
    req.on("end", () => ok(t));
    req.on("error", ko);
  });
}
function autorise(req) {
  const attendu = motDePasse();
  if (!attendu) return true; // pas de mot de passe : seul l'assistant est ouvert (voir plus bas), sauf installation d'avant le lot 4b
  const h = req.headers.authorization || "";
  if (!h.startsWith("Basic ")) return false;
  if (acces.has(h)) return acces.get(h);
  const [, saisi = ""] = Buffer.from(h.slice(6), "base64").toString("utf8").split(/:(.*)/s);
  const ok = A.verifier(saisi, attendu);
  if (acces.size > 200) acces.clear();
  acces.set(h, ok);
  return ok;
}

// Page /reglages (assistant de configuration, puis réglages) : voir assistant.js
let sansMotDePasseAncien = !!config.reglages().assistant?.sansMotDePasse;
const assistant = A.creer({ config, base: BASE, journal: (t) => messageInterface(t),
  scriptEnCours: () => (enCours ? { script: enCours.action.script, titre: enCours.action.titre } : null),
  apresEnregistrement: (r) => {
    R = config.reglages(); sansMotDePasseAncien = !!R.assistant?.sansMotDePasse; cacheQbit = { t: 0, v: null };
    config.garderCopieLisible();
    if (!r.redemarrage) return;
    // adresse, dossier, clé C411 ou automatisme modifiés : même redémarrage que pour une mise à jour (systemd ou Docker relance l'interface)
    J.ligne("interface", "Réglages modifiés : redémarrage de l'interface.");
    console.log("Réglages modifiés : redémarrage de l'interface. (Lancée à la main : relance-la.)");
    diffuser({ type: "redemarrage" });
    setTimeout(() => process.exit(75), 500);
  } });
// Premier lancement (ou mot de passe supprimé) : rien d'autre que l'assistant tant qu'aucun mot de passe n'est choisi
const assistantRequis = () => !motDePasse() && !sansMotDePasseAncien;

// Vrai si la demande vient d'une page de l'interface elle-même (ou d'un programme sans navigateur : pas d'en-tête Origin).
// Derrière un proxy inverse, l'adresse vue par le navigateur est dans X-Forwarded-Host.
function memeOrigine(req) {
  const o = req.headers.origin;
  if (o === undefined) return true;
  let h;
  try { h = new URL(o).host.toLowerCase(); } catch (e) { return false; } // « null » (page locale, cadre isolé) ou illisible
  const hotes = [req.headers.host, ...String(req.headers["x-forwarded-host"] || "").split(",")].map((x) => String(x || "").trim().toLowerCase()).filter(Boolean);
  return hotes.includes(h);
}

const serveur = http.createServer(async (req, res) => {
  try {
    if (icone(req, res)) return;
    if (!autorise(req)) {
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="LibraryScore", charset="UTF-8"' });
      return res.end("Mot de passe requis.");
    }
    const url = new URL(req.url, "http://x");
    const p = decodeURIComponent(url.pathname);
    if (ancienneAdresse(req, res, url)) return;

    // Sécurité (15/11/2026) : une page d'un autre site, ouverte dans le même navigateur, ne peut plus envoyer d'ordre à l'interface.
    // Le navigateur joint l'en-tête Origin à tout envoi (POST, PUT…) : il doit désigner l'adresse de cette interface.
    // curl, la tâche automatique et les scripts n'envoient pas d'Origin : rien ne change pour eux.
    if (req.method !== "GET" && req.method !== "HEAD" && !memeOrigine(req)) return envoyer(res, 403, { erreur: "Demande refusée : elle vient d'une autre page que l'interface." });

    // ---------- Configuration : assistant au premier lancement, puis « Réglages » ----------
    if (assistantRequis() && !assistant.ouverte(p)) {
      if (req.method === "GET" && !p.startsWith("/api/")) { res.writeHead(302, { Location: "/reglages", "Cache-Control": "no-store" }); return res.end(); }
      return envoyer(res, 403, { erreur: "Configuration à terminer : ouvre la page /reglages." });
    }
    // Fichier des réglages illisible (modifié à la main) : toutes les pages mènent à Réglages, qui l'explique et propose de le réparer.
    // L'outil, lui, continue avec la dernière version lisible (config.js) : les actions et la mise à jour automatique ne sont pas bloquées.
    if (req.method === "GET" && !p.startsWith("/api/") && !assistant.ouverte(p) && config.etatReglages().illisible) { res.writeHead(302, { Location: "/reglages", "Cache-Control": "no-store" }); return res.end(); }
    if (assistant.route(req, res, p, url, envoyer, lireCorps)) return;

    // ---------- Accueil : une tuile par projet ----------
    if (req.method === "GET" && (p === "/" || p === "/index.html" || p === "/accueil")) return pageHtml(res, "accueil.html");
    if (req.method === "GET" && p === "/api/accueil") {
      majDisques();
      return envoyer(res, 200, {
        prenom: prenom(), systeme: DOCKER ? "" : systeme, nom: DOCKER ? "" : os.hostname(), allumeDepuis: Math.round(os.uptime()),
        ...accueil(), projets: { sante: !!sante, uploads: AVEC_UPLOADS, crossSeed: AVEC_CROSS_SEED },
        enCours: enCours ? { id: enCours.action.id, titre: enCours.action.titre, debut: enCours.debut } : null,
        crossSeed: chiffresCrossSeed(),
        sante: sante ? sante.dernier() : null, santeApercu: sante ? sante.apercu() : null,
        qbit: await etatQbit(), disques, liens: liens(),
      });
    }

    // Couleurs communes des pages (mode jour / nuit)
    if (req.method === "GET" && p === "/theme.css") return envoyer(res, 200, fs.readFileSync(path.join(__dirname, "theme.css")), "text/css; charset=utf-8");
    if (req.method === "GET" && p === "/theme.js") return envoyer(res, 200, themeServi(), "text/javascript; charset=utf-8");
    // Formules des notes (qualité brute, écart à ton fichier idéal), communes au serveur et aux pages
    if (req.method === "GET" && p === "/note.js") return envoyer(res, 200, fs.readFileSync(path.join(__dirname, "note.js")), "text/javascript; charset=utf-8");
    // Note de chaque version d'une œuvre (24/11/2026), commune au serveur (téléchargement semi-automatique) et à la page Rechercher
    if (req.method === "GET" && p === "/jugement.js") return envoyer(res, 200, fs.readFileSync(path.join(__dirname, "jugement.js")), "text/javascript; charset=utf-8");
    // Bouton « Suivre… » du téléchargement semi-automatique (24/11/2026), commun à Ma bibliothèque et Rechercher
    if (req.method === "GET" && p === "/suivis.js") return envoyer(res, 200, fs.readFileSync(path.join(__dirname, "suivis.js")), "text/javascript; charset=utf-8");

    // ---------- Projet « Santé du NUC » ----------
    if (sante && sante.route(req, res, p, url, envoyer)) return;

    // ---------- Projet « LibraryScore » (anciennes adresses /cross-seed/… et /base : voir ancienneAdresse) ----------
    if (req.method === "GET" && p === ADRESSE_LS) { res.writeHead(302, { Location: `${ADRESSE_LS}/`, "Cache-Control": "no-store" }); return res.end(); }
    if (req.method === "GET" && p === `${ADRESSE_LS}/`) return pageHtml(res, "index.html");
    // Base du NAS : la page, et les données (base-nas.json) qu'elle affiche
    if (req.method === "GET" && (p === `${ADRESSE_LS}/base` || p === `${ADRESSE_LS}/base/`)) return pageHtml(res, "base.html");
    if (req.method === "GET" && p === "/api/base") {
      const f = ctx.d("base-nas.json");
      if (!fs.existsSync(f)) return envoyer(res, 404, { erreur: "base pas encore construite" });
      // 18/11/2026 : « X-Cross-Seed » dit à la page si les filtres et badges de recherche sur C411 ont un sens ici
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Cross-Seed": AVEC_CROSS_SEED ? "oui" : "non" });
      return fs.createReadStream(f).pipe(res);
    }
    if (req.method === "GET" && p === "/api/etat") return envoyer(res, 200, etat());
    // Rechercher sur C411 : la page /libraryscore/recherche et ses données
    if (recherche && recherche.route(req, res, p, url, envoyer, lireCorps)) return;
    // Ma bibliothèque : la page /libraryscore/bibliotheque et ses données
    if (bibliotheque && bibliotheque.route(req, res, p, url, envoyer)) return;

    if (req.method === "GET" && p === "/api/flux") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(`data: ${JSON.stringify({ type: "reprise", texte: sortie, enCours: enCours ? { id: enCours.action.id, titre: enCours.action.titre, debut: enCours.debut } : null })}\n\n`);
      abonnes.add(res);
      const battement = setInterval(() => { try { res.write(": ok\n\n"); } catch (e) { /* */ } }, 25000);
      req.on("close", () => { abonnes.delete(res); clearInterval(battement); });
      return;
    }

    if (req.method === "POST" && p === "/api/lancer") {
      const { id, valeurs = {} } = JSON.parse((await lireCorps(req)) || "{}");
      if (enCours) return envoyer(res, 409, { erreur: `« ${enCours.action.titre} » tourne déjà : un seul script à la fois.` });
      const a = ACTIONS.find((x) => x.id === String(id));
      if (!a) return envoyer(res, 404, { erreur: "action inconnue" });
      // une recherche de la page « Rechercher sur C411 » en cours : on ne double pas le rythme des requêtes à C411
      if (rechercheGene(a))
        return envoyer(res, 409, { erreur: "Une recherche de la page « Rechercher sur C411 » est en cours : relance dans quelques secondes." });
      const bloque = a.prerequis ? a.prerequis(ctx) : null;
      if (bloque) return envoyer(res, 400, { erreur: bloque });
      for (const prm of a.parametres || []) {
        if (prm.obligatoire && !valeurs[prm.id]) return envoyer(res, 400, { erreur: `À cocher avant de lancer : ${prm.libelle}` });
        if (prm.type === "choix" && !valeurs[prm.id]) return envoyer(res, 400, { erreur: `Choisis : ${prm.libelle}` });
      }
      lancer(a, valeurs);
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && p === "/api/entree") {
      const { texte = "", secret = false } = JSON.parse((await lireCorps(req)) || "{}");
      if (!enCours) return envoyer(res, 409, { erreur: "aucun script en cours" });
      enCours.proc.stdin.write(String(texte).replace(/[\r\n]+/g, " ") + "\n");
      ajouterSortie(`${secret ? "••••••" : texte}\n`);
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && p === "/api/arreter") {
      if (!enCours) return envoyer(res, 409, { erreur: "aucun script en cours" });
      const proc = enCours.proc;
      ajouterSortie("\n>>> Arrêt demandé...\n");
      proc.kill("SIGINT");
      setTimeout(() => { if (enCours && enCours.proc === proc) proc.kill("SIGKILL"); }, 8000);
      return envoyer(res, 200, { ok: true });
    }

    // Listes modifiables depuis la page (ex. séries de l'option 12)
    const mListe = p.match(/^\/api\/liste\/([\w.-]+)$/);
    if (mListe && LISTES.has(mListe[1])) {
      const f = ctx.d(mListe[1]);
      if (req.method === "GET") { let t = ""; try { t = fs.readFileSync(f, "utf8"); } catch (e) { /* */ } return envoyer(res, 200, { texte: t }); }
      if (req.method === "PUT") {
        const { texte = "" } = JSON.parse((await lireCorps(req)) || "{}");
        fs.writeFileSync(f, String(texte).replace(/\r?\n/g, "\r\n"), "utf8");
        return envoyer(res, 200, { ok: true });
      }
    }

    // Corrections de la page « Préparer les uploads » (bouton Enregistrer), écrites directement ici
    if (req.method === "POST" && p === "/api/corrections-page") {
      const corps = await lireCorps(req);
      const o = JSON.parse(corps);
      if (!o || typeof o !== "object" || typeof o.modifs !== "object") return envoyer(res, 400, { erreur: "contenu inattendu" });
      const f = ctx.d("corrections-page.json");
      if (fs.existsSync(f)) fs.copyFileSync(f, f + ".precedent");
      fs.writeFileSync(f, JSON.stringify(o, null, 1), "utf8");
      return envoyer(res, 200, { ok: true, fichier: f });
    }

    // Réorganiser les séries : séries exclues sur la page de simulation
    if (req.method === "POST" && p === "/api/reorganisation-exclus") {
      const { id, exclure } = JSON.parse((await lireCorps(req)) || "{}");
      if (!/^\d+$/.test(String(id))) return envoyer(res, 400, { erreur: "identifiant attendu" });
      const f = ctx.d("reorganisation-exclus.json");
      let l = []; try { l = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { /* */ }
      l = l.map(String).filter((x) => x !== String(id)); if (exclure) l.push(String(id));
      fs.writeFileSync(f, JSON.stringify(l), "utf8");
      return envoyer(res, 200, { ok: true });
    }

    // Ma bibliothèque : œuvres dont tu préfères garder ta version (bouton « Garder ma version »), dans gardes.json
    // (anciennement equivalents-gardes.json : renommé automatiquement la première fois)
    if (p === "/api/gardes") {
      const f = ctx.d("gardes.json"), ancien = ctx.d("equivalents-gardes.json");
      if (!fs.existsSync(f) && fs.existsSync(ancien)) fs.renameSync(ancien, f);
      let gardes = {};
      try { gardes = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { /* aucun pour l'instant */ }
      if (req.method === "GET") return envoyer(res, 200, gardes);
      if (req.method === "POST") {
        const { id, garder, titre = "", annee = "" } = JSON.parse((await lireCorps(req)) || "{}");
        if (!/^(\d+|tv-\d+-\d+|tvall-\d+)$/.test(String(id))) return envoyer(res, 400, { erreur: "identifiant TMDB attendu" });
        if (garder) gardes[id] = { titre: String(titre), annee: String(annee), date: new Date().toISOString() };
        else delete gardes[id];
        fs.writeFileSync(f + ".tmp", JSON.stringify(gardes, null, 1), "utf8");
        fs.renameSync(f + ".tmp", f);
        return envoyer(res, 200, { ok: true, nb: Object.keys(gardes).length });
      }
    }

    // Pages de résultats produites par les scripts
    const mPage = p.match(/^\/pages\/([\w.-]+\.html)$/);
    if (req.method === "GET" && mPage) {
      const f = ctx.d(mPage[1]);
      if (!fs.existsSync(f)) return envoyer(res, 404, "Page pas encore produite.", "text/plain; charset=utf-8");
      return envoyer(res, 200, fs.readFileSync(f), "text/html; charset=utf-8");
    }

    envoyer(res, 404, "Introuvable.", "text/plain; charset=utf-8");
  } catch (e) {
    envoyer(res, 500, { erreur: e.message });
  }
});

// ---------- Mise à jour automatique de la base du NAS (15/11/2026, point 5 de la revue) ----------
// Réglages, étape « Automatismes » : « majBase » { mode: "semaine" | "jour", jour: 0 (dimanche) à 6, heure: "HH:MM" } dans reglages.json.
// L'interface lance elle-même « Mettre à jour la base du NAS » à ce moment-là (heure de la machine ; Docker : variable TZ) :
// plus de tâche planifiée à créer sur la machine, ni de mot de passe écrit dans une crontab.
// Une autre action tourne (ou une recherche de la page Rechercher) : la mise à jour attend qu'elle soit finie, 6 heures au plus.
// La base est déjà en train de se mettre à jour (lancée à la main) : rien à faire. Interface arrêtée à l'heure dite : pas de rattrapage.
// Coût : une comparaison d'heure toutes les 20 secondes.
const rechercheGene = (a) => !!(recherche && recherche.occupe() && /c411(\.js)?["']/.test((() => { try { return fs.readFileSync(path.join(CODE, a.script), "utf8"); } catch (e) { return ""; } })()));
let majCreneau = "", majAttente = 0;
function majAutomatique(maintenant = new Date()) {
  const m = R.majBase;
  if (!m || (m.mode !== "semaine" && m.mode !== "jour")) { majAttente = 0; return; }
  if (!majAttente) {
    const [h, mn] = String(m.heure || "").split(":").map(Number);
    if (maintenant.getHours() !== h || maintenant.getMinutes() !== mn || (m.mode === "semaine" && maintenant.getDay() !== Number(m.jour))) return;
    const creneau = `${maintenant.getFullYear()}-${maintenant.getMonth() + 1}-${maintenant.getDate()} ${m.heure}`;
    if (creneau === majCreneau) return; // déjà traité pendant cette minute
    majCreneau = creneau;
  } else if (Date.now() - majAttente > 6 * 3600 * 1000) { majAttente = 0; messageInterface("Mise à jour automatique de la base : abandonnée pour cette fois (une autre action tournait encore après 6 heures)."); return; }
  const a = ACTIONS.find((x) => x.id === "base");
  if (!a || assistantRequis()) { majAttente = 0; return; }
  const bloque = a.prerequis ? a.prerequis(ctx) : null;
  if (bloque) { majAttente = 0; messageInterface(`Mise à jour automatique de la base impossible : ${bloque}`); return; }
  if (enCours && enCours.action.id === "base") { majAttente = 0; return; } // déjà en cours
  if (enCours || rechercheGene(a) || redemarrageEnAttente) {
    if (!majAttente) { majAttente = Date.now(); J.ligne("interface", `Mise à jour automatique de la base : reportée à la fin de « ${enCours ? enCours.action.titre : "la recherche en cours"} ».`); }
    return;
  }
  majAttente = 0;
  J.ligne("interface", "Mise à jour automatique de la base du NAS (Réglages, étape « Automatismes »).");
  try { lancer(a, {}); } catch (e) { messageInterface(`Mise à jour automatique de la base impossible : ${e.message}`); }
}
setInterval(majAutomatique, 20000).unref();

// ---------- Mise à jour automatique de l'interface ----------
// Quand un fichier .js de ce dossier est remplacé (scp de server.js, actions.js...), l'interface redémarre seule :
// tout de suite si aucun script ne tourne, sinon dès qu'il est fini. Un fichier contenant une erreur est refusé.
// (les scripts du dossier cross-seed, eux, n'ont besoin de rien : la nouvelle version sert au prochain lancement)
// Les pages .html et theme.css sont relues à chaque affichage : les remplacer ne demande aucun redémarrage.
// Surveillance par le système (inotify) : aucun coût tant que rien ne change.
let redemarrageEnAttente = false, minuterie = null;
const modifies = new Set();
function redemarrer() {
  for (const f of modifies) {
    if (!fs.existsSync(path.join(__dirname, f))) continue; // fichier supprimé (nettoyage) : rien à vérifier
    try { require("child_process").execFileSync(process.execPath, ["--check", path.join(__dirname, f)], { stdio: "pipe" }); }
    catch (e) {
      J.ligne("interface", `Nouvelle version de ${f} refusée (erreur dans le fichier).`);
      ajouterSortie(`\n>>> Nouvelle version de ${f} refusée (erreur dans le fichier) : l'interface continue avec l'ancienne.\n${String(e.stderr || e.message).split("\n").slice(0, 4).join("\n")}\n`);
      modifies.clear(); redemarrageEnAttente = false; return;
    }
  }
  ajouterSortie(`\n>>> Nouvelle version de l'interface (${[...modifies].join(", ")}) : redémarrage...\n`);
  J.ligne("interface", `Nouvelle version de l'interface (${[...modifies].join(", ")}) : redémarrage.`);
  diffuser({ type: "redemarrage" });
  setTimeout(() => process.exit(75), 500); // systemd relance le service (Restart=always)
}
try {
  fs.watch(__dirname, (evt, nom) => {
    if (!nom || !/\.js$/.test(nom) || nom.startsWith(".")) return;
    modifies.add(nom);
    clearTimeout(minuterie);
    minuterie = setTimeout(() => { // on attend la fin de la copie
      if (enCours) {
        if (!redemarrageEnAttente) ajouterSortie(`\n>>> Nouvelle version de l'interface reçue : redémarrage à la fin du script en cours.\n`);
        redemarrageEnAttente = true;
      } else redemarrer();
    }, 3000);
  });
} catch (e) { console.log(`Surveillance des mises à jour impossible : ${e.message}`); }

// Rangement automatique des séries ajoutées dans le dossier Films (voir rangement.js)
try {
  if (SANS_QBIT) console.log("Rangement automatique des séries : désactivé (pas de qBittorrent).");
  else if (R.rangerSeries !== true) console.log("Rangement automatique des séries : désactivé (Réglages, étape « Automatismes »).");
  else if (!R.assistant?.fait && !R.assistant?.reprise) { /* installation pas encore configurée : il démarrera après l'assistant */ }
  else require("./rangement.js").demarrer({ base: BASE, env: R.env, journal: messageInterface });
} catch (e) { console.log(`Rangement automatique désactivé : ${e.message}`); }

serveur.listen(R.port, "0.0.0.0", () => {
  console.log(`Interface : http://<adresse-de-la-machine>:${R.port}  (code : ${CODE}, données : ${BASE}${sante ? `, relevés : ${sante.dossier}` : ""})`);
  J.ligne("interface", `Interface démarrée (port ${R.port}).`);
  for (const n of [noteReprise, noteReprise4d, noteRepriseAuto]) if (n) { console.log(n); J.ligne("interface", n); }
  const er = config.etatReglages();
  if (er.illisible) { const t = `ATTENTION : configuration/reglages.json est illisible${er.ligne ? ` (vers la ligne ${er.ligne})` : ""} : ${er.copie ? "l'outil utilise sa dernière version lisible" : "l'outil utilise les réglages par défaut"}. Ouvre la page Réglages pour le réparer.`; console.log(t); J.ligne("interface", t); }
  if (assistantRequis()) console.log(`Configuration à faire : ouvre http://<adresse-de-la-machine>:${R.port} dans un navigateur (assistant de configuration).`);
  else if (!motDePasse()) console.log("Pas de mot de passe : à n'utiliser que sur le réseau local (à définir dans Réglages).");
});
process.on("SIGTERM", () => { if (enCours) enCours.proc.kill("SIGINT"); process.exit(0); });
