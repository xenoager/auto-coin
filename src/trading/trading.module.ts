import { Module } from '@nestjs/common';
import { TradingService } from './trading.service';
import { SupabaseModule } from '../supabase/supabase.module';
import { StrategyService } from './strategy.service';
import { MemoryLogService } from '../common/logger/memory-log.service';

@Module({
  imports: [SupabaseModule],
  providers: [TradingService, StrategyService, MemoryLogService],
  exports: [TradingService, StrategyService, MemoryLogService],
})
export class TradingModule {}
