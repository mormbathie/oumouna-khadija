// Class timetables: the direction places courses; a teacher is never in two classes at once, two groups of one
// class may share a time, each teacher's week is read from the classes' timetables; changes are audited.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{TimetableService}=require('../dist/src/timetable/timetable.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase(),service=new TimetableService(db);
 const director={userId:'qa-dir-'+tag,username:'qa-dir',roles:['DIRECTEUR'],firstName:'QA',lastName:'Directeur'};
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,old,users=[];
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  old=await db.academicYear.create({data:{name:'QA-TT-OLD-'+tag,startDate:new Date('2042-09-01'),endDate:new Date('2043-07-31'),isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-TT-'+tag,startDate:new Date('2044-09-01'),endDate:new Date('2045-07-31'),isCurrent:true}});
  const mk=async(first,roles)=>{const u=await db.user.create({data:{keycloakId:`kc-${first}-${tag}`,email:`${first}-${tag}@sans-email.invalid`,firstName:first,lastName:tag,role:roles[0],roles}});users.push(u);return u;};
  const ali=await mk('Ali',['ENSEIGNANT']),fatou=await mk('Fatou',['ENSEIGNANT']),oustaz=await mk('Oustaz',['OUSTAZ']),clerk=await mk('Clerk',['COMPTABLE']);
  const ce1=await db.classroom.create({data:{name:'CE1 '+tag,level:'CE1',academicYearId:year.id}});
  const ce2=await db.classroom.create({data:{name:'CE2 '+tag,level:'CE2',academicYearId:year.id}});
  const past=await db.classroom.create({data:{name:'CE1 OLD '+tag,level:'CE1',academicYearId:old.id}});
  const put=(classId,extra)=>service.createSlot({classKind:'FR',classId,weekday:1,start:'08:00',end:'09:00',subject:'Maths',...extra},director);

  const first=await put(ce1.id,{teacherId:ali.id,room:'Salle 1'});
  assert.equal(first.className,ce1.name);assert.equal(first.teacherName,`Ali ${tag}`);
  // Ali cannot be in CE2 at an overlapping time; right after is fine.
  await assert.rejects(put(ce2.id,{teacherId:ali.id,start:'08:30',end:'09:30'}),/a déjà cours le lundi de 08:00 à 09:00/);
  await put(ce2.id,{teacherId:ali.id,start:'09:00',end:'10:00',subject:'Français'});
  // The class itself cannot have two courses at once, unless two different groups (girls / boys).
  await assert.rejects(put(ce1.id,{teacherId:fatou.id,subject:'Lecture'}),/La classe a déjà Maths/);
  await db.timetableSlot.update({where:{id:first.id},data:{groupName:'Garçons'}});
  await put(ce1.id,{teacherId:fatou.id,subject:'Lecture',groupName:'Filles'});
  await assert.rejects(put(ce1.id,{teacherId:oustaz.id,subject:'Coran',groupName:'filles'}),/La classe a déjà/);
  // Only teachers and oustaz teach; bad hours are refused; a class of another year is refused.
  await assert.rejects(put(ce2.id,{teacherId:clerk.id,weekday:2}),/enseignant ou un oustaz/);
  await assert.rejects(put(ce2.id,{weekday:2,start:'10:00',end:'09:00'}),/après l’heure de début/);
  await assert.rejects(put(past.id,{weekday:2}),/année en cours/);
  // A course of a past year does not make the teacher busy.
  await db.timetableSlot.create({data:{classroomId:past.id,weekday:3,start:'08:00',end:'12:00',subject:'Ancien',teacherId:fatou.id}});
  await put(ce2.id,{teacherId:fatou.id,weekday:3,start:'10:00',end:'11:00',subject:'Sciences'});

  // Each teacher's week comes from the class timetables, current year only.
  const week=await service.teacherTimetable(ali.id);
  assert.deepEqual(week.slots.map(s=>[s.className,s.start]),[[ce1.name,'08:00'],[ce2.name,'09:00']]);assert.equal(week.weeklyMinutes,120);
  assert.equal((await service.myTimetable({userId:fatou.keycloakId})).courses,2,'past-year course left out');
  assert.equal((await service.classTimetable('FR',ce1.id)).length,2);

  // Moving a course re-checks the teacher; deleting frees the time.
  const sci=(await service.classTimetable('FR',ce2.id)).find(s=>s.subject==='Sciences');
  await assert.rejects(service.updateSlot(sci.id,{weekday:1,start:'08:00',end:'08:45',subject:'Sciences',teacherId:fatou.id},director),/Fatou .* a déjà cours/);
  await service.deleteSlot(first.id,director);
  await put(ce2.id,{teacherId:ali.id,start:'08:00',end:'09:00',subject:'Calcul'});
  const audits=await db.businessAudit.findMany({where:{actorId:director.userId},select:{action:true}});
  assert.ok(audits.some(a=>a.action==='TIMETABLE_SLOT_CREATED')&&audits.some(a=>a.action==='TIMETABLE_SLOT_DELETED'));
  console.log('PASS: timetable — no teacher in two places, groups may share a time, teacher weeks from class timetables, audited');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}}).catch(()=>{});
  if(old)await db.academicYear.delete({where:{id:old.id}}).catch(()=>{});
  for(const u of users)await db.user.delete({where:{id:u.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:director.userId}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
