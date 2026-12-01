// jugement.js — note de chaque version d'une œuvre, telle que la page Rechercher l'affiche (24/11/2026, téléchargement
// semi-automatique). Commun à la page Rechercher (<script src="/jugement.js"> → Jugement) et au serveur
// (require("./jugement.js")), pour que le téléchargement automatique décide avec exactement la même note que la page :
// faits lus (fiche de la version, sinon d'un jumeau), sinon estimation d'après le nom ; torrent à plusieurs fichiers ; bonus seuls ;
// pénalités des trackers ; ta version (base du NAS, ou fiche C411 de ton fichier). Code repris tel quel de recherche-c411.html.
//
// const J = Jugement.creer({ faitsLus: (h) => faits | null | undefined, enAttente: (h) => bool, profil: () => réglages du profil,
//                            mode: () => "rapide" | "pousse", penalites: () => { c411, ygg, tr4ker, v3x, estime },
//                            fichesLisibles: (tracker) => bool })
// J.renoter(oeuvre) : note les versions (v.j, v.estime, v.bonus, v.verdict…), tes versions (m.j) et tes saisons (g.maSaison.j).
// L'équipement (Ton équipement) est celui donné à Note.v2.equipement(), comme avant.

(function (racine) {
  const V2 = (typeof module === "object" && module.exports) ? require("./note.js").v2 : racine.Note.v2;

  function creer({ faitsLus = () => undefined, enAttente = () => false, profil, mode = () => "rapide", penalites = () => ({}), fichesLisibles = () => true }) {
    // fiche sans format d'affichage (anamorphique non repéré) : le rapport des pixels de ton fichier (base du NAS), s'il a les mêmes dimensions
    const avecPar = (f, b) => f && !f.par && b?.par && b.w === f.w && b.h === f.h ? { ...f, par: b.par } : f;
    // Torrent à plusieurs fichiers (décisions du 17/11/2026) : un film est noté sur son fichier le plus long (le lecteur le
    // choisit) ; tout le reste (saison, intégrale, pack de films, épisode) sur l'ensemble : durée = somme des durées des fichiers
    // (« dtot », bonus compris), débit vidéo = moyenne des fichiers pondérée par leur durée (« vmoy »).
    const contenu = (f) => f && f.nf > 1 && f.dtot > 0
      ? { ...f, video: f.vmoy > 0 ? f.vmoy : f.video, videoMesure: f.vmoy > 0 ? "moyenne" : f.videoMesure, dureeContenu: f.dtot } : f;
    // Même release sur plusieurs trackers : sans faits à elle, ceux d'un « jumeau » servent
    const faitsJumeau = (v) => { for (const x of v.jumeaux || []) { const lu = faitsLus(x.hash), f = lu !== undefined ? lu : x.faits; if (f) return f; } return undefined; };
    // tracker dont la fiche a servi (celle de la version, sinon celle d'un jumeau), ou celui de la version pour une estimation
    const trackerJumeau = (v) => { for (const x of v.jumeaux || []) { const lu = faitsLus(x.hash), f = lu !== undefined ? lu : x.faits; if (f) return x.tracker || "c411"; } return null; };
    function faitsDe(v) {
      const lu0 = faitsLus(v.hash), f00 = lu0 !== undefined ? lu0 : v.faits; // faits reçus après l'affichage (fiche lue ou relue) d'abord
      const f0 = f00 || faitsJumeau(v) || f00;
      const f1 = v.taVersion ? avecPar(f0, v.ref?.faits) : f0;
      const f = v.film ? f1 : contenu(f1);
      if (f) return { f, estime: false, tr: f00 ? v.tracker || "c411" : trackerJumeau(v) || v.tracker || "c411" };
      return { f: v.estimation || null, estime: true, tr: v.tracker || "c411", attente: f === undefined && [v, ...(v.jumeaux || [])].some((x) => x.hash && enAttente(String(x.hash).toLowerCase())) };
    }
    // faits de ta version : la fiche C411 si ton fichier y est (même empreinte), sinon la base du NAS
    function faitsMiens(d, ensemble = d.nb > 1) {
      for (const h of d.hashes || []) { const f = faitsLus(h); if (f) return { f: ensemble ? contenu(avecPar(f, d.faits)) : avecPar(f, d.faits), source: "fiche C411 de ton fichier" }; }
      return d.faits ? { f: d.faits, source: "base du NAS" } : { f: null, source: null };
    }
    // Notation poussée : difficulté du film d'après ses versions x265 en CRF
    function contexte(o, faitsListe, faitsD) {
      const aspect = V2.aspectOeuvre(faitsListe);
      const ctx = { aspect, anim: !!o.animation, vo: o.vo || null }; // vo : langue originale TMDB (« VO requise »)
      if (mode() === "pousse") { ctx.mode = "pousse"; ctx.D = V2.difficulte(faitsD || [], ctx); }
      return { ...ctx, I: V2.ideal(profil(), ctx) };
    }
    // plein cadre : version IMAX / Open Matte (d'après son nom)
    const PLEIN_CADRE = /(^|[^a-z])(imax|open[ ._-]?matte)([^a-z]|$)/i;
    // Durée d'une saison ou d'un pack que TMDB ne connaît pas encore : taille ÷ débit mesuré dans la fiche. Jamais pour une estimation.
    function dureeParDebit(f, taille) {
      if (!f || !(f.video > 0) || !(taille > 0)) return null;
      const audio = (f.pistes || []).reduce((t, p) => t + (p.debit > 0 ? p.debit : 0), 0) / 1000; // kb/s -> Mb/s
      return taille * 8 / ((f.video + audio) * 1e6) / 60;
    }
    function juger(f, taille, dureeMin, ctx, avi = false, plein = false, nom = "", titre = nom) {
      if (!f || !(dureeMin > 0)) return null;
      const pleinCadre = !!(f.pleinCadre || plein), source = f.source || V2.sourceDe(nom);
      const d3 = !!f.d3 || V2.est3D(titre, ctx.titres);
      const j = V2.juger({ ...f, taille, duree: dureeMin, avi, pleinCadre, source, d3 }, profil(), ctx.I, ctx);
      if (j) { j.plein = pleinCadre; j.source = source; j.d3 = d3; }
      return j;
    }
    // Pénalités des trackers (24/11/2026) : j.brute = la note sans pénalité
    function penaliser(j, tr, estime) {
      if (!j) return j;
      const P = penalites() || {}, pT = P[tr] || 0, pE = estime ? P.estime || 0 : 0;
      j.brute = j.globale;
      if (pT + pE > 0) { j.globale = Math.max(0, j.globale - pT - pE); j.penalite = { tr, pT, pE }; }
      return j;
    }
    const noteBrute = (j) => (j ? j.brute ?? j.globale : null);
    const AVI_TITRE = /(^|[^A-Za-z0-9])(AVI|XVID|DIVX)([^A-Za-z0-9]|$)/i;
    const estAvi = (f, titre, estime) => f && !estime && f.conteneur ? /^AVI/i.test(f.conteneur) : AVI_TITRE.test(titre || "");
    const aviMien = (d) => (d.chemins || []).some((c) => /\.avi$/i.test(c)) || /^AVI/i.test(d.faits?.conteneur || "");
    // Torrent de bonus seuls (17/11/2026) : nom BONUS / EXTRAS et fichier le plus long sous 70 % du film
    const MOT_BONUS = /(^|[^A-Za-z0-9])(BONUS|EXTRAS)([^A-Za-z0-9]|$)/i;
    const bonusSeuls = (v, x) => !!(v.film && MOT_BONUS.test(v.titre || "") && x.f && !x.estime && x.f.duree > 0 && v.duree > 0 && x.f.duree < 0.7 * v.duree);
    // Une œuvre de la réponse de /api/recherche-c411 (film, série ou saga)
    function renoter(o) {
      if (o.erreur) return;
      const versions = [...(o.versions || []), ...(o.groupes || []).flatMap((g) => g.versions)];
      const faitsOeuvre = [...versions.map((v) => faitsDe(v)).filter((x) => !x.estime).map((x) => x.f),
        ...(o.mesVersions || []).map((d) => faitsMiens(d).f), ...(o.groupes || []).map((g) => g.maSaison && faitsMiens(g.maSaison).f)].filter(Boolean);
      const faitsD = mode() !== "pousse" ? [] : [...versions.map((v) => { const x = faitsDe(v); return x.f && !x.estime && !bonusSeuls(v, x) ? { ...x.f, pleinCadre: !!x.f.pleinCadre || PLEIN_CADRE.test(v.titre || "") } : null; }),
        ...(o.mesVersions || []).map((d) => faitsMiens(d).f)].filter(Boolean);
      const ctx = o.ctx = contexte(o, faitsOeuvre, faitsD);
      ctx.titres = [o.titre, o.original].filter(Boolean); // « 3D » dans le titre (Piranha 3D) ne fait pas une version 3D
      for (const m of o.mesVersions || []) { const x = faitsMiens(m); m.source = x.source; m.j = juger(x.f, m.taille, m.dureeTotale || m.duree, ctx, aviMien(m), (m.chemins || []).some((c) => PLEIN_CADRE.test(c)), (m.chemins || [])[0]); }
      const refFilm = (o.mesVersions || []).filter((m) => m.j).sort((a, b) => b.j.globale - a.j.globale)[0] || null;
      if (refFilm) refFilm.reference = true;
      for (const g of o.groupes || []) if (g.maSaison) { const x = faitsMiens(g.maSaison); g.maSaison.source = x.source; g.maSaison.j = juger(x.f, g.maSaison.taille, g.maSaison.dureeTotale, ctx, aviMien(g.maSaison), (g.maSaison.chemins || []).some((c) => PLEIN_CADRE.test(c)), (g.maSaison.chemins || [])[0]); }
      for (const v of versions) {
        const x = faitsDe(v);
        v.estime = x.estime; v.attente = x.attente;
        v.bonus = bonusSeuls(v, x);
        if (v.bonus) { v.j = v.jRef = v.verdict = v.ecartNote = v.dureeDeduite = null; continue; }
        let du = v.film && !x.estime && x.f.duree ? x.f.duree : (!x.estime && x.f.dureeContenu) || v.duree || (v.film ? 120 : null);
        v.dureeDeduite = null;
        if (!(du > 0) && !x.estime) { du = dureeParDebit(x.f, v.taille); if (du > 0) v.dureeDeduite = du; }
        v.avi = estAvi(x.f, v.titre, x.estime);
        v.j = penaliser(juger(x.f, v.taille, du, ctx, v.avi, PLEIN_CADRE.test(v.titre || ""), x.estime ? "" : v.titre, v.titre), x.tr, x.estime);
        let jRef = null;
        if (v.ref) {
          const xr = faitsMiens({ faits: v.ref.faits, hashes: v.ref.hashes }, !v.film);
          jRef = refFilm && v.film ? refFilm.j : juger(xr.f, v.ref.taille, v.ref.duree || v.duree, ctx, false, false, (v.ref.chemins || [])[0]);
        }
        v.jRef = jRef;
        v.verdict = v.j && jRef ? V2.verdict(v.j, jRef) : null;
        v.ecartNote = v.verdict ? v.verdict.d : null;
        if (v.taVersion && v.j && jRef) v.verdict = { cle: "egale", libelle: "C'est ta version", d: 0 };
      }
    }
    // Faits à relire (même règle que aRelire de lecteur-mediainfo.js)
    const aRelireFaits = (f) => !!f && (f.st === undefined || (!(f.video > 0) && !(f.l >= 4))
      || (!(f.l >= 3) && f.lu === "mediainfo" && f.w > 0 && f.h > 0 && f.w / f.h < 1.7)
      || (!(f.l >= 4) && (f.pistes || []).length > 0 && f.pistes.every((x) => x.langue === "autre"))
      || !(f.l >= 6)
      || (!(f.l >= 7) && f.reglages != null)
      || (!(f.l >= 8) && (/^DV/.test(f.hdr || "") || (f.st || []).length > 0)));
    const faitsConnus = (x) => { const h = String(x.hash).toLowerCase(); const lu = faitsLus(h); return lu !== undefined ? lu : x.faits; };
    // Fiche à lire pour une version (la sienne, ou celle d'un jumeau : C411, puis TR4KER, puis YggReborn), ou null.
    // V3X : NFO lisible avec la clé depuis le 29/11/2026, mais lu en dernier (10 NFO/min sur le site) : un jumeau ailleurs passe avant.
    const ORDRE_LECTURE = { c411: 0, tr4ker: 1, ygg: 2, v3x: 3 };
    function ficheALireTr(v) {
      if (!v.hash || v.doublon) return null;
      const cands = [{ tracker: v.tracker || "c411", hash: v.hash, faits: v.faits }, ...(v.jumeaux || [])]
        .filter((x) => x.hash && fichesLisibles(x.tracker || "c411") !== false);
      if (cands.some((x) => { const f = faitsConnus(x); return f && !aRelireFaits(f); })) return null;
      const c = cands.slice().sort((a, b) => (ORDRE_LECTURE[a.tracker || "c411"] ?? 9) - (ORDRE_LECTURE[b.tracker || "c411"] ?? 9))
        .find((x) => { const f = faitsConnus(x); return f === undefined || aRelireFaits(f); });
      return c ? { hash: String(c.hash).toLowerCase(), tr: c.tracker || "c411" } : null;
    }
    // Dans le profil (fond vert de Rechercher) : aucun critère manquant, plafond compris
    const dansProfil = (j) => !!j && j.crit.every((c) => c.ok);
    return { avecPar, contenu, faitsJumeau, trackerJumeau, faitsDe, faitsMiens, contexte, PLEIN_CADRE, dureeParDebit, juger, penaliser, noteBrute,
      AVI_TITRE, estAvi, aviMien, MOT_BONUS, bonusSeuls, renoter, aRelireFaits, faitsConnus, ficheALireTr, dansProfil };
  }

  const J = { creer };
  if (typeof module === "object" && module.exports) module.exports = J;
  else racine.Jugement = J;
})(this);
