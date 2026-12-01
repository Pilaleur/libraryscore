// jumeaux-bibliotheque.js — jumeaux de ta bibliothèque (25/11/2026 ; maquette : claude/maquette-jumeaux-bibliotheque.html du projet).
// Chargé par recherche-c411.js, qui lui donne la recherche des versions d'une œuvre sur un tracker et le téléchargement d'un .torrent.
//
// But : la même release sur tes AUTRES trackers (YggReborn, TR4KER, V3X ; C411 en option), ajoutée sur tes fichiers déjà sur le NAS.
// Rien n'est téléchargé (sauf de petits fichiers en plus, voir plus bas) : de l'envoi en plus, donc du ratio, sur ces trackers.
//
// Fichiers concernés (« inventaire », toutes les 6 h, et quand la base du NAS change) :
//   - tes torrents en partage dans qBittorrent (complets), films et saisons : comparaison exacte, fichier par fichier ;
//   - (réglage) les films du NAS hors partage, d'après la base du NAS : le torrent est pointé sur ton fichier.
//   Une « entrée » = une vidéo (la plus grosse du torrent), pour qu'un film hors partage qui reçoit un jumeau reste la même entrée.
//   Ignorés : fichiers non identifiés dans la base (pas de fiche TMDB), corbeille des scripts, trackers où la release est déjà.
// Pour chaque entrée et chaque tracker coché :
//   1. recherche des versions de l'œuvre sur ce tracker (relevé de moins de 7 jours repris : aucune requête), au rythme du réglage
//      (requêtes par heure et par tracker), en plus du rythme du tracker (autres-trackers.js : file commune avec Rechercher) ;
//      gardées : les versions de même taille (à 0,05 % près, au moins 1,1 Mo d'écart permis : NFO en plus ou en moins) ;
//   2. .torrent téléchargé (au plus N par jour et par tracker) et comparé fichier par fichier : chacun de ses fichiers de plus
//      de 1 Mo doit être un des tiens (même taille à l'octet) ; ses petits fichiers en plus (1 Mo au plus en tout : NFO…) sont
//      acceptés ou écartés selon le réglage ; tes fichiers qu'il n'a pas (ton NFO) ne comptent pas ;
//   3. pendant la plage de vérification (10 h – 14 h par défaut), UNE à la fois : ajouté à l'arrêt, étiquette « jumeau », ses
//      fichiers POINTÉS sur les tiens (renommés dans ce torrent seulement : rien ne bouge sur le disque), ses petits fichiers en
//      plus dirigés vers un dossier caché « .jumeaux-annexes/<empreinte>/ » du même dossier (Plex ignore les dossiers cachés),
//      puis vérifié par qBittorrent ;
//   4. démarré seulement s'il est complet (100 %), ou s'il ne lui manque que ses petits fichiers en plus (+ 2 morceaux au plus,
//      ceux qui chevauchent ta vidéo et ces fichiers : quelques Mo réécrits à l'identique). Sinon : laissé à l'arrêt, jamais
//      démarré (démarrer un torrent incomplet ferait réécrire ton fichier).
// Garde-fous : un chemin d'origine du torrent qui existe déjà sur le disque (autre fichier) -> refusé (le renommer le déplacerait) ;
// petits fichiers en plus refusés si qBittorrent ajoute « .!qB » aux fichiers incomplets ou les garde dans un dossier temporaire
// (ta vidéo, incomplète pendant quelques secondes, serait renommée ou déplacée).
// Ensuite : nouveaux fichiers traités à leur arrivée dans la base ; œuvres sans jumeau recherchées à nouveau au bout de N jours ;
// une nouvelle release de même taille repérée par la surveillance des nouveautés (nouveautes.js) est comparée sans attendre.
// Résumé Telegram (facultatif) chaque jour, à la fin de la plage.
// Données : jumeaux-bibliotheque.json (entrées, compteurs) ; .torrent en attente dans jumeaux-bibliotheque/ ; réglage
// « jumeauxBibliotheque » de reglages.json. Journal : journal de l'interface.
// Adresses : GET /api/jumeaux, POST /api/jumeaux/reglage, POST /api/jumeaux/action { action, cle, tr }.
// Coût : désactivé par défaut. Activé : inventaire = une requête à qBittorrent par torrent la première fois (liste de ses fichiers,
// gardée), ensuite seulement pour les nouveaux ; une vérification relit le film entier sur le NAS (moins d'une minute pour 4 Go
// par le réseau), une seule à la fois, seulement dans la plage ; contrôle toutes les 20 s.

const fs = require("fs");
const path = require("path");
const EMP = require("./empreintes.js");

const TIC = Number(process.env.JB_TIC || 20000);                     // contrôle (essais sur un banc : plus court)
const INVENTAIRE = Number(process.env.JB_INVENTAIRE || 6 * 3600 * 1000);
const DELAI_VERIF = Number(process.env.JB_VERIF || 30000);           // une vérification n'est jugée qu'au moins 30 s après sa demande
const FRAIS = 7 * 24 * 3600 * 1000;                                  // relevé d'un tracker repris tel quel pendant 7 jours
const ANNEXES_MAX = 1024 * 1024;                                     // petits fichiers en plus : 1 Mo au plus en tout
const ESSAIS = 3;
const ETIQUETTE = "jumeau";
const DOSSIER_ANNEXES = ".jumeaux-annexes";
const DEFAUT = { actif: false, horsPartage: true, trackers: ["ygg", "v3x"], annexes: "accepte", debut: "10:00", fin: "14:00",
  parHeure: 60, torrentsParJour: 100, nouveaux: true, relance: true, jours: 60, telegram: true };
const TOUS_TR = ["c411", "ygg", "tr4ker", "v3x"];
const NOMS = { c411: "C411", ygg: "YggReborn", tr4ker: "TR4KER", v3x: "V3X" };
const FINS = new Set(["fait", "partiel", "refuse", "absent", "erreur", "deja", "ignore"]);

const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
const jourLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const minutesDe = (hm) => { const m = String(hm || "").match(/^(\d{1,2}):(\d{2})$/); return m ? Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]) : null; };
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const cleChemin = (c) => String(c || "").normalize("NFC");
const go = (o) => `${(o / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Go`;
const existe = (p) => { try { fs.statSync(p); return true; } catch (e) { return false; } };
const tailleDe = (p) => { try { return fs.statSync(p).size; } catch (e) { return null; } };
const proches = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(1.1e6, a * 0.0005);
const occupe = (t) => /^(checking|moving|allocating|metaDL|forcedMetaDL|queuedForChecking)/.test(String(t?.state || ""));
const trackerDUrl = (u) => { const s = String(u || ""); return /c411/i.test(s) ? "c411" : /ygg/i.test(s) ? "ygg" : /tr4ker/i.test(s) ? "tr4ker" : require("../regle-v3x.js").estUrlV3x(s) ? "v3x" : null; };

// Correspondance des fichiers d'un jumeau avec les tiens. mes / siens : [{ i, chemin, taille }]
// -> { ok: true, paires: [{ ti, tc, mi, cible }], annexes: [{ ti, tc, taille }] } ou { ok: false, raison }
function associer(mes, siens, { annexes = "accepte" } = {}) {
  const paires = [], resteM = new Set(mes.map((x) => x.i)), resteS = new Set(siens.map((x) => x.i));
  const M = new Map(mes.map((x) => [x.i, x])), S = new Map(siens.map((x) => [x.i, x]));
  const apparier = (s, m) => { paires.push({ ti: s.i, tc: s.chemin, mi: m.i, cible: m.chemin }); resteM.delete(m.i); resteS.delete(s.i); };
  for (const s of siens) { // 1. même chemin, même taille
    const m = mes.find((x) => resteM.has(x.i) && x.chemin === s.chemin && x.taille === s.taille);
    if (m) apparier(s, m);
  }
  for (const si of [...resteS]) { // 2. le reste par la taille, seulement quand elle est unique des deux côtés
    const s = S.get(si);
    const cM = [...resteM].filter((i) => M.get(i).taille === s.taille), cS = [...resteS].filter((i) => S.get(i).taille === s.taille);
    if (cM.length === 1 && cS.length === 1) apparier(s, M.get(cM[0]));
  }
  const reste = [...resteS].map((i) => S.get(i));
  const gros = reste.filter((x) => x.taille > ANNEXES_MAX);
  if (gros.length) {
    const ambigu = gros.some((x) => [...resteM].filter((i) => M.get(i).taille === x.taille).length > 1);
    return { ok: false, raison: ambigu ? "plusieurs fichiers de même taille : correspondance incertaine" : `fichier${gros.length > 1 ? "s" : ""} différent${gros.length > 1 ? "s" : ""} (${gros.length} sur ${siens.length})` };
  }
  if (!paires.some((p) => S.get(p.ti).taille > ANNEXES_MAX)) return { ok: false, raison: "aucun de tes fichiers vidéo dans ce torrent" };
  const tot = reste.reduce((t, x) => t + x.taille, 0);
  if (tot > ANNEXES_MAX) return { ok: false, raison: `petits fichiers en plus trop lourds (${Math.round(tot / 1024)} Ko)` };
  if (reste.length && annexes === "ecarte") return { ok: false, raison: `${reste.length} petit${reste.length > 1 ? "s" : ""} fichier${reste.length > 1 ? "s" : ""} en plus (${reste.map((x) => path.posix.basename(x.chemin)).join(", ")}) : écarté par le réglage` };
  return { ok: true, paires, annexes: reste.map((x) => ({ ti: x.i, tc: x.chemin, taille: x.taille })) };
}

