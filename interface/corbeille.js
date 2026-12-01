// corbeille.js — corbeilles des scripts (.corbeille-scripts, une dans chaque dossier des réglages), chargé par server.js.
// Lot D3 (24/11/2026 ; règle 15 du plan du téléchargement automatique, claude/plan-telechargement-auto.md du projet).
//
//   - Vidage automatique : chaque jour, à partir de 4 h (heure de la machine ; Docker : variable TZ), les fichiers qui sont dans une
//     corbeille depuis plus de N jours (7 par défaut) sont effacés définitivement, puis les dossiers devenus vides. Réglage
//     « remplacement » de reglages.json ({ vider, jours } : voir config.reglageRemplacement), modifiable dans Ma bibliothèque →
//     Suivis → Réglages. Un script lancé depuis l'interface (Remplacer, mise à jour de la base…) : le vidage attend sa fin.
//     Interface arrêtée à 4 h : vidage au premier contrôle de la journée après 4 h. Date de mise en corbeille = date de
//     modification du fichier (Remplacer la met à l'heure du déplacement).
//   - Taille des corbeilles (tous les dossiers), relue toutes les heures et après chaque vidage : affichée dans l'onglet Suivis.
//   - mettreALaCorbeille(chemin) : même règle que Remplacer (corbeille du dossier réglé qui contient le fichier, chemin gardé,
//     « (1) » si le nom est pris, date mise à l'heure du déplacement) ; sert au rangement des 4K HDR (rangement-4k.js).
// Sécurité : seuls les fichiers DANS un dossier .corbeille-scripts sont effacés ; les liens symboliques ne sont pas suivis (le lien
// lui-même est effacé, jamais sa cible).
// État : corbeille-vidage.json (dernier vidage). Coût : un contrôle de l'heure toutes les 10 min ; un parcours des corbeilles par
// heure (quelques centaines de fichiers au plus) et un par jour pour le vidage.

const fs = require("fs");
const path = require("path");

const HEURE = 4;                       // vidage à partir de 4 h du matin
const CONTROLE = Number(process.env.CB_CONTROLE || 10 * 60 * 1000);
const NOM = ".corbeille-scripts";
let instance = null;

function demarrer({ config, base, journal = () => {}, scriptEnCours = () => null }) {
  const ETAT = path.join(base, "corbeille-vidage.json");
  const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
  let dernier = lireJson(ETAT, null);  // { jour, date, n, octets, erreurs }
  const taille = { octets: null, le: 0 };
  const jourLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const go = (o) => `${(o / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Go`;
  const corbeilles = () => [...new Set(config.dossiers().map((d) => path.join(path.resolve(d.windows), NOM)))];

  // fichiers d'une corbeille : [{ c, taille, mtime }] (liens symboliques comptés comme des fichiers, jamais suivis)
  async function parcourir(d, l = []) {
    let x; try { x = await fs.promises.readdir(d, { withFileTypes: true }); } catch (e) { return l; }
    for (const e of x) {
      const c = path.join(d, e.name);
      if (e.isDirectory()) await parcourir(c, l);
      else { try { const s = await fs.promises.lstat(c); l.push({ c, taille: s.isFile() ? s.size : 0, mtime: s.mtimeMs }); } catch (err) { /* disparu */ } }
    }
    return l;
  }
  async function majTaille() {
    taille.le = Date.now();
    let t = 0;
    for (const c of corbeilles()) for (const f of await parcourir(c)) t += f.taille;
    taille.octets = t;
    return t;
  }
  // dossiers vides d'une corbeille (pas la corbeille elle-même)
  async function nettoyer(d, racine) {
    let x; try { x = await fs.promises.readdir(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of x) if (e.isDirectory()) await nettoyer(path.join(d, e.name), racine);
    if (d === racine) return;
    try { if (!(await fs.promises.readdir(d)).length) await fs.promises.rmdir(d); } catch (e) { /* pas vide, ou déjà parti */ }
  }
  const dansUneCorbeille = (c) => corbeilles().some((r) => { const x = path.relative(r, c); return x && !x.startsWith("..") && !path.isAbsolute(x); });

  let enCours = false;
  async function vider({ force = false } = {}) {
    const R = config.reglageRemplacement();
    if (enCours) return null;
    if (!force && !R.vider) return null;
    enCours = true;
    try {
      const limite = Date.now() - R.jours * 24 * 3600 * 1000;
      let n = 0, octets = 0, erreurs = 0;
      for (const racine of corbeilles()) {
        for (const f of await parcourir(racine)) {
          if (f.mtime >= limite || !dansUneCorbeille(f.c)) continue;
          try { await fs.promises.unlink(f.c); n++; octets += f.taille; } catch (e) { erreurs++; }
        }
        await nettoyer(racine, racine);
      }
      dernier = { jour: jourLocal(), date: new Date().toISOString(), n, octets, erreurs, jours: R.jours };
      try { fs.writeFileSync(ETAT + ".tmp", JSON.stringify(dernier), "utf8"); fs.renameSync(ETAT + ".tmp", ETAT); } catch (e) { /* refait demain */ }
      if (n || erreurs) journal(`Corbeille des scripts : ${n} fichier${n > 1 ? "s" : ""} de plus de ${R.jours} jours effacé${n > 1 ? "s" : ""} définitivement (${go(octets)})${erreurs ? `, ${erreurs} impossible${erreurs > 1 ? "s" : ""} à effacer` : ""}.`);
      await majTaille();
      return dernier;
    } finally { enCours = false; }
  }
  function controler(maintenant = new Date()) {
    const R = config.reglageRemplacement();
    if (Date.now() - taille.le > 3600 * 1000) majTaille().catch(() => {});
    if (!R.vider || maintenant.getHours() < HEURE || dernier?.jour === jourLocal(maintenant)) return;
    if (scriptEnCours()) return; // Remplacer ou un autre script tourne : au prochain contrôle
    vider().catch((e) => journal(`Corbeille des scripts : vidage impossible (${e.message}).`));
  }
  const minuterie = setInterval(() => controler(), CONTROLE); minuterie.unref?.();
  setTimeout(() => controler(), Math.min(15000, CONTROLE)).unref?.();

  // Même règle que versCorbeille de remplacer-films.js
  function mettreALaCorbeille(chemin) {
    const d = config.dossierDe(chemin);
    if (!d) throw new Error(`hors des dossiers des réglages : ${chemin}`);
    const racine = path.resolve(d.windows);
    const rel = path.relative(racine, chemin);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`hors des dossiers des réglages : ${chemin}`);
    const dest = path.join(racine, NOM, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    let final = dest, k = 1;
    while (fs.existsSync(final)) final = dest.replace(/(\.[^./]+)?$/, (m) => ` (${k++})${m}`);
    fs.renameSync(chemin, final); // même partage : instantané
    const now = new Date();
    const dater = (c) => {
      try { fs.utimesSync(c, now, now); } catch (e) { /* */ }
      let l = []; try { if (fs.lstatSync(c).isDirectory()) l = fs.readdirSync(c); } catch (e) { /* */ }
      for (const x of l) dater(path.join(c, x));
    };
    dater(final);
    taille.le = 0; // relue au prochain contrôle
    return final;
  }

  function etat() {
    const R = config.reglageRemplacement();
    return { octets: taille.octets, le: taille.le ? new Date(taille.le).toISOString() : null, dernier, reglage: R, heure: HEURE };
  }
  instance = { etat, vider, majTaille, mettreALaCorbeille, controler, arreter: () => clearInterval(minuterie), NOM };
  return instance;
}

module.exports = { demarrer, actuelle: () => instance, NOM, HEURE };
