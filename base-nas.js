// base-nas.js
// Base de données unique du NAS : base-nas.json (dans le dossier des scripts).
// Pour chaque fichier vidéo de Films et Séries :
//   - le fichier : chemin, taille, date de modification (un fichier renommé ou déplacé est reconnu) ;
//   - l'identification : fiche TMDB (titre, titre original, année), saison/épisode, d'où vient l'info, confiance ;
//   - les caractéristiques : résolution, codec, HDR, langue, source, son, durée, titre C411 proposé, statut d'upload ;
//   - l'état dans qBittorrent : partagé ou non, par quel torrent (empreinte, nom, état) ;
//   - l'état sur C411 : version identique trouvée / cherchée sans résultat (date), versions de l'œuvre sur C411 ;
//   - tes corrections faites sur la page « Préparer les uploads » (statut, titre, fiche TMDB, « uploadé »).
//
// Mise à jour : seuls les fichiers nouveaux ou modifiés sont analysés (MediaInfo + TMDB) ; le reste est repris tel quel.
// Aucune requête à C411 : l'état C411 vient des recherches déjà faites. Rien n'est modifié sur le NAS ni dans qBittorrent.
//
// Utilisation :  node base-nas.js            (mise à jour)
//                node base-nas.js complet    (réanalyse tout, après une amélioration de la reconnaissance)
//                node base-nas.js pistes     (refait seulement les débits et faits techniques des fichiers déjà dans la base,
//                                             sans TMDB, Plex ni qBittorrent : depuis la mémoire des MediaInfo, sinon MediaInfo)
//
// Faits pour la nouvelle notation (« faits v2 », 08/11/2026 : bits, encodeur et réglages d'encodage, conteneur, HDR exact,
// débit vidéo d'après la taille réelle de la piste, titre / langue complète / rôle de chaque piste audio) : à chaque mise à jour,
// les fichiers de la base qui ne les ont pas encore sont complétés depuis la mémoire des MediaInfo (cache-mediainfo.json,
// aucun accès au NAS) ; MediaInfo n'est relancé que sur les fichiers absents de cette mémoire. Pas de réanalyse complète.
// Lot VOSTFR (11/11/2026) : même chose pour les sous-titres intégrés (faits « v 3 ») : à la première mise à jour, toute la base
// est complétée depuis la mémoire des MediaInfo (quelques secondes).
//
// Refonte, étape 3 (08/11/2026) : la lecture et l'analyse des fichiers sont dans analyse-fichiers.js et mediainfo.js (avant, la base
// chargeait preparer-uploads.js) ; l'état C411 des anciens .torrent vient d'anciens-torrents.json (anciens-torrents.js).
// Lot 3b (09/11/2026) : ce que trouve « Chercher sur C411 » (chercher-c411.js) est lu dans nas-recherches.json, comme avant.

const config = require("./config.js"); // en premier : réglages et dossier des scripts (lot 3c)
const fs = require("fs");
const path = require("path");
const readline = require("readline/promises");
const P = require(path.join(__dirname, "analyse-fichiers.js"));
const MI = require(path.join(__dirname, "mediainfo.js"));
// anciens .torrent (anciens-torrents.js) : facultatif depuis le lot 4d (absent de l'outil diffusé : rien d'ancien)
const A = (() => {
  const f = path.join(__dirname, "anciens-torrents.js");
  if (!fs.existsSync(f)) return { taillesDossier: () => new Map(), anciensTracker: () => [] };
  return require(f);
})();
const { connexionQbit } = require(path.join(__dirname, "identifiants.js"));

const BASE = process.env.CS_BASE || __dirname;
const QBIT_URL = process.env.QB_URL || "http://127.0.0.1:8080";
const FICHIER_BASE = path.join(BASE, "base-nas.json");
const VERSION_ANALYSE = 5; // 2 : identification par Plex ; 3 : corrections de la page par chemin exact ; 4 : épisodes Plex lus série par série ; 5 : débits (global, vidéo, audio) // à augmenter quand la façon d'analyser change : tout est alors réanalysé
const complet = process.argv[2] === "complet";
const pistes = process.argv[2] === "pistes";
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

const lireJson = (nom, defaut) => { try { return JSON.parse(fs.readFileSync(path.join(BASE, nom), "utf8")); } catch (e) { return defaut; } };
const cleChemin = (c) => String(c).normalize("NFC");

