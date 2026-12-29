// ============================================================================
// Supabase Edge Function: admin-notifications
// Royal Cup POA — Sistema de Notificacoes Administrativas Privadas
//
// Garantias de seguranca e confiabilidade:
// 1. Autenticacao obrigatoria em tempo constante (x-royalcup-notify-secret ou
//    Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>). Nunca chamavel pelo
//    navegador ou com chave publica (anon).
// 2. Destinatarios lidos EXCLUSIVAMENTE de public.admin_notification_settings
//    (Administrador 1 e Administrador 2). Qualquer destinatario no payload e
//    ignorado.
// 3. Verificacao real de status (action: 'status') consultando as APIs do
//    Resend e da Meta (WhatsApp Business Cloud API) + historico de envios
//    reais — nunca indica sucesso apenas pela existencia das variaveis.
// 4. WhatsApp Business Cloud API exige modelo aprovado pela Meta
//    (WHATSAPP_TEMPLATE_NAME) para todas as notificacoes automaticas.
// 5. Reenvio seguro de notificacoes que falharam sem duplicar as ja enviadas,
//    com limpeza automatica de registros 'pending' expirados (> 5 min) e
//    indice unico parcial no PostgreSQL.
// 6. Compativel com backend privado (Render/GitHub Pages) e Supabase Database
//    Webhooks (INSERT/UPDATE em public.registrations), funcionando 24h mesmo
//    com o site fechado.
// ============================================================================

import {
  createClient,
  type SupabaseClient,
} from 'https://esm.sh/@supabase/supabase-js@2.49.4';

type NotificationEventType =
  | 'registration_created'
  | 'receipt_attached'
  | 'payment_updated'
  | 'registration_confirmed'
  | 'test';
type RecipientSlot = 'admin1' | 'admin2';
type TargetSlotFilter = 'all' | 'admin1' | 'admin2';
type NotificationChannel = 'email' | 'whatsapp';

interface IncomingNotificationPayload {
  action?: 'status' | 'dispatch' | 'retry_failed';
  eventType?: NotificationEventType;
  targetSlot?: TargetSlotFilter;
  channelFilter?: NotificationChannel;
  dedupSuffix?: string;
  registrationId?: string;
  championshipId?: string;
  championshipName?: string;
  athleteName?: string;
  teamName?: string;
  jerseyNumber?: number | string;
  protocol?: string;
  createdAtIso?: string;
  paymentStatusLabel?: string;
  adminPanelUrl?: string;
  triggeredBy?: string;
  maxRetries?: number;
  // Payload nativo de Supabase Database Webhook em public.registrations
  type?: 'INSERT' | 'UPDATE' | 'DELETE';
  table?: string;
  schema?: string;
  record?: Record<string, unknown>;
  old_record?: Record<string, unknown> | null;
}

interface NormalizedNotificationEvent {
  eventType: NotificationEventType;
  targetSlot: TargetSlotFilter;
  channelFilter?: NotificationChannel;
  dedupSuffix?: string;
  registrationId?: string;
  championshipId?: string;
  championshipName?: string;
  athleteName: string;
  teamName: string;
  jerseyNumber: number | string;
  protocol: string;
  createdAtIso: string;
  paymentStatusLabel: string;
  adminPanelUrl: string;
}

interface AdminNotificationSettingsRow {
  admin1_email: string;
  admin1_whatsapp: string;
  admin2_email: string;
  admin2_whatsapp: string;
}

interface DeliveryResult {
  recipientSlot: RecipientSlot;
  channel: NotificationChannel;
  status: 'sent' | 'failed' | 'skipped_duplicate' | 'skipped_unconfigured';
  provider: string;
  attemptNumber?: number;
  providerMessageId?: string;
  error?: string;
}

interface ChannelHealthStatus {
  secretsPresent: boolean;
  verified: boolean;
  lastSentAt: string | null;
  detail: string;
}

interface ProviderVerificationReport {
  emailConfigured: boolean;
  whatsappConfigured: boolean;
  fullyOperational: boolean;
  email: ChannelHealthStatus;
  whatsapp: ChannelHealthStatus;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const STALE_PENDING_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutos

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length || ab.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function isAuthorizedRequest(req: Request, serviceRoleKey: string): boolean {
  const configuredSecret = (Deno.env.get('NOTIFICATION_FUNCTION_SECRET') ?? '').trim();
  const providedSecret = (req.headers.get('x-royalcup-notify-secret') ?? '').trim();

  if (configuredSecret.length >= 16 && providedSecret) {
    if (timingSafeEqualStr(configuredSecret, providedSecret)) {
      return true;
    }
  }

  const authHeader = (req.headers.get('authorization') ?? '').trim();
  if (serviceRoleKey && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    if (bearer && timingSafeEqualStr(serviceRoleKey, bearer)) {
      return true;
    }
  }

  return false;
}

function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeTemplateParam(raw: string, maxLen = 120): string {
  // Meta Cloud API rejeita quebras de linha, tabs ou 4+ espacos consecutivos em parametros de template
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || '-';
}

function normalizeWhatsAppToE164Digits(raw: string): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    return digits;
  }
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  if (digits.length >= 12 && digits.length <= 15) {
    return digits;
  }
  return '';
}

function isValidEmail(raw: string): boolean {
  const trimmed = String(raw ?? '').trim();
  return (
    trimmed.length >= 5 &&
    trimmed.length <= 160 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
  );
}

function extractEmailDomain(fromHeader: string): string {
  const angleMatch = fromHeader.match(/<([^>]+)>/);
  const address = (angleMatch ? angleMatch[1] : fromHeader).trim().toLowerCase();
  const atIndex = address.lastIndexOf('@');
  return atIndex > 0 ? address.slice(atIndex + 1).trim() : '';
}

