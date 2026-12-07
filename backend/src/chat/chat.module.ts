import { Module } from '@nestjs/common';
import { InboxModule } from '../inbox/inbox.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({ imports: [InboxModule], controllers: [ChatController], providers: [ChatService] })
export class ChatModule {}
