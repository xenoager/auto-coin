import { Module } from '@nestjs/common';
import { WebController } from './web.controller';
import { SupabaseModule } from '../supabase/supabase.module';

@Module({
  imports: [SupabaseModule],
  controllers: [WebController],
})
export class WebModule {}
