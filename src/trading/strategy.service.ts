import { Injectable } from "@nestjs/common";
import { SupabaseService } from "../supabase/supabase.service";
import { StrategyParams } from "./dto/strategy.dto";

const DEFAULT_PARAMS: StrategyParams = {
  timeframe: "1m",
  lookbackHighMin: 20,

  breakoutPct: 0.0025,
  takeProfitPct: 0.006,
  stopLossPct: 0.0035,
  takerFeePct: 0.0015,

  maxPositionKrw: 20000,
  maxOpenPerSymbol: 1,

  // 🔽 NEW: 호가 가드 기본값(요청하신 ‘디폴트 유지’)
  maxSpreadPct: 0.001, // 0.10%
  maxEstSlippagePct: 0.0015, // 0.15%
  minObAskDepthKrwFactor: 2.5, // 2.5 × 주문금액
};

@Injectable()
export class StrategyService {
  constructor(private readonly supa: SupabaseService) {}

  async get(userId: string): Promise<StrategyParams> {
    const { data, error } = await this.supa.admin
      .from("strategies")
      .select("params")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;

    if (!data) {
      // 최초 생성 시 DEFAULT 저장
      await this.supa.admin.from("strategies").insert({
        user_id: userId,
        params: DEFAULT_PARAMS,
      });
      return DEFAULT_PARAMS;
    }

    // 저장된 params에 기본값 병합(새 필드가 없어도 안전하게 보장)
    return Object.assign({}, DEFAULT_PARAMS, data.params || {});
  }

  async set(userId: string, params: Partial<StrategyParams>) {
    const cur = await this.get(userId);
    // 병합 + 간단한 가드(음수/NaN 방지)
    const sane = (v: any, d: number) => {
      const x = Number(v);
      return Number.isFinite(x) && x >= 0 ? x : d;
    };

    const merged: StrategyParams = {
      ...cur,
      ...params,
      maxSpreadPct: sane((params as any).maxSpreadPct, cur.maxSpreadPct),
      maxEstSlippagePct: sane(
        (params as any).maxEstSlippagePct,
        cur.maxEstSlippagePct
      ),
      minObAskDepthKrwFactor: sane(
        (params as any).minObAskDepthKrwFactor,
        cur.minObAskDepthKrwFactor
      ),
    };

    const { error } = await this.supa.admin.from("strategies").upsert({
      user_id: userId,
      params: merged,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;

    return merged;
  }
}
