// journaux.js
// Tous les journaux dans un seul dossier, ~/cross-seed/journaux/, avec rotation (refonte, lot 3c, 10/11/2026).
//
//   <script>-AAAA-MM-JJ_HHhMM.txt   tout ce qu'a affiché une action lancée depuis l'interface (un fichier par lancement),
//                                    ou le journal d'un script lancé à la main (ex. chercher-c411-….txt)
//   interface-AAAA-MM.txt           messages de l'interface hors action (rangement automatique, ajouts depuis Rechercher,
//                                    redémarrages…), un fichier par mois
//   rangement.json, remplacements.json, reorganisation.json, historique-actions.json
//                                    journaux structurés (lus par les scripts : ne pas les modifier à la main)
//
// Rotation : pour chaque sorte de journal .txt, les 20 plus récents sont gardés ; au-delà de 100 Mo en tout,
// les plus anciens sont supprimés. Les journaux .json gardent leurs dernières entrées (voir chaque script).

const fs = require("fs");
const path = require("path");
const config = require("./config.js");

const DOSSIER = config.JOURNAUX;
const GARDER = 20;                  // fichiers .txt gardés par sorte de journal
const MAX_OCTETS = 100 * 1024 ** 2; // taille totale maximale des .txt
const z = (x) => String(x).padStart(2, "0");
const horodatage = (d = new Date()) => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}h${z(d.getMinutes())}`;
const SUFFIXE = /-\d{4}-\d{2}(-\d{2}_\d{2}h\d{2})?(-\d+)?\.txt$/;

function chemin(nom) {
  fs.mkdirSync(DOSSIER, { recursive: true });
  return path.join(DOSSIER, nom);
}

// Rotation des .txt du dossier
function ranger() {
  let fichiers;
  try { fichiers = fs.readdirSync(DOSSIER).filter((n) => n.endsWith(".txt")); } catch (e) { return; }
  const infos = [];
  for (const n of fichiers) {
    try { const st = fs.statSync(path.join(DOSSIER, n)); if (st.isFile()) infos.push({ n, t: st.mtimeMs, o: st.size, sorte: n.replace(SUFFIXE, "") }); } catch (e) { /* */ }
  }
  infos.sort((a, b) => b.t - a.t);
  const parSorte = {}, garde = [];
  for (const f of infos) {
    parSorte[f.sorte] = (parSorte[f.sorte] || 0) + 1;
    if (parSorte[f.sorte] > GARDER) { try { fs.rmSync(path.join(DOSSIER, f.n)); } catch (e) { /* */ } } else garde.push(f);
  }
  let total = 0;
  for (const f of garde) { total += f.o; if (total > MAX_OCTETS) { try { fs.rmSync(path.join(DOSSIER, f.n)); } catch (e) { /* */ } } }
}

// Nouveau journal .txt pour un lancement : { chemin, ecrire(texte), fermer() }
function nouveau(sorte) {
  let f = chemin(`${sorte}-${horodatage()}.txt`), k = 1;
  while (fs.existsSync(f)) f = chemin(`${sorte}-${horodatage()}-${k++}.txt`);
  let fd = null;
  try { fd = fs.openSync(f, "a"); } catch (e) { /* journal facultatif */ }
  ranger();
  return {
    chemin: f,
    ecrire: (t) => { if (fd !== null) try { fs.writeSync(fd, t); } catch (e) { /* */ } },
    fermer: () => { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* */ } fd = null; },
  };
}

// Une ligne datée dans le journal du mois d'une sorte (ex. « interface »)
let moisRange = "";
function ligne(sorte, texte) {
  const d = new Date();
  const mois = `${d.getFullYear()}-${z(d.getMonth() + 1)}`;
  try {
    fs.appendFileSync(chemin(`${sorte}-${mois}.txt`), `[${d.toLocaleString("fr-FR")}] ${String(texte).trim()}\n`, "utf8");
    if (moisRange !== mois) { moisRange = mois; ranger(); }
  } catch (e) { /* facultatif */ }
}

// Journal .json (liste) : lu, complété, limité aux N dernières entrées
function lireListe(nom) { try { const l = JSON.parse(fs.readFileSync(chemin(nom), "utf8")); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
function ecrireListe(nom, liste, max) {
  const f = chemin(nom), tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(max ? liste.slice(-max) : liste, null, 1), "utf8");
  fs.renameSync(tmp, f);
}

module.exports = { DOSSIER, chemin, nouveau, ligne, ranger, lireListe, ecrireListe, horodatage };
