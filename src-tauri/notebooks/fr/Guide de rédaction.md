# Bienvenue dans Folby

Ce carnet vous appartient. Ouvrez [Matin sur le lac](Matin%20sur%20le%20lac.md) et ajoutez une phrase à la fin du récit. Pour partir d’une page blanche, appuyez sur `Ctrl + N`.

## Essayer le Markdown

Cliquez dans **ces quelques mots** pour voir les astérisques qui les entourent. En début de ligne, tapez `#` suivi d’une espace pour créer un titre. Sur une ligne vide, tapez `/` pour insérer un tableau, une formule ou un diagramme.

En mode visuel, tapez `| Lieu | Notes |` sur une ligne à part et appuyez sur Entrée. Folby crée le tableau et place le curseur dans la première cellule vide. Tapez `$x^2$`, puis appuyez sur Tab pour voir le résultat et passer à la cellule suivante. Échap vous ramène au texte.

Dans un bloc de code, `Alt + ↓` ouvre le choix du langage. Pour écrire le code à la main, tapez trois accents graves suivis de `py`, puis appuyez sur Tab pour compléter le nom Python.

## Garder ses repères

Le **Plan du document** permet de passer d’un titre à l’autre. Un clic droit sur un titre vous permet de déplacer une section avec tous ses sous-titres.

| Action | Windows et Linux |
| --- | --- |
| Ouvrir un dossier | Ctrl + Maj + O |
| Enregistrer le document | Ctrl + S |
| Ouverture rapide | Ctrl + Q |
| Imprimer | Ctrl + P |
| Palette de commandes | Ctrl + Maj + P |
| Rechercher dans le dossier | Ctrl + Maj + F |
| Basculer en mode source | Ctrl + / ou Ctrl + E |
| Mode concentration | F8 |

Sur Mac, utilisez généralement Commande à la place de Ctrl. L’ouverture rapide utilise `⌃Q`, la recherche avec remplacement `⌥⌘F` et l’impression `⌘P`.

## Passer des notes au texte

Cliquez sur le diagramme pour en modifier le code. Échap rétablit l’aperçu. Folby dessine les diagrammes Mermaid hors connexion.

```mermaid
flowchart LR
  A[Notes] --> B[Brouillon]
  B --> C[Révision]
  C --> D[Publication]
```

## Choisir les images à partager

Enregistrez votre document avant d’y coller une capture d’écran. Folby place une copie dans le dossier `assets` situé à côté du fichier. Vous pouvez aussi coller une image dans une cellule du tableau.

Les images provenant d’adresses HTTPS publiques se chargent automatiquement à l’approche de la zone visible. L’hébergeur peut voir votre adresse IP et l’adresse demandée, paramètres compris. Avant d’ouvrir un document de source inconnue, vous pouvez désactiver **Charger automatiquement les images en ligne** dans **Paramètres → Image**.

Un clic droit permet d’envoyer une image à l’hébergeur configuré. L’original envoyé peut contenir des métadonnées, notamment le lieu de prise de vue. Les exports hors connexion ne téléchargent pas les images distantes.

## Préparer un envoi

Dans le récit du lac, appuyez sur `Ctrl + Maj + J` pour vérifier les références locales et les liens vers les titres. Choisissez **Archiver avec les images**, puis vérifiez la liste avant d’enregistrer le ZIP. Votre destinataire pourra extraire toute l’archive et ouvrir `article.md` avec ses images locales.

Pour une version à lire dans un navigateur, choisissez **Exporter en HTML**. Pour une mise en page prête à imprimer, utilisez **Exporter en PDF** sous Windows ou choisissez le format PDF dans la fenêtre d’impression sur les autres systèmes.

## Retrouver un passage

Après avoir enregistré plusieurs versions, ouvrez **Autres actions → Historique des versions**. Comparez une version antérieure avec le texte actuel, cochez le passage souhaité et cliquez sur **Restaurer la sélection**. `Ctrl + Z` annule cette opération. Enregistrez pour mettre à jour le fichier d’origine.

Après une fermeture inattendue, relisez les brouillons récupérés avant de les enregistrer. Si le fichier a changé dans une autre application, choisissez **Enregistrer sous** pour conserver les deux textes. Les brouillons et l’historique restent sur votre appareil, sans chiffrement. Gardez aussi une copie de sauvegarde indépendante.
