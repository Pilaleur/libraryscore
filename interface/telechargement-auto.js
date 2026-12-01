// telechargement-auto.js — téléchargement semi-automatique des meilleures versions (lot D, 24/11/2026 ; plan :
// claude/plan-telechargement-auto.md du projet). Chargé par recherche-c411.js, qui lui donne la recherche d'une œuvre, la lecture
// des fiches et l'ajout à qBittorrent ; la note est celle de la page Rechercher (jugement.js), pénalités des trackers comprises.
//
// Suivi : une œuvre (film, ou saison d'une série) + un dossier + un profil ENREGISTRÉ (profils.json, ou profil de base). Rien n'est
// surveillé sans ce choix. Deux suivis du même film sont possibles (Films et Films4k) : indépendants.
// File d'attente : les œuvres sont traitées une par une, dès l'ajout ou dans une plage horaire (réglage) :
//   1. versions de l'œuvre : recherche complète sur les trackers choisis (relevés de moins de 24 h repris) pour une œuvre qui n'a
//      jamais eu de téléchargement automatique ; sinon les versions déjà connues seulement (mémoire des versions, enrichie par la
//      surveillance des nouveautés) : aucune requête aux trackers ;
//   2. fiches lues (en fin de file, derrière celles de la page Rechercher) pour les versions estimées qui peuvent battre ton
//      fichier de l'écart minimum (marge de 15 points sur l'estimation) ; attente de leur lecture (1 h au plus) ;
//   3. décision : la meilleure version dont la fiche est lue, qui remplit TOUS les critères du profil (fond vert de Rechercher),
//      au moins l'écart minimum (10 points) au-dessus de ton fichier du même dossier (pas de fichier : la meilleure suffit) ->
//      ajoutée DÉMARRÉE à qBittorrent, dans le dossier du suivi, puis œuvre suivante (sans attendre la fin du téléchargement).
//      Meilleures mais un critère manque : « proposées » (téléchargement à la main depuis l'onglet Suivis). Rien : « à jour » ou
//      « aucune version conforme pour l'instant ».
// Ensuite, l'œuvre est comparée seulement aux nouveautés (nouveautes.js, toutes les 30 min) : une nouveauté rattachée à une œuvre
// suivie la remet dans la file (étape 1 sans requête).
// Après un ajout : le suivi attend que le téléchargement soit fini ET que l'ancien fichier soit remplacé (bouton « Remplacer
// l'ancienne » de Ma bibliothèque : l'ancien fichier n'est plus à sa place) ; il reprend alors, comparé au nouveau fichier.
// Sortie des suivis (28/11/2026, choix retenu) : dès qu'une nouvelle version est ajoutée (automatique, proposition choisie, ou
// « + qBittorrent » de Rechercher sur une œuvre suivie), l'œuvre quitte l'onglet Suivis (« sortir ») ; le suivi reste caché
// jusqu'à « Remplacer l'ancienne » (Remplacer s'en sert pour le sort de l'ancien fichier), puis il est ARRÊTÉ. Téléchargement
// supprimé, retiré de qBittorrent avant la fin, ou nouvelle version annulée : le suivi reprend et réapparaît.
// Nouvelle version terminée mais moins bien notée (ou non voulue) : « Annuler la nouvelle version » (Remplacements, 28/11/2026)
// la retire de qBittorrent avec son fichier, ton fichier reste ; le suivi l'ignore ensuite et reprend.
// Torrent bloqué : plus de 6 h au même pourcentage en téléchargement -> mis en pause dans qBittorrent, signalé (Reprendre, Choisir
// une autre version, Supprimer le téléchargement).
// Limites : téléchargements automatiques par jour (10 par défaut) ; espace libre minimum du dossier (200 Go par défaut, taille du
// torrent comprise) ; au-delà : la file attend le lendemain. Une recherche de la page Rechercher en cours, ou un script qui
// interroge C411 : la file attend.
// V3X (28/11/2026, règles du staff) : au plus « parJourV3x » téléchargements automatiques V3X par jour (10 par défaut, 30 au plus,
// en plus de la limite générale) ; limite atteinte : la même release prise sur un autre tracker coché si elle y est (fichier
// identique ; le partage automatique l'ajoute ensuite sur V3X sans rien télécharger), sinon l'œuvre attend le lendemain.
// Version V3X notée d'après son nom (fiche sans NFO, pas de fichier identique lisible ailleurs ; NFO lu avec la clé depuis le 29/11/2026) : jamais téléchargée
// automatiquement, proposée (« estimée ») quand elle bat ton fichier de l'écart réglé. Téléchargement V3X bloqué : PAS mis en pause (48 h de seed exigées, jamais d'arrêt avant), alerte seulement.
// Alerte Telegram (facultative) : chaque version meilleure téléchargée, proposée, ou chaque torrent bloqué (jeton et discussion
// dans Réglages -> Clés).
// Sort de l'ancien fichier (lot D3) : chaque téléchargement garde la note de chaque ancien fichier (profil du suivi, « dernier.notes ») ;
// Remplacer (remplacer-films.js) supprime définitivement ceux notés sous le seuil si le nouveau fichier est vérifié, sinon corbeille.
// Réglage « remplacement » de reglages.json (config.reglageRemplacement), enregistré avec celui-ci ; vidage : corbeille.js.
// Données : telechargement-auto.json (suivis, file, compteur du jour) ; réglage « telechargementAuto » de reglages.json.
// Adresses : GET /api/suivis (état), POST /api/suivis/reglage, POST /api/suivis/action { action, … }, POST /api/suivis/essai-telegram.
// Coût : rien tant qu'aucune œuvre n'est suivie ; une œuvre traitée = 1 requête par tracker (première fois seulement) et quelques
// fiches ; contrôle des téléchargements en cours toutes les 10 min (une requête à qBittorrent) ; taille de la corbeille : corbeille.js.

const fs = require("fs");
const path = require("path");
const { v2: V2 } = require("./note.js");
const Jugement = require("./jugement.js");

const MINUTE = Number(process.env.TA_MINUTE || 60000);            // essais sur un banc : durée d'une « minute »
const BLOQUE = Number(process.env.TA_BLOQUE || 6 * 3600 * 1000);   // torrent au même pourcentage : mis en pause au bout de 6 h
const ATTENTE_FICHES = Number(process.env.TA_FICHES || 3600 * 1000); // lecture des fiches attendue 1 h au plus
const POINTAGE = Number(process.env.TA_POINTAGE || 20000);          // contrôle des fiches en lecture, toutes les 20 s
const MARGE = 15;              // estimation d'après le nom : fiche lue si elle est à moins de 15 points de pouvoir battre ton fichier
const MAX_FICHES = 40;         // fiches demandées pour une œuvre, au plus
const ESSAIS = 3;              // erreurs de suite avant de sortir une œuvre de la file
const DEFAUT = { actif: true, quand: "ajout", debut: "01:00", fin: "07:00", parJour: 10, espaceMin: 200, ecart: 10,
  trackers: ["c411", "ygg", "v3x"], prefere: "c411", mode: "rapide", telegram: false, dossiers: {}, parJourV3x: 10 };
const TOUS_TR = ["c411", "ygg", "tr4ker", "v3x"];
const V3X_MAX = 30; // téléchargements automatiques V3X par jour : 30 au plus (choix du 28/11/2026 ; 10 par défaut)
const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
const jourLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const minutesDe = (hm) => { const m = String(hm || "").match(/^(\d{1,2}):(\d{2})$/); return m ? Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]) : null; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const go = (o) => `${(o / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Go`;
const sansBarre = (x) => String(x || "").replace(/[\\/]+$/, "") || "/";

