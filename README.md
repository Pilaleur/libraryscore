# LibraryScore

![LibraryScore](images/bandeau-libraryscore.png)

Outil web pour les membres de C411 (et, si tu y as un compte, de YggReborn et V3X), à installer sur un NAS ou un petit serveur Linux qui a **Docker**. Il note tes fichiers vidéo et les versions publiées sur ces trackers, pour garder une bibliothèque de bonne qualité sans fichiers inutilement lourds :

- **Ma bibliothèque** : tes films et tes saisons notés selon ton profil, ce qui mérite d'être remplacé (qualité insuffisante, fichiers trop lourds, place à gagner), puis **Remplacer** l'ancienne version quand la nouvelle est téléchargée.
- **Rechercher** : chercher un film ou une série, voir toutes les versions notées (vidéo, audio, note globale selon ton profil) sur C411, et sur YggReborn et V3X si tu as ajouté leur clé, et les comparer à la tienne. Fonctionne même sans aucun fichier et sans qBittorrent.
- **Suivis** (facultatif) : tu choisis les œuvres à suivre ; quand une version nettement meilleure sort (10 points de plus, dans tous les critères de ton profil), l'outil la télécharge tout seul, à un rythme bas (10 par jour par défaut).
- **Jumeaux** (facultatif) : la même release sur tes autres trackers est ajoutée dans qBittorrent, pointée sur ton fichier : tu partages sur un tracker de plus sans rien télécharger.

Les notes sont les mêmes que celles de l'extension Chrome **ReleaseScore**, qui les affiche directement sur les fiches de C411.

![Ma bibliothèque](images/L1-bibliotheque.png)

![Rechercher](images/L2-rechercher.png)

Tout se règle depuis le navigateur. L'outil ne renomme jamais tes fichiers. Un fichier remplacé va d'abord dans une corbeille, vidée chaque jour des fichiers qui y sont depuis plus de 7 jours (réglable). Seule exception, réglable aussi : l'ancien fichier d'une œuvre suivie par le téléchargement automatique, noté sous 50, est supprimé tout de suite quand tu confirmes le remplacement, si le nouveau fichier est vérifié.

---

## 1. Ce qu'il faut

| | |
|---|---|
| **Obligatoire** | Une machine Linux ou un NAS avec Docker et Docker Compose (version 2) ; processeur x86-64 ou ARM 64 bits. Sur un Synology : le paquet **Container Manager**. |
| **Obligatoire** | Une **clé API C411** : sur C411, clique sur ton avatar (en haut à droite), puis « Intégrations API ». |
| **Obligatoire** | Une **clé TMDB** (gratuite) : crée un compte sur themoviedb.org, puis Paramètres → API → « Clé d'API ». |
| Facultatif | **qBittorrent** (avec son interface web activée) : pour ajouter une version depuis Rechercher (bouton « + qBittorrent ») et pour **Remplacer**. |
| Facultatif | **Plex** : reconnaît mieux tes fichiers. Sans Plex, ils sont reconnus d'après leur nom. |
| Facultatif | **YggReborn** : ta passkey API (menu API → « Guide API »), et si tu veux des notes exactes, ton cookie de session. **V3X** : une clé « à droits limités » (Réglages → Intégrations), avec seulement « Torznab/RSS (lecture) ». Sans elles, l'outil cherche sur C411 seulement. |
| Facultatif | Un **robot Telegram**, pour recevoir les alertes des Suivis. |

Windows n'est pas pris en charge.

L'outil est diffusé en **deux archives au contenu identique** : prends celle qui t'arrange.

| Archive | Pour qui |
|---|---|
| `libraryscore-X.Y.Z.zip` (par exemple `libraryscore-1.0.0.zip`) | NAS Synology (File Station l'extrait d'un clic), ou si tu prépares le dossier depuis Windows ou macOS. |
| `libraryscore-X.Y.Z.tar.gz` | Ligne de commande sous Linux. |

Deux façons d'installer : **en ligne de commande** (partie 2A), ou **sur un Synology sans ligne de commande** (partie 2B). Ne suis qu'une des deux.

---

## 2A. Installation en ligne de commande (Linux)

Les commandes sont à taper sur la machine (en SSH, par exemple).

**1. Extraire l'archive** dans le dossier de ton choix, puis entrer dans le dossier créé :

```
tar xzf libraryscore-*.tar.gz
```

```
cd libraryscore
```

**2. Trouver ton identifiant d'utilisateur** (celui qui possède tes films) :

```
id
```