// ---------- État C411 des .torrent (anciens-torrents.json ; depuis le lot 3b, trouves-id et envoyes/trouves-id y sont importés) ----------
function taillesDossier(dossier, res, statut) {
  for (const [s, nom] of A.taillesDossier(dossier)) if (!res.has(s) || statut === "trouve") res.set(s, { recherche: statut, release: statut === "trouve" ? nom : null, source: dossier });
}

// ---------- Plex : la fiche de chaque fichier, telle que Plex l'a associée (et que tu as corrigée dans Plex) ----------
const PLEX_URL = process.env.PLEX_URL || "http://127.0.0.1:32400";
const PLEX_PREFS = process.env.PLEX_PREFS || path.join(require("os").homedir(), "plex/config/Library/Application Support/Plex Media Server/Preferences.xml");
const clePlex = (nom, taille) => `${String(nom).normalize("NFC").toLowerCase()}|${taille}`;
function guidsDe(item) {
  const g = {};
  for (const x of [...(item.Guid || []).map((y) => y.id), item.guid].filter(Boolean)) {
    const m = String(x).match(/(tmdb|themoviedb|imdb|tvdb|thetvdb):\/\/([^?/]+)/i);
    if (!m) continue;
    const k = /tmdb|themoviedb/i.test(m[1]) ? "tmdb" : /tvdb/i.test(m[1]) ? "tvdb" : "imdb";
    if (!g[k]) g[k] = m[2];
  }
  return g;
}
// Renvoie Map(« nom du fichier|taille » -> { type, id | imdb, source, titrePlex, annee, saison, episode, technique })
async function lirePlex() {
  // Plex facultatif (lot 4a) : "PLEX": "non" dans « env » de configuration/reglages.json -> identification par le nom seulement
  if (/^(non|no|0|false)$/i.test(process.env.PLEX || "")) { console.log("Plex désactivé dans les réglages : identification par le nom seulement."); return new Map(); }
  // jeton : variable PLEX_TOKEN, sinon celui saisi dans l'assistant (configuration/secrets.json, lot 4b), sinon le fichier de Plex
  let jeton = process.env.PLEX_TOKEN || String(config.secrets().plexJeton || "").trim();
  if (!jeton) { try { jeton = (fs.readFileSync(PLEX_PREFS, "utf8").match(/PlexOnlineToken="([^"]+)"/) || [])[1] || ""; } catch (e) { /* */ } }
  if (!jeton) { console.log(`Plex : jeton introuvable (${PLEX_PREFS}) : identification par le nom seulement.`); return new Map(); }
  const get = async (chemin) => {
    const r = await fetch(`${PLEX_URL}${chemin}${chemin.includes("?") ? "&" : "?"}X-Plex-Token=${jeton}`, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`Plex ${chemin.split("?")[0]} : erreur HTTP ${r.status}`);
    return (await r.json()).MediaContainer || {};
  };
  const res = new Map();
  let sections;
  try { sections = (await get("/library/sections")).Directory || []; }
  catch (e) { console.log(`Plex injoignable (${e.message}) : identification par le nom seulement.`); return res; }
  const technique = (m) => ({ resolution: m.videoResolution || null, codec: m.videoCodec || null, audio: m.audioCodec || null, canaux: m.audioChannels || null, duree: m.duration ? Math.round(m.duration / 60000) : null });
  // Un même fichier peut apparaître dans deux bibliothèques (ex. « Séries TV » sur /volume1/Séries ET « Animés » sur
  // /volume1/Séries/Animés) : on garde la bibliothèque dont le dossier est le plus précis (le plus long) pour ce fichier.
  const priorite = new Map(), conflits = new Map();
  let sec = null;
  const ajouter = (m, fiche) => {
    for (const part of m.Part || []) {
      if (!part.file || !part.size) continue;
      const fichier = String(part.file).replace(/\\/g, "/");
      const p = Math.max(0, ...((sec?.Location || []).map((l) => String(l.path || "").replace(/\\/g, "/")).filter((l) => fichier.startsWith(l.replace(/\/+$/, "") + "/")).map((l) => l.length)));
      const cle = clePlex(path.posix.basename(fichier), part.size);
      if (res.has(cle) && res.get(cle).titrePlex !== fiche.titrePlex) {
        const k = `« ${res.get(cle).titrePlex} » (${res.get(cle).bibliotheque}) / « ${fiche.titrePlex} » (${sec?.title})`;
        conflits.set(k, (conflits.get(k) || 0) + 1);
        if (p <= (priorite.get(cle) ?? -1)) continue;
      }
      priorite.set(cle, p);
      res.set(cle, { ...fiche, bibliotheque: sec?.title || null, technique: technique(m) });
    }
  };
  for (sec of sections) {
    if (sec.type === "movie") {
      for (const it of (await get(`/library/sections/${sec.key}/all?includeGuids=1`)).Metadata || []) {
        const g = guidsDe(it);
        const fiche = { type: "movie", id: g.tmdb ? Number(g.tmdb) : null, imdb: g.tmdb ? null : g.imdb || null, source: "Plex", titrePlex: it.title, annee: it.year || null };
        if (fiche.id || fiche.imdb) for (const m of it.Media || []) ajouter(m, fiche);
      }
    } else if (sec.type === "show") {
      // épisodes lus SÉRIE PAR SÉRIE (/allLeaves) : la liste globale des épisodes d'une bibliothèque ne relie pas toujours
      // chaque épisode à la bonne série (constaté sur la bibliothèque Animés : tout rattaché à une seule série)
      for (const it of (await get(`/library/sections/${sec.key}/all?includeGuids=1`)).Metadata || []) {
        const g = guidsDe(it);
        if (!g.tmdb && !g.imdb) continue;
        let eps = [];
        try { eps = (await get(`/library/metadata/${it.ratingKey}/allLeaves`)).Metadata || []; }
        catch (e) { console.log(`  (Plex : épisodes de « ${it.title} » illisibles : ${e.message})`); continue; }
        for (const ep of eps) {
          const fiche = { type: "tv", id: g.tmdb ? Number(g.tmdb) : null, imdb: g.tmdb ? null : g.imdb || null, source: "Plex", titrePlex: it.title, annee: it.year || null, saison: ep.parentIndex ?? null, episode: ep.index ?? null };
          for (const m of ep.Media || []) ajouter(m, fiche);
        }
      }
    }
  }
  if (conflits.size) {
    console.log("Plex : des fichiers sont rattachés à DEUX séries différentes (souvent une bibliothèque dont le dossier contient celui d'une autre) ;");
    console.log("  la bibliothèque au dossier le plus précis est retenue. À corriger dans Plex :");
    for (const [k, n] of [...conflits].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`   ${n} fichiers : ${k}`);
  }
  console.log(`Plex : ${res.size} fichiers associés à leur fiche (${sections.filter((x) => ["movie", "show"].includes(x.type)).map((x) => x.title).join(", ")}).`);
  return res;
}

// ---------- qBittorrent ----------
let cookie = "";
async function api(chemin, params) {
  let url = `${QBIT_URL}/api/v2/${chemin}`;
  if (params) url += "?" + new URLSearchParams(params);
  const rep = await fetch(url, { headers: { Referer: QBIT_URL, ...(cookie ? { Cookie: cookie } : {}) } });
  if (!rep.ok) throw new Error(`qBittorrent ${chemin} : erreur HTTP ${rep.status}`);
  return rep.json();
}
const versLocal = config.versLocal; // chemin vu par qBittorrent -> chemin vu par l'outil (règle commune, 15/11/2026)

async function main() {
  const t0 = Date.now();
  const base = lireJson("base-nas.json", { version: VERSION_ANALYSE, fichiers: {} });
  const anciens = base.fichiers || {};
  const reanalyser = complet || base.version !== VERSION_ANALYSE;
  if (reanalyser && Object.keys(anciens).length) console.log("Réanalyse complète demandée (ou façon d'analyser améliorée) : tous les fichiers seront réanalysés.");

  // 1. Fichiers du NAS
  const fichiers = [];
  for (let r = 0; r < P.DOSSIERS.length; r++) {
    const d = P.DOSSIERS[r];
    if (!fs.existsSync(d.windows)) { console.log(`Dossier ${d.windows} inaccessible : ignoré.`); continue; }
    console.log(`Lecture de ${d.windows} ...`);
    P.scanner(r, d.windows, "", fichiers);
  }
  // Un dossier réglé à l'intérieur d'un autre (Films et Films/4K) : ses fichiers sont lus deux fois ; chacun n'est gardé qu'une
  // fois, rattaché au dossier le plus profond (15/11/2026, point 2 de la revue)
  if (P.DOSSIERS.length > 1) {
    const uniques = fichiers.filter((f) => { const d = config.dossierDe(f.complet); return !d || d.i === f.racine; });
    fichiers.length = 0; fichiers.push(...uniques);
  }
  if (!fichiers.length) throw new Error("aucun fichier trouvé sur le NAS (dossiers montés ?).");
  console.log(`${fichiers.length} fichiers vidéo sur le NAS.`);

  // 2. Fichiers renommés ou déplacés : même taille et même date de modification qu'une entrée disparue -> on garde ses infos
  const presents = new Set(fichiers.map((f) => cleChemin(f.complet)));
  const disparus = Object.values(anciens).filter((e) => !presents.has(cleChemin(e.chemin)));
  const parTaille = new Map();
  for (const e of disparus) { if (!parTaille.has(e.taille)) parTaille.set(e.taille, []); parTaille.get(e.taille).push(e); }
  let renommes = 0;
  const precedent = (f) => {
    const e = anciens[cleChemin(f.complet)];
    if (e) return e;
    const memes = (parTaille.get(f.taille) || []).filter((x) => !x.repris);
    if (memes.length === 1) { memes[0].repris = true; renommes++; return { ...memes[0], ancienChemin: memes[0].chemin }; }
    return null;
  };

  // 3. État dans qBittorrent (par chemin, même si le torrent a renommé le fichier ; sinon par taille)
  // Pas de qBittorrent (lot 4b : "QBIT": "non" dans « env » de configuration/reglages.json) : aucun fichier n'est noté « en partage »
  const sansQbit = /^(non|no|0|false)$/i.test(process.env.QBIT || "");
  if (sansQbit) console.log("qBittorrent non configuré : l'état « en partage » des fichiers n'est pas relevé.");
  else { cookie = await connexionQbit(rl, QBIT_URL); console.log("Lecture des torrents de qBittorrent..."); }
  const torrents = sansQbit ? [] : await api("torrents/info");
  const qbitParChemin = new Map(), qbitParTaille = new Map();
  let k = 0;
  for (const t of torrents) {
    if (++k % 25 === 0) process.stdout.write(`  ${k}/${torrents.length}\r`);
    for (const f of await api("torrents/files", { hash: t.hash })) {
      const info = { hash: t.hash, nom: t.name, etat: t.state, progression: Math.round((f.progress ?? t.progress) * 1000) / 10, telecharge: (t.downloaded || 0) >= 0.5 * (t.total_size || 1) };
      const local = versLocal(path.posix.join(String(t.save_path || "").replace(/\\/g, "/"), String(f.name).replace(/\\/g, "/")));
      if (local) qbitParChemin.set(cleChemin(local), info);
      if (!qbitParTaille.has(f.size)) qbitParTaille.set(f.size, info);
    }
  }
  if (!sansQbit) console.log(`${torrents.length} torrents lus.`.padEnd(40));

  // 4. État C411 déjà connu : recherches du NAS, .torrent trouvés, introuvables, catalogue de l'option « Préparer les uploads »
  const c411ParTaille = new Map();
  taillesDossier("introuvables", c411ParTaille, "introuvable");
  for (const e of lireJson("nas-recherches.json", [])) for (const s of e.tailles || []) {
    c411ParTaille.set(s, { recherche: e.statut, release: e.titre || null, date: e.date || null, source: "recherche du NAS" });
  }
  for (const d of ["trouves", "trouves-flexible", "trouves-id", "envoyes/trouves", "envoyes/trouves-flexible", "envoyes/trouves-id"]) taillesDossier(d, c411ParTaille, "trouve");
  const catalogue = (() => { try { return JSON.parse(fs.readFileSync(config.FICHIER_CATALOGUE, "utf8")); } catch (e) { return {}; } })(); // configuration/ (lot 3c)
  const manuels = lireJson("corrections-page.json", { modifs: {}, faits: [] });
  const faits = new Set((manuels.faits || []).map(cleChemin));
  const modifs = new Map(Object.entries(manuels.modifs || {}).map(([c, m]) => [cleChemin(c), m]));

  // 5. Analyse des fichiers nouveaux ou modifiés (MediaInfo + TMDB, avec les mémoires existantes)
  const aAnalyser = [];
  const resultat = {};
  for (const f of fichiers) {
    let date = 0;
    try { date = Math.round(fs.statSync(f.complet).mtimeMs); } catch (e) { /* */ }
    f.modifie = date;
    const e = precedent(f);
    // repris tel quel : même fichier, inchangé (un fichier renommé est réanalysé, son nom pouvant mieux l'identifier ;
    // un fichier encore inconnu de TMDB est retenté à chaque mise à jour)
    if (!reanalyser && e && !e.ancienChemin && e.taille === f.taille && e.modifie === date && e.analyse && e.analyse.confiance !== "aucune") resultat[cleChemin(f.complet)] = { ...e, chemin: f.complet, rel: f.rel, nom: f.nom, racine: P.DOSSIERS[f.racine].type, dossier: P.DOSSIERS[f.racine].windows };
    else aAnalyser.push({ f, e });
  }
  if (aAnalyser.length) {
    console.log(`\n${aAnalyser.length} fichiers nouveaux ou modifiés à analyser (MediaInfo + TMDB) ; ${fichiers.length - aAnalyser.length} repris de la base.`);
    const plex = await lirePlex();
    for (const { f } of aAnalyser) {
      const p = plex.get(clePlex(f.nom, f.taille)); if (p) { f.fiche = p; f.plex = p; }
      // torrent qui partage ce fichier : son nom (release C411) sert pour la source, la team et la langue
      const q = qbitParChemin.get(cleChemin(f.complet)) || qbitParTaille.get(f.taille);
      if (q) f.torrent = q.nom;
    }
    console.log(`${aAnalyser.filter((x) => x.f.fiche).length} identifiés par Plex, ${aAnalyser.filter((x) => !x.f.fiche).length} par leur nom (absents de Plex ou sans fiche).`);
    const corrections = await P.initialiserAnalyse(rl);
    let i = 0;
    for (const { f, e } of aAnalyser) {
      process.stdout.write(`  ${++i}/${aAnalyser.length} ${f.nom.slice(0, 60).padEnd(60)}\r`);
      if (i % 25 === 0) P.sauverMemoire();
      const l = await P.analyserFichier(f, corrections);
      const o = l.oeuvre, n = l.n || {};
      const g = l.mi?.general || {};
      const duree = Number(g.Duration) ? Math.round(Number(g.Duration) / 60) : null; // MediaInfo JSON : secondes
      const sourceFiche = n.origines?.["fiche TMDB"];
      const confiance = !o ? "aucune" : sourceFiche === "Plex" ? "Plex" : sourceFiche ? "corrigée" : o.approximatif ? "approximative" : o.ambigu ? "homonymes" : "sûre";
      resultat[cleChemin(f.complet)] = {
        ...(e || {}),
        chemin: f.complet, rel: f.rel, nom: f.nom, racine: P.DOSSIERS[f.racine].type, dossier: P.DOSSIERS[f.racine].windows, taille: f.taille, modifie: f.modifie,
        vuLe: e?.vuLe || new Date().toISOString(),
        analyse: {
          date: new Date().toISOString(),
          tmdb: o ? { id: o.id, type: o.type, titre: o.titre, original: o.original || null, annee: (o.date || "").slice(0, 4) || null } : null,
          confiance, origines: n.origines || {},
          saison: f.plex?.saison ?? n.saison ?? null, episode: f.plex?.episode ?? n.episode ?? null,
          plex: f.plex ? { titre: f.plex.titrePlex, annee: f.plex.annee, ...f.plex.technique } : null,
          technique: l.attendu ? { ...l.attendu, duree, largeur: Number(l.mi?.video?.Width) || null, hauteur: Number(l.mi?.video?.Height) || null, debits: MI.debitsDe(l.mi) } : { duree, debits: MI.debitsDe(l.mi) },
          titreC411: l.nom || null, statut: l.statut, erreurs: l.erreurs || [], alertes: [...(n.alertePlex ? [n.alertePlex] : []), ...(l.alertes || [])],
          aVerifierPlex: n.alertePlex || null,
          team: n.team || null,
        },
      };
      delete resultat[cleChemin(f.complet)].repris;
      delete resultat[cleChemin(f.complet)].ancienChemin;
    }
    console.log("".padEnd(80));
    P.sauverMemoire();
  } else console.log("\nAucun fichier nouveau ou modifié : rien à analyser.");

  // 5 bis. Faits pour la nouvelle notation, pour les fichiers repris de la base qui ne les ont pas encore
  await completerFaits(Object.values(resultat));

  // 6. États qBittorrent, C411, et tes corrections, mis à jour pour TOUS les fichiers (ça ne coûte rien)
  for (const [cle, e] of Object.entries(resultat)) {
    const q = qbitParChemin.get(cle) || qbitParTaille.get(e.taille) || null;
    e.qbit = q ? { ...q, parTaille: !qbitParChemin.has(cle) } : null;
    const c = c411ParTaille.get(e.taille) || null;
    const tm = e.analyse?.tmdb;
    const cat = tm ? catalogue[`${tm.type}|${tm.id}`] : null;
    e.c411 = {
      recherche: q ? "partage" : c?.recherche || null, release: c?.release || null, date: c?.date || null,
      versionsOeuvre: cat ? (cat.complete ? cat.liste.length : `${cat.liste.length}+`) : null, catalogueLe: cat?.date || null,
    };
    const m = modifs.get(cle);
    e.manuel = m || faits.has(cle) ? { ...(m || {}), uploade: faits.has(cle) } : null;
  }

  // 7. Résumé et enregistrement (copie de la version précédente gardée en base-nas.json.precedent)
  const liste = Object.values(resultat);
  const compte = (fn) => liste.filter(fn).length;
  const sortie = {
    version: VERSION_ANALYSE, majLe: new Date().toISOString(), dureeSecondes: Math.round((Date.now() - t0) / 1000),
    resume: {
      fichiers: liste.length, films: compte((e) => e.racine === "films"), episodes: compte((e) => e.racine === "series"),
      enPartage: compte((e) => e.qbit && e.qbit.progression >= 100), dansQbitIncomplet: compte((e) => e.qbit && e.qbit.progression < 100),
      horsQbit: compte((e) => !e.qbit),
      dejaCherchesSansResultat: compte((e) => !e.qbit && ["introuvable", "non-reconnu"].includes(e.c411?.recherche)),
      trouvesAEnvoyer: compte((e) => !e.qbit && e.c411?.recherche === "trouve"),
      jamaisCherches: compte((e) => !e.qbit && !e.c411?.recherche),
      identification: { plex: compte((e) => e.analyse?.confiance === "Plex"), sure: compte((e) => e.analyse?.confiance === "sûre"), corrigee: compte((e) => e.analyse?.confiance === "corrigée"),
        aVerifier: compte((e) => ["approximative", "homonymes"].includes(e.analyse?.confiance)), aucune: compte((e) => e.analyse?.confiance === "aucune") },
      renommes, disparus: disparus.filter((e) => !e.repris).length, analyses: aAnalyser.length,
    },
    fichiers: resultat,
  };
  if (fs.existsSync(FICHIER_BASE)) fs.copyFileSync(FICHIER_BASE, FICHIER_BASE + ".precedent");
  fs.writeFileSync(FICHIER_BASE + ".tmp", JSON.stringify(sortie), "utf8");
  fs.renameSync(FICHIER_BASE + ".tmp", FICHIER_BASE); // écriture d'un coup : jamais de base à moitié écrite
  const R = sortie.resume;
  console.log("\n================ Base du NAS ================");
  console.log(`${String(R.fichiers).padStart(6)}  fichiers (${R.films} films, ${R.episodes} épisodes)`);
  console.log(`${String(R.enPartage).padStart(6)}  en partage dans qBittorrent`);
  console.log(`${String(R.dansQbitIncomplet).padStart(6)}  dans qBittorrent, pas à 100 %`);
  // 18/11/2026 : le détail des recherches sur C411 seulement avec le cross-seed (chercher-c411.js, absent de l'outil diffusé)
  if (fs.existsSync(path.join(__dirname, "chercher-c411.js"))) console.log(`${String(R.horsQbit).padStart(6)}  hors qBittorrent : ${R.trouvesAEnvoyer} trouvés à envoyer, ${R.dejaCherchesSansResultat} déjà cherchés sans résultat, ${R.jamaisCherches} jamais cherchés`);
  else console.log(`${String(R.horsQbit).padStart(6)}  hors qBittorrent`);
  console.log(`Identification TMDB : ${R.identification.plex} par Plex, ${R.identification.sure} sûres par le nom, ${R.identification.corrigee} corrigées à la main, ${R.identification.aVerifier} à vérifier, ${R.identification.aucune} inconnues`);
  console.log(`${R.analyses} fichiers analysés cette fois, ${R.renommes} renommés ou déplacés reconnus, ${R.disparus} disparus du NAS.`);
  console.log(`\nBase enregistrée : ${FICHIER_BASE} (${Math.round(fs.statSync(FICHIER_BASE).size / 1024)} Ko, ${R.analyses ? Math.round(sortie.dureeSecondes / 60) + " min" : sortie.dureeSecondes + " s"}).`);
}

// Faits techniques (« faits v2 ») des fichiers déjà dans la base : relus dans la mémoire des MediaInfo (cache-mediainfo.json,
// aucun accès au NAS) ; MediaInfo relancé seulement sur les fichiers absents de la mémoire. forcer : tous les fichiers.
async function completerFaits(entrees, forcer = false) {
  // v 3 (lot VOSTFR) : sous-titres en plus ; v 4 (12/11/2026) : rapport des pixels des fichiers anamorphiques ;
  // v 5 (18/11/2026) : réglages et MaxFALL de la notation poussée ;
  // v 6 (22/11/2026) : profil Dolby Vision, 3D et format des sous-titres (Ton équipement) ;
  // les entrées plus anciennes sont complétées depuis la mémoire, sans accès au NAS
  const a = entrees.filter((e) => e.analyse && e.chemin && (forcer || !((e.analyse.technique?.debits?.v || 0) >= 6)));
  if (!a.length) return { memo: 0, lus: 0 };
  console.log(`\nFaits pour la nouvelle notation : ${a.length} fichiers à compléter (mémoire des MediaInfo d'abord, NAS seulement si besoin)...`);
  let memo = 0, lus = 0, absents = 0, erreurs = 0, i = 0;
  for (const e of a) {
    if (++i % 25 === 0) process.stdout.write(`  ${i}/${a.length}\r`);
    let d = null;
    try { d = MI.faitsEnMemoire(e.chemin, e.taille, e.modifie); } catch (err) { /* mémoire illisible : MediaInfo */ }
    if (d) memo++;
    else {
      if (!fs.existsSync(e.chemin)) { absents++; continue; }
      process.stdout.write(`  ${i}/${a.length} MediaInfo : ${String(e.nom || "").slice(0, 55).padEnd(55)}\r`);
      try { d = await MI.relireDebits(e.chemin); lus++; } catch (err) { erreurs++; continue; }
    }
    if (!d) continue;
    if (!e.analyse.technique) e.analyse.technique = {};
    e.analyse.technique.debits = d;
  }
  console.log(`  ${memo} complétés depuis la mémoire des MediaInfo, ${lus} relus sur le NAS, ${absents} absents du NAS, ${erreurs} illisibles.`.padEnd(80));
  return { memo, lus };
}

// « node base-nas.js pistes » : refait les faits techniques de TOUS les fichiers de la base, sans rien d'autre
async function relirePistes() {
  const t0 = Date.now();
  const base = lireJson("base-nas.json", null);
  if (!base?.fichiers) throw new Error("base-nas.json introuvable : lance d'abord « node base-nas.js ».");
  await completerFaits(Object.values(base.fichiers), true);
  base.pistesRelues = new Date().toISOString();
  if (fs.existsSync(FICHIER_BASE)) fs.copyFileSync(FICHIER_BASE, FICHIER_BASE + ".precedent");
  fs.writeFileSync(FICHIER_BASE + ".tmp", JSON.stringify(base), "utf8");
  fs.renameSync(FICHIER_BASE + ".tmp", FICHIER_BASE);
  console.log(`Base enregistrée (${Math.round(fs.statSync(FICHIER_BASE).size / 1024)} Ko, ${Math.round((Date.now() - t0) / 1000)} s).`);
}

// Code de sortie 1 en cas d'erreur : l'interface note alors « terminé avec une erreur », et « Chercher sur C411 » ne continue pas sur une base non mise à jour
(pistes ? relirePistes() : main()).catch((e) => { console.log(`\nERREUR : ${e.message}`); process.exitCode = 1; }).finally(() => rl.close());
