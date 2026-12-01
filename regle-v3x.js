// regle-v3x.js — règle de seed de V3X dans qBittorrent (28/11/2026, réponse du staff de V3X).
//
// Règle du site (hit and run) : 48 h de seed dans les 14 jours. Le staff demande que l'outil ne mette JAMAIS en pause ni ne retire
// un torrent V3X avant ses 48 h de seed. Ce module sert à tous les scripts qui arrêtent ou retirent un torrent :
//   - estV3x(t) : le torrent est-il sur V3X ? Empreinte d'un .torrent téléchargé sur V3X par l'outil (noterTorrent, appelé par
//     autres-trackers.js : v3x-torrents.json, qui garde aussi les adresses d'annonce de V3X), sinon son tracker dans torrents/info,
//     sinon la liste de ses trackers (un torrent peut en avoir plusieurs : même fichier sur C411 et V3X, empreintes.js « fusionner ») ;
//   - resteSeed(t) : secondes de seed qui manquent pour arriver à 48 h (0 : rien ne retient le torrent) ;
//   - protection des limites de partage : quand les réglages de qBittorrent (ratio, durée de partage, durée d'inactivité)
//     peuvent arrêter un torrent avant 48 h, chaque torrent V3X qui n'a pas ses 48 h passe en « sans limite » ; une fois ses 48 h
//     atteintes, il revient aux réglages généraux de qBittorrent. Seuls les torrents réglés sur les limites générales (-2) sont
//     touchés : une limite posée à la main n'est jamais changée. Torrents protégés : v3x-seed.json (dossier des données).
// Coût : un passage toutes les 15 min dans l'interface (deux requêtes à qBittorrent), seulement quand une clé V3X est enregistrée.

const fs = require("fs");
const path = require("path");

const SEED_MIN = 48 * 3600;           // secondes de seed exigées par V3X
const GARDER = 2000;                  // empreintes V3X gardées (les plus récentes)

// ---------- Torrents V3X connus (v3x-torrents.json, dossier des données) ----------
const fichierConnus = () => path.join(require("./config.js").BASE, "v3x-torrents.json");
let connus = null, connusLe = 0;
function lireConnus() {
  let mt = 0; try { mt = fs.statSync(fichierConnus()).mtimeMs; } catch (e) { /* pas encore de fichier */ }
  if (!connus || mt !== connusLe) {
    try { connus = JSON.parse(fs.readFileSync(fichierConnus(), "utf8")); } catch (e) { connus = null; }
    if (!connus || typeof connus !== "object") connus = {};
    if (!connus.hashes || typeof connus.hashes !== "object") connus.hashes = {};
    if (!Array.isArray(connus.hotes)) connus.hotes = [];
    connusLe = mt;
  }
  return connus;
}
const hoteDe = (u) => { try { return new URL(String(u)).hostname.toLowerCase(); } catch (e) { return null; } };
const estUrlV3x = (u) => /(^|[/.@-])v3x\.(club|tw)([/:?]|$)/i.test(String(u || "")) || (!!u && lireConnus().hotes.includes(hoteDe(u)));
// .torrent téléchargé sur V3X : son empreinte (celle de qBittorrent) et ses adresses d'annonce sont retenues
function noterTorrent(buf) {
  try {
    const EMP = require("./interface/empreintes.js");
    const id = EMP.empreinte(Buffer.from(buf)).id, o = lireConnus();
    o.hashes[id] = new Date().toISOString();
    const cles = Object.keys(o.hashes);
    if (cles.length > GARDER) for (const k of cles.slice(0, cles.length - GARDER)) delete o.hashes[k];
    for (const u of EMP.annonces(Buffer.from(buf))) { const h = hoteDe(u); if (h && !o.hotes.includes(h)) o.hotes.push(h); }
    fs.writeFileSync(fichierConnus() + ".tmp", JSON.stringify(o), "utf8"); fs.renameSync(fichierConnus() + ".tmp", fichierConnus());
    connusLe = fs.statSync(fichierConnus()).mtimeMs;
    return id;
  } catch (e) { return null; }
}
const connu = (h) => !!lireConnus().hashes[String(h || "").toLowerCase()];

// t : un torrent de torrents/info ; trackers(hash) -> liste de torrents/trackers (facultatif : seulement si t.tracker est vide)
async function estV3x(t, trackers = null) {
  if (!t) return false;
  if (connu(t.hash) || estUrlV3x(t.tracker)) return true;
  if (!trackers) return false;
  try { return (await trackers(t.hash) || []).some((x) => estUrlV3x(x.url)); } catch (e) { return false; }
}
// secondes de seed qui manquent (le torrent doit être complet pour compter du seed)
const resteSeed = (t) => Math.max(0, SEED_MIN - (Number(t?.seeding_time) || 0));
const heureFr = (ms) => new Date(ms).toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
// texte pour un journal ou une page : « en seed sur V3X depuis 17 h, 48 h exigées : à retirer à partir du sam. 30/11 09:12 »
function texteAttente(t) {
  const fait = Math.floor((Number(t?.seeding_time) || 0) / 3600);
  return `en seed sur V3X depuis ${fait} h, 48 h exigées par V3X : à retirer à partir du ${heureFr(Date.now() + resteSeed(t) * 1000)} (si le torrent reste démarré)`;
}

