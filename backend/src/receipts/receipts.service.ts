import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { parentStudentScope } from '../auth/parent-scope';
import { ActingUser, actorStamp } from '../audit/actor';

const SECRET_KEY = 'receipts.secret';
const STAMP_KEY = 'receipts.stamp';
const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE = 700_000;
const STAFF = ['ADMIN', 'DIRECTEUR', 'COMPTABLE'];

export type StampSettings = { stamp: string | null; signature: string | null; signerName: string; signerTitle: string };

/**
 * The receipt a parent downloads from the application: a QR code to check it online (the code is signed
 * by the school, so it cannot be made up), and the school's stamp and signature placed automatically.
 */
@Injectable()
export class ReceiptsService {
  private secretValue?: Buffer;

  constructor(private readonly prisma: PrismaService) {}

  private async secret() {
    if (this.secretValue) return this.secretValue;
    const fresh = randomBytes(32).toString('hex');
    // Created once; every server instance then reads the same value.
    await this.prisma.appSetting.upsert({ where: { key: SECRET_KEY }, create: { key: SECRET_KEY, value: fresh, updatedByName: 'Application' }, update: {} });
    const row = await this.prisma.appSetting.findUnique({ where: { key: SECRET_KEY } });
    this.secretValue = Buffer.from(row!.value, 'hex');
    return this.secretValue;
  }

  private async signature(paymentId: string) {
    return this.sign('receipt', paymentId);
  }

  /** Short signature of a document by the school (receipts, certificates): it cannot be made up without the secret. */
  async sign(kind: string, id: string) {
    return createHmac('sha256', await this.secret()).update(`${kind}:${id}`).digest('base64url').slice(0, 22);
  }

  /** Checks a "<id>.<signature>" code; returns the id when the school signed it. */
  async verifiedId(kind: string, code: string) {
    const [id, given] = String(code || '').split('.');
    if (!id || !given || id.length > 64 || given.length > 64) return null;
    const expected = Buffer.from(await this.sign(kind, id)), received = Buffer.from(given);
    return expected.length === received.length && timingSafeEqual(expected, received) ? id : null;
  }

  async codeFor(paymentId: string) {
    return `${paymentId}.${await this.signature(paymentId)}`;
  }

  /** Everything the parent copy needs, for a payment the requester may see. */
  async seal(paymentId: string, requester: any) {
    const payment = await this.prisma.payment.findUnique({ where: { id: String(paymentId || '') }, select: { id: true, cancelledAt: true, invoice: { select: { studentId: true, cancelledAt: true } } } });
    if (!payment) throw new NotFoundException('Reçu introuvable.');
    const roles: string[] = requester?.roles || [];
    if (!roles.some(role => STAFF.includes(role))) {
      if (!roles.includes('PARENT')) throw new ForbiddenException('Accès refusé.');
      const scope = await parentStudentScope(this.prisma, requester);
      if (!await this.prisma.student.count({ where: { AND: [{ id: payment.invoice.studentId }, scope] } })) throw new ForbiddenException('Ce reçu ne concerne pas vos enfants.');
    }
    if (payment.cancelledAt || payment.invoice.cancelledAt) throw new BadRequestException('Ce paiement est annulé : il ne peut plus servir de justificatif.');
    const code = await this.codeFor(payment.id);
    return { code, path: `/verifier/${code}`, ...(await this.stampSettings()) };
  }

  /** Public check of a receipt from its QR code: only what proves the payment, nothing more. */
  async verify(code: string) {
    const [id, given] = String(code || '').split('.');
    if (!id || !given || id.length > 64 || given.length > 64) return { valid: false };
    const expected = Buffer.from(await this.signature(id));
    const received = Buffer.from(given);
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) return { valid: false };
    const payment = await this.prisma.payment.findUnique({ where: { id }, include: { invoice: { include: { student: { select: { firstName: true, lastName: true } }, academicYear: { select: { name: true } } } } } });
    if (!payment) return { valid: false };
    const student = payment.invoice.student;
    return {
      valid: true,
      cancelled: Boolean(payment.cancelledAt || payment.invoice.cancelledAt),
      receiptNumber: payment.paymentNumber,
      paymentDate: payment.paymentDate,
      amount: payment.amount,
      paymentMethod: payment.paymentMethod,
      purpose: payment.invoice.title,
      invoiceNumber: payment.invoice.invoiceNumber,
      schoolYear: payment.invoice.academicYear?.name || null,
      // First name and initial only: the page is public.
      student: `${student.firstName} ${(student.lastName || '').trim().charAt(0)}.`.trim(),
    };
  }

  async stampSettings(): Promise<StampSettings> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: STAMP_KEY } });
    let value: Partial<StampSettings> = {};
    try { value = row ? JSON.parse(row.value) : {}; } catch { value = {}; }
    return { stamp: value.stamp || null, signature: value.signature || null, signerName: value.signerName || '', signerTitle: value.signerTitle || 'La Direction' };
  }

  async saveStamp(body: Partial<StampSettings>, actor: ActingUser) {
    const author = actorStamp(actor);
    const image = (value: unknown, label: string) => {
      if (value === null || value === undefined || value === '') return null;
      const text = String(value);
      if (!IMAGE.test(text)) throw new BadRequestException(`${label} : image PNG ou JPEG attendue.`);
      if (text.length > MAX_IMAGE) throw new BadRequestException(`${label} : image trop lourde (500 Ko au plus).`);
      return text;
    };
    const value: StampSettings = {
      stamp: image(body?.stamp, 'Cachet'),
      signature: image(body?.signature, 'Signature'),
      signerName: String(body?.signerName || '').trim().slice(0, 80),
      signerTitle: String(body?.signerTitle || '').trim().slice(0, 80) || 'La Direction',
    };
    await this.prisma.appSetting.upsert({ where: { key: STAMP_KEY }, create: { key: STAMP_KEY, value: JSON.stringify(value), updatedByName: author.name }, update: { value: JSON.stringify(value), updatedByName: author.name } });
    return value;
  }
}
