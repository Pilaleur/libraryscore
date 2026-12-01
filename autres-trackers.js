// autres-trackers.js — YggReborn, TR4KER et V3X (28/11/2026), à côté de C411, pour la page Rechercher (22/11/2026).
//
// Ce que chaque tracker donne (vérifié le 22/11/2026 dans le navigateur, avec l'accord des deux staffs) :
//   YggReborn — Torznab : https://api.yggreborn.org/api?apikey=<passkey>&t=movie|tvsearch|search&q=…&cat=…&limit=50&offset=…
//               (www.yggreborn.org/api y renvoie). Recherche par TEXTE seulement : ni tmdbid ni imdbid (t=caps). 50 réponses au plus.
//               Chaque réponse : titre (réécrit par l'uploader, souvent avec le titre français), taille, seeders, infohash,
//               <comments> = page de la fiche (https://www.yggreborn.org/torrent/<id>), lien de téléchargement (avec la passkey).
//               MediaInfo : https://www.yggreborn.org/torrent/<id>/nfo.txt = le NFO de l'uploader (15 fiches sur 16 avec un MediaInfo,
//               surtout en anglais). Lisible seulement avec une SESSION du site (cookie) : la passkey n'y donne pas accès.
//               Sans cookie enregistré, les versions Ygg gardent une note estimée d'après leur nom.
//               Limites (guide de l'API) : recherches 30/min, 600/h, 5 000/jour ; téléchargements 10/min, 90/h, 300/jour.
//   TR4KER    — Torznab : https://tr4ker.net/api/?apikey=<clé>&t=movie&tmdbid=… (films par identifiant TMDB) ;
//               séries : t=tvsearch avec tvdbid ou imdbid (pas de tmdbid). 100 réponses au plus.
//               Chaque réponse : titre (nom de la release), taille, seeders, infohash, tmdbid, <guid> = page de la fiche
//               (https://tr4ker.net/torrent/<slug>).
//               Fiche : GET https://tr4ker.net/api/torrents/<slug> avec l'en-tête X-Api-Key (sans session) : champ « nfo » =
//               NFO généré par le site avec le MediaInfo (13 fiches sur 14), « tmdb_id », « files ».
//               Limites : non publiées ; même rythme prudent que YggReborn.
//   V3X       — (28/11/2026, accord du staff : usage perso et version publique, chacun sa clé, 10 requêtes/min au plus, cache 24 h,
//               Retry-After respecté ; PAS de cookie de session : interdit par le staff.) Clé « à droits limités » Torznab/RSS (lecture),
//               envoyée en en-tête Authorization: Bearer (accepté depuis le 28/11) pour les recherches.
//               Torznab : https://api.v3x.club/torznab/api?t=movie&tmdbid=… (films), t=tvsearch&tmdbid=… (séries) ; 100 réponses au plus.
//               Relevé du 28/11 : titre = nom de la release, attributs size, seeders, infohash, tmdbid, tvdbid (séries), language
//               (langue ORIGINALE de l'œuvre le plus souvent, « English » pour un MULTi VFF : pas utilisée), downloadvolumefactor,
//               uploadvolumefactor, danger (pas utilisé : sans rapport avec la qualité, 28/11/2026). <guid> / <comments> = https://v3x.club/torrents/<uuid>.
//               .torrent : https://api.v3x.club/torznab/download?id=<uuid>&apikey=<clé> (lien du Torznab ; jamais gardé : refait au besoin).
//               NFO (29/11/2026, route officielle proposée par le staff) : GET https://api.v3x.club/torznab/nfo?id=<uuid>, même clé
//               en Authorization: Bearer ; réponse = le NFO en texte brut, ou 204 si la fiche n'en a pas. Limite du site : 10 NFO
//               par minute -> ici un NFO toutes les 8 s au plus (75 % de la limite), dans la même file que les recherches (donc
//               jamais plus de 10 requêtes V3X par minute en tout). NFO lus gardés sans limite (fiches-v3x.json, fiches-c411.js) ;
//               fiche sans NFO (204) redemandée au bout de 30 jours seulement. Un fichier identique sur C411 / TR4KER / Ygg reste
//               lu en priorité (jugement.js : V3X en dernier). Toujours PAS de cookie de session (interdit par le staff).
//               Repli sur api.v3x.tw quand api.v3x.club est injoignable (erreur réseau seulement, pas une erreur HTTP).
//               Rythme : 6 s comme les autres, mais jamais moins de 6 s entre deux requêtes, même si AUTRES_ECART est baissé ;
//               450 requêtes par heure au plus (29/11/2026, au lieu de 200 : NFO lus en plus des recherches ; 75 % des 10/min accordées).
// Rythme (23/11/2026, après la réponse du support YggReborn : limites communes au site et à l'API, donc partagées avec
// Prowlarr, cross-seed et la navigation ; demande d'une fréquence nettement plus basse et d'une vraie gestion des 429) :
// une requête à la fois par tracker, une toutes les 6 s au plus (10/min, un tiers de la limite), 200 par heure au plus ;
// .torrent : un toutes les 20 s (3/min). Même rythme pour TR4KER (limites non publiées).
// 429 (trop de requêtes) : délai Retry-After du tracker s'il en donne un, sinon pause de 2 min de TOUTE la file du tracker
// (recherches, fiches, .torrent) ; ensuite rythme divisé par deux pendant 1 h. Deux 429 de suite : tracker suspendu 15 min
// (la requête échoue avec le code « pause » ; la page l'affiche). Jamais de nouvel essai immédiat.
// Pendant une pause : les recherches échouent tout de suite pour ce tracker (les autres s'affichent) ; la lecture des fiches
// et les partages attendent la fin de la pause.
// Coût pour le NUC : négligeable (quelques Ko par requête, rien tant que la page Rechercher ne sert pas).