// Limites générales de qBittorrent qui peuvent arrêter un torrent avant 48 h de seed
function limitesRisquees(p) {
  if (!p || typeof p !== "object") return false;
  const min = SEED_MIN / 60;
  return !!(p.max_ratio_enabled && Number(p.max_ratio) >= 0)
    || !!(p.max_seeding_time_enabled && Number(p.max_seeding_time) >= 0 && Number(p.max_seeding_time) < min)
    || !!(p.max_inactive_seeding_time_enabled && Number(p.max_inactive_seeding_time) >= 0 && Number(p.max_inactive_seeding_time) < min);
}

// Protection des limites de partage. d : { base, journal, actif() -> bool, get(chemin, params) -> json, post(chemin, params) }
function creer(d) {
  const FICHIER = path.join(d.base, "v3x-seed.json");
  const lire = () => { try { const o = JSON.parse(fs.readFileSync(FICHIER, "utf8")); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } };
  const ecrire = (o) => { try { fs.writeFileSync(FICHIER + ".tmp", JSON.stringify(o, null, 1), "utf8"); fs.renameSync(FICHIER + ".tmp", FICHIER); } catch (e) { /* refait au passage suivant */ } };
  const log = (t) => d.journal(`V3X : ${t}`);
  const limites = (hashes, ratio, temps) => d.post("torrents/setShareLimits", { hashes, ratioLimit: String(ratio), seedingTimeLimit: String(temps), inactiveSeedingTimeLimit: String(temps) });
  const general = (t) => Number(t.ratio_limit ?? -2) === -2 && Number(t.seeding_time_limit ?? -2) === -2 && Number(t.inactive_seeding_time_limit ?? -2) === -2;
  let enCours = false;
  // un passage : protège les torrents V3X qui n'ont pas leurs 48 h, rend les autres aux limites générales
  async function passer() {
    if (enCours || !d.actif()) return;
    enCours = true;
    try {
      const prot = lire();
      const ts = await d.get("torrents/info");
      if (!Array.isArray(ts)) return;
      const par = new Map(ts.map((t) => [String(t.hash).toLowerCase(), t]));
      let change = false;
      // 1. rendus aux limites générales : 48 h atteintes, ou torrent retiré
      const rendre = [];
      for (const h of Object.keys(prot)) {
        const t = par.get(h);
        if (!t) { delete prot[h]; change = true; continue; }
        if (resteSeed(t) === 0) { rendre.push(h); delete prot[h]; change = true; }
      }
      if (rendre.length) { await limites(rendre.join("|"), -2, -2); log(`${rendre.length} torrent${rendre.length > 1 ? "s" : ""} arrivé${rendre.length > 1 ? "s" : ""} à 48 h de seed : rendu${rendre.length > 1 ? "s" : ""} aux limites de partage de qBittorrent.`); }
      // 2. protégés : seulement si les limites générales peuvent arrêter un torrent avant 48 h
      const risque = limitesRisquees(await d.get("app/preferences").catch(() => null));
      if (risque) {
        const nouveaux = ts.filter((t) => { const h = String(t.hash).toLowerCase(); return !prot[h] && general(t) && resteSeed(t) > 0 && (connu(h) || estUrlV3x(t.tracker)); });
        if (nouveaux.length) {
          await limites(nouveaux.map((t) => t.hash).join("|"), -1, -1);
          for (const t of nouveaux) prot[String(t.hash).toLowerCase()] = { le: new Date().toISOString(), nom: t.name };
          change = true;
          log(`${nouveaux.length} torrent${nouveaux.length > 1 ? "s" : ""} V3X passé${nouveaux.length > 1 ? "s" : ""} en partage « sans limite » jusqu'à ses 48 h de seed (tes limites de partage de qBittorrent l'arrêteraient avant).`);
        }
      }
      if (change) ecrire(prot);
    } catch (e) { /* qBittorrent injoignable : passage suivant */ }
    finally { enCours = false; }
  }
  // tout de suite après l'ajout d'un torrent V3X (son tracker n'est pas encore connu de qBittorrent)
  async function proteger(hash) {
    try {
      if (!d.actif() || !limitesRisquees(await d.get("app/preferences"))) return false;
      const h = String(hash).toLowerCase(), prot = lire();
      if (prot[h]) return true;
      await limites(h, -1, -1);
      prot[h] = { le: new Date().toISOString() };
      ecrire(prot);
      return true;
    } catch (e) { return false; }
  }
  return { passer, proteger, proteges: () => lire() };
}

module.exports = { SEED_MIN, estUrlV3x, estV3x, noterTorrent, connu, resteSeed, texteAttente, limitesRisquees, creer };
