# Fame Hold'em Poker

Fame Hold'em Poker propose des freerolls Texas Hold'em en ligne, avec de vrais joueurs et un prize pool garanti d'un million de jetons fictifs à chaque début d'heure UTC. L'inscription est gratuite ; les jetons et gains n'ont aucune valeur monétaire.

## Lancer en local

Prérequis : Node.js 22.13 ou supérieur.

```sh
npm install
npm run dev
```

Ouvrez [http://localhost:3000](http://localhost:3000). La base SQLite est créée dans `data/fame-holdem.sqlite`. Pour exécuter les tests :

```sh
npm test
```

## Comptes et freerolls

Créez un compte avec une adresse e-mail, un identifiant unique de 3 à 20 caractères (avec ou sans `@`) et un mot de passe de 12 caractères minimum. Le serveur attribue automatiquement à chaque compte un numéro unique à 10 chiffres. Les mots de passe sont hachés avec scrypt ; les sessions sont stockées sous forme de hash et envoyées dans un cookie HttpOnly SameSite.

Le prochain freeroll commence à l'heure UTC affichée dans le lobby. Il se lance automatiquement avec au moins deux participants, accepte jusqu'à neuf joueurs et utilise des tapis de 10 000 jetons, des blindes qui augmentent toutes les cinq minutes et un délai d'action de 30 secondes. Le prize pool fictif est partagé entre les trois premières places (50/30/20) ou entre les deux premières places (70/30) si deux joueurs participent. Les gains sont crédités au solde de jeu des comptes.

Le leaderboard mondial est classé par gains cumulés des freerolls en ligne, puis par victoires en tournoi, mains remportées et date de création du compte. Les profils compilent aussi les mains et freerolls joués et gagnés, ainsi que le taux de réussite des mains. Une main est comptée une fois par joueur en lice ; toute part de pot gagnée compte comme une main remportée. Le moteur Solo n'écrit aucune statistique dans le classement.

Les cartes, tours, blindes, pots et résultats sont calculés par le serveur. Les mises à jour de la table sont visibles par les joueurs connectés. La page `/solo.html` permet également de jouer en solo contre des joueurs virtuels.

Le logo officiel fourni est utilisé dans l'interface, le bandeau de marque et l'icône du navigateur.

## Déploiement et limites

Les comptes ne vérifient pas encore l'adresse e-mail et il n'y a pas de récupération de mot de passe. Le serveur stocke les comptes, les sessions, les statistiques et les tournois dans SQLite ; déployez une seule instance avec un volume persistant pour éviter des états divergents. Configurez HTTPS en production (`NODE_ENV=production`) derrière un proxy de confiance. Si le proxy transmet `X-Forwarded-For`, définissez `TRUST_PROXY=1` et configurez-le pour écraser cet en-tête entrant. Aucun argent réel, dépôt, retrait ou prix en espèces n'est pris en charge.
