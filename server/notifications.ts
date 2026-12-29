import crypto from 'node:crypto';
import type {
  NotificationChannelServer,
  NotificationEventTypeServer,
  NotificationRecipientSlotServer,
  ServerAdminNotificationLog,
  ServerAdminNotificationSettings,
} from './storage.ts';

export type NotificationTargetSlotFilter = 'all' | 'admin1' | 'admin2';

export interface NotificationStorageAdapter {
  getSupabaseEdgeConfig(): { supabaseUrl: string; serviceRoleKey: string } | null;
  readAdminNotificationSettings(): Promise<ServerAdminNotificationSettings>;
  reserveNotificationLog(entry: {
    id: string;
    dedupKey: string;
    registrationId?: string | null;
    championshipId?: string | null;
    championshipName?: string | null;
    athleteName?: string | null;
    eventType: NotificationEventTypeServer;
    recipientSlot: NotificationRecipientSlotServer;
    channel: NotificationChannelServer;
    provider: string;
    createdAt: string;
  }): Promise<{ reserved: boolean; duplicate: boolean }>;
  recordUnconfiguredNotificationLog?(entry: {
    id: string;
    dedupKey: string;
    registrationId?: string | null;
    championshipId?: string | null;
    championshipName?: string | null;
    athleteName?: string | null;
    eventType: NotificationEventTypeServer;
    recipientSlot: NotificationRecipientSlotServer;
    channel: NotificationChannelServer;
    provider: string;
    errorMessage: string;
    createdAt: string;
  }): Promise<void>;
  finalizeNotificationLog(
    id: string,
    update: {
      status: 'sent' | 'failed' | 'unconfigured';
      providerMessageId?: string | null;
      errorMessage?: string | null;
      sentAt?: string | null;
    },
  ): Promise<void>;
  listAdminNotificationLogs(limit?: number): Promise<ServerAdminNotificationLog[]>;
  findRegistrationById?(id: string): Promise<{
    assignedAdminSlot?: NotificationRecipientSlotServer;
    championshipId?: string;
  } | null>;
}

export interface AdminNotificationTriggerPayload {
  eventType: NotificationEventTypeServer;
  targetSlot?: NotificationTargetSlotFilter;
  channelFilter?: NotificationChannelServer;
  dedupSuffix?: string;
  registrationId?: string;
  championshipId?: string;
  championshipName?: string;
  athleteName: string;
  teamName: string;
  jerseyNumber: number | string;
  protocol: string;
  createdAtIso: string;
  paymentStatusLabel?: string;
  adminPanelUrl?: string;
  triggeredBy?: string;
}

export interface NotificationDeliveryResult {
  recipientSlot: NotificationRecipientSlotServer;
  channel: NotificationChannelServer;
  status: 'sent' | 'failed' | 'skipped_duplicate' | 'skipped_unconfigured';
  provider: string;
  attemptNumber?: number;
  providerMessageId?: string;
  error?: string;
}

export interface NotificationRuntimeStatus {
  supabaseConnected: boolean;
  edgeFunctionConfigured: boolean;
  edgeFunctionDeployed: boolean;
  edgeFunctionError?: string;
  emailConfigured: boolean;
  whatsappConfigured: boolean;
  emailDirectConfigured: boolean;
  whatsappDirectConfigured: boolean;
  fullyConfigured: boolean;
  activeTransport: 'supabase-edge-function' | 'direct-backend' | 'unconfigured';
  adminPanelUrl: string;
}

interface EdgeProbeCacheEntry {
  checkedAt: number;
  deployed: boolean;
  emailVerified: boolean;
  whatsappVerified: boolean;
  error?: string;
}

const EDGE_PROBE_CACHE_TTL_MS = 15_000;
let edgeProbeCache: EdgeProbeCacheEntry | null = null;

export function isValidNotificationEmail(raw: string): boolean {
  const trimmed = raw.trim();
  return (
    trimmed.length >= 5 &&
    trimmed.length <= 160 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
  );
}

export function normalizeWhatsAppDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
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

