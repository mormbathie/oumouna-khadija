import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PermissionsService } from './permissions.service';

@ApiTags('Droits d’accès')
@Controller('permissions')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class PermissionsController {
  constructor(private readonly permissions: PermissionsService) {}

  @Get('me') @ApiOperation({ summary: 'Droits du compte connecté' })
  mine(@CurrentUser() user: any) { return this.permissions.mine(user); }

  @Get() @Roles('ADMIN') @ApiOperation({ summary: 'Droits configurables par rôle' })
  list() { return this.permissions.list(); }

  @Put(':key') @Roles('ADMIN') @ApiOperation({ summary: 'Choisir les rôles qui ont un droit' })
  set(@Param('key') key: string, @Body() body: { roles: string[] }, @CurrentUser() actor: any) { return this.permissions.set(key, body?.roles, actor); }
}
