// suivis.js — bouton « Suivre… » du téléchargement semi-automatique (lot D, 24/11/2026), commun aux pages Ma bibliothèque et
// Rechercher (servi en /suivis.js ; le serveur : telechargement-auto.js, adresses /api/suivis…).
// Suivis.brancher({ rafraichir }) : clics des fenêtres « Suivre » et des boutons d'action (data-sp, data-sa) ; rafraichir() redessine
// la page après un changement. Suivis.charger() : état du serveur (Suivis.etat). Suivis.fenetre(cible, opts) : HTML de la fenêtre,
// cible = { type, id, saison, dossier (facultatif : dossier de la ligne de Ma bibliothèque), titre, annee }.
// Seuls les profils ENREGISTRÉS servent (le serveur décide sans page ouverte) : un profil modifié dans le navigateur mais pas
// enregistré est signalé.

(function (racine) {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const sansBarre = (x) => String(x || "").replace(/[\\/]+$/, "") || "/";
  const S = {
    etat: null, ouvert: null,
    sansBarre,
    cle: (type, id, saison, dossier) => `${type}|${id}|${type === "tv" ? saison : ""}|${sansBarre(dossier)}`,
    nomDossier: (cle) => S.etat?.dossiers.find((x) => sansBarre(x.cle) === sansBarre(cle))?.nom || String(cle || "").split(/[\\/]/).pop() || "?",
    de: (type, id, saison, dossier) => S.etat?.suivis.find((s) => s.cle === S.cle(type, id, saison, dossier)) || null,
    deOeuvre: (type, id, saison = null) => (S.etat?.suivis || []).filter((s) => s.type === type && s.id === Number(id) && (type !== "tv" || saison == null || s.saison === saison)),
    async charger() {
      try { const r = await fetch("/api/suivis", { cache: "no-store" }); if (r.ok) S.etat = await r.json(); } catch (e) { /* serveur injoignable */ }
      return S.etat;
    },
    async action(corps) {
      const r = await fetch("/api/suivis/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erreur || `erreur HTTP ${r.status}`);
      await S.charger();
      return j;
    },
  };
  // État court d'un suivi (badge, lignes)
  S.libelleEtat = (s) => {
    if (!s) return "";
    if (s.etat === "bloque") return "bloqué, mis en pause";
    if (s.etat === "attente") return s.dernier?.termine ? "nouvelle version prête : à confirmer (Remplacements)" : `téléchargement en cours${s.dernier?.prog ? ` (${Math.floor(s.dernier.prog * 100)} %)` : ""}`;
    if (s.etat === "file") return S.etat?.enCours?.cle === s.cle ? `en cours : ${S.etat.enCours.etape}` : "en file d'attente";
    if (s.etat === "erreur") return s.resultat?.message || "erreur";
    if (s.proposees?.length) return `${s.proposees.length} version${s.proposees.length > 1 ? "s" : ""} proposée${s.proposees.length > 1 ? "s" : ""}`;
    return s.resultat?.message || "surveillé";
  };
  // Fenêtre « Suivre » (ou « Suivi » : changer le profil, traiter maintenant, arrêter)
  // opts.profilNavigateur : { nom, r } du profil affiché pour ce dossier (pour signaler des réglages non enregistrés)
  S.fenetre = (c, opts = {}) => {
    const E = S.etat;
    if (!E) return `<div class="pop-suivi"><span class="sous">État du téléchargement automatique pas encore reçu…</span></div>`;
    if (E.sansQbit) return `<div class="pop-suivi"><span class="sous">Sans qBittorrent (Réglages), le téléchargement automatique n'est pas possible.</span></div>`;
    const film = c.type !== "tv";
    const deja = film ? S.deOeuvre("movie", c.id) : S.deOeuvre("tv", c.id, c.saison);
    const ici = c.dossier !== undefined ? S.de(c.type, c.id, c.saison, c.dossier) : (!film ? deja[0] || null : null);
    const occupe = new Set(film ? deja.filter((s) => s !== ici).map((s) => sansBarre(s.dossier)) : []);
    const nomP = String(opts.profilNavigateur?.nom || "").replace(/ \(modifié\)$/, "");
    const options = E.profils.map((p) => {
      const autreDossier = film && c.dossier !== undefined && E.dossiers.length > 1 && sansBarre(p.dossier) !== sansBarre(c.dossier);
      const pris = film && c.dossier === undefined && occupe.has(sansBarre(p.dossier));
      const dis = autreDossier || pris;
      const lib = `${p.nom}${p.maVersion ? " (ta version)" : ""}${film && (c.dossier === undefined || autreDossier) && E.dossiers.length > 1 ? ` → ${S.nomDossier(p.dossier)}` : ""}${pris ? " (déjà suivi)" : ""}`;
      return { p, dis, lib };
    });
    const choisi = (ici && options.find((o) => o.p.nom === ici.profil && !o.dis)) || options.find((o) => o.p.nom === nomP && !o.dis) || options.find((o) => !o.dis);
    let avert = "";
    if (opts.profilNavigateur && choisi && choisi.p.nom === nomP && typeof Note === "object") {
      const V = Note.v2, val = (r, k) => String(r?.[k] ?? (V.NEUTRES || {})[k]);
      if (!V.CHAMPS.every(([k]) => val(opts.profilNavigateur.r, k) === val(choisi.p.r, k)))
        avert = `<span class="avert">Le profil « ${esc(opts.profilNavigateur.nom)} » de ce dossier a des réglages non enregistrés dans ton navigateur : c'est sa version enregistrée qui servira. Pour garder tes réglages, clique d'abord « Enregistrer » à côté du profil.</span>`;
    }
    const titre = `${esc(c.titre)}${c.annee ? ` (${esc(c.annee)})` : ""}${!film ? ` — ${c.saison === 0 ? "épisodes spéciaux" : `saison ${c.saison}`}` : ""}`;
    const sel = `<select data-sp-profil aria-label="Profil">${options.map((o) => `<option value="${esc(o.p.nom)}"${o === choisi ? " selected" : ""}${o.dis ? " disabled" : ""}>${esc(o.lib)}</option>`).join("")}</select>`;
    const cible = esc(JSON.stringify({ type: c.type, id: c.id, saison: c.saison ?? null, dossier: c.dossier, titre: c.titre, annee: c.annee || null }));
    if (ici) {
      return `<div class="pop-suivi" data-cible="${cible}" data-cle-suivi="${esc(ici.cle)}"><b>Suivi de ${titre}${film && E.dossiers.length > 1 ? ` (${esc(S.nomDossier(ici.dossier))})` : ""}</b>
        <span class="sous">${esc(S.libelleEtat(ici))}${ici.resultat?.date ? ` · vérifié le ${new Date(ici.resultat.date).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}</span>
        <label>Profil ${sel}</label>${avert}
        <div class="boutons"><button type="button" data-sp="fermer">Fermer</button><button type="button" data-sp="arreter">Arrêter le suivi</button>${["attente", "bloque"].includes(ici.etat) ? "" : `<button type="button" data-sp="traiter" title="Mettre en tête de la file et la traiter tout de suite, même hors de la plage horaire">Traiter maintenant</button>`}<button type="button" class="principal" data-sp="profil">Changer le profil</button></div></div>`;
    }
    if (!choisi) return `<div class="pop-suivi"><b>Suivre ${titre}</b><span class="sous">Aucun profil enregistré pour ce dossier : règle le dossier de chaque profil dans Ma bibliothèque → Suivis → Réglages.</span><div class="boutons"><button type="button" data-sp="fermer">Fermer</button></div></div>`;
    const sansFichier = !opts.aUnFichier;
    return `<div class="pop-suivi" data-cible="${cible}"><b>Suivre ${titre}${film && c.dossier !== undefined && E.dossiers.length > 1 ? ` pour le dossier ${esc(S.nomDossier(c.dossier))}` : ""}</b>
      <label>Profil ${sel}</label>
      ${film && E.dossiers.length > 1 ? `<span class="sous">${c.dossier !== undefined ? `Profils de ce dossier seulement (dossier de chaque profil : Suivis → Réglages). Pour une autre version dans un autre dossier, suis le film depuis Rechercher : les deux suivis sont indépendants.` : `Le dossier suit le profil (Suivis → Réglages).`}</span>` : ""}${avert}
      <span class="sous">Mise en file d'attente : recherche complète (${(E.reglage.trackers || []).filter((t) => E.trackers?.[t]?.cle).map((t) => E.trackers[t].nom || t).join(", ") || "aucun tracker utilisable"}), fiches ${sansFichier ? "des versions les mieux estimées" : `des versions qui peuvent battre ton fichier de ${E.reglage.ecart} points`}, puis surveillance des nouveautés.${sansFichier ? " Pas de fichier ici : la meilleure version conforme sera téléchargée." : ""}${E.reglage.actif ? "" : " <b>Téléchargement automatique arrêté</b> (Suivis → Réglages) : rien ne sera traité."}</span>
      <div class="boutons"><button type="button" data-sp="fermer">Annuler</button><button type="button" class="principal" data-sp="suivre">Suivre</button></div></div>`;
  };
  // Clics : fenêtre « Suivre » et boutons d'action des suivis (data-sa="action" data-cle data-hash, data-confirmer)
  S.brancher = ({ rafraichir = () => {}, message = (t) => alert(t) } = {}) => {
    document.addEventListener("click", async (ev) => {
      const b = ev.target.closest("[data-sp],[data-sa],[data-suivre]");
      if (!b) return;
      if (b.dataset.suivre !== undefined) { S.ouvert = S.ouvert === b.dataset.suivre ? null : b.dataset.suivre; if (!S.etat) await S.charger(); rafraichir(); return; }
      const pop = b.closest(".pop-suivi");
      try {
        if (b.dataset.sp === "fermer") { S.ouvert = null; rafraichir(); return; }
        if (b.dataset.sp) {
          const c = JSON.parse(pop.dataset.cible || "{}"), profil = pop.querySelector("[data-sp-profil]")?.value, cle = pop.dataset.cleSuivi;
          if (b.dataset.sp === "arreter" && !confirm("Arrêter le suivi ? Les téléchargements déjà ajoutés restent dans qBittorrent.")) return;
          b.disabled = true;
          if (b.dataset.sp === "suivre") await S.action({ action: "suivre", ...c, profil });
          else await S.action({ action: b.dataset.sp, cle, profil });
          S.ouvert = null;
          message(b.dataset.sp === "suivre" ? "Suivi ajouté à la file d'attente." : b.dataset.sp === "arreter" ? "Suivi arrêté." : b.dataset.sp === "traiter" ? "En tête de la file d'attente." : "Profil changé : nouvelle vérification en file d'attente.");
          rafraichir(); return;
        }
        if (b.dataset.sa) {
          if (b.dataset.confirmer && !confirm(b.dataset.confirmer)) return;
          b.disabled = true;
          await S.action({ action: b.dataset.sa, cle: b.dataset.cle, hash: b.dataset.hash });
          rafraichir();
        }
      } catch (e) { b.disabled = false; message(`Impossible : ${e.message}`, true); }
    });
  };
  racine.Suivis = S;
})(this);
