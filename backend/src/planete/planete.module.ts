import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PlaneteController } from './planete.controller';
import { PlaneteService } from './planete.service';

@Module({ imports: [PrismaModule], controllers: [PlaneteController], providers: [PlaneteService] })
export class PlaneteModule {}
