import { Module } from '@nestjs/common';
import { ApeController } from './ape.controller';
import { ApeService } from './ape.service';

@Module({ controllers: [ApeController], providers: [ApeService] })
export class ApeModule {}
