// Optional modules the administrator can switch on or off. The core (pupils, parents, classes,
// invoices, users) is always on. Data is never deleted: switching a module back on restores it.
// A new client request can ship as a new entry with `defaultEnabled: false`.
export type FeatureDefinition = { key: string; label: string; description: string; category: string; parent?: string; defaultEnabled: boolean };

export const FEATURES: FeatureDefinition[] = [
  { key: 'quranCircles', category: 'Scolarité', label: 'Halkhas coraniques', description: 'Groupes coraniques des élèves et affectation groupée.', defaultEnabled: true },
  { key: 'quranMemorization', category: 'Scolarité', label: 'Mémorisation du Coran', description: 'Suivi des sourates apprises par élève, progression par classe, fiche à imprimer et section du bulletin.', defaultEnabled: true },
  { key: 'quranReader', category: 'Scolarité', label: 'Le Saint Coran', description: 'Lecture du Coran pour tous : pages du Mushaf de Médine, texte arabe et traduction française, récitation par Al-Husary et d’autres récitateurs.', defaultEnabled: true },
  { key: 'islamicLife', category: 'Scolarité', label: 'Vie islamique', description: 'Date hégirienne, heures de prière, verset et hadith du jour, mode Ramadan et fêtes islamiques.', defaultEnabled: true },
  { key: 'classLists', category: 'Scolarité', label: 'Listes nominatives', description: 'Listes des élèves par classe, à l’écran, imprimées ou en Excel.', defaultEnabled: true },
  { key: 'grades', category: 'Scolarité', label: 'Notes et bulletins', description: 'Saisie des notes et bulletins trimestriels.', defaultEnabled: true },
  { key: 'attendance', category: 'Présences', label: 'Présences des élèves', description: 'Appel en classe et scan des QR codes.', defaultEnabled: true },
  { key: 'staffAttendance', category: 'Présences', label: 'Pointage des enseignants', description: 'Badges et pointage des arrivées et départs du personnel.', defaultEnabled: true },
  { key: 'parentPortal', category: 'Familles', label: 'Espace parents', description: 'Accès des parents (connexion par numéro de téléphone) aux dossiers de leurs enfants.', defaultEnabled: true },
  { key: 'whatsapp', category: 'Familles', label: 'Messages WhatsApp', description: 'Liens WhatsApp vers les parents : absences, reçus, relances et annonces.', defaultEnabled: true },
  { key: 'ape', category: 'Familles', label: 'Association des parents (APE)', description: 'Comptes du bureau de l’APE, cotisation par famille et caisse séparée de celle de l’école.', defaultEnabled: true },
  { key: 'preschool', category: 'Préscolaire', label: 'Préscolaire', description: 'Page des élèves de petite, moyenne et grande section.', defaultEnabled: true },
  { key: 'preschool.pickups', parent: 'preschool', category: 'Préscolaire', label: 'Personnes autorisées et sorties', description: 'Qui peut récupérer chaque enfant, et registre de qui l’a récupéré.', defaultEnabled: true },
  { key: 'preschool.diary', parent: 'preschool', category: 'Préscolaire', label: 'Cahier de liaison', description: 'Repas, sieste, humeur, activités et message du jour, visibles par les parents.', defaultEnabled: true },
  { key: 'preschool.health', parent: 'preschool', category: 'Préscolaire', label: 'Santé et allergies', description: 'Allergies, traitements, contacts d’urgence et passages à l’infirmerie.', defaultEnabled: true },
  { key: 'boarding', category: 'Internat', label: 'Internat', description: 'Internes, chambres et lits.', defaultEnabled: true },
  { key: 'boarding.rollCall', parent: 'boarding', category: 'Internat', label: 'Appel du soir', description: 'Présence des internes le soir.', defaultEnabled: true },
  { key: 'boarding.leaves', parent: 'boarding', category: 'Internat', label: 'Sorties et visites', description: 'Sorties autorisées, retours et visites des parents.', defaultEnabled: true },
  { key: 'boarding.health', parent: 'boarding', category: 'Internat', label: 'Santé (infirmerie)', description: 'Passages à l’infirmerie et soins donnés.', defaultEnabled: true },
  { key: 'boarding.pocketMoney', parent: 'boarding', category: 'Internat', label: 'Argent de poche', description: 'Dépôts et retraits d’argent de poche des internes.', defaultEnabled: true },
  { key: 'autoTuition', category: 'Comptabilité', label: 'Mensualités automatiques', description: 'Chaque fin de mois (le 30 par défaut), génère les mensualités du mois suivant pour toutes les classes.', defaultEnabled: true },
  { key: 'cashbook', category: 'Comptabilité', label: 'Dépenses et autres mouvements', description: 'Registre des dépenses et des autres entrées d’argent, avec catégories et champs personnalisés.', defaultEnabled: true },
  { key: 'activities', category: 'Comptabilité', label: 'Taekwondo et kimonos', description: 'Mensualités de taekwondo et ventes de kimonos.', defaultEnabled: true },
  { key: 'dataTransfer', category: 'Administration', label: 'Import / export Excel', description: 'Export complet et import de données au format Excel ou CSV.', defaultEnabled: true },
];

export const FEATURE_KEYS = new Set(FEATURES.map(feature => feature.key));
