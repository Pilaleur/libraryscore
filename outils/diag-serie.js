// Diagnostic : d'où viennent les épisodes d'une série dans la base du NAS (dossier, saison, partage, identification)
// Lancement sur le NUC :  node ~/cross-seed/outils/diag-serie.js 85937
const fs = require("fs"), path = require("path");
const id = Number(process.argv[2]);
const base = JSON.parse(fs.readFileSync(path.join(process.env.CS_BASE || path.join(__dirname, ".."), "base-nas.json"), "utf8")); // données : CS_BASE (lot 4d)
const l = Object.values(base.fichiers).filter((e) => e.analyse?.tmdb?.id === id);
const go = (o) => (o / 1e9).toFixed(2) + " Go";
console.log(`${l.length} fichiers identifiés comme la série ${id} (${l[0]?.analyse.tmdb.titre || "?"})\n`);
const g = new Map();
for (const e of l) {
  const k = `S${e.analyse.saison ?? "?"} | ${path.dirname(e.rel || e.chemin)}`;
  if (!g.has(k)) g.set(k, { n: 0, t: 0, qbit: 0, plex: 0, existe: 0, eps: new Set() });
  const x = g.get(k); x.n++; x.t += e.taille || 0; if (e.qbit) x.qbit++; if (e.analyse.confiance === "Plex") x.plex++;
  if (fs.existsSync(e.chemin)) x.existe++; if (e.analyse.episode != null) x.eps.add(e.analyse.episode);
}
for (const [k, x] of [...g].sort()) console.log(`${k}\n    ${x.n} fichiers · ${go(x.t)} · ${x.qbit} en partage · ${x.plex} identifiés par Plex · ${x.existe} encore sur le disque · épisodes ${Math.min(...x.eps)} à ${Math.max(...x.eps)}`);
const ex = l.find((e) => e.analyse.saison === 1 && !/saison 1/i.test(e.rel || ""));
if (ex) console.log(`\nExemple de fichier compté en saison 1 hors du dossier « Saison 1 » :\n  ${ex.chemin}\n  origine : ${JSON.stringify(ex.analyse.origines)}`);
