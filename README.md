
# 빗썸 자동매매 봇 (Bithumb Auto Trading Bot)

NestJS + Supabase 기반으로 동작하는 빗썸(Bithumb) 코인 자동매매 백엔드 서비스입니다.  
호가/체결 데이터를 바탕으로 **조건 매수·매도**, **익절/손절**, **전략별 백테스트** 등을 지원하도록 설계되었습니다.

> ⚠️ 이 프로젝트는 **개인 연구 및 실험용**입니다.  
> 실제 운용 시에는 반드시 소액으로 충분한 테스트 후 사용하세요.  
> 모든 손익 책임은 사용자에게 있습니다.

---

## 주요 기능

- 📈 **빗썸 시세/체결 데이터 수집**
  - 빗썸 REST/Open API를 통해 Ticker, Orderbook, Recent Trades 주기적 수집
  - 전략에 필요한 최소 데이터만 저장하도록 설계

- 🤖 **자동 매수/매도 전략 실행**
  - 조건부 진입: 특정 가격/변동률/거래량 조건 충족 시 매수
  - 익절/손절: 목표 수익률/손실률 도달 시 자동 매도
  - 반복 매매 전략(스캘핑/박스권 등) 확장 가능

- 📊 **주문/체결 로그 관리**
  - `bot_orders` 테이블에 모든 주문, 체결, 취소 이력 저장
  - 전략별 PnL, 승률, 최대낙폭 등 통계 계산 가능

- 🕒 **스케줄러 기반 자동 실행**
  - NestJS `@Schedule` / CronJob으로
    - 시세 수집
    - 전략 평가
    - 주문 실행
    를 주기적으로 수행

- 🔐 **환경 변수 기반 멀티 계정/멀티 전략 지원**
  - `.env` 설정만으로 다른 계정/전략 구분 가능

---

## 기술 스택

