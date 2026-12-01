// partages-auto.js — partage d'une release sur tes autres trackers (cross-seed), chargé par recherche-c411.js (22/11/2026, lot 2).
//
// Une version ajoutée à qBittorrent depuis Rechercher (« + qBittorrent », partage automatique activé dans Réglages, étape
// « Automatismes »), ou une version déjà dans qBittorrent (bouton « Partager aussi sur… »), a parfois la même release sur
// un autre tracker (un « jumeau » : même fichier, mais un autre .torrent, avec une autre empreinte). Ce module :
//   1. tout de suite : télécharge le .torrent de chaque jumeau (au rythme de son tracker) et compare ses fichiers à ceux du
//      torrent de qBittorrent : même nombre de fichiers, mêmes tailles à l'octet près. Les noms peuvent différer : chaque
//      fichier du jumeau est alors POINTÉ sur le tien (renommé dans ce torrent seulement : rien ne change sur le disque).
//      Correspondance par le chemin, sinon par la taille quand elle est unique ; sinon le jumeau est refusé ;
//   2. quand ta version est complète (100 %) : ajoute chaque jumeau validé à l'arrêt, dans le même dossier, pointe ses
//      fichiers sur les tiens, demande à qBittorrent de les vérifier, et ne le démarre que s'il est vérifié à 100 %.
//      Pas avant : deux torrents qui écrivent les mêmes fichiers en même temps ne se coordonnent pas.
// La file est gardée dans partages-auto.json (un redémarrage ne perd rien) ; les .torrent des jumeaux en attente dans
// partages-auto/ (supprimés une fois le jumeau traité). Journal : journaux/partages-auto.json (500 dernières lignes).
// Contrôle de qBittorrent : toutes les 5 minutes ; toutes les 20 secondes pendant une comparaison ou une vérification.
// Une version encore incomplète au bout de 30 jours sort de la file. Les entrées terminées restent 30 jours (affichage).
// 23/11/2026 : chaque jumeau ajouté porte l'étiquette « jumeau » dans qBittorrent (filtre « Sans étiquette » = une ligne
// par release : ta version) ; les jumeaux ajoutés avant sont étiquetés une fois, au premier contrôle.
// Coût : une requête à qBittorrent par contrôle (rien quand la file est vide) ; la vérification lit les fichiers sur le NAS
// (quelques minutes pour un gros remux).

const fs = require("fs");
const path = require("path");
const EMP = require("./empreintes.js");

// (les trois délais se changent par variables d'environnement pour les essais : PARTAGES_LENT, PARTAGES_RAPIDE, PARTAGES_VERIF, en ms)
const LENT = Number(process.env.PARTAGES_LENT || 5 * 60 * 1000), RAPIDE = Number(process.env.PARTAGES_RAPIDE || 20 * 1000);
const MAX_ATTENTE = 30 * 24 * 3600 * 1000, GARDER_FINIES = 30 * 24 * 3600 * 1000;
const ESSAIS = 3;          // téléchargements ratés d'un .torrent avant d'abandonner ce jumeau
const DELAI_VERIF = Number(process.env.PARTAGES_VERIF || 30000); // une vérification n'est jugée qu'au moins 30 s après l'avoir demandée
const ETIQUETTE = "jumeau";
const FINIS = new Set(["fait", "partiel", "refuse", "erreur", "deja", "abandon"]);

