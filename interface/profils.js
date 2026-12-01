// profils.js — choix et réglage du profil de notation, commun aux pages « Rechercher sur C411 » et « Ma bibliothèque »
// (servi en /profils.js par recherche-c411.js ; demande /note.js avant).
//
// Profils de base : Note.v2.PROFILS (note.js). Tes profils enregistrés : sur le NUC (profils.json, /api/profils), donc les mêmes
// sur le PC et le téléphone. Le profil choisi et ses réglages en cours restent dans le navigateur (localStorage « recherche-profil »),
// communs aux deux pages.
//   - un réglage modifié : « <profil> (modifié) », avec « Réinitialiser » (valeurs enregistrées du profil) ;
//   - « Enregistrer » (remplace ses réglages ; profil de base : ta version, voir plus bas), « Revenir à l'original » (profil de
//     base), « Enregistrer sous… » (nouveau nom), « Supprimer » (tes profils).
// Utilisation : const P = Profils.brancher({ surChangement: (profil) => {...} }) ; P.profil = { nom (affiché), r (réglages) } ;
// P.mode = « rapide » ou « pousse » (notation poussée, 18/11/2026 : liste « Notation » placée après le profil, choix gardé dans le
// navigateur, localStorage « note-mode », commun aux deux pages ; un changement appelle aussi surChangement).
// Éléments attendus dans la page : #profil (select), #modifier, #reglages, #exemple, #profil-actions.
//
// Lot 4b (10/11/2026) : le serveur place devant ce fichier « var INSTALLATION = { equipement, profilDefaut } »
// (questionnaire « Ton équipement » de la page /reglages) :
//   - l'équipement est donné à la note (Note.v2.equipement) : ce que l'écran et l'appareil lisent (critères d'équipement) ;
//   - le profil conseillé par le questionnaire est le profil de départ d'un navigateur qui n'a encore rien choisi ;
//   - au retour sur l'onglet, l'équipement est redemandé (modifié entre-temps dans la page /reglages : les notes suivent).
// Lot VOSTFR (11/11/2026) : réglages « VO requise » (Langue) et « Sous-titres français » ; un profil enregistré avant n'a pas « st » :
// il compte comme « Indifférents » (aucune note ne change, pas de « (modifié) »).
// 22/11/2026 : « Dolby Vision sans HDR10 » et « Fichier AVI » ne sont plus dans le profil (Ton équipement) ; les réglages
// d'affichage de Rechercher (3D, Opus, note minimale) non plus (ligne « Masquer » de la page) : valeurs enregistrées ignorées.
// Profils de base enregistrables (22/11/2026) : « Enregistrer » garde tes réglages d'un profil de base sous son nom dans
// profils.json (sur le NUC : les mêmes sur tous tes appareils) ; « (modifié) » reste affiché tant qu'il diffère de l'original
// (Note.v2.PROFILS) ; « Revenir à l'original » efface ta version enregistrée. « Mes profils » ne liste pas ces versions.
// Un profil par dossier (20/11/2026, Ma bibliothèque) : brancher({ cle }) choisit où le choix est gardé dans le navigateur
// (par défaut « recherche-profil », celui de la page Rechercher) ; api.changerCle(cle) passe la page sur le profil d'un autre
// dossier ; api.profilDe(cle) donne le profil d'un dossier sans toucher à la page. Un dossier encore jamais réglé reçoit une
// copie du profil de la page Rechercher (au premier lancement : ton profil de toujours). Le choix garde la marque « m »
// (modifié ou non) : un profil enregistré non modifié suit ses réglages du NUC (« Enregistrer » depuis un autre dossier ou
// depuis Rechercher le met à jour partout) ; un profil modifié garde ses réglages à lui.

