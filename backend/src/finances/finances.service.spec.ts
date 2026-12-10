import { FinancesService } from './finances.service';

describe('Financial action attribution', () => {
  const actor = { userId: 'keycloak-7', username: 'fatou', firstName: 'Fatou', lastName: 'Diop', roles: ['COMPTABLE'] };

  it('records the authenticated cashier instead of a submitted name', async () => {
    const tx: any = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      cashClosing: { findUnique: jest.fn().mockResolvedValue(null) },
      invoice: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({ id: 'invoice', balance: 0, paidAmount: 100 }),
        update: jest.fn().mockResolvedValue({ id: 'invoice', balance: 0, status: 'PAID' }),
      },
      payment: { create: jest.fn().mockResolvedValue({ id: 'payment' }) },
    };
    const prisma: any = {
      invoice: { findUnique: jest.fn().mockResolvedValue({ id: 'invoice', balance: 100 }) },
      $transaction: (callback: (client: any) => unknown) => callback(tx),
    };
    const service = new FinancesService(prisma);
    await service.recordPayment({ invoiceId: 'invoice', amount: 100, paymentMethod: 'CASH', receivedBy: 'Faux nom' } as any, actor);
    expect(tx.payment.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ receivedBy: 'Fatou Diop', receivedById: 'keycloak-7', receivedByRole: 'COMPTABLE' }),
    }));
  });

  it('emails the generated receipt after a payment when the parent has an email', async () => {
    const invoiceWithParent = {
      id: 'invoice', balance: 0, paidAmount: 100, status: 'PAID',
      student: { firstName: 'Awa', lastName: 'Diop', parent: { email: 'parent@example.com' }, enrollments: [] },
      payments: [], academicYear: { name: '2026-2027' },
    };
    const tx: any = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      cashClosing: { findUnique: jest.fn().mockResolvedValue(null) },
      invoice: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(invoiceWithParent),
        update: jest.fn().mockResolvedValue(invoiceWithParent),
      },
      payment: { create: jest.fn().mockResolvedValue({ id: 'payment', paymentNumber: 'REC-1', amount: 100 }) },
    };
    const prisma: any = {
      invoice: { findUnique: jest.fn().mockResolvedValue({ id: 'invoice', balance: 100 }) },
      $transaction: (callback: (client: any) => unknown) => callback(tx),
    };
    const mail = { send: jest.fn().mockResolvedValue({ accepted: true }) };
    const pdf = { create: jest.fn().mockResolvedValue(Buffer.from('pdf')) };
    const result = await new FinancesService(prisma, mail, pdf).recordPayment(
      { invoiceId: 'invoice', amount: 100, paymentMethod: 'CASH' } as any, actor,
    );
    expect(mail.send).toHaveBeenCalledWith(
      'parent@example.com', expect.stringContaining('Reçu REC-1'), expect.any(String),
      [expect.objectContaining({ filename: 'reçu-REC-1.pdf', contentType: 'application/pdf' })],
    );
    expect(result.emailDelivery).toEqual({ sent: true, recipient: 'parent@example.com' });
  });

  it('keeps the recorded payment when delivery fails', async () => {
    const invoiceWithParent = { id: 'invoice', balance: 0, paidAmount: 100, student: { parent: { email: 'parent@example.com' }, enrollments: [] }, payments: [] };
    const tx: any = {
      $executeRaw: jest.fn().mockResolvedValue(0), cashClosing: { findUnique: jest.fn().mockResolvedValue(null) },
      invoice: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findUnique: jest.fn().mockResolvedValue(invoiceWithParent), update: jest.fn().mockResolvedValue(invoiceWithParent) },
      payment: { create: jest.fn().mockResolvedValue({ id: 'payment', paymentNumber: 'REC-1', amount: 100 }) },
    };
    const prisma: any = { invoice: { findUnique: jest.fn().mockResolvedValue({ id: 'invoice', balance: 100 }) }, $transaction: (callback: (client: any) => unknown) => callback(tx) };
    const mail = { send: jest.fn().mockRejectedValue(new Error('SMTP down')) };
    const pdf = { create: jest.fn().mockResolvedValue(Buffer.from('pdf')) };
    const result = await new FinancesService(prisma, mail, pdf).recordPayment({ invoiceId: 'invoice', amount: 100, paymentMethod: 'CASH' } as any, actor);
    expect(result.emailDelivery).toEqual({ sent: false, reason: 'DELIVERY_FAILED' });
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
  });

  it('attributes invoices to the authenticated creator', async () => {
    const prisma: any = {
      academicYear: { findFirst: jest.fn().mockResolvedValue({ id: 'year' }) },
      invoice: { count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue({ id: 'invoice' }) },
    };
    const service = new FinancesService(prisma);
    await service.createInvoice({ studentId: 'student', title: 'Scolarité', type: 'TUITION', amount: 100, dueDate: '2026-10-30' }, actor);
    expect(prisma.invoice.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ createdById: 'keycloak-7', createdByName: 'Fatou Diop', createdByRole: 'COMPTABLE' }),
    }));
  });
});

