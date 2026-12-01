// actions.js
// Les options du menu, décrites pour l'interface web (server.js).
// Chaque action : textes, script à lancer, prérequis, paramètres éventuels.
//
// prerequis(ctx)            -> null si on peut lancer, sinon le message à afficher
// parametres                -> réglages proposés dans la page avant de lancer (cases, choix)
// arguments(ctx, valeurs)   -> arguments donnés au script, selon les réglages (ou les valeurs envoyées par une page, ex. Ma bibliothèque)
// avant(ctx, valeurs)       -> préparation faite par le serveur juste avant de lancer (renvoie un texte)
// resultat                  -> page HTML produite, ouverte depuis l'interface
//
// Lot 4c : case « Simuler » (SIMULER) pour Ajouter à qBittorrent et Remplacer. premiereFois : la case est cochée tant que
// l'action n'a jamais été lancée sur cette installation (journaux/actions-lancees.json, tenu par server.js), décochée ensuite.

const fs = require("fs");
const path = require("path");

// Lot 4d : l'outil diffusé n'a pas tous les scripts (Préparer les uploads, Mes Zen, Réorganiser les séries restent sur l'installation d'origine).
// Une action dont le script est absent du dossier du code n'est pas proposée ; un groupe sans action n'est pas affiché.
const CODE = path.join(__dirname, "..");
const present = (script) => fs.existsSync(path.join(CODE, script));
const AVEC_UPLOADS = present("preparer-uploads.js");
// 18/11/2026 : le cross-seed (« Chercher sur C411 », « Ajouter à qBittorrent ») reste sur l'installation d'origine ; l'outil
// diffusé (LibraryScore) ne l'a pas. Sans lui, pas d'état C411 dans la base ni de dossier de .torrent trouvés à montrer.
const AVEC_CROSS_SEED = present("chercher-c411.js");
// Mise à jour automatique de la base : texte de reglages.json « majBaseAuto » (ex. "chaque dimanche à 23 h 30"), écrit par
// Réglages, étape « Automatismes » (15/11/2026 : c'est l'interface qui la lance, voir server.js). Sans réglage : rien n'est promis.
let MAJ_AUTO = "";
try { MAJ_AUTO = String(require(path.join(CODE, "config.js")).reglages().majBaseAuto || "").trim(); } catch (e) { /* réglages illisibles */ }

// Lot 4b : qBittorrent et les dossiers Films / Séries sont facultatifs (assistant de configuration). Une action qui en a
// besoin le dit, au lieu d'échouer en route. ctx.sansQbit et ctx.sansDossiers viennent de server.js (réglages).
const SANS_QBIT = "qBittorrent n'est pas configuré : Réglages (lien de l'accueil), étape « qBittorrent ».";
const SANS_DOSSIERS = "Aucun dossier Films / Séries n'est configuré : Réglages (lien de l'accueil), étape « Dossiers ».";
const SIMULER = { id: "simuler", type: "case", premiereFois: true, libelle: "Simuler : montrer ce qui serait fait, sans rien modifier (ni fichier, ni qBittorrent)" };
const besoin = (ctx, { qbit = true, dossiers = true } = {}) => (dossiers && ctx.sansDossiers ? SANS_DOSSIERS : qbit && ctx.sansQbit ? SANS_QBIT : null);

