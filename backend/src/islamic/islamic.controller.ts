import { Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireFeature } from '../features/feature.decorator';
import { IslamicService } from './islamic.service';
import { QuranMemorizationService } from './quran-memorization.service';
import { QuranService } from './quran.service';

const STAFF = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS'];

@ApiTags('Vie islamique')
@Controller('islamic')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class IslamicController {
  constructor(private readonly islamic: IslamicService) {}

  @Get('today')
  @RequireFeature('islamicLife')
  @Roles(...STAFF, 'PARENT')
  @ApiOperation({ summary: 'Date hégirienne, heures de prière, Ramadan, verset et hadith du jour' })
  today() { return this.islamic.today(); }

  @Get('prayer-times')
  @RequireFeature('islamicLife')
  @Roles(...STAFF, 'PARENT')
  @ApiOperation({ summary: 'Heures de prière de chaque jour d’un mois (AAAA-MM)' })
  prayerTimes(@Query('month') month?: string) { return this.islamic.month(month); }

  @Get('events')
  @RequireFeature('islamicLife')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Fêtes et événements islamiques de l’année scolaire' })
  events(@Query('academicYearId') academicYearId?: string) { return this.islamic.events(academicYearId); }

  @Put('hijri-adjustment')
  @RequireFeature('islamicLife')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Décaler le calendrier hégirien (observation locale de la lune)' })
  setAdjustment(@Body() body: { adjustment: number }, @CurrentUser() actor: any) { return this.islamic.setAdjustment(body?.adjustment, actor); }
}

@ApiTags('Mémorisation du Coran')
@RequireFeature('quranMemorization')
@Controller('quran-memorization')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class QuranMemorizationController {
  constructor(private readonly memorization: QuranMemorizationService) {}

  @Get()
  @Roles('ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ')
  @ApiOperation({ summary: 'Progression des élèves (filtrable par classe ou halkha) ; un oustaz ne voit que ses halkhas' })
  overview(@Query('classroomId') classroomId: string | undefined, @Query('quranCircle') quranCircle: string | undefined, @CurrentUser() user: any) {
    return this.memorization.overview({ classroomId, quranCircle }, user);
  }

  @Get('my-circles')
  @Roles('ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ')
  @ApiOperation({ summary: 'Halkhas de l’oustaz connecté (null : toutes)' })
  async myCircles(@CurrentUser() user: any) { return { circles: await this.memorization.circlesOf(user) }; }

  @Get('oustaz')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Oustaz de l’internat et halkhas qui leur sont confiées' })
  oustaz() { return this.memorization.oustazAssignments(); }

  @Put('oustaz/:userId/circles')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Affecter des halkhas à un oustaz de l’internat' })
  assignOustaz(@Param('userId') userId: string, @Body() body: any, @CurrentUser() actor: any) { return this.memorization.assignOustaz(userId, body, actor); }

  @Put('students/:id/level')
  @Roles('ADMIN', 'DIRECTEUR', 'OUSTAZ')
  @ApiOperation({ summary: 'Niveau du Coran (étape de mémorisation) d’un élève' })
  setLevel(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.memorization.setLevel(id, body, actor); }

  @Get('students/:id')
  @Roles('ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ', 'PARENT')
  @ApiOperation({ summary: 'Fiche de mémorisation d’un élève' })
  student(@Param('id') id: string, @CurrentUser() user: any) { return this.memorization.student(id, user); }

  @Put('students/:id/surahs/:surah')
  @Roles('ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ')
  @ApiOperation({ summary: 'Enregistrer le statut d’une sourate pour un élève (statut vide = effacer)' })
  setSurah(@Param('id') id: string, @Param('surah') surah: string, @Body() body: any, @CurrentUser() actor: any) {
    return this.memorization.setSurah(id, surah, body, actor);
  }
}

@ApiTags('Le Saint Coran')
@RequireFeature('quranReader')
@Controller('quran')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class QuranReaderController {
  constructor(private readonly quran: QuranService) {}

  @Get('surahs')
  @Roles(...STAFF, 'PARENT')
  @ApiOperation({ summary: 'Les 114 sourates et leur première page dans le Mushaf de Médine' })
  surahs() { return this.quran.surahs(); }

  @Get('index')
  @Roles(...STAFF, 'PARENT')
  @ApiOperation({ summary: 'Sommaire du Mushaf : sourates et juz avec leur première page' })
  index() { return this.quran.index(); }

  @Get('pages/:page')
  @Roles(...STAFF, 'PARENT')
  @ApiOperation({ summary: 'Une page du Mushaf de Médine (1 à 604) : texte arabe et traduction française' })
  page(@Param('page') page: string) { return this.quran.page(page); }
}
