// rangement-4k.js — rangement ponctuel des films 4K HDR d'un dossier Films vers un autre (lot D4, 24/11/2026 ; règle 11 du plan du
// téléchargement automatique, claude/plan-telechargement-auto.md du projet). Chargé par recherche-c411.js ; page : Ma bibliothèque.
//
// But : plus de HDR dans Films (versions compatibles pour tous) : Plex n'a plus à convertir le HDR en SDR (tone mapping, lourd pour
// le processeur) pour un écran qui ne l'affiche pas. Les 4K SDR restent dans Films. Rien n'est ajouté à la file du téléchargement
// automatique (règle 12) : une version 1080p pour Films se demande à la main.
//
// 1. Liste (GET /api/rangement-4k?source=…&dest=…) : films de la base du NAS du dossier de départ en 2160p ET HDR (HDR10, HDR10+,
//    HLG, Dolby Vision ; faits MediaInfo de la base), avec la ou les versions du même film (fiche TMDB) déjà dans le dossier
//    d'arrivée. La page note les deux avec le profil du dossier d'arrivée et propose de garder la mieux notée (à égalité : celle
//    déjà dans le dossier d'arrivée, rien à copier) ; l'autre va à la corbeille de son dossier (vidée après 7 jours).
// 2. Lancement (POST /api/rangement-4k/lancer) : la liste choisie est revérifiée ici (fichier de la base, dossier, 2160p HDR, version
//    du dossier d'arrivée), puis traitée UN FILM À LA FOIS, dès maintenant ou la nuit (1 h – 7 h), en arrière-plan (page fermée) :
//    - hors partage : COPIE puis suppression (deux dossiers partagés du NAS, vus en NFS : un renommage est impossible). Copie dans
//      un fichier caché « .nom.ls-partiel » du dossier d'arrivée, taille comparée à l'octet près, puis renommage, puis suppression de
//      l'original. Le film seul dans son dossier : tout le dossier part (sous-titres, NFO, images) ; sinon la vidéo et les fichiers
//      qui portent son nom (Film.fr.srt, Film.nfo…). Même chemin à l'intérieur du dossier (Films/Action/X → Films4k/Action/X).
//    - en partage : qBittorrent déplace le torrent lui-même (« Définir l'emplacement », torrents/setLocation) pour que le seed
//      continue ; les torrents qui partagent le fichier (même release sur un autre tracker) sont déplacés ensuite, au même endroit.
//      Un torrent qui contient d'autres vidéos (pack, bonus) n'est pas touché : signalé, à déplacer à la main.
//    - une version à mettre à la corbeille qui est en partage : rien n'est fait pour ce film (à régler à la main) ;
//    - destination déjà prise par un autre fichier, espace libre insuffisant (taille + 5 Go), fichier disparu : erreur pour ce film,
//      on passe au suivant. Rien n'est jamais écrasé.
//    Arrêter : la copie en cours est abandonnée (fichier partiel effacé, l'original n'a pas bougé) ; un déplacement par qBittorrent
//    en cours va jusqu'au bout. Un script de l'interface en cours (Remplacer, mise à jour de la base…) : le rangement attend sa fin.
//    Interface redémarrée pendant une copie : la copie reprend du début ; pendant un déplacement de qBittorrent : il est suivi.
// 3. Après : journaux/rangement-4k.json ; Ma bibliothèque retire les films déplacés de Films tout de suite (comme Remplacer) ; ils
//    apparaissent dans le dossier d'arrivée après « Mettre à jour la base du NAS ». Plex : analyser les deux bibliothèques.
//
// Ressources : une copie à la fois, par blocs de 8 Mo (mémoire négligeable, processeur faible) ; réseau NUC ↔ NAS saturé pendant la
// copie (un film 4K de 15 à 60 Go : 3 à 10 min sur un réseau à 1 Gb/s), d'où le choix « la nuit » ; l'espace d'un film est occupé
// en double pendant sa copie. Liste : lecture de la base du NAS (déjà en mémoire ailleurs), aucune requête au NAS ni à qBittorrent.
// Pendant le rangement : une lecture des torrents de qBittorrent par film (liste des fichiers des torrents des deux dossiers).
// État : rangement-4k.json (dossier des données).

const fs = require("fs");
const path = require("path");
const { pipeline } = require("stream/promises");

const EXT_VIDEO = /\.(mkv|mp4|avi|m4v|ts|m2ts|mov|wmv)$/i;
const NUIT = [1, 7];                        // « la nuit » : de 1 h à 7 h
const MARGE = 5e9;                          // espace libre gardé en plus de la taille du film
const TIC = Number(process.env.R4K_TIC || 10000);
const ATTENTE_QBIT = Number(process.env.R4K_QBIT || 5000);
const PARTIEL = ".ls-partiel";

