import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';
import { LiveChanges, LiveChangesInterceptor } from './live-changes';
import { PushService } from './push.service';

@Module({
  controllers: [InboxController],
  providers: [InboxService, PushService, LiveChanges, { provide: APP_INTERCEPTOR, useClass: LiveChangesInterceptor }],
  exports: [LiveChanges, PushService],
})
export class InboxModule {}