const TOUTES = [
  // ---------------- Base de données du NAS ----------------
  {
    id: "base", groupe: "base", titre: "Mettre à jour la base du NAS", court: AVEC_CROSS_SEED ? "Identification, caractéristiques, état qBittorrent et C411" : "Identification, caractéristiques, état qBittorrent",
    explication: [
      "Relit la liste des fichiers de Films et Séries et analyse SEULEMENT les nouveaux ou modifiés (MediaInfo + TMDB).",
      AVEC_CROSS_SEED ? "Reconnaît les fichiers renommés ou déplacés, met à jour leur état dans qBittorrent et sur C411 (recherches déjà faites)"
        : "Reconnaît les fichiers renommés ou déplacés et met à jour leur état dans qBittorrent (en partage ou non).",
      AVEC_UPLOADS ? "et reprend tes corrections de la page « Préparer les uploads ». Aucune requête à C411. Ne modifie rien." : "Aucune requête à C411. Ne modifie rien.",
    ],
    avant: ["Clé TMDB enregistrée (et identifiants qBittorrent, si tu l'utilises).","Le premier lancement analyse tout le NAS (MediaInfo lit seulement le début des fichiers) : compter un moment."],
    apres: [MAJ_AUTO ? `Lancée automatiquement ${MAJ_AUTO} (si l'interface est démarrée).` : "À relancer quand des fichiers arrivent (ou automatiquement : Réglages, étape « Automatismes »)."],
    script: "base-nas.js",
    prerequis: (ctx) => besoin(ctx, { qbit: false }),
    parametres: [{ id: "complet", type: "case", libelle: "Tout réanalyser (après une amélioration de la reconnaissance, ou en cas de doute)" }],
    arguments: (ctx, v) => (v.complet ? ["complet"] : []),
  },
  // ---------------- À partir des fichiers du NAS (parcours conseillé) ----------------
  {
    id: "chercher", groupe: "nas", titre: "Chercher sur C411", court: "Les torrents faits de tes fichiers",
    explication: [
      "Part de la base du NAS : chaque fichier pas encore dans qBittorrent est cherché sur C411 par sa fiche TMDB (celle de la base), sinon par son nom.",
      "Compare à l'octet près, d'après la fiche de chaque release : seuls les .torrent qui correspondent sont téléchargés.",
      "Séries : demandées une fois pour toutes leurs saisons ; gardés les torrents qui contiennent ta saison et ceux faits seulement de tes épisodes (épisodes seuls, intégrales).",
      "Note aussi le résultat le plus proche de chaque fichier sans version identique (pour « Presque identiques »). Ne modifie rien. Reprend là où il s'était arrêté.",
    ],
    avant: ["Base du NAS à jour (ou cocher « Mettre à jour la base d'abord »).", "Identifiants qBittorrent et clé API C411. Rythme : 75 % des limites de C411."],
    apres: ["Trouvés -> « Ajouter à qBittorrent »."],
    script: "chercher-c411.js",
    prerequis: (ctx) => besoin(ctx) || (fs.existsSync(ctx.d("base-nas.json")) ? null : "Lance d'abord « Mettre à jour la base du NAS »."),
    parametres: [
      { id: "majBase", type: "case", libelle: /dimanche/.test(MAJ_AUTO) ? "Mettre à jour la base du NAS d'abord (fichiers ajoutés depuis dimanche)" : "Mettre à jour la base du NAS d'abord (fichiers ajoutés depuis sa dernière mise à jour)" },
      { id: "relancer", type: "case", libelle: "Refaire aussi les recherches déjà faites sans résultat" },
      { id: "series", type: "case", libelle: "Séries déjà en partage : chercher aussi leurs autres torrents faits des mêmes fichiers (saisons, épisodes, intégrales)" },
    ],
    arguments: (ctx, v) => [...(v.majBase ? ["maj-base"] : []), ...(v.relancer ? ["relancer"] : []), ...(v.series ? ["series"] : [])],
  },
  {
    id: "ajouter", groupe: "nas", titre: "Ajouter à qBittorrent", court: "Les torrents trouvés, pointés sur tes fichiers",
    explication: [
      "Ajoute directement dans qBittorrent (à l'arrêt) chaque torrent trouvé par « Chercher sur C411 », ses fichiers pointés sur TES fichiers du NAS",
      "(même taille exacte). Tes fichiers ne sont ni renommés ni déplacés. Puis lance la vérification. Plus de dossier surveillé ni de réglage à décocher.",
      "« Associer » : les torrents arrêtés déjà dans qBittorrent (ajoutés à la main) dont les fichiers sont sur le NAS ; tu confirmes chacun.",
      "« Presque identiques » : fichier proche d'une release C411 (écart ≤ 1 %) ; ajouté sur ton fichier et vérifié, gardé s'il reste ≤ 500 Mo à télécharger ; tu choisis lesquels démarrer.",
      "« Simuler » : la liste de ce qui serait ajouté, associé et vérifié ; rien n'est envoyé à qBittorrent, la file d'attente reste telle quelle.",
    ],
    avant: ["Avoir lancé « Chercher sur C411 ».", "La vérification relit les fichiers sur le NAS : compter environ 1 h par 300 Go."],
    apres: ["Avec « Démarrer » : ceux à 100 % sont démarrés à la fin des vérifications. Sinon : les démarrer dans qBittorrent.", "Puis « Mettre à jour la base du NAS » pour les voir en partage."],
    script: "ajouter-qbit.js",
    prerequis: (ctx) => besoin(ctx),
    parametres: [
      { id: "demarrer", type: "case", libelle: "Démarrer ceux vérifiés à 100 % (l'action attend la fin des vérifications)" },
      { id: "completer", type: "case", libelle: "Ajouter aussi les torrents qui contiennent des épisodes qui te manquent (ils seront téléchargés au démarrage)" },
      { id: "associer", type: "case", libelle: "Associer aussi les torrents arrêtés déjà dans qBittorrent (ajoutés à la main)" },
      { id: "proches", type: "case", libelle: "Presque identiques : tester les fichiers proches d'une release C411" },
      SIMULER,
    ],
    arguments: (ctx, v) => [...["demarrer", "completer", "associer", "proches"].filter((k) => v[k]), ...(v.simuler ? ["simulation"] : [])],
  },
  {
    id: "10", groupe: "uploads", titre: "Préparer les uploads", court: "Titres C411 des fichiers absents de C411",
    explication: [
      "Prend les fichiers du NAS cherchés sur C411 sans version identique, et absents de qBittorrent.",
      "Lit leurs infos techniques (MediaInfo), le titre français (TMDB) et le nom d'origine, puis propose le titre C411.",
      "Vérifie les règles contrôlables et classe : Prêt / À vérifier / Mis de côté / Non publiable. Ne renomme rien.",
    ],
    avant: ["Avoir lancé « Chercher sur C411 ».", "Identifiants qBittorrent, clé TMDB, clé C411 (catalogue)."],
    apres: ["Copier le titre depuis la page dans le formulaire d'upload, en DERNIER (après la création du .torrent).", "Enregistrer tes corrections avec le bouton bleu de la page."],
    script: "preparer-uploads.js", resultat: "preparer-uploads.html",
    prerequis: (ctx) => besoin(ctx) || (fs.existsSync(ctx.d("nas-recherches.json")) || fs.existsSync(ctx.d("anciens-torrents.json")) || ctx.nb("introuvables") ? null : "Aucune recherche sans résultat : lance d'abord « Chercher sur C411 »."),
  },
  {
    id: "16", groupe: "uploads", titre: "Remplacer", court: "Mettre à la corbeille les anciennes versions",
    explication: [
      "Part des torrents réellement TÉLÉCHARGÉS (ces 30 derniers jours, ou ajoutés depuis la page Rechercher) et les identifie par leur fiche TMDB :",
      "notée par la page Rechercher (sûr), sinon celle de leurs fichiers dans la base du NAS, sinon d'après leur nom (« oui » en entier exigé).",
      "Anciennes versions = fichiers de la base avec la même fiche (saisons : seulement les épisodes présents dans le nouveau pack). Le plus récent est gardé.",
      "Hors partage : l'ancien fichier va dans la corbeille de son dossier (.corbeille-scripts, une par dossier des réglages ; vidées chaque jour vers 4 h des fichiers de plus de 7 jours, réglable). Films : durées comparées.",
      "Œuvre suivie (téléchargement automatique) : un ancien fichier noté sous 50 (réglable) est supprimé définitivement si le nouveau est vérifié (100 %, contrôlé par qBittorrent, complet, même durée, bonne œuvre) ; sinon corbeille. Le sort de chaque fichier est affiché avant la confirmation.",
      "En partage : le torrent est retiré de qBittorrent (copie du .torrent dans torrents-retires) et ses fichiers vont à la corbeille, s'il ne contient que d'anciennes versions de l'œuvre.",
      "Un torrent non identifié est seulement signalé : l'ajouter depuis la page Rechercher, ou mettre la base à jour, puis relancer.",
      "« Simuler » : les questions sont affichées avec la réponse « oui » supposée, pour voir tout ce qui partirait ; rien n'est déplacé, retiré ni effacé.",
    ],
    avant: ["Nouvelles versions terminées à 100 % dans qBittorrent.", `Base du NAS${MAJ_AUTO ? ` (mise à jour ${MAJ_AUTO.replace(/ à .*$/, "")})` : " à jour"} ; identifiants qBittorrent ; clé TMDB enregistrée.`],
    apres: ["Vérifier dans Plex, puis « Vider la corbeille » des bibliothèques Films et Séries.", "La place se libère quand la corbeille des scripts est vidée : chaque jour vers 4 h (fichiers de plus de 7 jours), ou au lancement complet de Remplacer."],
    script: "remplacer-films.js",
    prerequis: (ctx) => besoin(ctx),
    parametres: [SIMULER],
    // lot 3d : « Remplacer l'ancienne » de Ma bibliothèque lance Remplacer pour une seule œuvre (valeurs.oeuvre = "movie|123" ou "tv|456")
    // (sans case « Simuler » : ce bouton fait toujours le vrai remplacement)
    arguments: (ctx, v) => [...(/^(movie|tv)\|\d+$/.test(String(v.oeuvre || "")) ? [`oeuvre=${v.oeuvre}`] : []), ...(v.simuler ? ["simulation"] : [])],
  },
  // ---------------- Séries et compléments ----------------
  {
    id: "reorg", groupe: "autres", titre: "Réorganiser les séries", court: "Séries/<Titre>/Saison N",
    explication: [
      "Range chaque série en Séries/<Titre TMDB>/Saison N (Animés : Séries/Animés/<Titre>/Saison N), d'après la base du NAS.",
      "Torrents en partage : déplacés et renommés par qBittorrent (le seed continue). Fichiers hors partage : déplacés directement (instantané).",
      "Sans « Appliquer » : SIMULATION, rien ne bouge, page avec le plan (tu peux y exclure des séries).",
      "Fichier utilisé par plusieurs torrents, destination déjà prise : laissé en place et signalé.",
    ],
    avant: ["Base du NAS à jour.", "Lancer d'abord la simulation et relire la page.", "Plex : « Vider la corbeille automatiquement après chaque analyse » DÉCOCHÉ."],
    apres: ["Plex : « Analyser la bibliothèque » Séries TV et Animés, puis « Mettre à jour la base du NAS »."],
    script: "reorganiser-series.js", resultat: "reorganisation-series.html",
    parametres: [
      { id: "appliquer", type: "case", libelle: "Appliquer (sinon simulation : rien ne bouge)" },
      { id: "annuler", type: "case", libelle: "Annuler plutôt la dernière réorganisation" },
    ],
    arguments: (ctx, v) => [v.annuler ? "annuler" : v.appliquer ? "appliquer" : "simulation"],
    prerequis: (ctx) => besoin(ctx) || (fs.existsSync(ctx.d("base-nas.json")) ? null : "Lance d'abord « Mettre à jour la base du NAS »."),
  },
  {
    id: "14", groupe: "autres", titre: "Mes Zen", court: "Estimation des gains (Tanker)",
    explication: ["Calcule la note de chaque torrent C411 et les Zen par jour avec les barèmes de ta classe (Tanker), aujourd'hui et dans 7, 30, 90 et 180 jours.",
      "Donne aussi T, S, I et B à comparer avec le calculateur de ta page « Mes Zen » sur C411, et le calcul en Swarm Keeper pour comparaison. Ne modifie rien."],
    avant: ["Identifiants qBittorrent. Aucune requête à C411."],
    apres: ["Comparer avec ta page « Mes Zen » sur C411."],
    script: "zen.js", resultat: "zen.html",
    prerequis: (ctx) => besoin(ctx, { dossiers: false }),
  },
];