Exemple de réponse : `uid=1000(marie) gid=1000(marie) groups=1000(marie),27(sudo)`. Retiens le nombre qui suit `uid=` et celui qui suit `gid=` (ici 1000 et 1000). Ce qui suit `groups=` ne sert pas.

**3. Copier l'exemple, puis adapter la copie.** L'archive contient `docker-compose.exemple.yml`. Copie-le une seule fois sous le nom `docker-compose.yml` :

```
cp docker-compose.exemple.yml docker-compose.yml
```

C'est cette copie, `docker-compose.yml`, que tu adaptes (avec `nano docker-compose.yml`, par exemple) et que Docker utilise. Une mise à jour de l'outil ne la remplace jamais. Seules les lignes marquées « À ADAPTER » changent :

| Ligne | Quoi mettre |
|---|---|
| `user: "1000:1000"` | Les deux nombres de l'étape 2, séparés par deux-points (uid:gid). Garde les guillemets. |
| `TZ: Europe/Paris` | Ton fuseau horaire. Laisse tel quel en France. |
| `- /CHEMIN/DE/TES/FILMS:/films` | À gauche des deux-points, le vrai dossier de tes films sur la machine. Tu peux laisser `/films` à droite. |
| `- /CHEMIN/DE/TES/SÉRIES:/series` | Pareil pour les séries. Sans séries : supprime la ligne. |
| Tout le reste | Laisse par défaut. |

Le chemin de gauche doit être écrit **exactement** comme le dossier s'appelle sur la machine : majuscules, espaces et **accents compris** (`/srv/Séries` n'est pas `/srv/Series`). Garde le même décalage en début de ligne que dans l'exemple (des espaces, pas de tabulation).

Conseil : à droite, mets les **mêmes chemins que dans ton conteneur qBittorrent**. Exemple : si qBittorrent voit tes films dans `/data/films`, écris `- /srv/Films:/data/films`. Les réglages sont alors plus simples (étape « Dossiers » plus bas).

Plusieurs dossiers de films ou de séries (films 4K, animés…) : voir la partie 7.

**4. Créer le dossier des données** (à côté de `docker-compose.yml`, avec ton utilisateur : pas avec `sudo`) :

```
mkdir -p donnees
```

