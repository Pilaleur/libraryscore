# LibraryScore : image Docker (Node.js 22 + MediaInfo).
# Se construit sur ta machine depuis le dossier de l'archive : docker compose up -d --build (voir README.md).
# Processeurs : x86-64 (amd64) et ARM 64 bits (arm64, NAS Synology récents, Raspberry Pi 4 / 5).
FROM node:22-bookworm-slim

# MediaInfo lit les caractéristiques des fichiers vidéo ; tzdata donne l'heure locale (variable TZ)
RUN apt-get update \
 && apt-get install -y --no-install-recommends mediainfo tzdata \
 && rm -rf /var/lib/apt/lists/*

# Code dans /app (remplacé à chaque mise à jour de l'outil), données dans /donnees (volume : réglages, clés, base, journaux)
ENV NODE_ENV=production \
    CS_BASE=/donnees \
    CS_DOCKER=1 \
    TZ=Europe/Paris
WORKDIR /app
COPY . /app
RUN mkdir -p /donnees && chown node:node /donnees \
 && node --check /app/interface/server.js

# Utilisateur sans droits particuliers (remplacé par « user: » de docker-compose.yml)
USER node
EXPOSE 4111
VOLUME ["/donnees"]

# En bonne santé = l'interface répond (même « mot de passe requis »)
HEALTHCHECK --interval=1m --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4111/api/accueil').then(() => process.exit(0), () => process.exit(1))"

# Un changement de réglages (adresse, dossier, clé C411) arrête l'interface avec le code 75 :
# « restart: unless-stopped » de docker-compose.yml la relance aussitôt.
CMD ["node", "/app/interface/server.js"]
