import { BadRequestException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';

/** Levels PLANETE 3 accepts for the elementary cycle (its « Liste des valeurs valides »). No TPS, no Tahfiz. */
export const PLANETE_LEVELS = ['PS', 'MS', 'GS', 'CI', 'CP', 'CE1', 'CE2', 'CM1', 'CM2'] as const;
const SCHOOL_KEY = 'planete.school';
const TEMPLATE_KEY = 'planete.template';

/** Lower case, no accents, single spaces: to recognise the template's headings whatever their spelling. */
export const plain = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** The PLANETE level of one of our classes, or null when PLANETE has none (TPS, Tahfiz…). */
export function planeteLevel(classroom: { level?: string | null; name?: string | null }) {
  const level = String(classroom.level || '').toUpperCase().replace(/\s+/g, '');
  if ((PLANETE_LEVELS as readonly string[]).includes(level)) return level;
  const name = String(classroom.name || '').toUpperCase();
  return PLANETE_LEVELS.find(candidate => new RegExp(`^${candidate}(\\b|\\s|$)`).test(name)) || null;
}

/** Completed years on a given day. */
export function ageOn(birth: Date, day: Date) {
  let age = day.getUTCFullYear() - birth.getUTCFullYear();
  if (day.getUTCMonth() < birth.getUTCMonth() || (day.getUTCMonth() === birth.getUTCMonth() && day.getUTCDate() < birth.getUTCDate())) age--;
  return age;
}

export type PlanetePupil = { firstName: string; lastName: string; dateOfBirth: Date; placeOfBirth: string | null; gender: 'MALE' | 'FEMALE'; birthCertificate: boolean; repeating: boolean };
type Column = 'firstName' | 'lastName' | 'dateOfBirth' | 'placeOfBirth' | 'age' | 'sex' | 'certificate' | 'level' | 'status' | 'nationality';

/** Which of our values goes under a heading of the template. */
function columnFor(heading: string): Column | null {
  const h = plain(heading);
  if (h.startsWith('prenom')) return 'firstName';
  if (h.startsWith('nom') && !h.startsWith('nom ecole')) return 'lastName';
  if (h.startsWith('date de naissance')) return 'dateOfBirth';
  if (h.startsWith('lieu de naissance')) return 'placeOfBirth';
  if (h === 'age' || h.startsWith('age ')) return 'age';
  if (h.startsWith('sexe')) return 'sex';
  if (h.startsWith('existance extrait') || h.startsWith('existence extrait') || h.startsWith('extrait')) return 'certificate';
  if (h.startsWith('niveau')) return 'level';
  if (h.startsWith('statut')) return 'status';
  if (h.startsWith('nationalit')) return 'nationality';
  return null;
}

const text = (cell: ExcelJS.Cell) => {
  const value: any = cell.value;
  if (value && typeof value === 'object' && Array.isArray(value.richText)) return value.richText.map((part: any) => part.text).join('');
  if (value && typeof value === 'object' && 'result' in value) return String(value.result ?? '');
  return value == null ? '' : String(value);
};

/** Where the pupils go: the « Données » sheet, its heading row (Prénom(s), Nom…) and the column of each value. */
export function locateTable(workbook: ExcelJS.Workbook) {
  const sheet = workbook.worksheets.find(ws => plain(ws.name).startsWith('donnee')) || workbook.worksheets[0];
  if (!sheet) return null;
  for (let row = 1; row <= Math.min(sheet.rowCount, 40); row++) {
    const columns = new Map<Column, number>();
    sheet.getRow(row).eachCell((cell, col) => { const key = columnFor(text(cell)); if (key && !columns.has(key)) columns.set(key, col); });
    if (columns.has('firstName') && columns.has('lastName')) return { sheet, headerRow: row, columns };
  }
  return null;
}

/**
 * The code a value list gives to a label (« H » for Homme, « 60 » for Passant…): the cell left of the label
 * in the « Liste des valeurs valides » sheet when it is filled, otherwise the fallback.
 */
function codeFor(workbook: ExcelJS.Workbook, labels: string[], fallback: string) {
  const sheet = workbook.worksheets.find(ws => plain(ws.name).includes('valeur'));
  if (!sheet) return fallback;
  let found = fallback;
  sheet.eachRow(row => row.eachCell((cell, col) => {
    if (found !== fallback || !labels.includes(plain(text(cell)))) return;
    const left = col > 1 ? text(row.getCell(col - 1)).trim() : '';
    if (left && left.length <= 6) found = left;
  }));
  return found;
}

/** The empty model reproduced from the PLANETE guide, used until the real « Template XLS » is deposited. */
export async function guideTemplate() {
  const workbook = new ExcelJS.Workbook();
  const data = workbook.addWorksheet('Données');
  data.getCell('E1').value = 'Liste des élèves';
  data.getCell('E1').font = { bold: true, size: 14 };
  data.getCell('A3').value = 'Code école';
  data.getCell('A4').value = 'Nom école';
  data.getCell('A6').value = 'Informations Obligatoires';
  const headings = ['Prenom(s)', 'Nom', 'Date de Naissance ( aaaa-mm-jj )', 'Lieu de Naissance', 'Age', 'Sexe', 'Existance extrait (Oui, Non)', 'Niveau', 'Statut'];
  headings.forEach((heading, index) => {
    const cell = data.getRow(7).getCell(index + 1);
    cell.value = heading; cell.font = { bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4A6A6' } };
    data.getColumn(index + 1).width = [22, 18, 20, 20, 8, 8, 18, 10, 12][index];
  });
  const values = workbook.addWorksheet('Liste des valeurs Valide');
  values.addRows([['Sexe'], ['H', 'Homme'], ['F', 'Femme'], [], ['Existence extrait'], ['Oui'], ['Non'], [], ['Statut'], ['', 'Passant'], ['', 'Redoublant'], [], ['Niveau'], ...PLANETE_LEVELS.map(level => [level])]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Fills a copy of the template with one class; the template's structure, lists and formulas stay as they are. */
export async function fillTemplate(template: Buffer, school: { code: string; name: string }, level: string, pupils: PlanetePupil[], today = new Date()) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(template as any);
  const table = locateTable(workbook);
  if (!table) throw new BadRequestException('Le modèle ne contient pas la ligne d’en-têtes « Prénom(s) / Nom ».');
  const { sheet, headerRow, columns } = table;
  // School code and name, when the model asks for them above the table (elementary model).
  for (let row = 1; row < headerRow; row++) sheet.getRow(row).eachCell((cell, col) => {
    const label = plain(text(cell));
    if (label.startsWith('code ecole') && school.code) sheet.getRow(row).getCell(col + 1).value = school.code;
    if (label.startsWith('nom ecole') && school.name) sheet.getRow(row).getCell(col + 1).value = school.name;
  });
  const male = codeFor(workbook, ['homme', 'masculin', 'garcon'], 'H'), female = codeFor(workbook, ['femme', 'feminin', 'fille'], 'F');
  const passing = codeFor(workbook, ['passant'], 'Passant'), repeating = codeFor(workbook, ['redoublant'], 'Redoublant');
  const nationality = codeFor(workbook, ['senegal', 'senegalaise'], 'SN');
  pupils.forEach((pupil, index) => {
    const row = sheet.getRow(headerRow + 1 + index);
    const put = (key: Column, value: string | number) => {
      const col = columns.get(key);
      if (!col) return;
      const cell = row.getCell(col);
      if (cell.formula) return; // a formula of the model (the age…) computes itself
      cell.value = value;
    };
    put('firstName', pupil.firstName.trim());
    put('lastName', pupil.lastName.trim());
    put('dateOfBirth', pupil.dateOfBirth.toISOString().slice(0, 10));
    put('placeOfBirth', (pupil.placeOfBirth || '').trim());
    put('age', ageOn(pupil.dateOfBirth, today));
    put('sex', pupil.gender === 'FEMALE' ? female : male);
    put('certificate', pupil.birthCertificate ? 'Oui' : 'Non');
    put('level', level);
    put('status', pupil.repeating ? repeating : passing);
    put('nationality', nationality);
    row.commit();
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const fileName = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'classe';

@Injectable()
export class PlaneteService {
  constructor(private readonly prisma: PrismaService) {}

  private async school() {
    const row = await this.prisma.appSetting.findUnique({ where: { key: SCHOOL_KEY } });
    try { const value = row ? JSON.parse(row.value) : {}; return { code: String(value.code || ''), name: String(value.name || '') }; }
    catch { return { code: '', name: '' }; }
  }

  private async template() {
    const row = await this.prisma.appSetting.findUnique({ where: { key: TEMPLATE_KEY } });
    if (!row) return null;
    try { const value = JSON.parse(row.value); return { name: String(value.name), uploadedAt: String(value.uploadedAt), uploadedBy: String(value.uploadedBy || ''), data: Buffer.from(value.data, 'base64') }; }
    catch { return null; }
  }

  async saveSchool(input: { code?: string; name?: string }) {
    const code = String(input?.code ?? '').trim(), name = String(input?.name ?? '').trim();
    if (code.length > 30 || name.length > 150) throw new BadRequestException('Code ou nom de l’école trop long.');
    const value = JSON.stringify({ code, name });
    await this.prisma.appSetting.upsert({ where: { key: SCHOOL_KEY }, create: { key: SCHOOL_KEY, value }, update: { value } });
    return { code, name };
  }

  async saveTemplate(file: { originalname?: string; buffer?: Buffer } | undefined, actor: ActingUser) {
    if (!file?.buffer?.length) throw new BadRequestException('Choisissez le fichier « Template XLS » téléchargé depuis PLANETE.');
    if (!/\.xlsx$/i.test(file.originalname || '')) throw new BadRequestException('Le modèle doit être un fichier Excel .xlsx. S’il est en .xls, ouvrez-le dans Excel et enregistrez-le en .xlsx.');
    const workbook = new ExcelJS.Workbook();
    try { await workbook.xlsx.load(file.buffer as any); } catch { throw new BadRequestException('Fichier Excel illisible.'); }
    const table = locateTable(workbook);
    if (!table) throw new BadRequestException('Ce fichier ne ressemble pas au modèle PLANETE : la ligne « Prénom(s) / Nom » est introuvable.');
    const author = actorStamp(actor);
    const value = JSON.stringify({ name: file.originalname, uploadedAt: new Date().toISOString(), uploadedBy: author.name, data: file.buffer.toString('base64') });
    await this.prisma.appSetting.upsert({ where: { key: TEMPLATE_KEY }, create: { key: TEMPLATE_KEY, value }, update: { value } });
    return { name: file.originalname, columns: [...table.columns.keys()] };
  }

  async removeTemplate() {
    await this.prisma.appSetting.deleteMany({ where: { key: TEMPLATE_KEY } });
    return { removed: true };
  }

  /** Current-year classes with their pupils still at school. */
  private async classes() {
    return this.prisma.classroom.findMany({
      where: { academicYear: { isCurrent: true } }, orderBy: [{ level: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, level: true, enrollments: {
        where: { status: 'REGISTERED', student: { status: 'ACTIVE', departure: { is: null } } },
        select: { student: { select: { id: true, matricule: true, firstName: true, lastName: true, dateOfBirth: true, placeOfBirth: true, gender: true, ien: true, birthCertificate: true, repeating: true } } },
      } },
    });
  }

  /** What the export will contain, and what to complete before. */
  async preview() {
    const [school, template, classes] = await Promise.all([this.school(), this.template(), this.classes()]);
    return {
      school,
      template: template ? { name: template.name, uploadedAt: template.uploadedAt, uploadedBy: template.uploadedBy } : null,
      classes: classes.map(room => {
        const pupils = room.enrollments.map(e => e.student).sort((a, b) => a.lastName.localeCompare(b.lastName, 'fr') || a.firstName.localeCompare(b.firstName, 'fr'));
        const toExport = pupils.filter(p => !p.ien);
        return {
          id: room.id, name: room.name, level: room.level, planeteLevel: planeteLevel(room),
          pupils: pupils.length, toExport: toExport.length, alreadyEnrolled: pupils.length - toExport.length,
          repeating: toExport.filter(p => p.repeating).length, withoutCertificate: toExport.filter(p => !p.birthCertificate).length,
          missing: toExport.filter(p => !p.placeOfBirth?.trim()).map(p => ({ id: p.id, matricule: p.matricule, name: `${p.firstName} ${p.lastName}`, problems: ['Lieu de naissance'] })),
        };
      }),
    };
  }

  /** One PLANETE file per class (PLANETE imports one class at a time); several classes come in a zip. */
  async export(classIds: string[] | undefined, actor: ActingUser) {
    const [school, template, classes] = await Promise.all([this.school(), this.template(), this.classes()]);
    const chosen = classes.filter(room => planeteLevel(room) && (!classIds?.length || classIds.includes(room.id)));
    if (!chosen.length) throw new BadRequestException('Aucune classe exportable : PLANETE n’a pas de niveau pour les classes choisies (TPS, Tahfiz…).');
    const model = template?.data || await guideTemplate();
    const files: { name: string; data: Buffer; count: number }[] = [];
    for (const room of chosen) {
      const pupils = room.enrollments.map(e => e.student).filter(p => !p.ien)
        .sort((a, b) => a.lastName.localeCompare(b.lastName, 'fr') || a.firstName.localeCompare(b.firstName, 'fr'));
      if (!pupils.length) continue;
      const level = planeteLevel(room)!;
      files.push({ name: `PLANETE_${level}_${fileName(room.name)}.xlsx`, data: await fillTemplate(model, school, level, pupils as PlanetePupil[]), count: pupils.length });
    }
    if (!files.length) throw new BadRequestException('Tous les élèves de ces classes ont déjà un IEN : rien à importer dans PLANETE.');
    const author = actorStamp(actor);
    await this.prisma.businessAudit.create({ data: { action: 'PLANETE_EXPORT', entityId: 'planete', actorId: author.id, actorName: author.name, actorRole: author.role,
      details: JSON.stringify({ template: template ? template.name : 'modèle du guide', files: files.map(f => ({ file: f.name, pupils: f.count })) }) } });
    if (files.length === 1) return { filename: files[0].name, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: files[0].data };
    const zip = new JSZip();
    for (const file of files) zip.file(file.name, file.data);
    return { filename: `PLANETE_eleves_${new Date().toISOString().slice(0, 10)}.zip`, mime: 'application/zip', data: await zip.generateAsync({ type: 'nodebuffer' }) };
  }

  /** The empty model in use (deposited or the guide's), to check it before exporting. */
  async templateFile() {
    const template = await this.template();
    return { filename: template?.name || 'modele_PLANETE_guide.xlsx', data: template?.data || await guideTemplate() };
  }
}
