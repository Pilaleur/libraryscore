// identifiants.js
// Module commun aux scripts : connexion à qBittorrent et clé TMDB, avec mémorisation facultative.
//
// Depuis le lot 3c (10/11/2026), les identifiants sont enregistrés dans la configuration unique :
// configuration/secrets.json (voir config.js), en CLAIR et lisible seulement par toi : ne partage jamais ce fichier.
// Les scripts, eux, ne contiennent aucune information personnelle et peuvent être mis à jour ou partagés.

const config = require("./config.js");

const FICHIER = config.FICHIER_SECRETS;
const lire = () => config.secrets();
async function proposerEnregistrement(rl, nouvelles, description) {
  const actuel = lire();
  if (Object.entries(nouvelles).every(([k, v]) => actuel[k] === v)) return;
  const r = (await rl.question(`Enregistrer ${description} ? (o/n) : `)).trim().toLowerCase();
  if (r === "o" || r === "oui") {
    config.enregistrerSecrets(nouvelles);
    console.log(`Enregistré dans ${FICHIER} (lisible seulement par toi).`);
  }
}

// Script lancé par l'interface (tableau de bord, Ma bibliothèque, ou tâche automatique par « curl … /api/lancer ») : server.js
// lui donne CS_INTERFACE=1. Dans ce cas, AUCUN identifiant ni clé n'est demandé (correction du 15/11/2026) : personne ne répond
// à un lancement automatique, et l'action resterait « en cours » en bloquant toutes les autres. Le script s'arrête avec un
// message qui renvoie à Réglages (c'est cette page qui enregistre identifiants et clés depuis le lot 4b).
// Lancé à la main dans un terminal (node <script>.js) : les questions restent posées, comme avant.
const PAR_INTERFACE = process.env.CS_INTERFACE === "1";
const OU_QBIT = "Réglages -> qBittorrent (lien « Réglages » de l'accueil)";
const OU_CLES = "Réglages -> Clés TMDB et C411 (lien « Réglages » de l'accueil)";

