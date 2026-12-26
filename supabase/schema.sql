-- ============================================================================
-- Royal Cup POA — Schema Oficial de Producao para Supabase (PostgreSQL)
-- ============================================================================
-- Como aplicar:
-- 1. Acesse o painel do seu projeto no Supabase -> SQL Editor -> New query
-- 2. Cole todo este script e clique em Run
-- 3. Nenhuma chave privada deve ir para o GitHub: cadastre SUPABASE_URL e
--    SUPABASE_SERVICE_ROLE_KEY apenas nas variaveis de ambiente do Render.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.registrations (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  age INTEGER NOT NULL CHECK (age >= 18 AND age <= 90),
  phone TEXT NOT NULL,
  jersey_number INTEGER NOT NULL CHECK (jersey_number >= 0 AND jersey_number <= 99),
  team_name TEXT NOT NULL,
  team_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  accepted_regulation BOOLEAN NOT NULL DEFAULT TRUE,
  accepted_privacy BOOLEAN NOT NULL DEFAULT TRUE,
  goals INTEGER NOT NULL DEFAULT 0 CHECK (goals >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payment_status TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (payment_status IN ('awaiting_payment', 'under_review', 'paid', 'not_found')),
  payment_amount_cents INTEGER NOT NULL DEFAULT 4000 CHECK (payment_amount_cents > 0),
  payment_ref TEXT NOT NULL UNIQUE,
  payment_token_hash TEXT NOT NULL,
  payment_payer_name TEXT,
  payment_receipt_ref TEXT,
  payment_payer_bank TEXT,
  payment_notified_at TIMESTAMPTZ,
  payment_confirmed_at TIMESTAMPTZ,
  payment_confirmed_by TEXT,
  payment_transaction_id TEXT,
  payment_rejected_at TIMESTAMPTZ,
  payment_rejected_by TEXT,
  payment_rejection_reason TEXT,
  has_receipt BOOLEAN NOT NULL DEFAULT FALSE,
  payment_receipt_original_name TEXT,
  payment_receipt_mime TEXT,
  payment_receipt_uploaded_at TIMESTAMPTZ,
  payment_recovery_requested BOOLEAN NOT NULL DEFAULT FALSE,
  payment_recovery_requested_at TIMESTAMPTZ,
  payment_recovery_note TEXT,
  payment_linked_manually BOOLEAN NOT NULL DEFAULT FALSE,
  payment_history JSONB NOT NULL DEFAULT '[]'::JSONB
);

CREATE INDEX IF NOT EXISTS idx_registrations_created_at
  ON public.registrations (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_registrations_payment_status
  ON public.registrations (payment_status);

CREATE INDEX IF NOT EXISTS idx_registrations_payment_ref
  ON public.registrations (UPPER(payment_ref));

-- Protecao no banco de dados contra uso do mesmo EndToEnd ID / transacao Pix
-- em duas inscricoes diferentes
CREATE UNIQUE INDEX IF NOT EXISTS idx_registrations_unique_tx_id
  ON public.registrations (UPPER(payment_transaction_id))
  WHERE payment_transaction_id IS NOT NULL AND payment_transaction_id <> '';

-- Comprovantes Pix privados (armazenados separadamente da listagem principal;
-- nunca expostos publicamente)
CREATE TABLE IF NOT EXISTS public.payment_receipts (
  registration_id TEXT PRIMARY KEY REFERENCES public.registrations(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_base64 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 4194304),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Configuracoes publicas de contato, regulamento e data de abertura
CREATE TABLE IF NOT EXISTS public.site_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  settings_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Configuracao de recebimento Pix / valor da taxa
CREATE TABLE IF NOT EXISTS public.payment_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  config_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- Seguranca (Row Level Security):
-- Bloqueia totalmente acesso direto via chaves publicas (anon / authenticated).
-- Somente o backend autenticado no Render (service_role) le/escreve nestas tabelas.
-- ============================================================================
ALTER TABLE public.registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_config ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.registrations FROM anon, authenticated;
REVOKE ALL ON TABLE public.payment_receipts FROM anon, authenticated;
REVOKE ALL ON TABLE public.site_settings FROM anon, authenticated;
REVOKE ALL ON TABLE public.payment_config FROM anon, authenticated;

-- Atualizacao idempotente para bancos ja criados anteriormente (preserva todos os registros)
ALTER TABLE public.registrations
  DROP CONSTRAINT IF EXISTS registrations_payment_status_check;

ALTER TABLE public.registrations
  ADD CONSTRAINT registrations_payment_status_check
  CHECK (payment_status IN ('awaiting_payment', 'under_review', 'paid', 'not_found'));
