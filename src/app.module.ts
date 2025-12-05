import { Module } from '@nestjs/common';
import { SupabaseModule } from './supabase/supabase.module';
import { AuthModule } from './auth/auth.module';
import { WebModule } from './web/web.module';
import { ApiModule } from './api/api.module';
import { TradingModule } from './trading/trading.module';

@Module({
  imports: [SupabaseModule, AuthModule, WebModule, ApiModule, TradingModule],
})
export class AppModule {}
