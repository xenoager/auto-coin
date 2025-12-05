export type StrategyParams = {
  timeframe: "1m" | "3m" | "5m";
  lookbackHighMin: number;

  breakoutPct: number;
  takeProfitPct: number;
  stopLossPct: number;
  takerFeePct: number;

  maxPositionKrw: number;
  maxOpenPerSymbol: number;

  /** 🔽 NEW: 체결 안전 가드 */
  /** 호가 스프레드 상한 (예: 0.001 = 0.1%) */
  maxSpreadPct: number;
  /** 예상 슬리피지 상한 (예: 0.0015 = 0.15%) */
  maxEstSlippagePct: number;
  /** 매수금액 대비 호가(ask) 깊이 요구 배수 (예: 2.5배) */
  minObAskDepthKrwFactor: number;
};
