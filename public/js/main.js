async function jget(url) {
  const r = await fetch(url);
  return r.json();
}
async function jpost(url, data) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data || {}),
  });
  return r.json();
}

function fmtKRW(n) {
  try {
    return Number(n).toLocaleString("ko-KR", { maximumFractionDigits: 0 });
  } catch {
    return n;
  }
}
function fmtNum(n) {
  try {
    return Number(n).toLocaleString("ko-KR", { maximumFractionDigits: 8 });
  } catch {
    return n;
  }
}

async function initIP() {
  const r = await jget("/api/myip");
  document.getElementById("myip").innerText = r.ip || "-";
}
async function initRunStatus() {
  const r = await jget("/api/status");
  document.getElementById("runStatus").innerText = r.running
    ? "Running"
    : "Stopped";
}

async function initKeys() {
  const r = await jget("/api/keys");
  const k = document.getElementById("apiKey");
  const s = document.getElementById("apiSecret");
  if (r.apiKey) k.value = r.apiKey;
  if (r.apiSecret) s.value = r.apiSecret;
  document.getElementById("btnSaveKeys").onclick = async () => {
    if (!k.value || !s.value) {
      window._modal.show("키 입력 필요", "API Key/Secret을 입력해주세요.");
      return;
    }
    const res = await jpost("/api/keys", {
      apiKey: k.value,
      apiSecret: s.value,
    });
    if (!res.ok)
      return window._modal.show("저장 실패", res.error || "알 수 없는 오류");
    window._modal.show("저장 완료", "API 키 저장을 완료했습니다.");
    k.value = "************";
    s.value = "************";
  };
}

let logCursor = 0;
let logMaxLines = Number(localStorage.getItem("logMaxLines") || "555");
function getLogMax() {
  const v = Number(logMaxLines);
  if (!isFinite(v)) return 555;
  return Math.max(50, Math.min(v, 1000));
}

function initLogLimitUI() {
  const input = document.getElementById("logMaxInput");
  const label = document.getElementById("logMaxLabel");
  const btn = document.getElementById("btnLogMaxSave");
  if (!input || !label || !btn) return;
  input.value = String(getLogMax());
  label.textContent = "최대 " + getLogMax() + "줄";
  btn.onclick = () => {
    const v = Number(input.value);
    if (!isFinite(v)) return;
    logMaxLines = v;
    localStorage.setItem("logMaxLines", String(v));
    label.textContent = "최대 " + getLogMax() + "줄";
    // 즉시 화면 적용: 초과분 잘라내기
    const el = document.getElementById("liveLogs");
    const lines = el.textContent.split("\n");
    const limit = getLogMax();
    if (lines.length > limit + 1) {
      el.textContent = lines.slice(-limit - 1).join("\n");
    }
  };
}

async function pollLogs() {
  try {
    // 서버에도 limit 전달 (서버는 50~1000 범위로 클램프)
    const r = await jget(
      "/api/logs?since=" + logCursor + "&limit=" + getLogMax()
    );
    const el = document.getElementById("liveLogs");
    (r.items || []).forEach((it) => {
      const line =
        new Date(it.ts).toLocaleTimeString() + " [" + it.level + "] " + it.msg;
      el.textContent += line + "\n";
      // 화면 줄수 제한 유지
      const limit = getLogMax();
      const lines = el.textContent.split("\n");
      if (lines.length > limit + 1) {
        el.textContent = lines.slice(-limit - 1).join("\n");
      }
      el.scrollTop = el.scrollHeight;
      if (it.ts > logCursor) logCursor = it.ts;
    });
  } catch {}
  setTimeout(pollLogs, 1500);
}

