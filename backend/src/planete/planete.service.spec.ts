import ExcelJS from 'exceljs';
import { ageOn, fillTemplate, guideTemplate, planeteLevel } from './planete.service';
import { planeteFields } from '../students/planete-fields';

const read = async (buffer: Buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer as any); return wb; };
const pupils = [
  { firstName: 'Awa ', lastName: 'Diop', dateOfBirth: new Date('2019-03-05T00:00:00Z'), placeOfBirth: 'Dakar', gender: 'FEMALE' as const, birthCertificate: true, repeating: false },
  { firstName: 'Moussa', lastName: 'Fall', dateOfBirth: new Date('2018-12-31T00:00:00Z'), placeOfBirth: null, gender: 'MALE' as const, birthCertificate: false, repeating: true },
];
const today = new Date('2026-12-19T10:00:00Z');

describe('PLANETE export', () => {
  it('maps our classes to PLANETE levels, without TPS or Hifz', () => {
    expect(planeteLevel({ level: 'CI', name: 'CI A' })).toBe('CI');
    expect(planeteLevel({ level: 'ce1', name: 'x' })).toBe('CE1');
    expect(planeteLevel({ level: 'Maternelle', name: 'MS Bleue' })).toBe('MS');
    expect(planeteLevel({ level: 'TPS', name: 'TPS' })).toBeNull();
    expect(planeteLevel({ level: 'HIFZ', name: 'Hifz' })).toBeNull();
  });

  it('counts completed years', () => {
    expect(ageOn(new Date('2019-12-20T00:00:00Z'), today)).toBe(6);
    expect(ageOn(new Date('2019-12-19T00:00:00Z'), today)).toBe(7);
  });

  it('fills the guide model: school above the table, one pupil per row under the headings', async () => {
    const wb = await read(await fillTemplate(await guideTemplate(), { code: '0123', name: 'École test' }, 'CI', pupils, today));
    const ws = wb.getWorksheet('Données')!;
    expect([ws.getCell('B3').value, ws.getCell('B4').value]).toEqual(['0123', 'École test']);
    expect(ws.getRow(8).values).toEqual([undefined, 'Awa', 'Diop', '2019-03-05', 'Dakar', 7, 'F', 'Oui', 'CI', 'Passant']);
    expect(ws.getRow(9).values).toEqual([undefined, 'Moussa', 'Fall', '2018-12-31', '', 7, 'H', 'Non', 'CI', 'Redoublant']);
    expect(wb.worksheets.map(s => s.name)).toEqual(['Données', 'Liste des valeurs Valide']);
  });

  it('follows the deposited model: its own heading order, value codes and formulas', async () => {
    const wb = new ExcelJS.Workbook();
    const data = wb.addWorksheet('Données');
    data.getRow(2).values = ['Nom', 'Prénom(s)', 'Sexe (H/F)', 'Nationalite (SN, Autre)', 'Statut (60,70)', 'Age'];
    data.getCell('F3').value = { formula: 'YEAR(TODAY())' } as any;
    const values = wb.addWorksheet('Liste des valeurs Valide');
    values.addRows([['M', 'Masculin'], ['F', 'Féminin'], ['SN', 'Sénégal'], [60, 'Passant'], [70, 'Redoublant']]);
    const out = (await read(await fillTemplate(Buffer.from(await wb.xlsx.writeBuffer()), { code: '', name: '' }, 'CP', pupils, today))).getWorksheet('Données')!;
    expect(out.getRow(3).getCell(1).value).toBe('Diop');
    expect(out.getRow(3).getCell(3).value).toBe('F');
    expect(out.getRow(4).getCell(3).value).toBe('M');
    expect(out.getRow(3).getCell(4).value).toBe('SN');
    expect([out.getRow(3).getCell(5).value, out.getRow(4).getCell(5).value]).toEqual(['60', '70']);
    expect((out.getCell('F3').value as any).formula).toBe('YEAR(TODAY())');
  });

  it('refuses a file without the PLANETE headings', async () => {
    const wb = new ExcelJS.Workbook(); wb.addWorksheet('Feuil1').getCell('A1').value = 'Autre chose';
    await expect(fillTemplate(Buffer.from(await wb.xlsx.writeBuffer()), { code: '', name: '' }, 'CI', pupils)).rejects.toThrow('Prénom');
  });

  it('checks the PLANETE fields of the pupil form', () => {
    expect(planeteFields({ ien: ' ab12cd34 ', repeating: true })).toEqual({ ien: 'AB12CD34', repeating: true });
    expect(planeteFields({ ien: '' })).toEqual({ ien: null });
    expect(() => planeteFields({ ien: 'AB-12' })).toThrow();
    expect(() => planeteFields({ birthCertificate: 'oui' })).toThrow();
  });
});
