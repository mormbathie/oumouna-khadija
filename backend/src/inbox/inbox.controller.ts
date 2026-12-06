import { Body, Controller, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { InboxService } from './inbox.service';
import { LiveChanges } from './live-changes';

@ApiTags('Notifications de l’application')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class InboxController {
  constructor(private readonly inbox: InboxService, private readonly changes: LiveChanges) {}

  @Get('changes') @ApiOperation({ summary: 'Compteurs de modifications par domaine et notifications non lues (interrogé toutes les 5 secondes)' })
  async live(@CurrentUser() user: any) {
    return { ...this.changes.snapshot(), unread: await this.inbox.unread(user?.userId) };
  }

  @Get('inbox') @ApiOperation({ summary: 'Mes notifications, les plus récentes d’abord' })
  list(@CurrentUser() user: any, @Query('before') before?: string, @Query('unread') unread?: string) { return this.inbox.list(user, { before, unread }); }

  @Post('inbox/read') @ApiOperation({ summary: 'Marquer des notifications (ou toutes) comme lues' })
  read(@CurrentUser() user: any, @Body() body: { ids?: string[]; all?: boolean }) { return this.inbox.markRead(user, body); }

  @Get('inbox/settings') @ApiOperation({ summary: 'Catégories de notifications reçues' })
  settings(@CurrentUser() user: any) { return this.inbox.settings(user); }

  @Put('inbox/settings') @ApiOperation({ summary: 'Choisir les catégories de notifications reçues' })
  saveSettings(@CurrentUser() user: any, @Body() body: { muted?: string[] }) { return this.inbox.saveSettings(user, body); }
}
