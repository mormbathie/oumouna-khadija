import { pupilsTaughtBy, seesFamilies, taughtBy, teacherEmails, teaches } from '../auth/teacher-scope';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { banner, schoolLogo } from '../data-transfer/export-design';

// Columns the user can choose for a class list (order = display order).
export const CLASS_LIST_COLUMNS = [
  { key: 'index', label: 'N°', width: 6 },
  { key: 'matricule', label: 'Matricule', width: 16 },
  { key: 'schoolMatricule', label: 'Matricule école', width: 16 },
  { key: 'lastName', label: 'Nom', width: 20 },
  { key: 'firstName', label: 'Prénom(s)', width: 24 },
  { key: 'dateOfBirth', label: 'Date de naissance', width: 16 },
  { key: 'placeOfBirth', label: 'Lieu de naissance', width: 20 },
  { key: 'gender', label: 'Sexe', width: 8 },
  { key: 'classroom', label: 'Classe', width: 18 },
  { key: 'regime', label: 'Régime', width: 11 },
  { key: 'registrationKind', label: 'Inscription', width: 14 },
  { key: 'schoolEntryDate', label: 'Entrée à l’école', width: 16 },
  { key: 'quranCircle', label: 'Halkha', width: 26 },
  { key: 'parentName', label: 'Parent / tuteur', width: 24 },
  { key: 'parentPhone', label: 'Téléphone parent', width: 18 },
  { key: 'signature', label: 'Émargement', width: 18 },
] as const;
export const DEFAULT_COLUMNS = ['index', 'matricule', 'lastName', 'firstName', 'dateOfBirth'];
const COLUMN_KEYS = new Set<string>(CLASS_LIST_COLUMNS.map(column => column.key));
// Families' names and phone numbers are for the administration, not for teachers.
const FAMILY_COLUMNS = new Set(['parentName', 'parentPhone']);
const teacherOnly = (requester: any) => { const roles: string[] = requester?.roles || []; return roles.includes('ENSEIGNANT') && !seesFamilies(roles); };
const SORTS = ['lastName', 'firstName', 'matricule', 'dateOfBirth'] as const;

type Query = { classId?: string; sort?: string; gender?: string; regime?: string; columns?: string };
const day = (value?: Date | null) => value ? `${String(value.getUTCDate()).padStart(2, '0')}/${String(value.getUTCMonth() + 1).padStart(2, '0')}/${value.getUTCFullYear()}` : '';

@Injectable()
export class ClassListsService {
  constructor(private readonly prisma: PrismaService) {}

  columns(requester?: any) { return { columns: CLASS_LIST_COLUMNS.filter(column => !FAMILY_COLUMNS.has(column.key) || !teacherOnly(requester)), defaults: DEFAULT_COLUMNS }; }

