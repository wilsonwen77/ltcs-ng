import { Global, Module } from '@nestjs/common';
import { DeidentificationService } from './deidentification.service';

/** 全域去識別模組 (M3：ingestion 落地去識別自由文字)。 */
@Global()
@Module({
  providers: [DeidentificationService],
  exports: [DeidentificationService],
})
export class DeidModule {}