function creer(d) {
  const { base, journal, config, SANS_QBIT } = d;
  const FICHIER = path.join(base, "telechargement-auto.json");
  const lu = lireJson(FICHIER, {});
  const E = { suivis: lu.suivis && typeof lu.suivis === "object" ? lu.suivis : {}, file: Array.isArray(lu.file) ? lu.file : [], jour: lu.jour || { j: jourLocal(), n: 0 }, report: lu.report || null };
  const log = (t) => journal(`Téléchargement automatique : ${t}`);
  let minuteur = null;
  function enregistrer() {
    clearTimeout(minuteur); minuteur = null;
    try { fs.writeFileSync(FICHIER + ".tmp", JSON.stringify({ version: 1, ...E }, null, 1), "utf8"); fs.renameSync(FICHIER + ".tmp", FICHIER); }
    catch (e) { journal(`Téléchargement automatique : état non enregistré (${e.message})`); }
  }
  const plusTard = () => { if (!minuteur) { minuteur = setTimeout(enregistrer, 2000); minuteur.unref?.(); } };
  process.on("exit", () => { if (minuteur) enregistrer(); });

  // ---------- Réglage ----------
  function R() {
    const r = { ...DEFAUT, ...(config.reglages().telechargementAuto || {}) };
    r.actif = r.actif !== false && !SANS_QBIT;
    r.quand = r.quand === "plage" ? "plage" : "ajout";
    if (minutesDe(r.debut) == null) r.debut = DEFAUT.debut;
    if (minutesDe(r.fin) == null) r.fin = DEFAUT.fin;
    r.parJour = Math.max(1, Math.min(100, Math.round(Number(r.parJour)) || DEFAUT.parJour));
    r.parJourV3x = Math.max(1, Math.min(V3X_MAX, Math.round(Number(r.parJourV3x)) || DEFAUT.parJourV3x));
    r.espaceMin = Math.max(0, Math.min(100000, Number(r.espaceMin) >= 0 ? Number(r.espaceMin) : DEFAUT.espaceMin));
    r.ecart = Math.max(1, Math.min(50, Math.round(Number(r.ecart)) || DEFAUT.ecart));
    r.trackers = Array.isArray(r.trackers) ? r.trackers.filter((t) => TOUS_TR.includes(t)) : DEFAUT.trackers.slice();
    r.prefere = ["c411", "seeders", ...TOUS_TR].includes(r.prefere) ? r.prefere : "c411";
    r.mode = r.mode === "pousse" ? "pousse" : "rapide";
    r.telegram = r.telegram === true;
    r.dossiers = r.dossiers && typeof r.dossiers === "object" ? r.dossiers : {};
    return r;
  }
  function changerReglage(o) {
    if (config.etatReglages().illisible) throw Object.assign(new Error("le fichier des réglages (configuration/reglages.json) est illisible : rien n'est enregistré tant qu'il n'est pas réparé"), { code: 409 });
    const avant = R();
    const n = { actif: o.actif !== false, quand: o.quand === "plage" ? "plage" : "ajout", debut: String(o.debut || avant.debut), fin: String(o.fin || avant.fin),
      parJour: Number(o.parJour), espaceMin: Number(o.espaceMin), ecart: Number(o.ecart), parJourV3x: Number(o.parJourV3x ?? avant.parJourV3x),
      trackers: Array.isArray(o.trackers) ? [...new Set(o.trackers.filter((t) => TOUS_TR.includes(t)))] : avant.trackers,
      prefere: String(o.prefere || "c411"), mode: o.mode === "pousse" ? "pousse" : "rapide", telegram: o.telegram === true,
      dossiers: o.dossiers && typeof o.dossiers === "object" ? Object.fromEntries(Object.entries(o.dossiers).filter(([k, v]) => typeof k === "string" && config.dossiers().some((x) => sansBarre(x.windows) === sansBarre(v))).map(([k, v]) => [k.slice(0, 40), String(v)])) : avant.dossiers };
    if (minutesDe(n.debut) == null || minutesDe(n.fin) == null) throw Object.assign(new Error("heure attendue sous la forme HH:MM"), { code: 400 });
    if (!(n.parJour >= 1 && n.parJour <= 100)) throw Object.assign(new Error("téléchargements par jour : de 1 à 100"), { code: 400 });
    if (!(n.parJourV3x >= 1 && n.parJourV3x <= V3X_MAX)) throw Object.assign(new Error(`téléchargements V3X par jour : de 1 à ${V3X_MAX}`), { code: 400 });
    n.parJourV3x = Math.round(n.parJourV3x);
    if (!(n.espaceMin >= 0)) throw Object.assign(new Error("espace libre minimum : un nombre de Go"), { code: 400 });
    if (!(n.ecart >= 1 && n.ecart <= 50)) throw Object.assign(new Error("écart minimum : de 1 à 50 points"), { code: 400 });
    const brut = lireJson(config.FICHIER_REGLAGES, null);
    if (!brut || typeof brut !== "object" || Array.isArray(brut)) throw Object.assign(new Error("réglages introuvables"), { code: 409 });
    brut.telechargementAuto = n;
    // lot D3 : sort de l'ancien fichier (suppression sous le seuil, vidage de la corbeille), même fenêtre de réglages
    if (o.remplacement && typeof o.remplacement === "object") {
      const x = o.remplacement, seuil = Math.round(Number(x.seuil)), jours = Math.round(Number(x.jours));
      if (!(seuil >= 1 && seuil <= 100)) throw Object.assign(new Error("note de suppression définitive : de 1 à 100"), { code: 400 });
      if (!(jours >= 1 && jours <= 365)) throw Object.assign(new Error("jours avant le vidage de la corbeille : de 1 à 365"), { code: 400 });
      brut.remplacement = { supprimer: x.supprimer === true, seuil, vider: x.vider === true, jours };
    }
    const tmp = `${config.FICHIER_REGLAGES}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(brut, null, 2), "utf8"); fs.renameSync(tmp, config.FICHIER_REGLAGES);
    config.garderCopieLisible();
    const r = R();
    const rm = config.reglageRemplacement();
    log(`réglages enregistrés (${r.actif ? "activé" : "arrêté"}, ${r.quand === "plage" ? `plage ${r.debut} – ${r.fin}` : "dès l'ajout"}, ${r.parJour} par jour dont ${r.parJourV3x} sur V3X au plus, ${r.espaceMin} Go libres au minimum, écart ${r.ecart} points, notation ${r.mode === "pousse" ? "poussée" : "rapide"} ; anciens fichiers : ${rm.supprimer ? `supprimés définitivement sous ${rm.seuil}` : "toujours à la corbeille"}, corbeille ${rm.vider ? `vidée chaque jour (plus de ${rm.jours} jours)` : "vidée à la main"}).`);
    if (E.report && E.report.raison === "jour" && E.jour.n < r.parJour) { E.report = null; plusTard(); }
    return etat();
  }

  // ---------- Profils (enregistrés seulement) et dossiers ----------
  const nomDossier = (x) => { const n = String(x || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || String(x || "?"); return n.charAt(0).toUpperCase() + n.slice(1); };
  const dossiers = () => config.dossiers().map((x) => ({ cle: x.windows, nom: nomDossier(x.windows), type: x.type || null, qbit: x.conteneur }));
  const dossierFilmsDefaut = () => config.dossierFilms()?.windows || dossiers()[0]?.cle || null;
  function profilR(nom) {
    const perso = d.profils();
    return (perso[nom] && { ...(V2.PROFILS[nom] || {}), ...V2.NEUTRES, ...perso[nom] }) || V2.PROFILS[nom] || null;
  }
  function listeProfils() {
    const perso = d.profils(), r = R();
    const noms = [...Object.keys(V2.PROFILS), ...Object.keys(perso).filter((n) => !V2.PROFILS[n]).sort((a, b) => a.localeCompare(b))];
    return noms.map((nom) => ({ nom, base: !!V2.PROFILS[nom], maVersion: !!(V2.PROFILS[nom] && perso[nom]), r: profilR(nom),
      dossier: dossiers().some((x) => sansBarre(x.cle) === sansBarre(r.dossiers[nom])) ? r.dossiers[nom] : dossierFilmsDefaut() }));
  }
  const dossierDuProfil = (nom) => listeProfils().find((p) => p.nom === nom)?.dossier || dossierFilmsDefaut();
  // dossier d'une série : celui de ses fichiers (base du NAS), sinon le premier dossier Séries, sinon Films
  function dossierSerie(id) {
    const c = new Map();
    for (const e of d.lireBase().parOeuvre.get(`tv|${id}`) || []) { const x = config.dossierEntree(e); if (x) c.set(x.windows, (c.get(x.windows) || 0) + 1); }
    if (c.size) return [...c].sort((a, b) => b[1] - a[1])[0][0];
    return dossiers().find((x) => x.type === "series")?.cle || dossierFilmsDefaut();
  }

  // ---------- Telegram ----------
  async function telegram(texte, { essai = false } = {}) {
    const s = config.secrets(), jeton = s.telegramJeton, chat = s.telegramChat;
    if (!jeton || !chat) { if (essai) throw new Error("jeton du robot ou identifiant de discussion absent (Réglages -> Clés)"); return; }
    if (!essai && !R().telegram) return;
    try {
      const rep = await fetch(`https://api.telegram.org/bot${jeton}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text: texte, disable_web_page_preview: true }), signal: AbortSignal.timeout(15000) });
      const j = await rep.json().catch(() => ({}));
      if (!rep.ok || j.ok === false) throw new Error(j.description || `HTTP ${rep.status}`);
      telegram.erreur = null;
    } catch (e) {
      if (essai) throw e;
      if (telegram.erreur !== e.message) log(`message Telegram non envoyé (${e.message}).`);
      telegram.erreur = e.message;
    }
  }

  // ---------- Suivis ----------
  const cleDe = (type, id, saison, dossier) => `${type}|${id}|${type === "tv" ? saison : ""}|${sansBarre(dossier)}`;
  const nomSuivi = (s) => `« ${s.titre}${s.annee ? ` (${s.annee})` : ""}${s.type === "tv" ? ` — ${s.saison === 0 ? "épisodes spéciaux" : `saison ${s.saison}`}` : ""} »`;
  const dansFile = (cle) => E.file.findIndex((x) => x.cle === cle);
  function enFile(cle, { complete = false, devant = false, force = false } = {}) {
    const i = dansFile(cle);
    if (i >= 0) { const x = E.file[i]; x.complete = x.complete || complete; x.force = x.force || force; if (devant) { E.file.splice(i, 1); E.file.unshift(x); } }
    else (devant ? E.file.unshift.bind(E.file) : E.file.push.bind(E.file))({ cle, complete, force, ajoute: new Date().toISOString() });
    const s = E.suivis[cle];
    if (s && !["attente", "bloque"].includes(s.etat)) s.etat = "file";
    plusTard();
  }
  const sortirDeFile = (cle) => { const i = dansFile(cle); if (i >= 0) E.file.splice(i, 1); };
  function suivre(o) {
    const type = o.type === "tv" ? "tv" : "movie", id = Number(o.id);
    if (!(id > 0)) throw Object.assign(new Error("identifiant TMDB attendu"), { code: 400 });
    const saison = type === "tv" ? Number(o.saison) : null;
    if (type === "tv" && !(saison >= 0)) throw Object.assign(new Error("saison attendue"), { code: 400 });
    const nom = String(o.profil || "");
    if (!profilR(nom)) throw Object.assign(new Error(`profil « ${nom} » introuvable : enregistre-le d'abord`), { code: 400 });
    let dossier = o.dossier ? String(o.dossier) : type === "tv" ? dossierSerie(id) : dossierDuProfil(nom);
    if (!dossiers().some((x) => sansBarre(x.cle) === sansBarre(dossier))) { if (dossiers().length) throw Object.assign(new Error("dossier inconnu : recharge la page"), { code: 400 }); dossier = ""; }
    const cle = cleDe(type, id, saison, dossier);
    const s = E.suivis[cle];
    if (s) { if (s.profil !== nom) { s.profil = nom; s.resultat = null; s.proposees = []; log(`${nomSuivi(s)} suivi avec le profil « ${nom} » (${nomDossier(dossier)}).`); enFile(cle, { complete: !s.dejaAuto }); } return { cle, suivi: s }; }
    E.suivis[cle] = { cle, type, id, saison, dossier, profil: nom, titre: String(o.titre || `TMDB ${id}`).slice(0, 200), annee: String(o.annee || "").slice(0, 4) || null,
      cree: new Date().toISOString(), etat: "file", dejaAuto: false, dernier: null, proposees: [], ignorees: [], notifiees: [], resultat: null, essais: 0 };
    log(`${nomSuivi(E.suivis[cle])} suivi avec le profil « ${nom} »${dossier ? ` (${nomDossier(dossier)})` : ""}.`);
    enFile(cle, { complete: true });
    return { cle, suivi: E.suivis[cle] };
  }

  // ---------- qBittorrent ----------
  async function qbitPost(chemins, hashes, extra = {}) {
    let derniere;
    for (const c of chemins) {
      try { return await d.qbit(c, { corps: new URLSearchParams({ hashes, ...extra }) }); }
      catch (e) { derniere = e; if (!/HTTP 404/.test(e.message)) throw e; } // qBittorrent 5 : stop / start ; 4 : pause / resume
    }
    throw derniere;
  }
  const arreterTorrent = (h) => qbitPost(["torrents/stop", "torrents/pause"], h);
  const reprendreTorrent = (h) => qbitPost(["torrents/start", "torrents/resume"], h);
  const supprimerTorrent = (h) => qbitPost(["torrents/delete"], h, { deleteFiles: "true" });

  // ---------- Traitement d'une œuvre ----------
  let enCours = null; // { cle, etape, debut }
  const etape = (t) => { if (enCours) enCours.etape = t; };
  async function espaceLibre(dossier) { try { const s = await fs.promises.statfs(dossier); return s.bavail * s.bsize; } catch (e) { return null; } }
  function selection(r) {
    const et = d.etatTrackers();
    const sel = new Set(r.trackers.filter((t) => et[t]?.cle));
    sel.prefere = r.prefere;
    return sel;
  }
  // notes de l'œuvre avec le profil du suivi -> { o, J, versions (éligibles), actuelle, ... }
  function noter(s, o, r, P) {
    V2.equipement(d.installation().equipement || {});
    const et = d.etatTrackers();
    const J = Jugement.creer({ faitsLus: d.faitsTous, enAttente: (h) => d.enAttenteTous([h]).length > 0, profil: () => P, mode: () => r.mode,
      penalites: () => d.installation().penalites, fichesLisibles: (tr) => et[tr]?.fiches });
    J.renoter(o);
    let liste, actuelle = null, fichiers = [];
    const notes = {}; // chemin d'un de tes fichiers -> sa note avec le profil du suivi (lot D3 : sort de l'ancien fichier)
    if (s.type === "tv") {
      const g = (o.groupes || []).find((x) => x.cle === `s${s.saison}`);
      liste = g ? g.versions : [];
      if (g?.maSaison?.j) { actuelle = g.maSaison.j.globale; fichiers = g.maSaison.absolus || []; for (const c of fichiers) notes[c] = Math.round(actuelle); }
    } else {
      liste = o.versions || [];
      const miens = (o.mesVersions || []).filter((m) => !s.dossier || (m.dossiers || []).some((x) => sansBarre(x) === sansBarre(s.dossier)));
      for (const m of miens) {
        if (m.j && (actuelle == null || m.j.globale > actuelle)) actuelle = m.j.globale;
        fichiers.push(...(m.absolus || []));
        if (m.j) for (const c of m.absolus || []) notes[c] = Math.round(m.j.globale); // lot D3 : note de chaque ancien fichier (profil du suivi)
      }
    }
    // version téléchargée par le suivi, pas encore dans la base du NAS : c'est elle, ton fichier actuel
    const dern = s.dernier && !s.dernier.retire ? liste.find((v) => String(v.hash || "").toLowerCase() === s.dernier.hash) : null;
    // ton fichier : sa note sans la pénalité du tracker d'où il vient (comme « Ta version » sur Rechercher)
    if (dern?.j && (actuelle == null || J.noteBrute(dern.j) > actuelle)) actuelle = J.noteBrute(dern.j);
    const ign = new Set(s.ignorees || []);
    const versions = liste.filter((v) => v.hash && !v.doublon && !v.bonus && !v.taVersion && !v.dansQbit && !d.estPack(v.titre)
      && !ign.has(String(v.hash).toLowerCase()) && v.j && (s.type !== "tv" || !d.saisonsDe(v.titre).episode));
    return { J, versions, actuelle, fichiers, notes, liste };
  }
  async function traiter(x) {
    const s = E.suivis[x.cle];
    if (!s) { sortirDeFile(x.cle); return; }
    const r = R(), P = profilR(s.profil);
    if (!P) { s.etat = "erreur"; s.resultat = { date: new Date().toISOString(), message: `profil « ${s.profil} » introuvable : choisis-en un autre` }; sortirDeFile(x.cle); plusTard(); return; }
    const sel = selection(r);
    if (!sel.size) { s.resultat = { date: new Date().toISOString(), message: "aucun tracker utilisable (réglages du téléchargement automatique, clés)" }; sortirDeFile(x.cle); s.etat = "surveille"; plusTard(); return; }
    const complete = x.complete && !s.dejaAuto;
    etape(complete ? "recherche des versions" : "versions déjà connues");
    let o = await d.oeuvrePour(s.type, s.id, sel, { refaire: new Set(), memoire: !complete });
    if (o.titre) { s.titre = o.titre; s.annee = o.annee || s.annee; }
    let n = noter(s, o, r, P);
    // fiches des versions estimées qui peuvent battre ton fichier (ou, sans fichier, les mieux estimées)
    const seuil = n.actuelle == null ? 0 : n.actuelle + r.ecart - MARGE;
    const aLire = new Map();
    for (const v of n.versions.filter((v) => v.estime).sort((a, b) => n.J.noteBrute(b.j) - n.J.noteBrute(a.j))) {
      if (aLire.size >= MAX_FICHES || n.J.noteBrute(v.j) < seuil) break;
      const c = n.J.ficheALireTr(v);
      if (c) aLire.set(c.hash, { hash: c.hash, vo: o.vo || null });
    }
    // fiches à relire (lues avant une nouvelle version du lecteur) des versions lues
    for (const v of n.versions.filter((v) => !v.estime)) { const c = n.J.ficheALireTr(v); if (c && aLire.size < MAX_FICHES) aLire.set(c.hash, { hash: c.hash, vo: o.vo || null }); }
    if (aLire.size) {
      etape(`lecture de ${aLire.size} fiche${aLire.size > 1 ? "s" : ""}`);
      d.demanderFiches([...aLire.values()], { derriere: true });
      const t0 = Date.now(), hs = [...aLire.keys()];
      while (Date.now() - t0 < ATTENTE_FICHES && d.enAttenteTous(hs).length) {
        await pause(POINTAGE);
        if (!E.suivis[x.cle]) return; // suivi arrêté pendant l'attente
        etape(`lecture des fiches (${hs.length - d.enAttenteTous(hs).length} / ${hs.length})`);
      }
      o = await d.oeuvrePour(s.type, s.id, sel, { refaire: new Set(), memoire: true });
      n = noter(s, o, r, P);
    }
    if (!E.suivis[x.cle]) return;
    etape("décision");
    await decider(s, x, o, n, r, sel);
  }
  const ent = (v) => Math.round(v);
  function infosVersion(v, n) {
    return { hash: String(v.hash).toLowerCase(), titre: v.titre, tracker: v.tracker || "c411", note: ent(v.j.globale), taille: v.taille || 0, seeders: v.seeders ?? -1,
      page: v.page || null, manque: v.j.crit.filter((c) => !c.ok).map((c) => c.lib), ecart: n.actuelle == null ? null : ent(v.j.globale) - ent(n.actuelle) };
  }
  async function decider(s, x, o, n, r, sel) {
    const lues = n.versions.filter((v) => !v.estime && v.seeders !== 0);
    const tri = (a, b) => b.j.globale - a.j.globale || (b.seeders || 0) - (a.seeders || 0);
    const conformes = lues.filter((v) => n.J.dansProfil(v.j)).sort(tri);
    const assez = (v) => n.actuelle == null || ent(v.j.globale) >= ent(n.actuelle) + r.ecart;
    const choisie = conformes.find(assez) || null;
    // Correctif du 27/11/2026 : quand une version est téléchargée, une proposition doit aussi la battre de l'écart réglé
    // (avant : comparée à l'ancien fichier seul, une version moins bonne que celle qui arrive restait proposée)
    const assezChoisie = (v) => !choisie || ent(v.j.globale) >= ent(choisie.j.globale) + r.ecart;
    const autres = lues.filter((v) => !n.J.dansProfil(v.j) && assez(v) && assezChoisie(v)).sort(tri).slice(0, 3);
    // V3X (28/11/2026) : versions notées d'après leur nom, sans NFO nulle part une fois les fiches lues (V3X seulement) : proposées, jamais téléchargées
    const estimeesV3x = n.versions.filter((v) => v.estime && v.tracker === "v3x" && v.seeders !== 0 && !v.attente && !n.J.ficheALireTr(v) && assez(v) && assezChoisie(v))
      .sort(tri).slice(0, 2);
    const maintenant = new Date().toISOString();
    s.proposees = [...autres.map((v) => infosVersion(v, n)), ...estimeesV3x.map((v) => ({ ...infosVersion(v, n), estime: true }))]
      .sort((a, b) => b.note - a.note).slice(0, 3);
    s.resultat = { date: maintenant, actuelle: n.actuelle == null ? null : ent(n.actuelle), versions: n.liste.length, lues: lues.length,
      conforme: conformes[0] ? { note: ent(conformes[0].j.globale), titre: conformes[0].titre, tracker: conformes[0].tracker || "c411" } : null,
      message: choisie ? null : conformes.length ? "à jour" : "aucune version conforme pour l'instant" };
    s.essais = 0;
    // propositions nouvelles : alerte
    const nouvelles = s.proposees.filter((p) => !(s.notifiees || []).includes(p.hash));
    if (nouvelles.length) {
      s.notifiees = [...(s.notifiees || []), ...nouvelles.map((p) => p.hash)].slice(-50);
      const p = nouvelles[0];
      telegram(`LibraryScore : version meilleure proposée pour ${nomSuivi(s)} (profil « ${s.profil} ») : note ${p.note}${p.estime ? " estimée d'après le nom (V3X)" : ""}${p.ecart != null ? ` (+${p.ecart})` : ""}${p.manque.length ? `, mais il manque : ${p.manque.join(", ")}` : ""}. À télécharger à la main depuis Ma bibliothèque → Suivis.\n${p.titre}`);
    }
    if (!choisie) {
      s.etat = "surveille"; sortirDeFile(x.cle); plusTard();
      return;
    }
    // ---- téléchargement ----
    // V3X (28/11/2026) : limite du jour de V3X atteinte -> la même release sur un autre tracker coché, sinon l'œuvre attend demain
    let prise = choisie;
    if (choisie.tracker === "v3x" && (E.jour.v3x || 0) >= r.parJourV3x) {
      const alt = (choisie.jumeaux || []).find((j) => j.hash && j.tracker !== "v3x" && sel.has(j.tracker));
      if (alt) {
        prise = { ...choisie, hash: alt.hash, titre: alt.titre || choisie.titre, tracker: alt.tracker, seeders: alt.seeders ?? choisie.seeders, page: alt.page || null,
          jumeaux: [{ tracker: "v3x", hash: choisie.hash, titre: choisie.titre }, ...(choisie.jumeaux || []).filter((j) => j !== alt)] };
        log(`${nomSuivi(s)} : limite de ${r.parJourV3x} téléchargements automatiques V3X atteinte aujourd'hui, même release prise sur ${d.nomsTrackers[alt.tracker] || alt.tracker}.`);
      } else {
        const demain = new Date(); demain.setHours(24, 0, 0, 0);
        const i = dansFile(x.cle);
        if (i >= 0) E.file[i].apres = demain.getTime();
        s.resultat.message = `meilleure version sur V3X : limite de ${r.parJourV3x} téléchargements automatiques V3X atteinte aujourd'hui, réessai demain`;
        plusTard();
        return;
      }
    }
    const cible = cibleDe(s, prise.hash);
    if (s.dossier && s.type !== "tv" && !cible) { s.etat = "surveille"; s.resultat.message = `le dossier ${nomDossier(s.dossier)} n'est plus proposé par « + qBittorrent » (Réglages → Dossiers)`; sortirDeFile(x.cle); plusTard(); return; }
    const racine = cible ? racineDe(cible.local) : s.dossier;
    const libre = racine ? await espaceLibre(racine) : null;
    if (libre != null && libre - (prise.taille || 0) < r.espaceMin * 1e9) {
      reporter("espace", `espace libre insuffisant dans ${nomDossier(racine)} (${go(libre)} libres, ${go(prise.taille || 0)} à télécharger, minimum ${r.espaceMin} Go)`);
      return;
    }
    await ajouterVersion(s, prise, n, cible, { auto: true, sel });
    sortirDeFile(x.cle);
  }
  // dossier de qBittorrent pour ce suivi : film = le dossier du suivi ; série = le choix de « + qBittorrent » (rangement compris)
  const racineDe = (local) => sansBarre(config.dossierDe(local)?.windows || local);
  function cibleDe(s, hash) {
    const l = d.destinations(hash);
    if (s.type === "tv" || !s.dossier) return l[0] || null;
    return l.find((t) => racineDe(t.local) === sansBarre(s.dossier)) || null;
  }
  async function ajouterVersion(s, v, n, cible, { auto, sel }) {
    const h = String(v.hash).toLowerCase(), jumeaux = (v.jumeaux || []).map((j) => j.hash).filter(Boolean);
    let rep;
    try { rep = await d.ajouter(h, v.titre, cible?.qbit, jumeaux, { demarrer: true, origine: "Téléchargement automatique" }); }
    catch (e) {
      // YggReborn : lien de téléchargement pas encore connu (nouveauté trouvée par la surveillance) : liste de l'œuvre redemandée
      if (!/relance la recherche/.test(e.message) || !sel) throw e;
      await d.oeuvrePour(s.type, s.id, sel, { refaire: new Set([v.tracker]), memoire: false });
      rep = await d.ajouter(h, v.titre, cible?.qbit, jumeaux, { demarrer: true, origine: "Téléchargement automatique" });
    }
    const info = infosVersion(v, n);
    // notes : note de chaque ancien fichier avec le profil du suivi (lot D3) ; Remplacer s'en sert pour le sort de l'ancien fichier
    // (sous le seuil des réglages : supprimé définitivement si le nouveau fichier est vérifié, sinon corbeille)
    const anciens = n.fichiers.slice(0, 200);
    const notesA = Object.fromEntries(anciens.filter((c) => n.notes?.[c] != null).map((c) => [c, n.notes[c]]));
    s.dernier = { ...info, qh: rep?.hashQbit && rep.hashQbit !== info.hash ? rep.hashQbit : undefined, auto, ajoute: new Date().toISOString(), dossier: rep?.dossier || cible?.local || null, anciens, notes: notesA,
      ancienne: n.actuelle == null ? null : ent(n.actuelle), profil: s.profil, prog: 0, depuis: Date.now(), termine: null };
    s.etat = "attente"; s.dejaAuto = s.dejaAuto || auto; s.sortir = true; // quitte l'onglet Suivis, arrêté après le remplacement
    // Correctif du 28/11/2026 : une proposition ne reste que si elle bat la version qui arrive de l'écart réglé (avant : seule la
    // version choisie sortait de la liste, les autres restaient affichées avec leur écart sur l'ancien fichier, ex. After 3)
    s.proposees = (s.proposees || []).filter((p) => p.hash !== h && p.note >= info.note + R().ecart);
    if (auto) { nouveauJour(); E.jour.n++; if (info.tracker === "v3x") E.jour.v3x = (E.jour.v3x || 0) + 1; }
    log(`${nomSuivi(s)} : ${v.titre} (${info.tracker === "c411" ? "C411" : d.nomsTrackers[info.tracker] || info.tracker}, note ${info.note}${info.ecart != null ? `, +${info.ecart} sur ton fichier` : ""}) ajouté${auto ? " automatiquement" : ""} à qBittorrent${s.dernier.dossier ? `, dans ${s.dernier.dossier}` : ""}.`);
    if (auto) telegram(`LibraryScore : ${nomSuivi(s)} téléchargé automatiquement (profil « ${s.profil} ») : note ${info.note}${s.dernier.ancienne != null ? `, ton fichier ${s.dernier.ancienne}` : ", pas encore dans ce dossier"}. À confirmer dans Ma bibliothèque → Remplacements une fois terminé.\n${v.titre}`);
    plusTard();
  }
  function nouveauJour() { const j = jourLocal(); if (E.jour.j !== j) { E.jour = { j, n: 0, v3x: 0 }; if (E.report && E.report.jusqua <= Date.now()) E.report = null; } }
  function reporter(raison, texte) {
    const demain = new Date(); demain.setHours(24, 0, 0, 0);
    E.report = { raison, texte, jusqua: demain.getTime() };
    log(`${texte} : file d'attente reprise demain.`);
    plusTard();
  }

  // ---------- Téléchargements en cours : fin, remplacement, blocage ----------
  async function controler() {
    const l = Object.values(E.suivis).filter((s) => s.dernier && ["attente", "bloque"].includes(s.etat));
    if (!l.length || SANS_QBIT) return;
    let infos;
    try { infos = await d.qbit("torrents/info", { params: { hashes: l.map((s) => s.dernier.qh || s.dernier.hash).join("|") } }); } catch (e) { return; }
    const par = new Map((Array.isArray(infos) ? infos : []).map((t) => [String(t.hash).toLowerCase(), t]));
    const actifs = new Set(["downloading", "stalledDL", "metaDL", "forcedDL", "forcedMetaDL", "checkingDL"]);
    for (const s of l) {
      const D = s.dernier, t = par.get(D.qh || D.hash); // qh : vraie empreinte dans qBittorrent (27/11/2026)
      if (!t) {
        if (!D.termine) { D.retire = true; s.etat = "surveille"; delete s.sortir; s.resultat = { ...(s.resultat || {}), date: new Date().toISOString(), message: "téléchargement retiré de qBittorrent avant la fin" }; log(`${nomSuivi(s)} : téléchargement retiré de qBittorrent avant la fin.`); plusTard(); }
        else reprendreSiRemplace(s);
        continue;
      }
      const p = Number(t.progress) || 0;
      if (p >= 1) { if (!D.termine) { D.termine = new Date().toISOString(); D.prog = 1; plusTard(); } if (s.etat === "bloque") s.etat = "attente"; reprendreSiRemplace(s); continue; }
      if (s.etat === "bloque") { if (actifs.has(t.state)) { s.etat = "attente"; D.depuis = Date.now(); D.prog = p; plusTard(); } continue; } // repris à la main dans qBittorrent
      if (!actifs.has(t.state) || Math.abs(p - D.prog) > 0.0005) { D.prog = p; D.depuis = Date.now(); if (D.bloqueSansPause) D.bloqueSansPause = null; plusTard(); continue; } // avance, ou en file / à l'arrêt dans qBittorrent : pas compté
      if (Date.now() - D.depuis > BLOQUE && D.tracker === "v3x") {
        // V3X (28/11/2026) : jamais mis en pause (48 h de seed exigées par le site) : signalé seulement, une fois
        if (!D.bloqueSansPause) {
          D.bloqueSansPause = new Date().toISOString(); plusTard();
          log(`${nomSuivi(s)} : bloqué à ${Math.floor(p * 100)} % depuis plus de ${Math.round(BLOQUE / 3600000)} h ; torrent V3X laissé démarré (règle des 48 h de seed de V3X).`);
          telegram(`LibraryScore : ${nomSuivi(s)} bloqué à ${Math.floor(p * 100)} % (V3X : pas mis en pause, règle des 48 h de seed). À voir dans Ma bibliothèque → Suivis.\n${D.titre}`);
        }
        continue;
      }
      if (Date.now() - D.depuis > BLOQUE) {
        try { await arreterTorrent(D.qh || D.hash); } catch (e) { continue; }
        s.etat = "bloque"; D.bloque = new Date().toISOString(); plusTard();
        log(`${nomSuivi(s)} : bloqué à ${Math.floor(p * 100)} % depuis plus de ${Math.round(BLOQUE / 3600000)} h, mis en pause dans qBittorrent.`);
        telegram(`LibraryScore : ${nomSuivi(s)} bloqué à ${Math.floor(p * 100)} %, mis en pause. À voir dans Ma bibliothèque → Suivis.\n${D.titre}`);
      }
    }
  }
  // fini : le suivi reprend quand l'ancien fichier n'est plus à sa place (Remplacer), ou tout de suite s'il n'y en avait pas
  function reprendreSiRemplace(s) {
    const D = s.dernier;
    if (!D.termine && !D.retire) return;
    if ((D.anciens || []).some((c) => { try { return fs.existsSync(c); } catch (e) { return true; } })) return;
    D.remplace = new Date().toISOString();
    // 28/11/2026 : nouvelle version en place -> suivi arrêté (l'œuvre avait déjà quitté l'onglet Suivis)
    if (s.sortir) {
      sortirDeFile(s.cle); delete E.suivis[s.cle]; plusTard();
      log(`${nomSuivi(s)} : nouvelle version en place, suivi terminé.`);
      return;
    }
    // Correctif du 27/11/2026 : l'œuvre est renotée tout de suite (versions en mémoire, aucune requête aux trackers). Avant, la note
    // de l'ancien fichier (« ta version ») et les versions proposées contre elle restaient affichées jusqu'à la prochaine nouveauté.
    reNoter(s);
    log(`${nomSuivi(s)} : nouvelle version en place, suivi repris (comparé au nouveau fichier).`);
  }
  // Résultat et propositions effacés, œuvre remise en file en mode mémoire (pas de requête aux trackers)
  function reNoter(s) {
    s.proposees = [];
    s.resultat = null; // sinon la page afficherait « pas dans ce dossier » en attendant
    s.etat = "surveille";
    enFile(s.cle, { complete: false });
  }

  // ---------- Nouveautés des trackers (nouveautes.js) ----------
  d.nouveautes.ecouter(({ oeuvre, version }) => {
    for (const s of Object.values(E.suivis)) {
      if (s.type !== oeuvre.type || s.id !== oeuvre.id || s.etat !== "surveille") continue;
      if (s.type === "tv") { const sd = d.saisonsDe(version.titre); if (sd.episode || !(sd.saisons || []).includes(s.saison)) continue; }
      enFile(s.cle, { complete: false });
    }
  });

  // ---------- Corbeille des scripts (lot D3 : corbeille.js, chargé par server.js : taille relue toutes les heures, vidage chaque jour) ----------
  const corbeille = () => { try { return require("./corbeille.js").actuelle()?.etat() || null; } catch (e) { return null; } };

  // ---------- Minuterie ----------
  function dansPlage(r, m = new Date()) {
    if (r.quand !== "plage") return true;
    const a = minutesDe(r.debut), b = minutesDe(r.fin), x = m.getHours() * 60 + m.getMinutes();
    return a === b || (a < b ? x >= a && x < b : x >= a || x < b);
  }
  let dernierControle = 0;
  let pauseJusqua = 0, pauseTexte = null; // panne passagère : file en pause 15 min
  async function tic() {
    nouveauJour();
    if (Date.now() - dernierControle > 10 * MINUTE) { dernierControle = Date.now(); controler().catch(() => {}); }
    if (enCours || !E.file.length) return;
    const r = R();
    if (!r.actif) return;
    if (E.report && Date.now() < E.report.jusqua) return;
    if (Date.now() < pauseJusqua) return;
    if (E.report) { E.report = null; plusTard(); }
    if (E.jour.n >= r.parJour) { reporter("jour", `${r.parJour} téléchargements automatiques aujourd'hui (limite du jour)`); return; }
    const x = E.file.find((y) => y.force) || (dansPlage(r) ? E.file.find((y) => !(y.apres > Date.now())) : null); // apres : limite V3X du jour (28/11/2026)
    if (!x) return;
    if (d.rechercheEnCours() || (r.trackers.includes("c411") && d.scriptC411())) return; // la page Rechercher (ou un script) passe devant
    enCours = { cle: x.cle, etape: "début", debut: new Date().toISOString() };
    try { await traiter(x); pauseTexte = null; }
    catch (e) {
      const s = E.suivis[x.cle];
      // panne passagère (réseau, TMDB, qBittorrent, tracker) : toute la file attend 15 min, sans compter d'essai pour l'œuvre
      if (s && /fetch failed|injoignable|timeout|aborted|ECONN|ENOTFOUND|EAI_AGAIN|HTTP 5\d\d|HTTP 429/i.test(e.message)) {
        pauseJusqua = Date.now() + 15 * MINUTE;
        const t = `${e.message === "fetch failed" ? "TMDB, un tracker ou qBittorrent ne répond pas" : e.message}`;
        if (pauseTexte !== t) log(`${t} : file d'attente reprise dans 15 min.`);
        pauseTexte = t;
        s.resultat = { ...(s.resultat || {}), date: new Date().toISOString(), message: `en attente : ${t}` };
        plusTard();
        return;
      }
      if (e.code !== "occupe" && s) {
        s.essais = (s.essais || 0) + 1;
        s.resultat = { ...(s.resultat || {}), date: new Date().toISOString(), message: `erreur : ${e.message}` };
        if (s.essais >= ESSAIS) { sortirDeFile(x.cle); if (s.etat === "file") s.etat = "surveille"; log(`${nomSuivi(s)} : sorti de la file après ${ESSAIS} erreurs (${e.message}).`); }
        else { const i = dansFile(x.cle); if (i >= 0) { const y = E.file.splice(i, 1)[0]; y.force = false; E.file.push(y); } } // réessayée après les autres
        plusTard();
      }
    } finally { enCours = null; }
  }
  // file remise en ordre au démarrage : suivis en file sans entrée (fichier modifié à la main, arrêt pendant un traitement)
  for (const s of Object.values(E.suivis)) if (s.etat === "file" && dansFile(s.cle) < 0) E.file.push({ cle: s.cle, complete: !s.dejaAuto, ajoute: new Date().toISOString() });
  E.file = E.file.filter((x) => E.suivis[x.cle]);
  // rattrapage (27/11/2026) : suivis repris après un remplacement mais jamais renotés depuis (résultat plus ancien que le remplacement)
  for (const s of Object.values(E.suivis)) {
    const rem = Date.parse(s.dernier?.remplace || 0) || 0;
    if (s.etat === "surveille" && rem && s.resultat && !(Date.parse(s.resultat.date || 0) > rem)) reNoter(s);
  }
  // rattrapage (28/11/2026) : relevés d'avant le 27/11 (note de ton fichier fausse, ex. Les Visiteurs noté 38 au lieu de 94) renotés
  // une fois, en mode mémoire (aucune requête aux trackers) ; suivis en attente : propositions qui ne battent pas la version qui arrive
  const AVANT_CORRECTIF = Date.parse("2026-11-27T00:00:00Z");
  for (const s of Object.values(E.suivis)) {
    if (s.etat === "attente" && s.dernier && s.sortir === undefined) { s.sortir = true; plusTard(); } // 28/11 : déjà téléchargées avant
    if (s.sortir && s.dernier?.termine) reprendreSiRemplace(s); // déjà remplacée : suivi terminé
    if (s.etat === "surveille" && s.resultat?.date && Date.parse(s.resultat.date) < AVANT_CORRECTIF) reNoter(s);
    if (["attente", "bloque"].includes(s.etat) && s.dernier && (s.proposees || []).length) {
      const avant = s.proposees.length;
      s.proposees = s.proposees.filter((p) => p.hash !== s.dernier.hash && p.note >= (s.dernier.note || 0) + R().ecart);
      if (s.proposees.length !== avant) plusTard();
    }
  }

  // ---------- « + qBittorrent » de Rechercher sur une œuvre suivie (28/11/2026) ----------
  // o : { hash (tracker), qh (qBittorrent), titre, type, id, dossier (local, où le torrent est enregistré) }. Le suivi de ce dossier
  // (série : saison du nom) prend cette version comme téléchargement en cours, quitte l'onglet Suivis, et s'arrête après le
  // remplacement, comme une proposition choisie. Suivi déjà en téléchargement : rien ne change.
  function versionChoisie(o) {
    const type = o.type === "tv" ? "tv" : "movie", id = Number(o.id);
    const sd = type === "tv" ? d.saisonsDe(String(o.titre || "")) : null;
    if (type === "tv" && (!sd || sd.episode)) return null;
    const racine = o.dossier ? racineDe(o.dossier) : null;
    const l = Object.values(E.suivis).filter((s) => s.type === type && s.id === id && !["attente", "bloque"].includes(s.etat)
      && (type !== "tv" || (sd.saisons || []).includes(s.saison)) && (!s.dossier || !racine || sansBarre(s.dossier) === racine));
    for (const s of l) {
      const base = d.lireBase().parOeuvre.get(`${type}|${id}`) || [];
      const anciens = base.filter((e) => e.chemin && (type !== "tv" || Number(e.analyse?.saison) === s.saison) && (!s.dossier || config.dossierEntree(e)?.windows === sansBarre(s.dossier))).map((e) => e.chemin).slice(0, 200);
      const h = String(o.hash).toLowerCase(), qh = String(o.qh || o.hash).toLowerCase();
      sortirDeFile(s.cle);
      s.dernier = { hash: h, qh: qh !== h ? qh : undefined, titre: String(o.titre || h), tracker: o.tracker || null, note: null, taille: 0, seeders: -1, page: null, manque: [], ecart: null,
        auto: false, rechercher: true, ajoute: new Date().toISOString(), dossier: o.dossier || null, anciens, notes: {}, ancienne: s.resultat?.actuelle ?? null,
        profil: s.profil, prog: 0, depuis: Date.now(), termine: null };
      s.etat = "attente"; s.sortir = true; s.proposees = [];
      log(`${nomSuivi(s)} : ${s.dernier.titre} ajouté depuis Rechercher : l'œuvre quitte les suivis, suivi arrêté après le remplacement.`);
    }
    if (l.length) plusTard();
    return l.length;
  }

  // ---------- Annuler une nouvelle version (28/11/2026) : « Annuler la nouvelle version » de Ma bibliothèque → Remplacements ----------
  // Pour une version terminée moins bien notée que ton fichier (ou dont tu ne veux plus). Suivie ou ajoutée depuis Rechercher.
  //   - le torrent est retiré de qBittorrent AVEC son fichier ; les autres torrents qui partagent ce fichier (jumeaux des autres
  //     trackers) sont retirés SANS fichier (le fichier part avec le premier) ;
  //   - garde-fous : ton ancien fichier doit être encore là, et aucun fichier du torrent ne doit en être un de ta bibliothèque
  //     (autre que la nouvelle version) ; torrent sans dossier racine (pack posé à même le dossier) : refusé ;
  //   - les fichiers supprimés sont notés dans journaux/remplacements.json (« annule ») : Ma bibliothèque ne les montre plus,
  //     sans attendre la mise à jour de la base du NAS ;
  //   - œuvre suivie : la version est ignorée ensuite (plus jamais proposée ni téléchargée), le suivi reprend, renoté (mémoire).
  // Coût : deux à quelques requêtes à qBittorrent (liste des torrents, fichiers des torrents de même taille).
  const norm = (c) => String(c || "").replace(/\\/g, "/").replace(/\/+$/, "").normalize("NFC").toLowerCase();
  const localDe = (c) => { const l = config.versLocal(String(c || "").replace(/\\/g, "/")); return l ? String(l).replace(/\\/g, "/") : null; };
  async function annulerNouvelle(o) {
    if (SANS_QBIT) throw Object.assign(new Error("qBittorrent n'est pas configuré"), { code: 409 });
    const h = String(o.hash || "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(h)) throw Object.assign(new Error("empreinte du torrent attendue"), { code: 400 });
    const type = o.type === "tv" ? "tv" : "movie", id = Number(o.id), saison = type === "tv" ? Number(o.saison) : null;
    if (!(id > 0)) throw Object.assign(new Error("identifiant TMDB attendu"), { code: 400 });
    const tous = await d.qbit("torrents/info");
    const t = (Array.isArray(tous) ? tous : []).find((x) => String(x.hash).toLowerCase() === h || String(x.infohash_v1 || "").toLowerCase() === h);
    if (!t) throw Object.assign(new Error("ce torrent n'est plus dans qBittorrent : recharge la page"), { code: 404 });
    const sp = String(t.save_path || "").replace(/\\/g, "/");
    if (t.content_path && norm(t.content_path) === norm(sp)) throw Object.assign(new Error("torrent sans dossier racine : supprime-le toi-même dans qBittorrent"), { code: 409 });
    const fichiersDe = async (x) => {
      const l = await d.qbit("torrents/files", { params: { hash: x.hash } });
      return (Array.isArray(l) ? l : []).map((f) => localDe(`${String(x.save_path || "").replace(/\\/g, "/").replace(/\/+$/, "")}/${String(f.name).replace(/\\/g, "/")}`)).filter(Boolean);
    };
    const nouveaux = await fichiersDe(t);
    if (!nouveaux.length) throw Object.assign(new Error("fichiers du torrent hors des dossiers réglés : rien n'est supprimé"), { code: 409 });
    const setN = new Set(nouveaux.map(norm));
    // ton ancien fichier : un fichier de la même œuvre (même saison), même dossier, hors de la nouvelle version, encore sur le disque
    const dossierL = o.dossier ? sansBarre(String(o.dossier)) : null;
    const base = d.lireBase().parOeuvre.get(`${type}|${id}`) || [];
    const memeOeuvre = base.filter((e) => e.chemin && (type !== "tv" || Number(e.analyse?.saison) === saison) && (!dossierL || sansBarre(config.dossierEntree(e)?.windows || "") === dossierL));
    const anciens = memeOeuvre.filter((e) => !setN.has(norm(e.chemin)) && fs.existsSync(e.chemin));
    if (!anciens.length) throw Object.assign(new Error("ton ancien fichier n'est plus là : la nouvelle version est la seule, rien n'est supprimé"), { code: 409 });
    // un fichier du torrent qui est un autre fichier de ta bibliothèque (pas cette œuvre-ci, ou une autre saison) : refusé
    const autresBase = new Set();
    for (const l of d.lireBase().parOeuvre.values()) for (const e of l) if (e.chemin && !memeOeuvre.includes(e)) autresBase.add(norm(e.chemin));
    if (nouveaux.some((c) => autresBase.has(norm(c)))) throw Object.assign(new Error("ce torrent contient aussi des fichiers d'une autre œuvre de ta bibliothèque : supprime-le toi-même dans qBittorrent"), { code: 409 });
    // jumeaux : torrents de même taille (à 2 Mo près) qui contiennent un de ces fichiers
    const taille = Number(t.total_size || t.size || 0);
    const jumeaux = [];
    for (const x of tous) {
      if (x === t || Math.abs(Number(x.total_size || x.size || 0) - taille) > 2e6) continue;
      if ((await fichiersDe(x).catch(() => [])).some((c) => setN.has(norm(c)))) jumeaux.push(x);
    }
    // V3X (règle du staff) : jamais de retrait d'un torrent V3X avant ses 48 h de seed -> refusé, avec la date à partir de laquelle c'est possible
    try {
      const V3X = require(path.join(__dirname, "..", "regle-v3x.js"));
      for (const x of [t, ...jumeaux]) {
        if (V3X.resteSeed(x) > 0 && await V3X.estV3x(x, (hh) => d.qbit("torrents/trackers", { params: { hash: hh } }))) {
          throw Object.assign(new Error(`${x === t ? "cette version" : "un de ses jumeaux"} est ${V3X.texteAttente(x)} ; rien n'est supprimé`), { code: 409 });
        }
      }
    } catch (e) { if (e.code === 409) throw e; if (e.code !== "MODULE_NOT_FOUND") throw e; }
    if (jumeaux.length) await qbitPost(["torrents/delete"], jumeaux.map((x) => x.hash).join("|"), { deleteFiles: "false" });
    await supprimerTorrent(t.hash);
    // fichiers supprimés : notés pour que Ma bibliothèque ne les montre plus avant la prochaine mise à jour de la base
    try {
      const J = require(path.join(__dirname, "..", "journaux.js"));
      const date = new Date().toISOString();
      J.ecrireListe("remplacements.json", [...J.lireListe("remplacements.json"), ...nouveaux.map((c) => ({ date, supprime: c, efface: true, annule: true, nom: t.name, hash: h, taille }))], 5000);
    } catch (e) { log(`journal des remplacements non écrit (${e.message}).`); }
    // suivi de cette œuvre qui attendait cette version : version ignorée, suivi repris
    const s = Object.values(E.suivis).find((x) => x.dernier && [x.dernier.hash, x.dernier.qh].filter(Boolean).includes(String(t.hash).toLowerCase()))
      || Object.values(E.suivis).find((x) => x.dernier && [x.dernier.hash, x.dernier.qh].filter(Boolean).includes(h));
    const ign = [h, String(t.hash).toLowerCase(), ...jumeaux.map((x) => String(x.hash).toLowerCase())];
    if (s) {
      s.ignorees = [...new Set([...(s.ignorees || []), s.dernier.hash, ...ign])].slice(-200);
      s.dernier = null; delete s.sortir; // le suivi reprend et réapparaît
      reNoter(s);
    }
    log(`${s ? nomSuivi(s) : `« ${t.name} »`} : nouvelle version annulée (${t.name}, ${go(taille)}) : retirée de qBittorrent avec son fichier${jumeaux.length ? `, ${jumeaux.length} jumeau${jumeaux.length > 1 ? "x" : ""} retiré${jumeaux.length > 1 ? "s" : ""} aussi` : ""} ; ton fichier reste en place${s ? ", suivi repris" : ""}.`);
    plusTard();
    if (s) setTimeout(() => tic().catch(() => {}), 500);
    return { ok: true, jumeaux: jumeaux.length, suivi: !!s, fichiers: nouveaux.length };
  }
  const minuterie = setInterval(() => { tic().catch(() => {}); }, Math.min(60000, MINUTE)); minuterie.unref?.();
  setTimeout(() => { tic().catch(() => {}); }, Math.min(5000, MINUTE)).unref?.();

  // ---------- Actions de la page ----------
  async function action(o) {
    const s = o.cle ? E.suivis[String(o.cle)] : null;
    const exiger = () => { if (!s) throw Object.assign(new Error("suivi introuvable : recharge la page"), { code: 404 }); };
    switch (o.action) {
      case "suivre": { const r = suivre(o); setTimeout(() => tic().catch(() => {}), 500); return r; }
      case "arreter": exiger(); sortirDeFile(s.cle); delete E.suivis[s.cle]; log(`${nomSuivi(s)} : suivi arrêté.`); plusTard(); return { ok: true };
      case "profil": exiger(); return suivre({ type: s.type, id: s.id, saison: s.saison, dossier: s.dossier, profil: o.profil, titre: s.titre, annee: s.annee });
      case "traiter": exiger(); if (["attente", "bloque"].includes(s.etat)) throw Object.assign(new Error("un téléchargement de ce suivi est en cours"), { code: 409 });
        enFile(s.cle, { complete: !s.dejaAuto, devant: true, force: true }); setTimeout(() => tic().catch(() => {}), 500); return { ok: true };
      case "ignorer": { exiger(); const h = String(o.hash || "").toLowerCase(); s.ignorees = [...new Set([...(s.ignorees || []), h])].slice(-200); s.proposees = (s.proposees || []).filter((p) => p.hash !== h); plusTard(); return { ok: true }; }
      case "telecharger": {
        exiger(); const h = String(o.hash || "").toLowerCase();
        if (["attente", "bloque"].includes(s.etat)) throw Object.assign(new Error("un téléchargement de ce suivi est déjà en cours"), { code: 409 });
        const p = (s.proposees || []).find((x) => x.hash === h);
        if (!p) throw Object.assign(new Error("version plus proposée : recharge la page"), { code: 409 });
        const cible = cibleDe(s, h);
        if (s.type !== "tv" && s.dossier && !cibleDe(s, h)) throw Object.assign(new Error(`le dossier ${nomDossier(s.dossier)} n'est plus proposé par « + qBittorrent »`), { code: 409 });
        const base = d.lireBase().parOeuvre.get(`${s.type}|${s.id}`) || [];
        const anciens = base.filter((e) => e.chemin && (s.type !== "tv" || Number(e.analyse?.saison) === s.saison) && (!s.dossier || config.dossierEntree(e)?.windows === sansBarre(s.dossier))).map((e) => e.chemin);
        await ajouterVersion(s, { hash: h, titre: p.titre, tracker: p.tracker, taille: p.taille, seeders: p.seeders, page: p.page, j: { globale: p.note, crit: p.manque.map((lib) => ({ ok: false, lib })) } },
          { actuelle: s.resultat?.actuelle ?? null, fichiers: anciens }, cible, { auto: false, sel: selection(R()) });
        return { ok: true };
      }
      case "annulerNouvelle": return annulerNouvelle(o); // suivie ou non (ajout depuis Rechercher)
      case "reprendre": exiger(); if (s.etat !== "bloque") throw Object.assign(new Error("ce téléchargement n'est pas bloqué"), { code: 409 });
        await reprendreTorrent(s.dernier.qh || s.dernier.hash); s.etat = "attente"; s.dernier.depuis = Date.now(); s.dernier.bloque = null; log(`${nomSuivi(s)} : téléchargement repris.`); plusTard(); return { ok: true };
      case "autre": case "supprimer": {
        exiger(); if (!s.dernier || !["attente", "bloque"].includes(s.etat)) throw Object.assign(new Error("aucun téléchargement en cours pour ce suivi"), { code: 409 });
        if (s.dernier.termine) throw Object.assign(new Error("ce téléchargement est terminé : utilise Remplacer dans Ma bibliothèque"), { code: 409 });
        await supprimerTorrent(s.dernier.qh || s.dernier.hash);
        s.ignorees = [...new Set([...(s.ignorees || []), s.dernier.hash])].slice(-200);
        log(`${nomSuivi(s)} : téléchargement supprimé (${s.dernier.titre})${o.action === "autre" ? ", autre version cherchée" : ""}.`);
        s.dernier = null; s.etat = "surveille"; delete s.sortir;
        if (o.action === "autre") { enFile(s.cle, { complete: false, devant: true }); setTimeout(() => tic().catch(() => {}), 500); }
        plusTard(); return { ok: true };
      }
      default: throw Object.assign(new Error("action inconnue"), { code: 400 });
    }
  }

  // ---------- État pour les pages ----------
  function etat() {
    nouveauJour();
    const r = R();
    return { reglage: r, sansQbit: SANS_QBIT, profils: listeProfils(), dossiers: dossiers().map(({ qbit, ...x }) => x),
      suivis: Object.values(E.suivis), file: E.file.map((x) => x.cle), jour: { n: E.jour.n, max: r.parJour, v3x: E.jour.v3x || 0, maxV3x: r.parJourV3x }, report: E.report && Date.now() < E.report.jusqua ? E.report : null,
      enCours, dansPlage: dansPlage(r), corbeille: corbeille()?.octets ?? null, vidage: corbeille(), remplacement: config.reglageRemplacement(), telegramCle: !!(config.secrets().telegramJeton && config.secrets().telegramChat),
      trackers: Object.fromEntries(Object.entries(d.etatTrackers()).map(([k, v]) => [k, { nom: v.nom, cle: !!v.cle }])) };
  }
  async function etatAvecEspace() {
    const e = etat(), esp = {};
    for (const x of e.dossiers) esp[x.cle] = await espaceLibre(x.cle);
    return { ...e, espace: esp };
  }

  function route(req, res, p, url, envoyer, lireCorps) {
    if (!p.startsWith("/api/suivis")) return false;
    const repondre = (fn) => lireCorps(req).then((t) => fn(JSON.parse(t || "{}"))).then((r) => envoyer(res, 200, r)).catch((e) => envoyer(res, Number.isInteger(e.code) ? e.code : 500, { erreur: e.message }));
    if (req.method === "GET" && p === "/api/suivis") { etatAvecEspace().then((r) => envoyer(res, 200, r)).catch((e) => envoyer(res, 500, { erreur: e.message })); return true; }
    if (req.method === "POST" && p === "/api/suivis/reglage") { repondre((o) => changerReglage(o)); return true; }
    if (req.method === "POST" && p === "/api/suivis/action") { repondre((o) => action(o)); return true; }
    if (req.method === "POST" && p === "/api/suivis/essai-telegram") { repondre(() => telegram("LibraryScore : message d'essai du téléchargement automatique.", { essai: true }).then(() => ({ ok: true }))); return true; }
    return false;
  }

  return { route, etat, suivre, action, tic, versionChoisie, arreter: () => clearInterval(minuterie), enregistrer };
}

module.exports = { creer };