const ACTIONS = TOUTES.filter((a) => present(a.script));
const avec = (id) => ACTIONS.some((a) => a.id === id);
const GROUPES = [
  { id: "base", titre: "Base de données du NAS", note: "Chaque fichier identifié une fois : les autres outils s'appuieront dessus." },
  { id: "nas", titre: "Partager les fichiers du NAS", note: "Le parcours : « Chercher sur C411 », puis « Ajouter à qBittorrent »." },
  { id: "uploads", titre: AVEC_UPLOADS ? "Uploads et remplacements" : "Remplacements" },
  { id: "autres", titre: avec("reorg") && avec("14") ? "Séries et Zen" : avec("reorg") ? "Séries" : "Zen" },
].filter((g) => ACTIONS.some((a) => a.groupe === g.id));

const DOSSIERS_ETAT = AVEC_CROSS_SEED ? [
  ["torrents-trouves", "trouvés sur C411, à ajouter à qBittorrent"],
] : [];

const PAGES = [
  ["preparer-uploads.html", "Préparer les uploads"],
  ["reorganisation-series.html", "Réorganiser les séries"],
  ["zen.html", "Mes Zen"],
].filter(([fichier]) => ACTIONS.some((a) => a.resultat === fichier));

module.exports = { ACTIONS, GROUPES, DOSSIERS_ETAT, PAGES, AVEC_CROSS_SEED };
