import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ReceiptsModule } from '../receipts/receipts.module';
import { CertificateVerificationController, CertificatesController } from './certificates.controller';
import { CertificatesService } from './certificates.service';

@Module({
  imports: [AuthModule, PrismaModule, ReceiptsModule],
  controllers: [CertificateVerificationController, CertificatesController],
  providers: [CertificatesService],
})
export class CertificatesModule {}
