import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../common/guards/auth.guard";
import { SupabaseService } from "../supabase/supabase.service";
import { TradingService } from "../trading/trading.service";
import { MemoryLogService } from "../common/logger/memory-log.service";
import { encryptJson } from "../common/utils/crypto.util";

@UseGuards(AuthGuard)
@Controller("api")
export class ApiController {
  constructor(
    private readonly supa: SupabaseService,
    private readonly trading: TradingService,
    private readonly logs: MemoryLogService
  ) {}

  @Get("myip")
  myip(@Req() req) {
    const ip = (
      req.headers["x-forwarded-for"] ||
      req.socket.remoteAddress ||
      ""
    )
      .toString()
      .split(",")[0]
      .trim();
    return { ip };
  }

  @Get("status")
  async status(@Req() req) {
    const userId = req.session.user.id;
    const { data } = await this.supa.admin
      .from("trading_state")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    return { running: !!data?.is_running };
  }

  @Post("start")
  async start(@Req() req) {
    const userId = req.session.user.id;
    await this.trading.start(userId);
    return { ok: true };
  }

  @Post("stop")
  async stop(@Req() req) {
    const userId = req.session.user.id;
    await this.trading.stop(userId);
    return { ok: true };
  }

  @Get("keys")
  async getKeys(@Req() req) {
    const userId = req.session.user.id;
    const k = await this.trading.getKeys(userId);
    const masked = {
      apiKey: k.apiKey ? "************" : "",
      apiSecret: k.apiSecret ? "************" : "",
    };
    return masked;
  }

