# Association des parents (APE) et préscolaire

## Association des parents d'élèves (module « Association des parents (APE) »)
- Rôle `ASSOCIATION_PARENTS` (« Association des parents (APE) » dans Utilisateurs) : le compte ne voit que la page APE. Il n'a accès ni aux dossiers élèves, ni aux finances de l'école.
- L'administrateur et le directeur peuvent consulter la page ; l'administrateur peut aussi saisir.
- Une famille = une fiche parent ayant au moins un enfant actif inscrit dans l'année. Cotisation **par famille et par année** ; le montant se règle en haut de la page (par année scolaire).
- Encaissement avec reçu imprimable ; paiement en plusieurs fois possible, jamais au-delà du montant dû.
- Caisse **séparée** : cotisations, dépenses et autres entrées de l'APE (tables `ApeContribution`, `ApeEntry`). Rien n'apparaît dans les factures, les clôtures de caisse ou les statistiques de l'école.
- Rappel WhatsApp (lien gratuit wa.me) pour les familles en retard ; export Excel (familles + caisse).
- Une opération n'est jamais supprimée : elle est annulée avec un motif.

## Préscolaire (module « Préscolaire » et ses trois parties)
Élèves actifs des classes du programme PRESCHOOL (petite, moyenne et grande section) de l'année en cours. Un enseignant ne voit que ses classes.
- **Élèves par section** : effectifs, âge, options, parent, allergies, mensualités impayées.
- **Personnes autorisées et sorties** (`preschool.pickups`) : liste des personnes autorisées par enfant (le parent de la fiche l'est toujours) et registre des sorties. Une personne non inscrite exige un motif (qui a donné l'accord) et est signalée dans l'audit. Le contrôleur des présences (gardien) a accès à cet onglet.
- **Cahier de liaison** (`preschool.diary`) : repas, sieste, humeur, activités, santé et message du jour, saisis par classe ; visibles par les parents dans leur espace (onglet « Cahier de liaison »).
- **Santé et allergies** (`preschool.health`) : allergies, traitement, groupe sanguin, contact d'urgence, passages à l'infirmerie.