// ---------- qBittorrent ----------
// Renvoie le cookie de session ("" si qBittorrent n'exige pas de mot de passe sur ton réseau),
// ou null si la connexion est facultative et a échoué / a été passée. Lève une erreur sinon.
async function connexionQbit(rl, url, { facultatif = false } = {}) {
  const essayer = async (utilisateur, motDePasse) => {
    const rep = await fetch(`${url}/api/v2/auth/login`, {
      method: "POST", headers: { Referer: url },
      body: new URLSearchParams({ username: utilisateur, password: motDePasse }),
    });
    const texte = (await rep.text()).trim();
    const sc = rep.headers.get("set-cookie");
    const cookie = sc ? sc.split(";")[0] : "";
    if ((rep.ok && texte === "Ok.") || rep.status === 204 || (rep.ok && sc && texte !== "Fails.")) return { ok: true, cookie };
    return { ok: false, statut: rep.status, texte };
  };
  // qBittorrent répond-il sans connexion ? (réseau local autorisé sans mot de passe, ou pas de mot de passe du tout)
  let panne = null; // qBittorrent n'a pas répondu du tout
  const sansMotDePasse = async () => {
    try { return (await fetch(`${url}/api/v2/app/version`, { headers: { Referer: url } })).ok; } catch (e) { panne = e; return false; }
  };
  const injoignable = (e) => {
    if (facultatif) { console.log(`qBittorrent injoignable (${e.message}).`); return null; }
    throw new Error(`qBittorrent injoignable à l'adresse ${url} (${e.message}).`);
  };
  const explication = (r) => {
    if (r.texte === "Fails.") return "identifiant ou mot de passe refusé (attention aux majuscules, y compris dans l'identifiant).";
    if (r.statut === 403) return "accès bloqué (403) après plusieurs essais ratés : redémarre qBittorrent, puis réessaie.";
    return `réponse inattendue (code ${r.statut}, texte : "${r.texte}").`;
  };
  const refuse = (texte) => {
    if (facultatif) { console.log(`Connexion à qBittorrent refusée : ${texte}`); return null; }
    throw new Error(`connexion refusée par qBittorrent : ${texte}`);
  };

  // 1. Identifiants enregistrés
  const memo = lire();
  const enregistres = memo.qbitUtilisateur !== undefined && memo.qbitMotDePasse !== undefined;
  let refusEnregistres = null;
  if (enregistres) {
    try {
      const r = await essayer(memo.qbitUtilisateur, memo.qbitMotDePasse);
      if (r.ok) { console.log("Connecté à qBittorrent (identifiants enregistrés)."); return r.cookie; }
      refusEnregistres = r;
    } catch (e) { return injoignable(e); }
  }

  // 2. Sans connexion : avant toute question (qBittorrent sans mot de passe, ou réseau local autorisé)
  if (await sansMotDePasse()) {
    console.log(refusEnregistres ? "Les identifiants qBittorrent enregistrés ont été refusés, mais qBittorrent répond sans mot de passe (ton réseau local est autorisé) : connecté."
      : "Connecté à qBittorrent sans mot de passe (ton réseau local est autorisé).");
    return "";
  }
  if (panne) return injoignable(panne);

  // 3. Lancé par l'interface : pas de question, on s'arrête en disant où corriger
  if (PAR_INTERFACE) {
    if (refusEnregistres) return refuse(`les identifiants enregistrés ne passent pas : ${explication(refusEnregistres)}${refusEnregistres.statut === 403 ? "" : ` Corrige-les dans ${OU_QBIT}.`}`);
    return refuse(`qBittorrent demande un identifiant et un mot de passe, et aucun n'est enregistré : saisis-les dans ${OU_QBIT}.`);
  }

  // 4. Saisie (script lancé à la main dans un terminal)
  if (refusEnregistres) console.log("Les identifiants qBittorrent enregistrés ont été refusés : saisis-les à nouveau.");
  const utilisateur = (await rl.question(`Identifiant de la WebUI qBittorrent${facultatif ? " (Entrée pour passer)" : ""} : `)).trim();
  if (facultatif && !utilisateur) return null;
  const motDePasse = await rl.question("Mot de passe (s'affiche en clair) : ");
  let r;
  try { r = await essayer(utilisateur, motDePasse); } catch (e) { return injoignable(e); }
  if (r.ok) {
    console.log("Connecté à qBittorrent.");
    await proposerEnregistrement(rl, { qbitUtilisateur: utilisateur, qbitMotDePasse: motDePasse }, "l'identifiant et le mot de passe qBittorrent pour ne plus les retaper");
    return r.cookie;
  }
  return refuse(explication(r));
}

// ---------- TMDB ----------
// "valider" : fonction asynchrone qui teste la clé (renvoie true si elle fonctionne)
async function cleTmdb(rl, valider) {
  const memo = lire();
  if (memo.tmdbCle) {
    if (await valider(memo.tmdbCle).catch(() => false)) { console.log("Clé TMDB : enregistrée, valide."); return memo.tmdbCle; }
    if (PAR_INTERFACE) throw new Error(`la clé TMDB enregistrée n'a pas été acceptée (clé refusée, ou TMDB injoignable) : vérifie-la dans ${OU_CLES}.`);
    console.log("La clé TMDB enregistrée a été refusée : saisis-la à nouveau.");
  } else if (PAR_INTERFACE) throw new Error(`aucune clé TMDB enregistrée : saisis-la dans ${OU_CLES}.`);
  for (let essai = 1; essai <= 3; essai++) {
    const cle = (await rl.question("Clé d'API TMDB : ")).trim();
    if (!cle) continue;
    if (await valider(cle).catch(() => false)) {
      console.log("Clé TMDB valide.");
      await proposerEnregistrement(rl, { tmdbCle: cle }, "la clé TMDB pour ne plus la retaper");
      return cle;
    }
    console.log("Clé refusée par TMDB. Vérifie-la (« Clé d'API » ou « Jeton d'accès en lecture » sur themoviedb.org).");
  }
  throw new Error("clé TMDB invalide.");
}

module.exports = { connexionQbit, cleTmdb, FICHIER };