function toNumKRW(v) {
  if (v === null || v === undefined) return 0;
  const s = String(v)
    .replace(/[^\d.-]/g, "")
    .trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

async function refreshSummary() {
  const r = await jget("/api/summary");
  if (!r.ok) {
    if (r.raw) console.warn("summary error", r.raw);
    return;
  }

  // 숫자 필드도 문자열/콤마일 수 있어 안전 파싱 사용
  const total_roi = Number(r.total_roi || 0);
  const total_pnl = toNumKRW(r.total_pnl);
  const total_buy_amount = toNumKRW(r.total_buy_amount);
  const available_krw = toNumKRW(r.available_krw);
  const total_eval = toNumKRW(r.total_eval);

  document.getElementById("sumRoi").innerText =
    (total_roi * 100).toFixed(2) + "%";
  document.getElementById("sumPnl").innerText = fmtKRW(total_pnl);
  document.getElementById("sumBuy").innerText = fmtKRW(total_buy_amount);
  document.getElementById("sumAvail").innerText = fmtKRW(available_krw);
  document.getElementById("sumEval").innerText = fmtKRW(total_eval);

  // ⬇️ 주문 합계 = 주문 가능원화 + 주문 매수금액(= total_eval 로 표기 중)
  const totalOrderKRW = available_krw + total_eval;

  // 합계 표시 엘리먼트가 없으면 생성해서 붙임(견고성)
  let totalEl = document.getElementById("sumOrderTotal");
  if (!totalEl) {
    const box = document.getElementById("summaryBox");
    if (box) {
      const row = document.createElement("div");
      row.innerHTML = '주문 합계금액: <span id="sumOrderTotal">-</span>';
      box.appendChild(row);
      totalEl = document.getElementById("sumOrderTotal");
    }
  }
  if (totalEl) totalEl.textContent = fmtKRW(totalOrderKRW);
}

async function refreshHoldings() {
  const r = await jget("/api/holdings");
  const tb = document.querySelector("#holdingsTbl tbody");
  tb.innerHTML = "";
  if (!r.ok) {
    if (r.raw) console.warn("holdings error", r.raw);
    return;
  }
  (r.items || []).forEach((x) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${x.currency}</td><td>${fmtNum(
      x.total
    )}</td><td>${fmtNum(x.in_use)}</td><td>${fmtNum(
      x.available
    )}</td><td>${fmtKRW(x.price)}</td><td>${fmtKRW(x.eval_amount)}</td>`;
    tb.appendChild(tr);
  });
}

let page = 1;
async function refreshHistory() {
  const sym = document.getElementById("histSymbol").value;
  const r = await jget(`/api/orders?page=${page}&symbol=${sym}`);
  const tb = document.querySelector("#historyTbl tbody");
  tb.innerHTML = "";
  if (!r.ok) {
    if (r.raw) console.warn("orders error", r.raw);
    return;
  }
  (r.items || []).forEach((x) => {
    const t = new Date(
      x.transaction_date || x.created_at || Date.now()
    ).toLocaleString();
    const type = x.type || x.side || "-";
    const units = x.units || x.volume || x.amount || 0;
    const price = x.price || 0;
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${t}</td><td>${type}</td><td>${units}</td><td>${fmtKRW(
      price
    )}</td>`;
    tb.appendChild(tr);
  });
  document.getElementById("pageNo").innerText = String(page);
}

async function initPager() {
  document.getElementById("prevPage").onclick = () => {
    if (page > 1) {
      page--;
      refreshHistory();
    }
  };
  document.getElementById("nextPage").onclick = () => {
    page++;
    refreshHistory();
  };
  document.getElementById("histSymbol").onchange = () => {
    page = 1;
    refreshHistory();
  };
}

async function initControls() {
  document.getElementById("btnStart").onclick = async () => {
    await jpost("/api/start");
    initRunStatus();
  };
  document.getElementById("btnStop").onclick = async () => {
    await jpost("/api/stop");
    initRunStatus();
  };
}

