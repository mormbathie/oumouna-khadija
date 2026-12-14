import { certificateContent, CertificateFacts } from './certificate-text';

const base: CertificateFacts = {
  firstName: 'Awa', lastName: 'Ndiaye', gender: 'FEMALE', dateOfBirth: new Date('2017-03-05T00:00:00Z'), placeOfBirth: 'Dakar', matricule: 'OK-2026-0001',
  schoolEntryDate: new Date('2023-10-02T00:00:00Z'), classroomName: 'CE1 A', academicYearName: '2026-2027', currentYear: true, departedOn: null,
  signerName: 'Mor Mbathie', signerTitle: 'Directeur', purpose: null, note: null, place: 'Dakar', issuedOn: new Date('2026-12-14T00:00:00Z'),
};

describe('school certificate wording', () => {
  it('certifies a pupil enrolled this year, agreed with her gender', () => {
    const content = certificateContent(base);
    expect(content.intro).toBe('Je soussigné, Mor Mbathie, Directeur de l’Institut Oumouna Khadija, certifie que :');
    expect(content.paragraphs[0]).toBe('est régulièrement inscrite dans notre établissement en classe de CE1 A pour l’année scolaire 2026-2027.');
    expect(content.paragraphs.at(-1)).toBe('En foi de quoi, le présent certificat lui est délivré pour servir et valoir ce que de droit.');
    expect(content.identity).toContainEqual(['Née le', '5 mars 2017 à Dakar']);
    expect(content.identity[0]).toEqual(['Prénom et nom', 'Awa NDIAYE']);
    expect(content.issued).toBe('Fait à Dakar, le 14 décembre 2026');
    expect(content.situation).toBe('ENROLLED');
  });

  it('says when a pupil left, and past years in the past tense', () => {
    const departed = certificateContent({ ...base, gender: 'MALE', firstName: 'Modou', departedOn: new Date('2026-11-20T00:00:00Z') });
    expect(departed.paragraphs[0]).toBe('a été régulièrement inscrit dans notre établissement en classe de CE1 A pour l’année scolaire 2026-2027, jusqu’au 20 novembre 2026.');
    expect(departed.identity).toContainEqual(['Né le', '5 mars 2017 à Dakar']);
    const past = certificateContent({ ...base, currentYear: false, academicYearName: '2025-2026', classroomName: 'CP B' });
    expect(past.paragraphs[0]).toBe('a été régulièrement inscrite dans notre établissement en classe de CP B pour l’année scolaire 2025-2026.');
    expect(past.situation).toBe('PAST');
  });

  it('adds the purpose and the extra mention; the direction signs when no name is set', () => {
    const content = certificateContent({ ...base, signerName: '', signerTitle: 'La Direction', purpose: 'Demande de bourse', note: 'Elle suit aussi le programme Tahfiz.' });
    expect(content.intro).toBe('La Direction de l’Institut Oumouna Khadija certifie que :');
    expect(content.paragraphs).toEqual([
      'est régulièrement inscrite dans notre établissement en classe de CE1 A pour l’année scolaire 2026-2027.',
      'Elle suit aussi le programme Tahfiz.',
      'En foi de quoi, le présent certificat lui est délivré, à la demande de l’intéressée ou de ses parents, pour : Demande de bourse.',
    ]);
    expect(certificateContent({ ...base, signerTitle: 'Directrice', signerName: 'Khadija Sow' }).intro).toMatch(/^Je soussignée, Khadija Sow, Directrice/);
  });
});
