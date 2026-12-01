import { Module } from '@nestjs/common';
import { FeeGridController } from './fee-grid.controller';
import { FeeGridService } from './fee-grid.service';

@Module({ controllers: [FeeGridController], providers: [FeeGridService], exports: [FeeGridService] })
export class FeeGridModule {}
