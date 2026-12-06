import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';
import { LiveChanges, LiveChangesInterceptor } from './live-changes';

@Module({
  controllers: [InboxController],
  providers: [InboxService, LiveChanges, { provide: APP_INTERCEPTOR, useClass: LiveChangesInterceptor }],
})
export class InboxModule {}
