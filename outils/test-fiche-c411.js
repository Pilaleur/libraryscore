// test-fiche-c411.js
// Test : la clé API C411 donne-t-elle le MediaInfo / le NFO d'une fiche ?
// Une seule requête. N'affiche ni la clé ni aucune valeur sensible : seulement
// le nom des champs, leur taille, et un court extrait du MediaInfo s'il existe.
// Utilisation : node ~/cross-seed/outils/test-fiche-c411.js <infoHash>

const fs = require("fs");
const path = require("path");
const os = require("os");

const hash = (process.argv[2] || "").trim().toLowerCase();
if (!/^[0-9a-f]{40}$/.test(hash)) { console.log("Donne l'infoHash (40 caractères) après le nom du script."); process.exit(1); }

const config = require(path.join(__dirname, "..", "config.js")); // lot 4d : le code est toujours à côté (données : CS_BASE)
const cle = String(config.secrets().c411Cle || "").trim();
if (!cle) { console.log(`Clé C411 introuvable dans ${config.FICHIER_SECRETS}`); process.exit(1); }

(async () => {
  const rep = await fetch(`https://c411.org/api/torrents/${hash}`, { headers: { Authorization: `Bearer ${cle}`, Accept: "application/json" } });
  console.log(`Réponse de C411 : HTTP ${rep.status} ${rep.ok ? "(accepté)" : "(refusé)"}`);
  if (!rep.ok) return;
  const r = await rep.json();
  const item = r?.data && !Array.isArray(r.data) ? r.data : r;

  console.log("\nChamps de la fiche (nom : type, taille) :");
  for (const [k, v] of Object.entries(item || {})) {
    const t = Array.isArray(v) ? `liste de ${v.length}` : v === null ? "vide" : typeof v === "string" ? `texte de ${v.length} caractères` : typeof v;
    console.log(`  ${k} : ${t}`);
  }

  // cherche le MediaInfo et le NFO dans tous les textes de la fiche, même imbriqués
  const textes = [];
  (function parcourir(o, chemin) {
    if (typeof o === "string") textes.push([chemin, o]);
    else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) parcourir(v, chemin ? `${chemin}.${k}` : k);
  })(item, "");
  const mi = textes.find(([, s]) => /Paramètres d'encodage|Encoding settings|Bibliothèque utilisée|Writing library/.test(s));
  const nfo = textes.find(([c]) => /nfo/i.test(c));
  console.log(`\nMediaInfo : ${mi ? `oui, dans le champ « ${mi[0]} »` : "non trouvé"}`);
  console.log(`NFO : ${nfo ? `champ « ${nfo[0]} » (${nfo[1].length} caractères)` : "non trouvé"}`);
  if (mi) {
    const l = mi[1].split(/\r?\n/).find((x) => /Paramètres d'encodage|Encoding settings/.test(x));
    if (l) console.log(`\nExtrait (200 premiers caractères des paramètres) :\n  ${l.slice(0, 200)}`);
  }
})().catch((e) => console.log("Erreur : " + e.message));
