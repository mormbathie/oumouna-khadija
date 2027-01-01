// Arabic classes: own teacher and pupils (independent of the French class), never billed, own roll call,
// Arabic subjects marked in the Arabic class only, report cards ranked within it, lockable; French marks untouched.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{ArabicClassesService}=require('../dist/src/arabic/arabic-classes.service');const{ClassesService}=require('../dist/src/classes/classes.service');
const{GradesService}=require('../dist/src/grades/grades.service');const{StudentsService}=require('../dist/src/students/students.service');
const{TimetableService}=require('../dist/src/timetable/timetable.service');const{ArabicClassGroupsService}=require('../dist/src/arabic/arabic-class-groups.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const arabic=new ArabicClassesService(db),classes=new ClassesService(db,{findAll:async()=>[]}),grades=new GradesService(db),students=new StudentsService(db,{studentPhoto:async()=>({})}),timetable=new TimetableService(db),groups=new ArabicClassGroupsService(db);
 const director={userId:'qa-dir-'+tag,username:'qa-dir',roles:['DIRECTEUR'],firstName:'QA',lastName:'Directeur'};
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,users=[],pupils=[],subjects=[];
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-AR-'+tag,startDate:new Date('2044-09-01'),endDate:new Date('2045-07-31'),isCurrent:true}});
  const mk=async(first,roles)=>{const u=await db.user.create({data:{keycloakId:`kc-${first}-${tag}`,email:`${first}-${tag}@sans-email.invalid`,firstName:first,lastName:tag,role:roles[0],roles}});users.push(u);return u;};
  const oustaz=await mk('Oustaz',['ENSEIGNANT']),french=await mk('Francais',['ENSEIGNANT']),clerk=await mk('Clerk',['COMPTABLE']);
  const cp=await db.classroom.create({data:{name:'CP '+tag,level:'CP',academicYearId:year.id,teacherId:french.id}});
  const ce1=await db.classroom.create({data:{name:'CE1 '+tag,level:'CE1',academicYearId:year.id}});
  const add=async(name,room)=>{const p=await db.student.create({data:{matricule:`QA-AR-${name}-${tag}`,firstName:name,lastName:tag,gender:'MALE',dateOfBirth:new Date('2038-01-01')}});pupils.push(p);await db.enrollment.create({data:{studentId:p.id,classroomId:room.id,academicYearId:year.id}});return p;};
  const amadou=await add('Amadou',cp),bineta=await add('Bineta',cp),cheikh=await add('Cheikh',ce1);
  const asOustaz={userId:oustaz.keycloakId,username:'oustaz',roles:['ENSEIGNANT'],email:oustaz.email,firstName:'Oustaz',lastName:tag};
  const asFrench={roles:['ENSEIGNANT'],email:french.email};
  const invoicesBefore=await db.invoice.count();

  // The direction creates the class (teacher must teach) and chooses its pupils, from two French classes.
  await assert.rejects(arabic.create({name:'CI arabe',level:'CI',teacherId:clerk.id},director),/enseignant ou un oustaz/);
  const ci=await arabic.create({name:'CI arabe '+tag,level:'CI',teacherId:oustaz.id},director);
  await assert.rejects(arabic.create({name:'ci ARABE '+tag,level:'CI'},director),/existe déjà/);
  await arabic.setStudents(ci.id,[amadou.id,bineta.id,cheikh.id],director);
  const view=await arabic.get(ci.id,asOustaz);
  assert.deepEqual(view.students.map(s=>[s.firstName,s.frenchClass]),[['Amadou',cp.name],['Bineta',cp.name],['Cheikh',ce1.name]]);
  assert.equal(await db.invoice.count(),invoicesBefore,'an Arabic class is never billed');
  await assert.rejects(arabic.get(ci.id,asFrench),/pas affectée/);
  assert.equal((await arabic.list(asOustaz)).length,1);assert.equal((await arabic.list(asFrench)).length,0);

  // The Arabic teacher sees their Arabic pupils in the pupil list and files, without teaching their French class.
  const seen=(await students.findAll({},asOustaz)).map(s=>s.firstName).sort();
  assert.deepEqual(seen,['Amadou','Bineta','Cheikh']);
  assert.equal((await students.findOne(cheikh.id,asOustaz)).id,cheikh.id);

  // Roll call apart from the French one; a pupil outside the class is refused.
  const sheet=await arabic.saveAttendance(ci.id,{date:'2044-10-05',records:[{studentId:amadou.id,status:'PRESENT'},{studentId:bineta.id,status:'ABSENT'}]},asOustaz);
  assert.deepEqual(sheet.students.map(s=>s.status),['PRESENT','ABSENT',null]);
  const other=await add('Dieynaba',ce1);
  await assert.rejects(arabic.saveAttendance(ci.id,{date:'2044-10-05',records:[{studentId:other.id,status:'PRESENT'}]},asOustaz),/pas dans cette classe d’arabe/);
  assert.equal(await db.attendance.count({where:{studentId:bineta.id}}),0,'the French roll call is untouched');

  // Arabic subjects are marked in the Arabic class only, never in the French class.
  const coran=await classes.createSubject({name:'Coran '+tag,code:`COR-${tag}`,maxScore:20,level:'CI',track:'AR'});subjects.push(coran);
  const lecture=await classes.createSubject({name:'Lecture arabe '+tag,code:`LAR-${tag}`,maxScore:10,track:'AR'});subjects.push(lecture);
  const maths=await classes.createSubject({name:'Maths '+tag,code:`MAT-${tag}`,maxScore:20,level:'CP'});subjects.push(maths);
  assert.deepEqual((await arabic.subjects(ci.id,asOustaz)).map(s=>s.code).sort(),[`COR-${tag}`,`LAR-${tag}`]);
  await assert.rejects(grades.recordBatchGrades({classroomId:cp.id,subjectId:coran.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:[{studentId:amadou.id,score:10}]},{roles:['DIRECTEUR']}),/matière d’arabe/);
  await assert.rejects(arabic.recordMarks(ci.id,{subjectId:maths.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:[]},asOustaz),/matière d’arabe/);
  await assert.rejects(arabic.recordMarks(ci.id,{subjectId:coran.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:[{studentId:amadou.id,score:25}]},asOustaz),/hors du barème/);
  const mark=(subject,list)=>arabic.recordMarks(ci.id,{subjectId:subject.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:list},asOustaz);
  await mark(coran,[{studentId:amadou.id,score:12},{studentId:bineta.id,score:18},{studentId:cheikh.id,score:12}]);
  await mark(lecture,[{studentId:amadou.id,score:6},{studentId:bineta.id,score:9},{studentId:cheikh.id,score:6}]);
  await mark(coran,[{studentId:amadou.id,score:14},{studentId:bineta.id,score:18},{studentId:cheikh.id,score:''}]); // corrected; Cheikh's mark removed
  assert.equal(await db.arabicGrade.count({where:{arabicClassId:ci.id,subjectId:coran.id}}),2);
  await mark(coran,[{studentId:cheikh.id,score:12}]);
  assert.equal(await db.grade.count({where:{studentId:{in:[amadou.id,bineta.id,cheikh.id]}}}),0,'French marks untouched');

  // Report cards ranked within the Arabic class (Bineta 9 / Amadou 6.67 / Cheikh 6 on 10).
  const made=await arabic.generateReportCards(ci.id,'TRIMESTRE_1',director);assert.equal(made.count,3);
  // The direction is told: marks entered by the oustaz, report cards made.
  const{auditEvent}=require('../dist/src/inbox/audit-events');
  const told=await db.businessAudit.findMany({where:{entityId:ci.id,action:{in:['GRADES_RECORDED','REPORT_CARDS_GENERATED']}},orderBy:{createdAt:'asc'}});
  assert.deepEqual(told.map(r=>r.action),['GRADES_RECORDED','GRADES_RECORDED','GRADES_RECORDED','GRADES_RECORDED','REPORT_CARDS_GENERATED']);
  const lastMark=await auditEvent(db,told[0]);assert.deepEqual([lastMark.category,lastMark.title,lastMark.link],['notes','Notes d’arabe saisies','/grades']);
  assert.match(lastMark.body,/Coran \S+ · Composition 1 \(1er trimestre\) : 3 note\(s\) enregistrée\(s\) — par Oustaz/);
  const madeEvent=await auditEvent(db,told[4]);assert.equal(madeEvent.title,'Bulletins d’arabe disponibles');assert.deepEqual(madeEvent.userIds,[oustaz.id],'the class teacher is told');assert.match(madeEvent.body,/3 bulletin\(s\) — par QA Directeur\./);
  const cards=await arabic.reportCards(ci.id,'TRIMESTRE_1',asOustaz);
  assert.deepEqual(cards.map(c=>[c.student.firstName,c.rank]),[['Bineta',1],['Amadou',2],['Cheikh',3]]);
  const card=await arabic.reportCardDetails(ci.id,bineta.id,'TRIMESTRE_1',asOustaz);
  assert.equal(card.classroom.name,ci.name);assert.equal(card.overallAverage,9);assert.equal(card.subjectBreakdown.length,2);
  // School settings: rank printed up to the chosen rank (5 by default), Arabic subjects in the chosen order.
  assert.equal(card.rankShown,true);
  const savedSettings=await db.appSetting.findMany({where:{key:{in:['reportCards.rankShownUpTo','reportCards.arabicOrder','reportCards.arabicShowFrench']}}});
  try{
    const{saveSchoolSettings}=require('../dist/src/settings/school-settings');
    await saveSchoolSettings(db,{rankShownUpTo:2,arabicOrder:'Lecture arabe\nCoran / القرآن'},'QA');
    assert.equal((await arabic.reportCardDetails(ci.id,cheikh.id,'TRIMESTRE_1',asOustaz)).rankShown,false,'3rd: rank hidden when shown up to 2');
    assert.equal((await arabic.reportCardDetails(ci.id,amadou.id,'TRIMESTRE_1',asOustaz)).rankShown,true);
    assert.deepEqual((await arabic.subjects(ci.id,asOustaz)).map(s=>s.code),[`LAR-${tag}`,`COR-${tag}`],'subjects in the chosen order');
    assert.deepEqual((await arabic.reportCardDetails(ci.id,bineta.id,'TRIMESTRE_1',asOustaz)).subjectBreakdown.map(l=>l.subjectName),['Lecture arabe '+tag,'Coran '+tag]);
    await saveSchoolSettings(db,{arabicOrder:'Coran\nLecture'},'QA');
    assert.deepEqual((await arabic.reportCardDetails(ci.id,bineta.id,'TRIMESTRE_1',asOustaz)).subjectBreakdown.map(l=>l.subjectName),['Coran '+tag,'Lecture arabe '+tag]);
    await assert.rejects(saveSchoolSettings(db,{rankShownUpTo:-1},'QA'),/Rang affiché/);
    // French names next to the Arabic ones: off by default, then the name chosen for the subject.
    assert.ok((await arabic.reportCardDetails(ci.id,bineta.id,'TRIMESTRE_1',asOustaz)).subjectBreakdown.every(l=>l.subjectNameFr===null),'off by default');
    await classes.updateSubject(coran.id,{nameFr:'Saint Coran'});
    await saveSchoolSettings(db,{arabicShowFrench:true},'QA');
    const withFrench=await arabic.reportCardDetails(ci.id,bineta.id,'TRIMESTRE_1',asOustaz);
    assert.deepEqual(withFrench.subjectBreakdown.map(l=>l.subjectNameFr),['Saint Coran',null],'chosen name; a Latin name has no translation');
  }finally{
    await db.appSetting.deleteMany({where:{key:{in:['reportCards.rankShownUpTo','reportCards.arabicOrder','reportCards.arabicShowFrench']}}});
    for(const row of savedSettings)await db.appSetting.create({data:{key:row.key,value:row.value,updatedByName:row.updatedByName}});
  }

  // The direction locks the term: no more marks until unlocked.
  await arabic.setLock(ci.id,'TRIMESTRE_1',true,director);
  await assert.rejects(mark(coran,[{studentId:amadou.id,score:15}]),/verrouillées/);
  assert.equal((await arabic.lockState(ci.id,'TRIMESTRE_1',asOustaz)).locked,true);
  await arabic.setLock(ci.id,'TRIMESTRE_1',false,director);await mark(coran,[{studentId:amadou.id,score:15}]);

  // Groups: girls with one teacher, boys with the class's teacher. The girls' teacher sees, calls, marks and
  // lists only her group; report cards are ranked within each group; a newcomer joins the group of their sex.
  const oustaza=await mk('Oustaza',['OUSTAZ']);
  const asOustaza={userId:oustaza.keycloakId,username:'oustaza',roles:['OUSTAZ'],email:oustaza.email,firstName:'Oustaza',lastName:tag};
  await db.student.update({where:{id:bineta.id},data:{gender:'FEMALE'}});
  await assert.rejects(arabic.get(ci.id,asOustaza),/pas affectée/);
  const split=await groups.splitByGender(ci.id,director);
  const girls=split.groups.find(g=>g.gender==='FEMALE'),boys=split.groups.find(g=>g.gender==='MALE');
  assert.deepEqual([girls.count,boys.count],[1,2]);
  await assert.rejects(groups.save(ci.id,{groups:[{id:girls.id,name:'Filles',gender:'FEMALE',teacherId:clerk.id}]},director),/Enseignant introuvable/);
  await groups.save(ci.id,{groups:[{id:girls.id,name:'Filles',gender:'FEMALE',teacherId:oustaza.id},{id:boys.id,name:'Garçons',gender:'MALE',teacherId:oustaz.id}]},director);
  assert.equal((await arabic.list(asOustaza)).length,1);
  const girlsView=await arabic.get(ci.id,asOustaza);
  assert.deepEqual([girlsView.groupOnly,girlsView.students.map(s=>s.firstName)],[true,['Bineta']]);
  assert.equal((await arabic.get(ci.id,asOustaz)).students.length,3,'the class teacher still sees the whole class');
  await assert.rejects(arabic.saveAttendance(ci.id,{date:'2044-10-06',records:[{studentId:amadou.id,status:'PRESENT'}]},asOustaza),/votre groupe/);
  await arabic.saveAttendance(ci.id,{date:'2044-10-06',records:[{studentId:bineta.id,status:'LATE'}]},asOustaza);
  await assert.rejects(arabic.recordMarks(ci.id,{subjectId:coran.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:[{studentId:amadou.id,score:1}]},asOustaza),/votre groupe/);
  await arabic.recordMarks(ci.id,{subjectId:coran.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:[{studentId:bineta.id,score:18}]},asOustaza);
  const girlsSheet=await arabic.markSheet(ci.id,{subjectId:coran.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1'},asOustaza);
  assert.deepEqual(girlsSheet.marks.map(m=>m.studentId),[bineta.id]);
  assert.deepEqual((await students.findAll({},asOustaza)).map(s=>s.firstName),['Bineta']);
  await arabic.generateReportCards(ci.id,'TRIMESTRE_1',director);
  const ranked=await arabic.reportCards(ci.id,'TRIMESTRE_1',asOustaz);
  assert.deepEqual(ranked.map(c=>[c.student.firstName,c.rank]).sort(),[['Amadou',1],['Bineta',1],['Cheikh',2]],'ranked within each group');
  assert.deepEqual((await arabic.reportCards(ci.id,'TRIMESTRE_1',asOustaza)).map(c=>c.student.firstName),['Bineta']);
  await assert.rejects(arabic.reportCardDetails(ci.id,amadou.id,'TRIMESTRE_1',asOustaza),/votre groupe/);
  const newcomer=await add('Elhadji',ce1);
  await arabic.setStudents(ci.id,[amadou.id,bineta.id,cheikh.id,newcomer.id],director);
  assert.equal((await db.student.findUnique({where:{id:newcomer.id}})).arabicGroupId,boys.id,'a newcomer joins the group of his sex');
  await groups.assign(ci.id,{enrollmentIds:[newcomer.id],groupId:null},director);
  assert.equal((await db.student.findUnique({where:{id:newcomer.id}})).arabicGroupId,null);
  await arabic.setStudents(ci.id,[amadou.id,bineta.id,cheikh.id],director);

  // The Arabic class has a timetable; its teacher cannot be in a French class at the same time.
  await timetable.createSlot({classKind:'AR',classId:ci.id,weekday:2,start:'15:00',end:'16:00',subject:'Coran',teacherId:oustaz.id},director);
  await assert.rejects(timetable.createSlot({classKind:'FR',classId:cp.id,weekday:2,start:'15:30',end:'16:30',subject:'Arabe',teacherId:oustaz.id},director),/a déjà cours le mardi de 15:00 à 16:00 \(CI arabe/);
  assert.equal((await timetable.teacherTimetable(oustaz.id)).slots[0].classKind,'AR');

  // A class with marks cannot be deleted; a pupil leaving the class keeps nothing in it next time.
  await assert.rejects(arabic.remove(ci.id,director),/déjà des notes/);
  const empty=await arabic.create({name:'CP arabe '+tag,level:'CP'},director);await arabic.setStudents(empty.id,[cheikh.id],director);
  const moved=await db.student.findUnique({where:{id:cheikh.id}});
  assert.deepEqual([moved.arabicClassId,moved.arabicGroupId],[empty.id,null],'joining a class leaves the former one and its group');
  await arabic.remove(empty.id,director);assert.equal((await db.student.findUnique({where:{id:cheikh.id}})).arabicClassId,null);
  // An oustaz (role OUSTAZ only), other teacher of a French class, marks that class from the grades page, and only it.
  const oustazFr=await mk('OustazFr',['OUSTAZ']);
  await classes.update(cp.id,{coTeacherIds:[oustazFr.id]});
  const asOustazFr={userId:oustazFr.keycloakId,username:'oustazfr',roles:['OUSTAZ'],email:oustazFr.email,firstName:'Oustaz',lastName:'Fr'};
  assert.deepEqual((await classes.findAll(asOustazFr)).map(c=>c.id),[cp.id]);
  await grades.recordBatchGrades({classroomId:cp.id,subjectId:maths.id,term:'TRIMESTRE_2',examType:'DEVOIR_1',grades:[{studentId:amadou.id,score:12}]},asOustazFr);
  await assert.rejects(grades.recordBatchGrades({classroomId:ce1.id,subjectId:maths.id,term:'TRIMESTRE_2',examType:'DEVOIR_1',grades:[{studentId:cheikh.id,score:12}]},asOustazFr),/pas affectée/);
  await db.grade.deleteMany({where:{studentId:amadou.id}});
  console.log('PASS: Arabic classes — own teacher and pupils, never billed, own roll call, Arabic marks apart, ranked report cards, lock, girls / boys groups, timetable');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}}).catch(e=>console.error(e));
  for(const p of pupils)await db.student.delete({where:{id:p.id}}).catch(()=>{});
  for(const s of subjects)await db.subject.delete({where:{id:s.id}}).catch(()=>{});
  for(const u of users)await db.user.delete({where:{id:u.id}}).catch(()=>{});
  await db.gradeLock.deleteMany({where:{key:{startsWith:'AR:'},academicYearId:year?.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:{in:[director.userId,`kc-Oustaz-${tag}`,`kc-Oustaza-${tag}`,`kc-OustazFr-${tag}`]}}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
