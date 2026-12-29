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

-- ============================================================================
-- Edicoes do Campeonato, Distribuicao Alternada (Round Robin) e Participacao
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.championship_editions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  edition_number INTEGER NOT NULL CHECK (edition_number >= 1),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  next_admin_slot TEXT NOT NULL DEFAULT 'admin1' CHECK (next_admin_slot IN ('admin1', 'admin2')),
  assignment_sequence INTEGER NOT NULL DEFAULT 0 CHECK (assignment_sequence >= 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  ended_by TEXT,
  archived_summary JSONB NOT NULL DEFAULT '{}'::JSONB
);

-- Garante atomicamente que exista no maximo 1 edicao ativa por vez
CREATE UNIQUE INDEX IF NOT EXISTS idx_championship_editions_single_active
  ON public.championship_editions ((1))
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_championship_editions_number
  ON public.championship_editions (edition_number DESC);

-- Cria a edicao inicial ativa caso ainda nao exista nenhuma
INSERT INTO public.championship_editions (
  id,
  name,
  edition_number,
  status,
  next_admin_slot,
  assignment_sequence,
  started_at
)
SELECT
  'ed_initial',
  'Royal Cup POA — Edição 1',
  1,
  'active',
  'admin1',
  0,
  NOW()
WHERE NOT EXISTS (
  SELECT 1 FROM public.championship_editions
);

-- Novas colunas nao destrutivas em public.registrations
ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS championship_id TEXT REFERENCES public.championship_editions(id) ON DELETE RESTRICT;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS assigned_admin_slot TEXT;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS assigned_admin_order INTEGER;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS participated_in_games BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS participated_confirmed_at TIMESTAMPTZ;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS participated_confirmed_by TEXT;

ALTER TABLE public.registrations
  DROP CONSTRAINT IF EXISTS registrations_assigned_admin_slot_check;

ALTER TABLE public.registrations
  ADD CONSTRAINT registrations_assigned_admin_slot_check
  CHECK (assigned_admin_slot IS NULL OR assigned_admin_slot IN ('admin1', 'admin2'));

