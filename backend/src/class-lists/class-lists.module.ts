import { Module } from '@nestjs/common';
import { ClassListsController } from './class-lists.controller';
import { ClassListsService } from './class-lists.service';

@Module({ controllers: [ClassListsController], providers: [ClassListsService] })
export class ClassListsModule {}