- **Backend Framework**: [NestJS](https://nestjs.com/)
- **Database**: Supabase (PostgreSQL)
- **ORM**: Prisma (사용 중인 경우)
- **Deploy**: Koyeb / Railway / 기타 Node 호스팅
- **Language**: TypeScript
- **External API**: Bithumb Open API

---

## 프로젝트 구조 (예시)

> 실제 폴더 구조에 맞게 수정해서 사용하세요.

```bash
.
├── src
│   ├── app.module.ts
│   ├── main.ts
│   ├── config
│   │   └── config.module.ts
│   ├── common
│   │   ├── filters
│   │   └── interceptors
│   ├── bithumb
│   │   ├── bithumb.module.ts
│   │   ├── bithumb.service.ts        # 빗썸 API 호출
│   │   └── bithumb.client.ts         # 실제 HTTP 클라이언트
│   ├── strategy
│   │   ├── strategy.module.ts
│   │   ├── strategy.service.ts       # 매수/매도 조건 로직
│   │   └── dto
│   ├── orders
│   │   ├── orders.module.ts
│   │   ├── orders.service.ts         # 주문 생성/상태 관리
│   │   └── orders.repository.ts
│   ├── scheduler
│   │   ├── scheduler.module.ts
│   │   └── scheduler.service.ts      # Cron Job 설정
│   └── db
│       ├── prisma.service.ts
│       └── migrations/               # (Prisma 사용 시)
├── prisma
│   └── schema.prisma                 # (사용 중인 경우)
├── package.json
├── tsconfig.json
├── .env.example
└── README.md
```

---

## 데이터베이스 개요

Supabase(PostgreSQL)에 다음과 같은 핵심 테이블을 사용합니다.  
(실제 컬럼 구조에 맞게 수정하세요.)

### `bot_orders` (주문/체결 기록 테이블)

| 컬럼명              | 타입          | 설명                             |
|---------------------|---------------|----------------------------------|
| `id`                | bigint (PK)   | 주문 고유 ID                     |
| `symbol`            | text          | 종목 코드 (예: `BTC_KRW`)        |
| `side`              | text          | `BUY` / `SELL`                   |
| `price`             | numeric       | 주문 가격                        |
| `qty`               | numeric       | 주문 수량                        |
| `status`            | text          | `NEW` / `FILLED` / `CANCELED` 등 |
| `strategy_name`     | text          | 어떤 전략으로 진입했는지         |
| `profit_rate`       | numeric       | 실현 수익률(%)                   |
| `created_at`        | timestamptz   | 주문 생성 시각                   |
| `updated_at`        | timestamptz   | 마지막 상태 변경 시각            |

필요 시 `bot_positions`, `price_snapshots`, `strategy_logs` 등으로 확장 가능합니다.

---

## 사전 준비

### 1. 필수 설치

- Node.js (LTS 권장)
- npm 또는 yarn / pnpm
- Supabase 프로젝트 및 Postgres DB
- 빗썸 API 키

### 2. 환경 변수 설정

`.env` 파일을 프로젝트 루트에 생성합니다.  
(아래는 예시이므로 실제 키/URL에 맞게 수정하세요.)

```bash
# 서버 기본 설정
PORT=3000
SESSION_SECRET=sess_7f5d7c3a2a1f4c86b1e9b3c7d2f4a6e8_4f3b2c1d9e8f7a6b5c4d3e2f1a0b9c81
APP_ENC_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde1

SUPABASE_URL=값입력
SUPABASE_ANON_KEY=값입력
SUPABASE_SERVICE_ROLE_KEY=값입력

LOG_RING_CAP=555
```

`.env.example` 파일도 만들어 두면 협업/배포에 편합니다.


### 개발 서버 실행

```bash
# 개발 모드
npm run start:dev

# 프로덕션 빌드 후 실행
npm run build
npm run start:prod
```

서버가 정상적으로 실행되면 기본적으로 `http://localhost:3000` 에서 API를 사용할 수 있습니다.

---

## 주요 모듈 설명

### 1. Bithumb 모듈 (`bithumb`)

- 빗썸 Open API 호출 담당
- 예시 기능:
  - 현재가 조회
  - 호가/체결 정보 조회
  - 실제 주문 생성/취소

```ts
// 예시: bithumb.service.ts
getTicker(symbol: string) {...}
getOrderBook(symbol: string) {...}
createOrder(params: CreateOrderDto) {...}
cancelOrder(orderId: string) {...}
```

---

### 2. Strategy 모듈 (`strategy`)

- 매수/매도 조건을 정의하는 핵심 로직
- 예시:
  - 특정 % 이상 하락 후 거래량이 터질 경우 진입
  - N틱 이상 상승 시 trailing-stop 으로 익절
  - 손절 라인 도달 시 시장가 강제 청산

```ts
// 예시: strategy.service.ts
evaluateEntry(symbol: string): StrategyDecision {...}
evaluateExit(position: Position): StrategyDecision {...}
```

---

### 3. Scheduler 모듈 (`scheduler`)

- Cron Job 기반으로 정기 실행

예시:

- 매 초/분마다 시세 수집
- 일정 주기마다 전략 평가 및 주문 실행

```ts
// 예시: scheduler.service.ts
@Cron('*/5 * * * * *')
handlePricePolling() {...}

@Cron('* * * * *')
handleStrategyTick() {...}
```

---

## 배포 (예시: Koyeb)

> 실제 사용 중인 플랫폼에 맞게 수정하세요.

1. GitHub 저장소와 Koyeb 연동
2. `Dockerfile` 또는 Node 환경으로 빌드 설정
3. 빌드 & 실행 커맨드 설정
   ```bash
   npm install
   npm run build
   npm run start:prod
   ```
4. Koyeb 환경 변수 탭에 `.env` 값 입력
5. Deploy 후 로그 탭을 통해 정상 실행 여부 확인

---

## 리스크 및 주의사항

- 암호화폐/코인 투자는 **원금 손실** 및 **전액 손실** 가능성이 있습니다.
- API 오류, 네트워크 장애, 거래소 정책 변경 등으로 인해
  - 주문 지연
  - 중복 주문
  - 손절 실패
  등의 문제가 발생할 수 있습니다.
- 본 코드는 **참고용**이며, 운영 전 충분한 모의 테스트를 진행해야 합니다.

---