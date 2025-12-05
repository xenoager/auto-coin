import { Module } from '@nestjs/common';
import { ApiController } from './api.controller';
import { SupabaseModule } from '../supabase/supabase.module';
import { TradingModule } from '../trading/trading.module';

@Module({
  imports: [SupabaseModule, TradingModule],
  controllers: [ApiController],
  providers: [],
})
export class ApiModule {}
