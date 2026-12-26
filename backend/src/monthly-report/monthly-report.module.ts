import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MonthlyReportController } from './monthly-report.controller';
import { MonthlyReportService } from './monthly-report.service';
import { SalariesService } from './salaries.service';

@Module({ imports: [PrismaModule], controllers: [MonthlyReportController], providers: [MonthlyReportService, SalariesService] })
export class MonthlyReportModule {}
