// theme.js — mode jour / nuit et décor de fond des pages de l'interface (couleurs et animations dans theme.css).
// Chargé dans le <head> de chaque page, avant l'affichage : pas de « flash » de l'autre mode.
// Le ciel suit la vraie journée du lieu choisi dans Réglages (sans réglage : Paris ; lever et coucher calculés dans le navigateur, sans Internet) :
//   - le soir, le soleil descend à droite à partir de 1 h 30 avant le coucher et touche l'horizon à l'heure réelle du coucher ;
//     la lumière se réchauffe à droite, la lune apparaît pâle à gauche et monte en arc pendant que la nuit gagne le ciel depuis la gauche ;
//   - le matin, l'inverse : la lune redescend à droite en pâlissant, l'aube point à gauche, le soleil sort de l'horizon à l'heure du lever.
// Tuiles et texte : mode nuit 2 min après le coucher, mode jour 36 min avant le lever (quand le côté gauche du ciel bascule), fondu de 7 s.
// Bouton : force l'autre mode (soirée ou matinée rejouée en 7 s) jusqu'à ce que le vrai ciel le rejoigne.
// Ouverture de l'accueil : si le mode a changé depuis la dernière visite, ce qui s'est passé est rejoué en 7 s.
//
// Décor : plage le jour (soleil, mer, sable), lune et étoiles la nuit, sous un voile de la couleur du fond.
//   - une grosse vague monte sur la plage toutes les 1 à 2 minutes, et une mini-vague 10 s après la fin de la précédente
//     (annoncée par une ligne qui roule depuis le large ; elle arrive presque partout en même temps, depuis 2 ou 3 points, avec un léger décalage irrégulier) ;
//   - plage en forme de baie (la mer avance au centre), ciel en léger dégradé, brume d'horizon, mer en perspective
//     (plus pâle au loin, petites vagues serrées vers l'horizon qui dérivent très lentement, en CSS : aucun calcul) ;
//   - un événement rare toutes les 2 à 6 minutes, un seul à la fois :
//       jour : crabe, mouette, voilier, lueur du soleil ; nuit : dauphin, chalutier, satellite, étoile filante.
//   Tout est calculé par le navigateur, seulement pendant l'animation : aucun travail pour le serveur.
//   Rien ne bouge si l'onglet est caché ou si l'appareil demande de réduire les animations.
//   Pour essayer depuis la console du navigateur : evenementDecor("dauphin"), evenementDecor("vague")...
//
// Décor masqué (lot 4b, réglage « Apparence » de la page /reglages, pour toute l'installation) : le serveur passe SANS_DECOR à true.
//   Aucun décor n'est construit et rien n'est animé : fond uni. Le mode jour / nuit reste (vrai lever et coucher, bouton).
(function () {
  var LAT = 48.8566, LON = 2.3522; // Paris
  var SANS_DECOR = false; // remplacé par le serveur (« decor » : « masquer » dans configuration/reglages.json)
  var CLE = "theme-nuc", CLE_VU = "theme-nuc-vu", racine = document.documentElement, D = null;
  var lire = function (c) { try { return localStorage.getItem(c); } catch (e) { return null; } };
  var ecrire = function (c, v) { try { if (v === null) localStorage.removeItem(c); else localStorage.setItem(c, v); } catch (e) { /* */ } };
  function reduit() { return window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches; }

  // Lever et coucher du soleil du jour de « date » (formules astronomiques usuelles, précision de l'ordre de la minute)
  function soleil(date) {
    var rad = Math.PI / 180, J1970 = 2440588, J2000 = 2451545, j = 864e5, e = rad * 23.4397, lw = rad * -LON, phi = rad * LAT;
    var midi = new Date(date); midi.setHours(12, 0, 0, 0);
    var d = midi.getTime() / j - 0.5 + J1970 - J2000, n = Math.round(d - 0.0009 - lw / (2 * Math.PI)), ds = 0.0009 + lw / (2 * Math.PI) + n;
    var M = rad * (357.5291 + 0.98560028 * ds), L = M + rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad * 102.9372 + Math.PI;
    var dec = Math.asin(Math.sin(e) * Math.sin(L)), corr = 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
    var w = Math.acos((Math.sin(rad * -0.833) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec)));
    var midiSolaire = J2000 + ds + corr, coucher = J2000 + 0.0009 + (w + lw) / (2 * Math.PI) + n + corr, ms = function (x) { return (x + 0.5 - J1970) * j; };
    return { lever: ms(midiSolaire - (coucher - midiSolaire)), coucher: ms(coucher) };
  }
  // Lever / coucher réels à l'instant « t » (pour l'affichage des heures sur l'accueil)
  function ciel(t) {
    var a = soleil(new Date(t));
    if (t < a.lever) return { mode: "nuit", prochain: a.lever, s: a };
    if (t < a.coucher) return { mode: "jour", prochain: a.coucher, s: a };
    return { mode: "nuit", prochain: soleil(new Date(t + 864e5)).lever, s: a };
  }
  window.soleilNUC = function () { var c = ciel(Date.now()); return { lever: c.s.lever, coucher: c.s.coucher, prochain: c.prochain, mode: c.mode }; };

  // Mode des tuiles et du texte : nuit de 2 min après le coucher à 36 min avant le lever, quand le côté gauche du ciel
  // (celui du texte) passe d'assez clair pour le texte foncé à assez sombre pour le texte clair
  var APRES_COUCHER = 2 * 6e4, AVANT_LEVER = 36 * 6e4;
  function bornes(t) { var a = soleil(new Date(t)); return { a: a, b1: a.lever - AVANT_LEVER, b2: a.coucher + APRES_COUCHER }; }
  function modeReel(t) { var b = bornes(t); return t >= b.b1 && t < b.b2 ? "jour" : "nuit"; }
  function prochainChangement(t) { var b = bornes(t); return t < b.b1 ? b.b1 : t < b.b2 ? b.b2 : bornes(t + 864e5).b1; }
  // Mode forcé par le bouton (jusqu'à ce que le vrai ciel le rejoigne), sinon null
  function force(t) {
    var f = null;
    try { f = JSON.parse(lire(CLE)); } catch (e) { f = null; }
    if (f && (f.mode === "jour" || f.mode === "nuit") && f.jusqua > t && f.mode !== modeReel(t)) return f.mode;
    if (lire(CLE) !== null) ecrire(CLE, null); // forçage terminé (ou ancien réglage) : retour au vrai ciel
    return null;
  }
  function voulu(t) { return force(t) || modeReel(t); }

  var accueil = /^\/(index\.html|accueil)?$/.test(location.pathname);
  var voulu0 = voulu(Date.now()), vu = lire(CLE_VU);
  // À l'ouverture de l'accueil, on part de ce que tu as vu la dernière fois : ce qui s'est passé depuis est rejoué
  var rejouer = !SANS_DECOR && accueil && (vu === "jour" || vu === "nuit") && vu !== voulu0 && !reduit();
  racine.setAttribute("data-theme", rejouer ? vu : voulu0);
  var nuit = function () { return racine.getAttribute("data-theme") === "nuit"; };
  function montrer(mode) { racine.setAttribute("data-theme", mode); ecrire(CLE_VU, mode); maj(); }

  function heure(ms) { var d = new Date(ms); return d.getHours() + " h " + String(d.getMinutes()).padStart(2, "0"); }
  function maj() {
    var p = prochainChangement(Date.now());
    document.querySelectorAll("[data-bascule-theme]").forEach(function (b) {
      b.textContent = nuit() ? "☀️ Mode jour" : "🌙 Mode nuit";
      b.title = (nuit() ? "Passer en mode jour" : "Passer en mode nuit") + (force(Date.now()) ? " (retour au vrai ciel)" : " jusqu'à " + heure(p));
    });
  }
  function basculer() {
    if (SANS_DECOR) { // sans décor : changement direct, forcé jusqu'au prochain lever ou coucher
      var t1 = Date.now(), n1 = nuit() ? "jour" : "nuit";
      ecrire(CLE, n1 === modeReel(t1) ? null : JSON.stringify({ mode: n1, jusqua: prochainChangement(t1) }));
      montrer(n1);
      return;
    }
    if (!D || D.transition) return;
    var t = Date.now(), etaitForce = !!force(t), n = nuit() ? "jour" : "nuit";
    ecrire(CLE, n === modeReel(t) ? null : JSON.stringify({ mode: n, jusqua: prochainChangement(t) }));
    rejeu(n, !etaitForce);
  }

  // ---------- Outils ----------
  function hasard(graine) { // toujours le même ciel d'une page à l'autre
    return function () { graine = (graine + 0x6d2b79f5) | 0; var x = Math.imul(graine ^ (graine >>> 15), 1 | graine); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  }
  function lisse(p) { // courbe douce passant par une liste de points [x, y]
    var d = "M" + p[0][0] + " " + p[0][1].toFixed(1);
    for (var i = 1; i < p.length - 1; i++) d += " Q" + p[i][0] + " " + p[i][1].toFixed(1) + " " + ((p[i][0] + p[i + 1][0]) / 2) + " " + ((p[i][1] + p[i + 1][1]) / 2).toFixed(1);
    var l = p[p.length - 1];
    return d + " L" + l[0] + " " + l[1].toFixed(1);
  }
  function inverse(p) { return lisse(p.slice().reverse()).replace("M", "L"); }
  function calme() { return document.hidden || (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches); }
  function q(sel) { return D.racine.querySelector(sel); }
  function jouer(element, classe, vars) { // relance une animation CSS de theme.css
    for (var k in vars || {}) element.style.setProperty(k, vars[k]);
    element.classList.remove(classe); void element.getBoundingClientRect(); element.classList.add(classe);
  }

  // ---------- Construction du décor ----------
  function decor() {
    if (!document.body || document.querySelector(".decor")) return;
    var r = hasard(411), e = "", i;
    for (i = 0; i < 85; i++) {
      var o = (0.3 + r() * 0.6).toFixed(2), anim = r() < 0.5;
      e += '<circle cx="' + Math.round(r() * 1200) + '" cy="' + Math.round(Math.pow(r(), 1.3) * 520) + '" r="' + (0.5 + r() * r() * 1.5).toFixed(2) + '" opacity="' + o + '"'
        + (anim ? ' class="scintille" style="--o:' + o + ';animation-duration:' + (7 + r() * 8).toFixed(1) + 's;animation-delay:-' + (r() * 15).toFixed(1) + 's"' : "") + "/>";
    }
    for (i = 0; i < 5; i++) { // quelques étoiles à quatre branches
      var cx = 40 + r() * 1100, cy = 25 + r() * 360, b = 1.6 + r() * 2;
      e += '<path class="scintille" style="--o:.8;animation-duration:' + (9 + r() * 6).toFixed(1) + 's;animation-delay:-' + (r() * 15).toFixed(1) + 's" opacity=".8" d="M' + cx + " " + (cy - b * 2.5) + "L" + (cx + b * 0.45) + " " + (cy - b * 0.45) + "L" + (cx + b * 2.5) + " " + cy + "L" + (cx + b * 0.45) + " " + (cy + b * 0.45) + "L" + cx + " " + (cy + b * 2.5) + "L" + (cx - b * 0.45) + " " + (cy + b * 0.45) + "L" + (cx - b * 2.5) + " " + cy + "L" + (cx - b * 0.45) + " " + (cy - b * 0.45) + 'Z"/>';
    }
    var d = document.createElement("div");
    d.className = "decor"; d.setAttribute("aria-hidden", "true");
    d.innerHTML =
      // couleurs du ciel pendant un lever ou un coucher (invisibles le reste du temps)
      '<div class="decor-fond"></div><div class="decor-lueur"></div><div class="decor-ombre"></div>'
      // ciel : étoiles, étoile filante, satellite, mouette
      + '<svg class="decor-ciel" viewBox="0 0 1200 700" preserveAspectRatio="xMidYMin slice"><g class="decor-etoiles">' + e + "</g>"
      + '<g class="pos-filante"><g class="ev filante"><line class="decor-filante" x1="0" y1="0" x2="46" y2="-20"/></g></g>'
      + '<g class="pos-satellite"><g class="ev satellite"><circle r="1.4"/></g></g>'
      + '<g class="pos-mouette"><g class="ev mouette"><path class="aile" d="M0 0 q 7 -7 14 0 q 7 -7 14 0"/></g></g></svg>'
      // soleil / lune : sur tout l'écran (en pixels), pour pouvoir se lever et se coucher ; cachés sous l'horizon
      + '<div class="decor-place"></div>'
      + '<svg class="decor-astres"><defs><clipPath id="decor-au-dessus"><rect class="au-dessus" x="0" y="0" width="0" height="0"/></clipPath>'
      + '<mask id="decor-croissant" maskUnits="userSpaceOnUse"><rect class="masque-fond" fill="#fff"/><circle class="ombre-lune" fill="#000"/></mask></defs>'
      + '<g clip-path="url(#decor-au-dessus)"><g class="decor-jour"><circle class="halo"/><circle class="soleil"/></g>'
      + '<g class="decor-nuit"><circle class="halo-lune"/><circle class="lune" mask="url(#decor-croissant)"/></g></g></svg>'
      // plage : en pixels réels (recalculée quand la fenêtre change de taille), pour que rien ne soit déformé
      + '<div class="decor-degrade"></div>'
      + '<svg class="decor-plage"><defs><clipPath id="decor-hors-eau"><rect class="hors-eau" x="0" y="0" width="0" height="0"/></clipPath>'
      + '<linearGradient id="decor-mer-loin" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="mer-loin-0"/><stop offset="1" class="mer-loin-1" stop-opacity="0"/></linearGradient></defs>'
      + '<path class="mer"/><path class="mer-loin" fill="url(#decor-mer-loin)"/><g class="lignes-mer"></g><path class="reflet"/><g class="reflet-lune"><line/><line/><line/></g><g class="reflet-soleil"><line/><line/><line/><line/></g>'
      + '<g class="pos-bateau"><g class="ev voilier"><g class="tangage"><path d="M0 8 L 22 8 L 18 12 L 4 12 Z" fill="#6b5e4f"/><path d="M11 7 L 11 -12 L 21 6 Z" fill="#fffdf9" stroke="#6b5e4f" stroke-width=".8"/><path d="M10 7 L 10 -8 L 3 6 Z" fill="#fffdf9" stroke="#6b5e4f" stroke-width=".6"/></g></g>'
      + '<g class="ev chalutier"><g class="tangage"><path d="M0 6 L 34 6 L 31 13 L 4 13 Z" fill="#5b6f88"/><rect x="20" y="-2" width="9" height="8" fill="#5b6f88"/><rect x="22" y="0" width="5" height="3" fill="#fcd34d" opacity=".9"/>'
      + '<line x1="12" y1="6" x2="12" y2="-13" stroke="#8aa0b8" stroke-width="1"/><line x1="12" y1="-9" x2="1" y2="-1" stroke="#8aa0b8" stroke-width=".8"/><line x1="12" y1="-9" x2="25" y2="-14" stroke="#8aa0b8" stroke-width=".8"/>'
      + '<circle cx="12" cy="-14" r="1.6" fill="#fcd34d"/><circle cx="12" cy="-14" r="5" fill="#fcd34d" opacity=".15"/></g>'
      + '<line x1="12" y1="18" x2="22" y2="18" stroke="#fcd34d" stroke-width="1" opacity=".35" stroke-linecap="round"/></g></g>'
      + '<g clip-path="url(#decor-hors-eau)"><g class="dauphin" opacity="0">'
      + '<path d="M26 1.5 C24 0.5 21 0 19 -0.5 C17 -3 13 -5.5 7 -6.5 C-2 -8 -12 -5.5 -19 -1.5 C-21 -0.5 -23 0 -25 0 L-30 -5 C-29 -2 -28 0 -27.5 1.5 C-28 3 -29 5 -30 8 L-25 3 C-23 3 -21 3.2 -19 3.5 C-10 6.5 3 6.5 12 4.5 C17 3.5 21 2.8 26 1.5 Z" fill="#7f98b2"/>'
      + '<path d="M24 2 C18 3.4 12 4.4 5 5.1 C-3 5.6 -11 5 -17 3.6 C-9 4.4 2 4.3 11 3.4 C17 2.8 21 2.3 24 2 Z" fill="#b8c8d8"/>'
      + '<path d="M3 -7 C1 -10 -4 -14 -10 -15.5 C-7.5 -12 -6.8 -9 -6.5 -6.4 Z" fill="#7f98b2"/><path d="M9 4.6 C7.5 7 5 9 1.5 10.2 C3 7.8 4 6.2 4.4 4.9 Z" fill="#6f88a2"/>'
      + '<circle cx="18" cy="-1.6" r=".8" fill="#1e293b"/></g></g>'
      + '<g class="gouttes" fill="#cbd5e1"></g><ellipse class="rond1" rx="10" ry="2" fill="none" stroke="#cbd5e1" opacity="0"/><ellipse class="rond2" rx="10" ry="2" fill="none" stroke="#cbd5e1" opacity="0"/>'
      + '<path class="ecume houle" stroke-width="1.6" opacity="0"/><path class="sable"/><path class="mouille" opacity="0"/><path class="nappe" opacity="0"/>'
      + '<g class="scintillements"></g><g class="bulles"></g><path class="ecume ecume2" stroke-width="1.6" opacity=".3"/><path class="ecume ecume1" stroke-width="2.6" opacity=".65"/>'
      + '<g class="pos-crabe"><g class="ev crabe"><g stroke="#b9472f" stroke-width="1.3" stroke-linecap="round"><line class="patte" x1="-5" y1="2" x2="-9" y2="6"/><line class="patte" x1="-2" y1="3" x2="-4" y2="7"/><line class="patte" x1="2" y1="3" x2="4" y2="7"/><line class="patte" x1="5" y1="2" x2="9" y2="6"/>'
      + '<line x1="-3" y1="-3" x2="-4" y2="-7"/><line x1="3" y1="-3" x2="4" y2="-7"/></g><circle cx="-4" cy="-7.5" r="1.1" fill="#2f2a24"/><circle cx="4" cy="-7.5" r="1.1" fill="#2f2a24"/>'
      + '<ellipse cx="0" cy="0" rx="8" ry="5" fill="#c2553b"/><g class="pince"><path d="M-8 -1 L-12 -5 L-14 -9 L-10 -7 L-11 -10 L-8 -6 Z" fill="#c2553b"/></g><g class="pince"><path d="M8 -1 L12 -5 L14 -9 L10 -7 L11 -10 L8 -6 Z" fill="#c2553b"/></g></g></g>'
      + "</svg>"
      + '<div class="decor-voile"></div>';
    document.body.insertBefore(d, document.body.firstChild);
    D = { racine: d, vague: false, rare: false };
    construirePlage();
    var minuterie;
    addEventListener("resize", function () { clearTimeout(minuterie); minuterie = setTimeout(construirePlage, 200); });
    planifier("vague", 60, 120);
    cycleMini();
    planifier("rare", 120, 360);
    // Départ : le vrai ciel tout de suite, ou ce que tu as vu la dernière fois puis le rejeu de ce qui s'est passé depuis
    var v = voulu(Date.now());
    if (rejouer && racine.getAttribute("data-theme") !== v) { etat(statique(racine.getAttribute("data-theme"))); rejeu(v, false); }
    else { etat(cible(Date.now())); montrer(v); }
    // Le ciel avance toutes les 10 s (et au retour sur l'onglet, après une mise en veille par exemple)
    setInterval(appliquer, 10000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) appliquer(); });
  }

  // Géométrie de la plage, en pixels de l'écran
  function construirePlage() {
    var svg = q(".decor-plage"), W = Math.max(320, svg.clientWidth), H = Math.max(120, svg.clientHeight);
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    var XS = [];
    for (var x = -20; x <= W + 20; x += 20) XS.push(x);
    var mer = function (x) { return H * 0.15 + 4 * Math.sin(x / 170 + 1); };
    // bord de l'eau en forme de baie : la mer avance vers nous au centre, la plage remonte sur les côtés
    var creux = H * 0.17, base = function (x) { var d = (x - W / 2) / (W * 0.53); return H * 0.5 + 4 * Math.sin(x / 115 + 0.6) + 2 * Math.sin(x / 47) + creux * (1 - d * d) * (1 - 0.35 * d * d); };
    var repos = XS.map(function (x) { return [x, base(x)]; });
    D.geo = { W: W, H: H, XS: XS, mer: mer, base: base, repos: repos, eau: H * 0.42, k: (H * 0.42) / 77 };
    q(".mer").setAttribute("d", lisse(XS.map(function (x) { return [x, mer(x)]; })) + " L" + (W + 20) + " " + H + " L-20 " + H + " Z");
    q(".reflet").setAttribute("d", lisse(XS.map(function (x) { return [x, mer(x) + 12 + 2 * Math.sin(x / 60)]; })));
    // mer en perspective : plus pâle au loin ; rangées de petites vagues serrées vers l'horizon, plus espacées et marquées vers la plage
    var bas = H * 0.5 - 10;
    q(".mer-loin").setAttribute("d", lisse(XS.map(function (x) { return [x, mer(x)]; })) + " L" + (W + 20) + " " + bas + " L-20 " + bas + " Z");
    var g0 = q("#decor-mer-loin"); g0.setAttribute("gradientUnits", "userSpaceOnUse"); g0.setAttribute("y1", H * 0.15); g0.setAttribute("y2", bas);
    var rangees = "", hz = H * 0.15 + 4, DENSITE = 0.3; // nombre de petites vagues : 30 % du réglage de la maquette (choisi le 03/11/2026)
    for (var kk = 0; kk < 11; kk++) {
      var t = kk / 10, y = hz + Math.pow(t, 1.7) * (bas - hz), n = Math.max(1, Math.round((26 - 14 * t) * DENSITE * W / 680)), traits = "", larg = W + 40;
      for (var ii = 0; ii < n; ii++) { var x0 = Math.random() * larg - 20, l = 3 + t * 16 + Math.random() * t * 10; traits += '<line' + (ii % 2 ? ' class="j"' : '') + ' x1="' + x0.toFixed(1) + '" x2="' + (x0 + l).toFixed(1) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/>'; }
      var vitesse = (0.3 + t * 1.2) * (kk % 2 ? 1 : -1), duree = Math.round(larg / Math.abs(vitesse)); // pixels par seconde
      rangees += '<g class="rangee" style="stroke-width:' + (0.6 + t * 1.2).toFixed(2) + ';opacity:' + (0.14 + 0.5 * t).toFixed(2) + ';--de:' + (vitesse > 0 ? -larg : 0) + 'px;--a:' + (vitesse > 0 ? 0 : -larg) + 'px;animation-duration:' + duree + 's">'
        + traits + '<g transform="translate(' + larg + ' 0)">' + traits + "</g></g>";
    }
    q(".lignes-mer").innerHTML = rangees;
    q(".sable").setAttribute("d", lisse(repos) + " L" + (W + 20) + " " + H + " L-20 " + H + " Z");
    q(".ecume1").setAttribute("d", lisse(repos));
    q(".ecume2").setAttribute("d", lisse(repos.map(function (p) { return [p[0], p[1] - 5]; })));
    var hors = q(".hors-eau"); hors.setAttribute("width", W); hors.setAttribute("height", D.geo.eau);
    // soleil et lune : place (repère invisible .decor-place), horizon et trajets, en coordonnées de l'écran
    var a = q(".decor-place").getBoundingClientRect(), Wd = innerWidth, Hd = innerHeight, t = a.width;
    var place = [a.left + t / 2, a.top + t / 2], horizon = Hd - H + mer(Wd * 0.5) - 2, cache = horizon + t * 0.5;
    D.astre = { place: place, taille: t, horizon: horizon, cache: cache,
      arc: function (s) { var P0 = [Wd * 0.08, cache], P1 = [Wd * 0.32, Math.max(10, place[1] - Hd * 0.12)], u = 1 - s;
        return [u * u * P0[0] + 2 * u * s * P1[0] + s * s * place[0], u * u * P0[1] + 2 * u * s * P1[1] + s * s * place[1]]; },
      descente: function (s) { return [place[0], place[1] + s * (cache - place[1])]; } };
    var sv = q(".decor-astres"); sv.setAttribute("viewBox", "0 0 " + Wd + " " + Hd);
    var au = q(".au-dessus"); au.setAttribute("width", Wd); au.setAttribute("height", horizon);
    var mf = q(".masque-fond"); mf.setAttribute("width", Wd); mf.setAttribute("height", Hd);
    [[".halo", 0.48], [".soleil", 0.28], [".halo-lune", 0.42], [".lune", 0.24], [".ombre-lune", 0.22]].forEach(function (v) { q(v[0]).setAttribute("r", (t * v[1]).toFixed(1)); });
    var s0 = 0; for (var s = 0; s < 1; s += 0.002) { if (D.astre.arc(s)[1] <= horizon) { s0 = s; break; } }
    D.astre.s0 = s0; // point de l'arc où le soleil passe l'horizon le matin
    // reflets sous le soleil et la lune (lignes centrées, déplacées avec l'astre)
    var l = t * 0.16, lignes = q(".reflet-lune").children;
    [[0.24, 1, 2], [0.31, 1.45, 1.5], [0.38, 0.7, 1]].forEach(function (v, i) {
      lignes[i].setAttribute("x1", -l * v[1]); lignes[i].setAttribute("x2", l * v[1]); lignes[i].setAttribute("y1", H * v[0]); lignes[i].setAttribute("y2", H * v[0]); lignes[i].setAttribute("stroke-width", v[2]);
    });
    lignes = q(".reflet-soleil").children;
    [[0.2, 1.3, 3], [0.27, 1.8, 2], [0.34, 1.05, 2], [0.4, 0.65, 1.5]].forEach(function (v, i) {
      lignes[i].setAttribute("x1", -l * v[1]); lignes[i].setAttribute("x2", l * v[1]); lignes[i].setAttribute("y1", H * v[0]); lignes[i].setAttribute("y2", H * v[0]); lignes[i].setAttribute("stroke-width", v[2]);
    });
    if (D.p && !D.transition) etat(cible(Date.now()));
  }
  // Positionne le soleil et la lune (coordonnées de l'écran)
  function poser(s, l) {
    ["halo", "soleil"].forEach(function (c) { var e = q("." + c); e.setAttribute("cx", s[0].toFixed(1)); e.setAttribute("cy", s[1].toFixed(1)); });
    ["halo-lune", "lune"].forEach(function (c) { var e = q("." + c); e.setAttribute("cx", l[0].toFixed(1)); e.setAttribute("cy", l[1].toFixed(1)); });
    var o = q(".ombre-lune"), t = D.astre.taille; o.setAttribute("cx", (l[0] + t * 0.12).toFixed(1)); o.setAttribute("cy", (l[1] - t * 0.09).toFixed(1));
  }

  // ---------- Le ciel au fil de la journée ----------
  // couleur « #rrggbb » ou « rgb(r,g,b) » -> [r, g, b] (permet de mélanger le résultat d'un autre mélange)
  var hex = function (h) { return h.charAt(0) === "#" ? [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] : h.slice(h.indexOf("(") + 1, -1).split(",").map(Number); };
  function mix(a, b, t) { var A = hex(a), B = hex(b); return "rgb(" + A.map(function (v, i) { return Math.round(v + (B[i] - v) * t); }).join(",") + ")"; }
  function ss(a, b, x) { var t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
  // Soir : m = minutes après le coucher réel (négatif avant). Avant -90 : plein jour ; après 200 : pleine nuit.
  function SOIR(m) {
    var A = D.astre, y = A.place[1] + Math.max(0, (m + 90) / 90) * (A.horizon - A.place[1]);
    return { soleil: [A.place[0], Math.min(A.cache, y)], visSoleil: 1, jour: ss(-80, -10, m),
      lueurD: 0.45 * ss(-60, -5, m) * (1 - ss(15, 45, m)), lueurG: 0.08 * ss(-50, -20, m) * (1 - ss(-10, 15, m)),
      nuitG: ss(-20, 20, m), nuitD: ss(5, 55, m), etoiles: ss(15, 70, m),
      lune: A.arc(ss(-25, 110, m)), visLune: ss(-28, -15, m) * (0.35 + 0.65 * ss(10, 55, m)), page: ss(-6, 10, m) };
  }
  // Matin : m = minutes après le lever réel. Avant -120 : pleine nuit ; après 120 : plein jour.
  function MATIN(m) {
    var A = D.astre, s = Math.max(0, Math.min(1, A.s0 + m * (1 - A.s0) / 100));
    return { soleil: A.arc(s), visSoleil: 1, jour: 1 - ss(10, 100, m),
      lueurG: 0.45 * ss(-55, -5, m) * (1 - ss(25, 70, m)), lueurD: 0.08 * ss(-30, 0, m) * (1 - ss(10, 40, m)),
      nuitG: 1 - ss(-50, -20, m), nuitD: 1 - ss(-40, 10, m), etoiles: 1 - ss(-80, -35, m),
      lune: A.descente(ss(-110, -15, m)), visLune: 1 - 0.65 * ss(-70, -25, m), page: 1 - ss(-44, -28, m) };
  }
  function statique(mode) { return mode === "nuit" ? SOIR(1e4) : MATIN(1e4); }
  // Le vrai ciel à l'instant « t » (matin avant midi solaire, soir après)
  function cielReel(t) {
    var a = soleil(new Date(t)), p = t < (a.lever + a.coucher) / 2 ? MATIN((t - a.lever) / 6e4) : SOIR((t - a.coucher) / 6e4);
    p.page = modeReel(t) === "nuit" ? 1 : 0;
    return p;
  }
  // Ce qu'il faut afficher : le vrai ciel, ou un ciel de plein jour / pleine nuit si le bouton a forcé l'autre mode
  function cible(t) { var f = force(t); return f ? statique(f) : cielReel(t); }
  function melange(a, b, k) {
    var r = {};
    for (var c in b) { var x = a[c], y = b[c]; r[c] = Array.isArray(y) ? [x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k] : x == null ? y : x + (y - x) * k; }
    return r;
  }
  // Couleurs du décor (ciel, mer, sable) : [jour, coucher ou lever, nuit]. Tout est réglé ici (choisi le 03/11/2026).
  // Deux réglages : l'accueil (décor en entier, plus vif) et les pages de travail (un cran en dessous, décor derrière les cartes).
  // Les opacités de la mer et du sable, le sable mouillé et la nappe d'eau des vagues sont dans theme.css.
  var DECOR = accueil ? {
    ciel: ["#f7f2e9", "#f8d2ad"],              // fond du ciel : plein jour, coucher / lever
    cielHaut: ["#4f9bd0", "#000814"], cielHautForce: [0.3, 0.22], // teinte en haut du ciel : jour, nuit (et sa force)
    mer: ["#36aecb", "#7d9cd4", "#245f9e"],
    sable: ["#f0bf6c", "#f0aa6e", "#3a4256"],
    ecume: ["#ffffff", "#8aa8c6"],             // jour, nuit
    soleil: [0.55, 0.14],                      // opacité du soleil et de son halo
    vaguesNuit: ["#9cc0e6", 0.7, true],        // petites vagues de la mer la nuit : couleur, opacité, une sur deux seulement
    voileJour: 0.42, voileNuit: 0.4            // voile sur le décor (jamais sous 0,42 le jour et 0,4 la nuit, pour lire le texte)
  } : {
    ciel: ["#f7f3ea", "#f7d7b6"],
    cielHaut: ["#5fa2d1", "#000814"], cielHautForce: [0.25, 0.22],
    mer: ["#49b5ce", "#86a2d1", "#215790"],
    sable: ["#efc57b", "#eeb17a", "#333a4e"],
    ecume: ["#ffffff", "#83a2c0"],
    soleil: [0.85, 0.22],                      // plus marqué : il passe sous le voile des pages de travail
    vaguesNuit: ["#3d5a7a", 0.45, false],
    voileJour: 0.45, voileNuit: 0.42
  };
  if (window.DECOR_ESSAI) for (var k0 in window.DECOR_ESSAI) DECOR[k0] = window.DECOR_ESSAI[k0]; // pour comparer des réglages (maquette)
  // Couleurs de la page (mêmes valeurs que theme.css) : pendant un lever ou un coucher, elles suivent le ciel image par image
  var COULEURS = {
    "--fond": ["#faf6ef", "#0f172a"], "--carte": ["#fffdf9", "#1e293b"], "--texte": ["#2f2a24", "#e2e8f0"], "--doux": ["#7a6c5c", "#94a3b8"], "--ligne": ["#e6dccd", "#334155"],
    "--accent": ["#2f6f5e", "#38bdf8"], "--sur-accent": ["#ffffff", "#0f172a"], "--vert": ["#3f7d32", "#4ade80"], "--rouge": ["#b4442a", "#f87171"], "--orange": ["#a86412", "#fb923c"], "--violet": ["#7a4fa3", "#a78bfa"],
    "--console": ["#2b2620", "#020617"], "--console-texte": ["#efe7da", "#cbd5e1"], "--cs": ["#2f6f5e", "#22d3ee"], "--cs-doux": ["#e3eee9", "#164e63"], "--sante": ["#a8532a", "#fb923c"], "--sante-doux": ["#f5e1d3", "#7c2d12"],
    "--cs-tuile": ["#e3eee9", "#1e293b"], "--cs-tuile-bord": ["#e3eee9", "#334155"], "--cs-icone": ["#fffdf9", "#164e63"],
    "--sante-tuile": ["#f5e1d3", "#1e293b"], "--sante-tuile-bord": ["#f5e1d3", "#334155"], "--sante-icone": ["#fffdf9", "#7c2d12"],
  };
  function couleursPage(f) { for (var k in COULEURS) racine.style.setProperty(k, mix(COULEURS[k][0], COULEURS[k][1], f)); }
  // Applique un état du ciel (styles en ligne, mis à jour en continu)
  function etat(p) {
    D.p = p;
    var nm = (p.nuitG + p.nuitD) / 2, lueur = Math.max(p.lueurG, p.lueurD), rouge = Math.min(1, lueur * 2.2), A = D.astre;
    var lg = function (c, a, b) { return "linear-gradient(90deg, rgba(" + c + "," + a.toFixed(3) + "), rgba(" + c + "," + ((a + b) * (c === "240,138,75" ? 0.3 : 0.5)).toFixed(3) + ") 52%, rgba(" + c + "," + b.toFixed(3) + "))"; };
    var st = function (sel, prop, v) { q(sel).style[prop] = v; };
    st(".decor-fond", "opacity", 1); st(".decor-fond", "background", mix(DECOR.ciel[0], DECOR.ciel[1], Math.min(1, p.jour * 2)));
    st(".decor-lueur", "opacity", 1); st(".decor-lueur", "background", lg("240,138,75", p.lueurG, p.lueurD));
    st(".decor-ombre", "opacity", 1); st(".decor-ombre", "background", lg("15,23,42", p.nuitG, p.nuitD));
    st(".mer", "fill", mix(mix(DECOR.mer[0], DECOR.mer[1], Math.min(1, lueur * 1.6)), DECOR.mer[2], nm));
    st(".sable", "fill", mix(mix(DECOR.sable[0], DECOR.sable[1], Math.min(1, lueur * 1.6)), DECOR.sable[2], nm));
    st(".ecume1", "stroke", mix(DECOR.ecume[0], DECOR.ecume[1], nm)); st(".ecume2", "stroke", mix(DECOR.ecume[0], DECOR.ecume[1], nm));
    // ciel en léger dégradé (un peu plus soutenu en haut) et brume claire sur l'horizon ; mer plus pâle au loin
    var hzp = A.horizon, haut = "rgba(" + mix(DECOR.cielHaut[0], DECOR.cielHaut[1], nm).slice(4, -1) + "," + (DECOR.cielHautForce[0] + (DECOR.cielHautForce[1] - DECOR.cielHautForce[0]) * nm).toFixed(3) + ")";
    var brume = "rgba(" + mix("#fdf9f2", "#2a3c5c", nm).slice(4, -1) + ",", lueur = Math.max(p.lueurG, p.lueurD);
    st(".decor-degrade", "background", "linear-gradient(180deg, " + haut + " 0px, rgba(0,0,0,0) " + Math.round(hzp * 0.75) + "px), "
      + "linear-gradient(180deg, " + brume + "0) " + Math.round(hzp - 42) + "px, " + brume + (0.42 - 0.12 * lueur).toFixed(2) + ") " + Math.round(hzp - 6) + "px, " + brume + "0) " + Math.round(hzp + 16) + "px)");
    q(".mer-loin-0").setAttribute("stop-color", mix(mix("#ffffff", "#ffd9bd", Math.min(1, lueur * 1.6)), "#5c7ea6", nm)); q(".mer-loin-0").setAttribute("stop-opacity", (0.3 - 0.1 * nm).toFixed(2));
    st(".lignes-mer", "stroke", mix(mix("#ffffff", "#ffe2cc", Math.min(1, lueur * 1.6)), DECOR.vaguesNuit[0], nm)); st(".lignes-mer", "opacity", (1 - (1 - DECOR.vaguesNuit[1]) * nm).toFixed(2));
    if (DECOR.vaguesNuit[2]) q(".lignes-mer").classList.toggle("moitie", nm > 0.5); // la nuit, une petite vague sur deux
    // Voile : suit le côté gauche du ciel (celui du texte), en gardant toujours un contraste suffisant pour la couleur du texte :
    // texte foncé -> voile crème d'au moins 0,42 ; texte clair -> voile bleu nuit d'au moins 0,4 (les deux se fondent pendant le changement)
    var ng = p.nuitG, aJ = Math.max(0.42, DECOR.voileJour * (1 - ss(0.1, 0.5, ng))), aN = Math.max(0.4, DECOR.voileNuit * ss(0.5, 0.9, ng)), f = p.page;
    st(".decor-voile", "background", "rgba(" + [250 + (15 - 250) * f, 246 + (23 - 246) * f, 239 + (42 - 239) * f].map(Math.round).join(",") + "," + (aJ + (aN - aJ) * f).toFixed(3) + ")");
    var s = p.soleil || A.place, l = p.lune || A.place;
    poser(s, l);
    st(".decor-jour", "opacity", p.visSoleil); st(".decor-nuit", "opacity", p.visLune);
    st(".soleil", "fill", mix("#f6d27a", "#f08a4b", rouge)); st(".halo", "fill", mix("#f6d27a", "#f08a4b", rouge));
    st(".soleil", "opacity", Math.min(1, DECOR.soleil[0] + 0.2 * rouge + (D.eclat ? 0.25 : 0)).toFixed(2)); st(".halo", "opacity", (DECOR.soleil[1] + 0.14 * rouge + (D.eclat ? 0.1 : 0)).toFixed(2));
    var rs = q(".reflet-soleil"); rs.setAttribute("transform", "translate(" + s[0].toFixed(0) + " 0)");
    rs.style.opacity = (0.55 * ss(A.horizon - A.taille * 0.6, A.horizon, s[1]) * (1 - ss(A.horizon + A.taille * 0.05, A.cache, s[1])) * rouge).toFixed(2);
    var rl = q(".reflet-lune"); rl.setAttribute("transform", "translate(" + l[0].toFixed(0) + " 0)"); rl.style.opacity = (p.visLune * nm * ss(A.horizon, A.place[1] + A.taille * 0.6, l[1])).toFixed(2);
    st(".decor-etoiles", "opacity", Math.min(1, p.etoiles * 1.3).toFixed(2));
    st(".decor-ciel", "clipPath", "inset(0 " + ((1 - Math.min(1, p.etoiles * 1.25)) * 100).toFixed(1) + "% 0 0)");
    // fond de la page, blocs, texte et bordures (fondu image par image pendant un changement de mode)
    couleursPage(p.page);
    var m = p.page > 0.5 ? "nuit" : "jour"; // le reste (décor, barres de défilement) bascule au milieu
    if (racine.getAttribute("data-theme") !== m) montrer(m);
  }
  // Joue une transition de « duree » ms : f(u) donne l'état du ciel pour u de 0 à 1 ;
  // pendant la fraction « fondu » du début, on part en douceur de ce qui était affiché
  function transition(duree, f, fondu) {
    D.transition = true; D.rare = true;
    racine.classList.add("transition-theme");
    var t0 = performance.now(), p0 = D.p;
    function image(now) {
      var u = Math.min(1, (now - t0) / duree), q2 = f(u);
      etat(p0 ? melange(p0, q2, ss(0, fondu, u)) : q2);
      if (u < 1) requestAnimationFrame(image);
      else { D.transition = false; D.rare = false; racine.classList.remove("transition-theme"); appliquer(); }
    }
    requestAnimationFrame(image);
  }
  function ecart(a, b) {
    var d = Math.abs(a.nuitG + a.nuitD - b.nuitG - b.nuitD) * 150;
    ["soleil", "lune"].forEach(function (k) { d = Math.max(d, Math.abs(a[k][0] - b[k][0]), Math.abs(a[k][1] - b[k][1])); });
    return d;
  }
  // Toutes les 10 s : le ciel avance ; changement de mode des tuiles (ou fin d'un forçage) en fondu de 7 s
  function appliquer() {
    if (!D || D.transition || document.hidden) return;
    var c = cible(Date.now());
    if (D.p && !reduit() && (D.p.page !== c.page || ecart(D.p, c) > 40)) {
      transition(7000, function () { return cible(Date.now()); }, 1); // fondu régulier sur les 7 s
    } else etat(c);
    maj();
  }
  // Rejoue en 7 s la soirée (vers la nuit) ou la matinée (vers le jour), en s'attardant sur le coucher / l'aube
  function dernier(t, cle, avance) { var a = soleil(new Date(t)); return t >= a[cle] - avance ? a[cle] : soleil(new Date(t - 864e5))[cle]; }
  function rejeu(mode, depuisReel) {
    if (!D || reduit() || document.hidden) { appliquer(); return; }
    var t = Date.now(), forceNow = force(t), F, deb, fin, poids;
    if (mode === "nuit") {
      var c = dernier(t, "coucher", 90 * 6e4), mc = (t - c) / 6e4;
      fin = forceNow ? 200 : Math.min(200, Math.max(10, mc)); deb = depuisReel && mc > -90 && mc < fin ? mc : -90;
      F = SOIR; poids = function (m) { return m > -6 && m < 10 ? 12 : m > -20 && m < 70 ? 3 : 1; };
    } else {
      var l = dernier(t, "lever", 120 * 6e4), ml = (t - l) / 6e4;
      fin = forceNow ? 120 : Math.min(120, Math.max(-15, ml)); deb = depuisReel && ml > -120 && ml < fin ? ml : -120;
      F = MATIN; poids = function (m) { return m > -44 && m < -28 ? 12 : m > -70 && m < 20 ? 3 : 1; };
    }
    // temps « déformé » : le crépuscule (ou l'aube) prend plus de place dans les 7 s, et le ciel ralentit pendant que les tuiles changent
    var N = 200, cumul = [0];
    for (var i = 1; i <= N; i++) cumul.push(cumul[i - 1] + poids(deb + (fin - deb) * (i - 0.5) / N));
    var minute = function (u) { var cible2 = u * cumul[N], k = 1; while (k < N && cumul[k] < cible2) k++; var a0 = cumul[k - 1], a1 = cumul[k];
      return deb + (fin - deb) * (k - 1 + (a1 > a0 ? (cible2 - a0) / (a1 - a0) : 0)) / N; };
    var R = function (u) { return F(minute(u)); }; // les tuiles changent pendant la pause, au même moment que dans le vrai ciel
    transition(7000, function (u) { return u < 0.85 ? R(u / 0.85) : melange(R(1), cible(Date.now()), ss(0.85, 1, u)); }, 0.15);
  }

  // ---------- Vague sur la plage ----------
  function vague() {
    if (D.vague) return;
    D.vague = true;
    var G = D.geo, XS = G.XS, base = G.base, k = G.k, p1 = Math.random() * 6, p2 = Math.random() * 6;
    // portée de l'eau : entre 10 et 22 (× 2,3) selon l'endroit, jamais de « trou »
    var amp = XS.map(function (x) { return k * 2.3 * (16 + 6 * (0.65 * Math.sin(x / 90 + p1) + 0.35 * Math.sin(x / 37 + p2))); });
    var maxi = XS.map(function () { return 0; }), T = 10000, t0 = performance.now();
    var nb = Math.round(95 * G.W / 680), B = [], i;
    for (i = 0; i < nb; i++) B.push({ x: -10 + Math.random() * (G.W + 20), k: Math.random(), dy: (Math.random() - 0.5) * 5, r: 0.6 + Math.random() * 1.3, vie: 0.6 + Math.random() * 1.6, pose: null });
    var gb = q(".bulles"); gb.innerHTML = B.map(function (b) { return '<circle r="' + b.r.toFixed(2) + '" opacity="0"/>'; }).join(""); var CB = gb.children;
    var R = []; for (i = 0; i < Math.round(12 * G.W / 680); i++) R.push({ x: 20 + Math.random() * (G.W - 40), t: 0.22 + Math.random() * 0.2, l: 4 + Math.random() * 7 });
    var gr = q(".scintillements"); gr.innerHTML = R.map(function () { return '<line opacity="0"/>'; }).join(""); var CR = gr.children;
    var interp = function (x, arr) { var j = Math.min(XS.length - 2, Math.max(0, Math.floor((x + 20) / 20))), f = (x - XS[j]) / 20; return arr[j] * (1 - f) + arr[j + 1] * f; };
    var ease = function (u) { return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; };
    var houle = q(".houle"), e1 = q(".ecume1"), e2 = q(".ecume2"), nappe = q(".nappe"), mouille = q(".mouille");
    function image(now) {
      var u = Math.min(1.25, (now - t0) / T);
      // 1) la houle se forme au large et roule vers la plage
      if (u < 0.24) {
        var s = ease(Math.min(1, u / 0.22)), y0 = G.mer(0) + G.H * 0.06;
        houle.setAttribute("d", lisse(XS.map(function (x) { return [x, y0 + s * (base(x) - 4 - y0) + Math.sin(x / 60 + p1) * (1 + 2 * s)]; })));
        houle.setAttribute("opacity", (0.45 * Math.min(1, u / 0.06) * (u > 0.2 ? Math.max(0, 1 - (u - 0.2) / 0.04) : 1)).toFixed(2));
      } else houle.setAttribute("opacity", 0);
      // 2) l'eau monte vite sur le sable, puis se retire lentement
      var a = 0;
      if (u >= 0.2 && u < 0.45) a = 1 - Math.pow(1 - (u - 0.2) / 0.25, 3); else if (u >= 0.45 && u < 1) a = Math.pow(1 - (u - 0.45) / 0.55, 2);
      var a2 = u > 0.28 && u < 1 ? (u < 0.5 ? 1 - Math.pow(1 - (u - 0.28) / 0.22, 3) : Math.pow(1 - (u - 0.5) / 0.5, 2)) * 0.85 : 0;
      var front = XS.map(function (x, j) { var v = a * amp[j]; if (u < 0.45) maxi[j] = Math.max(maxi[j], v); return [x, base(x) + v]; });
      e1.setAttribute("d", lisse(front)); e1.setAttribute("stroke-width", (2.6 + 2 * a).toFixed(1));
      e2.setAttribute("d", lisse(XS.map(function (x, j) { return [x, base(x) - 5 + a2 * amp[j]]; })));
      nappe.setAttribute("d", lisse(G.repos) + " " + inverse(front) + " Z"); nappe.setAttribute("opacity", (a * 0.5).toFixed(2));
      // 3) sable mouillé jusqu'où l'eau est montée, qui sèche peu à peu
      mouille.setAttribute("d", lisse(G.repos) + " " + inverse(XS.map(function (x, j) { return [x, base(x) + maxi[j] + 2]; })) + " Z");
      mouille.setAttribute("opacity", (u < 0.45 ? 0.4 * Math.min(1, Math.max(0, (u - 0.2) / 0.1)) : 0.4 * Math.max(0, 1 - (u - 0.45) / 0.8)).toFixed(2));
      // reflets qui scintillent sur la nappe pendant la montée
      R.forEach(function (p, j) {
        var e = (u - p.t) / 0.12; if (e < 0 || e > 1) { CR[j].setAttribute("opacity", 0); return; }
        var y = base(p.x) + interp(p.x, amp) * a * 0.55;
        CR[j].setAttribute("x1", p.x); CR[j].setAttribute("x2", p.x + p.l); CR[j].setAttribute("y1", y); CR[j].setAttribute("y2", y);
        CR[j].setAttribute("opacity", (Math.sin(e * Math.PI) * 0.8).toFixed(2));
      });
      // 4) bulles : suivent le front, puis restent posées en dentelle et disparaissent une à une
      B.forEach(function (b, j) {
        var yf = base(b.x) + interp(b.x, amp) * a;
        if (u < 0.2) { CB[j].setAttribute("opacity", 0); return; }
        if (u < 0.47) { CB[j].setAttribute("cx", b.x.toFixed(1)); CB[j].setAttribute("cy", (yf + b.dy * 0.4).toFixed(1)); CB[j].setAttribute("opacity", (0.7 * Math.min(1, (u - 0.2) / 0.05)).toFixed(2)); return; }
        if (!b.pose) b.pose = { y: base(b.x) + interp(b.x, maxi) * (0.55 + b.k * 0.45) + b.dy, t: u };
        var vie = (u - b.pose.t - 0.05 * b.k) / (0.25 * b.vie);
        CB[j].setAttribute("cy", Math.max(b.pose.y, yf).toFixed(1)); CB[j].setAttribute("opacity", (vie < 0 ? 0.7 : Math.max(0, 0.7 * (1 - vie))).toFixed(2));
      });
      if (u < 1.25) requestAnimationFrame(image);
      else { D.vague = false; nappe.setAttribute("opacity", 0); mouille.setAttribute("opacity", 0); gb.innerHTML = ""; gr.innerHTML = ""; }
    }
    requestAnimationFrame(image);
  }

  // ---------- Mini-vague : arrive presque partout en même temps, depuis 2 ou 3 points, avec un léger décalage irrégulier ----------
  // Elle est annoncée par une ligne d'écume qui se forme au loin et roule doucement vers la plage (comme la grosse vague, en plus discret)
  function miniVague(finie) {
    if (D.vague) { if (finie) finie(); return; }
    D.vague = true;
    var G = D.geo, XS = G.XS, base = G.base, k = G.k, W = G.W, p1 = Math.random() * 6, p2 = Math.random() * 6, i;
    var n = Math.random() < 0.6 ? 2 : 3, pts = []; for (i = 0; i < n; i++) pts.push((i + 0.2 + Math.random() * 0.6) * W / n);
    var vit = 0.7 * W / 680; // propagation : environ 0,7 px par ms sur un écran de la largeur de la maquette
    var TH = 9000; // trajet de la ligne du large jusqu'au sable (ms) : elle occupe le temps calme entre deux mini-vagues
    var delais = XS.map(function (x) { var d = Math.min.apply(null, pts.map(function (c) { return Math.abs(x - c); })); return TH + Math.max(0, d / vit + 120 * Math.sin(x / 53 + p1) * Math.sin(x / 91 + p2) + 120); });
    var portee = XS.map(function (x) { return k * (8 + 4 * Math.sin(x / 70 + p1) + 2 * Math.sin(x / 31 + p2)); });
    var T = 4200, t0 = performance.now(), fin = T + Math.max.apply(null, delais), maxi = XS.map(function () { return 0; });
    var B = []; for (i = 0; i < Math.round(55 * W / 680); i++) B.push({ x: -10 + Math.random() * (W + 20), k: Math.random(), dy: (Math.random() - 0.5) * 4, r: 0.5 + Math.random() * 1.2, vie: 0.6 + Math.random() * 1.5, pose: null });
    var gb = q(".bulles"); gb.innerHTML = B.map(function (b) { return '<circle r="' + b.r.toFixed(2) + '" opacity="0"/>'; }).join(""); var CB = gb.children;
    var lin = function (x, arr) { var j = Math.min(XS.length - 2, Math.max(0, Math.floor((x + 20) / 20))), f = (x - XS[j]) / 20; return arr[j] * (1 - f) + arr[j + 1] * f; };
    var niveau = function (u) { return u <= 0 || u >= 1 ? 0 : u < 0.32 ? 1 - Math.pow(1 - u / 0.32, 3) : Math.pow(1 - (u - 0.32) / 0.68, 2); };
    var e1 = q(".ecume1"), e2 = q(".ecume2"), nappe = q(".nappe"), mouille = q(".mouille"), houle = q(".houle"), y0 = G.mer(0) + G.H * 0.06;
    // lente au large, puis de plus en plus rapide en approchant (pas de ralenti juste avant le sable)
    var douce = function (u) { return Math.pow(Math.min(1, Math.max(0, u)), 1.6); };
    function image(now) {
      var el = now - t0, U = XS.map(function (x, j) { return (el - delais[j]) / T; });
      // la ligne du large : chaque morceau touche le sable au moment où la mini-vague y arrive
      var S = XS.map(function (x, j) { return douce((el - (delais[j] - TH)) / TH); }), sm = S.reduce(function (a, b) { return a + b; }, 0) / S.length;
      if (sm < 1) {
        houle.setAttribute("d", lisse(XS.map(function (x, j) { return [x, y0 + S[j] * (base(x) - 4 - y0) + Math.sin(x / 60 + p1) * (1 + 1.5 * S[j])]; })));
        houle.setAttribute("opacity", (0.32 * Math.min(1, el / 1500) * (1 - ss(0.93, 1, sm))).toFixed(2));
      } else houle.setAttribute("opacity", 0);
      var front = XS.map(function (x, j) { var v = niveau(U[j]) * portee[j]; if (U[j] < 0.32) maxi[j] = Math.max(maxi[j], v); return [x, base(x) + v]; });
      e1.setAttribute("d", lisse(front));
      e2.setAttribute("d", lisse(XS.map(function (x, j) { return [x, base(x) - 5 + niveau(U[j] - 0.08) * portee[j] * 0.85]; })));
      nappe.setAttribute("d", lisse(G.repos) + " " + inverse(front) + " Z"); nappe.setAttribute("opacity", 0.36);
      mouille.setAttribute("d", lisse(G.repos) + " " + inverse(XS.map(function (x, j) { return [x, base(x) + maxi[j] * Math.max(0, 1 - Math.max(0, U[j] - 0.32) / 1.6) + 1.5]; })) + " Z");
      mouille.setAttribute("opacity", 0.38);
      B.forEach(function (b, j) {
        var u = (el - lin(b.x, delais)) / T, yf = base(b.x) + niveau(u) * lin(b.x, portee);
        if (u < 0) { CB[j].setAttribute("opacity", 0); return; }
        if (u < 0.34) { CB[j].setAttribute("cx", b.x.toFixed(1)); CB[j].setAttribute("cy", (yf + b.dy * 0.3).toFixed(1)); CB[j].setAttribute("opacity", (0.65 * Math.min(1, u / 0.06)).toFixed(2)); return; }
        if (!b.pose) b.pose = { y: base(b.x) + lin(b.x, maxi) * (0.5 + b.k * 0.5) + b.dy, u: u };
        var vie = (u - b.pose.u - 0.05 * b.k) / (0.3 * b.vie);
        CB[j].setAttribute("cy", Math.max(b.pose.y, yf).toFixed(1)); CB[j].setAttribute("opacity", (vie < 0 ? 0.65 : Math.max(0, 0.65 * (1 - vie))).toFixed(2));
      });
      if (el < fin + T * 0.9) requestAnimationFrame(image);
      else { D.vague = false; nappe.setAttribute("opacity", 0); mouille.setAttribute("opacity", 0); houle.setAttribute("opacity", 0); gb.innerHTML = ""; e1.setAttribute("d", lisse(G.repos)); if (finie) finie(); }
    }
    requestAnimationFrame(image);
  }
  // Enchaînement : 10 s entre la fin d'une mini-vague et l'arrivée de la suivante : 1 s de calme, puis 9 s pendant lesquelles
  // la ligne d'écume de la suivante roule depuis le large (en pause si l'onglet est caché ou les animations réduites)
  function cycleMini() { setTimeout(function () { if (!D || calme() || D.vague) cycleMini(); else miniVague(cycleMini); }, 1000); }
  // La grosse vague attend la fin d'une mini-vague en cours
  function grosseVague() { if (D.vague) setTimeout(grosseVague, 1500); else vague(); }

  // ---------- Dauphin (nuit) : saut en arc, comme un objet lancé ----------
  function dauphin() {
    var G = D.geo, d = q(".dauphin"), g = q(".gouttes"), r1 = q(".rond1"), r2 = q(".rond2");
    var e = Math.min(1.2, Math.max(0.75, G.H / 270)), L = 150 * e, h = 50 * e, x0 = G.W * (0.25 + Math.random() * 0.35), y0 = G.eau + 8 * e, T = 1700, t0 = performance.now();
    r1.setAttribute("cx", x0 + 8 * e); r2.setAttribute("cx", x0 + L - 6 * e); r1.setAttribute("cy", G.eau); r2.setAttribute("cy", G.eau);
    var gt = []; for (var i = 0; i < 6; i++) gt.push({ x: x0 + (6 + Math.random() * 10) * e, vx: (Math.random() - 0.3) * 30, vy: -(40 + Math.random() * 40), fin: i >= 3 });
    g.innerHTML = gt.map(function () { return '<circle r="1.1" opacity="0"/>'; }).join(""); var cs = g.children;
    D.rare = true;
    function image(now) {
      var t = (now - t0) / T, u = -0.1 + t * 1.2;
      var x = x0 + L * u, y = y0 - 4 * h * u * (1 - u), ang = Math.atan2(-4 * h * (1 - 2 * u), L) * 180 / Math.PI;
      d.setAttribute("transform", "translate(" + x.toFixed(1) + " " + y.toFixed(1) + ") rotate(" + ang.toFixed(1) + ") scale(" + e.toFixed(2) + ")");
      d.setAttribute("opacity", t < 0.05 ? (t / 0.05) * 0.85 : t > 0.97 ? 0 : 0.85);
      r1.setAttribute("opacity", Math.max(0, 0.7 * (1 - Math.abs(t - 0.12) / 0.12)));
      r2.setAttribute("opacity", Math.max(0, 0.7 * (1 - Math.abs(t - 0.9) / 0.12)));
      gt.forEach(function (p, j) {
        var s = (p.fin ? t - 0.86 : t - 0.06) * 1.6;
        if (s < 0 || s > 1) { cs[j].setAttribute("opacity", 0); return; }
        var gy = G.eau + p.vy * s + 60 * s * s;
        cs[j].setAttribute("cx", (p.fin ? x0 + L - 8 * e : p.x) + p.vx * s); cs[j].setAttribute("cy", Math.min(gy, G.eau)); cs[j].setAttribute("opacity", gy < G.eau ? 0.8 : 0);
      });
      if (t < 1.15) requestAnimationFrame(image);
      else { d.setAttribute("opacity", 0); g.innerHTML = ""; r1.setAttribute("opacity", 0); r2.setAttribute("opacity", 0); D.rare = false; }
    }
    requestAnimationFrame(image);
  }

  // ---------- Événements rares joués par une animation de theme.css ----------
  function fin(element, classe, duree) { D.rare = true; setTimeout(function () { element.classList.remove(classe); D.rare = false; }, duree); }
  var EVENEMENTS = {
    vague: grosseVague,
    "mini-vague": function () { miniVague(); },
    dauphin: dauphin,
    crabe: function () {
      var G = D.geo, x = G.W * (0.3 + Math.random() * 0.4), c = q(".crabe");
      q(".pos-crabe").setAttribute("transform", "translate(" + x.toFixed(0) + " " + (G.base(x) - 1).toFixed(0) + ")");
      jouer(c, "joue-crabe", { "--cy": Math.round(22 * G.k) + "px" }); fin(c, "joue-crabe", 11000);
    },
    voilier: function () { bateau(q(".voilier")); },
    chalutier: function () { bateau(q(".chalutier")); },
    mouette: function () {
      var m = q(".mouette");
      q(".pos-mouette").setAttribute("transform", "translate(-40 " + Math.round(110 + Math.random() * 150) + ")");
      jouer(m, "joue-mouette", { "--dist": "1300px" }); fin(m, "joue-mouette", 15000);
    },
    satellite: function () {
      var s = q(".satellite");
      q(".pos-satellite").setAttribute("transform", "translate(" + Math.round(Math.random() * 250) + " " + Math.round(80 + Math.random() * 170) + ")");
      jouer(s, "joue-satellite", { "--dist": Math.round(700 + Math.random() * 250) + "px" }); fin(s, "joue-satellite", 18000);
    },
    filante: function () {
      var f = q(".filante");
      q(".pos-filante").setAttribute("transform", "translate(" + Math.round(600 + Math.random() * 520) + " " + Math.round(40 + Math.random() * 170) + ")");
      jouer(f, "joue-filante"); fin(f, "joue-filante", 1900);
      var l = D.racine.querySelectorAll(".decor-etoiles circle"), s = l[Math.floor(Math.random() * l.length)];
      if (s) { s.classList.add("eclat"); setTimeout(function () { s.classList.remove("eclat"); }, 4000); }
    },
    soleil: function () { D.racine.classList.add("eclat-jour"); D.eclat = true; D.rare = true; etat(D.p); setTimeout(function () { D.racine.classList.remove("eclat-jour"); D.eclat = false; D.rare = false; if (!D.transition) etat(D.p); }, 5500); },
  };
  function bateau(b) {
    var G = D.geo, x = G.W * (0.05 + Math.random() * 0.4);
    q(".pos-bateau").setAttribute("transform", "translate(" + x.toFixed(0) + " " + (G.mer(x) - 9).toFixed(0) + ")");
    jouer(b, "joue-bateau", { "--dist": Math.round(G.W * 0.35) + "px" }); fin(b, "joue-bateau", 30000);
  }
  var RARES = { jour: ["crabe", "mouette", "voilier", "soleil"], nuit: ["dauphin", "chalutier", "satellite", "filante"] };
  function planifier(quoi, min, max) {
    setTimeout(function () {
      if (D && !calme()) {
        if (quoi === "vague") grosseVague();
        else if (!D.rare) { var l = RARES[nuit() ? "nuit" : "jour"]; EVENEMENTS[l[Math.floor(Math.random() * l.length)]](); }
      }
      planifier(quoi, min, max);
    }, (min + Math.random() * (max - min)) * 1000);
  }
  window.evenementDecor = function (nom) { if (D && EVENEMENTS[nom]) EVENEMENTS[nom](); else return "Au choix : " + Object.keys(EVENEMENTS).join(", "); };

  document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest("[data-bascule-theme]")) basculer(); });
  // Sans décor : seulement le mode jour / nuit, vérifié toutes les 10 s et au retour sur l'onglet (aucune animation)
  function sansDecor() {
    var suivre = function () { var v = voulu(Date.now()); if (v !== racine.getAttribute("data-theme")) montrer(v); else maj(); };
    racine.classList.add("sans-decor");
    montrer(voulu(Date.now()));
    setInterval(suivre, 10000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) suivre(); });
  }
  function pret() { if (SANS_DECOR) { sansDecor(); return; } maj(); decor(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", pret); else pret();
})();
