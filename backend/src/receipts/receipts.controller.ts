import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ReceiptsService } from './receipts.service';

@ApiTags('Reçus des parents')
@Controller('receipts')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class ReceiptsController {
  constructor(private readonly service: ReceiptsService) {}

  @Get('seal/:paymentId') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE', 'PARENT')
  @ApiOperation({ summary: 'Code de vérification, cachet et signature pour l’exemplaire parent' })
  seal(@Param('paymentId') paymentId: string, @CurrentUser() user: any) { return this.service.seal(paymentId, user); }

  @Get('marks')
  @ApiOperation({ summary: 'Cachet et signature du directeur (images enregistrées), pour tout compte connecté' })
  marks() { return this.service.stampSettings(); }

  @Get('stamp') @Roles('ADMIN', 'DIRECTEUR')
  stamp() { return this.service.stampSettings(); }

  @Put('stamp') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Cachet et signature apposés sur les reçus des parents' })
  saveStamp(@Body() body: any, @CurrentUser() user: any) { return this.service.saveStamp(body, user); }
}

/** Opened by scanning the QR code of a receipt: no account needed. */
@ApiTags('Reçus des parents')
@Controller('receipts')
export class ReceiptVerificationController {
  constructor(private readonly service: ReceiptsService) {}

  @Public() @Get('verify/:code')
  @ApiOperation({ summary: 'Vérifier l’authenticité d’un reçu (QR code)' })
  verify(@Param('code') code: string) { return this.service.verify(code); }
}