// d : { base, journal, config, SANS_QBIT, qbit(chemin, { params, corps }), lireBase(), versions(tr, type, id, maxAge),
//       telecharger(hash) -> Buffer, trackerDeHash(hash) -> "c411" | "ygg" | "tr4ker" | null, disponible(tr) -> { ok, pause, texte },
//       partagesEnCours(hash) -> [tracker], nouveautes, fichiersTorrent(buf) }
function creer(d) {
  const { base, journal, config, SANS_QBIT } = d;
  const FICHIER = path.join(base, "jumeaux-bibliotheque.json");
  const DOSSIER = path.join(base, "jumeaux-bibliotheque");
  const log = (t) => journal(`Jumeaux : ${t}`);
  const vide = () => ({ v: 1, items: {}, fichiersQ: {}, trackersQ: {}, compteurs: { j: jourLocal(), torrents: {}, ajoutes: {}, partiels: {} }, heures: {}, verif: null, pause: false, scanLe: null, resumeLe: null, debut: null });
  let F = { ...vide(), ...lireJson(FICHIER, {}) };
  for (const k of ["items", "fichiersQ", "trackersQ", "heures"]) if (!F[k] || typeof F[k] !== "object") F[k] = {};
  if (!F.compteurs || typeof F.compteurs !== "object") F.compteurs = vide().compteurs;
  // 27/11/2026, reprise unique : jumeaux refusés à cause de la mauvaise empreinte (« erreur HTTP 409 », « ne montre pas ses
  // fichiers ») remis à comparer : leur .torrent est retéléchargé, et un reste à 0 % dans qBittorrent est repris (voir demarrerVerif)
  if (!F.repriseEmpreintes) {
    let n = 0;
    for (const it of Object.values(F.items)) for (const [tr, c] of Object.entries(it.cibles || {})) {
      if (!c.hash || !/HTTP 409|ne montre pas ses fichiers/.test(String(c.detail || ""))) continue;
      if (c.etat === "refuse") {
        it.cibles[tr] = { etat: "comparer", date: new Date().toISOString(), vus: (c.vus || []).filter((h) => h !== c.hash),
          cand: [{ hash: c.hash, titre: c.titreRel || null, taille: it.taille || 0, seeders: c.seeders ?? -1 }] };
        n++;
      } else if (c.etat === "attente") { c.essais = 0; delete c.apres; n++; }
    }
    F.repriseEmpreintes = new Date().toISOString();
    if (n) setTimeout(() => journal(`Jumeaux : ${n} jumeau${n > 1 ? "x" : ""} bloqué${n > 1 ? "s" : ""} par une empreinte différente remis dans la file (correctif du 27/11).`), 0);
  }
  let minuteur = null;
  function enregistrer() {
    clearTimeout(minuteur); minuteur = null;
    try { fs.writeFileSync(FICHIER + ".tmp", JSON.stringify(F), "utf8"); fs.renameSync(FICHIER + ".tmp", FICHIER); }
    catch (e) { log(`état non enregistré (${e.message}).`); }
  }
  const plusTard = () => { if (!minuteur) { minuteur = setTimeout(enregistrer, 2000); minuteur.unref?.(); } };
  process.on("exit", () => { if (minuteur) enregistrer(); });
  // 27/11/2026 : .torrent en attente rangé par tracker (<tracker>-<empreinte>.torrent) : deux trackers peuvent annoncer la même
  // empreinte (Lilo et Stitch, Pirates… sur Ygg et TR4KER) et le .torrent de l'un écrasait celui de l'autre.
  const fichierTorrent = (h, tr) => path.join(DOSSIER, `${tr}-${h}.torrent`);
  const ancienFichier = (h) => path.join(DOSSIER, `${h}.torrent`); // avant le 27/11
  const oublierTorrent = (h, tr) => { for (const f of [fichierTorrent(h, tr), ancienFichier(h)]) try { fs.unlinkSync(f); } catch (e) { /* déjà supprimé */ } };
  // .torrent gardé pour ce tracker ; un ancien fichier (sans tracker dans le nom) n'est repris que s'il annonce bien sur ce tracker
  function lireTorrent(h, tr) {
    try { return fs.readFileSync(fichierTorrent(h, tr)); } catch (e) { /* ancien nom ? */ }
    let buf;
    try { buf = fs.readFileSync(ancienFichier(h)); } catch (e) { return null; }
    try { if (EMP.annonces(buf).some((u) => trackerDUrl(u) === tr)) return buf; } catch (e) { /* illisible */ }
    return null;
  }
  const poster = (chemin, params) => d.qbit(chemin, { corps: new URLSearchParams(params) });
  // 27/11/2026 : identifiant du jumeau dans qBittorrent = vraie empreinte de son .torrent (c.qh), qui peut différer de celle
  // annoncée par le tracker (c.hash, gardée pour les recherches). Voir empreintes.js.
  const qid = (c) => c.qh || c.hash;

  // ---------- Réglage ----------
  function R() {
    const r = { ...DEFAUT, ...(config.reglages().jumeauxBibliotheque || {}) };
    r.actif = r.actif === true && !SANS_QBIT;
    r.horsPartage = r.horsPartage !== false;
    r.trackers = Array.isArray(r.trackers) ? r.trackers.filter((t) => TOUS_TR.includes(t)) : DEFAUT.trackers.slice();
    r.annexes = r.annexes === "ecarte" ? "ecarte" : "accepte";
    if (minutesDe(r.debut) == null) r.debut = DEFAUT.debut;
    if (minutesDe(r.fin) == null) r.fin = DEFAUT.fin;
    const n = (v, a, b, x) => { const y = Math.round(Number(v)); return y >= a && y <= b ? y : x; };
    r.parHeure = n(r.parHeure, 10, 150, DEFAUT.parHeure);
    r.torrentsParJour = n(r.torrentsParJour, 10, 200, DEFAUT.torrentsParJour);
    r.jours = n(r.jours, 7, 365, DEFAUT.jours);
    r.nouveaux = r.nouveaux !== false; r.relance = r.relance !== false; r.telegram = r.telegram !== false;
    return r;
  }
  function changerReglage(o) {
    if (config.etatReglages().illisible) throw Object.assign(new Error("le fichier des réglages (configuration/reglages.json) est illisible : rien n'est enregistré tant qu'il n'est pas réparé"), { code: 409 });
    const avant = R();
    const n = { actif: o.actif === true, horsPartage: o.horsPartage !== false,
      trackers: Array.isArray(o.trackers) ? [...new Set(o.trackers.filter((t) => TOUS_TR.includes(t)))] : avant.trackers,
      annexes: o.annexes === "ecarte" ? "ecarte" : "accepte", debut: String(o.debut || avant.debut), fin: String(o.fin || avant.fin),
      parHeure: Number(o.parHeure), torrentsParJour: Number(o.torrentsParJour), nouveaux: o.nouveaux !== false, relance: o.relance !== false,
      jours: Number(o.jours), telegram: o.telegram !== false };
    if (minutesDe(n.debut) == null || minutesDe(n.fin) == null) throw Object.assign(new Error("heure attendue sous la forme HH:MM"), { code: 400 });
    if (minutesDe(n.debut) === minutesDe(n.fin)) throw Object.assign(new Error("la plage de vérification doit durer au moins une minute"), { code: 400 });
    if (!(n.parHeure >= 10 && n.parHeure <= 150)) throw Object.assign(new Error("requêtes par heure : de 10 à 150"), { code: 400 });
    if (!(n.torrentsParJour >= 10 && n.torrentsParJour <= 200)) throw Object.assign(new Error(".torrent par jour : de 10 à 200"), { code: 400 });
    if (!(n.jours >= 7 && n.jours <= 365)) throw Object.assign(new Error("nouvelle recherche : de 7 à 365 jours"), { code: 400 });
    const brut = lireJson(config.FICHIER_REGLAGES, null);
    if (!brut || typeof brut !== "object" || Array.isArray(brut)) throw Object.assign(new Error("réglages introuvables"), { code: 409 });
    brut.jumeauxBibliotheque = n;
    const tmp = `${config.FICHIER_REGLAGES}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(brut, null, 2), "utf8"); fs.renameSync(tmp, config.FICHIER_REGLAGES);
    config.garderCopieLisible();
    const r = R();
    log(`réglages enregistrés (${r.actif ? "activé" : "arrêté"} ; ${r.trackers.map((t) => NOMS[t]).join(", ") || "aucun tracker"} ; ${r.horsPartage ? "torrents en partage et films hors partage" : "torrents en partage seulement"} ; petits fichiers en plus ${r.annexes === "ecarte" ? "écartés" : "acceptés"} ; vérifications ${r.debut} – ${r.fin} ; ${r.parHeure} requêtes par heure, ${r.torrentsParJour} .torrent par jour et par tracker).`);
    if (r.actif && !avant.actif) { F.scanLe = null; if (!F.debut) F.debut = new Date().toISOString(); plusTard(); setTimeout(() => tic().catch(() => {}), 500); }
    // tracker décoché : ses recherches pas commencées sont oubliées (gardées s'il est recoché : il repart de « chercher »)
    for (const it of Object.values(F.items)) for (const tr of Object.keys(it.cibles || {})) if (!r.trackers.includes(tr) && ["chercher", "comparer"].includes(it.cibles[tr].etat)) delete it.cibles[tr];
    plusTard();
    return etat();
  }

  // ---------- Plage de vérification ----------
  function dansPlage(r, m = new Date()) {
    const a = minutesDe(r.debut), b = minutesDe(r.fin), x = m.getHours() * 60 + m.getMinutes();
    return a < b ? x >= a && x < b : x >= a || x < b;
  }
  function finPlageAujourdhui(r, m = new Date()) { // la plage du jour est-elle finie ? (plage qui passe minuit : jamais « finie » avant sa fin du matin)
    const a = minutesDe(r.debut), b = minutesDe(r.fin), x = m.getHours() * 60 + m.getMinutes();
    return a < b ? x >= b : x >= b && x < a;
  }

  // ---------- Compteurs du jour ----------
  function nouveauJour() {
    const j = jourLocal();
    if (F.compteurs.j !== j) F.compteurs = { j, torrents: {}, ajoutes: {}, partiels: {} };
    for (const tr of Object.keys(F.heures)) F.heures[tr] = (F.heures[tr] || []).filter((t) => Date.now() - t < 3600 * 1000);
  }
  const compter = (quoi, tr, n = 1) => { F.compteurs[quoi][tr] = (F.compteurs[quoi][tr] || 0) + n; };
  const requetesHeure = (tr) => (F.heures[tr] || []).filter((t) => Date.now() - t < 3600 * 1000).length;

  // ---------- Préférences de qBittorrent qui rendent les petits fichiers en plus dangereux ----------
  let prefs = { t: 0, v: null };
  async function prefsProbleme(frais = false) {
    if (frais || Date.now() - prefs.t > 3600 * 1000 || !prefs.v) {
      try { const p = await d.qbit("app/preferences"); prefs = { t: Date.now(), v: p && typeof p === "object" ? p : null }; } catch (e) { return prefs.v ? probleme(prefs.v) : null; }
    }
    return prefs.v ? probleme(prefs.v) : null;
  }
  const probleme = (p) => p.incomplete_files_ext ? "qBittorrent ajoute « .!qB » aux fichiers incomplets (Options → Téléchargements)"
    : p.temp_path_enabled ? "qBittorrent garde les fichiers incomplets dans un autre dossier (Options → Téléchargements)" : null;

  // ---------- Inventaire : torrents de qBittorrent + films hors partage de la base ----------
  let baseVue = 0;
  async function trackerDuTorrent(t) {
    const h = String(t.hash).toLowerCase();
    const parHash = d.trackerDeHash(h);
    if (parHash) return parHash;
    const u = trackerDUrl(t.tracker);
    if (u) return u;
    const c = F.trackersQ[h];
    if (c && (c.tr || Date.now() - Date.parse(c.date) < 24 * 3600 * 1000)) return c.tr;
    let tr = null;
    try { const l = await d.qbit("torrents/trackers", { params: { hash: h } }); for (const x of Array.isArray(l) ? l : []) { tr = trackerDUrl(x.url); if (tr) break; } } catch (e) { /* au prochain inventaire */ }
    F.trackersQ[h] = { tr, date: new Date().toISOString() };
    return tr;
  }
  async function inventaire() {
    const r = R();
    const torrents = await d.qbit("torrents/info");
    if (!Array.isArray(torrents)) throw new Error("qBittorrent ne donne pas la liste des torrents");
    const vus = new Set(torrents.map((t) => String(t.hash).toLowerCase()));
    for (const h of Object.keys(F.fichiersQ)) if (!vus.has(h)) delete F.fichiersQ[h];
    for (const h of Object.keys(F.trackersQ)) if (!vus.has(h)) delete F.trackersQ[h];
    let nouveaux = 0;
    for (const t of torrents) {
      const h = String(t.hash).toLowerCase();
      if (F.fichiersQ[h] && (F.fichiersQ[h].length || !(t.size > 0))) continue;
      try { const l = await d.qbit("torrents/files", { params: { hash: h } }); F.fichiersQ[h] = (Array.isArray(l) ? l : []).map((f) => [String(f.name).replace(/\\/g, "/"), Number(f.size)]); nouveaux++; }
      catch (e) { /* au prochain inventaire */ }
      if (nouveaux % 50 === 49) await attendre(200); // qBittorrent laissé respirer pendant le premier inventaire
    }
    // vidéos (fichiers de plus de 1 Mo) de chaque torrent, en chemin local ; regroupement des torrents qui partagent une vidéo
    const infos = new Map(), parChemin = new Map(), taillesQ = new Set();
    for (const t of torrents) {
      const h = String(t.hash).toLowerCase();
      const gros = (F.fichiersQ[h] || []).filter(([, s]) => s > ANNEXES_MAX);
      const locaux = gros.map(([n, s]) => ({ local: config.versLocal(path.posix.join(String(t.save_path || "").replace(/\\/g, "/"), n)), taille: s, n }));
      infos.set(h, { t, h, locaux, tags: String(t.tags || "").split(",").map((x) => x.trim()) });
      for (const x of locaux) { taillesQ.add(x.taille); if (x.local) { const k = cleChemin(x.local); if (!parChemin.has(k)) parChemin.set(k, new Set()); parChemin.get(k).add(h); } }
    }
    // regroupement (union-find) : deux torrents qui ont une vidéo au même chemin = la même release (jumeaux)
    const parent = new Map([...infos.keys()].map((h) => [h, h]));
    const racine = (h) => { while (parent.get(h) !== h) { parent.set(h, parent.get(parent.get(h))); h = parent.get(h); } return h; };
    for (const s of parChemin.values()) { const l = [...s]; for (let k = 1; k < l.length; k++) parent.set(racine(l[k]), racine(l[0])); }
    const groupesMap = new Map();
    for (const h of infos.keys()) { const g = racine(h); if (!groupesMap.has(g)) groupesMap.set(g, []); groupesMap.get(g).push(h); }
    // base du NAS : œuvre de chaque vidéo
    const b = d.lireBase();
    const parFichier = new Map();
    for (const [k, l] of b.parOeuvre) for (const e of l) if (e.chemin) parFichier.set(cleChemin(e.chemin), { e, oeuvre: k });
    const maintenant = new Date().toISOString(), vuesItems = new Set(), faits = new Set();
    const tr0 = r.trackers;
    // a) torrents en partage
    const mesPartiels = new Set(Object.values(F.items).flatMap((it) => Object.values(it.cibles || {}).filter((c) => c.etat === "partiel" && c.hash).flatMap((c) => [c.hash, qid(c)])));
    for (const g of groupesMap.values()) {
      const membres = g.map((h) => infos.get(h)).filter(Boolean);
      const complets = membres.filter((x) => Number(x.t.progress) >= 1 && !occupe(x.t) && x.locaux.length && x.locaux.every((l) => l.local));
      const principal = complets.find((x) => !x.tags.includes(ETIQUETTE) && d.trackerDeHash(x.h) === "c411") || complets.find((x) => !x.tags.includes(ETIQUETTE)) || complets[0];
      const tous = membres.flatMap((x) => x.locaux.filter((l) => l.local));
      if (!tous.length) continue;
      const video = (principal || membres[0]).locaux.slice().sort((a2, b2) => b2.taille - a2.taille)[0];
      if (!video?.local) continue;
      const cle = `v|${cleChemin(video.local)}`;
      if (faits.has(cle)) continue;
      faits.add(cle);
      const presents = new Set();
      // trackers où la release est déjà : torrents complets seulement (un jumeau laissé à l'arrêt ne compte pas)
      for (const x of membres) { if (Number(x.t.progress) < 1 || mesPartiels.has(x.h)) continue; const tr = await trackerDuTorrent(x.t); if (tr) presents.add(tr); }
      const it = F.items[cle] || (F.items[cle] = { cle, cibles: {}, ajoute: maintenant });
      it.vu = maintenant; vuesItems.add(cle);
      it.presents = [...presents];
      const id = membres.flatMap((x) => x.locaux).map((l) => l.local && parFichier.get(cleChemin(l.local))).find(Boolean);
      decrireOeuvre(it, id, video.local);
      if (principal) {
        it.genre = "q"; it.principal = principal.h; it.savePath = String(principal.t.save_path || "").replace(/\\/g, "/"); it.categorie = principal.t.category || "";
        it.fichiers = (F.fichiersQ[principal.h] || []).map(([n, s], i) => ({ i, chemin: n, taille: s }));
        it.taille = it.fichiers.reduce((t, f) => t + f.taille, 0);
        for (const tr of d.partagesEnCours(principal.h) || []) presents.add(tr); // « Partager aussi sur… » en cours
        it.presents = [...presents];
      }
      majCibles(it, tr0, r);
    }
    // b) films du NAS hors partage
    if (r.horsPartage) {
      for (const [k, x] of parFichier) {
        if (!x.oeuvre.startsWith("movie|") || parChemin.has(k) || /[\\/]\.corbeille-scripts[\\/]/.test(x.e.chemin)) continue;
        const cle = `v|${k}`;
        if (faits.has(cle)) continue;
        const taille = tailleDe(x.e.chemin);
        if (!(taille > ANNEXES_MAX) || taillesQ.has(taille)) continue; // absent, ou même taille qu'un fichier de qBittorrent (sans doute le même ailleurs)
        const sp = config.versQbit(path.dirname(x.e.chemin));
        if (!sp) continue;
        faits.add(cle);
        const it = F.items[cle] || (F.items[cle] = { cle, cibles: {}, ajoute: maintenant });
        it.vu = maintenant; vuesItems.add(cle);
        decrireOeuvre(it, x, x.e.chemin);
        it.genre = "f"; it.principal = null; it.savePath = sp.replace(/\\/g, "/"); it.categorie = "";
        it.fichiers = [{ i: 0, chemin: path.basename(x.e.chemin), taille }];
        it.taille = taille; it.presents = [];
        majCibles(it, tr0, r);
      }
    }
    // entrées disparues (fichier supprimé, remplacé, torrent retiré) : oubliées, sauf une vérification en cours
    for (const [cle, it] of Object.entries(F.items)) {
      if (vuesItems.has(cle)) continue;
      if (Object.values(it.cibles || {}).some((c) => c.etat === "verif")) continue;
      for (const [tr, c] of Object.entries(it.cibles || {})) if (c.hash) oublierTorrent(c.hash, tr);
      delete F.items[cle];
    }
    F.scanLe = maintenant; baseVue = b.mtime || 0;
    plusTard();
  }
  function decrireOeuvre(it, x, local) {
    const tm = x?.e?.analyse?.tmdb;
    it.oeuvre = x?.oeuvre || null;
    it.titre = tm?.titre || it.titre || path.basename(local);
    it.annee = tm?.annee || null;
    it.saison = it.oeuvre?.startsWith("tv|") && x.e.analyse?.saison != null ? Number(x.e.analyse.saison) : null;
    it.local = local;
  }
  function majCibles(it, trackers, r) {
    for (const tr of trackers) {
      const c = it.cibles[tr];
      if (c && ["fait", "verif", "partiel", "ignore"].includes(c.etat)) continue; // déjà traité : gardé tel quel
      if (it.presents.includes(tr)) { it.cibles[tr] = { etat: "deja", date: c?.date || new Date().toISOString(), vus: c?.vus || [], detail: "la release est déjà en partage sur ce tracker" }; continue; }
      if (!it.oeuvre) { it.cibles[tr] = { etat: "non-identifie", date: new Date().toISOString(), detail: "pas identifié dans la base du NAS (pas de fiche TMDB)" }; continue; }
      if (!c || c.etat === "non-identifie" || c.etat === "deja") { it.cibles[tr] = { etat: "chercher", date: new Date().toISOString(), vus: c?.vus || [] }; continue; }
      // nouvelle recherche : sans jumeau au bout de N jours ; erreur au bout d'un jour
      const age = Date.now() - Date.parse(c.date || 0);
      if ((r.relance && ["absent", "refuse"].includes(c.etat) && age > r.jours * 24 * 3600 * 1000) || (c.etat === "erreur" && age > 24 * 3600 * 1000))
        it.cibles[tr] = { etat: "chercher", date: new Date().toISOString(), vus: c.vus || [] };
      // jumeau à l'arrêt retiré de qBittorrent à la main : la place est libre, mais cette release n'est pas réessayée
    }
  }

  // ---------- Fichiers qui vont être remplacés (28/11/2026) ----------
  // Une nouvelle version ajoutée depuis Rechercher, terminée et vraiment téléchargée, existe pour la même œuvre dans le même
  // dossier (série : même saison) : ton ancien fichier va partir avec Remplacer. Aucun jumeau n'est cherché, comparé ni vérifié
  // pour lui (avant : un jumeau YggReborn ajouté à l'ancien fichier de « Le Drôle de Noël de Scrooge » le faisait passer pour
  // plus récent que la nouvelle version, et Remplacer le gardait). Les entrées restent dans leur état : si la nouvelle version
  // est annulée, elles reprennent d'elles-mêmes. Revu au plus toutes les 60 s (une requête à qBittorrent).
  let enRemplacement = { t: 0, v: new Set() };
  async function fichiersEnRemplacement() {
    if (Date.now() - enRemplacement.t < 60000) return enRemplacement.v;
    const ajouts = lireJson(path.join(base, "ajouts-recherche.json"), {});
    const hs = Object.keys(ajouts).filter((h) => /^[0-9a-f]{40}$/.test(h) && ajouts[h]?.id && ["movie", "tv"].includes(ajouts[h].type));
    const s = new Set();
    if (hs.length) {
      let ts;
      try { ts = await d.qbit("torrents/info", { params: { hashes: hs.join("|") } }); }
      catch (e) { return enRemplacement.v; } // qBittorrent injoignable : liste précédente gardée
      const b = d.lireBase();
      const parChemin = new Map();
      for (const l of b.parOeuvre.values()) for (const e of l) if (e.chemin) parChemin.set(cleChemin(e.chemin), e);
      const prets = [];
      for (const t of Array.isArray(ts) ? ts : []) {
        const h = String(t.hash).toLowerCase(), a = ajouts[h] || (t.infohash_v1 && ajouts[String(t.infohash_v1).toLowerCase()]);
        if (!a || !(Number(t.progress) >= 1) || (t.downloaded || 0) < 0.5 * (t.total_size || t.size || 1)) continue; // pas fini, ou cross-seed de ton fichier
        let fichiers = F.fichiersQ[h];
        if (!fichiers?.length) {
          try { const l = await d.qbit("torrents/files", { params: { hash: h } }); fichiers = (Array.isArray(l) ? l : []).map((f) => [String(f.name).replace(/\\/g, "/"), Number(f.size)]); }
          catch (e) { continue; }
        }
        const locaux = fichiers.filter(([, sz]) => sz > ANNEXES_MAX).map(([n]) => config.versLocal(path.posix.join(String(t.save_path || "").replace(/\\/g, "/"), n))).filter(Boolean);
        if (!locaux.length) continue;
        prets.push({ oeuvre: `${a.type}|${a.id}`, type: a.type, fin: Number(t.completion_on) || 0, locaux: new Set(locaux.map(cleChemin)), dossier: config.dossierDe(locaux[0]) });
      }
      for (const p of prets) {
        let saisons = null;
        if (p.type === "tv") {
          saisons = new Set([...p.locaux].map((k) => parChemin.get(k)?.analyse?.saison).filter((x) => x != null).map(Number));
          if (!saisons.size) continue; // saisons du pack inconnues dans la base : rien n'est écarté
        }
        for (const e of b.parOeuvre.get(p.oeuvre) || []) {
          const k = cleChemin(e.chemin);
          if (!e.chemin || p.locaux.has(k)) continue;                                                  // la nouvelle version elle-même
          const de = config.dossierDe(e.chemin);
          if (p.dossier && de && de.i !== p.dossier.i) continue;                                        // autre dossier : autre bibliothèque
          if (saisons && !saisons.has(Number(e.analyse?.saison))) continue;
          if (prets.some((q) => q !== p && q.locaux.has(k) && q.fin >= p.fin)) continue;               // fichier d'un ajout plus récent
          s.add(k);
        }
      }
    }
    const avant = enRemplacement.v;
    const nouveaux = [...s].filter((k) => !avant.has(k));
    if (nouveaux.length && enRemplacement.t) log(`${nouveaux.length} fichier${nouveaux.length > 1 ? "s" : ""} avec une nouvelle version prête : pas de jumeau cherché pour ${nouveaux.length > 1 ? "eux" : "lui"} (Remplacer va ${nouveaux.length > 1 ? "les" : "le"} retirer).`);
    enRemplacement = { t: Date.now(), v: s };
    return s;
  }
  const remplace = (it) => !!it?.local && enRemplacement.v.has(cleChemin(it.local));

  // ---------- Recherche et comparaison, par tracker ----------
  const occupeTr = {};
  const nomItem = (it) => `« ${it.titre}${it.annee ? ` (${it.annee})` : ""}${it.saison != null ? ` · saison ${it.saison}` : ""} »`;
  function aChercher(tr) {
    const l = [];
    for (const it of Object.values(F.items)) { const c = it.cibles?.[tr]; if (c?.etat === "chercher" && !(c.apres > Date.now()) && !remplace(it)) l.push(it); }
    return l.sort((a, b) => (a.genre === b.genre ? 0 : a.genre === "q" ? -1 : 1) || String(a.ajoute).localeCompare(String(b.ajoute)));
  }
  function aComparer(tr) {
    for (const it of Object.values(F.items)) { const c = it.cibles?.[tr]; if (c?.etat === "comparer" && !(c.apres > Date.now()) && !remplace(it)) return it; }
    return null;
  }
  async function etapeTracker(tr, r) {
    const dispo = d.disponible(tr);
    if (!dispo.ok || dispo.pause) return;
    // 1. un .torrent à comparer (budget du jour)
    const itc = aComparer(tr);
    if (itc && (F.compteurs.torrents[tr] || 0) < r.torrentsParJour) return comparer(itc, tr, r);
    // 2. une recherche (budget de l'heure ; une recherche YggReborn = 1 à 2 requêtes)
    if (requetesHeure(tr) + 2 > r.parHeure) return;
    const l = aChercher(tr);
    if (!l.length) return;
    const oeuvre = l[0].oeuvre, [type, id] = oeuvre.split("|");
    let rep;
    try { rep = await d.versions(tr, type, Number(id), FRAIS); }
    catch (e) {
      if (e.code === "pause" || e.code === "cle") return; // tracker en pause (429) ou clé absente : au prochain tour
      for (const it of l.filter((x) => x.oeuvre === oeuvre)) { const c = it.cibles[tr]; c.essais = (c.essais || 0) + 1; c.detail = `recherche impossible : ${e.message}`; c.apres = Date.now() + 3600 * 1000; if (c.essais >= ESSAIS) { c.etat = "erreur"; c.date = new Date().toISOString(); } }
      plusTard(); return;
    }
    for (let k = 0; k < (rep.requetes || 0); k++) (F.heures[tr] ||= []).push(Date.now());
    if (rep.erreur && !rep.liste.length) {
      for (const it of l.filter((x) => x.oeuvre === oeuvre)) { const c = it.cibles[tr]; c.detail = `recherche impossible : ${rep.erreur}`; c.apres = Date.now() + 3600 * 1000; }
      plusTard(); return;
    }
    const dans = await hashesQbit();
    for (const it of Object.values(F.items).filter((x) => x.oeuvre === oeuvre && x.cibles?.[tr]?.etat === "chercher" && !remplace(x))) {
      const c = it.cibles[tr];
      const cand = rep.liste.filter((v) => v.hash && proches(v.taille, it.taille) && !(c.vus || []).includes(String(v.hash).toLowerCase()))
        .map((v) => ({ hash: String(v.hash).toLowerCase(), titre: v.titre, taille: v.taille, seeders: v.seeders ?? -1 }))
        .sort((a, b) => (b.seeders || 0) - (a.seeders || 0));
      const deja = cand.find((v) => dans?.has(v.hash));
      if (deja) { it.cibles[tr] = { ...c, etat: "deja", date: new Date().toISOString(), hash: deja.hash, titreRel: deja.titre, detail: "cette release est déjà dans qBittorrent" }; continue; }
      if (!cand.length) it.cibles[tr] = { etat: "absent", date: new Date().toISOString(), vus: c.vus || [], raison: rep.liste.length ? "autres" : "aucune",
        detail: rep.liste.length ? `l'œuvre est sur ${NOMS[tr]} (${rep.liste.length} version${rep.liste.length > 1 ? "s" : ""}), en d'autres releases` : `aucune version sur ${NOMS[tr]}` };
      else it.cibles[tr] = { etat: "comparer", date: new Date().toISOString(), vus: c.vus || [], cand, detail: `${cand.length} release${cand.length > 1 ? "s" : ""} de même taille : comparaison du .torrent` };
    }
    plusTard();
  }
  let cacheHashes = { t: 0, v: null };
  async function hashesQbit() {
    if (Date.now() - cacheHashes.t < 60000 && cacheHashes.v) return cacheHashes.v;
    try { const l = await d.qbit("torrents/info"); cacheHashes = { t: Date.now(), v: new Set(l.map((t) => String(t.hash).toLowerCase())) }; } catch (e) { /* */ }
    return cacheHashes.v;
  }
  async function comparer(it, tr, r) {
    const c = it.cibles[tr], v = c.cand?.[0];
    if (!v) { it.cibles[tr] = { etat: "chercher", date: new Date().toISOString(), vus: c.vus || [] }; plusTard(); return; }
    let buf;
    try {
      buf = lireTorrent(v.hash, tr);
      if (!buf) { compter("torrents", tr); buf = await d.telecharger(v.hash, tr); }
      if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
      const siens = d.fichiersTorrent(buf).map((f, i) => ({ i, ...f }));
      const a = associer(it.fichiers || [], siens, { annexes: r.annexes });
      if (!a.ok) {
        c.vus = [...new Set([...(c.vus || []), v.hash])]; c.cand.shift(); c.derniereRaison = a.raison;
        if (!c.cand.length) it.cibles[tr] = { etat: "refuse", date: new Date().toISOString(), vus: c.vus, hash: v.hash, titreRel: v.titre, seeders: v.seeders, detail: `taille proche dans la recherche, mais ${a.raison} d'après le .torrent : non ajouté` };
        plusTard(); return;
      }
      fs.mkdirSync(DOSSIER, { recursive: true });
      fs.writeFileSync(fichierTorrent(v.hash, tr), buf);
      const renommes = a.paires.filter((p) => p.tc !== p.cible).length, ann = a.annexes.reduce((t, x) => t + x.taille, 0);
      it.cibles[tr] = { etat: "attente", date: new Date().toISOString(), vus: c.vus || [], hash: v.hash, titreRel: v.titre, seeders: v.seeders, taille: v.taille,
        paires: a.paires, annexes: a.annexes,
        detail: `fichiers identiques${renommes ? " (noms différents : pointés sur les tiens)" : ""}${a.annexes.length ? ` + ${a.annexes.length} petit${a.annexes.length > 1 ? "s" : ""} fichier${a.annexes.length > 1 ? "s" : ""} en plus (${Math.max(1, Math.round(ann / 1024))} Ko, téléchargé${a.annexes.length > 1 ? "s" : ""})` : ""}` };
      plusTard();
    } catch (e) {
      if (e.code === "pause") return; // tracker en pause : au prochain tour, sans compter d'essai
      c.essais = (c.essais || 0) + 1; c.apres = Date.now() + 15 * 60 * 1000; c.detail = `.torrent : ${e.message}`;
      if (c.essais >= ESSAIS || /pas un fichier \.torrent|illisible|version 2|inconnu/.test(e.message)) {
        c.vus = [...new Set([...(c.vus || []), v.hash])]; c.cand.shift(); c.essais = 0;
        if (!c.cand.length) it.cibles[tr] = { etat: "erreur", date: new Date().toISOString(), vus: c.vus, detail: `.torrent impossible à lire ou à télécharger (${e.message})` };
      }
      plusTard();
    }
  }

  // ---------- Vérification par qBittorrent : une à la fois, pendant la plage ----------
  const cibleDe = (cle, tr) => F.items[cle]?.cibles?.[tr] || null;
  function suivanteAVerifier(r) {
    const l = [];
    for (const it of Object.values(F.items)) for (const [tr, c] of Object.entries(it.cibles || {})) if (c.etat === "attente" && (c.force || !(c.apres > Date.now())) && !remplace(it)) l.push({ it, tr, c });
    const forcee = l.find((x) => x.c.force);
    if (forcee) return forcee;
    if (!dansPlage(r)) return null;
    return l.sort((a, b) => String(a.c.date).localeCompare(String(b.c.date)))[0] || null;
  }
  function refuser(it, tr, detail) {
    const c = it.cibles[tr];
    it.cibles[tr] = { etat: "refuse", date: new Date().toISOString(), vus: [...new Set([...(c.vus || []), c.hash].filter(Boolean))], hash: c.hash, titreRel: c.titreRel, seeders: c.seeders, detail };
    oublierTorrent(c.hash, tr);
    log(`${nomItem(it)} sur ${NOMS[tr]} : ${detail}.`);
    plusTard();
  }
  async function demarrerVerif(it, tr, r) {
    const c = it.cibles[tr];
    const toutes = await d.qbit("torrents/info");
    if (toutes.some((t) => /^(checking|queuedForChecking|moving)/.test(String(t.state || "")))) return; // qBittorrent vérifie ou déplace déjà autre chose : attendre
    // .torrent lu d'abord : sa vraie empreinte dit si ce torrent est déjà dans qBittorrent
    const buf = lireTorrent(c.hash, tr);
    if (!buf) { it.cibles[tr] = { etat: "comparer", date: new Date().toISOString(), vus: c.vus || [], cand: [{ hash: c.hash, titre: c.titreRel, taille: c.taille, seeders: c.seeders }] }; plusTard(); return; }
    let E;
    try { E = EMP.empreinte(buf); } catch (e) { return refuser(it, tr, `.torrent illisible (${e.message})`); }
    if (E.id !== c.hash) { c.qh = E.id; d.memoire?.noter(c.hash, E.id); }
    const present = EMP.trouver(toutes, E);
    let reprise = false;
    if (present) {
      const tags = String(present.tags || "").split(",").map((x) => x.trim());
      const autre = Object.values(F.items).some((it2) => Object.entries(it2.cibles || {}).some(([tr2, c2]) => c2 !== c && qid(c2) === E.id && ["fait", "partiel", "verif"].includes(c2.etat)));
      if (tags.includes(ETIQUETTE) && Number(present.progress) < 1 && !occupe(present) && !/^(uploading|stalledUP|forcedUP|downloading|stalledDL|forcedDL|metaDL)/.test(String(present.state || "")) && !autre) {
        // reste d'un ajout raté (avant le correctif du 27/11) : à l'arrêt, jamais pointé ni vérifié -> repris tel quel
        reprise = true;
      } else if (Number(present.progress) >= 1 && !occupe(present)) {
        // même torrent (même empreinte réelle) déjà complet, venu d'un autre tracker ou de ta version : ce tracker lui est ajouté
        try {
          const n = await EMP.fusionner(d.qbit, String(present.hash).toLowerCase(), buf);
          it.cibles[tr] = { ...c, etat: "fait", date: new Date().toISOString(), paires: undefined, qh: String(present.hash).toLowerCase(),
            detail: n ? `même torrent que « ${present.name} » : tracker ${NOMS[tr]} ajouté à ce torrent (il partage sur les deux)` : `même torrent que « ${present.name} », qui annonce déjà sur ${NOMS[tr]}` };
          compter("ajoutes", tr);
          log(`${nomItem(it)} : même torrent que « ${present.name} », ${n ? `tracker ${NOMS[tr]} ajouté` : `annonce déjà sur ${NOMS[tr]}`}.`);
        } catch (e) { it.cibles[tr] = { ...c, etat: "deja", date: new Date().toISOString(), detail: `déjà dans qBittorrent (« ${present.name} ») ; tracker ${NOMS[tr]} pas ajouté (${e.message})` }; }
        oublierTorrent(c.hash, tr); plusTard(); return;
      } else { it.cibles[tr] = { ...c, etat: "deja", date: new Date().toISOString(), detail: `déjà dans qBittorrent (« ${present.name} »)` }; oublierTorrent(c.hash, tr); plusTard(); return; }
    }
    // tes fichiers : toujours là, même taille
    if (it.genre === "q") {
      const p = toutes.find((t) => String(t.hash).toLowerCase() === it.principal);
      if (!p || Number(p.progress) < 1) { c.apres = Date.now() + 3600 * 1000; c.detail = "ta version n'est plus complète dans qBittorrent : nouvel essai plus tard"; delete c.force; plusTard(); return; }
    }
    for (const p of c.paires || []) {
      const m = (it.fichiers || []).find((f) => f.i === p.mi);
      const loc = m && config.versLocal(path.posix.join(it.savePath, p.cible));
      if (!loc || tailleDe(loc) !== m.taille) return refuser(it, tr, `ton fichier a changé ou n'est plus là (${p.cible})`);
      // chemin d'origine du jumeau déjà pris par un AUTRE fichier : le renommer dans qBittorrent déplacerait ce fichier
      if (p.tc !== p.cible) { const o = config.versLocal(path.posix.join(it.savePath, p.tc)); if (!o || existe(o)) return refuser(it, tr, `un autre fichier porte déjà le nom d'origine « ${p.tc} »`); }
    }
    if ((c.annexes || []).length) {
      const pb = await prefsProbleme(true); // relu juste avant : une option changée dans qBittorrent compte tout de suite
      if (pb) { c.apres = Date.now() + 3600 * 1000; delete c.force; c.detail = `en attente : petits fichiers en plus impossibles tant que ${pb.replace(/^qBittorrent /, "qBittorrent ")}`; plusTard(); return; }
      for (const a of c.annexes) { const o = config.versLocal(path.posix.join(it.savePath, a.tc)); if (!o || existe(o)) return refuser(it, tr, `un autre fichier porte déjà le nom d'origine « ${a.tc} »`); }
    }
    const h = E.id;
    try {
      if (!reprise) {
      const corps = new FormData();
      corps.append("torrents", new Blob([buf], { type: "application/x-bittorrent" }), `${c.hash}.torrent`);
      corps.append("paused", "true"); corps.append("stopped", "true"); // qBittorrent 4 / 5
      corps.append("savepath", it.savePath); corps.append("autoTMM", "false");
      corps.append("contentLayout", "Original");
      corps.append("tags", ETIQUETTE);
      if (it.categorie) corps.append("category", it.categorie);
      const rep = await d.qbit("torrents/add", { corps });
      if (/fail/i.test(String(rep))) throw new Error("qBittorrent a refusé le torrent");
      }
      let siens = [];
      for (let k = 0; k < 15 && !siens.length; k++) {
        await attendre(k ? 1000 : 300);
        const l = await d.qbit("torrents/files", { params: { hash: h } }).catch(() => []);
        siens = (Array.isArray(l) ? l : []).map((f, i) => ({ i: Number.isInteger(f.index) ? f.index : i, chemin: String(f.name).replace(/\\/g, "/") }));
      }
      if (!siens.length) throw new Error("ajouté, mais qBittorrent ne montre pas ses fichiers");
      const trouver = (ti, tc) => siens.find((f) => f.chemin === tc) || siens.find((f) => f.i === ti);
      for (const p of c.paires || []) {
        const s = trouver(p.ti, p.tc);
        if (!s) throw new Error("fichier introuvable pour le pointage");
        if (s.chemin !== p.cible) await poster("torrents/renameFile", { hash: h, oldPath: s.chemin, newPath: p.cible });
      }
      for (const a of c.annexes || []) {
        const s = trouver(a.ti, a.tc);
        if (!s) throw new Error("petit fichier en plus introuvable");
        a.cible = `${DOSSIER_ANNEXES}/${c.hash.slice(0, 12)}/${path.posix.basename(a.tc)}`;
        if (s.chemin !== a.cible) await poster("torrents/renameFile", { hash: h, oldPath: s.chemin, newPath: a.cible });
      }
      // reste repris : il peut venir de l'autre tracker (même torrent sur les deux) -> les adresses d'annonce de celui-ci aussi
      if (reprise) await EMP.fusionner(d.qbit, h, buf).catch(() => 0);
      await poster("torrents/recheck", { hashes: h });
      c.etat = "verif"; c.verifLe = Date.now(); c.ajouteLe = new Date().toISOString(); delete c.force;
      c.detail = "vérification par qBittorrent…";
      F.verif = { cle: it.cle, tr };
      log(`${nomItem(it)} ${reprise ? "repris" : "ajouté"} sur ${NOMS[tr]} (à l'arrêt, pointé sur tes fichiers), vérification en cours.`);
      plusTard();
    } catch (e) {
      // ajout raté : le torrent éventuellement ajouté est retiré (sans fichiers), essai suivant plus tard
      if (!reprise) try { await poster("torrents/delete", { hashes: h, deleteFiles: "false" }); } catch (err) { /* */ }
      c.essais = (c.essais || 0) + 1; c.apres = Date.now() + 15 * 60 * 1000; delete c.force;
      c.detail = `ajout dans qBittorrent : ${e.message}`;
      if (c.essais >= ESSAIS) refuser(it, tr, `ajout dans qBittorrent impossible (${e.message})`);
      plusTard();
    }
  }
  async function demarrer(h) {
    try { await poster("torrents/start", { hashes: h }); } // qBittorrent 5
    catch (err) { if (/404/.test(err.message)) await poster("torrents/resume", { hashes: h }); else throw err; } // qBittorrent 4
  }
  async function juger() {
    const { cle, tr } = F.verif;
    const it = F.items[cle], c = it?.cibles?.[tr];
    if (!c || c.etat !== "verif") { F.verif = null; plusTard(); return; }
    if (Date.now() - (c.verifLe || 0) < DELAI_VERIF) return;
    const [t] = (await d.qbit("torrents/info", { params: { hashes: qid(c) } })) || [];
    if (!t) { F.verif = null; refuser(it, tr, "retiré de qBittorrent pendant la vérification"); return; }
    if (occupe(t)) return;
    const p = Number(t.progress) || 0, reste = Number(t.amount_left);
    const ann = (c.annexes || []).reduce((s, a) => s + a.taille, 0);
    let piece = 0;
    if (p < 1 && ann) { try { piece = Number((await d.qbit("torrents/properties", { params: { hash: qid(c) } }))?.piece_size) || 0; } catch (e) { /* */ } }
    const seulementAnnexes = p < 1 && ann > 0 && Number.isFinite(reste) && reste <= ann + 2 * piece;
    F.verif = null;
    if (p >= 1 || seulementAnnexes) {
      try {
        await demarrer(qid(c));
        it.cibles[tr] = { ...c, etat: "fait", date: new Date().toISOString(), paires: undefined, detail: seulementAnnexes ? "vérifié (ta vidéo complète), démarré : petits fichiers en plus téléchargés" : "vérifié à 100 %, démarré" };
        compter("ajoutes", tr);
        log(`${nomItem(it)} partagé aussi sur ${NOMS[tr]} (${seulementAnnexes ? "vidéo vérifiée, petits fichiers en plus téléchargés" : "vérifié à 100 %"}).`);
      } catch (e) { it.cibles[tr] = { ...c, etat: "partiel", date: new Date().toISOString(), detail: `vérifié, mais pas démarré (${e.message}) : démarre-le dans qBittorrent` }; compter("partiels", tr); }
    } else {
      const pct = String(Math.floor(p * 1000) / 10).replace(".", ",");
      it.cibles[tr] = { ...c, etat: "partiel", date: new Date().toISOString(), vus: [...new Set([...(c.vus || []), c.hash])], detail: `vérifié à ${pct} % : laissé à l'arrêt dans qBittorrent (même taille, mais contenu différent)` };
      compter("partiels", tr);
      log(`${nomItem(it)} sur ${NOMS[tr]} vérifié à ${pct} % seulement : laissé à l'arrêt.`);
    }
    oublierTorrent(c.hash, tr);
    plusTard();
  }

  // ---------- Nouveautés des trackers : une release de même taille qu'une de tes entrées, comparée sans attendre ----------
  if (d.nouveautes?.ecouter) d.nouveautes.ecouter(({ tracker, oeuvre, version }) => {
    const r = R();
    if (!r.actif || !r.trackers.includes(tracker) || !version?.hash) return;
    const k = `${oeuvre.type}|${oeuvre.id}`, h = String(version.hash).toLowerCase();
    let n = 0;
    for (const it of Object.values(F.items)) {
      if (it.oeuvre !== k || !proches(version.taille, it.taille)) continue;
      const c = it.cibles?.[tracker];
      if (!c || !["chercher", "absent", "refuse"].includes(c.etat) || (c.vus || []).includes(h)) continue;
      it.cibles[tracker] = { etat: "comparer", date: new Date().toISOString(), vus: c.vus || [], cand: [{ hash: h, titre: version.titre, taille: version.taille, seeders: version.seeders ?? -1 }], detail: "nouvelle release de même taille (surveillance des nouveautés) : comparaison du .torrent" };
      n++;
    }
    if (n) plusTard();
  });

  // ---------- Telegram : résumé du jour, à la fin de la plage ----------
  async function telegram(texte) {
    const s = config.secrets(), jeton = s.telegramJeton, chat = s.telegramChat;
    if (!jeton || !chat) return;
    try {
      const rep = await fetch(`https://api.telegram.org/bot${jeton}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text: texte, disable_web_page_preview: true }), signal: AbortSignal.timeout(15000) });
      const j = await rep.json().catch(() => ({}));
      if (!rep.ok || j.ok === false) throw new Error(j.description || `HTTP ${rep.status}`);
    } catch (e) { log(`résumé Telegram non envoyé (${e.message}).`); }
  }
  async function resume(r) {
    if (!r.telegram || F.resumeLe === F.compteurs.j || !finPlageAujourdhui(r)) return;
    F.resumeLe = F.compteurs.j; plusTard();
    const a = F.compteurs.ajoutes, p = F.compteurs.partiels;
    const na = Object.values(a).reduce((t, x) => t + x, 0), np = Object.values(p).reduce((t, x) => t + x, 0);
    if (!na && !np) return;
    const env = await envoi();
    const parTr = Object.entries(a).filter(([, x]) => x).map(([tr, x]) => `${NOMS[tr]} ${x}`).join(", ");
    await telegram(`LibraryScore · Jumeaux : ${na} ajouté${na > 1 ? "s" : ""} aujourd'hui${parTr ? ` (${parTr})` : ""}${np ? `, ${np} laissé${np > 1 ? "s" : ""} à l'arrêt` : ""}.${env ? ` ${go(env.total)} envoyés au total par les jumeaux.` : ""}`);
  }

  // ---------- Envoi des torrents « jumeau » (d'après qBittorrent) ----------
  let cacheEnvoi = { t: 0, v: null };
  async function envoi() {
    if (Date.now() - cacheEnvoi.t < 120000 && cacheEnvoi.v) return cacheEnvoi.v;
    try {
      const l = await d.qbit("torrents/info", { params: { tag: ETIQUETTE } });
      const parTr = {};
      let total = 0;
      for (const t of Array.isArray(l) ? l : []) {
        const u = Number(t.uploaded) || 0; total += u;
        const tr = d.trackerDeHash(String(t.hash).toLowerCase()) || trackerDUrl(t.tracker) || F.trackersQ[String(t.hash).toLowerCase()]?.tr || "autre";
        parTr[tr] = (parTr[tr] || 0) + u;
      }
      cacheEnvoi = { t: Date.now(), v: { total, parTr, n: Array.isArray(l) ? l.length : 0 } };
    } catch (e) { /* qBittorrent injoignable : rien */ }
    return cacheEnvoi.v;
  }

  // ---------- Minuterie ----------
  let enTic = false, erreurInv = null;
  async function tic() {
    if (enTic) return;
    const r = R();
    if (!r.actif) return;
    enTic = true;
    try {
      nouveauJour();
      const b = d.lireBase();
      if (!F.scanLe || Date.now() - Date.parse(F.scanLe) > INVENTAIRE || (r.nouveaux && (b.mtime || 0) !== baseVue && baseVue)) {
        try { await inventaire(); erreurInv = null; }
        catch (e) { if (erreurInv !== e.message) log(`inventaire impossible (${e.message}) : nouvel essai dans quelques minutes.`); erreurInv = e.message; F.scanLe = new Date(Date.now() - INVENTAIRE + 5 * 60 * 1000).toISOString(); return; }
      }
      // vérification en cours : jugée même en pause et hors plage (elle va jusqu'au bout)
      if (F.verif) { await juger().catch((e) => log(`vérification : ${e.message} (nouvel essai au prochain contrôle).`)); }
      await fichiersEnRemplacement().catch(() => null); // 28/11/2026 : fichiers qui vont être remplacés écartés
      if (!F.pause) {
        if (!F.verif) { const x = suivanteAVerifier(r); if (x) await demarrerVerif(x.it, x.tr, r).catch((e) => log(`${nomItem(x.it)} : ${e.message}`)); }
        for (const tr of r.trackers) {
          if (occupeTr[tr]) continue;
          occupeTr[tr] = true;
          etapeTracker(tr, r).catch((e) => log(`${NOMS[tr]} : ${e.message}`)).finally(() => { occupeTr[tr] = false; });
        }
      }
      await resume(r);
    } finally { enTic = false; }
  }
  const minuterie = setInterval(() => { tic().catch(() => {}); }, TIC); minuterie.unref?.();
  setTimeout(() => { tic().catch(() => {}); }, Math.min(60000, TIC * 3)).unref?.();

  // ---------- Actions de la page ----------
  async function action(o) {
    const it = o.cle ? F.items[String(o.cle)] : null, tr = String(o.tr || ""), c = it?.cibles?.[tr];
    const exiger = (etats) => { if (!c) throw Object.assign(new Error("entrée introuvable : recharge la page"), { code: 404 }); if (etats && !etats.includes(c.etat)) throw Object.assign(new Error("cette entrée a changé : recharge la page"), { code: 409 }); };
    switch (o.action) {
      case "pause": F.pause = true; log("mis en pause (une vérification en cours va jusqu'au bout)."); break;
      case "reprendre": F.pause = false; log("repris."); setTimeout(() => tic().catch(() => {}), 500); break;
      case "inventaire": F.scanLe = null; setTimeout(() => tic().catch(() => {}), 500); break;
      case "verifier": exiger(["attente"]); c.force = true; setTimeout(() => tic().catch(() => {}), 500); break;
      case "ignorer": exiger(["attente", "comparer", "chercher", "absent", "refuse", "erreur"]);
        it.cibles[tr] = { etat: "ignore", date: new Date().toISOString(), vus: [...new Set([...(c.vus || []), c.hash].filter(Boolean))], hash: c.hash || null, titreRel: c.titreRel || null, detail: "pas partagé sur ce tracker (à ta demande)" };
        if (c.hash) oublierTorrent(c.hash, tr);
        break;
      case "supprimer": exiger(["partiel"]);
        await poster("torrents/delete", { hashes: qid(c), deleteFiles: "false" }); // jamais les fichiers : ce sont les tiens
        it.cibles[tr] = { ...c, etat: "refuse", date: new Date().toISOString(), detail: `${c.detail} · jumeau retiré de qBittorrent (tes fichiers restent)` };
        log(`${nomItem(it)} : jumeau ${NOMS[tr]} retiré de qBittorrent (fichiers gardés).`);
        break;
      default: throw Object.assign(new Error("action inconnue"), { code: 400 });
    }
    plusTard();
    return etat();
  }

  // ---------- État pour la page ----------
  function etat() {
    nouveauJour();
    const r = R();
    const ligne = (it, tr, c) => ({ cle: it.cle, tr, trNom: NOMS[tr], titre: it.titre, annee: it.annee, saison: it.saison, genre: it.genre, presents: it.presents || [],
      taille: it.taille, local: it.local, etat: c.etat, detail: c.detail || "", hash: c.hash || null, titreRel: c.titreRel || null, seeders: c.seeders ?? null,
      date: c.date || null, ajouteLe: c.ajouteLe || null });
    const toutes = [];
    for (const it of Object.values(F.items)) for (const [tr, c] of Object.entries(it.cibles || {})) if (r.trackers.includes(tr) || ["fait", "partiel", "verif"].includes(c.etat)) toutes.push({ it, tr, c });
    const n = (f) => toutes.filter(f).length;
    // œuvres : faites quand plus aucune recherche n'attend
    const oeuvres = new Map();
    for (const { it, c } of toutes) { if (!it.oeuvre) continue; const k = it.oeuvre; oeuvres.set(k, (oeuvres.get(k) || false) || c.etat === "chercher"); }
    const restantes = {};
    for (const { it, tr, c } of toutes) if (c.etat === "chercher" && it.oeuvre) (restantes[tr] ||= new Set()).add(it.oeuvre);
    let heures = 0;
    for (const [tr, s] of Object.entries(restantes)) heures = Math.max(heures, s.size / (r.parHeure / (tr === "ygg" ? 1.5 : 1)));
    const tri = (a, b) => String(b.c.date || "").localeCompare(String(a.c.date || ""));
    // « différents » : une release trouvée mais pas ajoutée (contenu ou fichiers différents) ; « sans jumeau » : rien trouvé
    const differents = toutes.filter((x) => x.c.etat === "partiel" || (x.c.etat === "refuse" && x.c.hash));
    const sansJumeau = toutes.filter((x) => ["absent", "non-identifie", "erreur"].includes(x.c.etat) || (x.c.etat === "refuse" && !x.c.hash));
    const items = Object.values(F.items);
    return {
      reglage: r, sansQbit: SANS_QBIT, pause: !!F.pause, dansPlage: dansPlage(r), scanLe: F.scanLe, debut: F.debut || null,
      trackers: Object.fromEntries(TOUS_TR.map((tr) => [tr, { nom: NOMS[tr], ...d.disponible(tr), heure: requetesHeure(tr), torrentsJour: F.compteurs.torrents[tr] || 0 }])),
      verif: F.verif && F.items[F.verif.cle]?.cibles?.[F.verif.tr] ? ligne(F.items[F.verif.cle], F.verif.tr, F.items[F.verif.cle].cibles[F.verif.tr]) : null,
      prefs: prefs.v ? probleme(prefs.v) : null,
      compte: {
        entrees: items.length, horsPartage: items.filter((x) => x.genre === "f").length,
        oeuvres: oeuvres.size, oeuvresFaites: [...oeuvres.values()].filter((x) => !x).length,
        fait: n((x) => x.c.etat === "fait"), attente: n((x) => x.c.etat === "attente"), verif: n((x) => x.c.etat === "verif"),
        comparer: n((x) => x.c.etat === "comparer"), chercher: n((x) => x.c.etat === "chercher"),
        partiel: n((x) => x.c.etat === "partiel"), refuse: n((x) => x.c.etat === "refuse"),
        absentAucune: n((x) => x.c.etat === "absent" && x.c.raison === "aucune"), absentAutres: n((x) => x.c.etat === "absent" && x.c.raison !== "aucune"),
        nonIdentifie: n((x) => x.c.etat === "non-identifie"), erreur: n((x) => x.c.etat === "erreur"), deja: n((x) => x.c.etat === "deja"), ignore: n((x) => x.c.etat === "ignore"),
        remplacement: items.filter(remplace).length, // 28/11/2026 : fichiers écartés car une nouvelle version est prête

        aujourdhui: { ajoutes: F.compteurs.ajoutes, partiels: F.compteurs.partiels },
      },
      finEstimee: heures > 0 ? new Date(Date.now() + heures * 3600 * 1000).toISOString() : null,
      envoi: cacheEnvoi.v,
      attente: toutes.filter((x) => ["attente", "verif"].includes(x.c.etat)).sort((a, b) => String(a.c.date).localeCompare(String(b.c.date))).slice(0, 100).map((x) => ligne(x.it, x.tr, x.c)),
      recents: toutes.filter((x) => x.c.etat === "fait").sort(tri).slice(0, 30).map((x) => ligne(x.it, x.tr, x.c)),
      differents: differents.sort(tri).slice(0, 100).map((x) => ligne(x.it, x.tr, x.c)), nDifferents: differents.length,
      sansJumeau: sansJumeau.length,
    };
  }
  async function etatComplet() { await envoi(); if (!prefs.v && !SANS_QBIT) await prefsProbleme().catch(() => null); return etat(); }

  function route(req, res, p, url, envoyer, lireCorps) {
    if (!p.startsWith("/api/jumeaux")) return false;
    const repondre = (fn) => lireCorps(req).then((t) => fn(JSON.parse(t || "{}"))).then((x) => envoyer(res, 200, x)).catch((e) => envoyer(res, Number.isInteger(e.code) ? e.code : 500, { erreur: e.message }));
    if (req.method === "GET" && p === "/api/jumeaux") { etatComplet().then((x) => envoyer(res, 200, x)).catch((e) => envoyer(res, 500, { erreur: e.message })); return true; }
    if (req.method === "POST" && p === "/api/jumeaux/reglage") { repondre((o) => changerReglage(o)); return true; }
    if (req.method === "POST" && p === "/api/jumeaux/action") { repondre((o) => action(o)); return true; }
    return false;
  }
  // empreintes des jumeaux ajoutés par ce module (pour que le rangement des séries ne les déplace jamais)
  const hashes = () => new Set(Object.values(F.items).flatMap((it) => Object.values(it.cibles || {}).filter((c) => ["verif", "fait", "partiel"].includes(c.etat) && c.hash).flatMap((c) => [c.hash, qid(c)])));

  return { route, etat, action, tic, inventaire, hashes, arreter: () => clearInterval(minuterie), enregistrer, _F: () => F };
}

module.exports = { creer, associer, proches };