  @Post("keys")
  async saveKeys(@Req() req, @Body() body) {
    const userId = req.session.user.id;
    const { apiKey, apiSecret } = body;
    if (!apiKey || !apiSecret) {
      return { ok: false, error: "API 키 또는 시크릿이 비어 있습니다." };
    }
    const keyEnc = encryptJson({ value: apiKey });
    const secEnc = encryptJson({ value: apiSecret });
    const { error } = await this.supa.admin
      .from("profiles")
      .update({
        api_key_enc: keyEnc,
        api_secret_enc: secEnc,
        updated_at: new Date().toISOString(),
      })
      .eq("id", userId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  }

  @Get("logs")
  async getLogs(
    @Req() req,
    @Query("since") since?: string,
    @Query("limit") limit?: string
  ) {
    const userId = req.session?.user?.id;
    if (!userId) return { items: [] }; // 비로그인 시 빈 결과
    const all = this.logs.get(userId);
    let arr = all;
    const n = parseInt(since || "0", 10);
    if (n > 0) arr = all.filter((x) => x.ts > n);
    const lim = Math.max(
      50,
      Math.min(parseInt(limit || "555", 10) || 555, 1000)
    );
    return { items: arr.slice(-lim) };
  }

  @Post("symbols")
  async setSymbols(@Req() req, @Body() body) {
    const userId = req.session.user.id;
    let { symbols } = body;
    if (!Array.isArray(symbols)) symbols = [];
    const { error } = await this.supa.admin.from("trading_state").upsert({
      user_id: userId,
      selected_symbols: symbols,
      updated_at: new Date().toISOString(),
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  }

  @Get("symbols")
  async getSymbols(@Req() req) {
    const userId = req.session.user.id;
    const { data } = await this.supa.admin
      .from("trading_state")
      .select("selected_symbols")
      .eq("user_id", userId)
      .maybeSingle();
    const symbols = data?.selected_symbols ?? [
      "BTC_KRW",
      "ETH_KRW",
      "XRP_KRW",
      "SOL_KRW",
      "USDT_KRW",
    ];
    return { symbols };
  }

  @Get("summary")
  async summary(@Req() req) {
    const userId = req.session.user.id;
    const keys = await this.trading.decryptKeys(userId);
    if (!keys) return { ok: false, error: "키 없음" };
    const { BithumbV1Client } = await import("../trading/bithumb.client");
    const client = new BithumbV1Client(keys.apiKey, keys.apiSecret, "0");
    const bal = await client.balance("ALL");
    if (!bal || bal.status !== "0000")
      return { ok: false, error: "잔고 조회 실패", raw: bal };
    const b = bal.data || {};
    const availKrw = parseFloat(b["available_krw"] || "0");
    const coins = [
      "BTC",
      "ETH",
      "XRP",
      "SOL",
      "ADA",
      "DOGE",
      "TRX",
      "BCH",
      "DOT",
      "USDT",
    ];
    let totalBuy = 0;
    let totalEval = 0;
    for (const c of coins) {
      const amt = parseFloat(b[`total_${c.toLowerCase()}`] || "0");
      if (amt > 0) {
        const t = await client.ticker(c, "KRW");
        const price = parseFloat(t.data.closing_price);
        totalEval += amt * price;
      }
    }
    const pnl = totalEval - totalBuy;
    const roi = totalBuy > 0 ? pnl / totalBuy : 0;
    return {
      ok: true,
      total_roi: roi,
      total_pnl: pnl,
      total_buy_amount: totalBuy,
      available_krw: availKrw,
      total_eval: totalEval,
    };
  }

  @Get("holdings")
  async holdings(@Req() req) {
    const userId = req.session.user.id;
    const keys = await this.trading.decryptKeys(userId);
    if (!keys) return { ok: false, error: "키 없음" };
    const { BithumbV1Client } = await import("../trading/bithumb.client");
    const client = new BithumbV1Client(keys.apiKey, keys.apiSecret, "0");
    const bal = await client.balance("ALL");
    if (!bal || bal.status !== "0000")
      return { ok: false, error: "잔고 조회 실패", raw: bal };
    const b = bal.data || {};
    const coins = [
      "BTC",
      "ETH",
      "XRP",
      "SOL",
      "ADA",
      "DOGE",
      "TRX",
      "BCH",
      "DOT",
      "USDT",
    ];
    const rows = [];
    for (const c of coins) {
      const total = parseFloat(b[`total_${c.toLowerCase()}`] || "0");
      if (total > 0) {
        const avail = parseFloat(b[`available_${c.toLowerCase()}`] || "0");
        const inuse = parseFloat(b[`in_use_${c.toLowerCase()}`] || "0");
        const tk = await client.ticker(c, "KRW");
        const price = parseFloat(tk.data.closing_price);
        rows.push({
          currency: c,
          total,
          available: avail,
          in_use: inuse,
          price,
          eval_amount: total * price,
        });
      }
    }
    return { ok: true, items: rows };
  }
  @Get("orders")
  async orders(
    @Req() req,
    @Query("page") page = "1",
    @Query("symbol") symbol = "BTC_KRW"
  ) {
    const userId = req.session.user.id;
    const keys = await this.trading.decryptKeys(userId);
    if (!keys) return { ok: false, error: "키 없음" };
    const { BithumbV1Client } = await import("../trading/bithumb.client");
    const client = new BithumbV1Client(keys.apiKey, keys.apiSecret, "0");
    const [order_currency, payment_currency] = (symbol || "BTC_KRW").split("_");
    const count = 10;
    const offset = (parseInt(page, 10) - 1) * count;
    const resp = await client.userTransactions(
      order_currency,
      payment_currency,
      offset,
      count,
      0
    );
    if (resp.status && resp.status !== "0000")
      return { ok: false, error: "거래내역 조회 실패", raw: resp };
    return { ok: true, page: parseInt(page, 10), items: resp.data || [] };
  }

  @Get("strategy")
  async getStrategy(@Req() req) {
    const userId = req.session.user.id;
    const s = await this.trading["strat"].get(userId);
    return { ok: true, params: s };
  }

  @Post("strategy")
  async saveStrategy(@Req() req, @Body() body) {
    const userId = req.session.user.id;
    const s = await this.trading["strat"].set(userId, body || {});
    return { ok: true, params: s };
  }

  @Get("diag")
  async diag(@Req() req) {
    const userId = req.session.user.id;
    const { data } = await this.supa.admin
      .from("trading_state")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    const lastTickAt = this.trading.lastTickAt.get(userId) || null;
    return {
      running: !!data?.is_running,
      tick_interval_ms: data?.tick_interval_ms ?? 15000,
      lastTickAt,
    };
  }
}
