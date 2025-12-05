import { Injectable, OnModuleInit } from "@nestjs/common";
import { SupabaseService } from "../supabase/supabase.service";
import { MemoryLogService } from "../common/logger/memory-log.service";
import { StrategyService } from "./strategy.service";
import { BithumbV1Client } from "./bithumb.client";

type Keys = { apiKey?: string; apiSecret?: string };

const MIN_ORDER_KRW = 6000;

// 미체결/호가 관련
const ORDER_TIMEOUT_MS = 45_000; // 45초
const STALE_CANCEL_LIMIT = 12; // 틱당 최대 취소 처리
const OB_LEVELS = 20;

// 🔽 추가: 간단 쿨타임 (다른 코드 손대지 않고 중복 방지)
const BID_COOLDOWN_MS = 30_000; // 최근 매수/재매수 후 30초간 추가 매수 금지
const ASK_COOLDOWN_MS = 45_000; // 최근 TP 매도 후 45초간 추가 TP 금지(타임아웃과 동일)

const SYMBOLS_DEFAULT = [
  "BTC_KRW",
  "ETH_KRW",
  "XRP_KRW",
  "SOL_KRW",
  "USDT_KRW",
  "ADA_KRW",
  "DOGE_KRW",
  "TRX_KRW",
  "BCH_KRW",
  "DOT_KRW",
];

// 진입가/TP/SL + 산출 당시 퍼센트(전략 값)를 함께 보관
type TargetCache = {
  entry: number;
  tp: number;
  sl: number;
  tpPct: number;
  slPct: number;
  feePct: number;
};

@Injectable()
export class TradingService implements OnModuleInit {
  private timers = new Map<string, NodeJS.Timeout>();
  public lastTickAt = new Map<string, string>();

  constructor(
    private readonly supa: SupabaseService,
    private readonly logs: MemoryLogService,
    private readonly strat: StrategyService
  ) {}

  // ⬇️ 고정형 TP/SL 저장소: userId+symbol 단위로 보관(퍼센트 포함)
  private entryTargets = new Map<string, TargetCache>();

  // ⬇️ (로그 전용) 매수 임계값 추적: prevHigh/need 변경 시점 파악용
  private needTrace = new Map<string, { prevHigh: number; need: number }>();

  // 🔽 추가: 간단 쿨타임을 위한 최근 주문 시각 (메모리)
  private lastBidAt = new Map<string, number>(); // key=userId:symbol
  private lastAskAt = new Map<string, number>(); // key=userId:symbol

  // ===== 유틸(로그 포맷) =====
  private n(v: any, d = 0) {
    const x = Number(v);
    return isFinite(x) ? x : d;
  }
  private fmtPct(p: number) {
    return `${(p * 100).toFixed(2)}%`;
  }
  private cdKey(userId: string, symbol: string) {
    return `${userId}:${symbol}`;
  }
  private inCooldown(map: Map<string, number>, key: string, ms: number) {
    const last = map.get(key) ?? 0;
    return Date.now() - last < ms;
  }
  private leftCooldown(map: Map<string, number>, key: string, ms: number) {
    const last = map.get(key) ?? 0;
    const left = ms - (Date.now() - last);
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }

  async onModuleInit() {
    const { data, error } = await this.supa.admin
      .from("trading_state")
      .select("user_id,is_running,tick_interval_ms");
    if (!error && data) {
      for (const row of data) {
        if (row.is_running) this.start(row.user_id);
      }
    }
  }

  async getKeys(userId: string) {
    const { data, error } = await this.supa.admin
      .from("profiles")
      .select("api_key_enc, api_secret_enc")
      .eq("id", userId)
      .single();
    if (error) throw error;
    if (!data?.api_key_enc || !data?.api_secret_enc) return {};
    return { apiKey: "set", apiSecret: "set" };
  }