// ---------- .torrent : décodage bencode minimal (liste des fichiers seulement) ----------
function bdecode(buf) {
  let i = 0;
  const lire = () => {
    const c = buf[i];
    if (c === 0x69) { const f = buf.indexOf(0x65, i); const n = Number(buf.toString("latin1", i + 1, f)); i = f + 1; return n; } // i…e
    if (c === 0x6c) { i++; const l = []; while (buf[i] !== 0x65) l.push(lire()); i++; return l; }                              // l…e
    if (c === 0x64) { i++; const d = {}; while (buf[i] !== 0x65) { const k = lire().toString("utf8"); d[k] = lire(); } i++; return d; } // d…e
    const deux = buf.indexOf(0x3a, i); if (deux < 0) throw new Error("fichier .torrent illisible");
    const n = Number(buf.toString("latin1", i, deux)); const b = buf.subarray(deux + 1, deux + 1 + n); i = deux + 1 + n; return b; // n:octets
  };
  return lire();
}
// fichiers d'un .torrent, dans l'ordre (sans les fichiers de remplissage « pad ») : [{ chemin, taille }]
// multi-fichiers : « dossier/…/fichier » (comme qBittorrent en disposition « Originale »)
function fichiersTorrent(buf) {
  if (!Buffer.isBuffer(buf) || buf[0] !== 0x64) throw new Error("ce n'est pas un fichier .torrent");
  const info = bdecode(buf).info;
  if (!info) throw new Error("fichier .torrent illisible");
  const nom = String(info["name.utf-8"] || info.name || "");
  if (Array.isArray(info.files)) {
    return info.files.filter((f) => !String(f.attr || "").includes("p"))
      .map((f) => ({ chemin: [nom, ...(f["path.utf-8"] || f.path || []).map(String)].join("/"), taille: Number(f.length) }))
      .filter((f) => !/(^|\/)\.pad\//.test(f.chemin));
  }
  if (info.length === undefined) throw new Error(".torrent de la version 2 seule : pas encore pris en charge");
  return [{ chemin: nom, taille: Number(info.length) }];
}
// Correspondance des fichiers du jumeau avec les tiens. mes / siens : [{ i, chemin, taille }]
// -> { ok: true, paires: [{ ti, mi }], renommes } ou { ok: false, raison }
function comparer(mes, siens) {
  if (siens.length !== mes.length) return { ok: false, raison: `${siens.length} fichier${siens.length > 1 ? "s" : ""} contre ${mes.length}` };
  const paires = [], resteM = new Set(mes.map((x) => x.i)), resteS = new Set(siens.map((x) => x.i));
  const M = new Map(mes.map((x) => [x.i, x])), S = new Map(siens.map((x) => [x.i, x]));
  // 1. même chemin et même taille
  for (const s of siens) {
    const m = mes.find((x) => resteM.has(x.i) && x.chemin === s.chemin && x.taille === s.taille);
    if (m) { paires.push({ ti: s.i, mi: m.i }); resteM.delete(m.i); resteS.delete(s.i); }
  }
  // 2. le reste par la taille, seulement quand elle est unique des deux côtés
  for (const si of [...resteS]) {
    const s = S.get(si);
    const cM = [...resteM].filter((i) => M.get(i).taille === s.taille), cS = [...resteS].filter((i) => S.get(i).taille === s.taille);
    if (cM.length === 1 && cS.length === 1) { paires.push({ ti: si, mi: cM[0] }); resteM.delete(cM[0]); resteS.delete(si); }
  }
  if (resteS.size) {
    const t = (l) => l.map((x) => x.taille).sort((a, b) => a - b).join(",");
    const memesTailles = t([...resteS].map((i) => S.get(i))) === t([...resteM].map((i) => M.get(i)));
    return { ok: false, raison: memesTailles ? "plusieurs fichiers de même taille : correspondance incertaine" : siens.length > 1 ? "tailles de fichiers différentes" : "taille différente" };
  }
  return { ok: true, paires, renommes: paires.filter((p) => S.get(p.ti).chemin !== M.get(p.mi).chemin).length };
}

// base : dossier des données ; qbit(chemin, { params, corps }) : API de qBittorrent (recherche-c411.js) ;
// source(empreinte) -> { tracker, nom, telecharger() } ou null : où trouver le .torrent d'un jumeau ;
// reglage() -> { actif, trackers } ; journal(texte) : journal de l'interface.
function creer({ base, qbit, source, reglage, journal = () => {}, memoire = null }) {
  const J = require(path.join(__dirname, "..", "journaux.js"));
  const FICHIER = path.join(base, "partages-auto.json");
  const DOSSIER = path.join(base, "partages-auto");
  const lire = () => { try { const o = JSON.parse(fs.readFileSync(FICHIER, "utf8")); return o && typeof o.entrees === "object" ? o : { v: 1, entrees: {} }; } catch (e) { return { v: 1, entrees: {} }; } };
  let F = lire();
  const sauver = () => { fs.writeFileSync(FICHIER + ".tmp", JSON.stringify(F, null, 1), "utf8"); fs.renameSync(FICHIER + ".tmp", FICHIER); };
  const fichierDe = (h) => path.join(DOSSIER, `${h}.torrent`);
  const oublierFichier = (h) => { try { fs.unlinkSync(fichierDe(h)); } catch (e) { /* déjà supprimé */ } };
  const noter = (e, x, resultat, detail) => {
    const l = J.lireListe("partages-auto.json");
    l.push({ date: new Date().toISOString(), oeuvre: e.titre, principal: e.principal, tracker: x.tracker, nom: x.nomTracker, jumeau: x.hash, resultat, detail });
    try { J.ecrireListe("partages-auto.json", l, 500); } catch (err) { /* journal facultatif */ }
  };
  const finir = (e, x, etat, detail, resultat) => {
    x.etat = etat; x.detail = detail; x.fin = new Date().toISOString();
    oublierFichier(x.hash);
    if (resultat) noter(e, x, resultat, detail);
  };
  const qInfo = async (hashes) => (hashes.length ? await qbit("torrents/info", { params: { hashes: hashes.join("|") } }) : []);
  const qFichiers = async (h) => {
    const l = await qbit("torrents/files", { params: { hash: h } });
    return (Array.isArray(l) ? l : []).map((f, k) => ({ i: Number.isInteger(f.index) ? f.index : k, chemin: String(f.name).replace(/\\/g, "/"), taille: Number(f.size) }));
  };
  const poster = (chemin, params) => qbit(chemin, { corps: new URLSearchParams(params) });
  // 27/11/2026 : identifiant dans qBittorrent = vraie empreinte du .torrent du jumeau (x.qh), qui peut différer de celle annoncée
  // par son tracker (x.hash). Voir empreintes.js.
  const qid = (x) => x.qh || x.hash;
  const noterVraie = (x, buf) => { try { const E = EMP.empreinte(buf); if (E.id !== x.hash) { x.qh = E.id; memoire?.noter(x.hash, E.id); } } catch (e) { /* .torrent illisible : signalé par la comparaison */ } };
  const occupe = (t) => /^(checking|moving|allocating|metaDL|forcedMetaDL|queuedForChecking)/.test(String(t?.state || ""));

  // ---------- Ajout à la file ----------
  // principal : empreinte de ta version (dans qBittorrent) ; jumeaux : [empreinte] ; origine : "auto" (+ qBittorrent) ou "bouton"
  function planifier({ principal, titre, jumeaux, origine }) {
    principal = String(principal || "").toLowerCase();
    const e = F.entrees[principal] || (F.entrees[principal] = { principal, titre: titre || principal, ajoute: new Date().toISOString(), origine, jumeaux: [] });
    if (titre) e.titre = titre;
    let n = 0;
    for (const h0 of jumeaux) {
      const h = String(h0 || "").toLowerCase();
      if (!/^[0-9a-f]{40}$/.test(h) || h === principal) continue;
      const ancien = e.jumeaux.find((x) => x.hash === h);
      if (ancien && !["erreur", "abandon"].includes(ancien.etat)) continue; // déjà prévu ou traité (une erreur se réessaie)
      const src = source(h);
      const x = { hash: h, tracker: src?.tracker || null, nomTracker: src?.nom || "?", etat: "comparer", detail: "comparaison des fichiers…", essais: 0 };
      if (ancien) Object.assign(ancien, x, { fin: undefined }); else e.jumeaux.push(x);
      n++;
    }
    if (!e.jumeaux.length) delete F.entrees[principal];
    sauver();
    if (n) { journal(`Partage : « ${e.titre} », ${n} autre${n > 1 ? "s" : ""} tracker${n > 1 ? "s" : ""} à comparer (${origine === "auto" ? "partage automatique" : "« Partager aussi sur… »"}).`); bientot(); }
    return { prevus: n };
  }

  // ---------- Contrôle ----------
  async function comparerJumeaux(e) {
    const aComparer = e.jumeaux.filter((x) => x.etat === "comparer");
    if (!aComparer.length) return;
    const mes = await qFichiers(e.principal);
    if (!mes.length) return; // métadonnées pas encore reçues par qBittorrent : au prochain contrôle
    const R = reglage();
    for (const x of aComparer) {
      if (e.origine === "auto" && x.tracker && !(R.actif && R.trackers.includes(x.tracker))) { finir(e, x, "abandon", "tracker décoché dans les réglages (partage automatique)", "Abandonné"); continue; }
      const src = source(x.hash);
      if (!src) { finir(e, x, "erreur", "version introuvable (recherche de plus de 24 h) : relance la recherche et « Partager aussi sur… »", "Erreur"); continue; }
      x.tracker = src.tracker; x.nomTracker = src.nom;
      let buf;
      try {
        buf = fs.existsSync(fichierDe(x.hash)) ? fs.readFileSync(fichierDe(x.hash)) : await src.telecharger();
        if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
        const siens = fichiersTorrent(buf).map((f, i) => ({ i, ...f }));
        noterVraie(x, buf);
        const r = comparer(mes, siens);
        if (!r.ok) { finir(e, x, "refuse", `fichiers différents (${r.raison})`, "Refusé"); continue; }
        fs.mkdirSync(DOSSIER, { recursive: true });
        fs.writeFileSync(fichierDe(x.hash), buf);
        x.paires = r.paires.map((p) => ({ ...p, tc: siens.find((s) => s.i === p.ti).chemin }));
        x.etat = "attente";
        x.detail = r.renommes ? `fichiers identiques (${r.renommes === mes.length ? "noms différents" : `${r.renommes} nom${r.renommes > 1 ? "s" : ""} différent${r.renommes > 1 ? "s" : ""}`} : pointés sur les tiens)` : "fichiers identiques";
      } catch (err) {
        // tracker en pause après un refus « trop de requêtes » (23/11/2026) : ne compte pas comme un essai raté
        if (err.code === "pause") { x.detail = `${src.nom} : ${err.message} (nouvel essai au prochain contrôle)`; continue; }
        x.essais = (x.essais || 0) + 1;
        if (x.essais >= ESSAIS || /pas un fichier \.torrent|illisible|version 2/.test(err.message)) finir(e, x, "erreur", `${src.nom} : ${err.message}`, "Erreur");
        else x.detail = `${src.nom} : ${err.message} (nouvel essai au prochain contrôle)`;
      }
    }
  }
  async function ajouterJumeaux(e, info) {
    const mes = await qFichiers(e.principal);
    for (const x of e.jumeaux.filter((y) => y.etat === "attente")) {
      let buf;
      try { buf = fs.readFileSync(fichierDe(x.hash)); } catch (err) { x.etat = "comparer"; x.detail = "comparaison des fichiers…"; continue; } // .torrent perdu : retéléchargé
      noterVraie(x, buf); // jumeau comparé avant le correctif du 27/11
      // même empreinte réelle que ta version : c'est le même torrent -> ce tracker lui est ajouté (il partage sur les deux)
      if (qid(x) === e.principal) {
        try {
          const n = await EMP.fusionner(qbit, e.principal, buf);
          finir(e, x, "fait", n ? `même torrent que ta version : tracker ${x.nomTracker} ajouté à ce torrent` : `même torrent que ta version, qui annonce déjà sur ${x.nomTracker}`, "Ajouté");
          journal(`Partage : « ${e.titre} » : même torrent sur ${x.nomTracker}${n ? ", tracker ajouté à ta version" : ""}.`);
        } catch (err) { finir(e, x, "erreur", `même torrent que ta version, tracker pas ajouté (${err.message})`, "Erreur"); }
        continue;
      }
      if ((await qInfo([qid(x)])).length) { finir(e, x, "deja", "déjà dans qBittorrent", "Déjà là"); continue; }
      try {
        const corps = new FormData();
        corps.append("torrents", new Blob([buf], { type: "application/x-bittorrent" }), `${x.hash}.torrent`);
        corps.append("paused", "true"); corps.append("stopped", "true"); // qBittorrent 4 / 5
        corps.append("savepath", info.save_path); corps.append("autoTMM", "false");
        corps.append("contentLayout", "Original");
        corps.append("tags", ETIQUETTE);
        if (info.category) corps.append("category", info.category);
        const rep = await qbit("torrents/add", { corps });
        if (/fail/i.test(String(rep))) throw new Error("qBittorrent a refusé le torrent");
        // ses fichiers apparaissent dans qBittorrent : pointés sur les tiens (chemins actuels de ta version)
        let siens = [];
        for (let k = 0; k < 15 && !siens.length; k++) { await new Promise((r) => setTimeout(r, k ? 1000 : 300)); siens = await qFichiers(qid(x)).catch(() => []); }
        if (!siens.length) throw new Error("ajouté, mais qBittorrent ne montre pas ses fichiers");
        let n = 0;
        for (const p of x.paires || []) {
          const m = mes.find((f) => f.i === p.mi), s = siens.find((f) => f.chemin === p.tc) || siens.find((f) => f.i === p.ti);
          if (!m || !s) throw new Error("fichier introuvable pour le pointage");
          if (s.chemin !== m.chemin) { await poster("torrents/renameFile", { hash: qid(x), oldPath: s.chemin, newPath: m.chemin }); n++; }
        }
        await poster("torrents/recheck", { hashes: qid(x) });
        x.etat = "verif"; x.verif = Date.now(); x.detail = "vérification par qBittorrent…";
        journal(`Partage : « ${e.titre} » ajouté sur ${x.nomTracker} (même dossier${n ? `, ${n} fichier${n > 1 ? "s" : ""} pointé${n > 1 ? "s" : ""} sur les tiens` : ""}), vérification en cours.`);
      } catch (err) {
        x.essais = (x.essais || 0) + 1;
        if (x.essais >= ESSAIS) finir(e, x, "erreur", `ajout dans qBittorrent : ${err.message}`, "Erreur");
        else x.detail = `ajout dans qBittorrent : ${err.message} (nouvel essai au prochain contrôle)`;
      }
    }
  }
  async function demarrer(h) {
    try { await poster("torrents/start", { hashes: h }); } // qBittorrent 5
    catch (err) { if (/404/.test(err.message)) await poster("torrents/resume", { hashes: h }); else throw err; } // qBittorrent 4
  }
  async function juger(e, infos, debut) {
    for (const x of e.jumeaux.filter((y) => y.etat === "verif")) {
      if ((x.verif || 0) >= debut || Date.now() - (x.verif || 0) < DELAI_VERIF) continue; // ajouté pendant ce contrôle : jugé au suivant
      const t = infos.get(qid(x));
      if (!t) { finir(e, x, "abandon", "retiré de qBittorrent pendant la vérification", "Abandonné"); continue; }
      if (occupe(t)) continue;
      const p = Number(t.progress) || 0;
      if (p >= 1) {
        try { await demarrer(qid(x)); finir(e, x, "fait", "vérifié à 100 %, démarré", "Ajouté"); journal(`Partage : « ${e.titre} » partagé aussi sur ${x.nomTracker} (vérifié à 100 %).`); }
        catch (err) { finir(e, x, "partiel", `vérifié à 100 %, mais pas démarré (${err.message}) : démarre-le dans qBittorrent`, "Laissé à l'arrêt"); }
      } else {
        const pct = Math.floor(p * 1000) / 10;
        finir(e, x, "partiel", `vérifié à ${String(pct).replace(".", ",")} %, laissé à l'arrêt dans qBittorrent`, "Laissé à l'arrêt");
        journal(`Partage : « ${e.titre} » sur ${x.nomTracker} vérifié à ${pct} % seulement : laissé à l'arrêt.`);
      }
    }
  }

  // jumeaux ajoutés avant l'étiquette (lot du 22/11) : étiquetés une fois
  async function etiqueterAnciens() {
    if (F.etiquetes) return;
    const h = Object.values(F.entrees).flatMap((e) => e.jumeaux.filter((x) => ["verif", "fait", "partiel"].includes(x.etat)).map(qid));
    const presents = (await qInfo(h)).map((t) => String(t.hash).toLowerCase());
    if (presents.length) await poster("torrents/addTags", { hashes: presents.join("|"), tags: ETIQUETTE });
    F.etiquetes = true; sauver();
    if (presents.length) journal(`Partage : étiquette « ${ETIQUETTE} » ajoutée à ${presents.length} torrent${presents.length > 1 ? "s" : ""} déjà partagé${presents.length > 1 ? "s" : ""}.`);
  }

  let chaine = Promise.resolve(), minuterie = null;
  function controle() {
    const p = chaine.then(async () => {
      const debut = Date.now();
      F = lire();
      await etiqueterAnciens().catch((err) => journal(`Partage : étiquette « ${ETIQUETTE} » pas ajoutée (${err.message}) ; nouvel essai au prochain contrôle.`));
      const entrees = Object.values(F.entrees);
      const ouvertes = entrees.filter((e) => e.jumeaux.some((x) => !FINIS.has(x.etat)));
      if (ouvertes.length) {
        const hashes = [...new Set(ouvertes.flatMap((e) => [e.principal, ...e.jumeaux.filter((x) => x.etat === "verif").map(qid)]))];
        const infos = new Map((await qInfo(hashes)).map((t) => [String(t.hash).toLowerCase(), t]));
        for (const e of ouvertes) {
          try {
            const info = infos.get(e.principal);
            if (!info && Date.now() - Date.parse(e.ajoute) > 120000) {
              for (const x of e.jumeaux) if (!FINIS.has(x.etat) && x.etat !== "verif") finir(e, x, "abandon", "ta version n'est plus dans qBittorrent", "Abandonné");
            } else if (info) {
              e.progression = Number(info.progress) || 0; e.etatQbit = info.state;
              await comparerJumeaux(e);
              const complet = e.progression >= 1 && !occupe(info);
              if (!complet && Date.now() - Date.parse(e.ajoute) > MAX_ATTENTE) {
                for (const x of e.jumeaux) if (["comparer", "attente"].includes(x.etat)) finir(e, x, "abandon", "ta version est restée incomplète 30 jours", "Abandonné");
              } else if (complet && e.jumeaux.some((x) => x.etat === "attente")) await ajouterJumeaux(e, info);
            }
            await juger(e, infos, debut);
          } catch (err) { journal(`Partage : « ${e.titre} » : ${err.message} (nouvel essai au prochain contrôle).`); }
          sauver();
        }
      }
      // entrées terminées depuis plus de 30 jours : oubliées (le journal les garde)
      let change = false;
      for (const [h, e] of Object.entries(F.entrees)) {
        const fins = e.jumeaux.map((x) => Date.parse(x.fin || 0));
        if (e.jumeaux.every((x) => FINIS.has(x.etat)) && Date.now() - Math.max(...fins, 0) > GARDER_FINIES) { delete F.entrees[h]; change = true; }
      }
      if (change) sauver();
    }).catch((err) => { journal(`Partage : contrôle impossible (${err.message}) ; nouvel essai dans 5 minutes.`); })
      .finally(() => programmer());
    chaine = p;
    return p;
  }
  function programmer() {
    clearTimeout(minuterie);
    const ouvertes = Object.values(F.entrees).filter((e) => e.jumeaux.some((x) => !FINIS.has(x.etat)));
    if (!ouvertes.length) { minuterie = null; return; } // rien à surveiller : relancé par planifier()
    const vite = ouvertes.some((e) => e.jumeaux.some((x) => x.etat === "comparer" || x.etat === "verif") || (e.progression >= 1 && e.jumeaux.some((x) => x.etat === "attente")));
    minuterie = setTimeout(controle, vite ? RAPIDE : LENT);
    minuterie.unref?.();
  }
  function bientot() { clearTimeout(minuterie); minuterie = setTimeout(controle, 500); minuterie.unref?.(); }

  // ---------- Pour les pages ----------
  const publique = (e) => ({ principal: e.principal, titre: e.titre, ajoute: e.ajoute, origine: e.origine, progression: e.progression ?? null, etatQbit: e.etatQbit || null,
    jumeaux: e.jumeaux.map((x) => ({ hash: x.hash, tracker: x.tracker, nom: x.nomTracker, etat: x.etat, detail: x.detail, fin: x.fin || null })) });
  // état des versions demandées (empreintes de versions principales ou de jumeaux) -> { principal: entrée }
  // 27/11/2026 : une version d'un autre tracker est demandée par l'empreinte de son tracker ; son entrée est rangée sous
  // l'identifiant qBittorrent (vraie empreinte) : rendue sous les deux
  function etat(hashes) {
    const o = {};
    for (const h0 of hashes) {
      const h = String(h0).toLowerCase(), id = memoire ? memoire.id(h) : h;
      for (const e of Object.values(F.entrees)) {
        if (e.principal === h || e.principal === id) { o[e.principal] = publique(e); o[h] = o[e.principal]; }
        else if (e.jumeaux.some((x) => x.hash === h || qid(x) === h)) o[e.principal] = publique(e);
      }
    }
    return o;
  }
  // « Retirer » / « Ne pas partager celle-ci » : les jumeaux pas encore ajoutés sortent de la file
  function retirer(principal) {
    principal = String(principal || "").toLowerCase();
    F = lire();
    const e = F.entrees[principal];
    if (!e) return { retires: 0 };
    let n = 0;
    for (const x of e.jumeaux) if (x.etat === "comparer" || x.etat === "attente") { finir(e, x, "abandon", "retiré de la file à ta demande", "Abandonné"); n++; }
    sauver(); programmer();
    return { retires: n };
  }
  function liste() {
    const toutes = Object.values(F.entrees).sort((a, b) => Date.parse(b.ajoute) - Date.parse(a.ajoute)).map(publique);
    return {
      reglage: reglage(),
      attente: toutes.filter((e) => e.jumeaux.some((x) => !FINIS.has(x.etat))),
      journal: J.lireListe("partages-auto.json").filter((l) => Date.now() - Date.parse(l.date) < 30 * 24 * 3600 * 1000).reverse().slice(0, 200),
    };
  }
  // empreintes des jumeaux (pour que le rangement des séries ne les déplace jamais)
  const jumeaux = () => new Set(Object.values(F.entrees).flatMap((e) => e.jumeaux.flatMap((x) => [x.hash, qid(x)])));

  // reprise après un redémarrage : premier contrôle une minute après le démarrage
  if (!F.etiquetes || Object.values(F.entrees).some((e) => e.jumeaux.some((x) => !FINIS.has(x.etat)))) { minuterie = setTimeout(controle, 60000); minuterie.unref?.(); }
  return { planifier, etat, retirer, liste, jumeaux, controle };
}

module.exports = { creer, comparer, fichiersTorrent, bdecode };
