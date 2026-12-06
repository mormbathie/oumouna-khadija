import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import * as webpush from 'web-push';
import { PrismaService } from '../prisma/prisma.service';
import { deviceOf } from './inbox-events';

const KEYS_SETTING = 'push.vapid';
type Keys = { publicKey: string; privateKey: string };
export type PushMessage = { title: string; body: string; link?: string | null; category?: string };
type Sender = (subscription: webpush.PushSubscription, payload: string, options: webpush.RequestOptions) => Promise<unknown>;

/**
 * Notifications shown by the phone or the computer even when the application is closed (Web Push).
 * The server keys are created once and kept in the database, so nothing has to be configured.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger('Push');
  private keys?: Promise<Keys>;
  /** Replaced in tests. */
  sender: Sender = (subscription, payload, options) => webpush.sendNotification(subscription, payload, options);

  constructor(private readonly prisma: PrismaService) {}

  private vapid() {
    this.keys ||= (async () => {
      if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
      const stored = await this.prisma.appSetting.findUnique({ where: { key: KEYS_SETTING } });
      if (stored) return JSON.parse(stored.value) as Keys;
      const generated = webpush.generateVAPIDKeys();
      // Two servers starting together keep the same keys: the first one written wins.
      await this.prisma.appSetting.createMany({ data: [{ key: KEYS_SETTING, value: JSON.stringify(generated) }], skipDuplicates: true });
      const saved = await this.prisma.appSetting.findUnique({ where: { key: KEYS_SETTING } });
      return JSON.parse(saved!.value) as Keys;
    })().catch(error => { this.keys = undefined; throw error; });
    return this.keys;
  }

  private subject() {
    const origin = (process.env.CORS_ORIGINS || '').split(',')[0]?.trim();
    return origin?.startsWith('https://') ? origin : 'mailto:notifications@localhost';
  }

  async publicKey() {
    return { publicKey: (await this.vapid()).publicKey };
  }

  async subscribe(userId: string | undefined, body: { subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } } }, userAgent?: string) {
    if (!userId) throw new BadRequestException('Session invalide.');
    const endpoint = String(body?.subscription?.endpoint || '');
    const p256dh = String(body?.subscription?.keys?.p256dh || '');
    const auth = String(body?.subscription?.keys?.auth || '');
    if (!/^https:\/\/[^\s]{10,1000}$/.test(endpoint) || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) throw new BadRequestException('Abonnement aux notifications invalide.');
    const device = deviceOf(userAgent);
    // A device belongs to the account signed in on it (a shared phone changes hands).
    await this.prisma.pushSubscription.upsert({ where: { endpoint }, create: { endpoint, userId, p256dh, auth, device }, update: { userId, p256dh, auth, device } });
    return { subscribed: true, devices: await this.prisma.pushSubscription.count({ where: { userId } }) };
  }

  async unsubscribe(userId: string | undefined, body: { endpoint?: string }) {
    if (!userId) throw new BadRequestException('Session invalide.');
    await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint: String(body?.endpoint || '') } });
    return { subscribed: false };
  }

  /** Sends to every device of these accounts; devices that no longer exist are forgotten. */
  async send(userIds: string[], message: PushMessage) {
    if (!userIds.length) return 0;
    const devices = await this.prisma.pushSubscription.findMany({ where: { userId: { in: userIds } } });
    if (!devices.length) return 0;
    const keys = await this.vapid();
    const payload = JSON.stringify({ title: message.title, body: message.body, link: message.link || '/', tag: message.category || 'inbox' });
    const options: webpush.RequestOptions = { TTL: 24 * 3600, urgency: 'normal', vapidDetails: { subject: this.subject(), publicKey: keys.publicKey, privateKey: keys.privateKey }, timeout: 10_000 };
    let sent = 0;
    await Promise.all(devices.map(async device => {
      try {
        await this.sender({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, options);
        sent += 1;
        await this.prisma.pushSubscription.update({ where: { id: device.id }, data: { lastSentAt: new Date() } }).catch(() => undefined);
      } catch (error: any) {
        if (error?.statusCode === 404 || error?.statusCode === 410) await this.prisma.pushSubscription.deleteMany({ where: { id: device.id } });
        else this.logger.warn(`notification non envoyée au téléphone (${error?.statusCode || error?.message})`);
      }
    }));
    return sent;
  }
}
