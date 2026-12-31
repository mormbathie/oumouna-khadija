import { InboxCategory, InboxEvent } from './inbox-events';

type Audit = { id: string; action: string; entityId: string; actorId: string; actorName: string; reason: string | null; details: string };
type Db = any;

const money = (value: unknown) => `${Math.round(Number(value) || 0).toLocaleString('fr-FR').replace(/ | /g, ' ')} F`;

function parse(details: string): Record<string, any> {
  try { const value = JSON.parse(details); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
}

async function pupil(db: Db, id?: string | null) {
  if (!id) return null;
  const row = await db.student.findUnique({ where: { id }, select: { id: true, firstName: true, lastName: true, enrollments: { where: { status: 'REGISTERED', academicYear: { isCurrent: true } }, select: { classroomId: true }, take: 1 } } });
  return row ? { id: row.id, name: `${row.firstName} ${row.lastName}`.trim(), classroomId: row.enrollments[0]?.classroomId as string | undefined } : null;
}

async function invoicePupil(db: Db, invoiceId?: string | null) {
  if (!invoiceId) return null;
  const invoice = await db.invoice.findUnique({ where: { id: invoiceId }, select: { studentId: true, title: true, invoiceNumber: true } });
  return invoice ? { ...invoice, pupil: await pupil(db, invoice.studentId) } : null;
}

/** Teachers of a class (main teacher and the other teachers of the class). */
async function teachers(db: Db, classroomId?: string | null) {
  if (!classroomId) return [];
  const classroom = await db.classroom.findUnique({ where: { id: classroomId }, select: { teacherId: true, coTeachers: { select: { userId: true } } } });
  return [classroom?.teacherId, ...(classroom?.coTeachers || []).map((row: { userId: string }) => row.userId)].filter(Boolean) as string[];
}

/** Everyone who teaches a class whose report cards are made: main and other teachers, teachers of its groups. */
async function reportCardTeachers(db: Db, details: Record<string, any>) {
  if (details.arabicClassId) {
    const room = await db.arabicClass.findUnique({ where: { id: details.arabicClassId }, select: { teacherId: true, groups: { select: { teacherId: true } } } });
    return [...new Set([room?.teacherId, ...(room?.groups || []).map((group: { teacherId: string | null }) => group.teacherId)].filter(Boolean))] as string[];
  }
  const groups = details.classroomId ? await db.classGroup.findMany({ where: { classroomId: details.classroomId }, select: { teacherId: true } }) : [];
  return [...new Set([...(await teachers(db, details.classroomId)), ...groups.map((group: { teacherId: string | null }) => group.teacherId)].filter(Boolean))] as string[];
}

async function oustaz(db: Db, circles: (string | null | undefined)[]) {
  const names = circles.filter(Boolean) as string[];
  if (!names.length) return [];
  return (await db.quranCircleTeacher.findMany({ where: { circle: { in: names } }, select: { userId: true } })).map((row: { userId: string }) => row.userId);
}

const ADMIN_LABELS: Record<string, string> = {
  FEATURE_ENABLED: 'Module activé', FEATURE_DISABLED: 'Module désactivé', FEE_GRID_SAVED: 'Grille tarifaire modifiée',
  ACADEMIC_YEAR_PREPARED: 'Nouvelle année scolaire préparée', ACADEMIC_YEAR_REENROLLED: 'Réinscriptions de l’année enregistrées', ACADEMIC_YEAR_ACTIVATED: 'Année scolaire activée',
  TUITION_AUTO_SETTINGS_SAVED: 'Réglage des mensualités automatiques modifié', STAFF_DOOR_CONFIGURED: 'Badge de la porte du personnel modifié', STAFF_DOOR_PUNCH_AWAY: 'Pointage à la porte loin de l’école ou sans position',
  USER_SESSIONS_REVOKED: 'Sessions d’un utilisateur fermées', PRESCHOOL_PICKUP_UNLISTED: 'Enfant récupéré par une personne non autorisée',
  PRESCHOOL_HEALTH_PROFILE_UPDATED: 'Fiche santé préscolaire modifiée', CASHBOOK_CATEGORY_CREATED: 'Catégorie de dépenses créée', CASHBOOK_CATEGORY_UPDATED: 'Catégorie de dépenses modifiée',
  APE_CONTRIBUTION_AMOUNT_SET: 'Montant des cotisations APE modifié', APE_ENTRY_RECORDED: 'Mouvement de la caisse APE', APE_ENTRY_CANCELLED: 'Mouvement de la caisse APE annulé',
  LEGACY_TUITION_MONTH_CONFIRMED: 'Ancienne mensualité confirmée', STUDENT_CLASS_CHANGED: 'Élève changé de classe', PAYMENT_BATCH_CANCELLED: 'Règlement groupé annulé', TUITION_MISSING_MONTHS_CREATED: 'Mensualités manquantes créées', STUDENT_ENTRY_DATE_CORRECTED: 'Date d’entrée à l’école corrigée', STUDENT_LATE_ENTRY_CORRECTED: 'Élève saisi en retard : entrée corrigée et mensualités créées', TUITION_OPTIONS_ADJUSTED: 'Mensualité ajustée aux options',
  DIRECTOR_REPORT_SETTINGS_SAVED: 'Réglages des rapports de la direction modifiés', SCHOOL_SETTINGS_SAVED: 'Réglages de l’école modifiés (bulletins, APE)',
  PARENT_APE_MEMBER_ADDED: 'Parent ajouté au bureau de l’APE', PARENT_APE_MEMBER_REMOVED: 'Parent retiré du bureau de l’APE',
  SCHOOL_CERTIFICATE_ISSUED: 'Certificat de scolarité établi', SCHOOL_CERTIFICATE_CANCELLED: 'Certificat de scolarité annulé', SUBJECT_DELETED: 'Matière supprimée', GRADES_LOCKED: 'Notes verrouillées', CLASS_GROUPS_UPDATED: 'Groupes d’une classe modifiés', TIMETABLE_SLOT_CREATED: 'Cours ajouté à l’emploi du temps', ARABIC_CLASS_CREATED: 'Classe d’arabe créée', PLANETE_EXPORT: 'Élèves exportés vers PLANETE 3', MONTHLY_REPORT_CLOSED: 'Bilan du mois clôturé', MONTHLY_REPORT_REOPENED: 'Bilan du mois rouvert', EMPLOYEE_CREATED: 'Membre du personnel ajouté', EMPLOYEE_UPDATED: 'Membre du personnel modifié', SALARY_RATE_SET: 'Salaire modifié', SALARY_PAID: 'Salaire versé', SALARY_PAYMENT_CANCELLED: 'Paiement de salaire annulé', ARABIC_CLASS_UPDATED: 'Classe d’arabe modifiée', ARABIC_CLASS_DELETED: 'Classe d’arabe supprimée', ARABIC_CLASS_PUPILS_SET: 'Élèves d’une classe d’arabe modifiés', ARABIC_CLASS_GROUPS_UPDATED: 'Groupes d’une classe d’arabe modifiés', ARABIC_CLASS_GROUPS_SPLIT_BY_GENDER: 'Classe d’arabe répartie en filles et garçons', ARABIC_CLASS_GROUP_PUPILS_MOVED: 'Élèves déplacés dans un groupe d’arabe', TIMETABLE_SLOT_UPDATED: 'Cours de l’emploi du temps modifié', TIMETABLE_SLOT_DELETED: 'Cours retiré de l’emploi du temps', CLASS_GROUPS_SPLIT_BY_GENDER: 'Classe répartie en filles et garçons', CLASS_GROUP_PUPILS_MOVED: 'Élèves déplacés dans un groupe', GRADES_UNLOCKED: 'Notes déverrouillées', APE_ASSIGNMENT_SET: 'Familles attribuées à un membre du bureau de l’APE', APE_CONTRIBUTIONS_MOVED_TO_DECEMBER: 'Cotisations APE rattachées à décembre 2026', APE_DAY_PUPIL_HYGIENE_CANCELLED: 'Cotisations lait de corps et gel douche d’élèves externes annulées',
};
const ADMIN_LINKS: Record<string, string> = {
  FEATURE_ENABLED: '/features', FEATURE_DISABLED: '/features', FEE_GRID_SAVED: '/fee-settings', TUITION_AUTO_SETTINGS_SAVED: '/finances', STAFF_DOOR_CONFIGURED: '/staff-attendance', STAFF_DOOR_PUNCH_AWAY: '/staff-attendance',
  USER_SESSIONS_REVOKED: '/users', PRESCHOOL_PICKUP_UNLISTED: '/preschool', PRESCHOOL_HEALTH_PROFILE_UPDATED: '/preschool', CASHBOOK_CATEGORY_CREATED: '/cashbook', CASHBOOK_CATEGORY_UPDATED: '/cashbook',
  GRADES_LOCKED: '/grades', CLASS_GROUPS_UPDATED: '/classes', TIMETABLE_SLOT_CREATED: '/timetable', ARABIC_CLASS_CREATED: '/arabic-classes', PLANETE_EXPORT: '/planete', MONTHLY_REPORT_CLOSED: '/monthly-report', MONTHLY_REPORT_REOPENED: '/monthly-report', EMPLOYEE_CREATED: '/salaries', EMPLOYEE_UPDATED: '/salaries', SALARY_RATE_SET: '/salaries', SALARY_PAID: '/salaries', SALARY_PAYMENT_CANCELLED: '/salaries', ARABIC_CLASS_UPDATED: '/arabic-classes', ARABIC_CLASS_DELETED: '/arabic-classes', ARABIC_CLASS_PUPILS_SET: '/arabic-classes', ARABIC_CLASS_GROUPS_UPDATED: '/classes', ARABIC_CLASS_GROUPS_SPLIT_BY_GENDER: '/classes', ARABIC_CLASS_GROUP_PUPILS_MOVED: '/classes', TIMETABLE_SLOT_UPDATED: '/timetable', TIMETABLE_SLOT_DELETED: '/timetable', CLASS_GROUPS_SPLIT_BY_GENDER: '/classes', CLASS_GROUP_PUPILS_MOVED: '/classes', GRADES_UNLOCKED: '/grades', APE_CONTRIBUTION_AMOUNT_SET: '/ape', APE_ENTRY_RECORDED: '/ape', APE_ENTRY_CANCELLED: '/ape', LEGACY_TUITION_MONTH_CONFIRMED: '/finances', TUITION_OPTIONS_ADJUSTED: '/finances', PAYMENT_BATCH_CANCELLED: '/finance-control', STUDENT_CLASS_CHANGED: '/students', TUITION_MISSING_MONTHS_CREATED: '/students', STUDENT_ENTRY_DATE_CORRECTED: '/students', STUDENT_LATE_ENTRY_CORRECTED: '/students', DIRECTOR_REPORT_SETTINGS_SAVED: '/reports', SCHOOL_SETTINGS_SAVED: '/school-information', PARENT_APE_MEMBER_ADDED: '/parents', PARENT_APE_MEMBER_REMOVED: '/parents', SCHOOL_CERTIFICATE_ISSUED: '/certificates', SCHOOL_CERTIFICATE_CANCELLED: '/certificates', SUBJECT_DELETED: '/classes', APE_ASSIGNMENT_SET: '/ape', APE_CONTRIBUTIONS_MOVED_TO_DECEMBER: '/ape', APE_DAY_PUPIL_HYGIENE_CANCELLED: '/ape',
};
const ADMIN_CATEGORY: Record<string, InboxCategory> = {
  PRESCHOOL_PICKUP_UNLISTED: 'eleves', PRESCHOOL_HEALTH_PROFILE_UPDATED: 'eleves', APE_CONTRIBUTION_AMOUNT_SET: 'ape', APE_ENTRY_RECORDED: 'ape', APE_ENTRY_CANCELLED: 'ape',
  LEGACY_TUITION_MONTH_CONFIRMED: 'finances', TUITION_OPTIONS_ADJUSTED: 'finances', PAYMENT_BATCH_CANCELLED: 'finances', STUDENT_CLASS_CHANGED: 'finances', TUITION_MISSING_MONTHS_CREATED: 'finances', STUDENT_ENTRY_DATE_CORRECTED: 'finances', STUDENT_LATE_ENTRY_CORRECTED: 'finances', CASHBOOK_CATEGORY_CREATED: 'finances', CASHBOOK_CATEGORY_UPDATED: 'finances',
};
// Payments recorded together are announced from the payments themselves (one notification per collection).
const ANNOUNCED_ELSEWHERE = new Set(['PAYMENT_BATCH_SETTLED', 'FAMILY_PAYMENT_SETTLED', 'TUITION_YEAR_PAID', 'TUITION_MONTHS_PAID', 'DATABASE_RESTORED', 'DATABASE_RESTORE_UNDONE', 'DIRECTOR_REPORT_SENT', 'ARABIC_ATTENDANCE_SAVED']);

/** Turns a recorded business action into the notification of the accounts it concerns. */
export async function auditEvent(db: Db, audit: Audit): Promise<InboxEvent | null> {
  const details = parse(audit.details);
  const base = { sourceKey: `audit:${audit.id}`, actorId: audit.actorId };
  const by = ` — par ${audit.actorName}`;
  const why = audit.reason ? ` Motif : ${audit.reason}` : '';
  const action = audit.action;
  if (ANNOUNCED_ELSEWHERE.has(action)) return null;

  // A change of class writes one line per invoice changed: one notification, for the change itself.
  if (action === 'STUDENT_CLASS_CHANGED' && !details.enrollment) return null;
  // A grouped cancellation is announced once, for the whole receipt (PAYMENT_BATCH_CANCELLED).
  if (action === 'PAYMENT_CANCELLED' && details.groupCancel) return null;
  // An advance month cancelled with its payment is told in the payment's notification.
  if (action === 'INVOICE_CANCELLED' && details.advanceMonth) return null;

  switch (action) {
    // Marks entered by a teacher, an oustaz or the direction, and report cards made: the direction is told.
    case 'GRADES_RECORDED': {
      const counts = [details.saved ? `${details.saved} note(s) enregistrée(s)${details.replaced ? ` dont ${details.replaced} corrigée(s)` : ''}` : '', details.deleted ? `${details.deleted} supprimée(s)` : ''].filter(Boolean).join(', ');
      return { ...base, category: 'notes', title: details.arabicClassId ? 'Notes d’arabe saisies' : 'Notes saisies',
        body: `${[details.className, details.subject, details.exam].filter(Boolean).join(' · ')}${details.term ? ` (${details.term})` : ''} : ${counts}${by}.`, link: '/grades' };
    }
    case 'REPORT_CARDS_GENERATED': {
      const what = details.student ? `bulletin de ${details.student}` : `${details.count} bulletin(s)${details.withoutComposition ? ` ; ${details.withoutComposition} élève(s) sans composition` : ''}`;
      // The teachers of the class are told too: the report cards are available on the grades page.
      return { ...base, category: 'notes', title: details.arabicClassId ? 'Bulletins d’arabe disponibles' : 'Bulletins disponibles',
        body: `${details.className || 'Classe'}${details.term ? ` (${details.term})` : ''} : ${what}${by}.`, link: '/grades', userIds: await reportCardTeachers(db, details) };
    }
    case 'STUDENT_CREATED': {
      if (details.imported) return null; // announced once for the whole import
      const student = await pupil(db, audit.entityId);
      const classroomId = details.classroomId || student?.classroomId;
      return { ...base, category: 'eleves', title: 'Nouvel élève inscrit', body: `${student?.name || details.matricule || 'Élève'}${details.matricule ? ` (${details.matricule})` : ''}${by}.`, link: '/students', userIds: await teachers(db, classroomId) };
    }
    case 'STUDENT_UPDATED': {
      const student = await pupil(db, audit.entityId);
      return { ...base, category: 'eleves', title: 'Fiche élève modifiée', body: `${student?.name || 'Élève'}${by}.`, link: '/students' };
    }
    case 'STUDENT_DELETED':
      return { ...base, category: 'eleves', title: 'Élève supprimé', body: `${details.name || details.matricule || 'Élève'}${by}.${why}`, link: '/students' };
    case 'STUDENT_DUPLICATE_OVERRIDE': {
      const student = await pupil(db, audit.entityId);
      return { ...base, category: 'eleves', title: 'Élève enregistré malgré un doublon possible', body: `${student?.name || 'Élève'}${by}.${why}`, link: '/students' };
    }
    case 'STUDENT_DEPARTED': {
      const student = await pupil(db, audit.entityId);
      return { ...base, category: 'eleves', title: 'Départ d’un élève', body: `${student?.name || 'Élève'}${details.departedOn ? ` le ${String(details.departedOn).slice(0, 10)}` : ''}${by}.${why}`, link: '/refunds', userIds: await teachers(db, student?.classroomId) };
    }
    case 'STUDENT_BOARDING_CHANGED': {
      const student = await pupil(db, audit.entityId);
      return { ...base, category: 'eleves', title: details.isBoarder ? 'Inscription à l’internat' : 'Sortie de l’internat', body: `${student?.name || 'Élève'}${by}.`, link: '/boarding', studentIds: [audit.entityId] };
    }
    case 'STUDENT_QURAN_CIRCLE_ASSIGNED': {
      const student = await pupil(db, audit.entityId);
      const body = details.quranCircle ? `${student?.name || 'Élève'} rejoint la halkha ${details.quranCircle}${details.previousQuranCircle ? ` (avant : ${details.previousQuranCircle})` : ''}${by}.` : `${student?.name || 'Élève'} n’a plus de halkha${by}.`;
      return { ...base, category: 'coran', title: 'Halkha d’un élève', body, link: '/quran-circles', studentIds: [audit.entityId], userIds: await oustaz(db, [details.quranCircle, details.previousQuranCircle]) };
    }
    case 'STUDENT_QURAN_LEVEL_UPDATED': {
      const student = await pupil(db, audit.entityId);
      return { ...base, category: 'coran', title: 'Niveau de Coran mis à jour', body: `${student?.name || 'Élève'} : ${details.quranLevel || 'non renseigné'}${by}.`, link: '/quran-memorization', studentIds: [audit.entityId] };
    }
    case 'OUSTAZ_HALKHAS_UPDATED': {
      const circles: string[] = Array.isArray(details.circles) ? details.circles : [];
      return { ...base, category: 'coran', title: 'Halkhas d’un oustaz', body: `${details.oustaz || 'Oustaz'} : ${circles.length ? circles.join(', ') : 'aucune halkha'}${by}.`, link: '/quran-circles', userIds: [audit.entityId] };
    }
    case 'APE_CONTRIBUTION_RECORDED': {
      const row = await db.apeContribution.findUnique({ where: { id: audit.entityId }, select: { parentId: true } });
      const children: string[] = Array.isArray(details.children) ? details.children : [];
      const what = [details.fund ? 'caisse de l’APE' : '', children.length ? `lait de corps et gel douche (${children.join(', ')})` : ''].filter(Boolean).join(' + ');
      return { ...base, category: 'ape', title: `Cotisation APE reçue : ${money(details.amount)}`, body: `${details.parent || 'Parent'} — ${what || 'cotisation'}${Array.isArray(details.months) && details.months.length ? ` · ${details.months.join(', ')}` : ''}. Reçu ${details.number || ''}${by}.`, link: '/ape', parentIds: row?.parentId ? [row.parentId] : [] };
    }
    case 'APE_CONTRIBUTION_CANCELLED': {
      const row = await db.apeContribution.findUnique({ where: { id: audit.entityId }, select: { parentId: true, parentName: true, number: true, amount: true } });
      return { ...base, category: 'ape', title: 'Cotisation APE annulée', body: `${row?.parentName || 'Parent'} — ${row?.number || ''} ${row ? money(row.amount) : ''}${by}.${why}`, link: '/ape', parentIds: row?.parentId ? [row.parentId] : [] };
    }
    case 'PAYMENT_CANCELLED': {
      const payment = await db.payment.findUnique({ where: { id: audit.entityId }, select: { receivedById: true } });
      const invoice = await invoicePupil(db, details.invoiceId);
      return { ...base, category: 'finances', title: `Paiement annulé : ${money(details.amount)}`, body: `${invoice?.pupil?.name || 'Élève'} — reçu ${details.paymentNumber || ''} (${invoice?.title || 'facture'})${by}.${why}`, link: '/finance-control', studentIds: invoice ? [invoice.studentId] : [], keycloakIds: payment?.receivedById ? [payment.receivedById] : [] };
    }
    case 'PAYMENT_BATCH_CANCELLED': {
      const ids: string[] = Array.isArray(details.studentIds) ? details.studentIds : [];
      return { ...base, category: 'finances', title: `Règlement groupé annulé : ${money(details.total)}`, body: `Reçu ${details.reference || ''} — ${details.count || 0} paiement(s) annulé(s)${Array.isArray(details.removedMonths) && details.removedMonths.length ? `, ${details.removedMonths.length} mois à venir supprimé(s)` : ''}${by}.${why}`, link: '/finance-control', studentIds: ids };
    }
    case 'PAYMENT_CORRECTED': {
      const invoice = await invoicePupil(db, audit.entityId);
      return { ...base, category: 'finances', title: 'Paiement corrigé', body: `${invoice?.pupil?.name || 'Élève'} — ${invoice?.title || 'facture'} : ${money(details.originalAmount)} → ${money(details.amount ?? details.correctedAmount)}${by}.${why}`, link: '/finance-control', studentIds: invoice ? [invoice.studentId] : [] };
    }
    case 'INVOICE_CANCELLED': {
      const invoice = await invoicePupil(db, audit.entityId);
      return { ...base, category: 'finances', title: 'Facture annulée', body: `${invoice?.pupil?.name || 'Élève'} — ${details.invoiceNumber || invoice?.invoiceNumber || ''} (${money(details.amount)})${by}.${why}`, link: '/finance-control', studentIds: invoice ? [invoice.studentId] : [] };
    }
    case 'REFUND_RECORDED': {
      const invoice = await invoicePupil(db, details.invoiceId);
      return { ...base, category: 'finances', title: `Remboursement : ${money(details.amount)}`, body: `${invoice?.pupil?.name || 'Élève'} — ${invoice?.title || 'facture'}${by}.${why}`, link: '/refunds', studentIds: invoice ? [invoice.studentId] : [] };
    }
    case 'PAYMENT_PLAN_SAVED': {
      const invoice = await invoicePupil(db, audit.entityId);
      return { ...base, category: 'finances', title: 'Échéancier de paiement', body: `${invoice?.pupil?.name || 'Élève'} — ${invoice?.title || 'facture'}${by}.`, link: '/finance-control', studentIds: invoice ? [invoice.studentId] : [] };
    }
    case 'CASH_CLOSED':
      return { ...base, category: 'finances', title: 'Caisse clôturée', body: `Journée du ${String(details.day || '').slice(0, 10) || 'jour'}${details.total != null ? ` : ${money(details.total)}` : ''}${by}.`, link: '/finance-control' };
    case 'TUITION_AUTO_GENERATED':
    case 'TUITION_ALL_CLASSES_GENERATED':
      return { ...base, category: 'finances', title: 'Mensualités générées', body: `${details.billingMonth || ''} : ${details.createdCount ?? 0} facture(s) créée(s)${details.failedClasses ? `, ${details.failedClasses} classe(s) en erreur` : ''}${action === 'TUITION_AUTO_GENERATED' ? ' (automatique)' : by}.`, link: '/finances' };
    case 'CASHBOOK_ENTRY_UPDATED': {
      const before = details.before || {}, after = details.after || {};
      const amount = before.amount !== after.amount ? ` : ${money(before.amount)} → ${money(after.amount)}` : '';
      return { ...base, category: 'finances', title: `Mouvement de caisse modifié${amount}`, body: `${details.number || ''} ${after.label || ''}${by}.`.trim(), link: '/cashbook' };
    }
    case 'CASHBOOK_ENTRY_CREATED':
    case 'CASHBOOK_ENTRY_CANCELLED':
      return { ...base, category: 'finances', title: action === 'CASHBOOK_ENTRY_CREATED' ? `Mouvement de caisse : ${money(details.amount)}` : 'Mouvement de caisse annulé', body: `${details.label || details.description || details.category || 'Mouvement'}${by}.${why}`, link: '/cashbook' };
    case 'PARENT_ACCOUNT_CREATED':
    case 'PARENT_PASSWORD_RESET':
    case 'PARENT_ACCOUNT_ENABLED':
    case 'PARENT_ACCOUNT_DISABLED': {
      const titles: Record<string, string> = { PARENT_ACCOUNT_CREATED: 'Compte parent créé', PARENT_PASSWORD_RESET: 'Mot de passe parent réinitialisé', PARENT_ACCOUNT_ENABLED: 'Compte parent activé', PARENT_ACCOUNT_DISABLED: 'Compte parent désactivé' };
      return { ...base, category: 'compte', title: titles[action], body: `Identifiant ${details.username || ''}${by}.`, link: '/parents', parentIds: [audit.entityId] };
    }
  }
  if (action.endsWith('_DISCOUNT_APPROVED') || action.endsWith('_DISCOUNT_REMOVED') || action.endsWith('_DISCOUNT_REFUNDED')) {
    const student = await pupil(db, details.studentId);
    const title = action.endsWith('_APPROVED') ? `Réduction accordée : ${money(details.discountAmount)}` : action.endsWith('_REMOVED') ? 'Réduction retirée' : `Trop-perçu remboursé : ${money(details.amount)}`;
    return { ...base, category: 'finances', title, body: `${student?.name || 'Élève'} — ${details.invoiceNumber || ''}${by}.${why}`, link: '/finances', studentIds: details.studentId ? [details.studentId] : [] };
  }
  // Everything else: the administration only.
  const label = ADMIN_LABELS[action] || action.toLowerCase().replace(/_/g, ' ').replace(/^./, letter => letter.toUpperCase());
  const subject = [
    details.label, details.username, details.year, details.program, details.key, details.student,
    details.amount != null ? money(details.amount) : null, details.fundAmount != null ? `caisse ${money(details.fundAmount)}` : null,
  ].filter(value => value != null && value !== '').map(String).slice(0, 3).join(' · ');
  return { ...base, category: ADMIN_CATEGORY[action] || 'administration', title: label, body: `${subject ? `${subject} — ` : ''}Par ${audit.actorName}.${why}`, link: ADMIN_LINKS[action] || '/' };
}
