// Director's monthly report: family payments of the month per class and per pot (late payments and advances
// shown apart, refunds deducted), the cash book's other income and expenses, the month's salaries (due even
// if unpaid, paid through the cash book), the running total of the school year, closing / reopening, Excel.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const ExcelJS=require('exceljs');
const{MonthlyReportService}=require('../dist/src/monthly-report/monthly-report.service');
const{SalariesService}=require('../dist/src/monthly-report/salaries.service');
const{CashbookService}=require('../dist/src/cashbook/cashbook.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const reports=new MonthlyReportService(db),salaries=new SalariesService(db),cashbook=new CashbookService(db);
 const director={userId:'qa-mr-dir-'+tag,username:'qa-mr-dir',roles:['DIRECTEUR'],firstName:'QA',lastName:'Directeur'};
 const admin={userId:'qa-mr-adm-'+tag,username:'qa-mr-adm',roles:['ADMIN'],firstName:'QA',lastName:'Admin'};
 const actors=[director.userId,admin.userId];
 let year,pupils=[],employees=[],categories=[];
 try{
  year=await db.academicYear.create({data:{name:'QA-MR-'+tag,startDate:new Date('2018-10-01'),endDate:new Date('2019-07-31'),isCurrent:false}});
  const ci=await db.classroom.create({data:{name:'CI '+tag,level:'CI',academicYearId:year.id}});
  const cp=await db.classroom.create({data:{name:'CP '+tag,level:'CP',academicYearId:year.id}});
  const add=async(first,room)=>{const p=await db.student.create({data:{matricule:`QA-MR-${first}-${tag}`,firstName:first,lastName:'Test',gender:'FEMALE',dateOfBirth:new Date('2012-03-05')}});pupils.push(p);await db.enrollment.create({data:{studentId:p.id,classroomId:room.id,academicYearId:year.id}});return p;};
  const awa=await add('Awa',ci),binta=await add('Binta',cp);
  let n=0;
  const invoice=(pupil,type,billingMonth,amount,balance)=>db.invoice.create({data:{invoiceNumber:`QA-MR-${tag}-${++n}`,studentId:pupil.id,academicYearId:year.id,title:'QA',amount,balance,dueDate:new Date('2018-11-05'),type,billingMonth}});
  const pay=(inv,amount,date,cancelled=false)=>db.payment.create({data:{paymentNumber:`QA-MR-P-${tag}-${++n}`,invoiceId:inv.id,amount,paymentDate:new Date(date),cancelledAt:cancelled?new Date():null}});
  // November 2018: Awa pays November (on time) and her October (late), Binta pays December in advance + canteen.
  const awaNov=await invoice(awa,'TUITION','2018-11',20000,0),awaOct=await invoice(awa,'TUITION','2018-10',20000,0);
  const bintaNov=await invoice(binta,'TUITION','2018-11',25000,25000),bintaDec=await invoice(binta,'TUITION','2018-12',25000,0);
  const canteen=await invoice(binta,'CANTEEN',null,10000,0);
  await pay(awaNov,20000,'2018-11-04T10:00:00Z');await pay(awaOct,20000,'2018-11-06T10:00:00Z');
  await pay(bintaDec,25000,'2018-11-08T10:00:00Z');const canteenPay=await pay(canteen,10000,'2018-11-09T10:00:00Z');
  await pay(awaNov,5000,'2018-11-10T10:00:00Z',true); // cancelled: never counts
  await db.refund.create({data:{refundNumber:'QA-MR-R-'+tag,paymentId:canteenPay.id,amount:3000,refundedOn:new Date('2018-11-20'),paymentMethod:'CASH',reason:'QA',recipient:'QA',mode:'CASH',requestKey:'QA-MR-'+tag,actorId:admin.userId,actorName:'QA',actorRole:'ADMIN'}});
  // October 2018: one registration payment (running total).
  const reg=await invoice(awa,'REGISTRATION',null,15000,0);await pay(reg,15000,'2018-10-02T10:00:00Z');

  // Cash book: an income in "Autres", a supply expense booked to the canteen pot, a category with its own pot.
  const income=await db.cashbookCategory.create({data:{name:'QA dons '+tag,direction:'IN'}});
  const supplies=await db.cashbookCategory.create({data:{name:'QA fournitures '+tag,direction:'OUT'}});
  const fuel=await cashbook.createCategory({name:'QA carburant '+tag,direction:'OUT',fundKey:'TRANSPORT'},director);
  categories.push(income,supplies,fuel);
  await assert.rejects(cashbook.createCategory({name:'QA x',direction:'OUT',fundKey:'NOPE'},director),/Caisse du bilan inconnue/);
  await cashbook.createEntry({categoryId:income.id,amount:7000,date:'2018-11-12',label:'Don'},director);
  await cashbook.createEntry({categoryId:supplies.id,amount:4000,date:'2018-11-13',label:'Riz',fundKey:'CANTINE'},director);
  await cashbook.createEntry({categoryId:fuel.id,amount:6000,date:'2018-11-14',label:'Gasoil'},director);
  await cashbook.createEntry({categoryId:supplies.id,amount:1000,date:'2018-11-15',label:'Craies'},director);

  // Staff: a teacher (tuition pot) with a raise from December, a cook (canteen pot) who left in October.
  const teacher=await salaries.createEmployee({firstName:'Moussa',lastName:'QA'+tag,job:'Enseignant',startMonth:'2018-10',amount:50000},director);
  const cook=await salaries.createEmployee({firstName:'Fatou',lastName:'QA'+tag,job:'Cuisinière',fundKey:'CANTINE',startMonth:'2018-10',amount:30000},director);
  employees.push(teacher,cook);
  await salaries.addRate(teacher.id,{fromMonth:'2018-12',amount:60000,reason:'Ancienneté'},director);
  await salaries.updateEmployee(cook.id,{endMonth:'2018-11'},director);
  await assert.rejects(salaries.pay({employeeId:cook.id,month:'2018-12',amount:30000,paidOn:'2018-12-01'},director),/n’est pas payé/);
  await assert.rejects(salaries.pay({employeeId:teacher.id,month:'2018-11',amount:80000,paidOn:'2018-11-30'},director),/Il reste 50/);
  const salary=await salaries.pay({employeeId:teacher.id,month:'2018-11',amount:30000,paidOn:'2018-11-30'},director);
  const entry=await db.cashbookEntry.findUnique({where:{id:salary.cashbookEntryId}});
  assert.deepEqual([entry.direction,entry.amount,entry.fundKey,entry.number.slice(-6)],['OUT',30000,'MENSUALITES',salary.number.slice(-6)]);
  await assert.rejects(cashbook.cancelEntry(entry.id,'erreur',director),/page Salaires/);
  await assert.rejects(cashbook.updateEntry(entry.id,{amount:1},director),/page Salaires/);
  const payroll=await salaries.payroll('2018-11');
  const row=payroll.rows.find(r=>r.employeeId===teacher.id);
  assert.deepEqual([row.due,row.paid,row.remaining],[50000,30000,20000]);
  assert.equal(payroll.rows.find(r=>r.employeeId===cook.id).due,30000);
  assert.equal((await salaries.payroll('2018-12')).rows.find(r=>r.employeeId===teacher.id).due,60000,'raise from December');

  const report=await reports.report('2018-11',year.id);
  const ciRow=report.classes.find(c=>c.classroomId===ci.id),cpRow=report.classes.find(c=>c.classroomId===cp.id);
  assert.deepEqual([ciRow.tuition,ciRow.late,ciRow.advance,ciRow.total,ciRow.expected.amount,ciRow.expected.paidCount],[40000,20000,0,40000,20000,1]);
  assert.deepEqual([cpRow.tuition,cpRow.advance,cpRow.other,cpRow.total,cpRow.expected.balance],[25000,25000,7000,32000,25000]);
  const fund=k=>report.funds.find(f=>f.key===k);
  assert.deepEqual([fund('MENSUALITES').families,fund('MENSUALITES').salariesDue,fund('MENSUALITES').salariesPaid,fund('MENSUALITES').expenses],[65000,50000,30000,1000]);
  assert.equal(fund('MENSUALITES').net,65000-50000-1000,'salary due counts even if part is unpaid');
  assert.deepEqual([fund('CANTINE').families,fund('CANTINE').salaries,fund('CANTINE').expenses,fund('CANTINE').net],[7000,30000,4000,-27000]);
  assert.deepEqual([fund('AUTRES').cashbookIncome,fund('TRANSPORT').expenses],[7000,6000]);
  assert.equal(report.history.length,1);assert.equal(report.history[0].month,'2018-10');
  assert.equal(report.history[0].income,15000);assert.equal(report.history[0].charges,80000,'October salaries due');
  assert.equal(report.cumulative.balance,report.history[0].net+report.totals.net);

  // Closing keeps the figures; a later change shows; only the administrator reopens.
  await reports.close('2018-11','QA',director);
  await assert.rejects(reports.close('2018-11','',director),/déjà clôturé/);
  await salaries.cancelPayment(salary.id,'Erreur de saisie',director);
  assert.ok((await db.cashbookEntry.findUnique({where:{id:entry.id}})).cancelledAt,'salary cancel cancels its cash book line');
  const after=await reports.report('2018-11',year.id);
  assert.equal(after.closing.actorName,'QA Directeur');
  assert.equal(after.closing.changed,true);
  await assert.rejects(reports.reopen('2018-11','Correction',director),/administrateur/);
  await assert.rejects(reports.reopen('2018-11','x',admin),/motif/);
  await reports.reopen('2018-11','Correction du salaire',admin);
  assert.equal((await reports.report('2018-11',year.id)).closing,null);

  const file=await reports.workbook('2018-11',year.id);
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(file.data);
  assert.deepEqual(wb.worksheets.map(s=>s.name),['Bilan','Salaires','Recettes et dépenses']);
  assert.match(String(wb.getWorksheet('Bilan').getCell('B4').value),/NOVEMBRE 2018/);
  const audits=await db.businessAudit.findMany({where:{actorId:{in:actors}},select:{action:true}});
  for(const action of ['EMPLOYEE_CREATED','SALARY_RATE_SET','SALARY_PAID','SALARY_PAYMENT_CANCELLED','MONTHLY_REPORT_CLOSED','MONTHLY_REPORT_REOPENED'])assert.ok(audits.some(a=>a.action===action),action);
  console.log('PASS: monthly report — per class and per pot, late / advance, refunds, cash book pots, salaries due and paid, running total, close / reopen, Excel');
 }finally{
  const emp=employees.map(e=>e.id);
  const pays=await db.salaryPayment.findMany({where:{employeeId:{in:emp}},select:{cashbookEntryId:true}});
  await db.salaryPayment.deleteMany({where:{employeeId:{in:emp}}});
  await db.employee.deleteMany({where:{id:{in:emp}}});
  await db.cashbookEntry.deleteMany({where:{OR:[{id:{in:pays.map(p=>p.cashbookEntryId)}},{categoryId:{in:categories.map(c=>c.id)}}]}});
  await db.cashbookCategory.deleteMany({where:{id:{in:categories.map(c=>c.id)}}});
  await db.monthlyReportClosing.deleteMany({where:{month:{in:['2018-10','2018-11']}}});
  if(year){await db.refund.deleteMany({where:{payment:{invoice:{academicYearId:year.id}}}});await db.payment.deleteMany({where:{invoice:{academicYearId:year.id}}});await db.invoice.deleteMany({where:{academicYearId:year.id}});await db.academicYear.delete({where:{id:year.id}}).catch(()=>{});}
  for(const p of pupils)await db.student.delete({where:{id:p.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:{in:actors}}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