function formatDateTimePtBr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  }
  return date.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function sanitizeAdminPanelUrl(raw?: string): string {
  const fallback = 'https://royalcupoa.com.br/#/organizacao';
  const envSiteUrl = (Deno.env.get('PUBLIC_SITE_URL') ?? '').trim();
  const allowedHosts = new Set<string>(['royalcupoa.com.br', 'www.royalcupoa.com.br']);
  if (envSiteUrl) {
    try {
      const envParsed = new URL(envSiteUrl);
      if (envParsed.protocol === 'https:') {
        allowedHosts.add(envParsed.hostname.toLowerCase());
      }
    } catch {
      // Ignora URL invalida na env
    }
  }

  const candidate = String(raw ?? '').trim();
  if (!candidate) return fallback;
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol !== 'https:' ||
      !allowedHosts.has(parsed.hostname.toLowerCase())
    ) {
      return fallback;
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getLastSuccessfulSendByChannel(
  supabase: SupabaseClient,
): Promise<{ email: string | null; whatsapp: string | null }> {
  try {
    const [emailRes, waRes] = await Promise.all([
      supabase
        .from('admin_notification_logs')
        .select('sent_at')
        .eq('channel', 'email')
        .eq('status', 'sent')
        .order('sent_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('admin_notification_logs')
        .select('sent_at')
        .eq('channel', 'whatsapp')
        .eq('status', 'sent')
        .order('sent_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    return {
      email: (emailRes.data as { sent_at?: string | null } | null)?.sent_at ?? null,
      whatsapp: (waRes.data as { sent_at?: string | null } | null)?.sent_at ?? null,
    };
  } catch {
    return { email: null, whatsapp: null };
  }
}

async function verifyResendLive(lastSentAt: string | null): Promise<ChannelHealthStatus> {
  const apiKey = (Deno.env.get('RESEND_API_KEY') ?? '').trim();
  const fromEmail = (Deno.env.get('NOTIFICATION_FROM_EMAIL') ?? '').trim();

  if (!apiKey) {
    return {
      secretsPresent: false,
      verified: false,
      lastSentAt,
      detail: 'RESEND_API_KEY não cadastrada nas Secrets do Supabase.',
    };
  }

  if (!fromEmail || !extractEmailDomain(fromEmail)) {
    return {
      secretsPresent: false,
      verified: false,
      lastSentAt,
      detail: 'NOTIFICATION_FROM_EMAIL não configurada com remetente válido.',
    };
  }

  const senderDomain = extractEmailDomain(fromEmail);

  try {
    const res = await fetchWithTimeout(
      'https://api.resend.com/domains',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
      },
      6000,
    );

    const data = (await res.json().catch(() => ({}))) as {
      data?: { name?: string; status?: string }[];
      message?: string;
      name?: string;
    };

    if (res.ok && Array.isArray(data.data)) {
      if (senderDomain === 'resend.dev') {
        return {
          secretsPresent: true,
          verified: Boolean(lastSentAt),
          lastSentAt,
          detail: lastSentAt
            ? 'Resend validado em modo de teste (resend.dev). Para produção, verifique royalcupoa.com.br.'
            : 'Chave Resend válida, mas usando domínio de teste resend.dev; verifique royalcupoa.com.br ou conclua um envio real de teste.',
        };
      }

      const matched = data.data.find(
        (d) => (d.name ?? '').trim().toLowerCase() === senderDomain,
      );
      if (!matched) {
        return {
          secretsPresent: true,
          verified: false,
          lastSentAt,
          detail: `Domínio "${senderDomain}" não encontrado na conta Resend.`,
        };
      }
      if (matched.status !== 'verified') {
        return {
          secretsPresent: true,
          verified: false,
          lastSentAt,
          detail: `Domínio "${senderDomain}" no Resend está com status "${matched.status || 'pendente'}" (aguardando verificação DNS).`,
        };
      }

      return {
        secretsPresent: true,
        verified: true,
        lastSentAt,
        detail: `Resend autenticado e domínio "${senderDomain}" verificado.`,
      };
    }

    const msg = (data.message || '').toLowerCase();
    // Chave valida com permissao estrita "Sending access" (nao lista dominios)
    if (
      (res.status === 401 || res.status === 403) &&
      (msg.includes('restricted') || msg.includes('only send'))
    ) {
      return {
        secretsPresent: true,
        verified: Boolean(lastSentAt),
        lastSentAt,
        detail: lastSentAt
          ? 'Chave Resend (somente envio) validada com entrega real confirmada.'
          : 'Chave Resend (somente envio) reconhecida; clique em "Testar notificações" para confirmar a primeira entrega real.',
      };
    }

    return {
      secretsPresent: true,
      verified: false,
      lastSentAt,
      detail: data.message || `Falha ao validar credencial no Resend (HTTP ${res.status}).`,
    };
  } catch (err) {
    return {
      secretsPresent: true,
      verified: false,
      lastSentAt,
      detail:
        err instanceof Error
          ? `Falha de conexão ao verificar Resend: ${err.message}`
          : 'Falha de conexão ao verificar Resend.',
    };
  }
}

async function verifyWhatsAppLive(lastSentAt: string | null): Promise<ChannelHealthStatus> {
  const accessToken = (Deno.env.get('WHATSAPP_ACCESS_TOKEN') ?? '').trim();
  const phoneNumberId = (Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') ?? '').trim();
  const templateName = (Deno.env.get('WHATSAPP_TEMPLATE_NAME') ?? '').trim();
  const templateLang =
    (Deno.env.get('WHATSAPP_TEMPLATE_LANG') ?? '').trim() || 'pt_BR';
  const wabaId = (Deno.env.get('WHATSAPP_BUSINESS_ACCOUNT_ID') ?? '').trim();

  if (!accessToken || !phoneNumberId) {
    return {
      secretsPresent: false,
      verified: false,
      lastSentAt,
      detail:
        'WHATSAPP_ACCESS_TOKEN ou WHATSAPP_PHONE_NUMBER_ID não cadastrados nas Secrets do Supabase.',
    };
  }

  if (!templateName) {
    return {
      secretsPresent: false,
      verified: false,
      lastSentAt,
      detail:
        'WHATSAPP_TEMPLATE_NAME não configurado. Notificações automáticas exigem um modelo aprovado pela Meta.',
    };
  }

  try {
    const phoneEndpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name`;
    const phoneRes = await fetchWithTimeout(
      phoneEndpoint,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      6000,
    );
    const phoneData = (await phoneRes.json().catch(() => ({}))) as {
      id?: string;
      display_phone_number?: string;
      error?: { message?: string; code?: number };
    };

    if (!phoneRes.ok || !phoneData.id) {
      const codeSuffix = phoneData.error?.code
        ? ` (código Meta ${phoneData.error.code})`
        : '';
      return {
        secretsPresent: true,
        verified: false,
        lastSentAt,
        detail: `${phoneData.error?.message || `Meta Graph API retornou HTTP ${phoneRes.status}.`}${codeSuffix}`,
      };
    }

    // Se WHATSAPP_BUSINESS_ACCOUNT_ID estiver cadastrado, valida diretamente na Meta se o template esta APPROVED
    if (wabaId) {
      const tplEndpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(wabaId)}/message_templates?name=${encodeURIComponent(templateName)}&fields=name,status,language`;
      const tplRes = await fetchWithTimeout(
        tplEndpoint,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}` },
        },
        6000,
      );
      const tplData = (await tplRes.json().catch(() => ({}))) as {
        data?: { name?: string; status?: string; language?: string }[];
        error?: { message?: string; code?: number };
      };

      if (!tplRes.ok) {
        return {
          secretsPresent: true,
          verified: false,
          lastSentAt,
          detail:
            tplData.error?.message ||
            `Não foi possível consultar o modelo "${templateName}" na conta WABA (HTTP ${tplRes.status}).`,
        };
      }

      const matchedTpl = (tplData.data ?? []).find(
        (t) =>
          t.name === templateName &&
          (!t.language || t.language.toLowerCase() === templateLang.toLowerCase()),
      ) ?? (tplData.data ?? []).find((t) => t.name === templateName);

      if (!matchedTpl) {
        return {
          secretsPresent: true,
          verified: false,
          lastSentAt,
          detail: `Modelo "${templateName}" (${templateLang}) não encontrado na conta WhatsApp Business.`,
        };
      }

      if (matchedTpl.status !== 'APPROVED') {
        return {
          secretsPresent: true,
          verified: false,
          lastSentAt,
          detail: `Modelo "${templateName}" está com status "${matchedTpl.status || 'DESCONHECIDO'}" na Meta (precisa estar APPROVED).`,
        };
      }

      return {
        secretsPresent: true,
        verified: true,
        lastSentAt,
        detail: `WhatsApp Cloud API ativo (${phoneData.display_phone_number || phoneNumberId}) com modelo "${templateName}" aprovado pela Meta.`,
      };
    }

    // Sem WABA ID para consultar o catalogo de modelos, exige pelo menos uma entrega real confirmada
    return {
      secretsPresent: true,
      verified: Boolean(lastSentAt),
      lastSentAt,
      detail: lastSentAt
        ? `WhatsApp Cloud API validado (${phoneData.display_phone_number || phoneNumberId}) com entrega real confirmada pelo modelo "${templateName}".`
        : `Número validado na Meta (${phoneData.display_phone_number || phoneNumberId}). Cadastre WHATSAPP_BUSINESS_ACCOUNT_ID ou execute um teste real para confirmar aprovação do modelo "${templateName}".`,
    };
  } catch (err) {
    return {
      secretsPresent: true,
      verified: false,
      lastSentAt,
      detail:
        err instanceof Error
          ? `Falha de conexão ao verificar Meta WhatsApp API: ${err.message}`
          : 'Falha de conexão ao verificar Meta WhatsApp API.',
    };
  }
}

async function verifyProvidersLive(
  supabase: SupabaseClient,
): Promise<ProviderVerificationReport> {
  const lastSent = await getLastSuccessfulSendByChannel(supabase);
  const [email, whatsapp] = await Promise.all([
    verifyResendLive(lastSent.email),
    verifyWhatsAppLive(lastSent.whatsapp),
  ]);

  return {
    emailConfigured: email.verified,
    whatsappConfigured: whatsapp.verified,
    fullyOperational: email.verified && whatsapp.verified,
    email,
    whatsapp,
  };
}

function parseDatabaseWebhookPayload(
  payload: IncomingNotificationPayload,
): { matched: true; event: NormalizedNotificationEvent | null } | { matched: false } {
  if (
    (payload.type !== 'INSERT' && payload.type !== 'UPDATE') ||
    payload.table !== 'registrations' ||
    !payload.record ||
    typeof payload.record !== 'object'
  ) {
    return { matched: false };
  }

  const rec = payload.record;
  const oldRec =
    payload.old_record && typeof payload.old_record === 'object'
      ? payload.old_record
      : null;

  const status = String(rec.status ?? 'pending');
  if (status === 'declined') {
    return { matched: true, event: null };
  }

  let eventType: NotificationEventType | null = null;
  let dedupSuffix: string | undefined;
  let paymentStatusLabel = 'Pendente de conferência';

  if (payload.type === 'INSERT') {
    eventType = 'registration_created';
  } else if (payload.type === 'UPDATE') {
    const nowPayStatus = String(rec.payment_status ?? '');
    const prevPayStatus = String(oldRec?.payment_status ?? '');
    const nowHasReceipt = Boolean(rec.has_receipt);
    const prevHasReceipt = Boolean(oldRec?.has_receipt);
    const nowRegStatus = String(rec.status ?? 'pending');
    const prevRegStatus = String(oldRec?.status ?? 'pending');

    if ((nowHasReceipt && !prevHasReceipt) || (nowPayStatus === 'under_review' && prevPayStatus !== 'under_review')) {
      eventType = 'receipt_attached';
      paymentStatusLabel = 'Comprovante anexado · Pendente de conferência';
    } else if (nowPayStatus !== prevPayStatus && (nowPayStatus === 'paid' || nowPayStatus === 'not_found')) {
      eventType = 'payment_updated';
      dedupSuffix = nowPayStatus;
      paymentStatusLabel =
        nowPayStatus === 'paid' ? 'Pagamento confirmado' : 'Pagamento não localizado';
    } else if (nowRegStatus === 'approved' && prevRegStatus !== 'approved') {
      eventType = 'registration_confirmed';
      paymentStatusLabel =
        nowPayStatus === 'paid' ? 'Pagamento confirmado · Inscrição aprovada' : 'Inscrição aprovada';
    }
  }

  if (!eventType) {
    return { matched: true, event: null };
  }

  const assignedSlot =
    rec.assigned_admin_slot === 'admin1' || rec.assigned_admin_slot === 'admin2'
      ? (rec.assigned_admin_slot as RecipientSlot)
      : ('admin1' as RecipientSlot);

  return {
    matched: true,
    event: {
      eventType,
      targetSlot: assignedSlot,
      dedupSuffix,
      registrationId: String(rec.id ?? '').trim() || undefined,
      championshipId: String(rec.championship_id ?? '').trim() || undefined,
      athleteName: String(rec.full_name ?? 'Atleta').trim() || 'Atleta',
      teamName: String(rec.team_name ?? 'Equipe').trim() || 'Equipe',
      jerseyNumber:
        typeof rec.jersey_number === 'number' || typeof rec.jersey_number === 'string'
          ? rec.jersey_number
          : '-',
      protocol: String(rec.payment_ref ?? rec.id ?? '').trim() || 'SEM-PROTOCOLO',
      createdAtIso:
        eventType === 'receipt_attached'
          ? String(
              rec.payment_notified_at ??
                rec.payment_receipt_uploaded_at ??
                new Date().toISOString(),
            )
          : String(rec.created_at ?? new Date().toISOString()),
      paymentStatusLabel,
      adminPanelUrl: sanitizeAdminPanelUrl(),
    },
  };
}

function buildMessageContent(event: NormalizedNotificationEvent): {
  subject: string;
  plainText: string;
  html: string;
} {
  const formattedDate = formatDateTimePtBr(event.createdAtIso);
  const adminUrl = sanitizeAdminPanelUrl(event.adminPanelUrl);
  const statusLabel = event.paymentStatusLabel.trim() || 'Pendente de conferência';

  const heading =
    event.eventType === 'receipt_attached'
      ? '🚨 COMPROVANTE ANEXADO — ROYAL CUP POA'
      : event.eventType === 'payment_updated'
        ? '💳 ATUALIZAÇÃO DE PAGAMENTO — ROYAL CUP POA'
        : event.eventType === 'registration_confirmed'
          ? '✅ INSCRIÇÃO CONFIRMADA — ROYAL CUP POA'
          : event.eventType === 'test'
            ? '🚨 TESTE DE NOTIFICAÇÃO — ROYAL CUP POA'
            : '🚨 NOVA INSCRIÇÃO — ROYAL CUP POA';

  const intro =
    event.eventType === 'receipt_attached'
      ? 'Um atleta sob sua responsabilidade anexou o comprovante Pix e a inscrição está aguardando conferência administrativa.'
      : event.eventType === 'payment_updated'
        ? 'O status de pagamento de um atleta sob sua responsabilidade foi atualizado no painel administrativo.'
        : event.eventType === 'registration_confirmed'
          ? 'A inscrição de um atleta sob sua responsabilidade foi confirmada na edição atual.'
          : event.eventType === 'test'
            ? 'Esta é uma notificação de teste privada enviada exclusivamente aos administradores cadastrados.'
            : 'Uma nova inscrição foi atribuída exclusivamente a você e está aguardando conferência administrativa.';

  const subject =
    event.eventType === 'receipt_attached'
      ? `Comprovante Pix anexado — ${event.athleteName} (${event.protocol}) | Royal Cup POA`
      : event.eventType === 'payment_updated'
        ? `Atualização de pagamento — ${event.athleteName} (${event.protocol}) | Royal Cup POA`
        : event.eventType === 'registration_confirmed'
          ? `Inscrição confirmada — ${event.athleteName} (${event.protocol}) | Royal Cup POA`
          : event.eventType === 'test'
            ? 'Teste de Notificações Privadas — Royal Cup POA'
            : `Nova inscrição aguardando conferência — ${event.athleteName} (${event.protocol}) | Royal Cup POA`;

  const plainText = [
    heading,
    '',
    intro,
    '',
    `- Nome do atleta: ${event.athleteName}`,
    `- Equipe: ${event.teamName}`,
    `- Número da camiseta: ${event.jerseyNumber}`,
    `- Número da inscrição: ${event.protocol}`,
    `- Data e horário: ${formattedDate}`,
    `- Status do pagamento: ${statusLabel}`,
    '',
    'Acesse o painel administrativo para verificar o comprovante e atualizar o status do pagamento.',
    '',
    `Acessar painel administrativo: ${adminUrl}`,
  ].join('\n');

  const html = `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;padding:24px;background-color:#0b0a07;font-family:Arial,Helvetica,sans-serif;color:#f5f2e8;">
    <div style="max-width:600px;margin:0 auto;background-color:#15120c;border:1px solid #c9a227;border-radius:14px;overflow:hidden;">
      <div style="padding:22px 26px;background:linear-gradient(135deg,#1c170d,#0b0a07);border-bottom:1px solid rgba(201,162,39,0.4);">
        <p style="margin:0;font-size:12px;letter-spacing:2px;color:#e5c35b;text-transform:uppercase;font-weight:bold;">ROYAL CUP POA · NOTIFICAÇÃO PRIVADA</p>
        <h1 style="margin:8px 0 0;font-size:20px;color:#ffffff;">${escapeHtml(heading)}</h1>
      </div>
      <div style="padding:24px 26px;font-size:14px;line-height:1.6;color:#ebe5d3;">
        <p style="margin:0 0 18px;">${escapeHtml(intro)}</p>
        <table style="width:100%;border-collapse:collapse;background-color:#0e0c08;border:1px solid rgba(201,162,39,0.3);border-radius:10px;">
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;border-bottom:1px solid rgba(201,162,39,0.18);">Nome do atleta</td><td style="padding:10px 14px;color:#ffffff;border-bottom:1px solid rgba(201,162,39,0.18);">${escapeHtml(event.athleteName)}</td></tr>
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;border-bottom:1px solid rgba(201,162,39,0.18);">Equipe</td><td style="padding:10px 14px;color:#ffffff;border-bottom:1px solid rgba(201,162,39,0.18);">${escapeHtml(event.teamName)}</td></tr>
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;border-bottom:1px solid rgba(201,162,39,0.18);">Número da camiseta</td><td style="padding:10px 14px;color:#ffffff;border-bottom:1px solid rgba(201,162,39,0.18);">#${escapeHtml(String(event.jerseyNumber))}</td></tr>
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;border-bottom:1px solid rgba(201,162,39,0.18);">Número da inscrição</td><td style="padding:10px 14px;color:#ffffff;font-family:monospace;border-bottom:1px solid rgba(201,162,39,0.18);">${escapeHtml(event.protocol)}</td></tr>
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;border-bottom:1px solid rgba(201,162,39,0.18);">Data e horário</td><td style="padding:10px 14px;color:#ffffff;border-bottom:1px solid rgba(201,162,39,0.18);">${escapeHtml(formattedDate)}</td></tr>
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;">Status do pagamento</td><td style="padding:10px 14px;color:#fca5a5;font-weight:bold;">${escapeHtml(statusLabel)}</td></tr>
        </table>
        <p style="margin:18px 0 22px;">Acesse o painel administrativo para verificar o comprovante e atualizar o status do pagamento.</p>
        <div style="text-align:center;">
          <a href="${escapeHtml(adminUrl)}" style="display:inline-block;padding:13px 26px;background:linear-gradient(135deg,#e5c35b,#b88c1e);color:#0b0a07;text-decoration:none;font-weight:bold;border-radius:8px;font-size:14px;">Acessar painel administrativo</a>
        </div>
        <p style="margin:20px 0 0;font-size:11px;color:#a89b74;text-align:center;">Acesso restrito mediante autenticação administrativa oficial da Royal Cup POA.</p>
      </div>
    </div>
  </body>
</html>`;

  return { subject, plainText, html };
}

async function sendEmailResend(
  to: string,
  subject: string,
  html: string,
  text: string,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const apiKey = (Deno.env.get('RESEND_API_KEY') ?? '').trim();
  const fromEmail =
    (Deno.env.get('NOTIFICATION_FROM_EMAIL') ?? '').trim() ||
    'Royal Cup POA <notificacoes@royalcupoa.com.br>';

  if (!apiKey) {
    return {
      ok: false,
      error: 'RESEND_API_KEY não configurada nas Secrets da Supabase Edge Function.',
    };
  }

  try {
    const res = await fetchWithTimeout('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [to],
        subject,
        html,
        text,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        error:
          data.message ||
          data.error?.message ||
          `Resend retornou HTTP ${res.status}.`,
      };
    }
    return { ok: true, messageId: data.id };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Erro de rede ao contatar o serviço Resend.',
    };
  }
}

async function sendWhatsAppCloudApi(
  toDigits: string,
  event: NormalizedNotificationEvent,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const accessToken = (Deno.env.get('WHATSAPP_ACCESS_TOKEN') ?? '').trim();
  const phoneNumberId = (Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') ?? '').trim();
  const templateName = (Deno.env.get('WHATSAPP_TEMPLATE_NAME') ?? '').trim();
  const templateLang =
    (Deno.env.get('WHATSAPP_TEMPLATE_LANG') ?? '').trim() || 'pt_BR';

  if (!accessToken || !phoneNumberId) {
    return {
      ok: false,
      error:
        'WHATSAPP_ACCESS_TOKEN ou WHATSAPP_PHONE_NUMBER_ID não configurados nas Secrets da Supabase Edge Function.',
    };
  }

  // Notificacoes automaticas na WhatsApp Business Cloud API exigem modelo aprovado pela Meta
  if (!templateName) {
    return {
      ok: false,
      error:
        'WHATSAPP_TEMPLATE_NAME não configurado nas Secrets do Supabase. Cadastre um modelo aprovado pela Meta (ex.: royalcup_nova_inscricao).',
    };
  }

  const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;
  const formattedDate = formatDateTimePtBr(event.createdAtIso);
  const statusLabel = event.paymentStatusLabel.trim() || 'Pendente de conferência';
  const isHelloWorldTemplate = templateName.toLowerCase() === 'hello_world';

  const requestBody = {
    messaging_product: 'whatsapp',
    to: toDigits,
    type: 'template',
    template: isHelloWorldTemplate
      ? {
          name: templateName,
          language: { code: templateLang === 'pt_BR' ? 'en_US' : templateLang },
        }
      : {
          name: templateName,
          language: { code: templateLang },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: sanitizeTemplateParam(event.athleteName, 100) },
                { type: 'text', text: sanitizeTemplateParam(event.teamName, 80) },
                { type: 'text', text: sanitizeTemplateParam(String(event.jerseyNumber), 16) },
                { type: 'text', text: sanitizeTemplateParam(event.protocol, 40) },
                { type: 'text', text: sanitizeTemplateParam(formattedDate, 40) },
                { type: 'text', text: sanitizeTemplateParam(statusLabel, 60) },
              ],
            },
          ],
        },
  };

  try {
    const res = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    });
    const data = (await res.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { message?: string; code?: number };
    };
    if (!res.ok) {
      const codeSuffix = data.error?.code ? ` (código Meta ${data.error.code})` : '';
      return {
        ok: false,
        error: `${data.error?.message || `WhatsApp Business Cloud API retornou HTTP ${res.status}.`}${codeSuffix}`,
      };
    }
    return { ok: true, messageId: data.messages?.[0]?.id };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Erro de rede ao contatar a WhatsApp Business Cloud API.',
    };
  }
}

async function expireStalePendingReservation(
  supabase: SupabaseClient,
  dedupKey: string,
): Promise<void> {
  const cutoffIso = new Date(Date.now() - STALE_PENDING_TIMEOUT_MS).toISOString();
  await supabase
    .from('admin_notification_logs')
    .update({
      status: 'failed',
      error_message: 'Tentativa anterior expirou antes da confirmação do provedor.',
    })
    .eq('dedup_key', dedupKey)
    .eq('status', 'pending')
    .lt('created_at', cutoffIso);
}

async function resolveResponsibleAdminForRegistration(
  supabase: SupabaseClient,
  event: NormalizedNotificationEvent,
): Promise<{
  slot: TargetSlotFilter;
  championshipId: string | null;
  championshipName: string | null;
}> {
  if (event.eventType === 'test') {
    return {
      slot: event.targetSlot,
      championshipId: event.championshipId ?? null,
      championshipName: event.championshipName ?? null,
    };
  }

  let resolvedSlot: RecipientSlot | null =
    event.targetSlot === 'admin1' || event.targetSlot === 'admin2'
      ? event.targetSlot
      : null;
  let championshipId = event.championshipId ?? null;
  let championshipName = event.championshipName ?? null;

  if (event.registrationId) {
    const { data: regRow } = await supabase
      .from('registrations')
      .select('assigned_admin_slot, championship_id')
      .eq('id', event.registrationId)
      .maybeSingle();

    const dbSlot = (regRow as { assigned_admin_slot?: string | null } | null)
      ?.assigned_admin_slot;
    const dbChampId = (regRow as { championship_id?: string | null } | null)
      ?.championship_id;

    if (dbSlot === 'admin1' || dbSlot === 'admin2') {
      resolvedSlot = dbSlot;
    }
    if (dbChampId) {
      championshipId = dbChampId;
    }

    // Se ainda nao tiver atribuicao no banco (ex.: insert direto via webhook), aloca atomicamente via RPC
    if (!resolvedSlot) {
      const { data: rpcData } = await supabase.rpc(
        'allocate_registration_assignment',
        { p_registration_id: event.registrationId },
      );
      if (Array.isArray(rpcData) && rpcData.length > 0) {
        const allocated = rpcData[0] as {
          assigned_admin_slot?: string;
          championship_id?: string;
          championship_name?: string;
        };
        resolvedSlot =
          allocated.assigned_admin_slot === 'admin2' ? 'admin2' : 'admin1';
        championshipId = allocated.championship_id || championshipId;
        championshipName = allocated.championship_name || championshipName;
      }
    }
  }

  if (championshipId && !championshipName) {
    const { data: edRow } = await supabase
      .from('championship_editions')
      .select('name')
      .eq('id', championshipId)
      .maybeSingle();
    championshipName =
      (edRow as { name?: string | null } | null)?.name ?? championshipName;
  }

  return {
    slot: resolvedSlot || 'admin1',
    championshipId,
    championshipName,
  };
}

async function dispatchEventToAdmins(
  supabase: SupabaseClient,
  event: NormalizedNotificationEvent,
  settings: AdminNotificationSettingsRow,
): Promise<DeliveryResult[]> {
  const resolved = await resolveResponsibleAdminForRegistration(supabase, event);

  const allRecipients: { slot: RecipientSlot; email: string; whatsappDigits: string }[] = [
    {
      slot: 'admin1',
      email: (settings.admin1_email ?? '').trim(),
      whatsappDigits: normalizeWhatsAppToE164Digits(settings.admin1_whatsapp ?? ''),
    },
    {
      slot: 'admin2',
      email: (settings.admin2_email ?? '').trim(),
      whatsappDigits: normalizeWhatsAppToE164Digits(settings.admin2_whatsapp ?? ''),
    },
  ];

  // Eventos reais de inscricao sao sempre filtrados para UM UNICO administrador responsavel
  const recipients = allRecipients.filter(
    (r) => resolved.slot === 'all' || r.slot === resolved.slot,
  );

  const { subject, plainText, html } = buildMessageContent(event);
  const results: DeliveryResult[] = [];
  const regId = event.registrationId?.trim() || null;
  const suffixPart = event.dedupSuffix
    ? `:${event.dedupSuffix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`
    : '';

  for (const recipient of recipients) {
    const tasks: { channel: NotificationChannel; target: string }[] = [
      { channel: 'email', target: isValidEmail(recipient.email) ? recipient.email : '' },
      { channel: 'whatsapp', target: recipient.whatsappDigits },
    ].filter(
      (task) => !event.channelFilter || task.channel === event.channelFilter,
    );

    for (const task of tasks) {
      const provider =
        task.channel === 'email' ? 'resend-edge' : 'whatsapp-cloud-edge';

      const dedupKey =
        event.eventType === 'test'
          ? `test:${Date.now()}:${crypto.randomUUID().slice(0, 8)}:${recipient.slot}:${task.channel}`
          : `reg:${regId || event.protocol}:${event.eventType}${suffixPart}:${recipient.slot}:${task.channel}`;

      if (!task.target) {
        const msg =
          task.channel === 'email'
            ? 'E-mail do administrador responsável não configurado.'
            : 'WhatsApp do administrador responsável não configurado.';
        await supabase.from('admin_notification_logs').insert({
          id: `ntf_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
          dedup_key: `${dedupKey}:unconfigured:${Date.now()}`,
          registration_id: event.eventType === 'test' ? null : regId,
          championship_id: resolved.championshipId,
          championship_name: resolved.championshipName,
          athlete_name: event.athleteName || null,
          event_type: event.eventType,
          recipient_slot: recipient.slot,
          channel: task.channel,
          status: 'unconfigured',
          attempt_number: 1,
          provider,
          error_message: msg,
          created_at: new Date().toISOString(),
        }).then(() => undefined, () => undefined);

        results.push({
          recipientSlot: recipient.slot,
          channel: task.channel,
          status: 'skipped_unconfigured',
          provider,
          error: msg,
        });
        continue;
      }

      let attemptNumber = 1;
      if (event.eventType !== 'test') {
        // Libera apenas reservas travadas ha mais de 5 min; registros 'sent' continuam bloqueando duplicatas
        await expireStalePendingReservation(supabase, dedupKey);
        const { count } = await supabase
          .from('admin_notification_logs')
          .select('id', { count: 'exact', head: true })
          .eq('dedup_key', dedupKey);
        attemptNumber = (count ?? 0) + 1;
      }

      const logId = `ntf_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;

      // Reserva atomica protegida pelo indice unico parcial (event_type <> 'test' AND status IN ('pending', 'sent')):
      // - Se ja existir 'sent' -> codigo 23505 (nao duplica!)
      // - Se existir apenas 'failed' -> insercao permitida para reenvio seguro!
      const baseRow = {
        id: logId,
        dedup_key: dedupKey,
        registration_id: event.eventType === 'test' ? null : regId,
        event_type: event.eventType,
        recipient_slot: recipient.slot,
        channel: task.channel,
        status: 'pending',
        provider,
        created_at: new Date().toISOString(),
      };

      let { error: insertErr } = await supabase
        .from('admin_notification_logs')
        .insert({
          ...baseRow,
          attempt_number: attemptNumber,
          championship_id: resolved.championshipId,
          championship_name: resolved.championshipName,
          athlete_name: event.athleteName || null,
        });

      // Compatibilidade caso as colunas novas ainda nao tenham sido aplicadas no banco
      if (insertErr && insertErr.code === '42703') {
        const retryInsert = await supabase
          .from('admin_notification_logs')
          .insert(baseRow);
        insertErr = retryInsert.error;
      }

      if (insertErr) {
        if (insertErr.code === '23505') {
          results.push({
            recipientSlot: recipient.slot,
            channel: task.channel,
            status: 'skipped_duplicate',
            provider,
          });
          continue;
        }
        results.push({
          recipientSlot: recipient.slot,
          channel: task.channel,
          status: 'failed',
          provider,
          attemptNumber,
          error: 'Falha ao registrar log inicial de notificação no Supabase.',
        });
        continue;
      }

      const dispatch =
        task.channel === 'email'
          ? await sendEmailResend(task.target, subject, html, plainText)
          : await sendWhatsAppCloudApi(task.target, event);

      const isChannelNotConfigured =
        !dispatch.ok &&
        Boolean(dispatch.error) &&
        /não configurad[oa]/i.test(dispatch.error || '');

      const nowIso = new Date().toISOString();
      await supabase
        .from('admin_notification_logs')
        .update({
          status: dispatch.ok
            ? 'sent'
            : isChannelNotConfigured
              ? 'unconfigured'
              : 'failed',
          provider_message_id: dispatch.messageId ?? null,
          error_message: dispatch.ok
            ? null
            : (dispatch.error ?? 'Erro desconhecido').slice(0, 300),
          sent_at: dispatch.ok ? nowIso : null,
        })
        .eq('id', logId);

      results.push({
        recipientSlot: recipient.slot,
        channel: task.channel,
        status: dispatch.ok
          ? 'sent'
          : isChannelNotConfigured
            ? 'skipped_unconfigured'
            : 'failed',
        provider,
        attemptNumber,
        providerMessageId: dispatch.messageId,
        error: dispatch.error,
      });
    }
  }

  return results;
}

async function retryRecentFailedNotifications(
  supabase: SupabaseClient,
  settings: AdminNotificationSettingsRow,
  maxRetries = 10,
): Promise<DeliveryResult[]> {
  const safeLimit = Math.max(1, Math.min(25, Math.floor(maxRetries)));
  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const { data: failedRows, error } = await supabase
    .from('admin_notification_logs')
    .select('registration_id, event_type, recipient_slot, dedup_key')
    .eq('status', 'failed')
    .neq('event_type', 'test')
    .not('registration_id', 'is', null)
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(safeLimit * 4);

  if (error || !Array.isArray(failedRows) || failedRows.length === 0) {
    return [];
  }

  const pendingPairs = new Map<
    string,
    { registrationId: string; eventType: NotificationEventType }
  >();
  for (const row of failedRows as {
    registration_id?: string | null;
    event_type?: string;
  }[]) {
    if (
      !row.registration_id ||
      (row.event_type !== 'registration_created' &&
        row.event_type !== 'receipt_attached' &&
        row.event_type !== 'payment_updated' &&
        row.event_type !== 'registration_confirmed')
    ) {
      continue;
    }
    const pairKey = `${row.registration_id}:${row.event_type}`;
    if (!pendingPairs.has(pairKey) && pendingPairs.size < safeLimit) {
      pendingPairs.set(pairKey, {
        registrationId: row.registration_id,
        eventType: row.event_type,
      });
    }
  }

  const allResults: DeliveryResult[] = [];
  for (const pair of pendingPairs.values()) {
    const { data: reg } = await supabase
      .from('registrations')
      .select(
        'id, full_name, team_name, jersey_number, payment_ref, created_at, payment_notified_at, status, championship_id, assigned_admin_slot',
      )
      .eq('id', pair.registrationId)
      .maybeSingle();

    if (!reg || (reg as { status?: string }).status === 'declined') continue;

    const r = reg as {
      id: string;
      full_name: string;
      team_name: string;
      jersey_number: number;
      payment_ref: string;
      created_at: string;
      payment_notified_at?: string | null;
      championship_id?: string | null;
      assigned_admin_slot?: string | null;
    };

    const assignedSlot: RecipientSlot =
      r.assigned_admin_slot === 'admin2' ? 'admin2' : 'admin1';

    // Reenvia EXCLUSIVAMENTE ao administrador responsavel (nunca transfere para o outro)
    const res = await dispatchEventToAdmins(
      supabase,
      {
        eventType: pair.eventType,
        targetSlot: assignedSlot,
        registrationId: r.id,
        championshipId: r.championship_id ?? undefined,
        athleteName: r.full_name,
        teamName: r.team_name,
        jerseyNumber: r.jersey_number,
        protocol: r.payment_ref,
        createdAtIso:
          pair.eventType === 'receipt_attached'
            ? r.payment_notified_at || r.created_at
            : r.created_at,
        paymentStatusLabel: 'Pendente de conferência',
        adminPanelUrl: sanitizeAdminPanelUrl(),
      },
      settings,
    );
    allResults.push(...res);
  }

  return allResults;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      status: 405,
      headers: JSON_HEADERS,
    });
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim();
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Supabase service credentials missing' }),
      { status: 500, headers: JSON_HEADERS },
    );
  }

  if (!isAuthorizedRequest(req, serviceRoleKey)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: JSON_HEADERS,
    });
  }

  let payload: IncomingNotificationPayload;
  try {
    payload = (await req.json()) as IncomingNotificationPayload;
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON payload' }), {
      status: 400,
      headers: JSON_HEADERS,
    });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Verificacao REAL de status (consulta Resend + Meta Graph API + historico real)
  if (payload.action === 'status') {
    const verification = await verifyProvidersLive(supabase);
    return new Response(
      JSON.stringify({
        ok: true,
        service: 'admin-notifications',
        ...verification,
      }),
      { status: 200, headers: JSON_HEADERS },
    );
  }

  // Leitura EXCLUSIVA dos 2 administradores diretamente do banco Supabase
  const { data: settingsRow, error: settingsError } = await supabase
    .from('admin_notification_settings')
    .select('admin1_email, admin1_whatsapp, admin2_email, admin2_whatsapp')
    .eq('id', 'default')
    .maybeSingle();

  if (settingsError) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: 'Falha ao ler configurações privadas de notificação no Supabase.',
      }),
      { status: 500, headers: JSON_HEADERS },
    );
  }

  const settings = (settingsRow ?? {
    admin1_email: '',
    admin1_whatsapp: '',
    admin2_email: '',
    admin2_whatsapp: '',
  }) as AdminNotificationSettingsRow;

  // Reenvio seguro apenas das notificacoes que falharam nas ultimas 24h
  if (payload.action === 'retry_failed') {
    const retryResults = await retryRecentFailedNotifications(
      supabase,
      settings,
      typeof payload.maxRetries === 'number' ? payload.maxRetries : 10,
    );
    return new Response(
      JSON.stringify({
        ok: true,
        action: 'retry_failed',
        results: retryResults,
      }),
      { status: 200, headers: JSON_HEADERS },
    );
  }

  // Suporte nativo para Supabase Database Webhooks em public.registrations
  const webhookParsed = parseDatabaseWebhookPayload(payload);
  let event: NormalizedNotificationEvent;

  if (webhookParsed.matched) {
    if (!webhookParsed.event) {
      return new Response(
        JSON.stringify({ ok: true, ignored: true, results: [] }),
        { status: 200, headers: JSON_HEADERS },
      );
    }
    event = webhookParsed.event;
  } else {
    if (
      payload.eventType !== 'registration_created' &&
      payload.eventType !== 'receipt_attached' &&
      payload.eventType !== 'payment_updated' &&
      payload.eventType !== 'registration_confirmed' &&
      payload.eventType !== 'test'
    ) {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid eventType' }), {
        status: 400,
        headers: JSON_HEADERS,
      });
    }

    const targetSlot: TargetSlotFilter =
      payload.eventType === 'test'
        ? payload.targetSlot === 'admin1' || payload.targetSlot === 'admin2'
          ? payload.targetSlot
          : 'all'
        : payload.targetSlot === 'admin2'
          ? 'admin2'
          : 'admin1';

    event = {
      eventType: payload.eventType,
      targetSlot,
      channelFilter:
        payload.channelFilter === 'email' || payload.channelFilter === 'whatsapp'
          ? payload.channelFilter
          : undefined,
      dedupSuffix: payload.dedupSuffix?.trim() || undefined,
      registrationId: payload.registrationId?.trim() || undefined,
      championshipId: payload.championshipId?.trim() || undefined,
      championshipName: payload.championshipName?.trim() || undefined,
      athleteName: String(payload.athleteName ?? 'Atleta').trim() || 'Atleta',
      teamName: String(payload.teamName ?? 'Equipe').trim() || 'Equipe',
      jerseyNumber: payload.jerseyNumber ?? '-',
      protocol: String(payload.protocol ?? '').trim() || 'SEM-PROTOCOLO',
      createdAtIso: String(payload.createdAtIso ?? new Date().toISOString()),
      paymentStatusLabel:
        String(payload.paymentStatusLabel ?? '').trim() || 'Pendente de conferência',
      adminPanelUrl: sanitizeAdminPanelUrl(payload.adminPanelUrl),
    };
  }

  const results = await dispatchEventToAdmins(supabase, event, settings);

  return new Response(
    JSON.stringify({
      ok: true,
      eventType: event.eventType,
      results,
    }),
    {
      status: 200,
      headers: JSON_HEADERS,
    },
  );
});
