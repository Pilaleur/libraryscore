// memoire-versions.js — mémoire durable des versions relevées par la page Rechercher (lot vitesse B, 24/11/2026).
//
// Avant : versions d'une œuvre gardées 24 h, puis oubliées (400 œuvres au plus pour C411, 600 pour les autres trackers).
// Maintenant : gardées 1 an après leur dernier relevé (10 000 œuvres au plus par fichier, les plus anciennes oubliées d'abord).
// La page affiche tout de suite les versions d'avant (« résultats d'il y a 3 jours »), puis seule la liste Torznab est
// redemandée (1 requête par tracker et par œuvre) quand le relevé a plus de 24 h : nouvelles versions ajoutées, seeders à jour,
// versions retirées du tracker oubliées. Les fiches déjà lues (fiches-c411.js) ne sont jamais relues.
//
// Mêmes fichiers et même format qu'avant (Ma bibliothèque les lit) :
//   recherche-c411-cache.json   "movie|<id>" / "tv|<id>" / "pack|<saga>" -> { date, source, liste: [{ titre, taille, seeders, hash, page }] }
//   recherche-autres-cache.json "<tracker>|movie|<id>" -> { date, requetes, liste: [{ titre, taille, seeders, hash, page, ref, lien }] }
// Lien de téléchargement YggReborn : gardé SANS la passkey (remplacée par « {passkey} », remise au moment du téléchargement),
// pour qu'aucun fichier de données ne la contienne (prépare le catalogue des nouveautés du lot C, jamais partagé).
//
// Lu une fois au démarrage, gardé en mémoire avec un index par empreinte (avant : le fichier entier relu à chaque usage),
// écrit 3 s après le dernier changement (et tout de suite quand l'interface s'arrête ou redémarre).
// Coût : environ 3 à 6 Ko par œuvre sur le disque (1 000 œuvres ≈ 5 Mo), deux à trois fois plus en mémoire vive ;
// une écriture du fichier après chaque recherche qui a interrogé un tracker.

const fs = require("fs");

const JOUR = 24 * 3600 * 1000;

function creer({ fichier, garderJours = 365, max = 10000, nettoyer = null, journal = () => {} }) {
  let donnees = {};
  const index = new Map(); // empreinte -> Set de clés (une version peut être sous un film et sous le pack de sa saga)
  const age = (e) => Date.now() - (Date.parse(e?.date) || 0);

  function indexer(cle, entree, ajouter) {
    for (const v of entree?.liste || []) {
      const h = String(v.hash || "").toLowerCase();
      if (!h) continue;
      if (ajouter) { if (!index.has(h)) index.set(h, new Set()); index.get(h).add(cle); }
      else { const s = index.get(h); if (s) { s.delete(cle); if (!s.size) index.delete(h); } }
    }
  }

  let change = false;
  try { donnees = JSON.parse(fs.readFileSync(fichier, "utf8")) || {}; } catch (e) { donnees = {}; }
  if (typeof donnees !== "object" || Array.isArray(donnees)) donnees = {};
  for (const [cle, e] of Object.entries(donnees)) {
    if (!e || !Array.isArray(e.liste) || age(e) > garderJours * JOUR) { delete donnees[cle]; change = true; continue; }
    if (nettoyer) { const n = nettoyer(e); if (n !== e) { donnees[cle] = n; change = true; } }
    indexer(cle, donnees[cle], true);
  }

  // ---------- écriture ----------
  let minuteur = null, sale = false;
  function enregistrer() {
    clearTimeout(minuteur); minuteur = null;
    if (!sale) return;
    sale = false;
    try { fs.writeFileSync(fichier + ".tmp", JSON.stringify(donnees), "utf8"); fs.renameSync(fichier + ".tmp", fichier); }
    catch (e) { journal(`Rechercher : versions non enregistrées dans ${fichier.split(/[\\/]/).pop()} (${e.message})`); }
  }
  function plusTard() {
    sale = true;
    if (!minuteur) { minuteur = setTimeout(enregistrer, 3000); minuteur.unref?.(); }
  }
  process.on("exit", enregistrer); // arrêt du service, redémarrage après une mise à jour : rien de perdu
  if (change) plusTard();

  function ecrire(cle, entree) {
    if (nettoyer) entree = nettoyer(entree);
    if (donnees[cle]) indexer(cle, donnees[cle], false);
    delete donnees[cle]; // remis à la fin : l'ordre du fichier suit l'ordre des relevés
    donnees[cle] = entree;
    indexer(cle, entree, true);
    const cles = Object.keys(donnees);
    if (cles.length > max) {
      for (const c of cles.sort((a, b) => (Date.parse(donnees[a].date) || 0) - (Date.parse(donnees[b].date) || 0)).slice(0, cles.length - max)) {
        indexer(c, donnees[c], false); delete donnees[c];
      }
    }
    plusTard();
  }

  // filtre(cle) : clés acceptées (ex. pas les packs) ; -> { cle, v } ou null
  function parHash(h, filtre = null) {
    const s = index.get(String(h || "").toLowerCase());
    if (!s) return null;
    for (const cle of s) {
      if (filtre && !filtre(cle)) continue;
      const v = (donnees[cle]?.liste || []).find((x) => String(x.hash || "").toLowerCase() === String(h).toLowerCase());
      if (v) return { cle, v };
    }
    return null;
  }

  return {
    lire: (cle) => donnees[cle],
    ecrire, parHash, enregistrer,
    taille: () => Object.keys(donnees).length,
    cles: () => Object.keys(donnees), // lot vitesse C : œuvres déjà cherchées, suivies par la surveillance des nouveautés
    age,
  };
}

module.exports = { creer, JOUR };
