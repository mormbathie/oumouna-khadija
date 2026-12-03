import { BadRequestException } from '@nestjs/common';
export const PROGRAMS = ['PRESCHOOL','ELEMENTARY','FULL_DAY','DAARA_DAY','DAARA_BOARDING','FRANCO_ARAB_BOARDING'];
export const LEVELS = ['PS','MS','GS','TAHFIZ','CI','CP','CE1','CE2','CM1','CM2'];
const ITEMS = ['BIRTH_CERTIFICATE','STUDENT_PHOTOS','VACCINATION_BOOK','BOARDING_KIT','SCHOOL_SUPPLIES'];
export function schoolOptions(data: Record<string, unknown>) {
  const result: Record<string, any> = {};
  if (data.transportZone !== undefined) {
    // 1 = aller-retour, 2 = aller seulement, 3 = retour seulement.
    if (data.transportZone !== null && ![1, 2, 3].includes(data.transportZone as number)) throw new BadRequestException('Option de transport invalide.');
    result.transportZone = data.transportZone;
  }
  for (const key of ['karate','eveningClasses','fullDay','supplies','hairCare','pharmacyKit']) if (data[key] !== undefined) {
    if (typeof data[key] !== 'boolean') throw new BadRequestException('Option scolaire invalide.');
    result[key] = data[key];
  }
  for (const key of ['emergencyContactName','emergencyContactPhone','healthNotes','schoolItemsProvided','originClass','quranLevel']) if (data[key] !== undefined) {
    if (data[key] !== null && typeof data[key] !== 'string') throw new BadRequestException('Renseignement scolaire invalide.');
    const value = String(data[key] || '').trim();
    if (value.length > (key === 'healthNotes' ? 2000 : 400)) throw new BadRequestException('Renseignement trop long.');
    if (key === 'schoolItemsProvided' && value.split(',').filter(Boolean).some(item => !ITEMS.includes(item))) throw new BadRequestException('Pièce du dossier invalide.');
    result[key] = value || null;
  }
  return result;
}
export function validateProgramAge(_program: string | null | undefined, birth: string | Date) {
  const date = new Date(birth);
  if (!Number.isFinite(date.getTime()) || date > new Date()) throw new BadRequestException('Date de naissance invalide.');
}
export const optionTariffs = { elementaryRegistration: 160000, supplies: 0, karateRegistration: 0, karateMonthly: 4000, snack: 10000, kimono: 10000, fullDayRegistration: 43000, elementaryFullDaySupplement: 0, fullDayMonthly: 12000, transport: { 1: 12000, 2: 6000, 3: 6000 } as Record<number, number> };
export const TRANSPORT_TRIPS: Record<number, string> = { 1: 'Aller-retour', 2: 'Aller seulement', 3: 'Retour seulement' };
export type FeeOptions = { gender?: string | null; isBoarder?: boolean | null; fullDay?: boolean; supplies?: boolean; karate?: boolean; eveningClasses?: boolean; hairCare?: boolean; pharmacyKit?: boolean; transportZone?: number | null; registrationKind?: 'NEW' | 'RENEWAL' };
export type FeeClass = { level?: string; program?: string | null; registrationFee: number; reenrollmentFee?: number; monthlyTuition: number };
export const BOARDING_PROGRAMS = ['DAARA_BOARDING', 'FRANCO_ARAB_BOARDING'];
/** Programme whose price list bills every boarder, whatever their class (preschool or elementary). */
export const BOARDER_FEE_PROGRAM = 'FRANCO_ARAB_BOARDING';
export const boarderTariffs = { registrationFee: 160000, monthlyTuition: 91000, girlsMonthlySupplement: 3000 };
/**
 * A boarder ("interne") pays the boarding price list even in a preschool or day class:
 * the class is billed as the boarding programme. Day pupils keep their class programme.
 */
