import { Module } from '@nestjs/common';
import { IslamicController, QuranMemorizationController, QuranReaderController } from './islamic.controller';
import { IslamicService } from './islamic.service';
import { QuranMemorizationService } from './quran-memorization.service';
import { QuranService } from './quran.service';

@Module({
  controllers: [IslamicController, QuranMemorizationController, QuranReaderController],
  providers: [IslamicService, QuranMemorizationService, QuranService],
  exports: [IslamicService],
})
export class IslamicModule {}
