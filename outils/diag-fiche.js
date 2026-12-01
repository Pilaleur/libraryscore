// diag-fiche.js — montre ce que le script lit dans les fiches C411 de quelques versions (diagnostic, ne modifie rien).
// Utilisation :
//   node ~/cross-seed/outils/diag-fiche.js "Titre du film" "morceau du nom" ["autre morceau" …]
//   node ~/cross-seed/outils/diag-fiche.js 12092 "SahKelPlaisir" "NOTAG"      (identifiant TMDB d'un film à la place du titre)
// Pour chaque morceau : la première version de C411 dont le nom le contient. Requêtes C411 : 1 (clé) + 1 (recherche) + 1 par fiche.
// N'affiche pas la clé. Version 2 (12/11/2026) : plusieurs fiches, recherche par identifiant TMDB, BDInfo et textes inconnus montrés.
const path = require("path");
const base = process.env.CS_BASE || path.join(__dirname, "..");
process.env.CS_BASE = base;
// code à côté de ce fichier, données dans CS_BASE (lot 4d : séparés dans Docker)
const c411 = require(path.join(__dirname, "..", "c411.js"));
const lecteur = require(path.join(__dirname, "..", "interface", "lecteur-mediainfo.js"));

const [recherche, ...filtres] = process.argv.slice(2);
if (!recherche || !filtres.length) {
  console.log('Utilisation : node diag-fiche.js "titre du film" "morceau du nom de la version" ["autre morceau" ...]');
  console.log('          ou node diag-fiche.js <identifiant TMDB du film> "morceau du nom" ...');
  process.exit(1);
}
const CLES = /(Format|Width|Largeur|Height|Hauteur|Display aspect|Duration|Durée|Bit ?rate|Débit|Stream size|Taille|File size|Bit depth|Profondeur|Language|Langue|Channel|Canal|Commercial)\s*:/i;
const ENTETES = /^\s*(General|Général|Video|Vidéo|Audio|Text|Texte|Menu)\b/i;
const BDINFO = /^\s*(DISC INFO|PLAYLIST REPORT|VIDEO|AUDIO|SUBTITLES|Length|Size|Total Bitrate|Disc Size)\s*:/i;

(async () => {
  const rl = { question: async () => "" }; // pas de saisie : la clé enregistrée seulement
  if (!(await c411.preparerCle(rl))) { console.log("Clé C411 absente ou refusée."); return; }
  const parId = /^\d+$/.test(recherche);
  const liste = parId ? await c411.torznab({ t: "movie", tmdbid: recherche }) : await c411.torznab({ t: "search", q: recherche });
  console.log(`${liste.length} versions trouvées sur C411 pour ${parId ? "l'identifiant TMDB " : ""}« ${recherche} ».`);
  for (const filtre of filtres) {
    const v = liste.find((x) => x.hash && x.titre.toLowerCase().includes(filtre.toLowerCase()));
    console.log(`\n=============== « ${filtre} » ===============`);
    if (!v) { console.log("Aucune version avec ce morceau de nom."); continue; }
    console.log(`Version : ${v.titre}\nEmpreinte : ${v.hash}`);
    let it;
    try { it = await c411.fiche(v.hash); } catch (e) { console.log("Fiche illisible : " + e.message); continue; }
    const m = it?.metadata || {};
    const nfo = String(m.nfoContent || "");
    console.log(`hasMediainfo : ${m.hasMediainfo}, hasNfo : ${m.hasNfo}, nfoContent : ${nfo.length} caractères`);
    const lignes = nfo.split(/\r?\n/).filter((l) => l.trim());
    let montre = lignes.filter((l) => ENTETES.test(l.trim()) || CLES.test(l) || BDINFO.test(l));
    if (!montre.length) { console.log("(aucune ligne reconnue : voici le début du texte)"); montre = lignes.slice(0, 25); }
    for (const l of montre.slice(0, 40)) console.log("  " + l.replace(/\s{3,}/g, "  ").slice(0, 110));
    if (montre.length > 40) console.log("  (…)");
    const f = lecteur.lire(nfo, { nom: it?.name });
    console.log("--- Ce que le script en tire ---");
    if (!f) { console.log("  rien (texte illisible)"); continue; }
    console.log(`  ${f.w} × ${f.h}${f.par ? ` (anamorphique, rapport ${f.par})` : ""}, ${f.bits} bits, ${f.codec}, ${f.hdr}, durée ${f.duree} min`);
    console.log(`  débit vidéo : ${f.video ?? "aucun"} Mb/s (${f.videoMesure || "-"}), étiquette ${f.videoEtiquette ?? "-"}`);
    for (const p of f.pistes) console.log(`  audio : ${p.format || p.brut} ${p.canaux || "?"} canaux, ${p.debit ?? "?"} kb/s, ${p.langue}`);
  }
})().catch((e) => console.log("Erreur : " + e.message));
