-- ============================================================================
-- Royal Cup POA — Schema Oficial de Producao para Supabase (PostgreSQL)
-- ============================================================================
-- Como aplicar:
-- 1. Acesse o painel do seu projeto no Supabase -> SQL Editor -> New query
-- 2. Cole todo este script e clique em Run
-- 3. Nenhuma chave privada deve ir para o GitHub: cadastre SUPABASE_URL e
--    SUPABASE_SERVICE_ROLE_KEY apenas nas variaveis de ambiente privadas do Render.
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

-- Comprovantes Pix privados (metadados + referencia privada ao bucket ou conteudo
-- privado; nunca expostos publicamente)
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
-- Seguranca (Row Level Security + Revogacao Total de Acesso Publico):
-- Bloqueia totalmente acesso direto via chaves publicas (PUBLIC / anon / authenticated).
-- Somente o backend autenticado no Render (service_role) le/escreve nestas tabelas.
-- ============================================================================
ALTER TABLE public.registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registrations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_receipts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.payment_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_config FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.registrations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.payment_receipts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.site_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.payment_config FROM PUBLIC, anon, authenticated;

-- Politicas explicitas de bloqueio total para roles de cliente (anon / authenticated)
DROP POLICY IF EXISTS "deny_client_access_registrations" ON public.registrations;
CREATE POLICY "deny_client_access_registrations"
  ON public.registrations
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "deny_client_access_payment_receipts" ON public.payment_receipts;
CREATE POLICY "deny_client_access_payment_receipts"
  ON public.payment_receipts
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "deny_client_access_site_settings" ON public.site_settings;
CREATE POLICY "deny_client_access_site_settings"
  ON public.site_settings
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "deny_client_access_payment_config" ON public.payment_config;
CREATE POLICY "deny_client_access_payment_config"
  ON public.payment_config
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- ============================================================================
-- Armazenamento Privado de Comprovantes (Supabase Storage — Bucket Privado)
-- Bucket "payment-receipts" configurado como public = false, limite 4 MB e
-- restrito exclusivamente ao backend (service_role). Nenhuma URL publica existe.
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'payment-receipts',
  'payment-receipts',
  false,
  4194304,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Nota: no Supabase, storage.objects ja vem com RLS ativo por padrao;
-- em um bucket privado (public = false) sem politicas permissivas,
-- anon e authenticated ja nao possuem nenhum acesso. O bloco abaixo
-- adiciona ainda a politica restritiva explicita quando permitido.
DO $$
BEGIN
  DROP POLICY IF EXISTS "deny_client_access_payment_receipts_bucket" ON storage.objects;
  CREATE POLICY "deny_client_access_payment_receipts_bucket"
    ON storage.objects
    AS RESTRICTIVE
    FOR ALL
    TO anon, authenticated
    USING (bucket_id <> 'payment-receipts')
    WITH CHECK (bucket_id <> 'payment-receipts');
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Bucket privado payment-receipts protegido pelo RLS padrao do Supabase Storage.';
END $$;

-- Atualizacao idempotente para bancos ja criados anteriormente (preserva todos os registros)
ALTER TABLE public.registrations
  DROP CONSTRAINT IF EXISTS registrations_payment_status_check;

ALTER TABLE public.registrations
  ADD CONSTRAINT registrations_payment_status_check
  CHECK (payment_status IN ('awaiting_payment', 'under_review', 'paid', 'not_found'));

-- ============================================================================
-- Notificacoes Administrativas Privadas (EXCLUSIVO PARA OS 2 ADMINISTRADORES)
-- Armazena contatos privados dos 2 administradores e o log de cada envio
-- (e-mail + WhatsApp), com bloqueio total via RLS para clientes publicos
-- e indice unico parcial para impedir notificacoes duplicadas.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.admin_notification_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  admin1_email TEXT NOT NULL DEFAULT '',
  admin1_whatsapp TEXT NOT NULL DEFAULT '',
  admin2_email TEXT NOT NULL DEFAULT '',
  admin2_whatsapp TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS public.admin_notification_logs (
  id TEXT PRIMARY KEY,
  dedup_key TEXT NOT NULL,
  registration_id TEXT REFERENCES public.registrations(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('registration_created', 'receipt_attached', 'test')),
  recipient_slot TEXT NOT NULL CHECK (recipient_slot IN ('admin1', 'admin2')),
  channel TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
  attempt_number INTEGER NOT NULL DEFAULT 1 CHECK (attempt_number >= 1),
  provider TEXT NOT NULL DEFAULT '',
  provider_message_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);

-- Atualizacao idempotente caso a tabela ja exista
ALTER TABLE public.admin_notification_logs
  ADD COLUMN IF NOT EXISTS attempt_number INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_admin_notification_logs_created_at
  ON public.admin_notification_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_notification_logs_registration_id
  ON public.admin_notification_logs (registration_id);

CREATE INDEX IF NOT EXISTS idx_admin_notification_logs_retry_lookup
  ON public.admin_notification_logs (status, created_at DESC)
  WHERE event_type <> 'test';

-- Impede envio duplicado para o mesmo evento/inscricao/administrador/canal
-- enquanto permite reenvio seguro de notificacoes com status = 'failed'
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_notification_logs_unique_dedup
  ON public.admin_notification_logs (dedup_key)
  WHERE event_type <> 'test' AND status IN ('pending', 'sent');

ALTER TABLE public.admin_notification_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notification_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notification_logs FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_notification_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.admin_notification_logs FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "deny_client_access_admin_notification_settings" ON public.admin_notification_settings;
CREATE POLICY "deny_client_access_admin_notification_settings"
  ON public.admin_notification_settings
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "deny_client_access_admin_notification_logs" ON public.admin_notification_logs;
CREATE POLICY "deny_client_access_admin_notification_logs"
  ON public.admin_notification_logs
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- Atualiza o cache de schema do PostgREST imediatamente
NOTIFY pgrst, 'reload schema';
