import { EventEmitter } from 'node:events';

/** Notification categories, each one can be switched off by an account in "Mon profil". */
export const INBOX_CATEGORIES = {
  finances: 'Paiements et factures',
  eleves: 'Élèves et inscriptions',
  presences: 'Présences et retards',
  notes: 'Notes et bulletins',
  coran: 'Coran et halkhas',
  ape: 'Association des parents',
  demandes: 'Demandes',
  messages: 'Messagerie (sur le téléphone)',
  compte: 'Mon compte',
  administration: 'Paramètres de l’école',
  rapports: 'Rapports de la direction (17h00)',
  securite: 'Connexions et comptes des utilisateurs',
} as const;
export type InboxCategory = keyof typeof INBOX_CATEGORIES;

/**
 * Something that happened, and who it concerns. The administration (ADMIN, DIRECTEUR) always receives
 * it unless `staff` is false; the author of the action never does.
 */
export type InboxEvent = {
  sourceKey: string;
  category: InboxCategory;
  title: string;
  body: string;
  /** Link for school staff (default) and for parents. */
  link?: string;
  parentLink?: string;
  actorId?: string | null;
  staff?: boolean;
  /** 'admin': only the administrators receive it (sign-ins, account changes), not the direction. */
  audience?: 'administration' | 'admin';
  /** Parent accounts of these pupils. */
  studentIds?: string[];
  /** Parent accounts of these families. */
  parentIds?: string[];
  /** Accounts by application id (User.id). */
  userIds?: string[];
  /** Accounts by Keycloak id. */
  keycloakIds?: string[];
};

/** In-process bus: services announce events without depending on the inbox module (and stay testable). */
export const inboxEvents = new EventEmitter();
inboxEvents.setMaxListeners(5);

export const ROLE_LABELS: Record<string, string> = { ADMIN: 'administrateur', DIRECTEUR: 'directeur', COMPTABLE: 'comptable', ENSEIGNANT: 'enseignant', PARENT: 'parent', CONTROLEUR_PRESENCE: 'contrôleur des présences', SURVEILLANT_INTERNAT: 'surveillant de l’internat', OUSTAZ: 'oustaz', ASSOCIATION_PARENTS: 'association des parents' };
export const rolesText = (roles?: string[] | null) => (roles || []).map(role => ROLE_LABELS[String(role).toUpperCase()] || String(role).toLowerCase()).join(', ');

/** "iPhone · Safari", "Windows · Chrome"… from a browser identification string. */
export function deviceOf(userAgent?: string | null) {
  const agent = String(userAgent || '');
  const system = /iPhone|iPad/.test(agent) ? (agent.includes('iPad') ? 'iPad' : 'iPhone') : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : /Mac OS X|Macintosh/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : '';
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\/|Opera/.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : '';
  return [system, browser].filter(Boolean).join(' · ') || 'appareil inconnu';
}

export function announce(event: InboxEvent) {
  try { inboxEvents.emit('event', event); } catch { /* a notification never breaks the action itself */ }
}
