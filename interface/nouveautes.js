// nouveautes.js — surveillance des nouveautés des trackers (lot vitesse C, 24/11/2026 ; méthode de Radarr, suggérée par le staff
// de YggReborn). Chargé par recherche-c411.js.
//
// Toutes les 30 min (réglage : 30, 45 ou 60), UNE requête par tracker : la liste Torznab des derniers uploads (t=search sans titre,
// catégories films et séries lues une fois par jour dans t=caps). Pages suivantes seulement pour rattraper un trou (interface
// arrêtée, tracker en pause après un 429…), 10 pages au plus ; la première visite ne lit que la première page (l'avenir seulement).
// Un tracker qui ne renvoie rien sans titre cherché est réessayé avec t=movie puis t=tvsearch (2 requêtes), sinon toutes les 6 h.
//
// Catalogue (nouveautes.json, jamais partagé : chaque installation le construit avec ses propres clés) : nom, taille, empreinte,
// date, tracker, numéro de fiche ; SANS lien de téléchargement ni passkey. Gardé 30 jours (fenêtre glissante, choix du 24/11).
//
// Rattachement à une œuvre, seulement quand c'est sûr :
//   - identifiant TMDB donné par le tracker (TR4KER, V3X, C411 s'il le donne) : il fait foi ;
//   - sinon, le nom : les mots avant l'année (film) ou avant la saison (série) sont ceux du titre français ou original de l'œuvre
//     (l'autre titre et quelques mots d'édition, « version longue », « director's cut »…, sont admis en plus), ou le même titre
//     collé (LOdyssee) ; film : année à un an près, obligatoire ; série : saison, épisode ou intégrale dans le nom ;
//     plusieurs œuvres possibles : rien n'est rattaché.
//   Œuvres suivies : celles de ta bibliothèque (base du NAS) et celles déjà cherchées dans Rechercher (mémoire des versions).
//   Une nouveauté qui ne correspond à rien reste dans le catalogue ; elle est rattachée plus tard si l'œuvre arrive sur le NAS ou
//   est cherchée (dans les 30 jours).
// Nouveauté rattachée : ajoutée à la mémoire des versions (lot B) de son œuvre et de son tracker, marquée « nouveau » (pastille de
// Rechercher pendant 7 jours) ; œuvre jamais cherchée : relevé « partiel », complété à la première recherche. Sa fiche (MediaInfo)
// est lue en arrière-plan, derrière celles demandées par la page (300 par jour et par tracker au plus) ; pas pour un épisode seul,
// ni pour une release de YggReborn / TR4KER identique à une version de C411 (même taille, même résolution : c'est sa fiche qui sert).
// Couverture : tant que la surveillance d'un tracker tourne sans trou depuis le relevé d'une œuvre, ce relevé est à jour pour ses
// nouvelles versions : Rechercher ne le redemande qu'au bout de 7 jours au lieu de 24 h (choix du 24/11 ; « Actualiser » force).
// Le téléchargement semi-automatique (lot suivant) s'y branchera : ecouter(fn) est appelé pour chaque nouveauté rattachée.
//
// Coût : 24 à 48 requêtes par jour et par tracker (sous les limites de chacun, dans la même file que Rechercher) ; quelques
// centaines d'octets par nouveauté sur le disque, gardées 30 jours ; quelques millisecondes de calcul par visite.

const fs = require("fs");
const path = require("path");

