// fiches-c411.js — lecture en arrière-plan des fiches C411 (MediaInfo) pour la page « Rechercher sur C411 ».
//
// Pour chaque version affichée, la fiche C411 (GET /api/torrents/{empreinte}, avec ta clé) est lue UNE fois ; les faits tirés du
// MediaInfo par lecteur-mediainfo.js (débit vidéo réel, résolution, bits, HDR, encodeur, pistes audio) sont gardés sans limite de
// durée dans ~/cross-seed/fiches-c411.json (un MediaInfo ne change pas ; environ 300 octets par version, 3 Mo pour 10 000 versions).
// Une fiche sans MediaInfo est notée « absente » et redemandée au bout de 30 jours (la team peut l'ajouter).
//
// Rythme : une requête à la fois, dans la même file que les recherches (c411.js : 75 % des limites, 900 requêtes par heure au plus).
// Les fiches d'une nouvelle recherche passent avant celles qui attendent encore. Pause pendant qu'un script interroge C411.
// Coût pour le NUC : négligeable (une requête toutes les 0,7 s pendant la lecture, quelques Ko de mémoire).
// Lot vitesse B (24/11/2026) : faits gardés sans limite, comme avant ; plus rien de perdu à l'arrêt de l'interface (process « exit »).
// Ils servent aussi aux versions d'avant affichées tout de suite par Rechercher, et serviront au téléchargement semi-automatique.
//
// Lot VOSTFR (11/11/2026) : les faits comprennent les sous-titres (« st ») et la piste en langue originale (« orig »). Une fiche lue
// avant (faits sans « st ») est relue UNE fois, quand sa version s'affiche à nouveau dans Rechercher (pas de relecture de tout le
// cache) ; en attendant, ses anciens faits servent (sous-titres inconnus : le critère « Sous-titres français » ne pénalise pas).
// 12/11/2026 : de même, une fiche lue sans débit vidéo avant que « Bitrate » (en un mot) soit compris, ou à l'image plus étroite
// que 1,7:1 (peut-être anamorphique, format d'affichage pas encore lu), est relue une fois (lecteur.aRelire).
//
// 22/11/2026 : le même module lit aussi les fiches de YggReborn et TR4KER (autres-trackers.js) : creer({ source }) avec
//   source = { id, nom, fichier (fiches-ygg.json…), lire(h, { ref, nom }) -> { texte, nom }, pret() -> bool, pause() -> texte|null }.
//   ref : ce qu'il faut au tracker pour trouver la fiche (numéro Ygg, nom de page TR4KER), donné avec l'empreinte ; nom : celui de la release.
//   Une erreur « arret » (session Ygg expirée, Cloudflare, clé refusée) vide la file et la note dans etat() : la page l'affiche,
//   les versions gardent leur note estimée. Sans source : C411, comme avant (fiches-c411.json).

const fs = require("fs");
const path = require("path");
const lecteur = require("./lecteur-mediainfo.js");

const REESSAI_ABSENTE = 30 * 24 * 3600 * 1000;

