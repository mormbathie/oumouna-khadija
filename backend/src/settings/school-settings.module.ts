import { Module } from '@nestjs/common';
import { SchoolSettingsController } from './school-settings.controller';

@Module({ controllers: [SchoolSettingsController] })
export class SchoolSettingsModule {}
