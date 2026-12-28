import type { ComponentType } from 'react';
import { t } from '../i18n/index';
import { useAuth } from '../auth/AuthContext';
import { useFeatures } from '../auth/FeaturesContext';
import { navigationVisuals } from './navigation';

export const roleNames = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS'];
/** Roles whose home is the school dashboard (on a computer too). */
export const MANAGER_ROLES = ['ADMIN', 'DIRECTEUR', 'COMPTABLE'];

export type NavItem = { to: string; label: string; icon: ComponentType<{ className?: string; strokeWidth?: number }>; roles: string[]; feature?: string };

/** Short names under the round icons and in the phone tab bar. */
export const mobileShortNames: Record<string, string> = {
  '/': 'Accueil', '/parent-portal': 'Espace parents', '/students': 'Élèves', '/finances': 'Paiements', '/attendance/scan': 'Scanner', '/attendance': 'Présences',
  '/grades': 'Notes', '/profile': 'Profil', '/teacher-badge': 'Badger', '/quran': 'Coran', '/staff-attendance': 'Pointage', '/quran-memorization': 'Hifz',
  '/quran-circles': 'Halkhas', '/boarding': 'Internat', '/ape': 'APE', '/ape/parents': 'Parents APE', '/requests': 'Demandes', '/messages': 'Messagerie',
  '/class-lists': 'Listes', '/islamic-life': 'Prières', '/preschool': 'Préscolaire', '/notifications': 'WhatsApp', '/academic-transition': 'Passage',
  '/parents': 'Parents', '/kimono': 'Kimonos', '/karate': 'Karaté', '/refunds': 'Départs', '/finance-control': 'Contrôle', '/certificates': 'Certificats',
  '/reports': 'Rapports', '/registration-report': 'Inscriptions', '/cashbook': 'Dépenses', '/monthly-report': 'Bilan', '/salaries': 'Salaires', '/classes': 'Classes', '/users': 'Utilisateurs',
  '/features': 'Modules', '/fee-settings': 'Tarifs', '/data-transfer': 'Import', '/backups': 'Sauvegardes', '/school-information': 'Infos école',
};

/** Short name of a module; a parent sees "Mes enfants" for the parents' area. */
export const shortName = (to: string, label: string, parent = false) => to === '/parent-portal' && parent ? 'Mes enfants' : mobileShortNames[to] || label;