const config = require("./config.js");

const RYTHME = { ecart: Number(process.env.AUTRES_ECART ?? 6), parHeure: Number(process.env.AUTRES_PAR_HEURE ?? 200),
  ecartTorrent: Number(process.env.AUTRES_ECART_TORRENT ?? 20), pause429: Number(process.env.AUTRES_PAUSE429 ?? 120),
  suspension429: Number(process.env.AUTRES_SUSPENSION429 ?? 15 * 60), ralenti: Number(process.env.AUTRES_RALENTI ?? 3600), facteurRalenti: 2 };
const DELAI = 30000;
// navigateur courant : certaines protections (Cloudflare) refusent les requêtes sans navigateur connu
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const attendre = (s) => new Promise((r) => setTimeout(r, s * 1000));

const decodeXml = (s) => String(s || "").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const attr = (it, nom) => (it.match(new RegExp(`name="${nom}"\\s+value="([^"]*)"`)) || [])[1];
const balise = (it, nom) => decodeXml(((it.match(new RegExp(`<${nom}[^>]*>([\\s\\S]*?)</${nom}>`)) || [])[1] || "").trim());
// Lot vitesse C (24/11/2026, surveillance des nouveautés) : date de mise en ligne, catégories Torznab, identifiants s'il y en a
function extras(it) {
  const d = Date.parse(balise(it, "pubDate"));
  const num = (nom) => Number(attr(it, nom)) || null;
  const cats = [...it.matchAll(/name="category"\s+value="(\d+)"/g), ...it.matchAll(/<category>(\d+)<\/category>/g)].map((m) => Number(m[1]));
  return { date: d ? new Date(d).toISOString() : null, cats: [...new Set(cats)], imdb: num("imdbid") || num("imdb"), tvdb: num("tvdbid") || num("tvdb") };
}

// Journal de l'interface (branché par recherche-c411.js) : pauses et suspensions après un 429
let journal = () => {};
const brancherJournal = (fn) => { journal = typeof fn === "function" ? fn : () => {}; };
const heure = (ms) => new Date(ms).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
// Retry-After : en secondes, ou une date HTTP ; borné à 1 h
function retryAfter(rep) {
  const v = rep.headers.get("retry-after");
  if (!v) return null;
  const n = Number(v);
  const s = Number.isFinite(n) ? n : (Date.parse(v) - Date.now()) / 1000;
  return Number.isFinite(s) && s > 0 ? Math.min(3600, Math.max(5, s)) : null;
}