const DEFAULT_SYMBOLS = [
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
async function initSymbols() {
  const holder = document.getElementById("symbolTags");
  const r = await jget("/api/symbols");
  holder.innerHTML = "";
  DEFAULT_SYMBOLS.forEach((s) => {
    const checked = r.symbols.includes(s) ? "checked" : "";
    holder.insertAdjacentHTML(
      "beforeend",
      `<label class="tag"><input type="checkbox" value="${s}" ${checked}/> ${s}</label>`
    );
  });
  document.getElementById("saveSymbols").onclick = async () => {
    const sels = [
      ...holder.querySelectorAll("input[type=checkbox]:checked"),
    ].map((x) => x.value);
    const res = await jpost("/api/symbols", { symbols: sels });
    if (!res.ok)
      return window._modal.show("오류", res.error || "종목 저장 실패");
    window._modal.show("완료", "종목 저장이 완료되었습니다.");
  };
}

async function initStrategy() {
  const r = await jget("/api/strategy");
  const f = document.getElementById("strategyForm");
  Object.entries(r.params).forEach(([k, v]) => {
    const el = f.querySelector(`[name="${k}"]`);
    if (el) el.value = v;
  });
  bindStrategyCalc();

  f.onsubmit = async (e) => {
    e.preventDefault();
    const form = new FormData(f);
    const data = {};
    for (const [k, v] of form.entries()) {
      const num = Number(v);
      data[k] = isNaN(num) ? v : num;
    }
    const res = await jpost("/api/strategy", data);
    if (res.ok) window._modal.show("저장", "매매기법이 저장되었습니다.");
    else window._modal.show("오류", res.error || "저장 실패");
  };
}
function readStrategyForm() {
  const f = document.getElementById("strategyForm");
  const val = (name) =>
    Number((f.querySelector(`[name="${name}"]`) || {}).value || 0);
  return {
    timeframe: (f.querySelector('[name="timeframe"]') || {}).value || "1m",
    lookbackHighMin: val("lookbackHighMin"),
    breakoutPct: val("breakoutPct"),
    takeProfitPct: val("takeProfitPct"),
    stopLossPct: val("stopLossPct"),
    takerFeePct: val("takerFeePct"),
    maxPositionKrw: val("maxPositionKrw"),
    maxOpenPerSymbol: val("maxOpenPerSymbol"),
  };
}
function calcStrategyStats(p) {
  const b = Number(p.breakoutPct) || 0;
  const tp = Number(p.takeProfitPct) || 0;
  const sl = Number(p.stopLossPct) || 0;
  const f = Number(p.takerFeePct) || 0;
  const amt = Math.max(0, Number(p.maxPositionKrw) || 0);

  const buyThreshPrevHigh = b + 2 * f; // 이전 고점 대비 매수 문턱
  const tpFromEntry = tp + f; // 진입가 대비 TP(실제 트리거)
  const slFromEntry = -sl; // 진입가 대비 SL(실제 트리거, 수수료 미포함)

  const netTP = tp - 2 * f; // 대략 순익(수수료 2회)
  const netSL = sl + 2 * f; // 대략 순손실(수수료 2회)
  const pnlTP = amt * netTP;
  const pnlSL = amt * netSL;
  const wr = netTP + netSL > 0 ? netSL / (netTP + netSL) : null;

  return {
    buyThreshPrevHigh,
    tpFromEntry,
    slFromEntry,
    netTP,
    netSL,
    pnlTP,
    pnlSL,
    wr,
  };
}

function renderStrategyStats() {
  const p = readStrategyForm();
  const s = calcStrategyStats(p);
  const el = document.getElementById("strategyStats");
  if (!el) return;

  const pct = (x) => (x * 100).toFixed(2) + "%";
  const pct1 = (x) => (x * 100).toFixed(1) + "%";
  const krw = (x) => {
    try {
      return Number(Math.round(x)).toLocaleString("ko-KR") + "원";
    } catch {
      return x;
    }
  };

  el.innerHTML = `
    <h4 style="margin:0 0 8px;">설정값 기반 빠른 계산 (대략)</h4>
    <ul class="bullets">
      <li>매수 문턱 <b>(이전 고점 대비)</b>: <b>${pct(s.buyThreshPrevHigh)}</b>
        <span class="muted">(breakout + 2×fee)</span></li>

      <li>TP <b>(진입가 대비 · 실제 트리거)</b>: <b>${pct(s.tpFromEntry)}</b>
        <span class="muted">entry × (1 + TP + fee)</span></li>

      <li>SL <b>(진입가 대비 · 실제 트리거)</b>: <b>${pct(s.slFromEntry)}</b>
        <span class="muted">entry × (1 − SL) · SL 수수료 미포함</span></li>

      <li>TP 손익/건 <b>(수수료 반영·대략)</b>: <b>${pct(s.netTP)}</b>
        → 약 <b>${krw(s.pnlTP)}</b> <span class="muted">(TP − 2×fee)</span></li>

      <li>SL 손손실/건 <b>(수수료 반영·대략)</b>: <b>${pct(s.netSL)}</b>
        → 약 <b>${krw(s.pnlSL)}</b> <span class="muted">(SL + 2×fee)</span></li>

      <li>손익분기 승률: <b>${s.wr == null ? "-" : pct1(s.wr)}</b></li>
    </ul>
    <div class="muted" style="margin-top:6px;">
      체결 안전 가드: 스프레드 ≤ <b>${pct(p.maxSpreadPct || 0)}</b>,
      슬리피지 ≤ <b>${pct(p.maxEstSlippagePct || 0)}</b>,
      최소 깊이 = <b>${Number(p.minObAskDepthKrwFactor || 0)}×</b> 주문금액
    </div>
    <div class="note" style="margin-top:4px;">
      ※ ‘대략’ 표시는 슬리피지·호가 공백·부분 체결 등은 반영하지 않은 근사치입니다.
      Breakout은 <b>매수 문턱</b>에만 사용되며, <b>오픈 포지션의 TP/SL은 변경되지 않습니다.</b>
    </div>
  `;
}

function bindStrategyCalc() {
  const f = document.getElementById("strategyForm");
  if (!f) return;
  f.querySelectorAll("input,select").forEach((el) => {
    el.addEventListener("input", renderStrategyStats);
    el.addEventListener("change", renderStrategyStats);
  });
  renderStrategyStats();
}

window.addEventListener("load", () => {
  initIP();
  initRunStatus();
  initKeys();
  initControls();
  pollLogs();
  refreshSummary();
  refreshHoldings();
  initPager();
  refreshHistory();
  initSymbols();
  initStrategy();
  setInterval(refreshSummary, 12000);
  setInterval(refreshHoldings, 20000);
});
