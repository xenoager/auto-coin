import { Injectable } from "@nestjs/common";

type LogItem = {
  ts: number;
  level: "info" | "warn" | "error" | "debug";
  msg: string;
  ctx?: any;
};

class Ring {
  private buf: LogItem[] = [];
  constructor(private cap: number) {}
  push(it: LogItem) {
    this.buf.push(it);
    if (this.buf.length > this.cap)
      this.buf.splice(0, this.buf.length - this.cap);
  }
  all() {
    return this.buf;
  }
}

@Injectable()
export class MemoryLogService {
  private map = new Map<string, Ring>();
  private CAP = 555;

  log(userId: string, level: LogItem["level"], msg: string, ctx?: any) {
    if (!this.map.has(userId)) this.map.set(userId, new Ring(this.CAP));
    this.map.get(userId)!.push({ ts: Date.now(), level, msg, ctx });
  }
  get(userId: string) {
    return this.map.get(userId)?.all() ?? [];
  }
}
