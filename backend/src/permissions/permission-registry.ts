/** Roles whose rights the administrator can adjust. The administrator always keeps every right. */
export const CONFIGURABLE_ROLES = ['DIRECTEUR', 'COMPTABLE'] as const;
export type ConfigurableRole = typeof CONFIGURABLE_ROLES[number];

export type PermissionDefinition = { key: string; category: string; label: string; description: string; defaultRoles: ConfigurableRole[] };

export const PERMISSIONS: PermissionDefinition[] = [
  { key: 'classes.manage', category: 'Classes & Matières', label: 'Créer et modifier les classes', description: 'Nom, niveau, formule et effectif maximum des classes.', defaultRoles: ['DIRECTEUR', 'COMPTABLE'] },
  { key: 'classes.amounts', category: 'Classes & Matières', label: 'Modifier les montants des classes', description: 'Frais d’inscription et mensualité d’une classe. Sans ce droit, une nouvelle classe reprend les montants d’une classe du même niveau.', defaultRoles: ['DIRECTEUR'] },
  { key: 'classes.teachers', category: 'Classes & Matières', label: 'Affecter les enseignants aux classes', description: 'Maître titulaire et autres professeurs de chaque classe.', defaultRoles: ['DIRECTEUR', 'COMPTABLE'] },
  { key: 'subjects.manage', category: 'Classes & Matières', label: 'Créer et modifier les matières', description: 'Nom, code et coefficient des matières enseignées.', defaultRoles: ['DIRECTEUR', 'COMPTABLE'] },
  { key: 'certificates.create', category: 'Certificats de scolarité', label: 'Établir des certificats de scolarité', description: 'Créer, imprimer et réimprimer les certificats des élèves.', defaultRoles: ['DIRECTEUR', 'COMPTABLE'] },
  { key: 'certificates.cancel', category: 'Certificats de scolarité', label: 'Annuler un certificat', description: 'Un certificat annulé est signalé comme tel quand on scanne son QR code.', defaultRoles: ['DIRECTEUR'] },
];
export const PERMISSION_KEYS = new Set(PERMISSIONS.map(permission => permission.key));
