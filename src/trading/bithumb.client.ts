import axios from "axios";
import * as crypto from "crypto";
import * as qs from "querystring";

type ClientType = "0" | "1" | "2"; // 0: ASCII 0, 1: ASCII 1, 2: ';'

export class BithumbV1Client {
  constructor(
    private apiKey: string,
    private apiSecret: string,
    private clientType: ClientType = "0"
  ) {}

  private nonce(): string {
    // 빗썸 1.0 사양: 밀리초(ms) 문자열
    return Date.now().toString();
  }

  private sign(endpoint: string, params: Record<string, any>) {
    // endpoint를 body 첫 필드로 포함해야 함 (문서/사례상 순서 중요)
    const payload = { endpoint, ...params };
    const strData = qs.stringify(payload);

    const sep =
      this.clientType === "2"
        ? ";"
        : this.clientType === "1"
        ? String.fromCharCode(1)
        : String.fromCharCode(0);
    const nonce = this.nonce();

    // 데이터 포맷: endpoint + <sep> + querystring + <sep> + nonce
    const msg = endpoint + sep + strData + sep + nonce;

    // Api-Sign: HMAC-SHA512 결과(HEX 문자열)를 Base64 인코딩
    const hmac = crypto.createHmac("sha512", this.apiSecret);
    hmac.update(Buffer.from(msg, "utf8"));
    const hex = hmac.digest("hex");
    const apiSign = Buffer.from(hex, "utf8").toString("base64");

    const headers = {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "Api-Key": this.apiKey,
      "Api-Nonce": nonce,
      "Api-Sign": apiSign,
      // 선택: 구분자 유형
      "api-client-type": this.clientType,
    };
    return { headers, body: strData };
  }

  private async post<T = any>(endpoint: string, params: Record<string, any>) {
    const { headers, body } = this.sign(endpoint, params);
    const url = `https://api.bithumb.com${endpoint}`;
    try {
      const res = await axios.post(url, body, { headers, timeout: 12000 });
      return res.data as T;
    } catch (err: any) {
      const data = err?.response?.data;
      if (data) return data; // 서버 에러 JSON 그대로 상위로 전달
      throw err;
    }
  }

  // ===== 공개 API =====
  async ticker(order_currency: string, payment_currency: string) {
    const url = `https://api.bithumb.com/public/ticker/${order_currency}_${payment_currency}`;
    const res = await axios.get(url, { timeout: 10000 });
    return res.data;
  }

  async candles(
    order_currency: string,
    payment_currency: string,
    interval: "1m" | "3m" | "5m" | "10m" | "30m" | "1h" | "6h" | "12h" | "24h"
  ) {
    const url = `https://api.bithumb.com/public/candlestick/${order_currency}_${payment_currency}/${interval}`;
    const res = await axios.get(url, { timeout: 10000 });
    return res.data;
  }

  // ⬇️ 추가: 공개 호가
  async orderbook(order_currency: string, payment_currency: string) {
    const url = `https://api.bithumb.com/public/orderbook/${order_currency}_${payment_currency}`;
    const res = await axios.get(url, { timeout: 8000 });
    return res.data;
  }

  // ===== 인증 API =====
  async balance(currency: string = "ALL") {
    return this.post("/info/balance", { currency });
  }

  async place(
    order_currency: string,
    payment_currency: string,
    type: "bid" | "ask",
    units: string,
    price: string
  ) {
    return this.post("/trade/place", {
      order_currency,
      payment_currency,
      type,
      units,
      price,
    });
  }

  // ⬇️ 주어진 시그니처 유지 (type 우선)
  async cancel(
    type: "bid" | "ask",
    order_id: string,
    order_currency: string,
    payment_currency: string
  ) {
    return this.post("/trade/cancel", {
      type,
      order_id,
      order_currency,
      payment_currency,
    });
  }

  // ⬇️ 선택: 주문 상세 (부분/잔량 확인용)
  async orderDetail(
    order_currency: string,
    payment_currency: string,
    order_id: string
  ) {
    return this.post("/info/order_detail", {
      order_currency,
      payment_currency,
      order_id,
    });
  }

  async orders(
    type: "bid" | "ask" | undefined,
    order_currency: string,
    payment_currency: string,
    count = 50
  ) {
    const p: any = { order_currency, payment_currency, count };
    if (type) p.type = type;
    return this.post("/info/orders", p);
  }

  async userTransactions(
    order_currency: string,
    payment_currency: string,
    offset = 0,
    count = 20,
    searchGb = 0
  ) {
    return this.post("/info/user_transactions", {
      order_currency,
      payment_currency,
      offset,
      count,
      searchGb,
    });
  }
}