describe('Oumouna Khadija tuition', () => {
  it('uses the class tuition and never reuses the former full-day tariff', async () => {
    const prisma: any = {
      classroom: { findUnique: jest.fn().mockResolvedValue({id:'class',name:'MS',level:'MS',program:'PRESCHOOL',monthlyTuition:15000,registrationFee:50000,academicYearId:'year',enrollments:[{studentId:'full',enrollmentDate:new Date('2026-09-01'),student:{id:'full',firstName:'A',lastName:'A',fullDay:true,departure:null}},{studentId:'ordinary',enrollmentDate:new Date('2026-09-01'),student:{id:'ordinary',firstName:'B',lastName:'B',fullDay:false,departure:null}},{studentId:'existing',enrollmentDate:new Date('2026-09-01'),student:{id:'existing',firstName:'C',lastName:'C',fullDay:true,departure:null}}]}) },
      invoice: { findFirst: jest.fn().mockImplementation(({where}:any)=>Promise.resolve(where.studentId==='existing'&&where.billingMonth==='2026-11'?{id:'old',invoiceNumber:'FAC-OLD',amount:15000}:null)),count:jest.fn().mockResolvedValue(0),create:jest.fn().mockResolvedValue({}) },
    };
    prisma.$queryRaw = jest.fn();
    prisma.student = { findUnique: jest.fn(async ({where}: any) => ({ id: where.id, status: 'ACTIVE', fullDay: where.id !== 'ordinary' })) };
    prisma.enrollment = { findUnique: jest.fn(async () => ({ status: 'REGISTERED' })) };
    prisma.$executeRaw = jest.fn(); prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
    prisma.tuitionDiscount = { findMany: jest.fn(async () => []) };
    const service = new FinancesService(prisma);
    const result = await service.generateTuitionInvoicesForClass({classroomId:'class',billingMonth:'2026-11',dueDate:'2026-11-01'}, {userId:'agent',username:'agent',roles:['ADMIN']});
    expect(prisma.invoice.create.mock.calls.map(([args]:any[])=>[args.data.studentId,args.data.amount,args.data.balance])).toEqual([['full',15000,15000],['ordinary',15000,15000]]);
    expect(result.createdCount).toBe(2);
  });

  it('bills a yearly discount on every month and creates nothing for an exempted pupil', async () => {
    const pupil = (id: string) => ({ studentId: id, enrollmentDate: new Date('2026-09-01'), student: { id, firstName: id, lastName: id, fullDay: false, departure: null } });
    const prisma: any = {
      classroom: { findUnique: jest.fn().mockResolvedValue({ id: 'class', name: 'CP', level: 'CP', program: 'FRANCO_ARABE', monthlyTuition: 25000, registrationFee: 50000, academicYearId: 'year', enrollments: [pupil('reduced'), pupil('exempt'), pupil('normal')] }) },
      invoice: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
      tuitionDiscount: { findMany: jest.fn(async () => [
        { studentId: 'reduced', amount: 10000, type: 'SOCIAL_CASE', reason: null, approvedById: 'd', approvedByName: 'Directeur', updatedAt: new Date() },
        { studentId: 'exempt', amount: 999999, type: 'STAFF_CHILD_P', reason: null, approvedById: 'd', approvedByName: 'Directeur', updatedAt: new Date() },
      ]) },
    };
    prisma.$executeRaw = jest.fn(); prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
    const result = await new FinancesService(prisma).generateTuitionInvoicesForClass({ classroomId: 'class', billingMonth: '2026-12', dueDate: '2026-12-05' }, { userId: 'agent', username: 'agent', roles: ['ADMIN'] });
    const created = prisma.invoice.create.mock.calls.map(([args]: any[]) => args.data);
    const normal = created.find((row: any) => row.studentId === 'normal').amount;
    const reduced = created.find((row: any) => row.studentId === 'reduced');
    expect(reduced).toMatchObject({ amount: normal - 10000, grossAmount: normal, discountAmount: 10000, discountType: 'SOCIAL_CASE' });
    expect(created.some((row: any) => row.studentId === 'exempt')).toBe(false);
    expect(result.reasons.FULL_YEAR_DISCOUNT).toBe(1);
  });
});

describe('Bulk settlement validation', () => {
  const actor = { userId: 'cashier', username: 'QA', roles: ['COMPTABLE'] };
  it.each([
    { invoices: [], paymentMethod: 'CASH' },
    { invoices: [{ id: 'a', balance: 0 }], paymentMethod: 'CASH' },
    { invoices: [{ id: 'a', balance: 1.5 }], paymentMethod: 'CASH' },
    { invoices: [{ id: 'a', balance: 100 }, { id: 'a', balance: 100 }], paymentMethod: 'CASH' },
    { invoices: [{ id: 'a', balance: 100 }], paymentMethod: 'INVALID' },
    { invoices: [{ id: 'a', balance: 100 }], paymentMethod: 'CASH', notes: 'x'.repeat(1001) },
    { invoices: Array.from({ length: 1001 }, (_, i) => ({ id: String(i), balance: 100 })), paymentMethod: 'CASH' },
  ])('rejects invalid selection before database writes', async data => {
    const prisma: any = { $transaction: jest.fn() };
    await expect(new FinancesService(prisma).settleBatch(data as any, actor)).rejects.toThrow();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
