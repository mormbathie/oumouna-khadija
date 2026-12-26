import { Module } from '@nestjs/common';
import { ArabicClassesController } from './arabic-classes.controller';
import { ArabicClassesService } from './arabic-classes.service';
import { ArabicClassGroupsService } from './arabic-class-groups.service';

@Module({ controllers: [ArabicClassesController], providers: [ArabicClassesService, ArabicClassGroupsService], exports: [ArabicClassesService] })
export class ArabicClassesModule {}