function creer({ base, config, journal = () => {}, qbit, SANS_QBIT, faitsBase, classeRes, scriptEnCours = () => null, suivis = () => [] }) {
  const J = require(path.join(__dirname, "..", "journaux.js"));
  const corbeille = () => require("./corbeille.js").actuelle();
  const FICHIER = path.join(base, "rangement-4k.json");
  const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
  const sansBarre = (x) => String(x || "").replace(/[\\/]+$/, "") || "/";
  const go = (o) => `${(o / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Go`;
  const cle = (c) => path.resolve(String(c)).normalize("NFC").toLowerCase();
  const existe = (c) => { try { fs.lstatSync(c); return true; } catch (e) { return false; } };
  const nomDossier = (x) => { const n = sansBarre(x).split(/[\\/]/).pop() || String(x || "?"); return n.charAt(0).toUpperCase() + n.slice(1); };
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  let E = lireJson(FICHIER, null) || { job: null };
  const enregistrer = () => { try { fs.writeFileSync(FICHIER + ".tmp", JSON.stringify(E, null, 1), "utf8"); fs.renameSync(FICHIER + ".tmp", FICHIER); } catch (e) { journal(`Rangement 4K HDR : état non enregistré (${e.message})`); } };
  const log = (t) => journal(`Rangement 4K HDR : ${t}`);

  // ---------- Dossiers Films ----------
  const films = () => config.dossiers().map((d, i) => ({ ...d, i })).filter((d) => d.type === "films" || (!d.type && d.conteneur === "/films"));
  const dossierPar = (c) => films().find((d) => sansBarre(d.windows) === sansBarre(c)) || null;
  function defauts() {
    const l = films();
    const dest = l.find((d) => /4k|uhd|2160/i.test(nomDossier(d.windows))) || l[1] || null;
    const source = l.find((d) => d !== dest) || null;
    return { source: source?.windows || null, dest: dest?.windows || null };
  }

  // ---------- Base du NAS (relue quand elle change) ----------
  let cache = { mtime: -1, b: null };
  function lireBase() {
    const f = path.join(base, "base-nas.json");
    let st; try { st = fs.statSync(f); } catch (e) { return null; }
    if (st.mtimeMs !== cache.mtime) cache = { mtime: st.mtimeMs, b: lireJson(f, null) };
    return cache.b;
  }
  // fichiers déjà déplacés ou mis à la corbeille depuis la mise à jour de la base (ce rangement, Remplacer)
  function partis(majLe) {
    const depuis = Date.parse(majLe || 0) || 0, s = new Set();
    for (const n of ["rangement-4k.json", "remplacements.json"]) for (const x of J.lireListe(n)) if (x?.supprime && Date.parse(x.date) > depuis) s.add(cle(String(x.supprime).replace(/[\\/]+$/, "")));
    return s;
  }
  const dansCorbeille = (c) => /[\\/]\.corbeille-scripts([\\/]|$)/.test(String(c));
  function decrire(e) {
    const f = faitsBase([e]) || {};
    const res = classeRes(e.analyse?.technique || {});
    return { chemin: e.chemin, nom: e.nom || path.basename(e.chemin), taille: e.taille || 0, res, hdr: f.hdr || "SDR", partage: !!e.qbit, duree: e.analyse?.technique?.duree || null };
  }
  // -> { source, dest, candidats: [{ chemin, rel, tmdb, titre, annee, ..., existants: [...] }] } ; erreur si dossiers invalides
  function candidats(src, dst) {
    const S = dossierPar(src), D = dossierPar(dst);
    if (!S || !D) throw Object.assign(new Error("dossier de départ ou d'arrivée inconnu : recharge la page"), { code: 400 });
    if (S.i === D.i) throw Object.assign(new Error("le dossier de départ et le dossier d'arrivée sont le même"), { code: 400 });
    const b = lireBase();
    if (!b) throw Object.assign(new Error("base du NAS introuvable : lance « Mettre à jour la base du NAS »"), { code: 409 });
    const p = partis(b.majLe);
    const dansDest = new Map(), l = [];
    for (const e of Object.values(b.fichiers || {})) {
      const tm = e.analyse?.tmdb;
      if (!e.chemin || tm?.type !== "movie" || !tm.id || dansCorbeille(e.chemin) || p.has(cle(e.chemin)) || !EXT_VIDEO.test(e.chemin)) continue;
      const d = config.dossierDe(e.chemin);
      if (!d) continue;
      if (d.i === D.i) { if (!dansDest.has(tm.id)) dansDest.set(tm.id, []); dansDest.get(tm.id).push(e); continue; }
      if (d.i !== S.i) continue;
      const x = decrire(e);
      if (x.res !== 2160 || x.hdr === "SDR") continue;
      l.push({ ...x, rel: d.rel, tmdb: tm.id, titre: tm.titre || x.nom, annee: tm.annee || null, confiance: e.analyse?.confiance || null });
    }
    const su = (() => { try { return suivis() || []; } catch (e) { return []; } })();
    for (const c of l) {
      c.existants = (dansDest.get(c.tmdb) || []).map((e) => ({ ...decrire(e), rel: config.dossierDe(e.chemin)?.rel || null }));
      c.suivi = su.find((s) => s.type === "movie" && s.id === c.tmdb && sansBarre(s.dossier) === sansBarre(S.windows))?.profil || null;
    }
    l.sort((a, b) => String(a.titre).localeCompare(String(b.titre), "fr") || a.chemin.localeCompare(b.chemin));
    return { source: S, dest: D, candidats: l, majLe: b.majLe || null };
  }

  // ---------- Lancement ----------
  function lancer(o) {
    if (E.job && !E.job.fini) throw Object.assign(new Error("un rangement est déjà en cours : arrête-le ou attends sa fin"), { code: 409 });
    const { source: S, dest: D, candidats: l } = candidats(o.source, o.dest);
    const par = new Map(l.map((c) => [cle(c.chemin), c]));
    const items = [], refus = [];
    for (const x of Array.isArray(o.items) ? o.items.slice(0, 2000) : []) {
      const c = par.get(cle(x?.chemin));
      const non = (r) => refus.push({ chemin: String(x?.chemin || ""), raison: r });
      if (!c) { non("pas (ou plus) un film 4K HDR de la base dans le dossier de départ"); continue; }
      if (items.some((y) => cle(y.chemin) === cle(c.chemin))) continue;
      const garder = x.garder === "existant" ? "existant" : "deplacer";
      let ex = null;
      if (x.existant) { ex = c.existants.find((e) => cle(e.chemin) === cle(x.existant)); if (!ex) { non("la version du dossier d'arrivée n'est plus dans la base"); continue; } }
      if (c.existants.length > 1) { non(`${c.existants.length} versions de ce film dans ${nomDossier(D.windows)} : à régler à la main`); continue; }
      if (c.existants.length === 1 && !ex) { non(`ce film est déjà dans ${nomDossier(D.windows)} : choisis la version à garder`); continue; }
      if (garder === "existant" && !ex) { non("aucune version à garder dans le dossier d'arrivée"); continue; }
      if (garder === "existant" && c.partage) { non("la version à mettre à la corbeille est en partage : à régler à la main"); continue; }
      if (garder === "deplacer" && ex?.partage) { non(`la version de ${nomDossier(D.windows)} à mettre à la corbeille est en partage : à régler à la main`); continue; }
      const n = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
      items.push({ chemin: c.chemin, titre: c.titre, annee: c.annee, tmdb: c.tmdb, taille: c.taille, hdr: c.hdr, partage: c.partage, garder,
        existant: ex ? ex.chemin : null, notes: { source: n(x.notes?.source), existant: n(x.notes?.existant) }, profil: String(x.profil || o.profil || "").slice(0, 60) || null,
        etat: "attente", message: null });
    }
    if (!items.length) throw Object.assign(new Error(refus.length ? `rien à ranger : ${refus[0].raison}` : "aucun film choisi"), { code: 400, refus });
    E.job = { cree: new Date().toISOString(), source: S.windows, dest: D.windows, quand: o.quand === "nuit" ? "nuit" : "maintenant", items, arret: false, fini: null };
    enregistrer();
    const aCopier = items.filter((x) => x.garder === "deplacer").reduce((t, x) => t + (x.taille || 0), 0);
    log(`${items.length} film${items.length > 1 ? "s" : ""} de ${nomDossier(S.windows)} vers ${nomDossier(D.windows)} (${go(aCopier)} à déplacer), ${E.job.quand === "nuit" ? `la nuit (${NUIT[0]} h – ${NUIT[1]} h)` : "dès maintenant"}.`);
    setTimeout(() => tic().catch(() => {}), 200);
    return { ...etat(), refus };
  }

  // ---------- qBittorrent : fichiers des torrents des deux dossiers ----------
  // gardé 2 min au plus (un torrent ajouté entre-temps doit être vu), oublié après chaque déplacement par qBittorrent
  let indexQbit = { t: 0, v: null };
  async function torrentsDe(S, D) {
    if (SANS_QBIT) return { parChemin: new Map(), infos: new Map() };
    if (indexQbit.v && Date.now() - indexQbit.t < 120000) return indexQbit.v;
    indexQbit = { t: Date.now(), v: await lireTorrents(S, D) };
    return indexQbit.v;
  }
  async function lireTorrents(S, D) {
    const l = await qbit("torrents/info");
    const dans = (t) => [S, D].some((x) => config.relatifA(x.conteneur, String(t.save_path || "").replace(/\\/g, "/")) !== null);
    const parChemin = new Map(), infos = new Map();
    for (const t of (Array.isArray(l) ? l : []).filter(dans)) {
      const f = await qbit("torrents/files", { params: { hash: t.hash } });
      const fichiers = (Array.isArray(f) ? f : []).map((x) => ({ ...x, local: config.versLocal(path.posix.join(String(t.save_path).replace(/\\/g, "/"), String(x.name).replace(/\\/g, "/"))) }));
      infos.set(t.hash, { t, fichiers });
      for (const x of fichiers) if (x.local) { const k = cle(x.local); if (!parChemin.has(k)) parChemin.set(k, new Set()); parChemin.get(k).add(t.hash); }
    }
    return { parChemin, infos };
  }
  const IGNORES = new Set(config.TOUJOURS_IGNORES || ["@eaDir", "#recycle", "#snapshot"]); // dossiers techniques du NAS : pas copiés

  // ---------- Fichiers d'un film hors partage ----------
  function videosDans(d, l = []) {
    let x; try { x = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return l; }
    for (const e of x) { const c = path.join(d, e.name); if (e.isDirectory()) { if (!IGNORES.has(e.name)) videosDans(c, l); } else if (EXT_VIDEO.test(e.name)) l.push(c); }
    return l;
  }
  function tousLesFichiers(d, l = []) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const c = path.join(d, e.name);
      if (e.isDirectory()) { if (!IGNORES.has(e.name)) tousLesFichiers(c, l); } else if (e.isFile()) { if (!e.name.endsWith(PARTIEL)) l.push(c); }
      else throw new Error(`élément inattendu (lien ou fichier spécial) : ${c}`);
    }
    return l;
  }
  // -> { dossier (tout le dossier part) ou null, fichiers: [chemins] }
  function unite(chemin, racine) {
    const dir = path.dirname(chemin);
    if (sansBarre(dir) !== sansBarre(racine) && !videosDans(dir).some((v) => cle(v) !== cle(chemin))) return { dossier: dir, fichiers: tousLesFichiers(dir) };
    const sans = path.basename(chemin).replace(/\.[^.]+$/, "");
    const annexes = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !EXT_VIDEO.test(e.name) && e.name !== path.basename(chemin)
      && e.name.length > sans.length && e.name.startsWith(sans) && /^[ ._-]/.test(e.name.slice(sans.length))).map((e) => path.join(dir, e.name));
    return { dossier: null, fichiers: [chemin, ...annexes] };
  }
  const versDest = (c, S, D) => { const rel = config.relatifA(S.windows, c); if (rel === null) throw new Error(`hors du dossier de départ : ${c}`); return path.join(D.windows, ...rel.split("/").filter(Boolean)); };
  async function espace(d) { try { const s = await fs.promises.statfs(d); return s.bavail * s.bsize; } catch (e) { return null; } }
  // dossiers devenus vides (un dossier technique du NAS seul, @eaDir, compte comme vide), jusqu'à la racine exclue
  function nettoyerVides(dir, racine) {
    for (let d = dir; d && sansBarre(d) !== sansBarre(racine) && config.relatifA(racine, d) !== null; d = path.dirname(d)) {
      try {
        const l = fs.readdirSync(d);
        if (l.some((x) => !IGNORES.has(x))) return;
        for (const x of l) fs.rmSync(path.join(d, x), { recursive: true, force: true });
        fs.rmdirSync(d);
      } catch (e) { return; }
    }
  }
  // un film à la corbeille de son dossier : tout son dossier s'il y est seul, sinon la vidéo et ses fichiers ;
  // garder : copies en cours dans ce même dossier (jamais emportées)
  function corbeilleUnite(chemin, racine, garder = []) {
    const u = unite(chemin, racine);
    const C = corbeille();
    if (!C) throw new Error("corbeille des scripts indisponible");
    const dedans = (f) => config.relatifA(u.dossier, f) !== null;
    if (u.dossier && !garder.some(dedans) && !fs.readdirSync(u.dossier).some((x) => x.endsWith(PARTIEL))) return [C.mettreALaCorbeille(u.dossier)];
    const g = new Set(garder.map(cle));
    return u.fichiers.filter((f) => !g.has(cle(f))).map((f) => C.mettreALaCorbeille(f));
  }

  let actuel = null; // { item, octets, total, ctrl }
  async function copier(de, vers, it) {
    const tmp = path.join(path.dirname(vers), `.${path.basename(vers)}${PARTIEL}`);
    if (!existe(path.dirname(vers))) it.crees = [...new Set([...(it.crees || []), path.dirname(vers)])]; // retirés si la copie n'aboutit pas
    fs.mkdirSync(path.dirname(vers), { recursive: true });
    const st = fs.statSync(de);
    const lu = fs.createReadStream(de, { highWaterMark: 8 * 1024 * 1024 });
    lu.on("data", (b) => { if (actuel) actuel.octets += b.length; });
    try { await pipeline(lu, fs.createWriteStream(tmp, { flags: "w" }), { signal: actuel.ctrl.signal }); }
    catch (e) { try { fs.unlinkSync(tmp); } catch (x) { /* */ } throw e.name === "AbortError" ? Object.assign(new Error("arrêté"), { arret: true }) : e; }
    const t = fs.statSync(tmp).size;
    if (t !== st.size) { try { fs.unlinkSync(tmp); } catch (x) { /* */ } throw new Error(`copie incomplète de ${path.basename(de)} (${t} octets sur ${st.size})`); }
    it.partiels = [...(it.partiels || []), tmp];
    return { tmp, vers, de, st };
  }
  async function horsPartage(it, S, D) {
    const u = unite(it.chemin, S.windows);
    const plan = u.fichiers.map((de) => ({ de, vers: versDest(de, S, D) }));
    const ex = it.existant && existe(it.existant) ? it.existant : null;
    for (const p of plan) if (existe(p.vers) && !(ex && cle(p.vers) === cle(ex))) throw new Error(`la destination existe déjà : ${p.vers}`);
    const total = plan.reduce((t, p) => t + fs.statSync(p.de).size, 0);
    const libre = await espace(D.windows);
    if (libre != null && libre < total + MARGE) throw new Error(`espace insuffisant dans ${nomDossier(D.windows)} (${go(libre)} libres, ${go(total)} à copier + 5 Go de marge)`);
    actuel.total = total;
    it.phase = "copie"; enregistrer();
    const faits = [];
    for (const p of plan) faits.push(await copier(p.de, p.vers, it));
    // tout est copié : l'éventuelle version perdante du dossier d'arrivée part à la corbeille, puis les copies prennent leur nom
    let corb = [];
    if (ex) corb = corbeilleUnite(ex, D.windows, faits.map((f) => f.tmp));
    for (const f of faits) { fs.renameSync(f.tmp, f.vers); try { fs.utimesSync(f.vers, f.st.atime, f.st.mtime); } catch (e) { /* date d'origine : facultatif */ } }
    it.partiels = []; it.crees = [];
    it.phase = "suppression"; enregistrer();
    for (const f of faits) fs.unlinkSync(f.de);
    nettoyerVides(u.dossier || path.dirname(it.chemin), S.windows);
    return { vers: versDest(it.chemin, S, D), corbeille: corb, total };
  }

  // ---------- Film en partage : déplacé par qBittorrent ----------
  async function attendreEmplacement(h, cible, total, videoDest) {
    const fin = Date.now() + Math.max(3600 * 1000, (total / 10e6) * 1000 * 2); // au moins 1 h, ou le temps de 10 Mo/s × 2
    while (Date.now() < fin) {
      const [t] = (await qbit("torrents/info", { params: { hashes: h } })) || [];
      if (!t) throw new Error("torrent disparu de qBittorrent pendant le déplacement");
      if (sansBarre(t.save_path) === sansBarre(cible) && t.state !== "moving") return t;
      if (videoDest && actuel) { try { actuel.octets = fs.statSync(videoDest).size; } catch (e) { /* pas encore créé */ } }
      await pause(ATTENTE_QBIT);
    }
    throw new Error("qBittorrent n'a pas fini le déplacement à temps : à vérifier dans qBittorrent");
  }
  async function enPartage(it, S, D, T) {
    const hashes = it.hashes?.length ? it.hashes : [...(T.parChemin.get(cle(it.chemin)) || [])];
    const cibleDe = (t) => { const rel = config.relatifA(S.conteneur, String(t.save_path).replace(/\\/g, "/")); return rel === null ? null : sansBarre(`${sansBarre(D.conteneur)}${rel ? "/" + rel : ""}`); };
    const dejaFait = (t) => config.relatifA(D.conteneur, String(t.save_path).replace(/\\/g, "/")) !== null;
    // vérifications : chaque torrent ne contient que cette vidéo ; aucune destination prise
    const videoDest = versDest(it.chemin, S, D);
    let total = 0;
    for (const h of hashes) {
      const x = T.infos.get(h);
      if (!x) throw new Error("torrent introuvable dans qBittorrent : relance après « Mettre à jour la base du NAS »");
      if (dejaFait(x.t)) continue; // déjà déplacé (reprise après un redémarrage)
      if (!cibleDe(x.t)) throw new Error(`torrent « ${x.t.name} » hors du dossier de départ (vu par qBittorrent : ${x.t.save_path})`);
      if (x.t.state === "moving") continue;
      const videos = x.fichiers.filter((f) => EXT_VIDEO.test(f.name) && f.priority !== 0);
      if (videos.some((f) => !f.local || cle(f.local) !== cle(it.chemin))) throw new Error(`le torrent « ${x.t.name} » contient d'autres vidéos : à déplacer à la main`);
      for (const f of x.fichiers) {
        if (!f.local) throw new Error(`fichier du torrent « ${x.t.name} » hors des dossiers des réglages`);
        const v = versDest(f.local, S, D);
        if (existe(v) && !(it.existant && cle(v) === cle(it.existant)) && !it.qbitCommence) throw new Error(`la destination existe déjà : ${v}`);
      }
      total = Math.max(total, x.fichiers.reduce((a, f) => a + (f.size || 0), 0));
    }
    if (!it.qbitCommence) {
      const libre = await espace(D.windows);
      if (libre != null && libre < total + MARGE) throw new Error(`espace insuffisant dans ${nomDossier(D.windows)} (${go(libre)} libres, ${go(total)} à déplacer + 5 Go de marge)`);
    }
    actuel.total = total;
    // version perdante du dossier d'arrivée : à la corbeille AVANT (sinon qBittorrent garderait ce fichier à la place du sien)
    let corb = it.corbeille || [];
    if (!it.qbitCommence && it.existant && existe(it.existant)) corb = corbeilleUnite(it.existant, D.windows);
    it.hashes = hashes; it.qbitCommence = true; it.corbeille = corb; it.phase = "qbit"; enregistrer();
    const ancienDossier = path.dirname(it.chemin);
    for (const h of hashes) {
      const x = T.infos.get(h);
      const [t] = (await qbit("torrents/info", { params: { hashes: h } })) || [];
      if (!t) throw new Error(`torrent « ${x?.t.name || h} » disparu de qBittorrent`);
      if (dejaFait(t) && t.state !== "moving") continue;
      const cible = cibleDe(t) || cibleDe(x.t);
      if (t.state !== "moving") await qbit("torrents/setLocation", { corps: new URLSearchParams({ hashes: h, location: cible }) });
      const apres = await attendreEmplacement(h, cible, total, videoDest);
      indexQbit = { t: 0, v: null };
      if (/missingFiles|error/i.test(apres.state)) {
        try { await qbit("torrents/recheck", { corps: new URLSearchParams({ hashes: h }) }); } catch (e) { /* */ }
        throw new Error(`après le déplacement, qBittorrent signale « ${apres.state} » pour « ${apres.name} » (revérification demandée) : à vérifier`);
      }
    }
    if (!existe(videoDest)) throw new Error(`après le déplacement, la vidéo est introuvable à ${videoDest} : à vérifier dans qBittorrent`);
    // fichiers ajoutés à côté du torrent (sous-titres, NFO) : suivent la vidéo si l'ancien dossier ne contient plus de vidéo
    const restes = [];
    if (existe(ancienDossier) && sansBarre(ancienDossier) !== sansBarre(S.windows) && !videosDans(ancienDossier).length) {
      for (const f of tousLesFichiers(ancienDossier)) {
        const v = versDest(f, S, D);
        if (existe(v)) continue;
        fs.mkdirSync(path.dirname(v), { recursive: true });
        fs.copyFileSync(f, v); fs.unlinkSync(f); restes.push(path.basename(f));
      }
      nettoyerVides(ancienDossier, S.windows);
    }
    return { vers: videoDest, corbeille: corb, total, torrents: hashes.length, restes };
  }

  // ---------- Un film ----------
  async function traiter(it) {
    const S = dossierPar(E.job.source), D = dossierPar(E.job.dest);
    if (!S || !D) throw new Error("dossier de départ ou d'arrivée retiré des réglages");
    actuel = { item: it, octets: 0, total: it.taille || 0, ctrl: new AbortController() };
    it.etat = "en cours"; it.debut = new Date().toISOString(); it.message = null; enregistrer();
    // reprise après un redémarrage : copies partielles effacées, la copie recommence
    for (const p of it.partiels || []) try { fs.unlinkSync(p); } catch (e) { /* */ }
    it.partiels = [];
    let r;
    if (it.garder === "existant") {
      if (!it.existant || !existe(it.existant)) throw new Error(`la version de ${nomDossier(D.windows)} à garder n'est plus là`);
      if (!existe(it.chemin)) throw new Error("fichier introuvable (déjà déplacé ou supprimé ?)");
      const T = await torrentsDe(S, D);
      if (T.parChemin.has(cle(it.chemin))) throw new Error("la version à mettre à la corbeille est en partage : à régler à la main");
      r = { vers: null, corbeille: corbeilleUnite(it.chemin, S.windows), total: 0 };
    } else if (it.qbitCommence) {
      r = await enPartage(it, S, D, await torrentsDe(S, D));
    } else {
      if (!existe(it.chemin)) throw new Error("fichier introuvable (déjà déplacé ou supprimé ?)");
      const T = await torrentsDe(S, D);
      if (it.existant && existe(it.existant) && T.parChemin.has(cle(it.existant))) throw new Error(`la version de ${nomDossier(D.windows)} à mettre à la corbeille est en partage : à régler à la main`);
      r = T.parChemin.has(cle(it.chemin)) ? await enPartage(it, S, D, T) : await horsPartage(it, S, D);
    }
    it.etat = "fait"; it.fin = new Date().toISOString(); it.phase = null; it.vers = r.vers; it.corbeille = r.corbeille;
    it.message = it.garder === "existant" ? `version de ${nomDossier(D.windows)} gardée ; celle de ${nomDossier(S.windows)} mise à la corbeille`
      : `déplacé${r.torrents ? ` par qBittorrent (${r.torrents} torrent${r.torrents > 1 ? "s" : ""}, le partage continue)` : ""}${r.corbeille?.length ? ` ; ancienne version de ${nomDossier(D.windows)} mise à la corbeille` : ""}`;
    const l = J.lireListe("rangement-4k.json");
    l.push({ date: it.fin, supprime: it.chemin, vers: r.vers, garder: it.garder, existant: it.existant, corbeille: r.corbeille, taille: it.taille, notes: it.notes, profil: it.profil, partage: !!r.torrents, tmdb: it.tmdb });
    // la version perdante du dossier d'arrivée aussi, pour que Ma bibliothèque la retire tout de suite
    if (it.existant && r.corbeille?.length && it.garder === "deplacer") l.push({ date: it.fin, supprime: it.existant, corbeilleDe: "rangement 4K HDR", tmdb: it.tmdb });
    try { J.ecrireListe("rangement-4k.json", l, 5000); } catch (e) { /* */ }
    log(`« ${it.titre}${it.annee ? ` (${it.annee})` : ""} » : ${it.message}.`);
  }

  // ---------- Minuterie : un film à la fois ----------
  let occupe = false;
  const dansNuit = (d = new Date()) => d.getHours() >= NUIT[0] && d.getHours() < NUIT[1];
  function attente() {
    const j = E.job;
    if (!j || j.fini) return null;
    if (j.arret) return "arrêté";
    if (j.quand === "nuit" && !dansNuit()) return `attend la nuit (${NUIT[0]} h – ${NUIT[1]} h)`;
    const s = scriptEnCours();
    if (s) return `attend la fin de « ${s.titre} »`;
    return null;
  }
  async function tic() {
    if (occupe || !E.job || E.job.fini) return;
    if (attente()) return;
    const it = E.job.items.find((x) => x.etat === "en cours") || E.job.items.find((x) => x.etat === "attente");
    if (!it) {
      E.job.fini = new Date().toISOString(); enregistrer();
      const n = (e) => E.job.items.filter((x) => x.etat === e).length;
      log(`terminé : ${n("fait")} fait${n("fait") > 1 ? "s" : ""}, ${n("erreur")} en erreur. Mets la base du NAS à jour, puis analyse les bibliothèques Plex.`);
      return;
    }
    occupe = true;
    try { await traiter(it); }
    catch (e) {
      for (const p of it.partiels || []) try { fs.unlinkSync(p); } catch (x) { /* */ }
      it.partiels = [];
      const Dd = dossierPar(E.job.dest);
      if (Dd) for (const d of it.crees || []) nettoyerVides(d, Dd.windows); // dossiers créés pour une copie qui n'a pas abouti
      it.crees = [];
      if (e.arret) { it.etat = "attente"; it.message = "copie arrêtée : reprendra du début"; it.phase = null; }
      else if (/fetch failed|ECONN|timeout|aborted|HTTP 5\d\d/i.test(e.message) && !it.qbitCommence) { it.etat = "attente"; it.message = `qBittorrent ne répond pas (${e.message}) : nouvel essai`; it.essais = (it.essais || 0) + 1; if (it.essais >= 3) { it.etat = "erreur"; it.message = e.message; } }
      else { it.etat = "erreur"; it.message = e.message; it.fin = new Date().toISOString(); log(`« ${it.titre} » : ${e.message}.`); }
    } finally { occupe = false; actuel = null; enregistrer(); }
    setTimeout(() => tic().catch(() => {}), 500);
  }
  const minuterie = setInterval(() => { tic().catch(() => {}); }, TIC); minuterie.unref?.();
  setTimeout(() => tic().catch(() => {}), Math.min(20000, TIC)).unref?.();

  // ---------- Actions ----------
  function action(o) {
    const j = E.job;
    switch (o.action) {
      case "arreter": if (!j || j.fini) throw Object.assign(new Error("aucun rangement en cours"), { code: 409 });
        j.arret = true; actuel?.ctrl.abort(); log("arrêt demandé."); break;
      case "reprendre": if (!j || j.fini) throw Object.assign(new Error("aucun rangement à reprendre"), { code: 409 });
        j.arret = false; if (o.quand === "nuit" || o.quand === "maintenant") j.quand = o.quand; log(`repris${j.quand === "nuit" ? " (la nuit)" : ""}.`); setTimeout(() => tic().catch(() => {}), 200); break;
      case "reessayer": if (!j) throw Object.assign(new Error("aucun rangement"), { code: 409 });
        for (const x of j.items) if (x.etat === "erreur") { x.etat = "attente"; x.message = null; x.essais = 0; }
        j.fini = null; j.arret = false; setTimeout(() => tic().catch(() => {}), 200); break;
      case "retirer": { if (!j || j.fini) throw Object.assign(new Error("aucun rangement en cours"), { code: 409 });
        const x = j.items.find((y) => cle(y.chemin) === cle(o.chemin));
        if (!x || x.etat !== "attente") throw Object.assign(new Error("ce film n'est plus en attente"), { code: 409 });
        x.etat = "retire"; x.message = "retiré de la liste"; break; }
      case "effacer": if (j && !j.fini) throw Object.assign(new Error("rangement en cours : arrête-le d'abord"), { code: 409 });
        E.job = null; break;
      default: throw Object.assign(new Error("action inconnue"), { code: 400 });
    }
    enregistrer();
    return etat();
  }
  function etat() {
    const j = E.job;
    return { dossiers: films().map((d) => ({ cle: d.windows, nom: nomDossier(d.windows), qbit: !!d.conteneur })), defauts: defauts(), sansQbit: !!SANS_QBIT, nuit: NUIT,
      job: j ? { ...j, attente: attente(), actuel: actuel ? { chemin: actuel.item.chemin, octets: actuel.octets, total: actuel.total, phase: actuel.item.phase || null } : null } : null };
  }

  function route(req, res, p, url, envoyer, lireCorps) {
    if (!p.startsWith("/api/rangement-4k")) return false;
    const repondre = (fn) => lireCorps(req).then((t) => fn(JSON.parse(t || "{}"))).then((r) => envoyer(res, 200, r))
      .catch((e) => envoyer(res, Number.isInteger(e.code) ? e.code : 500, { erreur: e.message, refus: e.refus }));
    if (req.method === "GET" && p === "/api/rangement-4k") {
      try {
        const e = etat(), d = e.defauts;
        const src = url.searchParams.get("source") || d.source, dst = url.searchParams.get("dest") || d.dest;
        const c = src && dst && films().length >= 2 ? candidats(src, dst) : null;
        envoyer(res, 200, { ...e, source: c ? c.source.windows : src, dest: c ? c.dest.windows : dst, candidats: c ? c.candidats : [], majLe: c?.majLe || null });
      } catch (err) { envoyer(res, Number.isInteger(err.code) ? err.code : 500, { erreur: err.message, ...etat() }); }
      return true;
    }
    if (req.method === "POST" && p === "/api/rangement-4k/lancer") { repondre((o) => lancer(o)); return true; }
    if (req.method === "POST" && p === "/api/rangement-4k/action") { repondre((o) => action(o)); return true; }
    return false;
  }

  return { route, etat, lancer, action, candidats, tic, arreter: () => clearInterval(minuterie) };
}

module.exports = { creer, NUIT };