export function billingClass(student: FeeOptions, classroom: FeeClass): FeeClass {
  if (!student.isBoarder || BOARDING_PROGRAMS.includes(classroom.program || '')) return classroom;
  return { ...classroom, program: BOARDER_FEE_PROGRAM, registrationFee: boarderTariffs.registrationFee, reenrollmentFee: undefined,
    monthlyTuition: boarderTariffs.monthlyTuition + (student.gender === 'FEMALE' ? boarderTariffs.girlsMonthlySupplement : 0) };
}
export const elementaryClass = (classroom: FeeClass) => classroom.program === 'ELEMENTARY' || ['CI','CP','CE1','CE2','CM1','CM2'].includes(classroom.level || '');
// ── Fee grid: the school's price list per programme, edited by the administrator ──
// A programme with grid lines is billed from them; otherwise the class amounts below apply.
export type FeeKind = 'REGISTRATION' | 'RENEWAL' | 'MONTHLY';
export type FeeGridLine = { program: string; kind: FeeKind; label: string; amount: number; mode: 'INCLUDED' | 'OPTIONAL'; gender?: string | null; optionKey?: string | null; sortOrder?: number };
export const FEE_KINDS: FeeKind[] = ['REGISTRATION', 'RENEWAL', 'MONTHLY'];
export const OPTION_KEYS = ['transport', 'eveningClasses', 'supplies', 'karate', 'hairCare', 'pharmacyKit'] as const;
let feeGrid: FeeGridLine[] = [];
export function setFeeGrid(lines: FeeGridLine[]) { feeGrid = [...lines].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)); }
export const gridFor = (program?: string | null) => feeGrid.filter(line => line.program === program);
const optionSelected = (student: FeeOptions, key?: string | null) => key === 'transport' ? Boolean(student.transportZone) : Boolean(key && (student as any)[key]);

/** Lines billed to this pupil for one kind of fee, or null when the programme has no grid for it. */
export function feeLines(student: FeeOptions, rawClassroom: FeeClass, kind: FeeKind) {
  const classroom = billingClass(student, rawClassroom);
  const lines = gridFor(classroom.program).filter(line => line.kind === kind);
  if (!lines.length) return null;
  return lines
    .filter(line => (!line.gender || line.gender === student.gender) && (line.mode === 'INCLUDED' || optionSelected(student, line.optionKey)))
    .map(line => {
      // A one-way trip (outbound or return only) costs half of the round trip.
      const oneWay = line.optionKey === 'transport' && student.transportZone && student.transportZone !== 1;
      return { label: oneWay ? `${line.label} (${TRANSPORT_TRIPS[student.transportZone!].toLowerCase()})` : line.label,
        amount: oneWay ? Math.round(line.amount / 2) : line.amount, included: line.mode === 'INCLUDED' };
    });
}

export function validateOptionsForClass(student: FeeOptions, rawClassroom?: FeeClass | null) {
  const classroom = rawClassroom ? billingClass(student, rawClassroom) : rawClassroom;
  // With a fee grid, only the options listed for the programme are billed; others are ignored.
  if (classroom && gridFor(classroom.program).length) {
    if (student.fullDay) throw new BadRequestException('L’option journée continue n’est pas proposée.');
    return;
  }
  if (!classroom) {
    if (student.karate || student.supplies || student.fullDay) throw new BadRequestException('Choisissez une classe pour ces options.');
    return;
  }
  if (student.karate && classroom.program === 'PRESCHOOL') throw new BadRequestException('Le taekwondo concerne l’internat.');
  if (student.supplies && classroom.program !== 'PRESCHOOL') throw new BadRequestException('L’option cantine concerne le préscolaire.');
  if (student.fullDay) throw new BadRequestException('L’option journée continue n’est pas proposée.');
}
export function validatePersonalOptions(student: FeeOptions & { gender?: string }) {
  if (student.hairCare && student.gender !== 'FEMALE') throw new BadRequestException('L’option soins capillaires et tresses est réservée aux filles.');
}
export function schoolFees(student: FeeOptions, classroom: FeeClass) {
  const total = (lines: { amount: number }[] | null) => lines ? lines.reduce((sum, line) => sum + line.amount, 0) : null;
  const gridRegistration = total(feeLines(student, classroom, student.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'REGISTRATION'));
  const gridMonthly = total(feeLines(student, classroom, 'MONTHLY'));
  const legacy = legacySchoolFees(student, classroom);
  return { registrationFee: gridRegistration ?? legacy.registrationFee, monthlyTuition: gridMonthly ?? legacy.monthlyTuition };
}

