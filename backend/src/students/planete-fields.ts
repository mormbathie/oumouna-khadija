import { BadRequestException } from '@nestjs/common';

/** PLANETE 3 fields of a pupil form: IEN (letters and digits), birth certificate and repeating the year. */
export function planeteFields(data: any) {
  const out: { ien?: string | null; birthCertificate?: boolean; repeating?: boolean } = {};
  if (data?.ien !== undefined) {
    const ien = String(data.ien ?? '').trim().toUpperCase();
    if (ien && !/^[A-Z0-9]{4,30}$/.test(ien)) throw new BadRequestException('IEN invalide : lettres et chiffres seulement.');
    out.ien = ien || null;
  }
  for (const key of ['birthCertificate', 'repeating'] as const) {
    if (data?.[key] === undefined) continue;
    if (typeof data[key] !== 'boolean') throw new BadRequestException('Valeur oui / non attendue.');
    out[key] = data[key];
  }
  return out;
}