// Une file par tracker : une requête à la fois, au rythme ci-dessus
function rythmeur(nom, { ecartMin = 0, parHeure = null } = {}) {
  const maxHeure = () => parHeure || RYTHME.parHeure; // plafond horaire propre au tracker (V3X : 400, 29/11/2026), sinon le commun
  let derniere = 0, derniereTorrent = 0, chaine = Promise.resolve();
  let pauseJusqua = 0, ralentiJusqua = 0, de429 = 0, raison = null;
  const historique = [];
  const etat = () => {
    const t = Date.now();
    return { pause: pauseJusqua > t ? { jusqua: new Date(pauseJusqua).toISOString(), raison } : null, ralenti: ralentiJusqua > t ? new Date(ralentiJusqua).toISOString() : null };
  };
  async function patienter(torrent) {
    for (;;) {
      const t = Date.now();
      while (historique.length && t - historique[0] > 3600 * 1000) historique.shift();
      const f = ralentiJusqua > t ? RYTHME.facteurRalenti : 1;
      const a = Math.max(pauseJusqua > t ? (pauseJusqua - t) / 1000 : 0,
        derniere ? Math.max(RYTHME.ecart, ecartMin) * f - (t - derniere) / 1000 : 0,
        torrent && derniereTorrent ? RYTHME.ecartTorrent * f - (t - derniereTorrent) / 1000 : 0,
        historique.length >= maxHeure() ? (historique[0] + 3600 * 1000 - t) / 1000 + 1 : 0);
      if (a <= 0) break;
      await attendre(a);
    }
    derniere = Date.now(); if (torrent) derniereTorrent = derniere;
    historique.push(derniere);
  }
  // fn : () => fetch(...) ; renvoie la réponse.
  // attendrePause : false pour une recherche (échoue tout de suite si le tracker est en pause : la page n'attend pas 15 min)
  const file = (fn, { torrent = false, attendrePause = true } = {}) => {
    const p = chaine.then(async () => {
      for (;;) {
        if (!attendrePause && pauseJusqua > Date.now() + 2000) throw erreur(`${nom} en pause jusqu'à ${heure(pauseJusqua)} (${raison || "trop de requêtes"})`, "pause");
        await patienter(torrent);
        const rep = await fn();
        if (rep.status !== 429) { de429 = 0; return rep; }
        de429++;
        const ra = retryAfter(rep);
        if (de429 >= 2) {
          pauseJusqua = Date.now() + Math.max(ra || 0, RYTHME.suspension429) * 1000;
          ralentiJusqua = pauseJusqua + RYTHME.ralenti * 1000;
          raison = "deux refus « trop de requêtes » de suite";
          journal(`${nom} : deux refus « trop de requêtes » (429) de suite, plus aucune requête jusqu'à ${heure(pauseJusqua)}, puis rythme ralenti pendant 1 h.`);
          de429 = 0;
          throw erreur(`${nom} en pause jusqu'à ${heure(pauseJusqua)} (trop de requêtes)`, "pause");
        }
        pauseJusqua = Date.now() + (ra || RYTHME.pause429) * 1000;
        ralentiJusqua = pauseJusqua + RYTHME.ralenti * 1000;
        raison = "le tracker a demandé de ralentir";
        journal(`${nom} : refus « trop de requêtes » (429), pause jusqu'à ${heure(pauseJusqua)}${ra ? " (délai demandé par le tracker)" : ""}, puis rythme ralenti pendant 1 h.`);
        if (!attendrePause) throw erreur(`${nom} en pause jusqu'à ${heure(pauseJusqua)} (trop de requêtes)`, "pause");
        // sinon : la même requête est refaite après la pause (patienter attend), une seule fois de plus
      }
    });
    chaine = p.catch(() => {});
    return p;
  };
  file.etat = etat;
  return file;
}
const avecDelai = (url, o = {}) => fetch(url, { ...o, signal: AbortSignal.timeout(DELAI) })
  .catch((e) => { throw e.name === "TimeoutError" ? new Error(`pas de réponse en ${DELAI / 1000} s`) : new Error(`${new URL(url).hostname} injoignable : ${cause(e)}`); });
const erreur = (texte, code) => Object.assign(new Error(texte), code ? { code } : {});
// cause lisible d'un « fetch failed » (22/11/2026) : adresse introuvable (DNS bloqué par la box), refus, délai…
function cause(e) {
  const c = e?.cause?.code || e?.code || "";
  return c === "ENOTFOUND" || c === "EAI_AGAIN" ? "adresse introuvable : le DNS de la box bloque peut-être le site (voir le DNS du serveur)"
    : c === "ECONNREFUSED" ? "connexion refusée" : c === "ECONNRESET" ? "connexion coupée" : /TIMEOUT/i.test(c) || /pas de réponse/.test(e?.message || "") ? "pas de réponse"
    : /CERT|SSL|TLS/i.test(c) ? "certificat refusé" : e?.message === "fetch failed" ? (e?.cause?.message || "injoignable") : e?.message || String(e);
}