**5. Construire et démarrer** (la première fois : 1 à 3 minutes, l'image Node.js est téléchargée) :

```
docker compose up -d --build
```

**6. Ouvrir l'interface** depuis un navigateur du réseau local : `http://<adresse de la machine>:4111`. L'**assistant de configuration** s'ouvre (partie 3).

---

## 2B. Installation sur un NAS Synology (Container Manager, sans ligne de commande)

Tout se fait dans DSM, depuis ton navigateur. Dans les exemples, le NAS a un dossier partagé `docker` sur le volume 1 (Container Manager le crée à son installation) : adapte si le tien est ailleurs.

**1. Extraire l'archive.** Dans File Station, ouvre le dossier partagé `docker`, puis Charger → « Charger - Ignorer » et choisis le fichier `.zip`. Clic droit sur le fichier envoyé → Extraire → **Extraire ici**. Tu obtiens le dossier `docker/libraryscore`. Le `.zip` peut ensuite être supprimé.

![File Station : Extraire ici](images/L3-extraire-ici.png)

**2. Créer le dossier des données.** Entre dans `libraryscore`, puis Créer → **Créer dossier**, nommé `donnees` (sans accent, en minuscules), puis OK.

![Créer dossier : donnees](images/L4b-creer-dossier.png)

![Le dossier donnees créé](images/L4-donnees-cree.png)

**3. Trouver ton identifiant d'utilisateur**, sans SSH, avec une tâche qui écrit la réponse dans un fichier :

- Panneau de configuration → Planificateur de tâches → Créer → Tâche planifiée → **Script défini par l'utilisateur**.
- Onglet « Général » : dans « Tâche », remplace le nom proposé (« Task 1 »…) par `identifiant` ; **Utilisateur : ton compte**, celui qui possède tes films (pas `root`) ; décoche « Activé » (la tâche ne servira qu'une fois, à la main).

![Planificateur : onglet Général](images/L5-general.png)
- Onglet « Programmer » : laisse par défaut.
- Onglet « Paramètres de tâche » : laisse les notifications décochées, et dans « Script défini par l'utilisateur », colle :

```
id > /volume1/docker/libraryscore/id.txt
```

![Planificateur : onglet Paramètres de tâche](images/L6-parametres-tache.png)

- Valide (OK), puis sélectionne la tâche dans la liste, clique sur « Exécuter » et confirme (OK).
- Dans File Station, le fichier `id.txt` est apparu dans `docker/libraryscore` (bouton Actualiser si besoin) : clic droit → Télécharger, puis ouvre-le. Il contient une ligne comme celle-ci :

```
uid=1026(marie) gid=100(users) groups=100(users),101(administrators)
```

- Retiens le nombre qui suit `uid=` (ici **1026**) et celui qui suit `gid=` (ici **100**). Ce qui suit `groups=` ne se recopie pas.
- Tu peux ensuite supprimer la tâche et le fichier `id.txt`.

Cet utilisateur doit avoir le droit d'écriture sur le dossier `donnees` et sur tes dossiers de films et de séries.

**4. Préparer ton `docker-compose.yml`** (le texte que Container Manager va utiliser). Copie ce bloc dans un éditeur de texte simple (Bloc-notes, TextEdit), puis change seulement les trois lignes indiquées dessous :

```
services:
  libraryscore:
    build: .
    pull_policy: build
    image: libraryscore:local
    container_name: libraryscore
    restart: unless-stopped
    init: true
    user: "1026:100"
    ports:
      - "4111:4111"
    environment:
      TZ: Europe/Paris
    extra_hosts:
      - "host.docker.internal:host-gateway"
    volumes:
      - ./donnees:/donnees
      - /volume1/Films:/films
      - /volume1/Séries:/series
```

| Ligne | Quoi mettre |
|---|---|
| `user: "1026:100"` | Tes deux nombres de l'étape 3, séparés par deux-points. Garde les guillemets. |
| `- /volume1/Films:/films` | À gauche des deux-points, ton dossier de films. Laisse `/films` à droite. |
| `- /volume1/Séries:/series` | Pareil pour les séries. Sans séries : supprime la ligne. |
| Tout le reste | Laisse tel quel. |

- Le chemin de gauche s'écrit `/volume1/` suivi du nom du dossier **exactement comme File Station l'affiche**, majuscules et **accents compris** : `/volume1/Séries`, pas `/volume1/Series`. Pour un sous-dossier : `/volume1/video/Films`. En cas de doute : clic droit sur le dossier dans File Station → Propriétés, ligne « Emplacement ».
- Garde le même décalage en début de ligne (des espaces, pas de tabulation).
- La version complète, commentée, est dans le fichier `docker-compose.exemple.yml` de l'archive (même contenu, avec des explications).

Conseil : à droite, tu peux mettre les **mêmes chemins que dans ton conteneur qBittorrent**. Exemple : si qBittorrent voit tes films dans `/data/films`, écris `- /volume1/Films:/data/films`.

**5. Créer le projet.** Container Manager → Projet → Créer :

| Champ | Quoi mettre |
|---|---|
| Nom du projet | `libraryscore` (minuscules, sans espace). |
| Chemin | Bouton « Définir le … », puis le dossier `docker` → `libraryscore` → « Sélectionnez ». |
| Source | **« Créer un fichier docker-compose.yml »** : un éditeur apparaît. Colles-y ton texte de l'étape 4 (Ctrl+V), puis « Suivant ». |
| Paramètres du portail Web | Ne coche rien, « Suivant ». |
| Résumé | Laisse « Démarrer le projet dès sa création » coché, puis **« Effectué »**. |

![Créer un projet : texte collé](images/L7-creer-projet-yaml.png)

![Créer un projet : résumé](images/L8-resume-projet.png)

(Tu as déjà un `docker-compose.yml` prêt sur ton ordinateur ? Envoie-le dans `docker/libraryscore` avec File Station : Container Manager propose alors de l'utiliser.)

La construction de l'image prend 1 à 3 minutes, y compris sur un NAS ARM : une fenêtre affiche l'avancement. Attends la ligne `Exit Code: 0`, puis « Fermer ». Le projet apparaît avec un point vert.

![Construction terminée](images/L9a-construction-ok.png)

![Projet en marche](images/L9-projet-vert.png)

**6. Ouvrir l'interface** depuis un navigateur du réseau local : `http://<adresse du NAS>:4111` (la même adresse que DSM, avec `:4111` à la fin). L'**assistant de configuration** s'ouvre (partie 3).

**Corriger une ligne après coup** (un chemin faux, par exemple) : Container Manager → Projet → double-clic sur le projet → bouton **« Arrêt »** (la configuration ne se modifie pas pendant que le projet tourne). Puis onglet « Configurations YAML » → corrige → « Sauvegarder » → choisis « Créer et démarrer le projet (reconstruire l'image) » → OK.

![Sauvegarder : reconstruire l'image](images/M2-reconstruire-image.png)

---

## 3. L'assistant de configuration

Il s'ouvre au premier lancement. Rien d'autre n'est accessible tant qu'il n'est pas terminé. La plupart des étapes ont un bouton « Tester ». Tout se modifie ensuite depuis le lien **« Réglages »** de l'accueil.

| Étape | Quoi y mettre |
|---|---|
| **1. Mot de passe** | Obligatoire, 8 caractères au moins. Le navigateur demandera aussi un nom d'utilisateur : n'importe lequel convient. Prénom : facultatif (salutation de l'accueil). |
| **2. qBittorrent** | Facultatif (laisse l'adresse vide si tu n'en as pas). Adresse : si qBittorrent tourne sur la même machine, `http://host.docker.internal:8080` (ou son port). Identifiant et mot de passe de son interface web. |
| **3. Dossiers** | Une ligne par dossier : son contenu (Films ou Séries) et ses deux chemins. « Vu par l'outil » = le chemin de droite de `docker-compose.yml` (`/films`, `/series`) : le texte gris dans les cases n'est qu'un exemple, tape-le. « Vu par qBittorrent » = le chemin que qBittorrent affiche pour ce même dossier (colonne « Chemin de sauvegarde ») ; vide = le même. « Tester » compte les vidéos trouvées. **« Sous-dossiers ignorés »** : noms de dossiers, séparés par des virgules, dont le contenu ne doit pas entrer dans la base (un dossier de téléchargements en cours, par exemple) ; vide = aucun. Les dossiers techniques du NAS (`@eaDir`, `#recycle`, `#snapshot`) sont toujours ignorés. |
| **4. Clés TMDB, C411 et autres trackers** | TMDB et C411 : obligatoires (voir « Ce qu'il faut »). YggReborn (passkey, cookie de session) et V3X : facultatives ; chaque clé a un bouton « Tester ». Robot Telegram : facultatif. Tape un tiret (-) seul pour effacer une clé enregistrée. |
| **5. Plex** | Facultatif. Adresse (même machine : `http://host.docker.internal:32400`) et jeton (« X-Plex-Token » : dans Plex, un film → ⋯ → Voir les infos → Voir le XML ; le jeton est à la fin de l'adresse). |
| **6. Automatismes** | Facultatif : ce que l'outil fait tout seul. « Rangement des séries » (Désactivé par défaut), « Mise à jour de la base » (« Jamais (à la main) » par défaut) et partage automatique sur tes autres trackers (désactivé par défaut). Détail dans la partie 6. Tu peux tout laisser par défaut et y revenir plus tard. |
| **7. Apparence** | Lieu du ciel (heure réelle du lever et du coucher du soleil), décor affiché ou masqué. |
| **8. Ton équipement** | Facultatif mais conseillé : ta télé ou ton écran. L'outil en déduit un profil de notes adapté (définition, HDR, son…). Chaque question peut rester sur « Je ne sais pas ». |
| **9. Terminé** | Récapitulatif, puis « Enregistrer et ouvrir l'accueil ». L'outil redémarre (une vingtaine de secondes sur un NAS), puis le navigateur demande de se connecter : n'importe quel nom d'utilisateur, et le mot de passe de l'étape 1. |

Certains changements (adresse, dossier, identifiants qBittorrent, clé C411, automatisme) **redémarrent l'interface** : la page revient toute seule après quelques secondes.

![Assistant : étape Dossiers](images/L10-dossiers.png)

![Assistant : récapitulatif](images/L11-recapitulatif.png)

---

## 4. Premiers pas

1. **Rechercher** fonctionne tout de suite.
2. Si tu as des dossiers : ouvre la tuile **LibraryScore** de l'accueil et lance **« Mettre à jour la base du NAS »**. La première fois, l'outil analyse tous tes fichiers (MediaInfo lit le début de chacun) : compte un moment, selon le nombre de fichiers et la vitesse du NAS. Les fois suivantes, seuls les fichiers nouveaux ou modifiés sont analysés.

![Mettre à jour la base du NAS](images/L12-mettre-a-jour-base.png)
3. Ensuite : **Ma bibliothèque**. Chaque dossier y est noté avec le profil **HDLight 1080p** tant que tu ne lui en as pas choisi un autre : ouvre le dossier (boutons en haut de la page) et choisis son profil, par exemple « Mon équipement » (le profil créé par le questionnaire) pour un dossier de films 4K. Rechercher, lui, part de « Mon équipement ». Le choix est gardé par ton navigateur. Pour un fichier à remplacer, « Chercher sur C411 » ouvre Rechercher sur cette œuvre ; ajoute la version choisie avec « + qBittorrent ». Une fois téléchargée, « Remplacer l'ancienne » apparaît sur la ligne de l'ancien fichier.
4. **« Simuler »** est cochée au premier lancement de « Remplacer » depuis la page LibraryScore : l'outil montre ce qu'il ferait, sans rien modifier. Relis, puis relance sans la case. Le bouton « Remplacer l'ancienne » de Ma bibliothèque, lui, remplace pour de vrai, après ta confirmation : l'ancien fichier va dans la corbeille (gardé 7 jours, puis effacé automatiquement), sauf pour une œuvre suivie notée sous 50 (supprimé tout de suite si le nouveau fichier est vérifié ; le panneau l'indique fichier par fichier avant que tu confirmes). Réglages : Ma bibliothèque → onglet Suivis → Réglages → « Anciens fichiers remplacés ».

L'outil respecte les limites de C411 (75 % du nombre de requêtes autorisé) : une recherche prend quelques secondes par œuvre. YggReborn et V3X sont interrogés au plus 10 fois par minute (à la demande du support de YggReborn), avec une pause automatique si un tracker demande de ralentir : leurs versions arrivent après celles de C411, et leurs notes exactes petit à petit.

**Où va un torrent ajouté par « + qBittorrent »** (page Rechercher) : il est ajouté à l'arrêt, à toi de le démarrer dans qBittorrent (avec le partage automatique, partie 6 : il démarre tout de suite).

- Un film va dans ton dossier Films.
- Une série, rangement des séries désactivé (partie 6) : elle va dans ton dossier Séries ; si tu as déjà cette série, le dossier « à côté de ses saisons » est proposé en premier.
- Une série, rangement des séries activé : elle est ajoutée dans ton dossier Films, puis l'outil la range tout seul dans Séries.
- Quand plusieurs dossiers sont possibles, une petite liste « Ajouter dans quel dossier ? » s'ouvre : un clic sur un dossier ajoute le torrent. Ton dernier choix est proposé en tête la fois suivante (après « à côté de ses saisons »).

---

## 5. Sécurité et vie privée

- **Réseau local seulement** : ne redirige **jamais** le port 4111 sur ta box.
- Tes clés et mots de passe sont dans `donnees/configuration/secrets.json`, lisible seulement par ton utilisateur. Le mot de passe de l'interface y est enregistré sous forme d'empreinte. **Ne partage jamais le dossier `donnees`.**
- L'outil ne contacte que C411, TMDB, YggReborn et V3X (seulement si tu as mis leur clé), Telegram (seulement si tu as configuré le robot), et ton qBittorrent et ton Plex s'ils sont configurés. Chaque clé ne part que vers son site. Il n'envoie rien ailleurs.
- **YggReborn injoignable** alors que le site s'ouvre sur ton ordinateur : certaines box (la Bbox notamment) le bloquent au niveau DNS. Dans ce cas, règle ton NAS ou ta machine sur d'autres DNS (par exemple Cloudflare `1.1.1.1` ou Quad9 `9.9.9.9`).
- **Mot de passe oublié** : dans `donnees/configuration/secrets.json`, supprime la ligne `"interfaceMotDePasse"`. L'assistant revient au chargement suivant de la page, avec tes réglages.
- **Fichier des réglages abîmé** (`donnees/configuration/reglages.json` modifié à la main, avec une virgule en trop par exemple) : l'outil continue avec la dernière version lisible, qu'il garde de côté. Toutes les pages renvoient alors à Réglages, où un bandeau rouge l'explique ; le bouton **« Reprendre la dernière version lisible »** remet le fichier en état (le fichier abîmé est gardé à côté, sous le nom `reglages.json.illisible`). Tant que ce n'est pas réparé, « Enregistrer » est bloqué. En pratique, tout se règle depuis la page Réglages : tu n'as pas besoin de modifier ce fichier à la main.

---

## 6. Automatismes (facultatif)

Réglages → étape **« Automatismes »**. Sur une nouvelle installation, tout est désactivé. Aucune tâche planifiée n'est à créer sur la machine : c'est l'outil qui s'en charge, tant qu'il est démarré.

**Mise à jour de la base**

| Choix | Effet |
|---|---|
| Jamais (à la main) | Par défaut. Tu lances « Mettre à jour la base du NAS » toi-même quand tu as ajouté des fichiers. |
| Chaque semaine | Tu choisis le jour et l'heure (sous la forme `23:30`). |
| Chaque jour | Tu choisis l'heure. |

Choisis une heure où tu ne te sers pas de l'outil. Seuls les fichiers nouveaux ou modifiés sont analysés. Si une autre action tourne à ce moment-là, la mise à jour attend qu'elle soit finie. Si l'outil est arrêté à l'heure choisie, elle n'est pas rattrapée : elle se fera la fois suivante.

**Rangement des séries**

| Choix | Effet |
|---|---|
| Désactivé | Par défaut. Rien n'est déplacé. Sur Rechercher, « + qBittorrent » te laisse choisir le dossier d'une série. |
| Activé | Une série ajoutée à qBittorrent dans un dossier Films, sans catégorie, est déplacée dans `Séries/<Titre>/Saison N`, à côté de ses saisons si tu l'as déjà. Les films ne bougent pas. |

Le rangement demande qBittorrent (étape 2) et un dossier Séries (étape 3) : sans eux, le choix est grisé. C'est qBittorrent qui déplace le torrent : le partage continue. La série est identifiée sur TMDB ; en cas de doute, rien n'est déplacé. Un animé va dans `Séries/Animés/<Titre>` seulement si le dossier `Animés` existe déjà.

**Partage automatique sur tes autres trackers** (Réglages → « Automatismes », bloc « Partage sur tes autres trackers » ; demande qBittorrent et au moins une clé d'un autre tracker)

| Choix | Effet |
|---|---|
| Désactivé | Par défaut. « + qBittorrent » ajoute la version à l'arrêt. Le bouton « Partager aussi sur… » de Rechercher reste disponible pour une version déjà dans qBittorrent. |
| Activé | « + qBittorrent » démarre la version tout de suite. Quand le téléchargement est fini, la même release sur tes autres trackers (cases « Partager sur ») est comparée fichier par fichier ; celles qui sont identiques sont ajoutées dans le même dossier, pointées sur tes fichiers, puis vérifiées par qBittorrent. Rien n'est téléchargé une seconde fois. |

Conseil : dans Rechercher, choisis le tracker préféré « Le plus de seeders » : tu télécharges là où c'est le plus rapide, et tu partages ensuite sur les autres.

**Suivis : téléchargement semi-automatique** (Ma bibliothèque → onglet « Suivis » ; demande qBittorrent)

Rien n'est suivi tant que tu ne l'as pas choisi : bouton « Suivre… » sur une œuvre de Ma bibliothèque, avec un dossier et un profil. L'outil cherche alors les versions de cette œuvre, puis surveille les nouveautés des trackers (toutes les 30 minutes). Une version est **téléchargée toute seule** seulement si elle remplit tous les critères de ton profil et dépasse ton fichier d'au moins 10 points. Sinon, elle est seulement **proposée** dans l'onglet Suivis, et tu décides. Une fois la nouvelle version téléchargée, « Remplacer l'ancienne » apparaît sur la ligne de l'ancien fichier, comme pour un téléchargement fait à la main.

Réglages (bouton « Réglages » de l'onglet Suivis) : 10 téléchargements automatiques par jour par défaut, une plage horaire si tu préfères la nuit, l'espace libre à garder sur le disque, les trackers où chercher, une alerte Telegram, et ce que devient l'ancien fichier une fois remplacé. Le rythme reste bas exprès : l'outil remplace petit à petit, pas en masse.

**Jumeaux de ta bibliothèque** (Ma bibliothèque, carte en haut de la page)

Si tu es inscrit sur plusieurs trackers, la même release y est souvent publiée. L'outil la cherche pour les fichiers que tu as déjà, puis l'ajoute dans qBittorrent **pointée sur ton fichier** : rien à télécharger, et tu partages sur un tracker de plus. Désactivé par défaut : bouton **« Réglages »** de la carte.

| Réglage | Par défaut | Effet |
|---|---|---|
| Fichiers concernés | torrents en partage + films hors partage | Les torrents en partage sont comparés fichier par fichier. Un film hors partage (d'après la base du NAS) reçoit un torrent pointé sur lui : rien n'est renommé ni déplacé sur le disque. |
| Trackers | YggReborn, V3X | Ceux où chercher. C411 est possible, mais décoché (recherches en masse). |
| Petits fichiers en plus | acceptés | Un torrent qui contient un NFO en plus (1 Mo au plus en tout) est accepté : ces quelques Ko sont téléchargés dans un dossier caché `.jumeaux-annexes`. Sans eux, le torrent ne serait jamais complet et le tracker ne te verrait pas comme seeder. |
| Vérifications | 10 h – 14 h | qBittorrent relit ton fichier pour vérifier le jumeau : une vérification à la fois, seulement dans cette plage. |
| Rythme | 60 requêtes par heure, 100 .torrent par jour, par tracker | En plus du rythme de chaque tracker. Une œuvre déjà cherchée il y a moins de 7 jours n'est pas redemandée. |

Un jumeau n'est démarré que si qBittorrent le trouve complet. Sinon il reste à l'arrêt (liste « Différents ou laissés à l'arrêt ») : démarrer un torrent incomplet ferait réécrire ton fichier. Les jumeaux portent l'étiquette `jumeau` dans qBittorrent : le filtre « Sans étiquette » montre une ligne par release.

---

## 7. Plusieurs dossiers de films ou de séries

Tu peux avoir plusieurs dossiers du même type : un dossier de films 4K en plus de tes films, un dossier d'animés en plus de tes séries…

1. Dans `docker-compose.yml`, **une ligne par dossier**, avec un chemin de droite différent pour chacun :

```
      - /volume1/Films:/films
      - /volume1/Films 4K:/films4k
      - /volume1/Séries:/series
```

2. Applique le changement : `docker compose up -d` (Synology : comme dans « Corriger une ligne après coup », partie 2B).
3. Dans Réglages, étape « Dossiers » : « + Ajouter un dossier », choisis son contenu (Films ou Séries) et indique ses chemins.

À savoir :

- **Pas de dossier à l'intérieur d'un autre**, ni deux fois le même : Réglages le refuse. Si `Films/4K` est dans `Films`, indique seulement `Films` : il contient déjà l'autre.
- Chaque fichier reste rattaché à son dossier. Sur Rechercher, quand plusieurs dossiers conviennent, « + qBittorrent » te laisse choisir (partie 4).
- **Remplacer** : une corbeille `.corbeille-scripts` par dossier. Un ancien fichier va dans la corbeille de son propre dossier ; toutes sont vidées chaque jour vers 4 h des fichiers de plus de 7 jours.
- **Films 4K HDR dans un dossier à part** (par exemple `Films4k`) : quand tes appareils n'affichent pas tous le HDR, Plex doit le convertir (tone mapping), ce qui charge beaucoup le processeur. Ma bibliothèque propose alors de **ranger** les 4K HDR du dossier Films dans l'autre (carte « films en 4K HDR » en haut de la page) : un film à la fois, de préférence la nuit ; hors partage, copie puis suppression ; en partage, qBittorrent déplace le torrent (le partage continue). Si le film est déjà dans l'autre dossier, la version la moins bien notée va à la corbeille. Ensuite : « Mettre à jour la base du NAS », analyse des bibliothèques Plex, et un profil sans HDR pour le dossier Films.
- **Rangement des séries** : une série que tu as déjà va dans le dossier Séries où elle se trouve ; une nouvelle série va dans le **premier** dossier Séries de la liste.

---

## 8. Mettre à jour l'outil

Extrais la nouvelle archive **par-dessus** l'ancienne, puis reconstruis.

En ligne de commande, depuis le dossier qui contient `libraryscore` :

```
tar xzf libraryscore-*.tar.gz
```

```
cd libraryscore && docker compose up -d --build
```

Sur un Synology :

1. Dans File Station, dossier `docker` : Charger → « Charger - Ecraser » et choisis le nouveau `.zip` (ou supprime d'abord l'ancien `.zip`).
2. Clic droit sur le `.zip` → Extraire → **« Extraire… »** (pas « Extraire ici » : il garde les anciens fichiers sans rien dire). Onglet « Options » → partie « Ecraser » → coche **« Ecraser »**, puis « Extraire tout », et « Fermer ».

![Extraire… avec l'option Ecraser](images/M1-extraire-ecraser.png)
3. Container Manager → Projet → double-clic sur le projet → bouton « Arrêt », puis Action → **« Créer »**. L'image est reconstruite avec le nouveau code (une à deux minutes), grâce à la ligne `pull_policy: build` de ton `docker-compose.yml`. Attends `Exit Code: 0`, puis « Fermer ».

- Tes données (dossier `donnees`) et ton `docker-compose.yml` (que Container Manager enregistre sous le nom `compose.yaml`) ne sont pas touchés : l'archive ne contient ni l'un ni l'autre. Si ton `docker-compose.yml` n'a pas la ligne `pull_policy: build`, ajoute-la sous `build: .` (projet arrêté, onglet « Configurations YAML », puis « Sauvegarder » → « Créer et démarrer le projet (reconstruire l'image) »). Seul `docker-compose.exemple.yml` est remplacé ; si une nouvelle version y ajoute une ligne utile, elle sera signalée et tu la recopieras dans ton `docker-compose.yml`.
- Extraire par-dessus **ajoute et remplace** des fichiers, mais **n'en supprime aucun** : un fichier retiré d'une nouvelle version reste dans le dossier. Pour repartir d'un dossier propre : extrais la nouvelle archive dans un dossier vide, puis mets-y ton dossier `donnees` et ton `docker-compose.yml`.

---

## 9. Ressources utilisées

- Image Docker : environ 250 Mo sur le disque.
- Mémoire : environ 20 Mo au repos et 90 Mo pendant la première analyse (mesuré sur un Synology avec 3 100 fichiers) ; jusqu'à 250 à 400 Mo sur une installation très utilisée (grosse bibliothèque, Suivis, plusieurs trackers).
- Processeur : presque rien au repos, automatismes compris (une vérification d'heure toutes les 20 secondes ; avec le rangement des séries, une question à qBittorrent toutes les 30 secondes). Pendant « Mettre à jour la base », MediaInfo lit le début de chaque fichier nouveau : sur un Synology, environ 40 % du processeur, et compte environ 35 minutes pour 3 000 fichiers la première fois. Les fois suivantes, seuls les nouveaux fichiers sont lus.
- Jumeaux de ta bibliothèque : chaque jumeau est vérifié par qBittorrent, qui relit le fichier entier sur le disque (moins d'une minute pour 4 Go par le réseau) ; une vérification à la fois, seulement dans la plage choisie.
- Disque : le dossier `donnees` reste petit (de l'ordre de quelques dizaines de Mo pour quelques milliers de fichiers).

---

## 10. Dépannage

Les commandes `docker compose …` se tapent depuis le dossier de l'outil. Sur un Synology sans ligne de commande : Container Manager → Projet → le projet (état, onglet « Configurations YAML »).

| Problème | Que faire |
|---|---|
| Voir ce qui se passe | `docker compose logs --tail 50`. Synology : Container Manager → Conteneur → `libraryscore` → onglet « Journal ». |
| Le projet ne démarre pas : « Bind mount failed: '…' does not exist » | Le chemin de **gauche** d'une ligne de dossier dans `docker-compose.yml` n'existe pas sur la machine. Le message cite le chemin en cause : compare-le lettre par lettre au vrai dossier (accent oublié, majuscule, `/volume1/` manquant, `/CHEMIN/DE/TES/…` resté tel quel). Corrige la ligne puis redémarre (Synology : voir « Corriger une ligne après coup », partie 2B). |
| « Top-level object must be a mapping » à la création du projet | Le `docker-compose.yml` est vide : le texte n'a pas été collé dans l'éditeur. Corrige-le comme dans « Corriger une ligne après coup » (partie 2B). |
| « Le dossier des données n'est pas modifiable » dans les journaux | `donnees` appartient à un autre utilisateur que celui de `user:`. Corrige avec `sudo chown -R 1000:1000 donnees` (tes deux nombres), puis `docker compose up -d`. Synology : dans File Station, clic droit sur `donnees` → Propriétés → Permission, donne la lecture et l'écriture à ton utilisateur. |
| La page ne s'ouvre pas | `docker compose ps` doit montrer le conteneur « Up » (Synology : point vert devant le projet). Vérifie l'adresse de la machine et le port 4111. |
| « qBittorrent injoignable » | Dans Réglages → qBittorrent, essaie `http://host.docker.internal:8080`, ou `http://<adresse de la machine>:8080`. Si qBittorrent passe par un conteneur VPN (gluetun…), c'est le port publié par ce conteneur. |
| « Tester » des dossiers ne trouve aucune vidéo | Le chemin « Vu par l'outil » doit être celui de droite dans `docker-compose.yml`. |
| Toutes les pages renvoient à Réglages, avec un bandeau rouge | Le fichier des réglages est abîmé : bouton « Reprendre la dernière version lisible » (voir partie 5). |
| Un fichier mal reconnu | Fichier `donnees/tmdb-corrections.txt`, une ligne par fichier : `nom exact du fichier ou du dossier = movie/<id TMDB>` (ou `tv/<id>`), puis « Mettre à jour la base du NAS ». |
| Les journaux de chaque action | Dans `donnees/journaux/`. |

## 11. Désinstaller

```
docker compose down
```

Sur un Synology : Container Manager → Projet → double-clic sur le projet → bouton « Arrêt », puis Action → Supprimer.

Puis supprime le dossier de l'outil. Le dossier `donnees` contient tes réglages et tes clés : supprime-le aussi si tu ne réinstalles pas.
