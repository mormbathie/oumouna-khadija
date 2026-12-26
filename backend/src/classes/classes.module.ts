import { AcademicTransitionService } from './academic-transition.service';
import { AcademicTransitionController } from './academic-transition.controller';
import { Module } from '@nestjs/common';
import { ClassesService } from './classes.service';
import { ClassesController } from './classes.controller';
import { UsersModule } from '../users/users.module';
import { ClassGroupsService } from './class-groups.service';

@Module({
  imports: [UsersModule],
  controllers: [ClassesController, AcademicTransitionController],
  providers: [ClassesService, AcademicTransitionService, ClassGroupsService],
  exports: [ClassesService],
})
export class ClassesModule {}