// ---------- Cookie de session YggReborn (22/11/2026) ----------
// Collé une fois dans Réglages -> Clés (le mot « cookie » ou « cookie: » du début et les retours à la ligne sont retirés).
// Comme un navigateur, l'outil garde à jour les cookies que YggReborn renvoie (Set-Cookie : session prolongée, nouveau
// remember_token…) et les réenregistre dans secrets.json ; une visite par jour (entretenirYgg) garde la session vivante.
const nettoyerCookie = (v) => String(v || "").replace(/^\s*cookie\s*:?\s*/i, "").replace(/[\r\n]+/g, " ").trim();
function lireCookies(texte) {
  const m = new Map();
  for (const morceau of nettoyerCookie(texte).split(";")) { const i = morceau.indexOf("="); if (i > 0) m.set(morceau.slice(0, i).trim(), morceau.slice(i + 1).trim()); }
  return m;
}
function majCookies(rep) {
  const recus = typeof rep.headers.getSetCookie === "function" ? rep.headers.getSetCookie() : [];
  if (!recus.length) return;
  const avant = String(config.secrets().yggCookie || ""), m = lireCookies(avant);
  for (const c of recus) {
    const [paire, ...attrs] = c.split(";");
    const i = paire.indexOf("=");
    if (i <= 0) continue;
    const nom = paire.slice(0, i).trim(), val = paire.slice(i + 1).trim();
    const efface = !val || attrs.some((a) => /^\s*max-age\s*=\s*(0|-)/i.test(a) || (/^\s*expires\s*=/i.test(a) && Date.parse(a.split("=").slice(1).join("=")) < Date.now()));
    if (efface) m.delete(nom); else m.set(nom, val);
  }
  const apres = [...m].map(([k, v]) => `${k}=${v}`).join("; ");
  if (apres && apres !== nettoyerCookie(avant)) { try { config.enregistrerSecrets({ yggCookie: apres }); } catch (e) { /* gardé en l'état */ } }
}