/** Detailed lines for display and printing (falls back to the class amounts without a grid). */
export function feeBreakdown(student: FeeOptions, classroom: FeeClass) {
  const fees = schoolFees(student, classroom);
  const registrationKind: FeeKind = student.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'REGISTRATION';
  return { ...fees,
    registrationLines: feeLines(student, classroom, registrationKind) ?? [{ label: registrationKind === 'RENEWAL' ? 'Réinscription' : 'Inscription', amount: fees.registrationFee, included: true }],
    monthlyLines: feeLines(student, classroom, 'MONTHLY') ?? [{ label: 'Mensualité', amount: fees.monthlyTuition, included: true }] };
}

/** Former computation from the class amounts and fixed option prices (programmes without a grid). */
export function legacySchoolFees(student: FeeOptions, rawClassroom: FeeClass) {
  const classroom = billingClass(student, rawClassroom);
  const boarderWithoutGrid = classroom !== rawClassroom;
  const registrationBase = student.registrationKind === 'RENEWAL' ? (classroom.reenrollmentFee ?? 60000) : classroom.registrationFee;
  const transport = optionTariffs.transport[student.transportZone || 0] || 0;
  const snack = student.eveningClasses && classroom.program === 'PRESCHOOL' ? optionTariffs.snack : 0;
  const monthlyKarate = student.karate ? optionTariffs.karateMonthly : 0;
  const monthlyCanteen = student.supplies && classroom.program === 'PRESCHOOL' ? 12000 : 0;
  const monthlyHairCare = student.hairCare && !boarderWithoutGrid ? 3000 : 0;
  const monthlyPharmacy = student.pharmacyKit ? 2000 : 0;
  // Options are monthly services only: they never change the registration fee.
  return { registrationFee: registrationBase,
    monthlyTuition: classroom.monthlyTuition + transport + snack + monthlyKarate + monthlyCanteen + monthlyHairCare + monthlyPharmacy };
}

// Keep a billing snapshot: legacy transport/karate flags were never charged automatically.
export function registrationAdjustment(current: FeeOptions, next: FeeOptions, previousClass: FeeClass, nextClass: FeeClass,
  invoice: { amount: number; registrationOptions?: string | null }) {
  let billed: FeeOptions;
  let billedBoarder = false;
  if (invoice.registrationOptions) {
    try {
      const parsed = JSON.parse(invoice.registrationOptions);
      billed = { ...schoolOptions(parsed), registrationKind: parsed?.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW' };
      billedBoarder = parsed?.isBoarder === true;
    }
    catch { throw new BadRequestException('Référence tarifaire illisible : faites vérifier la facture.'); }
    if (!billed || typeof billed !== 'object' || Array.isArray(billed)) throw new BadRequestException('Référence tarifaire invalide.');
  } else {
    billed = { fullDay: Boolean(current.fullDay && invoice.amount === optionTariffs.fullDayRegistration), supplies: false, karate: false, transportZone: null };
  }
  // The pupil's sex can decide some grid lines (e.g. hair care for girls).
  billed.gender = next.gender ?? current.gender;
  // Invoices billed before the boarder rule carry no regime: they were billed from the class alone.
  billed.isBoarder = billedBoarder;
  const after = { ...billed, isBoarder: Boolean(next.isBoarder ?? current.isBoarder) };
  for (const key of ['fullDay','supplies','karate','eveningClasses','hairCare','pharmacyKit','transportZone','registrationKind'] as const) {
    if ((current[key] || false) !== (next[key] || false)) (after as any)[key] = next[key] ?? (key === 'transportZone' ? null : false);
  }
  const registrationFee = schoolFees(after, nextClass).registrationFee;
  return { delta: registrationFee - schoolFees(billed, previousClass).registrationFee,
    registrationFee, registrationOptions: JSON.stringify(after) };
}
export function registrationSnapshot(student: FeeOptions) {
  return JSON.stringify({ fullDay: !!student.fullDay, supplies: !!student.supplies, karate: !!student.karate, eveningClasses: !!student.eveningClasses, hairCare: !!student.hairCare, pharmacyKit: !!student.pharmacyKit, transportZone: student.transportZone ?? null, isBoarder: !!student.isBoarder, registrationKind: student.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW' });
}
