import { Module } from '@nestjs/common';
import type { ApiEnv } from '@cdr/config';
import { API_ENV } from '../tokens';
import { EMAIL_SENDER } from './email-sender.port';
import { TransactionalEmailAdapter } from './transactional-email.adapter';

@Module({
  providers: [
    {
      provide: EMAIL_SENDER,
      useFactory: (env: ApiEnv) => new TransactionalEmailAdapter(env),
      inject: [API_ENV],
    },
  ],
  exports: [EMAIL_SENDER],
})
export class EmailModule {}
