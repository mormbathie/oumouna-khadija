// PLANETE 3 export: one file per class in the template, pupils without IEN only, TPS / Tahfiz classes left out,
// the school code and name above the table; the pupil record keeps IEN, birth certificate and repeating.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const ExcelJS=require('exceljs');const JSZip=require('jszip');
const{PlaneteService}=require('../dist/src/planete/planete.service');const{StudentsService}=require('../dist/src/students/students.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase(),service=new PlaneteService(db),students=new StudentsService(db,{});
 const director={userId:'qa-dir-'+tag,username:'qa-dir',roles:['DIRECTEUR'],firstName:'QA',lastName:'Directeur'};
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});
 const settings=await db.appSetting.findMany({where:{key:{in:['planete.school','planete.template']}}});let year,pupils=[];
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-PL-'+tag,startDate:new Date('2044-09-01'),endDate:new Date('2045-07-31'),isCurrent:true}});
  const ci=await db.classroom.create({data:{name:'CI '+tag,level:'CI',academicYearId:year.id}});
  const cp=await db.classroom.create({data:{name:'CP '+tag,level:'CP',academicYearId:year.id}});
  const tahfiz=await db.classroom.create({data:{name:'Tahfiz '+tag,level:'TAHFIZ',academicYearId:year.id}});
  const add=async(first,last,room,extra={})=>{const p=await db.student.create({data:{matricule:`QA-PL-${first}-${tag}`,firstName:first,lastName:last,gender:'FEMALE',dateOfBirth:new Date('2018-03-05'),placeOfBirth:'Dakar',...extra}});pupils.push(p);await db.enrollment.create({data:{studentId:p.id,classroomId:room.id,academicYearId:year.id}});return p;};
  await add('Awa','Diop',ci);await add('Binta','Ba',ci,{repeating:true,birthCertificate:false,placeOfBirth:null});await add('Coumba','Sy',ci,{ien:'AB12345'});
  await add('Daba','Fall',cp);await add('Ely','Kane',tahfiz);

  // The pupil record stores PLANETE fields (IEN in capitals; a bad IEN is refused).
  const daba=pupils[3];
  await students.update(daba.id,{ien:'cd 99'},director).then(()=>assert.fail('bad IEN accepted'),e=>assert.match(e.message,/IEN invalide/));
  await students.update(daba.id,{repeating:true},director);
  assert.equal((await db.student.findUnique({where:{id:daba.id}})).repeating,true);

  await service.saveSchool({code:'0123',name:'École test'});
  const preview=await service.preview();
  const row=preview.classes.find(c=>c.id===ci.id);
  assert.deepEqual([row.planeteLevel,row.pupils,row.toExport,row.alreadyEnrolled,row.repeating,row.withoutCertificate,row.missing.length],['CI',3,2,1,1,1,1]);
  assert.equal(preview.classes.find(c=>c.id===tahfiz.id).planeteLevel,null,'Tahfiz has no PLANETE level');

  // One class: one Excel file filled under the headings, alphabetical, without the pupil who has an IEN.
  const one=await service.export([ci.id,tahfiz.id],director);
  assert.match(one.filename,/^PLANETE_CI_CI_/);
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(one.data);const ws=wb.getWorksheet('Données');
  assert.deepEqual([ws.getCell('B3').value,ws.getCell('B4').value],['0123','École test']);
  assert.deepEqual([ws.getCell('A8').value,ws.getCell('B8').value,ws.getCell('G8').value,ws.getCell('I8').value],['Binta','Ba','Non','Redoublant']);
  assert.deepEqual([ws.getCell('A9').value,ws.getCell('H9').value,ws.getCell('I9').value],['Awa','CI','Passant']);
  assert.equal(ws.getCell('A10').value,null,'Coumba (IEN) left out');
  // Several classes: a zip with one file per class.
  const zip=await JSZip.loadAsync((await service.export([ci.id,cp.id],director)).data);
  assert.equal(Object.keys(zip.files).length,2);
  await assert.rejects(service.export([tahfiz.id],director),/Aucune classe exportable/);
  assert.equal(await db.businessAudit.count({where:{actorId:director.userId,action:'PLANETE_EXPORT'}}),2);
  console.log('PASS: PLANETE — one file per class in the template, pupils without IEN, Tahfiz left out, school above the table');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}}).catch(()=>{});
  for(const p of pupils)await db.student.delete({where:{id:p.id}}).catch(()=>{});
  await db.appSetting.deleteMany({where:{key:{in:['planete.school','planete.template']}}});
  for(const s of settings)await db.appSetting.create({data:s});
  await db.businessAudit.deleteMany({where:{actorId:director.userId}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
