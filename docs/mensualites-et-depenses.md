# Mensualités automatiques et dépenses

## Mensualités automatiques (module « Mensualités automatiques »)
- Chaque fin de mois (le 30 par défaut, le dernier jour pour les mois plus courts), le serveur génère les mensualités du **mois suivant** pour toutes les classes de l'année en cours.
- Vérification toutes les heures : si le serveur était arrêté le 30, la génération se fait dès son redémarrage avant la fin du mois. Une seule génération automatique par mois (table `TuitionBillingRun`, clé `AUTO:AAAA-MM`).
- Aucune génération pour les mois hors de l'année scolaire (juillet, août).
- Les élèves déjà facturés, inscrits après le mois, partis, ou sans mensualité sont ignorés : jamais de double facturation.
- Réglages (administrateur) : Finances › Générer les mensualités › « Régler » (jour 20 à 31, jour d'échéance 1 à 28). Arrêt complet : Administration › Modules.
- Génération manuelle : même fenêtre, classe « ★ Toutes les classes » (administrateur, directeur), avec aperçu avant confirmation.

## Dépenses et autres mouvements (module « Dépenses et autres mouvements »)
- Page Comptabilité › Dépenses et mouvements (administrateur, directeur, comptable).
- Catégories de dépenses et d'entrées, chacune avec ses champs de formulaire (texte, nombre, date, liste de choix ; obligatoire ou non). Gérées par l'administrateur et le directeur.
- Une opération n'est jamais modifiée ni supprimée : elle est annulée avec un motif et reste visible (hors totaux).
- Totaux par période et par catégorie, export Excel.
