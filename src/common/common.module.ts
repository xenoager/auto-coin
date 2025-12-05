import { Module } from '@nestjs/common';
import { MemoryLogService } from './logger/memory-log.service';

@Module({
  providers: [MemoryLogService],
  exports: [MemoryLogService],
})
export class CommonModule {}