  async decryptKeys(userId: string) {
    const { data, error } = await this.supa.admin
      .from("profiles")
      .select("api_key_enc, api_secret_enc")
      .eq("id", userId)
      .single();
    if (error) throw error;
    if (!data?.api_key_enc || !data?.api_secret_enc) return null;
    const { decryptJson } = await import("../common/utils/crypto.util");
    const k = decryptJson(data.api_key_enc);
    const s = decryptJson(data.api_secret_enc);
    return { apiKey: k.value, apiSecret: s.value };
  }

  async start(userId: string) {
    const { data: st } = await this.supa.admin
      .from("trading_state")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    const interval = st?.tick_interval_ms ?? 15000;
    await this.supa.admin.from("trading_state").upsert({
      user_id: userId,
      is_running: true,
      updated_at: new Date().toISOString(),
    });
    if (this.timers.has(userId)) clearInterval(this.timers.get(userId)!);
    const timer = setInterval(
      () => this.tick(userId).catch(() => {}),
      interval
    );
    this.timers.set(userId, timer);
    this.logs.log(userId, "info", `자동매매 시작 (interval=${interval}ms)`);
  }

  async stop(userId: string) {
    if (this.timers.has(userId)) {
      clearInterval(this.timers.get(userId)!);
      this.timers.delete(userId);
    }
    await this.supa.admin.from("trading_state").upsert({
      user_id: userId,
      is_running: false,
      updated_at: new Date().toISOString(),
    });
    this.logs.log(userId, "warn", "자동매매 중지");
  }

  private parseSymbol(sym: string) {
    const [order_currency, payment_currency] = sym.split("_");
    return { order_currency, payment_currency };
  }

  async tick(userId: string) {
    try {
      // tick 시각 기록
      this.lastTickAt.set(userId, new Date().toISOString());

      const keys = await this.decryptKeys(userId);
      if (!keys) {
        this.logs.log(userId, "warn", "API 키가 저장되지 않아 스킵");
        return;
      }
      const client = new BithumbV1Client(keys.apiKey, keys.apiSecret, "0");

      const { data: st } = await this.supa.admin
        .from("trading_state")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();

      const selected: string[] = st?.selected_symbols ?? SYMBOLS_DEFAULT;
      const params = await this.strat.get(userId);

      this.logs.log(
        userId,
        "debug",
        `tick 시작: symbols=${selected.length}, tf=${params.timeframe}`
      );

      for (const sym of selected) {
        await this.processSymbol(userId, client, sym, params);
      }
    } catch (e: any) {
      this.logs.log(userId, "error", `tick 실패: ${e.message}`);
    }
  }

  // ====== ⬇️ TP/SL 계산 + 전략 변경 감지 ======

  private buildTargetCache(entry: number, params: any): TargetCache {
    const e = Math.max(1, this.n(entry));
    const feePct = this.n(params.takerFeePct);
    const tpPct = this.n(params.takeProfitPct);
    const slPct = this.n(params.stopLossPct);
    const tp = e * (1 + tpPct + feePct); // 출구 수수료 1회 포함
    const sl = e * (1 - slPct); // SL 수수료 미반영(체감손실 약간 커짐)
    return { entry: e, tp, sl, tpPct, slPct, feePct };
  }

  private refreshTargetsIfNeeded(
    key: string,
    cached: TargetCache,
    params: any,
    userId: string,
    symbol: string
  ): TargetCache {
    const feePct = this.n(params.takerFeePct);
    const tpPct = this.n(params.takeProfitPct);
    const slPct = this.n(params.stopLossPct);

    const changed =
      cached.feePct !== feePct ||
      cached.tpPct !== tpPct ||
      cached.slPct !== slPct;

    if (changed) {
      const updated = this.buildTargetCache(cached.entry, params);
      this.entryTargets.set(key, updated);
      this.logs.log(
        userId,
        "info",
        `[${symbol}] 전략 변경 감지 → TP/SL 재계산: entry=${Math.floor(
          updated.entry
        )}, tp=${Math.floor(updated.tp)}, sl=${Math.floor(
          updated.sl
        )} (tpPct=${tpPct}, slPct=${slPct}, fee=${feePct})`
      );
      return updated;
    }
    return cached;
  }