/** Every module the signed-in account may open (role allowed and module switched on). */
export function useNavItems(): NavItem[] {
  const { hasRole } = useAuth();
  const { isEnabled } = useFeatures();
  const navItems: NavItem[] = [
    { to: '/', label: t("Dashboard"), icon: navigationVisuals['/'].icon, roles: roleNames },
    { to: '/messages', label: 'Messagerie', icon: navigationVisuals['/messages'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS', 'PARENT'] },
    { to: '/requests', label: 'Demandes', icon: navigationVisuals['/requests'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS', 'PARENT'] },
    { to: '/students', label: t("Enrollment & Students"), icon: navigationVisuals['/students'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT'] },
    { to: '/class-lists', feature: 'classLists', label: 'Listes nominatives', icon: navigationVisuals['/class-lists'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT'] },
    { to: '/planete', label: 'Export PLANETE 3', icon: navigationVisuals['/planete'].icon, roles: ['ADMIN', 'DIRECTEUR'] },
    { to: '/arabic-classes', label: 'Classes d’arabe', icon: navigationVisuals['/arabic-classes'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ'] },
    { to: '/timetable', label: 'Emplois du temps', icon: navigationVisuals['/timetable'].icon, roles: ['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE', 'ENSEIGNANT', 'OUSTAZ'] },
    { to: '/quran-memorization', feature: 'quranMemorization', label: 'Mémorisation du Coran', icon: navigationVisuals['/quran-memorization'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ'] },
    { to: '/quran', feature: 'quranReader', label: 'Le Saint Coran', icon: navigationVisuals['/quran'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS', 'PARENT'] },
    { to: '/islamic-life', feature: 'islamicLife', label: 'Vie islamique', icon: navigationVisuals['/islamic-life'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS', 'PARENT'] },
    { to: '/quran-circles', feature: 'quranCircles', label: t("Quran circles"), icon: navigationVisuals['/quran-circles'].icon, roles: ['ADMIN', 'DIRECTEUR', 'OUSTAZ'] },
    { to: '/boarding', feature: 'boarding', label: t("Boarding"), icon: navigationVisuals['/boarding'].icon, roles: ['ADMIN', 'DIRECTEUR', 'SURVEILLANT_INTERNAT'] },
    { to: '/preschool', feature: 'preschool', label: 'Préscolaire', icon: navigationVisuals['/preschool'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE'] },
    { to: '/ape', feature: 'ape', label: 'Association des parents', icon: navigationVisuals['/ape'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ASSOCIATION_PARENTS'] },
    { to: '/ape/parents', feature: 'ape', label: 'Parents d’élèves (APE)', icon: navigationVisuals['/ape/parents'].icon, roles: ['ASSOCIATION_PARENTS'] },
    { to: '/notifications', feature: 'whatsapp', label: t("WhatsApp messages"), icon: navigationVisuals['/notifications'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/parent-portal', feature: 'parentPortal', label: 'Espace parents', icon: navigationVisuals['/parent-portal'].icon, roles: ['PARENT'] },
    { to: '/academic-transition', label: 'Passage d’année', icon: navigationVisuals['/academic-transition'].icon, roles: ['ADMIN', 'DIRECTEUR'] },
    { to: '/parents', label: t("Parents & Guardians"), icon: navigationVisuals['/parents'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/kimono', feature: 'activities', label: t('Kimono sales'), icon: navigationVisuals['/kimono'].icon, roles: ['ADMIN','DIRECTEUR','COMPTABLE'] },
    { to: '/karate', feature: 'activities', label: t('Monthly karate payments'), icon: navigationVisuals['/karate'].icon, roles: ['ADMIN','DIRECTEUR','COMPTABLE'] },
    { to: '/refunds', label: t('Départs et remboursements'), icon: navigationVisuals['/refunds'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/finance-control', label: 'Contrôle financier', icon: navigationVisuals['/finance-control'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/certificates', label: 'Certificats de scolarité', icon: navigationVisuals['/certificates'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/reports', label: 'Rapports de la direction', icon: navigationVisuals['/reports'].icon, roles: ['ADMIN', 'DIRECTEUR'] },
    { to: '/registration-report', label: t('Synthèse des inscriptions'), icon: navigationVisuals['/registration-report'].icon, roles: ['ADMIN','DIRECTEUR','COMPTABLE'] },
    { to: '/teacher-badge', feature: 'staffAttendance', label: t('Mon pointage'), icon: navigationVisuals['/teacher-badge'].icon, roles: ['ENSEIGNANT', 'OUSTAZ'] },
    { to: '/finances', label: t("Invoices & Payments"), icon: navigationVisuals['/finances'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/cashbook', feature: 'cashbook', label: 'Dépenses et mouvements', icon: navigationVisuals['/cashbook'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/monthly-report', label: 'Bilan du mois', icon: navigationVisuals['/monthly-report'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/salaries', label: 'Salaires', icon: navigationVisuals['/salaries'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/grades', feature: 'grades', label: t("Grades & Report Cards"), icon: navigationVisuals['/grades'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ'] },
    { to: '/attendance', feature: 'attendance', label: t("Attendance & Absences"), icon: navigationVisuals['/attendance'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT'] },
    { to: '/attendance/scan', feature: 'attendance', label: t("Scan Student QR Codes"), icon: navigationVisuals['/attendance/scan'].icon, roles: ['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE'] },
    { to: '/classes', label: t("Classes & Subjects"), icon: navigationVisuals['/classes'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT'] },
    { to: '/users', label: t("User Management"), icon: navigationVisuals['/users'].icon, roles: ['ADMIN'] },
    { to: '/features', label: 'Modules et fonctionnalités', icon: navigationVisuals['/features'].icon, roles: ['ADMIN'] },
    { to: '/fee-settings', label: 'Grille tarifaire', icon: navigationVisuals['/fee-settings'].icon, roles: ['ADMIN'] },
    { to: '/staff-attendance', feature: 'staffAttendance', label: t("Teacher Attendance"), icon: navigationVisuals['/staff-attendance'].icon, roles: ['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE'] },
    { to: '/data-transfer', feature: 'dataTransfer', label: t("Import / Export"), icon: navigationVisuals['/data-transfer'].icon, roles: ['ADMIN'] },
    { to: '/backups', label: 'Sauvegardes', icon: navigationVisuals['/backups'].icon, roles: ['ADMIN'] },
    { to: '/school-information', label: t('School information and fees'), icon: navigationVisuals['/school-information'].icon, roles: roleNames },
    { to: '/profile', label: t("My Profile"), icon: navigationVisuals['/profile'].icon, roles: roleNames },
  ];
  return navItems.filter((item) => hasRole(item.roles) && (!item.feature || isEnabled(item.feature)));
}

/** Former landing page of each role, still used on a computer (wider than 767 px). */
export function legacyLanding(hasRole: (roles: string | string[]) => boolean) {
  return hasRole(['SURVEILLANT_INTERNAT']) ? '/boarding'
    : hasRole(['ASSOCIATION_PARENTS']) && !hasRole(MANAGER_ROLES) ? '/ape'
    : hasRole(['CONTROLEUR_PRESENCE']) ? '/attendance/scan'
    : hasRole(['OUSTAZ']) && !hasRole([...MANAGER_ROLES, 'ENSEIGNANT']) ? '/quran-memorization'
    : hasRole(['PARENT']) ? '/parent-portal'
    : hasRole(['ENSEIGNANT']) ? '/students'
    : '/';
}