// ---------- YggReborn ----------
const YGG_API = process.env.YGG_API || "https://api.yggreborn.org/api";
const YGG_SITE = process.env.YGG_SITE || "https://www.yggreborn.org";
const fileYgg = rythmeur("YggReborn");
const ygg = {
  id: "ygg", nom: "YggReborn", court: "Ygg",
  cle: () => String(config.secrets().yggCle || "").trim(),
  cookie: () => nettoyerCookie(config.secrets().yggCookie),
  disponible() { return !!this.cle(); },
  fichesPossibles() { return !!this.cookie(); },
  etat: () => fileYgg.etat(),
  // params : { t, q, cat } ; jusqu'à `pages` pages de 50, à partir de la page `debut` (0 = la plus récente)
  async torznab(params, { pages = 2, debut = 0 } = {}) {
    const cle = this.cle();
    if (!cle) throw erreur("passkey YggReborn absente (Réglages -> Clés)");
    const tous = [], vus = new Set();
    for (let n = debut; n < debut + pages; n++) {
      const url = `${YGG_API}?${new URLSearchParams({ ...params, apikey: cle, limit: "50", offset: String(n * 50) })}`;
      const rep = await fileYgg(() => avecDelai(url, { headers: { Accept: "application/rss+xml, application/xml, */*", "User-Agent": UA } }), { attendrePause: false });
      if (rep.status === 401 || rep.status === 403) throw erreur("passkey YggReborn refusée");
      if (!rep.ok) throw erreur(`YggReborn répond une erreur (HTTP ${rep.status})`);
      const xml = await rep.text();
      if (!/<rss|<channel/i.test(xml)) throw erreur("YggReborn ne répond pas en Torznab (passkey refusée ?)");
      const blocs = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
      let nouveaux = 0;
      for (const it of blocs) {
        const page = balise(it, "comments");
        const id = (page.match(/\/torrent\/(\d+)/) || [])[1] || null;
        const hash = String(attr(it, "infohash") || "").toLowerCase();
        const x = { titre: balise(it, "title"), taille: Number(attr(it, "size") || balise(it, "size")) || 0, seeders: Number(attr(it, "seeders") ?? -1),
          hash: /^[0-9a-f]{40}$/.test(hash) ? hash : null, page: id ? `${YGG_SITE}/torrent/${id}` : null, ref: id,
          lien: decodeXml((it.match(/<enclosure[^>]*url="([^"]+)"/) || [])[1] || balise(it, "link")), tmdb: Number(attr(it, "tmdbid")) || null, ...extras(it) };
        const k = x.hash || x.ref || x.titre;
        if (!x.titre || vus.has(k)) continue;
        vus.add(k); tous.push(x); nouveaux++;
      }
      if (blocs.length < 50 || !nouveaux) break;
    }
    return tous;
  },
  // capacités Torznab (catégories), pour la surveillance des nouveautés (lot vitesse C) : une requête, au rythme du tracker
  async caps() {
    const rep = await fileYgg(() => avecDelai(`${YGG_API}?${new URLSearchParams({ t: "caps", apikey: this.cle() })}`, { headers: { "User-Agent": UA } }), { attendrePause: false });
    if (!rep.ok) throw erreur(`YggReborn répond une erreur (HTTP ${rep.status})`);
    return rep.text();
  },
  parPage: 50,
  // MediaInfo de la fiche : le NFO de l'uploader (session du site nécessaire)
  async fiche(v) {
    const cookie = this.cookie();
    if (!cookie) throw erreur("cookie de session YggReborn absent", "arret");
    if (!v.ref) throw erreur("fiche YggReborn inconnue", "absente");
    const rep = await fileYgg(() => avecDelai(`${YGG_SITE}/torrent/${v.ref}/nfo.txt`, { redirect: "manual", headers: { Cookie: cookie, "User-Agent": UA, Accept: "text/plain,*/*" } }));
    majCookies(rep);
    if (rep.status >= 300 && rep.status < 400 || rep.status === 401) throw erreur("session YggReborn expirée : recopie le cookie dans Réglages -> Clés", "arret");
    if (rep.status === 404 || rep.status === 410) throw erreur("fiche YggReborn introuvable", "absente");
    if (rep.status === 403 || rep.status === 503) throw erreur("YggReborn bloque la lecture des fiches (protection Cloudflare)", "arret");
    if (!rep.ok) throw erreur(`YggReborn : erreur HTTP ${rep.status}`);
    const texte = await rep.text();
    if (/<html|<!doctype/i.test(texte.slice(0, 400))) throw erreur("YggReborn renvoie une page au lieu du NFO (session expirée ?)", "arret");
    return { texte, nom: v.titre };
  },
  async telecharger(v) {
    if (!v.lien) throw erreur("lien de téléchargement YggReborn inconnu : relance la recherche");
    const rep = await fileYgg(() => avecDelai(v.lien, { headers: { "User-Agent": UA } }), { torrent: true, attendrePause: false });
    if (!rep.ok) throw erreur(`YggReborn : téléchargement refusé (HTTP ${rep.status})`);
    return Buffer.from(await rep.arrayBuffer());
  },
};

// ---------- TR4KER ----------
const TR4KER = process.env.TR4KER_URL || "https://tr4ker.net";
const fileTr4ker = rythmeur("TR4KER");
const TR4KER_FERME = process.env.TR4KER_ACTIF !== "1"; // 01/12/2026 : TR4KER a fermé ; masqué partout (TR4KER_ACTIF=1 pour le réactiver)
const tr4ker = {
  id: "tr4ker", nom: "TR4KER", court: "TR4KER",
  cle: () => (TR4KER_FERME ? "" : String(config.secrets().tr4kerCle || "").trim()), // site fermé le 30/11/2026 : jamais interrogé
  disponible() { return !!this.cle(); },
  fichesPossibles() { return !!this.cle(); },
  etat: () => fileTr4ker.etat(),
  async torznab(params, { pages = 2, debut = 0 } = {}) {
    const cle = this.cle();
    if (!cle) throw erreur("clé TR4KER absente (Réglages -> Clés)");
    const tous = [], vus = new Set();
    for (let n = debut; n < debut + pages; n++) {
      const url = `${TR4KER}/api/?${new URLSearchParams({ ...params, apikey: cle, limit: "100", offset: String(n * 100) })}`;
      const rep = await fileTr4ker(() => avecDelai(url, { headers: { Accept: "application/rss+xml, application/xml, */*" } }), { attendrePause: false });
      if (rep.status === 401 || rep.status === 403) throw erreur("clé TR4KER refusée");
      if (!rep.ok) throw erreur(`TR4KER répond une erreur (HTTP ${rep.status})`);
      const xml = await rep.text();
      const blocs = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
      let nouveaux = 0;
      for (const it of blocs) {
        const page = balise(it, "guid") || balise(it, "comments");
        const slug = (page.match(/\/torrent\/([^/?#]+)/) || [])[1] || null;
        const hash = String(attr(it, "infohash") || "").toLowerCase();
        const x = { titre: balise(it, "title"), taille: Number(attr(it, "size")) || Number((it.match(/<enclosure[^>]*length="(\d+)"/) || [])[1]) || 0,
          seeders: Number(attr(it, "seeders") ?? -1), hash: /^[0-9a-f]{40}$/.test(hash) ? hash : null, tmdb: Number(attr(it, "tmdbid")) || null,
          page: slug ? `${TR4KER}/torrent/${slug}` : null, ref: slug, ...extras(it) };
        const k = x.hash || x.ref || x.titre;
        if (!x.titre || vus.has(k)) continue;
        vus.add(k); tous.push(x); nouveaux++;
      }
      if (blocs.length < 100 || !nouveaux) break;
    }
    return tous;
  },
  async caps() {
    const rep = await fileTr4ker(() => avecDelai(`${TR4KER}/api/?${new URLSearchParams({ t: "caps", apikey: this.cle() })}`), { attendrePause: false });
    if (!rep.ok) throw erreur(`TR4KER répond une erreur (HTTP ${rep.status})`);
    return rep.text();
  },
  parPage: 100,
  async fiche(v) {
    if (!v.ref) throw erreur("fiche TR4KER inconnue", "absente");
    const rep = await fileTr4ker(() => avecDelai(`${TR4KER}/api/torrents/${encodeURIComponent(v.ref)}`, { headers: { "X-Api-Key": this.cle(), Accept: "application/json" } }));
    if (rep.status === 401 || rep.status === 403) throw erreur("clé TR4KER refusée pour les fiches", "arret");
    if (rep.status === 404 || rep.status === 410) throw erreur("fiche TR4KER introuvable", "absente");
    if (!rep.ok) throw erreur(`TR4KER : erreur HTTP ${rep.status}`);
    const j = await rep.json();
    return { texte: j.nfo || "", nom: j.name || v.titre };
  },
  async telecharger(v) {
    if (!v.ref) throw erreur("fiche TR4KER inconnue : relance la recherche");
    const rep = await fileTr4ker(() => avecDelai(`${TR4KER}/api/torrents/${encodeURIComponent(v.ref)}/download`, { headers: { "X-Api-Key": this.cle() } }), { torrent: true, attendrePause: false });
    if (!rep.ok) throw erreur(`TR4KER : téléchargement refusé (HTTP ${rep.status})`);
    return Buffer.from(await rep.arrayBuffer());
  },
};

// ---------- V3X (28/11/2026) ----------
const V3X_API = process.env.V3X_API || "https://api.v3x.club";
const V3X_REPLI = process.env.V3X_REPLI || "https://api.v3x.tw";
const V3X_SITE = process.env.V3X_SITE || "https://v3x.club";
// 29/11/2026 : 450 requêtes par heure au plus pour V3X (recherches, NFO, .torrent ensemble), au lieu des 200 communs :
// 75 % des 10 requêtes/min accordées par le staff ; jamais plus, même si V3X_PAR_HEURE est monté.
const fileV3x = rythmeur("V3X", { ecartMin: 6, parHeure: Math.min(450, Math.max(1, Number(process.env.V3X_PAR_HEURE ?? 450))) });
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const V3X_ECART_NFO = Math.max(8, Number(process.env.V3X_ECART_NFO ?? 8)); // secondes entre deux NFO (10/min au plus sur le site ; 75 %)
let v3xDernierNfo = 0;
let v3xHote = V3X_API; // passe sur le repli après une erreur réseau, revient à l'adresse principale au bout d'une heure
let v3xRepliLe = 0;
async function v3xFetch(chemin, o = {}) {
  if (v3xHote !== V3X_API && Date.now() - v3xRepliLe > 3600 * 1000) v3xHote = V3X_API;
  try { return await avecDelai(v3xHote + chemin, o); }
  catch (e) {
    if (/pas de réponse/.test(e.message) && v3xHote === V3X_API) throw e; // délai dépassé : pas de deuxième essai tout de suite
    const autre = v3xHote === V3X_API ? V3X_REPLI : V3X_API;
    const r = await avecDelai(autre + chemin, o); // l'autre adresse (même requête, même file : c'est l'essai de cette requête)
    v3xHote = autre; v3xRepliLe = Date.now();
    journal(`V3X : ${new URL(autre).hostname} utilisé (${e.message}).`);
    return r;
  }
}
const v3x = {
  id: "v3x", nom: "V3X", court: "V3X",
  cle: () => String(config.secrets().v3xCle || "").trim(),
  disponible() { return !!this.cle(); },
  fichesPossibles() { return !!this.cle(); }, // NFO par la route /torznab/nfo, avec la clé (29/11/2026) ; jamais de cookie de session
  etat: () => fileV3x.etat(),
  async torznab(params, { pages = 2, debut = 0 } = {}) {
    const cle = this.cle();
    if (!cle) throw erreur("clé V3X absente (Réglages -> Clés)");
    const tous = [], vus = new Set();
    for (let n = debut; n < debut + pages; n++) {
      const chemin = `/torznab/api?${new URLSearchParams({ ...params, limit: "100", offset: String(n * 100) })}`;
      const rep = await fileV3x(() => v3xFetch(chemin, { headers: { Accept: "application/rss+xml, application/xml, */*", Authorization: `Bearer ${cle}`, "User-Agent": "LibraryScore" } }), { attendrePause: false });
      if (rep.status === 401 || rep.status === 403) throw erreur("clé V3X refusée (droits « Torznab/RSS (lecture) » ?)");
      if (!rep.ok) throw erreur(`V3X répond une erreur (HTTP ${rep.status})`);
      const xml = await rep.text();
      if (!/<rss|<channel/i.test(xml)) throw erreur("V3X ne répond pas en Torznab");
      const blocs = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
      let nouveaux = 0;
      for (const it of blocs) {
        const page = balise(it, "guid") + " " + balise(it, "comments") + " " + decodeXml((it.match(/<enclosure[^>]*url="([^"]+)"/) || [])[1] || balise(it, "link"));
        const id = (page.match(UUID) || [])[0] || null;
        const hash = String(attr(it, "infohash") || "").toLowerCase();
        const fv = (nom) => { const x = Number(attr(it, nom)); return Number.isFinite(x) ? x : null; };
        const x = { titre: balise(it, "title"), taille: Number(attr(it, "size")) || Number((it.match(/<enclosure[^>]*length="(\d+)"/) || [])[1]) || Number(balise(it, "size")) || 0,
          seeders: Number(attr(it, "seeders") ?? -1), hash: /^[0-9a-f]{40}$/.test(hash) ? hash : null, tmdb: Number(attr(it, "tmdbid")) || null,
          page: id ? `${V3X_SITE}/torrents/${id}` : null, ref: id ? id.toLowerCase() : null, ...extras(it),
          ...(fv("downloadvolumefactor") != null && fv("downloadvolumefactor") !== 1 ? { dl: fv("downloadvolumefactor") } : {}),
          ...(fv("uploadvolumefactor") != null && fv("uploadvolumefactor") !== 1 ? { ul: fv("uploadvolumefactor") } : {}) };
        const k = x.hash || x.ref || x.titre;
        if (!x.titre || vus.has(k)) continue;
        vus.add(k); tous.push(x); nouveaux++;
      }
      if (blocs.length < 100 || !nouveaux) break;
    }
    return tous;
  },
  async caps() {
    const rep = await fileV3x(() => v3xFetch(`/torznab/api?t=caps`, { headers: { Authorization: `Bearer ${this.cle()}`, "User-Agent": "LibraryScore" } }), { attendrePause: false });
    if (!rep.ok) throw erreur(`V3X répond une erreur (HTTP ${rep.status})`);
    return rep.text();
  },
  parPage: 100,
  // NFO de la fiche (29/11/2026) : route Torznab officielle ; 204 = fiche sans NFO (gardée « absente », redemandée dans 30 jours).
  // 8 s au moins entre deux NFO (limite du site : 10 par minute) ; l'attente se fait avant la file, pour ne pas retenir les recherches.
  async fiche(v) {
    if (!v.ref || !UUID.test(v.ref)) throw erreur("fiche V3X inconnue", "absente");
    const cle = this.cle();
    if (!cle) throw erreur("clé V3X absente (Réglages -> Clés)", "arret");
    const reste = V3X_ECART_NFO - (Date.now() - v3xDernierNfo) / 1000;
    if (reste > 0) await attendre(reste);
    const rep = await fileV3x(() => { v3xDernierNfo = Date.now(); return v3xFetch(`/torznab/nfo?${new URLSearchParams({ id: v.ref })}`, { headers: { Accept: "text/plain, */*", Authorization: `Bearer ${cle}`, "User-Agent": "LibraryScore" } }); });
    if (rep.status === 204) return { texte: "", nom: v.titre };
    if (rep.status === 401 || rep.status === 403) throw erreur("clé V3X refusée pour les NFO (droits « Torznab/RSS (lecture) » ?)", "arret");
    if (rep.status === 404 || rep.status === 410) throw erreur("fiche V3X introuvable", "absente");
    if (!rep.ok) throw erreur(`V3X : erreur HTTP ${rep.status} sur le NFO`);
    const texte = await rep.text();
    if (/^\s*(<html|<!doctype|\{)/i.test(texte.slice(0, 400))) throw erreur("V3X ne renvoie pas le NFO en texte brut (route changée ?)", "arret");
    return { texte, nom: v.titre };
  },
  async telecharger(v) {
    if (!v.ref || !UUID.test(v.ref)) throw erreur("fiche V3X inconnue : relance la recherche");
    const cle = this.cle();
    if (!cle) throw erreur("clé V3X absente (Réglages -> Clés)");
    const rep = await fileV3x(() => v3xFetch(`/torznab/download?${new URLSearchParams({ id: v.ref, apikey: cle })}`, { headers: { Authorization: `Bearer ${cle}`, "User-Agent": "LibraryScore" } }), { torrent: true, attendrePause: false });
    if (rep.status === 401 || rep.status === 403) throw erreur("V3X : téléchargement refusé (clé ?)");
    if (!rep.ok) throw erreur(`V3X : téléchargement refusé (HTTP ${rep.status})`);
    const buf = Buffer.from(await rep.arrayBuffer());
    if (buf[0] === 0x64) require("./regle-v3x.js").noterTorrent(buf); // règle des 48 h : ce torrent est sur V3X (regle-v3x.js)
    return buf;
  },
};

// ---------- Tests (Réglages -> Clés) : une requête ----------
async function tester(quel, cle, cookie) {
  try {
    if (quel === "ygg") {
      if (!cle) return { ok: false, texte: "Saisis d'abord la passkey" };
      const rep = await fileYgg(() => avecDelai(`${YGG_API}?${new URLSearchParams({ t: "caps", apikey: cle })}`, { headers: { "User-Agent": UA } }), { attendrePause: false });
      const t = await rep.text();
      if (!rep.ok || !/<caps/i.test(t)) return { ok: false, texte: `Passkey refusée par YggReborn (HTTP ${rep.status})` };
      if (!cookie) return { ok: true, texte: "Passkey valide · sans cookie : notes estimées d'après le nom" };
      const r2 = await fileYgg(() => avecDelai(`${YGG_SITE}/torrents`, { redirect: "manual", headers: { Cookie: nettoyerCookie(cookie), "User-Agent": UA } }), { attendrePause: false });
      if (r2.status === 200) return { ok: true, texte: "Passkey et cookie valides" };
      return { ok: false, texte: r2.status === 403 || r2.status === 503 ? "Passkey valide · cookie bloqué par Cloudflare" : "Passkey valide · cookie refusé (session expirée ?)" };
    }
    if (quel === "tr4ker") {
      if (!cle) return { ok: false, texte: "Saisis d'abord la clé" };
      const rep = await fileTr4ker(() => avecDelai(`${TR4KER}/api/?${new URLSearchParams({ t: "caps", apikey: cle })}`), { attendrePause: false });
      const t = await rep.text();
      return rep.ok && /<caps/i.test(t) ? { ok: true, texte: "Clé valide" } : { ok: false, texte: `Clé refusée par TR4KER (HTTP ${rep.status})` };
    }
    if (quel === "v3x") {
      if (!cle) return { ok: false, texte: "Saisis d'abord la clé" };
      const rep = await fileV3x(() => v3xFetch(`/torznab/api?t=caps`, { headers: { Authorization: `Bearer ${cle}`, "User-Agent": "LibraryScore" } }), { attendrePause: false });
      const t = await rep.text();
      return rep.ok && /<caps/i.test(t) ? { ok: true, texte: "Clé valide · NFO (MediaInfo) des fiches lus avec cette clé, 10 par minute au plus" }
        : { ok: false, texte: rep.status === 401 || rep.status === 403 ? "Clé refusée par V3X (droits « Torznab/RSS (lecture) » ?)" : `Clé refusée par V3X (HTTP ${rep.status})` };
    }
    return { ok: false, texte: "tracker inconnu" };
  } catch (e) { return { ok: false, texte: /injoignable|pas de réponse/.test(e.message) ? e.message : `injoignable : ${cause(e)}` }; }
}

// Visite d'entretien de la session YggReborn (une page) : garde la session vivante et ses cookies à jour.
// -> { ok } ou { ok: false, expiree, texte }. Appelée au plus une fois par jour par recherche-c411.js, seulement avec un cookie.
let derniereVisite = 0;
async function entretenirYgg() {
  const cookie = ygg.cookie();
  if (!cookie || !ygg.cle() || fileYgg.etat().pause) return null; // pas de visite pendant une pause (429)
  derniereVisite = Date.now();
  try {
    const rep = await fileYgg(() => avecDelai(`${YGG_SITE}/torrents`, { redirect: "manual", headers: { Cookie: cookie, "User-Agent": UA } }));
    majCookies(rep);
    if (rep.status === 200) return { ok: true };
    if (rep.status === 403 || rep.status === 503) return { ok: false, texte: "YggReborn bloque la visite (protection Cloudflare)" };
    return { ok: false, expiree: true, texte: "session YggReborn expirée : recopie le cookie dans Réglages -> Clés" };
  } catch (e) { return { ok: false, texte: cause(e) }; }
}
const visiteRecente = (ms) => Date.now() - derniereVisite < ms;

const TRACKERS = { ygg, tr4ker, v3x };
module.exports = { TRACKERS, tester, decodeXml, entretenirYgg, visiteRecente, nettoyerCookie, cause, brancherJournal, RYTHME, _rythmeur: rythmeur };
