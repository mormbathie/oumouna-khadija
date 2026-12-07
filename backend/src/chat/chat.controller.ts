import { Body, Controller, Delete, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ChatService } from './chat.service';

const EVERYONE = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS'];

@ApiTags('Messagerie')
@Controller('chat')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...EVERYONE)
@ApiBearerAuth()
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get('contacts') @ApiOperation({ summary: 'Personnes à qui écrire (les enseignants et oustaz ne voient pas les parents)' })
  contacts(@CurrentUser() user: any) { return this.chat.contacts(user); }

  @Get('photos/:userId') @Header('Cache-Control', 'private, max-age=3600') @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({ summary: 'Photo de profil d’une personne visible (jamais celle d’un parent pour un enseignant ou un oustaz)' })
  photo(@CurrentUser() user: any, @Param('userId') userId: string) { return this.chat.photo(user, userId); }

  @Get('unread') @ApiOperation({ summary: 'Nombre de conversations avec des messages non lus' })
  unread(@CurrentUser() user: any) { return this.chat.unread(user); }

  @Get('conversations') @ApiOperation({ summary: 'Mes conversations, la plus récente d’abord' })
  list(@CurrentUser() user: any) { return this.chat.list(user); }

  @Post('conversations') @ApiOperation({ summary: 'Ouvrir une conversation : DIRECT (une personne), GROUP (un groupe) ou SUPPORT' })
  open(@CurrentUser() user: any, @Body() body: any) { return this.chat.open(user, body); }

  @Get('conversations/:id') @ApiOperation({ summary: 'Une conversation et ses membres' })
  get(@CurrentUser() user: any, @Param('id') id: string) { return this.chat.get(user, id); }

  @Get('conversations/:id/messages') @ApiOperation({ summary: 'Messages (les derniers, les nouveaux après `after`, les anciens avant `before`)' })
  messages(@CurrentUser() user: any, @Param('id') id: string, @Query('after') after?: string, @Query('before') before?: string) { return this.chat.messages(user, id, { after, before }); }

  @Post('conversations/:id/messages') @ApiOperation({ summary: 'Envoyer un message' })
  send(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { body?: string }) { return this.chat.send(user, id, body); }

  @Post('conversations/:id/members') @ApiOperation({ summary: 'Ajouter des personnes à un groupe' })
  addMembers(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { memberIds?: string[] }) { return this.chat.addMembers(user, id, body); }

  @Post('conversations/:id/leave') @ApiOperation({ summary: 'Quitter un groupe' })
  leave(@CurrentUser() user: any, @Param('id') id: string) { return this.chat.leave(user, id); }

  @Delete('messages/:id') @ApiOperation({ summary: 'Supprimer son message' })
  remove(@CurrentUser() user: any, @Param('id') id: string) { return this.chat.remove(user, id); }
}
