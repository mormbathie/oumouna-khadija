import { Module } from '@nestjs/common';
import { IslamicController, QuranMemorizationController } from './islamic.controller';
import { IslamicService } from './islamic.service';
import { QuranMemorizationService } from './quran-memorization.service';

@Module({
  controllers: [IslamicController, QuranMemorizationController],
  providers: [IslamicService, QuranMemorizationService],
  exports: [IslamicService],
})
export class IslamicModule {}
