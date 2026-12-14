// Wording of the school certificate, built from the pupil's record. Pure: the service gives it the facts.

export const SCHOOL_NAME = 'Institut Oumouna Khadija';

export type CertificateFacts = {
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE' | string;
  dateOfBirth: Date;
  placeOfBirth?: string | null;
  matricule: string;
  schoolEntryDate?: Date | null;
  classroomName?: string | null;
  academicYearName: string;
  /** The school year is the current one. */
  currentYear: boolean;
  /** Departure date when the pupil left during (or before the end of) that school year. */
  departedOn?: Date | null;
  signerName: string;
  signerTitle: string;
  purpose?: string | null;
  note?: string | null;
  place: string;
  issuedOn: Date;
};

const longDate = (date: Date) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);

export function certificateContent(facts: CertificateFacts) {
  const female = facts.gender === 'FEMALE';
  const e = female ? 'e' : '';
  const name = `${facts.firstName.trim()} ${facts.lastName.trim().toUpperCase()}`;
  const signer = facts.signerName.trim()
    ? `Je soussigné${/directrice/i.test(facts.signerTitle) ? 'e' : ''}, ${facts.signerName.trim()}, ${facts.signerTitle.trim()} de l’${SCHOOL_NAME}, certifie que :`
    : `La Direction de l’${SCHOOL_NAME} certifie que :`;
  const classroom = facts.classroomName ? ` en classe de ${facts.classroomName}` : '';
  const situation = facts.departedOn
    ? 'DEPARTED' : facts.currentYear ? 'ENROLLED' : 'PAST';
  const statement = situation === 'ENROLLED'
    ? `est régulièrement inscrit${e} dans notre établissement${classroom} pour l’année scolaire ${facts.academicYearName}.`
    : situation === 'DEPARTED'
      ? `a été régulièrement inscrit${e} dans notre établissement${classroom} pour l’année scolaire ${facts.academicYearName}, jusqu’au ${longDate(facts.departedOn!)}.`
      : `a été régulièrement inscrit${e} dans notre établissement${classroom} pour l’année scolaire ${facts.academicYearName}.`;
  const identity: [string, string][] = [
    ['Prénom et nom', name],
    [`Né${e} le`, `${longDate(facts.dateOfBirth)}${facts.placeOfBirth?.trim() ? ` à ${facts.placeOfBirth.trim()}` : ''}`],
    ['Matricule', facts.matricule],
    ...(facts.classroomName ? [['Classe', facts.classroomName] as [string, string]] : []),
    ['Année scolaire', facts.academicYearName],
    ...(facts.schoolEntryDate ? [['Date d’entrée dans l’établissement', longDate(facts.schoolEntryDate)] as [string, string]] : []),
  ];
  const purpose = facts.purpose?.trim();
  const paragraphs = [
    statement,
    ...(facts.note?.trim() ? [facts.note.trim()] : []),
    purpose
      ? `En foi de quoi, le présent certificat lui est délivré, à la demande de l’intéressé${e} ou de ses parents, pour : ${purpose}.`
      : 'En foi de quoi, le présent certificat lui est délivré pour servir et valoir ce que de droit.',
  ];
  return { title: 'CERTIFICAT DE SCOLARITÉ', intro: signer, identity, paragraphs, situation, issued: `Fait à ${facts.place.trim() || 'Dakar'}, le ${longDate(facts.issuedOn)}`, studentName: name };
}

export type CertificateContent = ReturnType<typeof certificateContent>;