  // ====== ⬇️ 호가 가드 ======

  private vwapForUnits(
    levels: { price: number; quantity: number }[],
    units: number
  ) {
    let remain = units;
    let spentKRW = 0;
    let filled = 0;
    for (const lv of levels) {
      const p = this.n(lv.price);
      const q = this.n(lv.quantity);
      if (p <= 0 || q <= 0) continue;
      const take = Math.min(q, remain);
      spentKRW += take * p;
      filled += take;
      remain -= take;
      if (remain <= 1e-12) break;
    }
    const vwap = filled > 0 ? spentKRW / filled : Infinity;
    return { vwap, spentKRW, filled, enough: remain <= 1e-12 };
  }

  private sumKRW(levels: { price: number; quantity: number }[]) {
    return levels.reduce(
      (s, lv) => s + this.n(lv.price) * this.n(lv.quantity),
      0
    );
  }

  private async evaluateOrderbookGuard(
    client: BithumbV1Client,
    order_currency: string,
    payment_currency: string,
    side: "bid" | "ask",
    units: number,
    amountKrw: number,
    params: any
  ) {
    const ob = await client.orderbook(order_currency, payment_currency);
    const asks = (ob?.data?.asks ?? [])
      .map((x: any) => ({
        price: this.n(x.price),
        quantity: this.n(x.quantity),
      }))
      .filter((x: any) => x.price > 0 && x.quantity > 0)
      .slice(0, OB_LEVELS);
    const bids = (ob?.data?.bids ?? [])
      .map((x: any) => ({
        price: this.n(x.price),
        quantity: this.n(x.quantity),
      }))
      .filter((x: any) => x.price > 0 && x.quantity > 0)
      .slice(0, OB_LEVELS);

    const bestAsk = asks[0]?.price ?? 0;
    const bestBid = bids[0]?.price ?? 0;
    if (!bestAsk || !bestBid) {
      return {
        ok: false,
        reason: "NO_OB",
        spreadPct: 1,
        estSlippagePct: 1,
        depthFactor: 0,
        bestAsk,
        bestBid,
      };
    }

    const mid = (bestAsk + bestBid) / 2;
    const spreadPct = (bestAsk - bestBid) / mid;

    let vwap = 0;
    let estSlippagePct = 0;
    let depthKRW = 0;
    if (side === "bid") {
      const { vwap: v } = this.vwapForUnits(asks, units);
      vwap = v;
      estSlippagePct = vwap / bestAsk - 1;
      depthKRW = this.sumKRW(asks);
    } else {
      const { vwap: v } = this.vwapForUnits(bids, units);
      vwap = v;
      estSlippagePct = (bestBid - vwap) / bestBid;
      depthKRW = this.sumKRW(bids);
    }

    const depthFactor = depthKRW / Math.max(1, amountKrw);

    const passSpread = spreadPct <= this.n(params.maxSpreadPct, 0.001);
    const passSlip = estSlippagePct <= this.n(params.maxEstSlippagePct, 0.0015);
    const passDepth = depthFactor >= this.n(params.minObAskDepthKrwFactor, 2.5);

    return {
      ok: passSpread && passSlip && passDepth,
      reason: !(passSpread && passSlip && passDepth)
        ? `spread=${spreadPct.toFixed(4)}, slip=${estSlippagePct.toFixed(
            4
          )}, depth×=${depthFactor.toFixed(2)}`
        : "OK",
      spreadPct,
      estSlippagePct,
      depthFactor,
      bestAsk,
      bestBid,
    };
  }