  /** Current-year classes with their active pupils, filtered and sorted; teachers only see their classes. */
  async lists(query: Query, requester: any) {
    const sort = (SORTS as readonly string[]).includes(String(query.sort)) ? String(query.sort) : 'lastName';
    if (query.gender && !['MALE', 'FEMALE'].includes(query.gender)) throw new BadRequestException('Filtre sexe invalide.');
    if (query.regime && !['BOARDER', 'DAY'].includes(query.regime)) throw new BadRequestException('Filtre régime invalide.');
    const roles: string[] = requester?.roles || [];
    const forTeacher = teacherOnly(requester);
    const classWhere: Prisma.ClassroomWhereInput = { academicYear: { isCurrent: true } };
    if (query.classId) classWhere.id = String(query.classId);
    if (forTeacher) {
      if (!requester?.email) throw new ForbiddenException('Aucune classe ne vous est affectée.');
      Object.assign(classWhere, taughtBy(requester.email));
    }
    const studentWhere: Prisma.StudentWhereInput = { status: 'ACTIVE', departure: { is: null } };
    if (query.gender) studentWhere.gender = query.gender as any;
    if (query.regime) studentWhere.isBoarder = query.regime === 'BOARDER';
    const classrooms = await this.prisma.classroom.findMany({
      where: classWhere, orderBy: [{ level: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, level: true, academicYear: { select: { name: true } }, teacher: { select: { firstName: true, lastName: true } },
        enrollments: { where: { status: 'REGISTERED', student: studentWhere, ...(forTeacher ? pupilsTaughtBy(requester.email) : {}) }, select: { registrationKind: true, classGroup: { select: { name: true } }, student: { select: {
          id: true, matricule: true, schoolMatricule: true, firstName: true, lastName: true, dateOfBirth: true, placeOfBirth: true, gender: true,
          isBoarder: true, schoolEntryDate: true, quranCircle: true, parent: { select: { firstName: true, lastName: true, phone: true } },
        } } } } },
    });
    if (query.classId && !classrooms.length) throw new BadRequestException('Classe introuvable ou non accessible.');
    const compare = (a: any, b: any) => sort === 'dateOfBirth' ? a.dateOfBirth.getTime() - b.dateOfBirth.getTime()
      : String(a[sort] || '').localeCompare(String(b[sort] || ''), 'fr', { sensitivity: 'base' }) || String(a.firstName).localeCompare(String(b.firstName), 'fr', { sensitivity: 'base' });
    return classrooms.map(classroom => {
      const students = classroom.enrollments.map(({ student, registrationKind, classGroup }: any) => ({ ...student, registrationKind, groupName: classGroup?.name as string | undefined })).sort(compare);
      return { id: classroom.id, name: classroom.name, level: classroom.level, academicYear: classroom.academicYear.name,
        teacher: classroom.teacher ? `${classroom.teacher.firstName} ${classroom.teacher.lastName}`.trim() : null,
        boys: students.filter(student => student.gender === 'MALE').length, girls: students.filter(student => student.gender === 'FEMALE').length,
        students: students.map((student, index) => ({
          index: index + 1, id: student.id, matricule: student.matricule, schoolMatricule: student.schoolMatricule || '', lastName: student.lastName, firstName: student.firstName,
          dateOfBirth: day(student.dateOfBirth), placeOfBirth: student.placeOfBirth || '', gender: student.gender === 'FEMALE' ? 'F' : 'M', classroom: student.groupName ? `${classroom.name} — ${student.groupName}` : classroom.name,
          regime: student.isBoarder ? 'Interne' : 'Externe', registrationKind: student.registrationKind === 'RENEWAL' ? 'Réinscription' : 'Nouvelle',
          schoolEntryDate: day(student.schoolEntryDate), quranCircle: student.quranCircle || '',
          // Families' names and phone numbers stay with the administration: blank on a teacher's list.
          parentName: !forTeacher && student.parent ? `${student.parent.firstName} ${student.parent.lastName}`.trim() : '', parentPhone: forTeacher ? '' : student.parent?.phone || '', signature: '',
        })) };
    });
  }

  /** Branded workbook: one sheet per class, chosen columns, totals and print settings. */
  async workbook(query: Query, requester: any) {
    const keys = String(query.columns || DEFAULT_COLUMNS.join(',')).split(',').map(key => key.trim()).filter(key => COLUMN_KEYS.has(key) && !(FAMILY_COLUMNS.has(key) && teacherOnly(requester)));
    if (!keys.length) throw new BadRequestException('Choisissez au moins une colonne.');
    const columns = CLASS_LIST_COLUMNS.filter(column => keys.includes(column.key));
    const lists = await this.lists(query, requester);
    if (!lists.length) throw new BadRequestException('Aucune classe à exporter.');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Institut Oumouna Khadija'; wb.title = 'Listes nominatives'; wb.created = new Date();
    const logo = schoolLogo(wb);
    const edited = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Dakar', dateStyle: 'long' }).format(new Date());
    const used = new Set<string>();
    for (const list of lists) {
      let sheetName = list.name.replace(/[\\/*?:[\]]/g, ' ').slice(0, 28) || 'Classe';
      while (used.has(sheetName)) sheetName = sheetName.slice(0, 26) + ' ' + used.size;
      used.add(sheetName);
      const sheet = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
      const end = Math.max(columns.length, 4);
      banner(sheet, end, `LISTE NOMINATIVE — ${list.name.toUpperCase()}`,
        `Année scolaire ${list.academicYear} · ${list.students.length} élève(s) : ${list.boys} garçon(s), ${list.girls} fille(s)${list.teacher ? ` · Enseignant : ${list.teacher}` : ''} · Éditée le ${edited}`, logo);
      sheet.columns = columns.map(column => ({ key: column.key, width: column.width }));
      const header = sheet.getRow(6);
      columns.forEach((column, index) => {
        const cell = header.getCell(index + 1);
        cell.value = column.label;
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      });
      header.height = 24;
      list.students.forEach((student: any, rowIndex) => {
        const row = sheet.getRow(7 + rowIndex);
        columns.forEach((column, index) => {
          const cell = row.getCell(index + 1);
          cell.value = student[column.key];
          cell.font = { name: 'Calibri', size: 11 };
          cell.alignment = { vertical: 'middle', horizontal: ['index', 'gender', 'dateOfBirth', 'schoolEntryDate'].includes(column.key) ? 'center' : 'left' };
          cell.border = { top: { style: 'thin', color: { argb: 'FFDCE8E1' } }, bottom: { style: 'thin', color: { argb: 'FFDCE8E1' } }, left: { style: 'thin', color: { argb: 'FFDCE8E1' } }, right: { style: 'thin', color: { argb: 'FFDCE8E1' } } };
          if (rowIndex % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F8F5' } };
        });
        row.height = 20;
      });
      const total = sheet.getRow(7 + list.students.length);
      total.getCell(1).value = `Total : ${list.students.length} élève(s) — ${list.boys} garçon(s), ${list.girls} fille(s)`;
      total.getCell(1).font = { name: 'Calibri', size: 11, bold: true };
      if (columns.length > 1) sheet.mergeCells(total.number, 1, total.number, columns.length);
      if (list.students.length) sheet.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + list.students.length, column: columns.length } };
      sheet.pageSetup = { ...sheet.pageSetup, orientation: columns.length > 6 ? 'landscape' : 'portrait', printTitlesRow: '6:6' };
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
