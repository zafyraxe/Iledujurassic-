# 🦖 Île du Jurassic — Version 2.5 (Multijoueur Mobile & PC)

## Contenu de l'archive ZIP
- `index.html` : Jeu complet (11 espèces publiques + Titanoboa Dev, vol aérien, montagnes, nidification, mutations et boutique).
- `server.js` : Serveur Node.js HTTP + WebSocket multijoueur temps réel, sauvegarde Cloud des comptes/dinosdors/dinosaures et redémarrage automatique toutes les 6h.
- `package.json` : Configuration Node.js prête pour un lancement local ou un déploiement automatique sur Render.
- `manifest.json` & `sw.js` : Support PWA plein écran pour Android, iOS et PC.
- `favicon.svg`, `favicon-48.png`, `icon-192.png`, `og-preview.png` : Icônes web/mobile et bannière d'aperçu Discord / Google.

## Nouveautés & Équilibrages intégrés
1. **Simulation permanente en temps réel** : le monde continue de tourner en permanence, même lorsque le menu **Pause**, les **Paramètres**, le **Guide** ou le choix de **Mutations** sont ouverts (ainsi qu'en arrière-plan).
2. **Monnaie « dinosdor » (`🪙`)** :
   - **+4 dinosdors par minute** passée en jeu.
   - **+20 dinosdors** tous les **25 % de croissance** (25 %, 50 %, 75 %, 100 %).
   - Suppression de tous les anciens gains de points liés aux combats ou aux repas.
3. **Nouvelles règles de chasse** :
   - Suppression de l'ancienne règle des 50 % de faim (plus de malus `-20 % ATQ`).
   - **-6 dinosdors** par dinosaure tué lorsque ta faim est supérieure à **70 %**.
   - Les carnivores **IA** partent en chasse uniquement à partir de **30 % de faim**.
4. **Croissance rééquilibrée** :
   - Temps de croissance augmenté de **+50 %** pour tous les dinosaures.
   - Retrait automatique de **tous les bonus** (bonus faim/soif `×1.5`, bonus de génération, bonus d'espèce rapide et bonus des 3 nutriments `S/L/D`) arrivés à **75 % de croissance**.

## Lancement en local
```bash
npm install
npm start
```
Puis ouvre `http://localhost:3000` dans ton navigateur.

## Déploiement sur GitHub & Render
1. Envoie tous les fichiers de ce ZIP à la racine de ton dépôt GitHub.
2. Sur **Render** (Web Service Node.js) :
   - **Build Command** : `npm install`
   - **Start Command** : `npm start`
3. Le client détecte automatiquement `/health` sur ton domaine et active la synchronisation multijoueur `wss://` ainsi que le Cloud.