  // ====== ⬇️ 미체결 타임아웃/재발주 ======
  private async handleStaleOrders(
    userId: string,
    client: BithumbV1Client,
    symbol: string,
    order_currency: string,
    payment_currency: string,
    priceNow: number,
    params: any,
    ctx: { reissueBid: boolean; reissueAsk: boolean; amountKrwPlan: number }
  ) {
    const timeoutBefore = new Date(Date.now() - ORDER_TIMEOUT_MS).toISOString();

    // 오래된 placed 주문 조회
    const { data: olds, error } = await this.supa.admin
      .from("bot_orders")
      .select("id, side, price, units, created_at, remote_order_id, status")
      .eq("user_id", userId)
      .eq("symbol", symbol)
      .eq("status", "placed")
      .lt("created_at", timeoutBefore)
      .order("created_at", { ascending: false });

    if (error || !olds || olds.length === 0) return;

    // 중복 제거(remote_order_id+side) + 처리건수 제한
    const seen = new Set<string>();
    const targets: any[] = [];
    for (const od of olds) {
      const key = `${od.side}:${od.remote_order_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push(od);
      if (targets.length >= STALE_CANCEL_LIMIT) break;
    }

    let didReissueBid = false;
    const cdKey = this.cdKey(userId, symbol);

    for (const od of targets) {
      // 1) 취소
      try {
        await client.cancel(
          od.side as "bid" | "ask",
          od.remote_order_id,
          order_currency,
          payment_currency
        );
        await this.supa.admin
          .from("bot_orders")
          .update({ status: "cancelled_timeout" })
          .eq("id", od.id);

        this.logs.log(
          userId,
          "warn",
          `[${symbol}] 미체결 타임아웃 → 주문취소: side=${od.side} oid=${od.remote_order_id}`
        );
      } catch (e: any) {
        this.logs.log(
          userId,
          "warn",
          `[${symbol}] 취소 실패(무시): ${e?.message || e}`
        );
      }

      // 2) 재발주: bid만, 이번 틱 1회 한정, (외부에서 전달된) reissueBid 조건일 때만
      if (od.side === "bid" && ctx.reissueBid && !didReissueBid) {
        // 쿨타임 중이면 재발주 금지
        if (this.inCooldown(this.lastBidAt, cdKey, BID_COOLDOWN_MS)) {
          this.logs.log(
            userId,
            "debug",
            `[${symbol}] 미체결 재발주(bid) 스킵: 매수 쿨타임 진행중 (${this.leftCooldown(
              this.lastBidAt,
              cdKey,
              BID_COOLDOWN_MS
            )}s 남음)`
          );
          continue;
        }

        const bal = await client.balance("ALL");
        const availKRW = this.n(bal?.data?.available_krw);
        const amtKrw = Math.min(availKRW * 0.95, this.n(params.maxPositionKrw));

        if (amtKrw >= MIN_ORDER_KRW) {
          const units = +(amtKrw / Math.max(1, priceNow)).toFixed(8);

          // 가드 적용 후 best ask 기준 재발주
          const guard = await this.evaluateOrderbookGuard(
            client,
            order_currency,
            payment_currency,
            "bid",
            units,
            amtKrw,
            params
          );
          if (!guard.ok) {
            this.logs.log(
              userId,
              "debug",
              `[${symbol}] 미체결 재발주(bid) 가드 차단: ${guard.reason}`
            );
          } else {
            const price = Math.floor(guard.bestAsk || priceNow);
            const resp = await client.place(
              order_currency,
              payment_currency,
              "bid",
              String(units),
              String(price)
            );
            if (resp.status === "0000") {
              await this.supa.admin.from("bot_orders").insert({
                user_id: userId,
                symbol,
                side: "bid",
                price,
                units,
                status: "placed",
                remote_order_id: resp.order_id,
              });
              this.lastBidAt.set(cdKey, Date.now()); // 🔽 쿨타임 시작
              this.logs.log(
                userId,
                "info",
                `[${symbol}] 미체결 재발주(bid): units=${units}, price=${price}`
              );
              didReissueBid = true;
            }
          }
        }
      }
    }
  }

  // =====================================================

  private async processSymbol(
    userId: string,
    client: BithumbV1Client,
    symbol: string,
    params: any
  ) {
    const { order_currency, payment_currency } = this.parseSymbol(symbol);
    const lc = order_currency.toLowerCase();

    try {
      // 캔들 / 현재가
      const candles = await client.candles(
        order_currency,
        payment_currency,
        params.timeframe
      );
      if (!candles || candles.status !== "0000") {
        this.logs.log(
          userId,
          "warn",
          `${symbol} 캔들 조회 실패: ${candles?.status || "NO_RESP"}`
        );
        return;
      }
      const data = candles.data;
      if (!data || data.length < params.lookbackHighMin + 2) {
        this.logs.log(
          userId,
          "debug",
          `${symbol} 캔들 부족: len=${data?.length || 0}`
        );
        return;
      }

      const lookback = data.slice(-(params.lookbackHighMin + 1), -1);
      const highs = lookback.map((x: any[]) => this.n(x[3]));
      const prevHigh = Math.max(...highs);

      const ticker = await client.ticker(order_currency, payment_currency);
      const price = this.n(ticker?.data?.closing_price);

      // 잔고 조회
      const bal = await client.balance("ALL");
      if (!bal || bal.status !== "0000") {
        this.logs.log(
          userId,
          "warn",
          `${symbol} 잔고 조회 실패: ${bal?.status || "NO_RESP"}`
        );
        return;
      }
      const b = bal.data || {};
      const qtyAvail = this.n(b[`available_${lc}`]);
      const qtyInUse = this.n(b[`in_use_${lc}`]);
      const qtyTotal = this.n(b[`total_${lc}`]) || qtyAvail + qtyInUse;

      const krwAvail = this.n(b["available_krw"]);
      const krwInUse = this.n(b["in_use_krw"]);
      const krwTotal = this.n(b["total_krw"]) || krwAvail + krwInUse;

      // 보유 판단: total 기준
      const valueKrwTotal = Math.floor(qtyTotal * price);
      const holding = valueKrwTotal >= MIN_ORDER_KRW;

      // 매수 계획
      const amountKrw = Math.min(params.maxPositionKrw, krwAvail * 0.95);
      const units = +(amountKrw / Math.max(1, price)).toFixed(8);

      // ===== 매수 임계값/신호 =====
      const boPct = this.n(params.breakoutPct);
      const feePct = this.n(params.takerFeePct);
      const thrPct = boPct + feePct * 2; // breakout + 2×fee
      const need = prevHigh * (1 + thrPct);
      const buySignal = price > need; // ⬅️ (> 유지)

      // (로그 전용) 임계값 갱신 추적
      const traceKey = `${userId}:${symbol}`;
      const traced = this.needTrace.get(traceKey);
      const prevHighChanged =
        traced && Math.floor(traced.prevHigh) !== Math.floor(prevHigh);
      const needChanged =
        traced && Math.floor(traced.need) !== Math.floor(need);
      if (!traced || prevHighChanged || needChanged) {
        const prevHighMsg = traced
          ? `${Math.floor(traced.prevHigh)}→${Math.floor(prevHigh)}`
          : `${Math.floor(prevHigh)}`;
        const needMsg = traced
          ? `${Math.floor(traced.need)}→${Math.floor(need)}`
          : `${Math.floor(need)}`;
        this.logs.log(
          userId,
          "debug",
          `[${symbol}] 매수 임계값 갱신: prevHigh ${prevHighMsg}, need ${needMsg} (thr=${this.fmtPct(
            thrPct
          )}, bo=${this.fmtPct(boPct)}, fee2=${this.fmtPct(feePct * 2)})`
        );
        this.needTrace.set(traceKey, { prevHigh, need });
      }

      // 고정형 TP/SL 캐시 보장
      const entryKey = `${userId}:${symbol}`;
      let cached = this.entryTargets.get(entryKey);

      if (holding) {
        if (!cached) {
          const { data: lastBid } = await this.supa.admin
            .from("bot_orders")
            .select("price, created_at")
            .eq("user_id", userId)
            .eq("symbol", symbol)
            .eq("side", "bid")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();

          const entryPrice = lastBid?.price
            ? Number(lastBid.price)
            : Math.max(1, price);

          cached = this.buildTargetCache(entryPrice, params);
          this.entryTargets.set(entryKey, cached);
        }
        cached = this.refreshTargetsIfNeeded(
          entryKey,
          cached!,
          params,
          userId,
          symbol
        );
      } else {
        // 미보유면 캐시 삭제
        this.entryTargets.delete(entryKey);
      }

      // 현재 TP/SL
      const tp = cached?.tp ?? Infinity;
      const sl = cached?.sl ?? -Infinity;

      // 의사결정 로그(강화)
      this.logs.log(
        userId,
        "debug",
        `[${symbol}] 가격=${Math.floor(price)}, prevHigh=${Math.floor(
          prevHigh
        )}, need>${Math.floor(need)} buySig=${buySignal ? "Y" : "N"} ` +
          `thr=${this.fmtPct(thrPct)} (bo=${this.fmtPct(
            boPct
          )} + fee2=${this.fmtPct(feePct * 2)}) ` +
          `KRW avail=${Math.floor(krwAvail)} total=${Math.floor(
            krwTotal
          )} amt=${Math.floor(amountKrw)} ` +
          `hold=${
            holding ? "Y" : "N"
          } holdValTot=${valueKrwTotal} qty a/u/t=${qtyAvail}/${qtyInUse}/${qtyTotal}`
      );

      // ==== 미체결 타임아웃/재발주 (신호 기반) ====
      const shouldSell = holding && (price >= tp || price <= sl);
      await this.handleStaleOrders(
        userId,
        client,
        symbol,
        order_currency,
        payment_currency,
        price,
        params,
        {
          // ✅ 변경: 보유 중에는 재매수 재발주 금지
          reissueBid: buySignal && !holding,
          reissueAsk: shouldSell, // (취소만, 재발주X)
          amountKrwPlan: amountKrw,
        }
      );

      // === 매수 분기 ===
      if (!holding) {
        if (!buySignal) {
          this.logs.log(
            userId,
            "debug",
            `[${symbol}] 매수 미실행: 가격<임계값 (price=${Math.floor(
              price
            )} < need=${Math.floor(need)}) ` +
              `thr=${this.fmtPct(thrPct)} (bo=${this.fmtPct(
                boPct
              )} + fee2=${this.fmtPct(feePct * 2)})`
          );
          return;
        }
        if (amountKrw < MIN_ORDER_KRW) {
          this.logs.log(
            userId,
            "debug",
            `[${symbol}] 매수 미실행: 주문 최소금액 미만 (amtKRW=${Math.floor(
              amountKrw
            )})`
          );
          return;
        }

        // 🔽 매수 쿨타임 체크
        const cdKey = this.cdKey(userId, symbol);
        if (this.inCooldown(this.lastBidAt, cdKey, BID_COOLDOWN_MS)) {
          this.logs.log(
            userId,
            "debug",
            `[${symbol}] 매수 쿨타임 진행중 → 스킵 (${this.leftCooldown(
              this.lastBidAt,
              cdKey,
              BID_COOLDOWN_MS
            )}s 남음)`
          );
          return;
        }

        // 체결 안전 가드(매수 필수)
        const guard = await this.evaluateOrderbookGuard(
          client,
          order_currency,
          payment_currency,
          "bid",
          units,
          amountKrw,
          params
        );
        if (!guard.ok) {
          this.logs.log(
            userId,
            "debug",
            `[${symbol}] 매수 가드 차단: ${guard.reason}`
          );
          return;
        }

        const buyPrice = Math.floor(guard.bestAsk || price);
        const resp = await client.place(
          order_currency,
          payment_currency,
          "bid",
          String(units),
          String(buyPrice)
        );
        if (resp.status === "0000") {
          this.logs.log(
            userId,
            "info",
            `[${symbol}] 매수 주문 제출: units=${units}, price=${buyPrice} (order_id=${resp.order_id})`
          );
          await this.supa.admin.from("bot_orders").insert({
            user_id: userId,
            symbol,
            side: "bid",
            price: buyPrice,
            units,
            status: "placed",
            remote_order_id: resp.order_id,
          });

          // 🔽 쿨타임 시작
          this.lastBidAt.set(cdKey, Date.now());

          const entryPrice = Math.max(1, buyPrice);
          const target = this.buildTargetCache(entryPrice, params);
          this.entryTargets.set(entryKey, target);
        } else {
          this.logs.log(
            userId,
            "warn",
            `[${symbol}] 매수 실패: status=${resp.status} message=${
              resp.message || ""
            }`
          );
        }
        return;
      }

      // === 매도 분기 (보유중) ===
      const valueKrwAvail = Math.floor(qtyAvail * price);
      const trigger = price >= tp ? "TP" : price <= sl ? "SL" : null;

      if (!trigger) {
        this.logs.log(
          userId,
          "debug",
          `[${symbol}] 매도 미실행: price=${Math.floor(price)} tp=${Math.floor(
            tp
          )} sl=${Math.floor(sl)} (avail=${qtyAvail}, in_use=${qtyInUse})`
        );
        return;
      }

      if (valueKrwAvail < MIN_ORDER_KRW) {
        this.logs.log(
          userId,
          "debug",
          `[${symbol}] 매도 ${trigger} 신호, 가용수량 부족(avail=${qtyAvail}) → 기존 주문 체결/타임아웃 대기`
        );
        return;
      }

      // 🔽 매도 쿨타임 (TP만 적용, SL은 즉시 실행)
      const cdKey = this.cdKey(userId, symbol);
      if (
        trigger === "TP" &&
        this.inCooldown(this.lastAskAt, cdKey, ASK_COOLDOWN_MS)
      ) {
        this.logs.log(
          userId,
          "debug",
          `[${symbol}] TP 매도 쿨타임 진행중 → 스킵 (${this.leftCooldown(
            this.lastAskAt,
            cdKey,
            ASK_COOLDOWN_MS
          )}s 남음)`
        );
        return;
      }

      // 호가 최우선가로 매도 지정가
      const ob = await client.orderbook(order_currency, payment_currency);
      const bestBid = this.n(ob?.data?.bids?.[0]?.price) || Math.floor(price);
      const sellPrice = Math.floor(bestBid);

      // SL은 가드 우회, TP는 경고
      if (trigger === "TP") {
        const guard = await this.evaluateOrderbookGuard(
          client,
          order_currency,
          payment_currency,
          "ask",
          qtyAvail,
          valueKrwAvail,
          params
        );
        if (!guard.ok) {
          this.logs.log(
            userId,
            "warn",
            `[${symbol}] TP 매도: 가드 경고(강행) ${guard.reason}`
          );
        }
      }

      const resp = await client.place(
        order_currency,
        payment_currency,
        "ask",
        String(qtyAvail),
        String(sellPrice)
      );
      if (resp.status === "0000") {
        this.logs.log(
          userId,
          "info",
          `[${symbol}] (${trigger}) 매도 주문 제출: units=${qtyAvail}, price=${sellPrice} (order_id=${resp.order_id})`
        );
        await this.supa.admin.from("bot_orders").insert({
          user_id: userId,
          symbol,
          side: "ask",
          price: sellPrice,
          units: qtyAvail,
          status: "placed",
          remote_order_id: resp.order_id,
        });

        // 🔽 TP 매도 성공 시 쿨타임 시작
        if (trigger === "TP") this.lastAskAt.set(cdKey, Date.now());
      } else {
        this.logs.log(
          userId,
          "warn",
          `[${symbol}] 매도 실패: status=${resp.status} message=${
            resp.message || ""
          }`
        );
      }
    } catch (e: any) {
      this.logs.log(userId, "error", `[${symbol}] 처리 실패: ${e.message}`);
    }
  }
}
