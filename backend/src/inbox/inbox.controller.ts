import { Body, Controller, Get, Headers, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { InboxService } from './inbox.service';
import { LiveChanges } from './live-changes';
import { PushService } from './push.service';
import { chatUnread } from '../chat/chat.service';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('Notifications de l’application')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class InboxController {
  constructor(private readonly inbox: InboxService, private readonly changes: LiveChanges, private readonly push: PushService, private readonly prisma: PrismaService) {}

  @Get('changes') @ApiOperation({ summary: 'Compteurs de modifications par domaine, notifications et conversations non lues (interrogé toutes les 5 secondes)' })
  async live(@CurrentUser() user: any) {
    const [unread, messages] = await Promise.all([this.inbox.unread(user?.userId), chatUnread(this.prisma, user?.userId).catch(() => 0)]);
    return { ...this.changes.snapshot(), unread, messages };
  }

  @Get('inbox') @ApiOperation({ summary: 'Mes notifications, les plus récentes d’abord' })
  list(@CurrentUser() user: any, @Query('before') before?: string, @Query('unread') unread?: string) { return this.inbox.list(user, { before, unread }); }

  @Post('inbox/read') @ApiOperation({ summary: 'Marquer des notifications (ou toutes) comme lues' })
  read(@CurrentUser() user: any, @Body() body: { ids?: string[]; all?: boolean }) { return this.inbox.markRead(user, body); }

  @Get('inbox/settings') @ApiOperation({ summary: 'Catégories de notifications reçues' })
  settings(@CurrentUser() user: any) { return this.inbox.settings(user); }

  @Put('inbox/settings') @ApiOperation({ summary: 'Choisir les catégories de notifications reçues' })
  saveSettings(@CurrentUser() user: any, @Body() body: { muted?: string[] }) { return this.inbox.saveSettings(user, body); }

  @Get('inbox/push/key') @ApiOperation({ summary: 'Clé publique pour recevoir les notifications sur le téléphone' })
  pushKey() { return this.push.publicKey(); }

  @Post('inbox/push/subscribe') @ApiOperation({ summary: 'Recevoir les notifications sur cet appareil, même application fermée' })
  subscribe(@CurrentUser() user: any, @Body() body: any, @Headers('user-agent') userAgent?: string) { return this.push.subscribe(user?.userId, body, userAgent); }

  @Post('inbox/push/unsubscribe') @ApiOperation({ summary: 'Ne plus recevoir les notifications sur cet appareil' })
  unsubscribe(@CurrentUser() user: any, @Body() body: { endpoint?: string }) { return this.push.unsubscribe(user?.userId, body); }
}