function sanitizeTemplateParam(raw: string, maxLen = 120): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || '-';
}

export function resolvePublicAdminPanelUrl(): string {
  const rawBase = (process.env.PUBLIC_SITE_URL ?? '').trim();
  if (rawBase) {
    try {
      const parsed = new URL(rawBase);
      if (parsed.protocol === 'https:') {
        return `${parsed.origin}/#/organizacao`;
      }
    } catch {
      // Fallback below
    }
  }
  return 'https://royalcupoa.com.br/#/organizacao';
}

function buildEdgeFunctionUrl(supabaseUrl: string): string | null {
  try {
    const parsedBase = new URL(supabaseUrl);
    if (parsedBase.protocol !== 'https:') return null;
    return `${parsedBase.origin}/functions/v1/admin-notifications`;
  } catch {
    return null;
  }
}

function buildEdgeHeaders(serviceRoleKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${serviceRoleKey}`,
    apikey: serviceRoleKey,
    'Content-Type': 'application/json',
  };
  const secret = (process.env.NOTIFICATION_FUNCTION_SECRET ?? '').trim();
  if (secret.length >= 16) {
    headers['x-royalcup-notify-secret'] = secret;
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function probeSupabaseEdgeFunction(
  storage: NotificationStorageAdapter,
  forceRefresh = false,
): Promise<EdgeProbeCacheEntry> {
  const edgeCfg = storage.getSupabaseEdgeConfig();
  if (!edgeCfg) {
    return {
      checkedAt: Date.now(),
      deployed: false,
      emailVerified: false,
      whatsappVerified: false,
      error: 'SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY não configuradas no backend.',
    };
  }

  if (
    !forceRefresh &&
    edgeProbeCache &&
    Date.now() - edgeProbeCache.checkedAt < EDGE_PROBE_CACHE_TTL_MS
  ) {
    return edgeProbeCache;
  }

  const endpoint = buildEdgeFunctionUrl(edgeCfg.supabaseUrl);
  if (!endpoint) {
    return {
      checkedAt: Date.now(),
      deployed: false,
      emailVerified: false,
      whatsappVerified: false,
      error: 'SUPABASE_URL inválida no servidor.',
    };
  }

  try {
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: buildEdgeHeaders(edgeCfg.serviceRoleKey),
        body: JSON.stringify({ action: 'status' }),
      },
      8_000,
    );

    if (res.status === 404) {
      edgeProbeCache = {
        checkedAt: Date.now(),
        deployed: false,
        emailVerified: false,
        whatsappVerified: false,
        error: 'Edge Function "admin-notifications" ainda não publicada no Supabase.',
      };
      return edgeProbeCache;
    }

    if (res.status === 401 || res.status === 403) {
      edgeProbeCache = {
        checkedAt: Date.now(),
        deployed: true,
        emailVerified: false,
        whatsappVerified: false,
        error:
          'Edge Function "admin-notifications" publicada, mas recusou a autenticação (verifique NOTIFICATION_FUNCTION_SECRET e desative Verify JWT).',
      };
      return edgeProbeCache;
    }

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      emailConfigured?: boolean;
      whatsappConfigured?: boolean;
      email?: { verified?: boolean; detail?: string };
      whatsapp?: { verified?: boolean; detail?: string };
      error?: string;
    };

    if (res.ok && data.ok) {
      const emailVerified = Boolean(
        data.email ? data.email.verified : data.emailConfigured,
      );
      const whatsappVerified = Boolean(
        data.whatsapp ? data.whatsapp.verified : data.whatsappConfigured,
      );
      const details: string[] = [];
      if (!emailVerified && data.email?.detail) {
        details.push(`E-mail: ${data.email.detail}`);
      }
      if (!whatsappVerified && data.whatsapp?.detail) {
        details.push(`WhatsApp: ${data.whatsapp.detail}`);
      }
      edgeProbeCache = {
        checkedAt: Date.now(),
        deployed: true,
        emailVerified,
        whatsappVerified,
        error: details.length > 0 ? details.join(' · ') : undefined,
      };
      return edgeProbeCache;
    }

    edgeProbeCache = {
      checkedAt: Date.now(),
      deployed: false,
      emailVerified: false,
      whatsappVerified: false,
      error:
        data.error ||
        `Edge Function "admin-notifications" respondeu com HTTP ${res.status}.`,
    };
    return edgeProbeCache;
  } catch {
    edgeProbeCache = {
      checkedAt: Date.now(),
      deployed: false,
      emailVerified: false,
      whatsappVerified: false,
      error: 'Não foi possível contatar a Edge Function "admin-notifications" no Supabase.',
    };
    return edgeProbeCache;
  }
}

async function verifyDirectBackendProviders(
  storage: NotificationStorageAdapter,
): Promise<{
  emailVerified: boolean;
  whatsappVerified: boolean;
  emailKeyPresent: boolean;
  whatsappKeysPresent: boolean;
}> {
  const resendKey = (process.env.RESEND_API_KEY ?? '').trim();
  const waToken = (process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim();
  const waPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
  const waTemplate = (process.env.WHATSAPP_TEMPLATE_NAME ?? '').trim();

  const emailKeyPresent = Boolean(resendKey);
  const whatsappKeysPresent = Boolean(waToken && waPhoneId && waTemplate);

  if (!emailKeyPresent && !whatsappKeysPresent) {
    return {
      emailVerified: false,
      whatsappVerified: false,
      emailKeyPresent: false,
      whatsappKeysPresent: false,
    };
  }

  // Nao indica sucesso apenas pela existencia da chave: exige confirmacao real nos logs
  const logs = await storage.listAdminNotificationLogs(40).catch(() => []);
  const hasRealEmailSent = logs.some(
    (l) => l.channel === 'email' && l.status === 'sent',
  );
  const hasRealWhatsappSent = logs.some(
    (l) => l.channel === 'whatsapp' && l.status === 'sent',
  );

  return {
    emailVerified: emailKeyPresent && hasRealEmailSent,
    whatsappVerified: whatsappKeysPresent && hasRealWhatsappSent,
    emailKeyPresent,
    whatsappKeysPresent,
  };
}

export async function getNotificationRuntimeStatus(
  storage: NotificationStorageAdapter,
  options?: { forceRefresh?: boolean },
): Promise<NotificationRuntimeStatus> {
  const edgeCfg = storage.getSupabaseEdgeConfig();
  const supabaseConnected = Boolean(edgeCfg);

  const [probe, direct] = await Promise.all([
    supabaseConnected
      ? probeSupabaseEdgeFunction(storage, Boolean(options?.forceRefresh))
      : Promise.resolve(null),
    verifyDirectBackendProviders(storage),
  ]);

  const edgeFunctionDeployed = Boolean(probe?.deployed);
  const edgeHasAnyVerified = Boolean(
    edgeFunctionDeployed && (probe?.emailVerified || probe?.whatsappVerified),
  );
  const directHasAnyVerified = direct.emailVerified || direct.whatsappVerified;

  const emailConfigured = Boolean(
    (edgeFunctionDeployed && probe?.emailVerified) || direct.emailVerified,
  );
  const whatsappConfigured = Boolean(
    (edgeFunctionDeployed && probe?.whatsappVerified) || direct.whatsappVerified,
  );
  const fullyConfigured = emailConfigured && whatsappConfigured;

  const activeTransport: NotificationRuntimeStatus['activeTransport'] =
    edgeHasAnyVerified
      ? 'supabase-edge-function'
      : directHasAnyVerified
        ? 'direct-backend'
        : 'unconfigured';

  return {
    supabaseConnected,
    edgeFunctionConfigured: edgeHasAnyVerified,
    edgeFunctionDeployed,
    edgeFunctionError: probe?.error,
    emailConfigured,
    whatsappConfigured,
    emailDirectConfigured: direct.emailKeyPresent,
    whatsappDirectConfigured: direct.whatsappKeysPresent,
    fullyConfigured,
    activeTransport,
    adminPanelUrl: resolvePublicAdminPanelUrl(),
  };
}

function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

function buildMessageContent(payload: AdminNotificationTriggerPayload): {
  subject: string;
  plainText: string;
  html: string;
} {
  const formattedDate = formatDateTimePtBr(payload.createdAtIso);
  const adminUrl = payload.adminPanelUrl || resolvePublicAdminPanelUrl();
  const statusLabel = payload.paymentStatusLabel?.trim() || 'Pendente de conferência';

  const heading =
    payload.eventType === 'receipt_attached'
      ? '🚨 COMPROVANTE ANEXADO — ROYAL CUP POA'
      : payload.eventType === 'payment_updated'
        ? '💳 ATUALIZAÇÃO DE PAGAMENTO — ROYAL CUP POA'
        : payload.eventType === 'registration_confirmed'
          ? '✅ INSCRIÇÃO CONFIRMADA — ROYAL CUP POA'
          : payload.eventType === 'test'
            ? '🚨 TESTE DE NOTIFICAÇÃO — ROYAL CUP POA'
            : '🚨 NOVA INSCRIÇÃO — ROYAL CUP POA';

  const intro =
    payload.eventType === 'receipt_attached'
      ? 'Um atleta sob sua responsabilidade anexou o comprovante Pix e aguarda conferência administrativa.'
      : payload.eventType === 'payment_updated'
        ? 'O status de pagamento de um atleta sob sua responsabilidade foi atualizado no painel administrativo.'
        : payload.eventType === 'registration_confirmed'
          ? 'A inscrição de um atleta sob sua responsabilidade foi confirmada na edição atual.'
          : payload.eventType === 'test'
            ? 'Esta é uma notificação de teste privada enviada exclusivamente aos administradores cadastrados (não altera a ordem de distribuição).'
            : 'Uma nova inscrição foi atribuída a você pela distribuição alternada e está aguardando conferência administrativa.';

  const subject =
    payload.eventType === 'receipt_attached'
      ? `Comprovante Pix anexado — ${payload.athleteName} (${payload.protocol}) | Royal Cup POA`
      : payload.eventType === 'payment_updated'
        ? `Atualização de pagamento — ${payload.athleteName} (${payload.protocol}) | Royal Cup POA`
        : payload.eventType === 'registration_confirmed'
          ? `Inscrição confirmada — ${payload.athleteName} (${payload.protocol}) | Royal Cup POA`
          : payload.eventType === 'test'
            ? 'Teste de Notificações Privadas — Royal Cup POA'
            : `Nova inscrição aguardando conferência — ${payload.athleteName} (${payload.protocol}) | Royal Cup POA`;

  const plainText = [
    heading,
    '',
    intro,
    '',
    `- Nome do atleta: ${payload.athleteName}`,
    `- Equipe: ${payload.teamName}`,
    `- Número da camiseta: ${payload.jerseyNumber}`,
    `- Número da inscrição: ${payload.protocol}`,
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
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;border-bottom:1px solid rgba(201,162,39,0.18);">Nome do atleta</td><td style="padding:10px 14px;color:#ffffff;border-bottom:1px solid rgba(201,162,39,0.18);">${escapeHtml(payload.athleteName)}</td></tr>
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;border-bottom:1px solid rgba(201,162,39,0.18);">Equipe</td><td style="padding:10px 14px;color:#ffffff;border-bottom:1px solid rgba(201,162,39,0.18);">${escapeHtml(payload.teamName)}</td></tr>
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;border-bottom:1px solid rgba(201,162,39,0.18);">Número da camiseta</td><td style="padding:10px 14px;color:#ffffff;border-bottom:1px solid rgba(201,162,39,0.18);">#${escapeHtml(String(payload.jerseyNumber))}</td></tr>
          <tr><td style="padding:10px 14px;color:#d6b85a;font-weight:bold;border-bottom:1px solid rgba(201,162,39,0.18);">Número da inscrição</td><td style="padding:10px 14px;color:#ffffff;font-family:monospace;border-bottom:1px solid rgba(201,162,39,0.18);">${escapeHtml(payload.protocol)}</td></tr>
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

async function sendEmailViaResend(
  to: string,
  subject: string,
  html: string,
  text: string,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const apiKey = (process.env.RESEND_API_KEY ?? '').trim();
  const fromEmail =
    (process.env.NOTIFICATION_FROM_EMAIL ?? '').trim() ||
    'Royal Cup POA <notificacoes@royalcupoa.com.br>';

  if (!apiKey) {
    return {
      ok: false,
      error:
        'Resend não configurado (cadastre RESEND_API_KEY nas Secrets da Supabase Edge Function admin-notifications).',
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
      error: err instanceof Error ? err.message : 'Erro de rede ao contatar Resend.',
    };
  }
}

async function sendWhatsAppViaMetaCloud(
  toDigits: string,
  payload: AdminNotificationTriggerPayload,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
  const templateName = (process.env.WHATSAPP_TEMPLATE_NAME ?? '').trim();
  const templateLang =
    (process.env.WHATSAPP_TEMPLATE_LANG ?? '').trim() || 'pt_BR';

  if (!accessToken || !phoneNumberId) {
    return {
      ok: false,
      error:
        'WhatsApp Business Cloud API não configurada (cadastre WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID nas Secrets da Supabase Edge Function admin-notifications).',
    };
  }

  if (!templateName) {
    return {
      ok: false,
      error:
        'WHATSAPP_TEMPLATE_NAME não configurado. Notificações automáticas via WhatsApp exigem um modelo aprovado pela Meta.',
    };
  }

  const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;
  const formattedDate = formatDateTimePtBr(payload.createdAtIso);
  const statusLabel = payload.paymentStatusLabel?.trim() || 'Pendente de conferência';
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
                { type: 'text', text: sanitizeTemplateParam(payload.athleteName, 100) },
                { type: 'text', text: sanitizeTemplateParam(payload.teamName, 80) },
                { type: 'text', text: sanitizeTemplateParam(String(payload.jerseyNumber), 16) },
                { type: 'text', text: sanitizeTemplateParam(payload.protocol, 40) },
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
          : 'Erro de rede ao contatar WhatsApp Business Cloud API.',
    };
  }
}

async function tryInvokeSupabaseEdgeFunction(
  storage: NotificationStorageAdapter,
  payload: AdminNotificationTriggerPayload,
): Promise<{
  handled: boolean;
  results?: NotificationDeliveryResult[];
  edgeError?: string;
}> {
  const edgeCfg = storage.getSupabaseEdgeConfig();
  if (!edgeCfg) {
    return { handled: false };
  }

  const endpoint = buildEdgeFunctionUrl(edgeCfg.supabaseUrl);
  if (!endpoint) {
    return { handled: false };
  }

  try {
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: buildEdgeHeaders(edgeCfg.serviceRoleKey),
        body: JSON.stringify({
          action: 'dispatch',
          ...payload,
          adminPanelUrl: payload.adminPanelUrl || resolvePublicAdminPanelUrl(),
        }),
      },
      15_000,
    );

    if (res.status === 404) {
      return {
        handled: false,
        edgeError: 'Edge Function "admin-notifications" ainda não publicada no Supabase.',
      };
    }

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      results?: NotificationDeliveryResult[];
    };

    if (res.ok && data.ok && Array.isArray(data.results)) {
      // Forca nova verificacao real de status apos o envio
      edgeProbeCache = null;
      return { handled: true, results: data.results };
    }

    return {
      handled: false,
      edgeError:
        data.error ||
        `Edge Function "admin-notifications" retornou HTTP ${res.status}.`,
    };
  } catch (err) {
    return {
      handled: false,
      edgeError:
        err instanceof Error
          ? err.message
          : 'Falha de conexão com a Supabase Edge Function admin-notifications.',
    };
  }
}

/**
 * Dispatches private admin notifications EXCLUSIVELY to the stored administrators
 * (Admin 1 & Admin 2) via Supabase Edge Function (preferred) or direct backend APIs.
 * Never throws: failures are recorded in admin_notification_logs and never block registrations.
 */
export async function dispatchAdminNotification(
  storage: NotificationStorageAdapter,
  payload: AdminNotificationTriggerPayload,
): Promise<{
  transport: 'supabase-edge-function' | 'direct-backend';
  results: NotificationDeliveryResult[];
  edgeError?: string;
}> {
  try {
    // Regra de exclusividade Round Robin: eventos reais de inscricao SEMPRE obedecem ao
    // administrador responsavel persistido na inscricao (nunca aos dois administradores).
    let resolvedSlot: NotificationRecipientSlotServer | null = null;
    let resolvedChampionshipId = payload.championshipId;
    if (
      payload.eventType !== 'test' &&
      payload.registrationId &&
      typeof storage.findRegistrationById === 'function'
    ) {
      const persisted = await storage
        .findRegistrationById(payload.registrationId)
        .catch(() => null);
      if (
        persisted?.assignedAdminSlot === 'admin1' ||
        persisted?.assignedAdminSlot === 'admin2'
      ) {
        resolvedSlot = persisted.assignedAdminSlot;
      }
      if (!resolvedChampionshipId && persisted?.championshipId) {
        resolvedChampionshipId = persisted.championshipId;
      }
    }

    const enforcedTargetSlot: NotificationTargetSlotFilter =
      payload.eventType === 'test'
        ? payload.targetSlot === 'admin1' || payload.targetSlot === 'admin2'
          ? payload.targetSlot
          : 'all'
        : resolvedSlot
          ? resolvedSlot
          : payload.targetSlot === 'admin2'
            ? 'admin2'
            : 'admin1';

    const scopedPayload: AdminNotificationTriggerPayload = {
      ...payload,
      championshipId: resolvedChampionshipId,
      targetSlot: enforcedTargetSlot,
      adminPanelUrl: payload.adminPanelUrl || resolvePublicAdminPanelUrl(),
    };

    const edgeAttempt = await tryInvokeSupabaseEdgeFunction(
      storage,
      scopedPayload,
    );
    if (edgeAttempt.handled && edgeAttempt.results) {
      return {
        transport: 'supabase-edge-function',
        results: edgeAttempt.results,
      };
    }

    const settings = await storage.readAdminNotificationSettings();

    const allRecipients: {
      slot: NotificationRecipientSlotServer;
      email: string;
      whatsappDigits: string;
    }[] = [
      {
        slot: 'admin1',
        email: settings.admin1Email.trim(),
        whatsappDigits: normalizeWhatsAppDigits(settings.admin1Whatsapp),
      },
      {
        slot: 'admin2',
        email: settings.admin2Email.trim(),
        whatsappDigits: normalizeWhatsAppDigits(settings.admin2Whatsapp),
      },
    ];

    const recipients = allRecipients.filter(
      (r) => enforcedTargetSlot === 'all' || r.slot === enforcedTargetSlot,
    );

    const { subject, plainText, html } = buildMessageContent(scopedPayload);
    const results: NotificationDeliveryResult[] = [];
    const regId = scopedPayload.registrationId?.trim() || null;
    const suffixPart = scopedPayload.dedupSuffix
      ? `:${scopedPayload.dedupSuffix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`
      : '';

    for (const recipient of recipients) {
      const allChannelTasks: { channel: NotificationChannelServer; target: string }[] = [
        {
          channel: 'email',
          target: isValidNotificationEmail(recipient.email) ? recipient.email : '',
        },
        {
          channel: 'whatsapp',
          target: recipient.whatsappDigits,
        },
      ];
      const channelTasks = allChannelTasks.filter(
        (task) =>
          !scopedPayload.channelFilter ||
          task.channel === scopedPayload.channelFilter,
      );

      for (const task of channelTasks) {
        const provider =
          task.channel === 'email' ? 'resend-backend' : 'whatsapp-cloud-backend';

        const dedupKey =
          scopedPayload.eventType === 'test'
            ? `test:${Date.now()}:${crypto.randomBytes(4).toString('hex')}:${recipient.slot}:${task.channel}`
            : `reg:${regId || scopedPayload.protocol}:${scopedPayload.eventType}${suffixPart}:${recipient.slot}:${task.channel}`;

        if (!task.target) {
          const msg =
            task.channel === 'email'
              ? 'E-mail do administrador responsável não configurado.'
              : 'WhatsApp do administrador responsável não configurado.';
          if (storage.recordUnconfiguredNotificationLog) {
            await storage.recordUnconfiguredNotificationLog({
              id: `ntf_${crypto.randomBytes(7).toString('hex')}`,
              dedupKey,
              registrationId: scopedPayload.eventType === 'test' ? null : regId,
              championshipId: scopedPayload.championshipId ?? null,
              championshipName: scopedPayload.championshipName ?? null,
              athleteName: scopedPayload.athleteName || null,
              eventType: scopedPayload.eventType,
              recipientSlot: recipient.slot,
              channel: task.channel,
              provider,
              errorMessage: msg,
              createdAt: new Date().toISOString(),
            });
          }
          results.push({
            recipientSlot: recipient.slot,
            channel: task.channel,
            status: 'skipped_unconfigured',
            provider,
            error: msg,
          });
          continue;
        }

        const logId = `ntf_${crypto.randomBytes(7).toString('hex')}`;
        const reservation = await storage.reserveNotificationLog({
          id: logId,
          dedupKey,
          registrationId: scopedPayload.eventType === 'test' ? null : regId,
          championshipId: scopedPayload.championshipId ?? null,
          championshipName: scopedPayload.championshipName ?? null,
          athleteName: scopedPayload.athleteName || null,
          eventType: scopedPayload.eventType,
          recipientSlot: recipient.slot,
          channel: task.channel,
          provider,
          createdAt: new Date().toISOString(),
        });

        if (reservation.duplicate) {
          results.push({
            recipientSlot: recipient.slot,
            channel: task.channel,
            status: 'skipped_duplicate',
            provider,
          });
          continue;
        }

        const dispatch =
          task.channel === 'email'
            ? await sendEmailViaResend(task.target, subject, html, plainText)
            : await sendWhatsAppViaMetaCloud(task.target, scopedPayload);

        const isChannelNotConfiguredOnServer =
          !dispatch.ok &&
          Boolean(dispatch.error) &&
          /não configurad[oa]/i.test(dispatch.error || '');

        const errorDetail = dispatch.ok
          ? undefined
          : edgeAttempt.edgeError &&
              !process.env.RESEND_API_KEY?.trim() &&
              !process.env.WHATSAPP_ACCESS_TOKEN?.trim()
            ? `${edgeAttempt.edgeError} (${dispatch.error || 'Provedor não configurado.'})`
            : dispatch.error;

        const nowIso = new Date().toISOString();
        if (reservation.reserved) {
          await storage.finalizeNotificationLog(logId, {
            status: dispatch.ok
              ? 'sent'
              : isChannelNotConfiguredOnServer
                ? 'unconfigured'
                : 'failed',
            providerMessageId: dispatch.messageId ?? null,
            errorMessage: dispatch.ok
              ? null
              : errorDetail ?? 'Falha ao enviar notificação.',
            sentAt: dispatch.ok ? nowIso : null,
          });
        }

        results.push({
          recipientSlot: recipient.slot,
          channel: task.channel,
          status: dispatch.ok
            ? 'sent'
            : isChannelNotConfiguredOnServer
              ? 'skipped_unconfigured'
              : 'failed',
          provider,
          providerMessageId: dispatch.messageId,
          error: errorDetail,
        });
      }
    }

    return {
      transport: 'direct-backend',
      results,
      edgeError: edgeAttempt.edgeError,
    };
  } catch (err) {
    console.error(
      '[RoyalCup Notifications] Non-blocking dispatch error:',
      err instanceof Error ? err.name : 'UnknownError',
    );
    return {
      transport: 'direct-backend',
      results: [],
    };
  }
}