CREATE INDEX IF NOT EXISTS idx_registrations_championship_id
  ON public.registrations (championship_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_registrations_assigned_admin
  ON public.registrations (championship_id, assigned_admin_slot);

CREATE INDEX IF NOT EXISTS idx_registrations_participated
  ON public.registrations (participated_in_games, championship_id);

-- Backfill idempotente: vincula inscricoes antigas a edicao ativa e distribui
-- em ordem cronologica alternada (Manoela -> Arthur -> Manoela -> Arthur...)
-- apenas para registros que ainda nao possuem administrador atribuido
DO $$
DECLARE
  v_active_id TEXT;
  v_seq INTEGER;
  v_rec RECORD;
  v_slot TEXT;
BEGIN
  SELECT id, assignment_sequence
    INTO v_active_id, v_seq
    FROM public.championship_editions
   WHERE status = 'active'
   LIMIT 1
   FOR UPDATE;

  IF v_active_id IS NULL THEN
    INSERT INTO public.championship_editions (
      id, name, edition_number, status, next_admin_slot, assignment_sequence, started_at
    ) VALUES (
      'ed_initial', 'Royal Cup POA — Edição 1', 1, 'active', 'admin1', 0, NOW()
    )
    RETURNING id, assignment_sequence INTO v_active_id, v_seq;
  END IF;

  UPDATE public.registrations
     SET championship_id = v_active_id
   WHERE championship_id IS NULL;

  FOR v_rec IN
    SELECT id
      FROM public.registrations
     WHERE championship_id = v_active_id
       AND assigned_admin_slot IS NULL
     ORDER BY created_at ASC, id ASC
  LOOP
    v_seq := v_seq + 1;
    v_slot := CASE WHEN (v_seq % 2) = 1 THEN 'admin1' ELSE 'admin2' END;

    UPDATE public.registrations
       SET assigned_admin_slot = v_slot,
           assigned_admin_order = v_seq,
           assigned_at = COALESCE(assigned_at, created_at, NOW())
     WHERE id = v_rec.id;
  END LOOP;

  UPDATE public.championship_editions
     SET assignment_sequence = v_seq,
         next_admin_slot = CASE WHEN (v_seq % 2) = 0 THEN 'admin1' ELSE 'admin2' END
   WHERE id = v_active_id;
END $$;

-- Evolucao nao destrutiva de public.admin_notification_logs
-- (preserva 100% dos registros historicos existentes sem alterar dados retroativos)
ALTER TABLE public.admin_notification_logs
  ADD COLUMN IF NOT EXISTS championship_id TEXT REFERENCES public.championship_editions(id) ON DELETE SET NULL;

ALTER TABLE public.admin_notification_logs
  ADD COLUMN IF NOT EXISTS athlete_name TEXT;

ALTER TABLE public.admin_notification_logs
  ADD COLUMN IF NOT EXISTS championship_name TEXT;

ALTER TABLE public.admin_notification_logs
  DROP CONSTRAINT IF EXISTS admin_notification_logs_event_type_check;

ALTER TABLE public.admin_notification_logs
  ADD CONSTRAINT admin_notification_logs_event_type_check
  CHECK (event_type IN (
    'registration_created',
    'receipt_attached',
    'payment_updated',
    'registration_confirmed',
    'test'
  ));

ALTER TABLE public.admin_notification_logs
  DROP CONSTRAINT IF EXISTS admin_notification_logs_status_check;

ALTER TABLE public.admin_notification_logs
  ADD CONSTRAINT admin_notification_logs_status_check
  CHECK (status IN ('pending', 'sent', 'failed', 'unconfigured'));

CREATE INDEX IF NOT EXISTS idx_admin_notification_logs_championship_id
  ON public.admin_notification_logs (championship_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_notification_logs_slot_channel_status
  ON public.admin_notification_logs (recipient_slot, channel, status, created_at DESC);

-- RLS estrito para public.championship_editions
ALTER TABLE public.championship_editions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.championship_editions FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.championship_editions FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "deny_client_access_championship_editions" ON public.championship_editions;
CREATE POLICY "deny_client_access_championship_editions"
  ON public.championship_editions
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- ============================================================================
-- Funcao Atomica de Distribuicao Round Robin (Concorrencia Segura via FOR UPDATE)
-- Garante alternancia estrita (1: Manoela, 2: Arthur, 3: Manoela, 4: Arthur...)
-- mesmo com inscricoes simultaneas, multiplas instancias ou reinicios do Render.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.allocate_registration_assignment(
  p_registration_id TEXT DEFAULT NULL
)
RETURNS TABLE (
  championship_id TEXT,
  championship_name TEXT,
  assigned_admin_slot TEXT,
  assigned_admin_order INTEGER,
  assigned_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing RECORD;
  v_edition RECORD;
  v_slot TEXT;
  v_order INTEGER;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  -- Idempotencia: se a inscricao ja possui atribuicao salva, retorna sem alterar o contador
  IF p_registration_id IS NOT NULL AND p_registration_id <> '' THEN
    SELECT r.championship_id,
           COALESCE(e.name, 'Royal Cup POA') AS edition_name,
           r.assigned_admin_slot,
           r.assigned_admin_order,
           COALESCE(r.assigned_at, r.created_at, v_now) AS assigned_ts
      INTO v_existing
      FROM public.registrations r
      LEFT JOIN public.championship_editions e ON e.id = r.championship_id
     WHERE r.id = p_registration_id
     FOR UPDATE OF r;

    IF FOUND AND v_existing.assigned_admin_slot IS NOT NULL AND v_existing.championship_id IS NOT NULL THEN
      RETURN QUERY SELECT
        v_existing.championship_id,
        v_existing.edition_name,
        v_existing.assigned_admin_slot,
        COALESCE(v_existing.assigned_admin_order, 1),
        v_existing.assigned_ts;
      RETURN;
    END IF;
  END IF;

  -- Lock exclusivo da edicao ativa para serializar inscricoes simultaneas
  SELECT *
    INTO v_edition
    FROM public.championship_editions
   WHERE status = 'active'
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.championship_editions (
      id, name, edition_number, status, next_admin_slot, assignment_sequence, started_at
    ) VALUES (
      'ed_initial', 'Royal Cup POA — Edição 1', 1, 'active', 'admin1', 0, v_now
    )
    RETURNING * INTO v_edition;
  END IF;

  v_slot := CASE WHEN v_edition.next_admin_slot = 'admin2' THEN 'admin2' ELSE 'admin1' END;
  v_order := COALESCE(v_edition.assignment_sequence, 0) + 1;

  UPDATE public.championship_editions
     SET assignment_sequence = v_order,
         next_admin_slot = CASE WHEN v_slot = 'admin1' THEN 'admin2' ELSE 'admin1' END
   WHERE id = v_edition.id;

  -- Se o registro ja existir na tabela (ex.: webhook de insert legado), grava o vinculo permanente
  IF p_registration_id IS NOT NULL AND p_registration_id <> '' THEN
    UPDATE public.registrations
       SET championship_id = COALESCE(public.registrations.championship_id, v_edition.id),
           assigned_admin_slot = COALESCE(public.registrations.assigned_admin_slot, v_slot),
           assigned_admin_order = COALESCE(public.registrations.assigned_admin_order, v_order),
           assigned_at = COALESCE(public.registrations.assigned_at, v_now)
     WHERE id = p_registration_id;
  END IF;

  RETURN QUERY SELECT
    v_edition.id,
    v_edition.name,
    v_slot,
    v_order,
    v_now;
END;
$$;

-- ============================================================================
-- Funcao Atomica de Encerramento e Inicio de Nova Edicao
-- Arquiva a edicao atual preservando 100% dos dados historicos e reinicia
-- a distribuicao alternada comecando pela Manoela (admin1).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.archive_championship_and_start_new(
  p_new_edition_id TEXT,
  p_new_name TEXT DEFAULT NULL,
  p_actor TEXT DEFAULT 'Administração',
  p_summary JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE (
  archived_id TEXT,
  archived_name TEXT,
  new_id TEXT,
  new_name TEXT,
  new_edition_number INTEGER,
  started_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current RECORD;
  v_next_num INTEGER;
  v_final_name TEXT;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT *
    INTO v_current
    FROM public.championship_editions
   WHERE status = 'active'
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    v_next_num := COALESCE((SELECT MAX(edition_number) FROM public.championship_editions), 0) + 1;
    v_final_name := COALESCE(NULLIF(TRIM(p_new_name), ''), 'Royal Cup POA — Edição ' || v_next_num::TEXT);

    INSERT INTO public.championship_editions (
      id, name, edition_number, status, next_admin_slot, assignment_sequence, started_at
    ) VALUES (
      p_new_edition_id, v_final_name, v_next_num, 'active', 'admin1', 0, v_now
    );

    RETURN QUERY SELECT
      NULL::TEXT,
      NULL::TEXT,
      p_new_edition_id,
      v_final_name,
      v_next_num,
      v_now;
    RETURN;
  END IF;

  UPDATE public.championship_editions
     SET status = 'archived',
         ended_at = v_now,
         ended_by = COALESCE(NULLIF(TRIM(p_actor), ''), 'Administração'),
         archived_summary = COALESCE(p_summary, '{}'::JSONB)
   WHERE id = v_current.id;

  v_next_num := COALESCE(v_current.edition_number, 1) + 1;
  v_final_name := COALESCE(NULLIF(TRIM(p_new_name), ''), 'Royal Cup POA — Edição ' || v_next_num::TEXT);

  INSERT INTO public.championship_editions (
    id, name, edition_number, status, next_admin_slot, assignment_sequence, started_at
  ) VALUES (
    p_new_edition_id, v_final_name, v_next_num, 'active', 'admin1', 0, v_now
  );

  RETURN QUERY SELECT
    v_current.id,
    v_current.name,
    p_new_edition_id,
    v_final_name,
    v_next_num,
    v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.allocate_registration_assignment(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.archive_championship_and_start_new(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- Atualiza o cache de schema do PostgREST imediatamente
NOTIFY pgrst, 'reload schema';