(function (racine) {
  const V2 = racine.Note.v2;
  const CLE = "recherche-profil";
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const nb = (x) => Number(x).toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  const $ = (id) => document.getElementById(id);
  const DEFAUT = "HDLight 1080p";
  // réglage absent d'un profil enregistré avant son ajout (lot VOSTFR : « st ») : sa valeur neutre, pour ne pas afficher « (modifié) »
  const NEUTRE = V2.NEUTRES || { st: "indiff" };
  const val = (r, k) => String(r?.[k] ?? NEUTRE[k]);
  const pareil = (a, b) => V2.CHAMPS.every(([k]) => val(a, k) === val(b, k));
  const INST = (typeof INSTALLATION === "object" && INSTALLATION) || {};
  V2.equipement(INST.equipement || {});
  const reprendre = (p) => ({ ...V2.PROFILS[DEFAUT], ...p.r });

  function brancher({ surChangement = () => {}, cle = CLE, plusieurs = false } = {}) {
    let perso = {};                         // nom -> réglages (profils.json du serveur ; un nom de profil de base = ta version de ce profil)
    let charge = false;                     // tes profils pas encore reçus du serveur : le profil choisi est gardé tel quel
    let cleEtat = cle;                      // où le choix est gardé dans le navigateur
    const lireCle = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } };
    const ecrireCle = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* navigation privée */ } };
    const estBase = (nom) => !!V2.PROFILS[nom];
    // réglages d'un profil : ta version enregistrée (profil de base compris), sinon l'original pour un profil de base
    const connue = (nom) => (perso[nom] && { ...(V2.PROFILS[nom] || {}), ...NEUTRE, ...perso[nom] }) || V2.PROFILS[nom] || null;
    const mesNomsDe = () => Object.keys(perso).filter((n) => !estBase(n));
    // « (modifié) » : un profil de base qui diffère de l'original ; un de tes profils qui diffère de ses réglages enregistrés
    const differe = (nom, r) => (estBase(nom) ? !pareil(r, V2.PROFILS[nom]) : !!connue(nom) && !pareil(r, connue(nom)));
    // choix gardé sous la clé k ; dossier jamais réglé : copie du profil de la page Rechercher
    const choixDe = (k) => {
      let p = lireCle(k);
      // 01/12/2026 : Ma bibliothèque (plusieurs) ne copie plus le profil de Rechercher : dossier jamais réglé = HDLight 1080p
      if (!p && k !== CLE && !plusieurs) { p = lireCle(CLE); if (p) ecrireCle(k, p); }
      return p;
    };
    const etatDe = (k) => {                 // { nom, r } : profil de départ et réglages en cours
      const p = choixDe(k);
      // choix gardé sans marque « m » (avant le 20/11/2026) : marqué dès que ses réglages peuvent être comparés à ceux du profil
      if (p?.r && p.nom && p.m === undefined && connue(p.nom) && charge) { p.m = !pareil(reprendre(p), connue(p.nom)); ecrireCle(k, p); }
      if (p?.r && p.nom && p.nom !== "personnalisé") {
        const s = p.m === false ? connue(p.nom) : null;                             // non modifié : réglages actuels du profil
        return { nom: p.nom, r: s ? { ...s } : reprendre(p) };
      }
      if (p?.r) return { nom: DEFAUT, r: reprendre(p) };                            // ancien « Personnalisé » : gardé comme HDLight modifié
      const d = INST.profilDefaut;                                                  // rien de choisi dans ce navigateur : le profil conseillé par « Ton équipement »
      // 01/12/2026 : seulement pour Rechercher ; dans Ma bibliothèque, « Mon équipement » (souvent 4K HDR) mettait presque tout en « Qualité insuffisante »
      if (!plusieurs && d?.nom && d.r) return { nom: d.nom, r: { ...V2.PROFILS[DEFAUT], ...d.r } };
      return { nom: DEFAUT, r: { ...V2.PROFILS[DEFAUT] } };
    };
    let etat = etatDe(cleEtat);
    const source = (nom) => connue(nom) || (!charge && nom === etat.nom ? etat.r : null);
    const modifie = () => !pareil(etat.r, source(etat.nom));
    const CLE_MODE = "note-mode";
    const lireMode = () => { try { return localStorage.getItem(CLE_MODE) === "pousse" ? "pousse" : "rapide"; } catch (e) { return "rapide"; } };
    const api = { profil: null, mode: lireMode() };
    // liste « Notation » (rapide / poussée), juste après le choix du profil
    (() => {
      const sel = document.createElement("select");
      sel.id = "notation"; sel.setAttribute("aria-label", "Notation");
      sel.title = "Rapide : débit, résolution, codec, 10 bits, effort de l'encodeur. Poussée : en plus, les paramètres d'encodage publiés dans le MediaInfo (CRF, 2 passes, réglages qui gardent le détail) et la difficulté du film, mesurée sur ses versions x265 en CRF ; sans paramètres publiés, note d'un encodage moyen.";
      sel.innerHTML = V2.MODES.map(([v, l]) => `<option value="${v}"${v === api.mode ? " selected" : ""}>Notation ${esc(l.toLowerCase())}</option>`).join("");
      sel.onchange = () => { api.mode = sel.value === "pousse" ? "pousse" : "rapide"; try { localStorage.setItem(CLE_MODE, api.mode); } catch (e) { /* */ } surChangement(api.profil); };
      const apres = $("modifier") || $("profil");
      apres.parentNode.insertBefore(sel, apres);
    })();
    const publier = () => {
      const m = modifie();
      api.profil = { nom: etat.nom + (differe(etat.nom, etat.r) ? " (modifié)" : ""), r: etat.r };
      // « m » (différent de ses réglages du NUC) seulement quand tes profils sont reçus du NUC ; sinon la marque d'avant est gardée
      const avant = lireCle(cleEtat);
      ecrireCle(cleEtat, { nom: etat.nom, r: etat.r, v: 2, m: charge ? m : avant?.nom === etat.nom ? avant.m : undefined });
    };
    // profil d'un autre dossier (Ma bibliothèque, vue « Tout ») : { nom (affiché), r }
    api.profilDe = (k) => {
      if (k === cleEtat) return api.profil;
      const e = etatDe(k);
      return { nom: e.nom + (differe(e.nom, e.r) ? " (modifié)" : ""), r: e.r };
    };
    api.cle = () => cleEtat;
    api.changerCle = (k) => {
      if (k === cleEtat) return;
      cleEtat = k; etat = etatDe(k);
      publier(); dessiner(); surChangement(api.profil);
    };

    function dessiner() {
      if (!source(etat.nom)) etat.nom = DEFAUT;   // profil supprimé ailleurs : ses réglages restent, comptés comme HDLight modifié
      const m = modifie(), base = estBase(etat.nom), aMaVersion = base && !!perso[etat.nom], loinOriginal = base && differe(etat.nom, etat.r);
      const opt = (n) => `<option value="${esc(n)}"${n === etat.nom ? " selected" : ""}>${esc(n)}${(n === etat.nom ? differe(n, etat.r) : estBase(n) && perso[n] && differe(n, connue(n))) ? " (modifié)" : ""}</option>`;
      const mesNoms = [...new Set([...mesNomsDe(), ...(!charge && !base ? [etat.nom] : [])])].sort((a, b) => a.localeCompare(b));
      $("profil").innerHTML = Object.keys(V2.PROFILS).map(opt).join("") + (mesNoms.length ? `<optgroup label="Mes profils">${mesNoms.map(opt).join("")}</optgroup>` : "");
      $("reglages").innerHTML = V2.CHAMPS.map(([k, lib, choix, min, max, pas]) => choix === "nombre"
        ? `<label>${esc(lib)}<input type="number" data-c="${k}" min="${min}" max="${max}" step="${pas}" value="${esc(val(etat.r, k))}"></label>`
        : `<label>${esc(lib)}<select data-c="${k}">${choix.map((c) => `<option value="${c[0]}"${val(etat.r, k) === c[0] ? " selected" : ""}>${esc(c[1])}</option>`).join("")}</select></label>`).join("");
      $("reglages").querySelectorAll("[data-c]").forEach((x) => x.onchange = () => {
        const k = x.dataset.c, num = x.type === "number";
        const val = num ? parseFloat(String(x.value).replace(",", ".")) : x.value;
        if (num && !(val >= 0)) { x.value = etat.r[k] ?? NEUTRE[k] ?? ""; return; }
        etat = { nom: etat.nom, r: { ...etat.r, [k]: val } };
        changer();
      });
      const b = [];
      if (m && (!base || aMaVersion)) b.push(`<button type="button" class="petit" data-p="reinit" title="remettre ${base ? "tes réglages enregistrés" : "les réglages enregistrés"} de « ${esc(etat.nom)} »">Réinitialiser</button>`);
      if (m) b.push(`<button type="button" class="petit" data-p="enreg" title="${base ? `garder ces réglages pour « ${esc(etat.nom)} », sur tous tes appareils ; « Revenir à l'original » les efface` : `remplacer les réglages de ton profil « ${esc(etat.nom)} »`}">Enregistrer</button>`);
      if (aMaVersion || loinOriginal) b.push(`<button type="button" class="petit" data-p="original" title="remettre les réglages d'origine de « ${esc(etat.nom)} »${aMaVersion ? " et effacer ta version enregistrée" : ""}">Revenir à l'original</button>`);
      if (loinOriginal || !base) b.push(`<button type="button" class="petit" data-p="sous">Enregistrer sous…</button>`);
      if (!base && !m) b.push(`<button type="button" class="petit" data-p="suppr">Supprimer</button>`);
      $("profil-actions").innerHTML = b.join("");
      $("profil-actions").querySelectorAll("[data-p]").forEach((x) => x.onclick = () => action(x.dataset.p));
      const r = etat.r;
      $("exemple").textContent = r.cible > 0 ? `(film de 2 h : cible ${nb(r.cible * 2)} Go, plafond ${nb(Math.max(r.plafond, r.cible) * 2)} Go)` : "(sans limite de poids)";
    }
    function changer() { publier(); dessiner(); surChangement(api.profil); }

    async function envoyer(corps) {
      const rep = await fetch("/api/profils", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
      const j = await rep.json().catch(() => ({}));
      if (!rep.ok) throw new Error(j.erreur || `erreur HTTP ${rep.status}`);
      perso = j.profils || {}; charge = true;
    }
    async function action(quoi) {
      try {
        if (quoi === "reinit") { etat = { nom: etat.nom, r: { ...source(etat.nom) } }; }
        else if (quoi === "enreg") { await envoyer({ action: "enregistrer", nom: etat.nom, r: etat.r }); }
        else if (quoi === "original") {
          if (perso[etat.nom]) await envoyer({ action: "original", nom: etat.nom });
          etat = { nom: etat.nom, r: { ...V2.PROFILS[etat.nom] } };
        }
        else if (quoi === "sous") {
          const nom = (prompt("Nom de ton profil :", estBase(etat.nom) ? `${etat.nom} (perso)` : etat.nom) || "").trim();
          if (!nom) return;
          if (estBase(nom)) { alert("Ce nom est celui d'un profil de base : choisis-en un autre."); return; }
          if (perso[nom] && !confirm(`Le profil « ${nom} » existe déjà : remplacer ses réglages ?`)) return;
          await envoyer({ action: "enregistrer", nom, r: etat.r });
          etat = { nom, r: { ...etat.r } };
        } else if (quoi === "suppr") {
          if (!confirm(`Supprimer ton profil « ${etat.nom} » ?`)) return;
          await envoyer({ action: "supprimer", nom: etat.nom });
          etat = { nom: DEFAUT, r: { ...V2.PROFILS[DEFAUT] } };
        }
        changer();
      } catch (e) { alert(`Profil non enregistré : ${e.message}`); }
    }

    $("profil").onchange = () => { const n = $("profil").value; const s = source(n); if (s) { etat = { nom: n, r: { ...s } }; changer(); } };
    $("modifier").onclick = () => { const h = !$("reglages").hidden; $("reglages").hidden = h; $("modifier").setAttribute("aria-expanded", String(!h)); $("modifier").textContent = h ? "Modifier le profil" : "Fermer les réglages"; };
    publier(); dessiner();
    // tes profils enregistrés sur le NUC (la page s'affiche sans attendre), et l'équipement de l'installation s'il a changé
    let equipementVu = JSON.stringify(V2.equipement());
    const recevoir = (opts = {}) => fetch("/api/profils", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j) return;
      perso = j.profils || {}; charge = true;
      const avant = api.profil.nom, avantR = JSON.stringify(api.profil.r);
      const p = lireCle(cleEtat);                                                   // profil enregistré non modifié : ses réglages du NUC
      if (p?.m === false && p.nom === etat.nom && connue(etat.nom)) etat = { nom: etat.nom, r: { ...connue(etat.nom) } };
      const eq = JSON.stringify(V2.equipement(j.equipement || {}));
      publier(); dessiner();
      if (api.profil.nom !== avant || JSON.stringify(api.profil.r) !== avantR || eq !== equipementVu || opts.toujours) surChangement(api.profil);
      equipementVu = eq;
    }).catch(() => {});
    recevoir({ toujours: plusieurs }); // plusieurs profils (Ma bibliothèque) : ceux des autres dossiers dépendent aussi de tes profils
    // retour sur l'onglet (après un passage par la page « Ton équipement », par exemple) : l'équipement est redemandé
    document.addEventListener("visibilitychange", () => { if (!document.hidden) recevoir({ toujours: plusieurs }); });
    return api;
  }

  racine.Profils = { brancher };
})(this);
