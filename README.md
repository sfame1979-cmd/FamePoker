# Fame Hold'em Poker

Fame Hold'em Poker est un jeu de Texas Hold'em en mode Solo contre trois joueurs virtuels. L'application utilise les jetons fictifs uniquement : aucun dépôt, prix en espèces ou argent réel.

## Lancer en local

Prérequis : Node.js 22.13 ou supérieur.

```sh
npm run dev
```

Ouvrez [http://localhost:3000](http://localhost:3000). Pour lancer les tests du moteur de cartes :

```sh
npm test
```

## Jouer

La partie démarre avec un tapis de 1 000 jetons et des blindes de 10/20. Utilisez les commandes pour vous coucher, parler/suivre ou relancer. Le croupier distribue le flop, la turn et la river ; les mains sont évaluées automatiquement et les pots partagés sont répartis au showdown. « Nouvelle partie » réinitialise les tapis.

Le logo officiel fourni est utilisé dans l'interface, le bandeau de marque et l'icône du navigateur.

## Limites

Cette version est une expérience locale Solo : les adversaires sont des joueurs virtuels, les tapis et la partie ne sont pas enregistrés, et il n'y a pas de comptes ni de mode multijoueur en ligne.
