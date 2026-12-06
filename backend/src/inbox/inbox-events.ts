import { EventEmitter } from 'node:events';

/** Notification categories, each one can be switched off by an account in "Mon profil". */
export const INBOX_CATEGORIES = {
  finances: 'Paiements et factures',
  eleves: 'Élèves et inscriptions',
  presences: 'Présences et retards',
  notes: 'Notes et bulletins',
  coran: 'Coran et halkhas',
  ape: 'Association des parents',
  compte: 'Mon compte',
  administration: 'Paramètres de l’école',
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

export function announce(event: InboxEvent) {
  try { inboxEvents.emit('event', event); } catch { /* a notification never breaks the action itself */ }
}