function creer({ base, c411, enFile, scriptC411, cleC411, journal = () => {}, source = null }) {
  // source C411 par défaut (fiche JSON de l'API : MediaInfo dans metadata.nfoContent, langue C411 dans metadata.options)
  const S = source || {
    id: "c411", nom: "C411", fichier: "fiches-c411.json",
    pret: () => enFile(cleC411), pause: scriptC411,
    lire: async (h) => {
      const it = await enFile(() => c411.fiche(h));
      const m = it?.metadata || {};
      return { texte: m.nfoContent || "", nom: it?.name, langueC411: (m.options || []).find((o) => o?.slug === "langue")?.values?.map((v) => v?.value).filter(Boolean) || [],
        vo: m.tmdbData?.original_language || null };
    },
  };
  const FICHIER = path.join(base, S.fichier);
  let store = {};
  try {
    const lu = JSON.parse(fs.readFileSync(FICHIER, "utf8"));
    store = lu.faits || {};
    // 22/11/2026 : YggReborn et TR4KER, fiches demandées à une mauvaise adresse avant la correction (« ref » écrasé quand l'œuvre
    // est sur le NAS) et notées « inconnue » : oubliées une fois (fichier en version 2), elles sont relues à la prochaine recherche
    if (S.id !== "c411" && !(lu.version >= 2)) for (const [h, e] of Object.entries(store)) if (!e.f && e.sans === "inconnue") delete store[h];
  } catch (e) { store = {}; }
  let sale = false, minuteur = null;
  function ecrireMaintenant() {
    clearTimeout(minuteur); minuteur = null;
    if (!sale) return;
    sale = false;
    try { fs.writeFileSync(FICHIER + ".tmp", JSON.stringify({ version: S.id === "c411" ? 1 : 2, faits: store }), "utf8"); fs.renameSync(FICHIER + ".tmp", FICHIER); }
    catch (e) { journal(`Rechercher : fiches ${S.nom} non enregistrées (${e.message})`); }
  }
  function sauver() {
    sale = true;
    if (minuteur) return;
    minuteur = setTimeout(ecrireMaintenant, 5000);
  }
  // Lot vitesse B (24/11/2026) : fiches lues dans les 5 dernières secondes écrites aussi quand l'interface s'arrête ou redémarre
  // (mise à jour d'un fichier .js) ; avant, elles étaient perdues et relues à la recherche suivante.
  process.on("exit", ecrireMaintenant);

  // Une empreinte est « connue » quand ses faits sont lus, ou quand sa fiche n'a pas de MediaInfo depuis moins de 30 jours.
  // Faits lus avant une amélioration du lecteur (lecteur.aRelire) : relus une fois, quand leur version s'affiche.
  const connue = (h) => { const e = store[h]; return !!e && (e.f ? !lecteur.aRelire(e.f) : Date.now() - Date.parse(e.t) < REESSAI_ABSENTE); };
  // Faits connus d'une empreinte : objet, null (fiche sans MediaInfo lisible), ou undefined (pas encore lue)
  const faits = (h) => { const e = store[String(h || "").toLowerCase()]; return e ? e.f : undefined; };

  // ---------- file d'attente ----------
  let file = [];           // empreintes à lire, dans l'ordre
  const contexte = new Map(); // empreinte -> { vo, ref } (langue originale de l'œuvre, pour reconnaître la VO ; fiche sur le tracker)
  let actif = false, erreursDeSuite = 0, arret = null; // arret : raison pour laquelle les fiches ne sont plus lues (session expirée…)
  const attendre = (s) => new Promise((r) => setTimeout(r, s * 1000));

  // liste : [{ hash, vo }] ; les nouvelles passent devant.
  // derriere (lot vitesse C, 24/11/2026 : fiches des nouveautés trouvées par la surveillance) : ajoutées en fin de file, sans
  // déplacer celles qui attendent déjà ; une fiche demandée ensuite par la page Rechercher repasse devant.
  function demander(liste, { derriere = false } = {}) {
    const nouvelles = [];
    for (const x of liste) {
      const h = String(x.hash || "").toLowerCase();
      if (!/^[0-9a-f]{40}$/.test(h) || connue(h)) continue;
      if (derriere && file.includes(h)) continue;
      if (x.vo || x.ref) contexte.set(h, { vo: x.vo || null, ref: x.ref || null, nom: x.nom || null });
      nouvelles.push(h);
    }
    if (!nouvelles.length) return 0;
    const deja = new Set(nouvelles);
    file = derriere ? [...file, ...new Set(nouvelles)] : [...new Set(nouvelles), ...file.filter((h) => !deja.has(h))];
    lancer();
    return nouvelles.length;
  }

  async function lancer() {
    if (actif) return;
    actif = true;
    try {
      if (!(await S.pret())) { file = []; return; }
      arret = null;
      while (file.length) {
        if (S.pause && S.pause()) { await attendre(15); continue; } // un script interroge C411 : on attend sa fin
        const h = file[0];
        try {
          const lu = await S.lire(h, contexte.get(h) || {});
          file = file.filter((x) => x !== h);
          const f = lecteur.lire(lu.texte || "", { nom: lu.nom || contexte.get(h)?.nom, langueC411: lu.langueC411 || [], vo: contexte.get(h)?.vo || lu.vo || null });
          store[h] = { t: new Date().toISOString(), f: f || null, ...(f ? {} : { sans: lu.texte ? "illisible" : "absent" }) };
          contexte.delete(h);
          sauver();
          erreursDeSuite = 0;
        } catch (e) {
          // tracker en pause après un refus « trop de requêtes » (23/11/2026) : la fiche reste en tête, la file du tracker attend
          if (e.code === "pause") { await attendre(15); continue; }
          if (e.code === "arret") { arret = e.message; journal(`Rechercher : fiches ${S.nom} non lues (${e.message}).`); file = []; break; }
          if (e.code === "absente" || /HTTP (404|410)/.test(e.message)) { file = file.filter((x) => x !== h); store[h] = { t: new Date().toISOString(), f: null, sans: "inconnue" }; sauver(); continue; }
          // autre erreur (réseau, C411 indisponible) : la fiche reste en tête ; au bout de 3 erreurs de suite, pause d'une minute
          erreursDeSuite++;
          if (erreursDeSuite >= 3) {
            journal(`Rechercher : lecture des fiches ${S.nom} en pause (${e.message})`);
            await attendre(60);
            erreursDeSuite = 0;
          } else await attendre(3);
        }
      }
    } finally { actif = false; }
  }

  const enAttente = (hashes) => (hashes || []).map((h) => String(h).toLowerCase()).filter((h) => file.includes(h));
  // signaler : arrêt constaté ailleurs (visite d'entretien de la session Ygg) ; null quand tout va bien
  return { faits, demander, enAttente, taille: () => file.length, etat: () => ({ arret }), signaler: (m) => { arret = m || null; }, id: S.id };
}

module.exports = { creer };
