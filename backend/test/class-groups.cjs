// A class shared by two teachers: the girls with one, the boys with the other. Each teacher sees, calls the roll,
// marks and ranks only their own group; the direction sees the whole class; new pupils join the group of their sex.
const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{PrismaClient}=require('@prisma/client');
const{ClassesService}=require('../dist/src/classes/classes.service');const{ClassGroupsService}=require('../dist/src/classes/class-groups.service');const{GradesService}=require('../dist/src/grades/grades.service');
const{StudentsService}=require('../dist/src/students/students.service');const{ClassListsService}=require('../dist/src/class-lists/class-lists.service');const{AttendanceService}=require('../dist/src/attendance/attendance.service');
(async()=>{
 if(!process.env.DATABASE_URL?.includes('_test'))throw Error('Isolated test DB required');
 const db=new PrismaClient(),tag=randomUUID().slice(0,8).toUpperCase();
 const classes=new ClassesService(db,{findAll:async()=>[]}),groups=new ClassGroupsService(db),grades=new GradesService(db),lists=new ClassListsService(db);
 const students=new StudentsService(db,{studentPhoto:async()=>({})}),attendance=new AttendanceService(db);
 const director={userId:'qa-dir-'+tag,username:'qa-dir',roles:['DIRECTEUR'],firstName:'QA',lastName:'Directeur'};
 const active=await db.academicYear.findMany({where:{isCurrent:true},select:{id:true}});let year,room,ami,aicha,other,pupils=[],subject;
 try{
  await db.academicYear.updateMany({where:{isCurrent:true},data:{isCurrent:false}});
  year=await db.academicYear.create({data:{name:'QA-GRP-'+tag,startDate:new Date('2044-09-01'),endDate:new Date('2045-07-31'),isCurrent:true}});
  ami=await db.user.create({data:{email:`ami-${tag}@sans-email.invalid`,firstName:'Ndeye Ami',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  aicha=await db.user.create({data:{email:`aicha-${tag}@sans-email.invalid`,firstName:'Aicha',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  other=await db.user.create({data:{email:`other-${tag}@sans-email.invalid`,firstName:'Autre',lastName:tag,role:'ENSEIGNANT',roles:['ENSEIGNANT']}});
  room=await db.classroom.create({data:{name:'CE1 '+tag,level:'CE1',academicYearId:year.id,teacherId:ami.id}});
  await db.classroomTeacher.create({data:{classroomId:room.id,userId:aicha.id}});
  const add=async(name,gender)=>{const p=await db.student.create({data:{matricule:`QA-GRP-${name}-${tag}`,firstName:name,lastName:tag,gender,dateOfBirth:new Date('2040-01-01')}});pupils.push(p);await db.enrollment.create({data:{studentId:p.id,classroomId:room.id,academicYearId:year.id}});return p;};
  const awa=await add('Awa','FEMALE'),binta=await add('Binta','FEMALE'),modou=await add('Modou','MALE'),ousmane=await add('Ousmane','MALE');
  const asAmi={roles:['ENSEIGNANT'],email:ami.email},asAicha={roles:['ENSEIGNANT'],email:aicha.email.toUpperCase()};
  const names=rows=>rows.map(p=>p.firstName).sort();

  // Before any group, both teachers of the class see the whole class.
  assert.deepEqual(names(await students.findAll({},asAicha)),['Awa','Binta','Modou','Ousmane']);

  // Split by sex, then each group gets its teacher; a teacher outside the class is refused.
  let view=await groups.splitByGender(room.id,director);
  assert.deepEqual(view.groups.map(g=>[g.name,g.gender,g.count]),[['Filles','FEMALE',2],['Garçons','MALE',2]]);
  const girls=view.groups.find(g=>g.gender==='FEMALE'),boys=view.groups.find(g=>g.gender==='MALE');
  await assert.rejects(groups.save(room.id,{groups:[{id:girls.id,name:'Filles',gender:'FEMALE',teacherId:other.id}]},director),/enseigner dans la classe/);
  await assert.rejects(groups.save(room.id,{groups:[{id:girls.id,name:'A',gender:'FEMALE'},{id:boys.id,name:'a',gender:'MALE'}]},director),/même nom/);
  view=await groups.save(room.id,{groups:[{id:girls.id,name:'Filles',gender:'FEMALE',teacherId:aicha.id},{id:boys.id,name:'Garçons',gender:'MALE',teacherId:ami.id}]},director);
  assert.deepEqual(view.groups.map(g=>[g.name,g.teacherName,g.count]),[['Filles',`Aicha ${tag}`,2],['Garçons',`Ndeye Ami ${tag}`,2]]);

  // Each teacher sees only their group: pupil list, pupil file, class list, roll call, class count.
  assert.deepEqual(names(await students.findAll({},asAicha)),['Awa','Binta']);
  assert.deepEqual(names(await students.findAll({classId:room.id},asAmi)),['Modou','Ousmane']);
  assert.deepEqual(names(await students.findAll({classId:room.id},{roles:['DIRECTEUR']})),['Awa','Binta','Modou','Ousmane'],'the direction sees the whole class');
  assert.equal((await students.findOne(awa.id,asAicha)).id,awa.id);await assert.rejects(students.findOne(modou.id,asAicha));
  const list=(await lists.lists({},asAicha))[0];assert.deepEqual(list.students.map(p=>[p.firstName,p.classroom]),[['Awa',`CE1 ${tag} — Filles`],['Binta',`CE1 ${tag} — Filles`]]);
  assert.equal((await lists.lists({},{roles:['DIRECTEUR']})).find(l=>l.id===room.id).students.length,4);
  const sheet=await attendance.getClassAttendanceSheet(room.id,'2044-10-03',asAmi);
  assert.deepEqual(sheet.students.map(s=>s.firstName||s.student?.firstName).sort(),['Modou','Ousmane']);
  await assert.rejects(attendance.saveClassAttendanceSheet({classroomId:room.id,date:'2044-10-03',records:[{studentId:awa.id,status:'PRESENT'}]},asAmi),/pas inscrit/);
  assert.equal((await classes.findAll(asAicha))[0]._count.enrollments,2);

  // Marks: a teacher marks only their group; report cards are ranked within each group.
  subject=await classes.createSubject({name:'Langage '+tag,code:`LG-${tag}`,maxScore:10,level:'CE1'});
  const save=(who,marks)=>grades.recordBatchGrades({classroomId:room.id,subjectId:subject.id,term:'TRIMESTRE_1',examType:'COMPOSITION_1',grades:marks},who);
  await assert.rejects(save(asAicha,[{studentId:modou.id,score:5}]),/votre groupe/);
  await save(asAicha,[{studentId:awa.id,score:6},{studentId:binta.id,score:8}]);
  await save(asAmi,[{studentId:modou.id,score:9},{studentId:ousmane.id,score:4}]);
  await grades.generateClassReportCards(room.id,'TRIMESTRE_1',year.id);
  const cards=await db.reportCard.findMany({where:{classroomId:room.id,term:'TRIMESTRE_1'},include:{student:true}});
  const rankOf=Object.fromEntries(cards.map(c=>[c.student.firstName,[c.rank,c.classAverage]]));
  assert.deepEqual(rankOf,{Binta:[1,7],Awa:[2,7],Modou:[1,6.5],Ousmane:[2,6.5]});
  assert.deepEqual(names((await grades.getClassReportCards(room.id,'TRIMESTRE_1',year.id,asAmi)).map(c=>c.student)),['Modou','Ousmane']);
  await assert.rejects(grades.getReportCardDetails(awa.id,room.id,'TRIMESTRE_1',year.id,asAmi),/votre groupe/);

  // A new girl enrolled in the class joins the girls' group by herself; moved by hand, she changes teacher.
  const fatou=await db.student.create({data:{matricule:`QA-GRP-Fatou-${tag}`,firstName:'Fatou',lastName:tag,gender:'FEMALE',dateOfBirth:new Date('2022-02-01')}});pupils.push(fatou);
  await students.enroll({studentId:fatou.id,classroomId:room.id,academicYearId:year.id},director);
  assert.equal((await db.enrollment.findFirst({where:{studentId:fatou.id}})).classGroupId,girls.id);
  const enrollment=(await db.enrollment.findFirst({where:{studentId:fatou.id}})).id;
  await groups.assign(room.id,{enrollmentIds:[enrollment],groupId:boys.id},director);
  assert.ok(names(await students.findAll({},asAmi)).includes('Fatou'));assert.ok(!names(await students.findAll({},asAicha)).includes('Fatou'));

  // Removing the groups gives the whole class back to both teachers.
  await groups.save(room.id,{groups:[]},director);
  assert.equal((await students.findAll({},asAicha)).length,5);assert.equal(await db.enrollment.count({where:{classroomId:room.id,classGroupId:{not:null}}}),0);
  console.log('PASS: class groups — each teacher sees, calls, marks and ranks only their group; new pupils join the group of their sex; the direction sees all');
 }finally{
  if(year)await db.academicYear.delete({where:{id:year.id}});
  for(const p of pupils)await db.student.delete({where:{id:p.id}}).catch(()=>{});
  if(subject)await db.subject.delete({where:{id:subject.id}}).catch(()=>{});
  for(const u of [ami,aicha,other].filter(Boolean))await db.user.delete({where:{id:u.id}}).catch(()=>{});
  await db.businessAudit.deleteMany({where:{actorId:director.userId}});
  if(active.length)await db.academicYear.updateMany({where:{id:{in:active.map(a=>a.id)}},data:{isCurrent:true}});
  await db.$disconnect();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
