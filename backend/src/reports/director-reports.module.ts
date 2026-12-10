import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SchoolMailService } from '../finances/school-mail.service';
import { DirectorReportsController } from './director-reports.controller';
import { DirectorReportsService } from './director-reports.service';

@Module({ imports: [AuthModule, PrismaModule], controllers: [DirectorReportsController], providers: [DirectorReportsService, SchoolMailService] })
export class DirectorReportsModule {}
