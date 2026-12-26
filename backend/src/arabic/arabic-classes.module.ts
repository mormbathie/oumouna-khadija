import { Module } from '@nestjs/common';
import { ArabicClassesController } from './arabic-classes.controller';
import { ArabicClassesService } from './arabic-classes.service';

@Module({ controllers: [ArabicClassesController], providers: [ArabicClassesService], exports: [ArabicClassesService] })
export class ArabicClassesModule {}
