-- 필요하면 pgcrypto (uuid 생성 등에 사용)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

--------------------------------------------------
-- 1. profiles
--------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id             uuid        PRIMARY KEY,
  email          text        UNIQUE NOT NULL,
  paid_verified  boolean     NOT NULL DEFAULT false,
  api_key_enc    jsonb,
  api_secret_enc jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

--------------------------------------------------
-- 2. trading_state
--------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trading_state (
  user_id          uuid        PRIMARY KEY
                               REFERENCES public.profiles(id)
                               ON DELETE CASCADE,
  is_running       boolean     NOT NULL DEFAULT false,
  selected_symbols text[]      NOT NULL DEFAULT
                  ARRAY['BTC_KRW','ETH_KRW','XRP_KRW','SOL_KRW','USDT_KRW'],
  tick_interval_ms integer     NOT NULL DEFAULT 15000,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

--------------------------------------------------
-- 3. strategies
--------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strategies (
  user_id    uuid        PRIMARY KEY
                         REFERENCES public.profiles(id)
                         ON DELETE CASCADE,
  name       text        NOT NULL DEFAULT 'single',
  params     jsonb       NOT NULL DEFAULT jsonb_build_object(
                'timeframe', '1m',
                'lookbackHighMin', 20,
                'breakoutPct', 0.0025,
                'takeProfitPct', 0.006,
                'stopLossPct', 0.0035,
                'takerFeePct', 0.0015,
                'maxPositionKrw', 20000,
                'maxOpenPerSymbol', 1,
                -- 최근 추가한 필드들
                'maxSpreadPct', 0.0010,
                'maxEstSlippagePct', 0.0015,
                'minObAskDepthKrwFactor', 2.5
              ),
  updated_at timestamptz NOT NULL DEFAULT now()
);

--------------------------------------------------
-- 4. bot_orders
--------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bot_orders (
  id              bigserial   PRIMARY KEY,
  user_id         uuid        NOT NULL
                              REFERENCES public.profiles(id)
                              ON DELETE CASCADE,
  symbol          text        NOT NULL,
  side            text        NOT NULL,
  price           numeric,
  units           numeric,
  status          text,
  remote_order_id text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

--------------------------------------------------
-- 5. 보조 인덱스 (옵션이지만 강추)
--------------------------------------------------

-- 유저별 주문 + 시간순 정렬 조회용
CREATE INDEX IF NOT EXISTS idx_bot_orders_user_created
    ON public.bot_orders (user_id, created_at DESC);

-- 심볼 + 상태별 주문 조회용
CREATE INDEX IF NOT EXISTS idx_bot_orders_symbol_status
    ON public.bot_orders (symbol, status);