const JOUR = 24 * 3600 * 1000;
const GARDER = 30 * JOUR;                 // catalogue : fenêtre glissante de 30 jours
const MAX_ITEMS = 200000;
const PAGES_MAX = Number(process.env.NOUVEAUTES_PAGES || 10);   // rattrapage d'un trou : 10 pages au plus par visite
const RYTHMES = [30, 45, 60];             // minutes entre deux visites d'un tracker
const FICHES_PAR_JOUR = 300;              // fiches demandées par la surveillance, par tracker et par jour
const SANS_LISTE = 6 * 3600 * 1000;       // tracker qui ne donne pas la liste des derniers uploads : réessayé toutes les 6 h
const VALIDITE_COUVERT = 7 * JOUR;        // relevé couvert par la surveillance : redemandé au bout de 7 jours (sinon 24 h)
const NOUVEAU = 7 * JOUR;                 // pastille « nouveau » de Rechercher
const TOUS = ["c411", "ygg", "tr4ker", "v3x"]; // V3X : 28/11/2026
// essais sur un banc : durée d'une « minute » de la surveillance (rythme, échéances) et délai avant la première visite
const MINUTE = Number(process.env.NOUVEAUTES_MINUTE || 60000);
const DEPART = Number(process.env.NOUVEAUTES_DEPART || 2 * 60000);
const MOTS_VIDES = new Set(["the", "le", "la", "les", "l", "des", "de", "du", "d", "of", "and", "et", "a", "an", "un", "une"]);
// mots d'édition admis en plus du titre (Ygg : « Avatar (Version longue) 2009 »)
const MOTS_EDITION = new Set(["version", "longue", "director", "directors", "s", "cut", "extended", "edition", "remastered", "remasterise", "remasterisee",
  "uncut", "theatrical", "imax", "collector", "collectors", "ultimate", "special", "speciale", "final", "unrated", "criterion", "restauree", "restaure",
  "restored", "open", "matte", "hybrid", "despecialized", "integrale", "cinema", "originale", "francaise"]);
const sansAccent = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const mots = (x) => sansAccent(x).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const utiles = (l) => l.filter((w) => !MOTS_VIDES.has(w));
const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
const heure = (iso) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

