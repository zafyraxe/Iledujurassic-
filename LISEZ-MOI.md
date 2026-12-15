# 🦖 Île du Jurassic — Version v9.4 (Interface Noir & Rouge, Rubans Roses & Clés Blindées)

Archive complète vérifiée et prête au déploiement sur **GitHub + Render** (ou en local sur PC & Mobile).

## 🎀 Nouveautés de la version v9.4

1. **Nouvelle Interface Noir & Rouge ornée de Petits Rubans Roses**
   - Thème complet **Noir Obsidienne (`#070406`) & Rouge Cramoisi (`#dc2626` / `#e11d48`)** sur l'accueil, le HUD, le joystick, les cartes d'espèces et toutes les fenêtres modales, tout en préservant les couleurs naturelles des 7 biomes du monde.
   - **Petits rubans roses vectoriels** animés dans les en-têtes, rubans satinés pliés en coin sur la carte héro et le menu Pause, liserés de soie rose et petit ruban `🎀` sur l'espèce sélectionnée.
   - Icônes PWA (`favicon.svg`, `favicon-48.png`, `icon-192.png`, `icon-512.png`), bannière `og-preview.png` et `manifest.json` assortis.
2. **Nouvelles Animations Fluides**
   - Ciel nocturne animé sur l'accueil avec **éclipse rouge pulsante**, brume écarlate, braises montantes et petits rubans roses tournoyants.
   - Flottement doux des nœuds roses, reflet satiné balayant les boutons principaux, pulsation cramoisie, apparition `modalPopIn` des fenêtres et secousse `shake-error` en cas de clé erronée.
3. **Clés de Connexion Complexifiées & Durcies (`index.html` + `server.js`)**
   - **Clés Joueurs :** 12 à 48 caractères obligatoires combinant majuscule, minuscule, chiffre et symbole (sans répétition triviale ni inclusion de l'ID), hachage étiré sur **256 rondes SHA-256 salées**, générateur cryptographique en 1 clic (`🎲 Générer`), bouton copier (`📋`), bouton œil (`👁️`), jauge animée à 5 segments, anti-bruteforce (15 s après 5 échecs) et migration transparente des anciens comptes.
   - **Clé Maîtresse Développeur :** complexifiée sur 28 caractères et **512 rondes SHA-256 salées** avec verrouillage anti-bruteforce (20 s après 4 échecs).
   - **Clés de Transfert Cloud Signées (`JURA-KEY3-...`) :** charge utile obfusquée et signée par condensat SHA-256 (rétrocompatible avec les anciens codes `JURA-SAVE:`).
4. **Toutes les mécaniques v9.3 conservées**
   - Monde en direct permanent, économie **Dinosdor**, Boutique à raretés (8 Patterns + 8 Skins), 7 Biomes géographiques fixes (`🗺️` / `M`), Zones de Migration herbivores, bruits de pas par poids / buissons / eau, animations par action, flair longue portée du Quetzal sur les juvéniles, IA solitaires agressives et nids réservés aux joueurs dès le Menu.

## 🚀 Déploiement GitHub + Render
1. Décompresse ce `.ZIP` et glisse les 15 fichiers à la racine de ton dépôt GitHub (**Upload files** → **Commit changes**).
2. Sur Render (Web Service Node.js) : **Build Command** `npm install` • **Start Command** `npm start`.
