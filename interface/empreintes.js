// empreintes.js — la vraie empreinte d'un .torrent, celle que qBittorrent utilise (27/11/2026).
//
// Pourquoi : l'empreinte annoncée par un tracker (Torznab, page de la fiche) n'est pas toujours celle du .torrent qu'il envoie.
// Constaté le 27/11 sur TR4KER et YggReborn : Lilo et Stitch annoncé e412827e… par les deux trackers, alors que le .torrent
// téléchargé sur TR4KER a l'empreinte 04078c41… dans qBittorrent (v1 seule, pas un torrent hybride). Le site modifie le .torrent
// au téléchargement. Avec la mauvaise empreinte, qBittorrent ne retrouvait pas le torrent qu'on venait d'ajouter : jumeaux
// restés à l'arrêt à 0 % (jamais pointés ni vérifiés), puis « erreur HTTP 409 » (déjà présent) aux essais suivants.
//
// Ce module :
//   empreinte(buf)  -> { id, v1, v2 } : id = identifiant du torrent dans qBittorrent (v1 ; pour un torrent v2 ou hybride :
//                      les 40 premiers caractères de l'empreinte v2, comme qBittorrent), v1 = SHA-1 du dictionnaire « info »,
//                      v2 = SHA-256 (seulement pour un torrent v2 ou hybride) ;
//   trouver(liste, e) -> le torrent de torrents/info qui correspond (champ hash, ou infohash_v1 / infohash_v2) ;
//   annonces(buf)   -> adresses d'annonce du .torrent (announce + announce-list) ;
//   fusionner(qbit, id, buf) -> ajoute au torrent déjà présent les adresses d'annonce de ce .torrent (même empreinte réelle
//                      sur deux trackers : un seul torrent dans qBittorrent, qui partage sur les deux) ; renvoie le nombre ajouté ;
//   memoire(base)   -> correspondance empreinte du tracker -> identifiant qBittorrent, gardée dans empreintes.json
//                      (pour que les pages reconnaissent la version comme « dans qBittorrent »).
// Coût : un calcul SHA-1 sur le dictionnaire « info » (quelques dizaines de Ko) par .torrent ajouté ; rien d'autre.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// fin de la valeur bencodée qui commence à i (sans la décoder)
function fin(buf, i) {
  const c = buf[i];
  if (c === 0x69) { const f = buf.indexOf(0x65, i); if (f < 0) throw new Error("fichier .torrent illisible"); return f + 1; } // i…e
  if (c === 0x6c || c === 0x64) { i++; while (buf[i] !== 0x65) { if (i >= buf.length) throw new Error("fichier .torrent illisible"); i = fin(buf, i); } return i + 1; } // l…e, d…e
  const deux = buf.indexOf(0x3a, i);
  if (deux < 0 || !/^\d+$/.test(buf.toString("latin1", i, deux))) throw new Error("fichier .torrent illisible");
  return deux + 1 + Number(buf.toString("latin1", i, deux));
}
// octets exacts du dictionnaire « info » (l'empreinte se calcule sur eux, tels qu'ils sont dans le fichier)
function octetsInfo(buf) {
  if (!Buffer.isBuffer(buf) || buf[0] !== 0x64) throw new Error("ce n'est pas un fichier .torrent");
  let i = 1;
  while (buf[i] !== 0x65 && i < buf.length) {
    const finCle = fin(buf, i);
    const cle = buf.toString("latin1", buf.indexOf(0x3a, i) + 1, finCle);
    const finVal = fin(buf, finCle);
    if (cle === "info") return buf.subarray(finCle, finVal);
    i = finVal;
  }
  throw new Error("fichier .torrent sans « info »");
}
function empreinte(buf) {
  const info = octetsInfo(buf);
  const v1 = crypto.createHash("sha1").update(info).digest("hex");
  // « meta version » 2 = torrent v2 ou hybride : qBittorrent l'identifie par son empreinte v2 (tronquée à 40 caractères)
  const v2 = /12:meta versioni2e/.test(info.toString("latin1")) ? crypto.createHash("sha256").update(info).digest("hex") : null;
  return { id: v2 ? v2.slice(0, 40) : v1, v1, v2 };
}
const min = (x) => String(x || "").toLowerCase();
function trouver(liste, e) {
  if (!Array.isArray(liste) || !e) return null;
  return liste.find((t) => min(t.hash) === e.id || (e.v1 && min(t.infohash_v1) === e.v1) || (e.v2 && min(t.infohash_v2) === e.v2)) || null;
}
function annonces(buf) {
  const { bdecode } = require("./partages-auto.js");
  const t = bdecode(buf);
  const l = [];
  if (Buffer.isBuffer(t.announce)) l.push(t.announce.toString("utf8"));
  for (const niveau of Array.isArray(t["announce-list"]) ? t["announce-list"] : []) for (const u of Array.isArray(niveau) ? niveau : []) if (Buffer.isBuffer(u)) l.push(u.toString("utf8"));
  return [...new Set(l.map((u) => u.trim()).filter((u) => /^(https?|udp):\/\//i.test(u)))];
}
async function fusionner(qbit, id, buf) {
  const voulues = annonces(buf);
  if (!voulues.length) throw new Error("aucune adresse d'annonce dans le .torrent");
  const deja = new Set(((await qbit("torrents/trackers", { params: { hash: id } })) || []).map((x) => String(x.url || "").trim()));
  const manquantes = voulues.filter((u) => !deja.has(u));
  if (manquantes.length) await qbit("torrents/addTrackers", { corps: new URLSearchParams({ hash: id, urls: manquantes.join("\n") }) });
  return manquantes.length;
}

// empreinte du tracker -> identifiant qBittorrent (seulement quand elles diffèrent) ; 5 000 dernières gardées
function memoire(base) {
  const FICHIER = path.join(base, "empreintes.json");
  let m = null;
  const charger = () => { if (!m) { try { m = JSON.parse(fs.readFileSync(FICHIER, "utf8")); } catch (e) { m = {}; } if (!m || typeof m !== "object") m = {}; } return m; };
  return {
    noter(hTracker, id) {
      hTracker = min(hTracker); id = min(id);
      if (!/^[0-9a-f]{40}$/.test(hTracker) || !/^[0-9a-f]{40}$/.test(id) || hTracker === id) return;
      const o = charger();
      if (o[hTracker] === id) return;
      o[hTracker] = id;
      const cles = Object.keys(o);
      if (cles.length > 5000) for (const k of cles.slice(0, cles.length - 5000)) delete o[k];
      try { fs.writeFileSync(FICHIER + ".tmp", JSON.stringify(o), "utf8"); fs.renameSync(FICHIER + ".tmp", FICHIER); } catch (e) { /* facultatif */ }
    },
    id: (h) => charger()[min(h)] || min(h),
    // identifiant qBittorrent -> empreintes des trackers qui y mènent
    alias() { const r = new Map(); for (const [h, id] of Object.entries(charger())) { if (!r.has(id)) r.set(id, []); r.get(id).push(h); } return r; },
  };
}

module.exports = { empreinte, trouver, annonces, fusionner, memoire, octetsInfo };
