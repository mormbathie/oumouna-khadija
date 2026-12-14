import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { PermissionsService } from '../permissions/permissions.service';
import { ReceiptsService } from '../receipts/receipts.service';
import { certificateContent } from './certificate-text';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SIGN_KIND = 'certificate';
export type CertificateInput = { studentId?: string; academicYearId?: string; purpose?: string; note?: string; place?: string; issuedOn?: string };

/**
 * Certificats de scolarité: filled from the pupil's record, numbered (CS-YYYY-0001), kept as printed,
 * stamped and signed with the school's stamp, and checkable online from their QR code.
 */
@Injectable()
export class CertificatesService {
  constructor(private readonly prisma: PrismaService, private readonly receipts: ReceiptsService, private readonly permissions: PermissionsService) {}

  /** Pupils matching a name or matricule, with the school years they were enrolled in. */
  async searchStudents(search: string, actor: ActingUser) {
    this.permissions.assert(actor, 'certificates.create');
    const words = String(search || '').trim().split(/\s+/).filter(Boolean).slice(0, 4);
    if (!words.length) return [];
    const students = await this.prisma.student.findMany({
      where: { AND: words.map(word => ({ OR: [{ firstName: { contains: word, mode: 'insensitive' as const } }, { lastName: { contains: word, mode: 'insensitive' as const } }, { matricule: { contains: word, mode: 'insensitive' as const } }, { schoolMatricule: { contains: word, mode: 'insensitive' as const } }] })) },
      take: 20, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, firstName: true, lastName: true, matricule: true, gender: true, dateOfBirth: true, placeOfBirth: true, status: true,
        departure: { select: { departedOn: true } },
        enrollments: { where: { status: 'REGISTERED' }, orderBy: { academicYear: { startDate: 'desc' } }, select: { academicYear: { select: { id: true, name: true, isCurrent: true } }, classroom: { select: { name: true } } } } },
    });
    return students.map(({ enrollments, ...student }) => ({ ...student, years: enrollments.map(row => ({ id: row.academicYear.id, name: row.academicYear.name, isCurrent: row.academicYear.isCurrent, classroom: row.classroom.name })) }));
  }

  /** The certificate as it would be printed, nothing saved. */
  async preview(input: CertificateInput, actor: ActingUser) {
    this.permissions.assert(actor, 'certificates.create');
    const built = await this.build(input);
    return { ...built.content, signerName: built.signerName, signerTitle: built.signerTitle };
  }

  async create(input: CertificateInput, actor: ActingUser) {
    this.permissions.assert(actor, 'certificates.create');
    const author = actorStamp(actor);
    const built = await this.build(input);
    const year = built.issuedOn.getUTCFullYear();
    const certificate = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261214)`;
      const last = await tx.schoolCertificate.aggregate({ where: { year }, _max: { sequence: true } });
      const sequence = (last._max.sequence || 0) + 1;
      const created = await tx.schoolCertificate.create({ data: {
        number: `CS-${year}-${String(sequence).padStart(4, '0')}`, year, sequence,
        studentId: built.student.id, studentName: built.content.studentName, matricule: built.student.matricule,
        academicYearName: built.year.name, classroomName: built.classroomName, content: built.content as unknown as Prisma.InputJsonValue,
        purpose: built.purpose, place: built.place, issuedOn: built.issuedOn, signerName: built.signerName, signerTitle: built.signerTitle,
        createdById: author.id, createdByName: author.name, createdByRole: author.role,
      } });
      await tx.businessAudit.create({ data: { action: 'SCHOOL_CERTIFICATE_ISSUED', entityId: built.student.id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ student: `${created.number} · ${created.studentName}`, certificateId: created.id, number: created.number, academicYear: built.year.name, purpose: built.purpose }) } });
      return created;
    });
    return this.document(certificate.id, actor);
  }

  async list(query: { search?: string; before?: string; studentId?: string }, actor: ActingUser) {
    this.permissions.assert(actor, 'certificates.create');
    const search = String(query?.search || '').trim();
    const before = query?.before ? new Date(query.before) : null;
    const rows = await this.prisma.schoolCertificate.findMany({
      where: {
        ...(query?.studentId ? { studentId: query.studentId } : {}),
        ...(search ? { OR: [{ number: { contains: search, mode: 'insensitive' } }, { studentName: { contains: search, mode: 'insensitive' } }, { matricule: { contains: search, mode: 'insensitive' } }] } : {}),
        ...(before && Number.isFinite(before.getTime()) ? { createdAt: { lt: before } } : {}),
      },
      orderBy: { createdAt: 'desc' }, take: 30,
      select: { id: true, number: true, studentId: true, studentName: true, matricule: true, academicYearName: true, classroomName: true, purpose: true, issuedOn: true, createdByName: true, createdAt: true, cancelledAt: true, cancellationReason: true, cancelledByName: true },
    });
    return { items: rows, more: rows.length === 30 };
  }

  /** Everything needed to print it again: text as issued, QR code, stamp and signature. */
  async document(id: string, actor: ActingUser) {
    this.permissions.assert(actor, 'certificates.create');
    const certificate = await this.prisma.schoolCertificate.findUnique({ where: { id } });
    if (!certificate) throw new NotFoundException('Certificat introuvable.');
    const stamp = await this.receipts.stampSettings();
    const code = `${certificate.id}.${await this.receipts.sign(SIGN_KIND, certificate.id)}`;
    return { certificate, seal: { code, path: `/verifier-certificat/${code}`, stamp: stamp.stamp, signature: stamp.signature } };
  }

  async cancel(id: string, reasonInput: unknown, actor: ActingUser) {
    this.permissions.assert(actor, 'certificates.cancel');
    const author = actorStamp(actor);
    const reason = typeof reasonInput === 'string' ? reasonInput.trim() : '';
    if (reason.length < 5 || reason.length > 500) throw new BadRequestException('Indiquez le motif de l’annulation (5 à 500 caractères).');
    return this.prisma.$transaction(async tx => {
      const certificate = await tx.schoolCertificate.findUnique({ where: { id } });
      if (!certificate) throw new NotFoundException('Certificat introuvable.');
      if (certificate.cancelledAt) throw new BadRequestException('Ce certificat est déjà annulé.');
      const updated = await tx.schoolCertificate.update({ where: { id }, data: { cancelledAt: new Date(), cancellationReason: reason, cancelledByName: author.name } });
      await tx.businessAudit.create({ data: { action: 'SCHOOL_CERTIFICATE_CANCELLED', entityId: certificate.studentId, actorId: author.id, actorName: author.name, actorRole: author.role, reason,
        details: JSON.stringify({ student: `${certificate.number} · ${certificate.studentName}`, certificateId: id, number: certificate.number }) } });
      return updated;
    });
  }

  /** Public check from the QR code: only what proves the certificate. */
  async verify(code: string) {
    const id = await this.receipts.verifiedId(SIGN_KIND, code);
    if (!id) return { valid: false };
    const certificate = await this.prisma.schoolCertificate.findUnique({ where: { id } });
    if (!certificate) return { valid: false };
    return {
      valid: true, cancelled: Boolean(certificate.cancelledAt), number: certificate.number, studentName: certificate.studentName,
      academicYear: certificate.academicYearName, classroom: certificate.classroomName, issuedOn: certificate.issuedOn,
      situation: (certificate.content as any)?.situation || null,
    };
  }

  // ---- Building ----------------------------------------------------------------------------------

  private async build(input: CertificateInput) {
    const studentId = String(input?.studentId || '');
    if (!studentId) throw new BadRequestException('Choisissez un élève.');
    const purpose = String(input?.purpose || '').trim().slice(0, 200) || null;
    const note = String(input?.note || '').trim();
    if (note.length > 600) throw new BadRequestException('La mention complémentaire est limitée à 600 caractères.');
    const place = String(input?.place || 'Dakar').trim().slice(0, 60) || 'Dakar';
    const today = new Date().toISOString().slice(0, 10);
    const issuedDay = input?.issuedOn || today;
    if (!DAY.test(issuedDay) || Number.isNaN(Date.parse(`${issuedDay}T00:00:00Z`))) throw new BadRequestException('Date de délivrance invalide.');
    if (issuedDay > today) throw new BadRequestException('La date de délivrance ne peut pas être dans le futur.');
    const issuedOn = new Date(`${issuedDay}T00:00:00Z`);

    const student = await this.prisma.student.findUnique({ where: { id: studentId }, include: {
      departure: true,
      enrollments: { where: { status: 'REGISTERED' }, include: { academicYear: true, classroom: { select: { name: true } } }, orderBy: { academicYear: { startDate: 'desc' } } },
    } });
    if (!student) throw new NotFoundException('Élève introuvable.');
    if (!student.enrollments.length) throw new BadRequestException('Cet élève n’a aucune inscription enregistrée : impossible d’établir un certificat de scolarité.');
    const enrollment = input?.academicYearId ? student.enrollments.find(row => row.academicYearId === input.academicYearId) : student.enrollments[0];
    if (!enrollment) throw new BadRequestException('Cet élève n’était pas inscrit pour l’année scolaire choisie.');
    const year = enrollment.academicYear;
    // A departure counts for the year it happened in (or a later year, which then has no class).
    const departedOn = student.departure && student.departure.departedOn <= year.endDate ? student.departure.departedOn : null;
    if (departedOn && departedOn < year.startDate) throw new BadRequestException(`Cet élève a quitté l’école avant l’année scolaire ${year.name}.`);

    const stamp = await this.receipts.stampSettings();
    const signerName = stamp.signerName || '', signerTitle = stamp.signerTitle || 'La Direction';
    const content = certificateContent({
      firstName: student.firstName, lastName: student.lastName, gender: student.gender, dateOfBirth: student.dateOfBirth, placeOfBirth: student.placeOfBirth,
      matricule: student.matricule, schoolEntryDate: student.schoolEntryDate, classroomName: enrollment.classroom.name, academicYearName: year.name,
      currentYear: year.isCurrent, departedOn, signerName, signerTitle, purpose, note, place, issuedOn,
    });
    return { student, year, classroomName: enrollment.classroom.name, content, purpose, place, issuedOn, signerName, signerTitle };
  }
}
