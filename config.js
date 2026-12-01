// config.js
// Configuration unique des scripts et de l'interface (refonte, lot 3c, 10/11/2026).
//
// Tout est dans le dossier « configuration » à côté des scripts :
//   configuration/reglages.json      réglages (sans secret) : port de l'interface, adresses et dossiers donnés aux scripts
//                                     (QB_URL, QB_ROOTS, CS_FILMS…), prénom de l'accueil, dossier des relevés de température.
//                                     Ancien interface/interface.json.
//   configuration/secrets.json       identifiant et mot de passe qBittorrent, clé TMDB, clé C411, mot de passe de l'interface.
//                                     En CLAIR, lisible seulement par toi (droits 600) : ne jamais le partager.
//                                     Anciens identifiants.json et cle-c411.json.
//   configuration/catalogue-c411.json   œuvres déjà vérifiées sur C411 (écrit par Préparer les uploads, lu par la base du NAS).
//
// Un script lancé à la main (ssh … "node ~/cross-seed/chercher-c411.js") reçoit les mêmes réglages que depuis
// l'interface : les valeurs de reglages.json « env » sont données à process.env (sauf si la variable existe déjà).
//
// Première utilisation : les anciens fichiers sont repris automatiquement, puis rangés dans configuration/avant-3c/
// (à supprimer après vérification : node ~/cross-seed/outils/verifier-3c.js nettoyer). Les anciens journaux sont rangés
// dans journaux/ (voir journaux.js). Compte rendu : configuration/migration-3c.txt.

const fs = require("fs");
const path = require("path");

const BASE = path.resolve(process.env.CS_BASE || __dirname);
const DOSSIER = path.join(BASE, "configuration");
const FICHIER_REGLAGES = path.join(DOSSIER, "reglages.json");
const FICHIER_SECRETS = process.env.CS_SECRETS || path.join(DOSSIER, "secrets.json");
const FICHIER_CATALOGUE = path.join(DOSSIER, "catalogue-c411.json");
const AVANT = path.join(DOSSIER, "avant-3c");
const JOURNAUX = path.join(BASE, "journaux");

// Lot 4d : plus aucun dossier par défaut (avant : /mnt/films et /mnt/series, propres à l'installation d'origine, et CS_FILMS = /mnt/films
// même quand QB_ROOTS en donnait un autre). Les dossiers viennent seulement des réglages (assistant, étape « Dossiers ») ;
// le dossier Films des scripts se déduit de QB_ROOTS. Une installation existante a déjà ses dossiers dans reglages.json.
const DEFAUT = {
  port: 4111,
  env: {
    QB_URL: "http://127.0.0.1:8080",
    QB_ROOTS: "[]",
  },
};
// Noms des secrets (les anciens noms d'identifiants.json sont gardés tels quels)
//   qbitUtilisateur, qbitMotDePasse, tmdbCle, c411Cle, interfaceMotDePasse

const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
function ecrireJson(f, v, mode) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), { encoding: "utf8", ...(mode ? { mode } : {}) });
  if (mode) fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, f);
}
// Un ancien fichier : à sa place d'origine, ou déjà rangé dans configuration/avant-3c/
const ancien = (rel) => [path.join(BASE, rel), path.join(AVANT, rel.replace(/[\\/]/g, "_"))].find((f) => fs.existsSync(f)) || null;

// ---------- Lecture d'après les anciens fichiers (avant la migration, ou si elle n'a pas pu se faire) ----------
function anciensReglages() {
  const f = ancien("interface/interface.json");
  if (!f) return null;
  const r = lireJson(f, null);
  if (!r) return null;
  const { motDePasse, dossierScripts, ...reste } = r; // le mot de passe va dans les secrets ; le dossier des scripts est celui-ci
  return reste;
}
function anciensSecrets() {
  const s = { ...lireJson(ancien("identifiants.json"), {}) };
  const cle = String(lireJson(ancien("cle-c411.json"), {}).cle || "").trim();
  if (cle && !s.c411Cle) s.c411Cle = cle;
  const mdp = lireJson(ancien("interface/interface.json"), {}).motDePasse;
  if (mdp && !s.interfaceMotDePasse) s.interfaceMotDePasse = mdp;
  return s;
}

