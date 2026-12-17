import { clocksIn } from '../auth/teacher-scope';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { StaffAttendanceService } from './staff-attendance.service';
import { ActingUser, actorStamp } from '../audit/actor';

export type DoorLocation =
  | { status: 'NEAR'; distanceMeters: number; accuracyMeters: number | null; radiusMeters: number }
  | { status: 'FAR'; distanceMeters: number; accuracyMeters: number | null; radiusMeters: number }
  | { status: 'UNKNOWN'; radiusMeters: number | null };

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * Describes where the phone was when it scanned the door code. Never throws: indoors the GPS is often missing
 * or imprecise, and the position must never stop a member of staff from clocking in (it is only recorded).
 * NEAR: inside the perimeter whatever the GPS accuracy; FAR: outside, with the distance; UNKNOWN: no usable position.
 */
export function describeDoorLocation(input: { latitude?: unknown; longitude?: unknown; accuracy?: unknown } | null | undefined, config: { latitude?: number | null; longitude?: number | null; radiusMeters?: number | null } | null | undefined): DoorLocation {
  const radiusMeters = finite(config?.radiusMeters) ? config!.radiusMeters! : null;
  const latitude = input?.latitude, longitude = input?.longitude;
  if (!finite(latitude) || !finite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return { status: 'UNKNOWN', radiusMeters };
  if (!finite(config?.latitude) || !finite(config?.longitude) || radiusMeters === null) return { status: 'UNKNOWN', radiusMeters };
  const accuracyMeters = finite(input?.accuracy) && input!.accuracy as number > 0 ? Math.round(input!.accuracy as number) : null;
  const rad = (n: number) => n * Math.PI / 180;
  const a = Math.sin(rad(latitude-config!.latitude!)/2)**2 + Math.cos(rad(config!.latitude!))*Math.cos(rad(latitude))*Math.sin(rad(longitude-config!.longitude!)/2)**2;
  const distanceMeters = Math.round(6371000 * 2 * Math.atan2(Math.sqrt(Math.min(1,a)),Math.sqrt(Math.max(0,1-a))));
  return { status: distanceMeters <= radiusMeters ? 'NEAR' : 'FAR', distanceMeters, accuracyMeters, radiusMeters };
}

/** Summary line of the audit kept when a door clocking was away from the school or without a position. */
export function awayPunchLabel(teacher: { firstName?: string | null; lastName?: string | null; email?: string | null }, action: 'arrival' | 'departure', location: DoorLocation) {
  const name = `${teacher.firstName || ''} ${teacher.lastName || ''}`.trim() || teacher.email || 'Membre du personnel';
  const parts = [name, action === 'arrival' ? 'arrivée' : 'départ', location.status === 'FAR' ? 'hors du périmètre' : 'position indisponible'];
  if (location.status !== 'UNKNOWN') {
    parts.push(`à ${location.distanceMeters} m de la porte`);
    if (location.accuracyMeters !== null) parts.push(`précision ${location.accuracyMeters} m`);
  }
  if (location.radiusMeters !== null) parts.push(`périmètre ${location.radiusMeters} m`);
  return parts.join(' · ');
}
@Injectable()
export class DoorBadgeService {
  constructor(private readonly prisma: PrismaService, private readonly staff: StaffAttendanceService) {}
  private manager(actor: ActingUser) { if (!actor.roles?.some(r => ['ADMIN','DIRECTEUR'].includes(r))) throw new ForbiddenException('Configuration réservée à la direction.'); }
  async settings(actor: ActingUser) {
    this.manager(actor);
    return this.prisma.staffDoorBadge.upsert({ where: { id: 1 }, update: {}, create: { id: 1, token: randomBytes(24).toString('hex') } });
  }
  async configure(data: { enabled: boolean; latitude?: number; longitude?: number; radiusMeters: number; rotate?: boolean }, actor: ActingUser) {
    this.manager(actor); const author=actorStamp(actor);
    if (typeof data?.enabled !== 'boolean' || !Number.isInteger(data.radiusMeters) || data.radiusMeters<50 || data.radiusMeters>300 || (data.rotate !== undefined && typeof data.rotate !== 'boolean')) throw new BadRequestException('Périmètre autorisé : 50 à 300 mètres.');
    // The door position is optional (it only describes where clockings happen); when given it must be valid.
    if ((data.latitude !== undefined || data.longitude !== undefined) && (![data.latitude,data.longitude].every(Number.isFinite) || Math.abs(data.latitude!)>90 || Math.abs(data.longitude!)>180)) throw new BadRequestException('Position de la porte invalide.');
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261019)`;
      const current=await tx.staffDoorBadge.findUnique({where:{id:1}});
      const update={ enabled:data.enabled, radiusMeters:data.radiusMeters, ...(data.latitude !== undefined ? {latitude:data.latitude,longitude:data.longitude} : {}), ...(data.rotate ? {token:randomBytes(24).toString('hex')} : {}) };
      const saved=await tx.staffDoorBadge.upsert({where:{id:1},update,create:{id:1,token:randomBytes(24).toString('hex'),...update}});
      await tx.businessAudit.create({data:{action:'STAFF_DOOR_CONFIGURED',entityId:'staff-door',actorId:author.id,actorName:author.name,actorRole:author.role,details:JSON.stringify({enabled:saved.enabled,radiusMeters:saved.radiusMeters,codeRotated:!current||!!data.rotate})}});
      return saved;
    });
  }
  async punch(data: { code: string; action: 'arrival'|'departure'; latitude?: number; longitude?: number; accuracy?: number }, actor: ActingUser) {
    if (!actor.roles?.some(role => role === 'ENSEIGNANT' || role === 'OUSTAZ')) throw new ForbiddenException('Pointage réservé au personnel (enseignants et oustaz).');
    if (!data || !['arrival','departure'].includes(data.action) || typeof data.code !== 'string' || !/^ASDOOR1:[0-9a-f]{48}$/.test(data.code)) throw new BadRequestException('QR code ou action invalide.');
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261019)`;
      const config=await tx.staffDoorBadge.findUnique({where:{id:1}});
      if (!config?.enabled) throw new BadRequestException('Le pointage à la porte n’est pas encore activé par la direction.');
      const received=Buffer.from(data.code.slice(8)); const expected=Buffer.from(config.token);
      if (received.length !== expected.length || !timingSafeEqual(received,expected)) throw new ForbiddenException('Ce QR code a été remplacé. Scannez celui affiché à la porte.');
      const teacher=await tx.user.findUnique({where:{keycloakId:actor.userId}});
      if (!teacher || !clocksIn(teacher)) throw new ForbiddenException('Compte du personnel introuvable. Contactez la direction.');
      const location=describeDoorLocation(data,config);
      const result=await this.staff.recordPunch(tx,teacher,actor,data.action);
      // Recorded normally; the direction sees the clockings made away from the door or without a position.
      if (location.status !== 'NEAR' && (result as any)?.event === data.action) {
        const author=actorStamp(actor);
        await tx.businessAudit.create({data:{action:'STAFF_DOOR_PUNCH_AWAY',entityId:(result as any).attendance?.id || teacher.id,actorId:author.id,actorName:author.name,actorRole:author.role,
          details:JSON.stringify({label:awayPunchLabel(teacher,data.action,location),teacherId:teacher.id,action:data.action,...location})}});
      }
      return result;
    });
  }
}
