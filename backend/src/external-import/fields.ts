import { plain } from './values';

export type ImportKind = 'students' | 'payments' | 'grades' | 'staff';
export type Field = { key: string; label: string; required?: boolean; hint?: string; names: string[] };

/** What each import understands, and the column titles usually found in other files. */
export const FIELDS: Record<ImportKind, { label: string; description: string; fields: Field[] }> = {
  students: {
    label: 'Élèves et parents',
    description: 'Une ligne par élève, avec son parent (et un second parent si vous l’avez). Les parents déjà connus sont retrouvés par leur téléphone.',
    fields: [
      { key: 'lastName', label: 'Nom de l’élève', required: true, names: ['nom', 'nom eleve', 'nom de l eleve', 'nom famille', 'last name', 'nom de famille'] },
      { key: 'firstName', label: 'Prénom de l’élève', required: true, names: ['prenom', 'prenoms', 'prenom eleve', 'prenom de l eleve', 'first name'] },
      { key: 'fullName', label: 'Prénom et nom ensemble', hint: 'Si une seule colonne contient « Prénom Nom » : le dernier mot est pris comme nom.', names: ['nom complet', 'prenom et nom', 'prenom nom', 'nom et prenom', 'eleve', 'nom prenom', 'noms et prenoms', 'nom et prenoms'] },
      { key: 'gender', label: 'Sexe', required: true, hint: 'M / F, Garçon / Fille…', names: ['sexe', 'genre', 'gender', 'g f', 'm f'] },
      { key: 'dateOfBirth', label: 'Date de naissance', required: true, names: ['date de naissance', 'date naissance', 'ne le', 'nee le', 'ne e le', 'naissance', 'ddn', 'date de nais'] },
      { key: 'placeOfBirth', label: 'Lieu de naissance', names: ['lieu de naissance', 'lieu naissance', 'ne a', 'lieu'] },
      { key: 'classroom', label: 'Classe', hint: 'Le nom d’une classe de l’année en cours (CI, CP A…).', names: ['classe', 'niveau', 'class', 'section'] },
      { key: 'schoolMatricule', label: 'Matricule de l’école', names: ['matricule', 'n matricule', 'numero matricule', 'id eleve', 'numero'] },
      { key: 'schoolEntryDate', label: 'Date d’entrée à l’école', names: ['date d entree', 'date entree', 'entree', 'date inscription', 'inscrit le'] },
      { key: 'isBoarder', label: 'Interne (oui / non)', names: ['interne', 'internat', 'regime', 'pensionnaire'] },
      { key: 'quranCircle', label: 'Halkha', names: ['halkha', 'halka', 'cercle', 'daara'] },
      { key: 'address', label: 'Adresse', names: ['adresse', 'quartier', 'domicile'] },
      { key: 'parentName', label: 'Parent : prénom et nom', required: true, hint: 'Ou séparés dans les deux colonnes suivantes.', names: ['parent', 'nom du parent', 'tuteur', 'nom tuteur', 'pere', 'nom du pere', 'responsable', 'nom parent'] },
      { key: 'parentFirstName', label: 'Parent : prénom', names: ['prenom parent', 'prenom du parent', 'prenom pere', 'prenom tuteur'] },
      { key: 'parentLastName', label: 'Parent : nom', names: ['nom parent', 'nom du parent', 'nom pere', 'nom tuteur'] },
      { key: 'parentPhone', label: 'Parent : téléphone', required: true, names: ['telephone', 'tel', 'telephone parent', 'tel parent', 'contact', 'numero parent', 'telephone pere', 'tel pere', 'portable', 'mobile', 'telephone tuteur'] },
      { key: 'parentEmail', label: 'Parent : e-mail', names: ['email', 'e mail', 'mail', 'email parent', 'courriel'] },
      { key: 'parentRelation', label: 'Parent : lien (Père, Mère, Tuteur)', names: ['lien', 'lien de parente', 'relation', 'qualite'] },
      { key: 'parentProfession', label: 'Parent : profession', names: ['profession', 'profession parent', 'metier', 'profession pere'] },
      { key: 'parent2Name', label: '2e parent : prénom et nom', names: ['mere', 'nom de la mere', 'nom mere', 'parent 2', 'second parent'] },
      { key: 'parent2Phone', label: '2e parent : téléphone', names: ['telephone mere', 'tel mere', 'telephone 2', 'tel 2', 'contact mere', 'numero mere'] },
      { key: 'parent2Relation', label: '2e parent : lien', names: ['lien 2', 'relation 2'] },
    ],
  },
  payments: {
    label: 'Paiements déjà reçus',
    description: 'Une ligne par paiement. L’élève est retrouvé par son matricule ou par son nom exact ; le paiement est enregistré sur la facture du mois indiqué (créée si besoin), l’inscription, ou les plus anciennes factures impayées.',
    fields: [
      { key: 'matricule', label: 'Matricule de l’élève', hint: 'Matricule de l’application (OK-2026-0001) ou de l’école.', names: ['matricule', 'n matricule', 'numero matricule', 'id eleve'] },
      { key: 'studentName', label: 'Élève : prénom et nom', hint: 'Utilisé si le matricule est absent.', names: ['eleve', 'nom complet', 'prenom et nom', 'prenom nom', 'nom et prenom', 'nom prenom', 'nom eleve'] },
      { key: 'firstName', label: 'Élève : prénom', names: ['prenom', 'prenoms'] },
      { key: 'lastName', label: 'Élève : nom', names: ['nom'] },
      { key: 'amount', label: 'Montant', required: true, names: ['montant', 'somme', 'montant paye', 'versement', 'paye', 'amount', 'montant verse'] },
      { key: 'paymentDate', label: 'Date du paiement', required: true, names: ['date', 'date paiement', 'date de paiement', 'date versement', 'paye le', 'date du paiement'] },
      { key: 'kind', label: 'Nature (inscription ou mensualité)', hint: 'Inscription, réinscription, mensualité, scolarité… Vide : selon le mois, sinon les plus anciennes factures.', names: ['nature', 'type', 'motif', 'objet', 'libelle', 'designation'] },
      { key: 'month', label: 'Mois payé', hint: 'Octobre, 10/2026, 2026-10…', names: ['mois', 'mois paye', 'periode', 'month'] },
      { key: 'method', label: 'Mode de paiement', hint: 'Espèces, Wave, Orange Money, virement, chèque.', names: ['mode', 'mode de paiement', 'moyen', 'moyen de paiement', 'paiement'] },
      { key: 'reference', label: 'Référence ou n° de reçu', names: ['reference', 'ref', 'n recu', 'recu', 'numero recu', 'transaction', 'id transaction'] },
    ],
  },
  grades: {
    label: 'Notes',
    description: 'Une ligne par note. L’élève est retrouvé par son matricule ou son nom ; la matière par son nom ou son code ; la classe est celle de l’élève cette année.',
    fields: [
      { key: 'matricule', label: 'Matricule de l’élève', names: ['matricule', 'n matricule', 'numero matricule', 'id eleve'] },
      { key: 'studentName', label: 'Élève : prénom et nom', names: ['eleve', 'nom complet', 'prenom et nom', 'prenom nom', 'nom et prenom', 'nom prenom'] },
      { key: 'firstName', label: 'Élève : prénom', names: ['prenom', 'prenoms'] },
      { key: 'lastName', label: 'Élève : nom', names: ['nom'] },
      { key: 'subject', label: 'Matière', required: true, names: ['matiere', 'discipline', 'subject', 'cours'] },
      { key: 'score', label: 'Note', required: true, names: ['note', 'notes', 'score', 'resultat', 'moyenne'] },
      { key: 'maxScore', label: 'Note sur (vide : barème de la matière)', names: ['sur', 'note sur', 'bareme', 'max'] },
      { key: 'term', label: 'Trimestre', required: true, names: ['trimestre', 'periode', 'term', 'semestre'] },
      { key: 'examType', label: 'Évaluation (Devoir 1, Composition 2, Exercice 3, Interro 1…)', names: ['type', 'evaluation', 'type evaluation', 'examen', 'epreuve'] },
      { key: 'date', label: 'Date', names: ['date', 'date evaluation', 'date devoir'] },
      { key: 'remarks', label: 'Appréciation', names: ['appreciation', 'observation', 'remarque', 'commentaire'] },
    ],
  },
  staff: {
    label: 'Personnel (comptes)',
    description: 'Une ligne par membre du personnel. Un compte est créé avec un mot de passe provisoire à changer à la première connexion ; la liste des mots de passe s’affiche à la fin.',
    fields: [
      { key: 'lastName', label: 'Nom', required: true, names: ['nom', 'nom de famille', 'last name'] },
      { key: 'firstName', label: 'Prénom', required: true, names: ['prenom', 'prenoms', 'first name'] },
      { key: 'fullName', label: 'Prénom et nom ensemble', names: ['nom complet', 'prenom et nom', 'prenom nom', 'nom et prenom', 'nom prenom', 'agent', 'personnel'] },
      { key: 'role', label: 'Fonction ou rôle', required: true, hint: 'Enseignant, comptable, surveillant, oustaz, directeur, contrôleur…', names: ['fonction', 'role', 'poste', 'emploi', 'qualite', 'statut'] },
      { key: 'phone', label: 'Téléphone', names: ['telephone', 'tel', 'contact', 'portable', 'mobile', 'numero'] },
      { key: 'email', label: 'E-mail', names: ['email', 'e mail', 'mail', 'courriel'] },
      { key: 'classroom', label: 'Classe (enseignant titulaire)', names: ['classe', 'classe tenue', 'classe titulaire'] },
    ],
  },
};

/** Proposes, for each field, the column whose title matches best. */
export function suggestMapping(kind: ImportKind, headers: string[]) {
  const used = new Set<number>();
  const mapping: Record<string, number | null> = {};
  const columns = headers.map(header => plain(header));
  for (const field of FIELDS[kind].fields) {
    const wanted = [plain(field.label), ...field.names.map(plain)];
    let found = columns.findIndex((column, index) => !used.has(index) && wanted.includes(column));
    if (found < 0) found = columns.findIndex((column, index) => !used.has(index) && column.length > 2 && wanted.some(name => name.length > 3 && (column.startsWith(name + ' ') || column.endsWith(' ' + name))));
    mapping[field.key] = found >= 0 ? found : null;
    if (found >= 0) used.add(found);
  }
  return mapping;
}