// ---------- Réglages ----------
// 15/11/2026 (point 5 de la revue) : un reglages.json illisible (modifié à la main : virgule en trop, guillemet oublié…) ne fait
// plus repartir l'outil sur les valeurs par défaut sans rien dire.
//   - À chaque lecture réussie, une copie est gardée : configuration/reglages.json.lisible (seulement si elle a changé).
//   - Fichier illisible : l'outil continue avec cette copie (sans copie : les valeurs par défaut), la page Réglages le dit,
//     et plus rien n'est enregistré par-dessus tant qu'il n'est pas réparé (à la main, ou bouton « Reprendre la dernière version lisible »).
const FICHIER_LISIBLE = FICHIER_REGLAGES + ".lisible";
const FICHIER_ILLISIBLE = FICHIER_REGLAGES + ".illisible";
// -> { absent: true } | { contenu } | { illisible: true, erreur, ligne }
function lireReglages(f = FICHIER_REGLAGES) {
  let texte;
  try { texte = fs.readFileSync(f, "utf8"); } catch (e) { return e.code === "ENOENT" ? { absent: true } : { illisible: true, erreur: e.message, ligne: null }; }
  try {
    const c = JSON.parse(texte);
    if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error("le fichier ne contient pas des réglages");
    return { contenu: c };
  } catch (e) {
    let ligne = Number((e.message.match(/line (\d+)/) || [])[1]) || null;
    const pos = Number((e.message.match(/position (\d+)/) || [])[1]);
    if (!ligne && Number.isFinite(pos) && /position/.test(e.message)) ligne = texte.slice(0, pos).split("\n").length;
    return { illisible: true, erreur: e.message, ligne };
  }
}
// Le contenu du fichier tel qu'il est écrit (sans les valeurs par défaut) ; illisible : sa dernière version lisible, sinon rien
function reglagesBruts() {
  const e = lireReglages();
  if (e.contenu) return e.contenu;
  if (e.absent) return anciensReglages() || {};
  return lireReglages(FICHIER_LISIBLE).contenu || {};
}
function reglages() {
  const r = reglagesBruts();
  return { ...DEFAUT, ...r, env: { ...DEFAUT.env, ...(r.env || {}) } };
}
// -> { illisible: false } ou { illisible: true, erreur, ligne, copie: date de la dernière version lisible (ISO) ou null }
function etatReglages() {
  const e = lireReglages();
  if (!e.illisible) return { illisible: false };
  let copie = null;
  if (lireReglages(FICHIER_LISIBLE).contenu) { try { copie = fs.statSync(FICHIER_LISIBLE).mtime.toISOString(); } catch (x) { /* */ } }
  return { illisible: true, erreur: e.erreur, ligne: e.ligne, copie };
}
// Garde une copie du fichier quand il est lisible (au chargement de ce module, et après chaque enregistrement depuis Réglages)
function garderCopieLisible() {
  try {
    if (!lireReglages().contenu) return;
    const texte = fs.readFileSync(FICHIER_REGLAGES, "utf8");
    let ancien = null; try { ancien = fs.readFileSync(FICHIER_LISIBLE, "utf8"); } catch (e) { /* pas encore de copie */ }
    if (texte === ancien) return;
    const tmp = `${FICHIER_LISIBLE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, texte, "utf8"); fs.renameSync(tmp, FICHIER_LISIBLE);
  } catch (e) { /* dossier non modifiable : la copie est facultative */ }
}
// Bouton « Reprendre la dernière version lisible » : le fichier illisible est gardé à côté (reglages.json.illisible)
function reprendreReglagesLisibles() {
  const e = etatReglages();
  if (!e.illisible) throw new Error("le fichier des réglages est lisible : rien à reprendre");
  if (!e.copie) throw new Error("aucune version lisible n'a été gardée : corrige configuration/reglages.json à la main");
  fs.copyFileSync(FICHIER_REGLAGES, FICHIER_ILLISIBLE);
  const tmp = `${FICHIER_REGLAGES}.${process.pid}.tmp`;
  fs.copyFileSync(FICHIER_LISIBLE, tmp); fs.renameSync(tmp, FICHIER_REGLAGES);
  return e.copie;
}
// Crée reglages.json avec les valeurs par défaut s'il n'existe pas (premier lancement de l'interface)
function creerReglagesSiAbsents() {
  if (!fs.existsSync(FICHIER_REGLAGES)) ecrireJson(FICHIER_REGLAGES, reglages());
}

// ---------- Secrets (relus à chaque appel : le fichier est minuscule) ----------
function secrets() {
  const s = lireJson(FICHIER_SECRETS, null);
  return s && typeof s === "object" ? s : anciensSecrets();
}
function enregistrerSecrets(nouveaux) {
  const s = { ...secrets(), ...nouveaux };
  for (const k of Object.keys(s)) if (s[k] === null) delete s[k];
  ecrireJson(FICHIER_SECRETS, s, 0o600);
  return FICHIER_SECRETS;
}

// ---------- Migration du lot 3c (une seule fois, automatique) ----------
function deplacer(src, dest, rapport, libelle) {
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest)) { rapport.push(`  ${libelle} : déjà à sa nouvelle place, l'ancien est gardé dans avant-3c`); dest = path.join(AVANT, path.basename(src)); }
  fs.renameSync(src, dest);
  rapport.push(`  ${libelle}`);
  return true;
}
const horodatage = (d) => {
  const z = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}h${z(d.getMinutes())}`;
};
const ANCIENS_FICHIERS = ["identifiants.json", "cle-c411.json", "interface/interface.json", "catalogue-c411.json", "rangement-journal.json",
  "remplacements-journal.json", "reorganisation-journal.json", "reorganisation-journal.json.annule", "interface-historique.json"];
function migrer() {
  const marque = path.join(DOSSIER, "migration-3c.txt");
  if (fs.existsSync(marque)) return;
  // Lot 4d : installation neuve (aucun fichier d'avant le lot 3c) : rien à migrer, aucun compte rendu écrit
  if (!ANCIENS_FICHIERS.some((rel) => fs.existsSync(path.join(BASE, rel))) && !fs.readdirSync(BASE).some((n) => /^journal-.+\.txt$/i.test(n))) return;
  // rien d'ancien (installation neuve, banc d'essai vide) : rien à faire, sauf noter que c'est fait
  const verrou = path.join(DOSSIER, ".migration-en-cours");
  try { fs.mkdirSync(DOSSIER, { recursive: true }); fs.mkdirSync(verrou); } catch (e) { return; } // un autre programme s'en occupe
  const rapport = [`Migration du lot 3c (configuration et journaux), ${new Date().toLocaleString("fr-FR")}`];
  try {
    // 1. Réglages et secrets : écrits d'abord, les anciens fichiers ne sont rangés qu'ensuite
    if (!fs.existsSync(FICHIER_REGLAGES)) {
      const r = anciensReglages();
      ecrireJson(FICHIER_REGLAGES, reglages());
      rapport.push(r ? "Réglages repris de interface/interface.json -> configuration/reglages.json" : "Réglages : valeurs par défaut -> configuration/reglages.json");
    }
    if (!fs.existsSync(FICHIER_SECRETS)) {
      const s = anciensSecrets();
      ecrireJson(FICHIER_SECRETS, s, 0o600);
      const noms = { qbitUtilisateur: "identifiant qBittorrent", qbitMotDePasse: "mot de passe qBittorrent", tmdbCle: "clé TMDB", c411Cle: "clé C411", interfaceMotDePasse: "mot de passe de l'interface" };
      const repris = Object.keys(noms).filter((k) => s[k] !== undefined && s[k] !== "").map((k) => noms[k]);
      rapport.push(`Secrets -> configuration/secrets.json (droits 600) : ${repris.length ? repris.join(", ") : "aucun"}`);
    }
    rapport.push("Anciens fichiers rangés dans configuration/avant-3c/ :");
    for (const rel of ["identifiants.json", "cle-c411.json", "interface/interface.json"]) {
      deplacer(path.join(BASE, rel), path.join(AVANT, rel.replace(/[\\/]/g, "_")), rapport, rel);
    }
    // 2. Catalogue C411
    rapport.push("Catalogue :");
    if (!deplacer(path.join(BASE, "catalogue-c411.json"), FICHIER_CATALOGUE, rapport, "catalogue-c411.json -> configuration/catalogue-c411.json")) rapport.push("  (pas de catalogue-c411.json)");
    // 3. Journaux
    rapport.push("Journaux rangés dans journaux/ :");
    let n = 0;
    for (const [src, dest] of [
      ["rangement-journal.json", "rangement.json"],
      ["remplacements-journal.json", "remplacements.json"],
      ["reorganisation-journal.json", "reorganisation.json"],
      ["reorganisation-journal.json.annule", "reorganisation.json.annule"],
      ["interface-historique.json", "historique-actions.json"],
    ]) if (deplacer(path.join(BASE, src), path.join(JOURNAUX, dest), rapport, `${src} -> journaux/${dest}`)) n++;
    for (const nom of fs.readdirSync(BASE)) {
      if (!/^journal-.+\.txt$/i.test(nom)) continue;
      const src = path.join(BASE, nom);
      const dest = path.join(JOURNAUX, `${nom.replace(/\.txt$/i, "")}-${horodatage(fs.statSync(src).mtime)}.txt`); // comme ses archives de journaux/
      if (deplacer(src, dest, rapport, `${nom} -> journaux/${path.basename(dest)}`)) n++;
    }
    if (!n) rapport.push("  (aucun)");
    fs.writeFileSync(marque, rapport.join("\n") + "\n", "utf8");
  } catch (e) {
    rapport.push(`ERREUR : ${e.message} (les anciens fichiers restent lus tant que la migration n'est pas finie)`);
    try { fs.writeFileSync(path.join(DOSSIER, "migration-3c-erreur.txt"), rapport.join("\n") + "\n", "utf8"); } catch (x) { /* */ }
  } finally {
    try { fs.rmdirSync(verrou); } catch (e) { /* */ }
  }
}