// creer({ base, journal, trackers, memoire, fiches, oeuvresBase, tmdb, reglage, enregistrerReglage, outils })
//   trackers : { id: { nom, parPage, disponible(), occupe() -> texte|null, pause() -> bool, caps() -> xml, page(params, n) -> [versions],
//                      fiches() -> bool (fiches lisibles) } }
//   memoire  : { c411: mémoire des versions C411 (MC), autres: celle de YggReborn / TR4KER (MA) }
//   fiches   : (tracker, [{ hash, vo, ref, nom }]) -> nombre de fiches ajoutées en fin de file
//   oeuvresBase : () -> { cle (mtime de la base), oeuvres: Map "movie|123" -> { titres, annee } }
//   outils   : { saisonsDe, estPack, lireTitre }
function creer({ base, journal = () => {}, trackers, memoire, fiches, oeuvresBase, tmdb, reglage, outils }) {
  const FICHIER = path.join(base, "nouveautes.json");
  const lu = lireJson(FICHIER, {});
  const etat = {
    trackers: lu.trackers && typeof lu.trackers === "object" ? lu.trackers : {},
    oeuvres: lu.oeuvres && typeof lu.oeuvres === "object" ? lu.oeuvres : {},   // titres des œuvres cherchées : "movie|123" -> { t, a, vo, d }
    items: lu.items && typeof lu.items === "object" ? lu.items : {},
  };
  const S = (tr) => (etat.trackers[tr] ||= {});

  // ---------- écriture (5 s après le dernier changement, et à l'arrêt de l'interface) ----------
  let minuteur = null, sale = false;
  function enregistrer() {
    clearTimeout(minuteur); minuteur = null;
    if (!sale) return;
    sale = false;
    try { fs.writeFileSync(FICHIER + ".tmp", JSON.stringify({ version: 1, ...etat }), "utf8"); fs.renameSync(FICHIER + ".tmp", FICHIER); }
    catch (e) { journal(`Nouveautés : catalogue non enregistré (${e.message})`); }
  }
  const plusTard = () => { sale = true; if (!minuteur) { minuteur = setTimeout(enregistrer, 5000); minuteur.unref?.(); } };
  process.on("exit", enregistrer);

  function purger() {
    const limite = Date.now() - GARDER;
    let n = 0;
    for (const [k, x] of Object.entries(etat.items)) if (!(Date.parse(x.v) > limite)) { delete etat.items[k]; n++; }
    const cles = Object.keys(etat.items);
    if (cles.length > MAX_ITEMS) for (const k of cles.sort((a, b) => Date.parse(etat.items[a].v) - Date.parse(etat.items[b].v)).slice(0, cles.length - MAX_ITEMS)) { delete etat.items[k]; n++; }
    for (const [k, o] of Object.entries(etat.oeuvres)) if (o.erreur && Date.now() - Date.parse(o.d) > 7 * JOUR) { delete etat.oeuvres[k]; n++; }
    if (n) plusTard();
  }
  purger();

  // ---------- Réglage ----------
  // reglages.json -> « surveillance » : { actif, minutes, trackers } ; par défaut activée, toutes les 30 min, les trois trackers
  const R = () => {
    const r = reglage() || {};
    return { actif: r.actif !== false, minutes: RYTHMES.includes(Number(r.minutes)) ? Number(r.minutes) : 30,
      trackers: Array.isArray(r.trackers) ? r.trackers.filter((t) => TOUS.includes(t)) : TOUS.slice() };
  };
  const suivi = (tr) => { const r = R(); return r.actif && r.trackers.includes(tr) && !!trackers[tr]; };

  // ---------- Œuvres suivies et leurs titres ----------
  // Bibliothèque (base du NAS : titre, titre original, année) + œuvres déjà cherchées (clés de la mémoire des versions ; titres
  // donnés par Rechercher au moment de la recherche, sinon demandés une fois à TMDB, en arrière-plan).
  function cherchees() {
    const s = new Set();
    for (const k of memoire.c411.cles()) if (/^(movie|tv)\|\d+$/.test(k)) s.add(k);
    for (const k of memoire.autres.cles()) { const m = k.match(/^[a-z0-9]+\|((movie|tv)\|\d+)$/); if (m) s.add(m[1]); }
    return s;
  }
  let index = { sig: "", oeuvres: new Map(), parMot: new Map(), parColle: new Map() };
  let versionOeuvres = 0;
  // (signature : base du NAS, nombre d'œuvres dans la mémoire des versions, titres appris ; l'index n'est refait que si elle change)
  function construire() {
    const b = oeuvresBase();
    const sig = `${b.cle}|${memoire.c411.taille()}|${memoire.autres.taille()}|${versionOeuvres}`;
    if (sig === index.sig) return index;
    const ch = cherchees();
    const oeuvres = new Map();
    const ajouter = (cle, titres, annee, vo, biblio) => {
      const [type, id] = cle.split("|");
      const t = [...new Set((titres || []).filter(Boolean))];
      const o = oeuvres.get(cle) || { cle, type, id: Number(id), titres: [], annee: null, vo: null, biblio: false, cherchee: false };
      o.titres = [...new Set([...o.titres, ...t])]; o.annee = o.annee || Number(annee) || null; o.vo = o.vo || vo || null;
      if (biblio) o.biblio = true; else o.cherchee = true;
      oeuvres.set(cle, o);
    };
    for (const [cle, x] of b.oeuvres) ajouter(cle, x.titres, x.annee, x.vo, true);
    for (const cle of ch) { const x = etat.oeuvres[cle]; ajouter(cle, x?.t || [], x?.a, x?.vo, false); }
    // parMot : premier mot utile de chaque titre -> œuvres (tous les mots d'un titre doivent être dans le nom : son premier aussi)
    const parMot = new Map(), parColle = new Map();
    for (const o of oeuvres.values()) {
      o.formes = o.titres.map((t) => { const m = mots(t); return { u: utiles(m), c: m.join("") }; }).filter((f) => f.u.length || f.c);
      o.tous = new Set(o.formes.flatMap((f) => f.u));
      for (const f of o.formes) {
        if (f.u.length) { const w = f.u[0]; if (!parMot.has(w)) parMot.set(w, new Set()); parMot.get(w).add(o); }
        if (f.c.length >= 3) { if (!parColle.has(f.c)) parColle.set(f.c, new Set()); parColle.get(f.c).add(o); }
      }
    }
    index = { sig, oeuvres, parMot, parColle };
    remplirTitres(ch);
    return index;
  }
  // Titres des œuvres cherchées que la surveillance ne connaît pas encore (cherchées avant ce lot) : une requête TMDB chacune,
  // une toutes les 0,3 s, une seule fois (œuvre introuvable : réessayée au bout de 7 jours).
  let remplissage = false;
  async function remplirTitres(ch) {
    if (remplissage) return;
    const manque = [...ch].filter((k) => !etat.oeuvres[k] && !oeuvresBase().oeuvres.has(k));
    if (!manque.length) return;
    remplissage = true;
    let echecs = 0;
    try {
      for (const k of manque) {
        const [type, id] = k.split("|");
        try {
          const d = await tmdb(`/${type}/${id}`, { language: "fr-FR" });
          etat.oeuvres[k] = { t: [d.title || d.name, d.original_title || d.original_name].filter(Boolean), a: Number(String(d.release_date || d.first_air_date || "").slice(0, 4)) || null,
            vo: d.original_language || null, d: new Date().toISOString() };
          echecs = 0;
        } catch (e) {
          if (/HTTP 404/.test(e.message)) etat.oeuvres[k] = { t: [], erreur: true, d: new Date().toISOString() };
          else if (++echecs >= 5) { journal(`Nouveautés : TMDB ne répond pas (${e.message}) ; titres des œuvres cherchées complétés plus tard.`); break; }
        }
        plusTard();
        await new Promise((r) => setTimeout(r, 300));
      }
    } finally { remplissage = false; versionOeuvres++; rattacherCatalogue(); }
  }
  // Rechercher donne les titres de chaque œuvre cherchée (titres français et original de TMDB, année, langue originale)
  function connaitre(type, id, { titres = [], annee = null, vo = null } = {}) {
    const k = `${type === "tv" ? "tv" : "movie"}|${Number(id)}`, t = [...new Set(titres.filter(Boolean))];
    const avant = etat.oeuvres[k];
    if (avant && !avant.erreur && t.every((x) => avant.t.includes(x)) && (avant.a || null) === (Number(annee) || null) && (avant.vo || null) === (vo || null)) return;
    etat.oeuvres[k] = { t: [...new Set([...(avant?.erreur ? [] : avant?.t || []), ...t])], a: Number(annee) || avant?.a || null, vo: vo || avant?.vo || null, d: new Date().toISOString() };
    versionOeuvres++; plusTard();
  }

  // ---------- Lecture d'un nom de release ----------
  // -> { titre: mots avant l'année ou la saison, annee (juste après le titre), saison (S01, S01E02, 1x02, Saison 2…),
  //      integrale (INTEGRALE, COMPLETE : intégrale d'une série, ou disque complet d'un film « COMPLETE.UHD.BLURAY »), episode }
  function analyser(nom) {
    const m = mots(nom);
    const iAn = m.findIndex((w, i) => i > 0 && /^(19|20)\d{2}$/.test(w));
    const iS = m.findIndex((w, i) => i > 0 && (/^s\d{1,2}(e\d{1,3})?$/.test(w) || /^\d{1,2}x\d{2}$/.test(w) || /^e\d{1,3}$/.test(w)
      || ((w === "saison" || w === "season") && /^\d{1,2}$/.test(m[i + 1] || ""))));
    const iI = m.findIndex((w, i) => i > 0 && /^(integrale|integral|complete)$/.test(w));
    const fins = [iAn, iS, iI].filter((i) => i > 0);
    const fin = fins.length ? Math.min(...fins) : m.length;
    const sd = outils.saisonsDe(nom);
    return { titre: m.slice(0, fin), annee: iAn > 0 && (iS < 0 || iAn < iS) ? Number(m[iAn]) : null, saison: iS > 0, integrale: iI > 0, episode: !!sd.episode };
  }
  // analyse d'une nouveauté du catalogue (pas gardée : environ 0,2 s pour relire 60 000 noms, contre 30 Mo de mémoire vive)
  const analyse = (x) => { const a = analyser(x.t); a.u = utiles(a.titre); a.c = a.titre.join(""); return a; };
  const typeDe = (x) => {
    const c = x.cats || [];
    if (c.some((n) => n >= 5000 && n < 6000)) return "tv";
    if (c.some((n) => n >= 2000 && n < 3000)) return "movie";
    return null;
  };
  // Œuvre de cette nouveauté (clé « movie|123 »), ou null
  function rattacher(x, I = construire()) {
    const a = analyse(x);
    const ty = x.ty || (a.saison ? "tv" : "movie");
    if (ty === "movie" && outils.estPack(x.t)) return null; // packs de films : rangés par saga dans Rechercher (C411 seulement)
    if (x.tm) { const k = `${ty}|${x.tm}`; return I.oeuvres.has(k) ? k : null; } // identifiant du tracker : il fait foi
    if (!a.titre.length) return null;
    if (ty === "movie" && (a.saison || !a.annee)) return null;
    if (ty === "tv" && !a.saison && !a.integrale) return null;
    const u = a.u, c = a.c;
    const candidats = new Set([...(I.parColle.get(c) || [])]);
    for (const w of new Set(u)) for (const o of I.parMot.get(w) || []) candidats.add(o);
    const bons = [...candidats].filter((o) => {
      if (o.type !== ty) return false;
      if (ty === "movie" && !(o.annee && Math.abs(o.annee - a.annee) <= 1)) return false;
      if (ty === "tv" && a.annee && o.annee && Math.abs(o.annee - a.annee) > 1) return false;
      return o.formes.some((f) => (f.c.length >= 3 && f.c === c)
        || (f.u.length && f.u.every((w) => u.includes(w)) && u.every((w) => o.tous.has(w) || MOTS_EDITION.has(w))));
    });
    return bons.length === 1 ? bons[0].cle : null;
  }

  // ---------- Une nouveauté rattachée : mémoire des versions, fiche, écouteurs ----------
  const ecouteurs = [];
  const proches = (a, b) => Math.abs(a.taille - b.taille) <= Math.max(1e6, a.taille * 0.0005) && (outils.lireTitre(a.titre).res || 0) === (outils.lireTitre(b.titre).res || 0);
  function compterFiches(tr, n) {
    const s = S(tr), j = new Date().toISOString().slice(0, 10);
    if (s.fiches?.j !== j) s.fiches = { j, n: 0 };
    s.fiches.n += n;
  }
  function fichesRestantes(tr) { const s = S(tr), j = new Date().toISOString().slice(0, 10); return FICHES_PAR_JOUR - (s.fiches?.j === j ? s.fiches.n : 0); }
  function ranger(x, cle) {
    const [type, id] = cle.split("|");
    const v = { titre: x.t, taille: x.s, seeders: x.se ?? -1, hash: x.h || null, page: x.p || null, nouveau: x.v };
    if (x.tr !== "c411") { v.ref = x.r || null; v.lien = x.l || null; }
    if (x.dg) v.danger = true; if (x.dl != null) v.dl = x.dl; if (x.ul != null) v.ul = x.ul; // V3X (28/11/2026)
    const M = x.tr === "c411" ? memoire.c411 : memoire.autres, k = x.tr === "c411" ? cle : `${x.tr}|${cle}`;
    const e = M.lire(k);
    if (e?.liste?.some((y) => (v.hash && String(y.hash || "").toLowerCase() === v.hash) || (!v.hash && y.titre === v.titre))) return false; // déjà relevée
    M.ecrire(k, e ? { ...e, liste: [...e.liste, v] }
      : x.tr === "c411" ? { date: x.v, partiel: true, source: "surveillance des nouveautés", liste: [v] } : { date: x.v, partiel: true, requetes: [], liste: [v] });
    // fiche : derrière celles de la page ; pas d'épisode seul ; pas la release d'un autre tracker identique à une version de C411
    const o = index.oeuvres.get(cle);
    const jumeauC411 = x.tr !== "c411" && (memoire.c411.lire(cle)?.liste || []).some((y) => y.taille > 0 && proches({ titre: x.t, taille: x.s }, y));
    if (v.hash && !analyser(x.t).episode && !jumeauC411 && fichesRestantes(x.tr) > 0) {
      const n = fiches(x.tr, [{ hash: v.hash, vo: o?.vo || null, ref: v.ref || null, nom: x.t }]);
      if (n) compterFiches(x.tr, n);
    }
    for (const f of ecouteurs) { try { f({ tracker: x.tr, oeuvre: { type, id: Number(id) }, version: { ...v, lien: undefined } }); } catch (e) { /* écouteur en erreur : ignoré */ } }
    return true;
  }
  // Nouveautés pas encore rattachées (œuvre arrivée sur le NAS, ou cherchée depuis) : nouvel essai quand les œuvres suivies changent
  // Seules les œuvres nouvelles (ou aux titres changés) depuis le passage précédent sont essayées : une nouveauté n'est vérifiée en
  // entier que si son nom contient le premier mot d'un de leurs titres (ou leur titre collé, ou leur identifiant TMDB).
  let sigRattache = "", vues = new Set();
  const empreinte = (o) => `${o.cle}|${o.annee}|${o.titres.join("|")}`;
  function rattacherCatalogue() {
    const I = construire();
    if (I.sig === sigRattache) return 0;
    sigRattache = I.sig;
    const nouvelles = [...I.oeuvres.values()].filter((o) => !vues.has(empreinte(o)));
    vues = new Set([...I.oeuvres.values()].map(empreinte));
    if (!nouvelles.length) return 0;
    const premiers = new Set(nouvelles.flatMap((o) => o.formes.map((f) => f.u[0]).filter(Boolean)));
    const colles = new Set(nouvelles.flatMap((o) => o.formes.map((f) => f.c).filter((c) => c.length >= 3)));
    const cles = new Set(nouvelles.map((o) => o.cle));
    let n = 0;
    for (const x of Object.values(etat.items)) {
      if (x.o) continue;
      if (x.tm) { if (!cles.has(`movie|${x.tm}`) && !cles.has(`tv|${x.tm}`)) continue; }
      else { const a = analyse(x); if (!colles.has(a.c) && !a.u.some((w) => premiers.has(w))) continue; }
      const k = rattacher(x, I);
      if (!k) continue;
      x.o = k;
      if (ranger(x, k)) n++;
    }
    sigRattache = construire().sig; // les relevés « partiels » ajoutés ci-dessus changent la signature : pas de nouveau passage pour eux
    if (n) { plusTard(); journal(`Nouveautés : ${n} nouveauté${n > 1 ? "s" : ""} du catalogue rattachée${n > 1 ? "s" : ""} à tes œuvres.`); }
    return n;
  }

  // ---------- Catégories Torznab (films 2000-2999, séries 5000-5999), relues une fois par jour ----------
  async function categories(tr) {
    const s = S(tr);
    if (s.cats?.length && Date.now() - Date.parse(s.catsLe) < JOUR) return s.cats;
    let ids = [];
    try {
      const xml = await trackers[tr].caps();
      const bloc = (xml.match(/<categories>[\s\S]*?<\/categories>/i) || [xml])[0];
      ids = [...new Set([...bloc.matchAll(/<(?:category|subcat)\b[^>]*\bid="(\d+)"/gi)].map((m) => Number(m[1])))].filter((n) => (n >= 2000 && n < 3000) || (n >= 5000 && n < 6000)).sort((a, b) => a - b);
    } catch (e) { if (s.cats?.length) return s.cats; }
    s.cats = ids.length ? ids : [2000, 5000];
    s.catsLe = new Date().toISOString();
    return s.cats;
  }

  // ---------- Une visite d'un tracker ----------
  const enCours = new Set();
  const cleItem = (tr, x) => `${tr}|${x.hash || x.ref || x.titre}`;
  async function visiter(tr) {
    if (enCours.has(tr)) return;
    enCours.add(tr);
    const s = S(tr), T = trackers[tr], debut = new Date().toISOString();
    s.derniere = debut;
    plusTard();
    try {
      const cats = await categories(tr);
      const films = cats.filter((n) => n < 3000), series = cats.filter((n) => n >= 5000);
      const essais = s.mode === "separe" ? [["separe"]] : [["search"], ["separe"]];
      let lus = null, mode = null;
      for (const [m] of essais) {
        const listes = m === "search" ? [{ t: "search", cat: cats.join(",") }] : [{ t: "movie", cat: films.join(",") }, { t: "tvsearch", cat: series.join(",") }].filter((p) => p.cat);
        const r = { nouveaux: [], connus: 0, recu: 0, trou: false, plusVieille: null, pages: 0 };
        for (const params of listes) {
          for (let n = 0; n < PAGES_MAX; n++) {
            const page = await T.page(params, n);
            r.pages++;
            r.recu += page.length;
            let connus = 0;
            for (const v of page) {
              if (v.cats?.length && !v.cats.some((c) => (c >= 2000 && c < 3000) || (c >= 5000 && c < 6000))) continue; // autre catégorie
              if (etat.items[cleItem(tr, v)] || r.nouveaux.some((x) => cleItem(tr, x) === cleItem(tr, v))) { connus++; continue; }
              r.nouveaux.push(v);
            }
            r.connus += connus;
            const dates = page.map((v) => Date.parse(v.date)).filter(Boolean);
            if (dates.length) r.plusVieille = Math.min(r.plusVieille ?? Infinity, ...dates);
            if (!s.ok || connus > 0 || page.length < T.parPage) break;   // 1re visite : la 1re page seulement ; sinon jusqu'aux déjà vues
            if (n === PAGES_MAX - 1) r.trou = true;
          }
        }
        if (r.recu > 0) { lus = r; mode = m; break; }
      }
      const maintenant = new Date().toISOString();
      if (!lus) {
        // rien reçu sans titre cherché, ni avec t=movie / t=tvsearch
        if (!s.sansListe) journal(`Nouveautés : ${T.nom} ne renvoie aucune version sans titre cherché ; surveillance de ce tracker réessayée toutes les 6 h.`);
        s.sansListe = maintenant; s.erreur = null; s.couvertDepuis = null;
        return;
      }
      s.sansListe = null; s.mode = mode;
      // enregistrées seulement quand toute la visite a réussi (sinon la suivante relit les mêmes pages : pas de trou caché)
      let rattachees = 0;
      for (const v of lus.nouveaux.reverse()) { // les plus anciennes d'abord
        const x = { tr, t: v.titre, s: v.taille || 0, h: v.hash || null, r: v.ref || null, p: v.page || null, d: v.date || null, v: maintenant,
          se: v.seeders ?? -1, ty: typeDe(v) || null, tm: v.tmdb || null,
          ...(v.danger ? { dg: true } : {}), ...(v.dl != null ? { dl: v.dl } : {}), ...(v.ul != null ? { ul: v.ul } : {}) }; // V3X (28/11/2026)
        if (tr === "ygg" && v.lien) x.l = v.lien; // gardé seulement dans la mémoire des versions (sans passkey), pas dans le catalogue
        const k = rattacher(x);
        if (k) { x.o = k; if (ranger(x, k)) rattachees++; }
        delete x.l; delete x.se;
        etat.items[cleItem(tr, v)] = x;
      }
      if (!s.ok || lus.trou || !s.couvertDepuis) {
        s.couvertDepuis = new Date(lus.plusVieille && Number.isFinite(lus.plusVieille) ? lus.plusVieille : Date.now()).toISOString();
        if (s.ok && lus.trou) journal(`Nouveautés : ${T.nom} : plus de ${PAGES_MAX} pages de nouveautés depuis la dernière visite (${heure(s.ok)}) ; les plus anciennes seront trouvées par la prochaine recherche de leur œuvre.`);
      }
      s.ok = maintenant; s.erreur = null; s.pages = lus.pages;
      compterJour(tr, lus.nouveaux.length, rattachees);
      plusTard();
    } catch (e) {
      const texte = e.code === "pause" ? e.message : e.message || String(e);
      if (!s.erreur || s.erreur.texte !== texte) journal(`Nouveautés : visite de ${T.nom} impossible (${texte}) ; nouvel essai dans ${R().minutes} min.`);
      s.erreur = { texte, le: new Date().toISOString() };
      plusTard();
    } finally { enCours.delete(tr); }
  }
  // Bilan d'une journée dans le journal de l'interface (une ligne, au premier passage du jour suivant)
  function compterJour(tr, n, r) {
    const j = new Date().toISOString().slice(0, 10), b = (etat.bilan ||= { j, t: {} });
    if (b.j !== j) {
      const l = Object.entries(b.t).map(([t, x]) => `${trackers[t]?.nom || t} ${x.n} (${x.r} pour tes œuvres)`);
      if (l.length) journal(`Nouveautés du ${new Date(b.j).toLocaleDateString("fr-FR")} : ${l.join(", ")}.`);
      etat.bilan = { j, t: {} };
    }
    const x = (etat.bilan.t[tr] ||= { n: 0, r: 0 });
    x.n += n; x.r += r;
  }

  // ---------- Minuterie : chaque minute, les trackers dont la visite est due (premières visites 2, 4, 6 min après le démarrage) ----------
  const demarrage = Date.now();
  function echeance(tr) {
    const s = S(tr), r = R();
    if (s.sansListe) return Date.parse(s.sansListe) + SANS_LISTE;
    return s.derniere ? Date.parse(s.derniere) + r.minutes * MINUTE : 0;
  }
  function tic() {
    if (!R().actif) return;
    TOUS.forEach((tr, i) => {
      if (!suivi(tr) || enCours.has(tr)) return;
      const T = trackers[tr];
      if (Date.now() - demarrage < DEPART * (1 + i)) return;
      if (!T.disponible() || T.occupe() || T.pause()) return; // clé absente, script qui interroge C411, pause après un 429 : plus tard
      if (Date.now() < echeance(tr)) return;
      visiter(tr).catch(() => {});
    });
    if (Date.now() - (tic.purge || 0) > 3600 * 1000) { tic.purge = Date.now(); purger(); }
    try { rattacherCatalogue(); } catch (e) { /* réessayé à la minute suivante */ }
  }
  const minuterie = setInterval(tic, Math.min(60000, MINUTE)); minuterie.unref?.();

  // ---------- Couverture d'un relevé (pour Rechercher) ----------
  // Vrai si la surveillance de ce tracker tourne (visite réussie récente) sans trou depuis la date du relevé
  function couvre(tr, dateIso) {
    if (!suivi(tr)) return false;
    const s = S(tr);
    if (!s.ok || !s.couvertDepuis || s.sansListe) return false;
    if (Date.now() - Date.parse(s.ok) > (3 * R().minutes + 10) * MINUTE) return false;
    return Date.parse(s.couvertDepuis) <= Date.parse(dateIso);
  }

  // ---------- État (bloc « Nouveautés » de Rechercher) ----------
  function resume() {
    const r = R(), I = construire(), il24 = Date.now() - JOUR;
    const compte = {};
    for (const x of Object.values(etat.items)) {
      if (!(Date.parse(x.d || x.v) > il24)) continue; // mises en ligne des dernières 24 h (date du tracker, sinon date de repérage)
      const c = (compte[x.tr] ||= { n: 0, r: 0 });
      c.n++; if (x.o) c.r++;
    }
    let octets = 0; try { octets = fs.statSync(FICHIER).size; } catch (e) { /* pas encore écrit */ }
    const t = {};
    for (const tr of TOUS) {
      const T = trackers[tr], s = S(tr);
      if (!T) continue;
      t[tr] = { nom: T.nom, suivi: r.trackers.includes(tr), cle: T.disponible(), derniere: s.derniere || null, ok: s.ok || null,
        prochaine: r.actif && r.trackers.includes(tr) && T.disponible() ? new Date(Math.max(echeance(tr), demarrage + DEPART * (1 + TOUS.indexOf(tr)))).toISOString() : null,
        couvertDepuis: s.couvertDepuis || null, couvert: couvre(tr, new Date().toISOString()), erreur: s.erreur || null, sansListe: s.sansListe || null,
        pause: !!T.pause(), occupe: T.occupe() || null, n24: compte[tr]?.n || 0, r24: compte[tr]?.r || 0,
        fiches: s.fiches?.j === new Date().toISOString().slice(0, 10) ? s.fiches.n : 0, enCours: enCours.has(tr) };
    }
    const oeuvres = [...I.oeuvres.values()];
    return { reglage: r, rythmes: RYTHMES, trackers: t,
      catalogue: { n: Object.keys(etat.items).length, octets, jours: GARDER / JOUR },
      oeuvres: { biblio: oeuvres.filter((o) => o.biblio).length, cherchees: oeuvres.filter((o) => o.cherchee).length, sansTitre: oeuvres.filter((o) => !o.titres.length).length } };
  }

  return {
    connaitre, couvre, resume, visiter, rattacherCatalogue, analyser, rattacher: (x) => rattacher(x),
    ecouter: (f) => { if (typeof f === "function") ecouteurs.push(f); },
    enregistrer, VALIDITE_COUVERT, NOUVEAU, RYTHMES, TOUS,
    arreter: () => clearInterval(minuterie),
  };
}

module.exports = { creer, VALIDITE_COUVERT, NOUVEAU };
