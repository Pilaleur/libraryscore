// comparer-bases.js — vérification après une modification des scripts (refonte, étape 3, 08/11/2026)
// Compare la base du NAS d'avant (base-nas.json.precedent, copie faite automatiquement à chaque mise à jour)
// à la nouvelle (base-nas.json), fichier par fichier, sans tenir compte des dates.
// Si preparer-uploads.avant-3a.json existe : compare aussi les résultats de Préparer les uploads.
// Ne modifie rien. Utilisation : node ~/cross-seed/outils/comparer-bases.js

const fs = require("fs");
const path = require("path");
const DOSSIER = process.env.CS_BASE || path.join(__dirname, "..");
const lire = (nom) => { try { return JSON.parse(fs.readFileSync(path.join(DOSSIER, nom), "utf8")); } catch (e) { return null; } };
const IGNORES = new Set(["date", "vuLe", "majLe", "dureeSecondes", "catalogueLe", "pistesRelues"]);
const propre = (x) => Array.isArray(x) ? x.map(propre) : x && typeof x === "object"
  ? Object.fromEntries(Object.keys(x).sort().filter((k) => !IGNORES.has(k)).map((k) => [k, propre(x[k])])) : x;
const court = (v) => { const s = JSON.stringify(v); return s === undefined ? "(rien)" : s.length > 110 ? s.slice(0, 107) + "..." : s; };

// différences entre deux objets, regroupées par rubrique (« analyse.tmdb », « qbit »…)
function differences(a, b, rubrique, res, nom, profondeur = 0) {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  if (profondeur < 2 && a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[k], b[k], rubrique ? `${rubrique}.${k}` : k, res, nom, profondeur + 1);
    return;
  }
  if (!res.has(rubrique)) res.set(rubrique, []);
  res.get(rubrique).push(`${nom} : ${court(a)} -> ${court(b)}`);
}
function afficher(res, total) {
  if (!res.size) { console.log(`  IDENTIQUES (${total} entrées comparées).`); return; }
  for (const [r, l] of [...res].sort((x, y) => y[1].length - x[1].length)) {
    console.log(`  ${String(l.length).padStart(5)}  ${r}`);
    for (const ex of l.slice(0, 3)) console.log(`           ${ex}`);
  }
}
function comparer(titre, avant, apres, cle, nomDe) {
  console.log(`\n=== ${titre} ===`);
  const A = new Map(avant.map((e) => [cle(e), propre(e)])), B = new Map(apres.map((e) => [cle(e), propre(e)]));
  const disparus = [...A.keys()].filter((k) => !B.has(k)), nouveaux = [...B.keys()].filter((k) => !A.has(k));
  if (disparus.length) console.log(`  ${disparus.length} entrées seulement AVANT (ex. ${disparus.slice(0, 2).map((k) => nomDe(A.get(k))).join(" ; ")})`);
  if (nouveaux.length) console.log(`  ${nouveaux.length} entrées seulement APRÈS (ex. ${nouveaux.slice(0, 2).map((k) => nomDe(B.get(k))).join(" ; ")})`);
  const res = new Map();
  let n = 0;
  for (const [k, a] of A) if (B.has(k)) { n++; differences(a, B.get(k), "", res, nomDe(a)); }
  afficher(res, n);
}

const avant = lire("base-nas.json.precedent"), apres = lire("base-nas.json");
if (!avant || !apres) console.log("Base du NAS : base-nas.json.precedent ou base-nas.json manquant (lance « Mettre à jour la base du NAS »).");
else {
  console.log(`Base d'avant : ${avant.majLe || "?"} (${Object.keys(avant.fichiers || {}).length} fichiers) ; nouvelle : ${apres.majLe || "?"} (${Object.keys(apres.fichiers || {}).length} fichiers).`);
  comparer("Base du NAS (fichier par fichier)", Object.values(avant.fichiers || {}), Object.values(apres.fichiers || {}), (e) => String(e.chemin).normalize("NFC"), (e) => e.nom || e.chemin);
  const ra = propre(avant.resume || {}), rb = propre(apres.resume || {});
  delete ra.analyses; delete rb.analyses; delete ra.renommes; delete rb.renommes; delete ra.disparus; delete rb.disparus;
  if (JSON.stringify(ra) !== JSON.stringify(rb)) console.log(`  Résumé : ${court(ra)}\n       -> ${court(rb)}`);
}
const pa = lire("preparer-uploads.avant-3a.json"), pb = lire("preparer-uploads.json");
if (pa && pb) comparer("Préparer les uploads", pa, pb, (e) => String(e.chemin).normalize("NFC"), (e) => path.basename(String(e.chemin)));
console.log("\nFin de la comparaison (rien n'a été modifié).");