if (fs.existsSync(BASE) && !process.env.CS_SANS_MIGRATION) migrer();
garderCopieLisible();

// ---------- Les réglages « env » donnés aux scripts ----------
process.env.CS_BASE = process.env.CS_BASE || BASE;
for (const [k, v] of Object.entries(reglages().env)) if (process.env[k] === undefined && v !== undefined && v !== null) process.env[k] = String(v);

// ---------- Adresses et dossiers communs à tous les scripts (lot 4a : plus aucune valeur par défaut propre à une installation) ----------
// Dossiers Films / Séries : [{ windows, conteneur, type }]. « windows » (ancien nom, gardé) = le chemin vu par les scripts ;
// « local » est accepté comme synonyme (nom utilisé par l'assistant de configuration).
function dossiers() {
  let l;
  try { l = JSON.parse(process.env.QB_ROOTS || DEFAUT.env.QB_ROOTS); } catch (e) { l = JSON.parse(DEFAUT.env.QB_ROOTS); }
  return (Array.isArray(l) ? l : []).filter((d) => d && d.conteneur && (d.windows || d.local))
    .map((d) => (d.windows ? d : { ...d, windows: d.local }));
}
// Le dossier Films où arrivent les nouveaux téléchargements (15/11/2026, point 10 de la revue) : « + qBittorrent » de Rechercher y
// ajoute les torrents (chemin « conteneur » = vu par qBittorrent) et le rangement automatique des séries part de ce dossier.
// Plusieurs dossiers Films : celui de CS_FILMS, sinon le premier. Aucun dossier Films : null (dossier par défaut de qBittorrent).
function dossierFilms() {
  const films = dossiers().filter((d) => d.type === "films" || (!d.type && d.conteneur === "/films"));
  const sansBarre = (x) => String(x || "").replace(/[\\/]+$/, "");
  return films.find((d) => process.env.CS_FILMS && sansBarre(d.windows) === sansBarre(process.env.CS_FILMS)) || films[0] || null;
}
// ---------- Plusieurs dossiers du même type (15/11/2026, point 2 de la revue) ----------
// Avant : chaque script rattachait un fichier au DERNIER dossier de son type (deux dossiers Films : un film du premier était
// cherché, ajouté ou remplacé dans le second). Maintenant, une seule règle pour tous les scripts : un fichier appartient au
// dossier réglé qui contient son chemin ; si plusieurs le contiennent (dossier dans un autre), le plus profond.
// La comparaison se fait dossier par dossier (« /films4k » n'est pas dans « /films ») et sans tenir compte de la façon dont
// les accents sont écrits (« é » en une lettre ou « e » + accent) ; le chemin rendu garde l'écriture du fichier.
const morceaux = (x) => String(x || "").replace(/\\/g, "/").split("/").filter(Boolean);
const memeNom = (a, b) => a === b || a.normalize("NFC") === b.normalize("NFC");
// Chemin de « chemin » à l'intérieur de « racine » (« » si c'est la racine elle-même) ; null s'il n'est pas dedans
function relatifA(racine, chemin) {
  const r = morceaux(racine), c = morceaux(chemin);
  if (c.length < r.length || !r.every((x, k) => memeNom(x, c[k]))) return null;
  return c.slice(r.length).join("/");
}
// Le dossier réglé qui contient ce chemin -> { windows, conteneur, type, i (rang dans dossiers()), rel } ou null.
// cote : "windows" = chemin vu par l'outil (par défaut) ; "conteneur" = chemin vu par qBittorrent.
function dossierDe(chemin, cote = "windows") {
  let m = null, prof = -1;
  dossiers().forEach((d, i) => {
    const rel = relatifA(d[cote], chemin), p = morceaux(d[cote]).length;
    if (rel !== null && p > prof) { m = { ...d, i, rel }; prof = p; }
  });
  return m;
}
// Le dossier d'une entrée de la base du NAS (base-nas.json), d'après son chemin. Chemin hors de tous les dossiers réglés
// (réglages changés depuis la dernière mise à jour de la base) : comme avant, le dernier dossier du type noté dans la base.
function dossierEntree(e) {
  if (!e) return null;
  const d = e.chemin ? dossierDe(e.chemin) : null;
  if (d) return d;
  const l = dossiers();
  let i = -1;
  l.forEach((x, k) => { if (x.type === e.racine) i = k; });
  return i >= 0 && e.rel ? { ...l[i], i, rel: String(e.rel) } : null;
}
const joindre = (racine, rel) => (String(racine).replace(/[\\/]+$/, "") || "") + (rel ? "/" + rel : "") || "/";
// Chemin vu par qBittorrent -> chemin vu par l'outil, et l'inverse (null hors des dossiers réglés)
function versLocal(cheminQbit) { const d = dossierDe(cheminQbit, "conteneur"); return d ? path.join(d.windows, ...d.rel.split("/").filter(Boolean)) : null; }
function versQbit(cheminLocal) { const d = dossierDe(cheminLocal); return d ? joindre(d.conteneur, d.rel) : null; }
const qbUrl = () => process.env.QB_URL || DEFAUT.env.QB_URL;
// Sort de l'ancien fichier après un remplacement (lot D3, 24/11/2026 ; règle 15 du plan du téléchargement automatique) :
// « remplacement » de reglages.json = { supprimer, seuil, vider, jours }.
//   supprimer + seuil : ancien fichier d'une œuvre SUIVIE noté sous le seuil (profil du suivi) supprimé définitivement par Remplacer,
//     seulement si le nouveau fichier est vérifié (sinon : corbeille) ;
//   vider + jours : corbeilles des scripts (.corbeille-scripts) vidées chaque jour des fichiers qui y sont depuis plus de N jours.
const REMPLACEMENT_DEFAUT = { supprimer: true, seuil: 50, vider: true, jours: 7 };
function reglageRemplacement(r = reglages().remplacement) {
  const o = r && typeof r === "object" ? r : {};
  const n = (v, min, max, d) => { const x = Math.round(Number(v)); return Number.isFinite(x) && x >= min && x <= max ? x : d; };
  return { supprimer: o.supprimer !== false, seuil: n(o.seuil, 1, 100, REMPLACEMENT_DEFAUT.seuil),
    vider: o.vider !== false, jours: n(o.jours, 1, 365, REMPLACEMENT_DEFAUT.jours) };
}
// Sous-dossiers ignorés par la base (15/11/2026, point 12 de la revue) : des NOMS de dossiers, où qu'ils soient dans les dossiers
// Films et Séries. Toujours : les dossiers techniques d'un NAS ; plus ceux des réglages (« dossiersIgnores », étape « Dossiers »).
// Avant : Divers, a_telecharger et a-telecharger-series, propres à l'installation d'origine, étaient ignorés chez tout le monde.
const TOUJOURS_IGNORES = ["@eaDir", "#recycle", "#snapshot"];
function nomsIgnores() { const l = reglages().dossiersIgnores; return (Array.isArray(l) ? l : []).map((x) => String(x).trim()).filter(Boolean); }
const dossiersIgnores = () => new Set([...TOUJOURS_IGNORES, ...nomsIgnores()]);

module.exports = { BASE, DOSSIER, FICHIER_REGLAGES, FICHIER_SECRETS, FICHIER_CATALOGUE, JOURNAUX, reglages, creerReglagesSiAbsents, secrets, enregistrerSecrets, dossiers, dossierFilms, qbUrl,
  dossierDe, dossierEntree, relatifA, versLocal, versQbit, reglageRemplacement, REMPLACEMENT_DEFAUT,
  reglagesBruts, etatReglages, garderCopieLisible, reprendreReglagesLisibles, dossiersIgnores, nomsIgnores, TOUJOURS_IGNORES };
