import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Lock,
  Mail,
  MessageCircle,
  MinusCircle,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { apiUrl } from '../../lib/api';
import { formatPhoneBR } from '../../lib/validation';

interface NotificationSettingsPayload {
  admin1Email: string;
  admin1Whatsapp: string;
  admin2Email: string;
  admin2Whatsapp: string;
  updatedAt: string;
  updatedBy: string;
}

interface NotificationDeliveryResultItem {
  recipientSlot: 'admin1' | 'admin2';
  channel: 'email' | 'whatsapp';
  status: 'sent' | 'failed' | 'skipped_duplicate' | 'skipped_unconfigured';
  provider: string;
  providerMessageId?: string;
  error?: string;
}

interface NotificationLogItem {
  id: string;
  eventType: 'registration_created' | 'receipt_attached' | 'test';
  recipientSlot: 'admin1' | 'admin2';
  channel: 'email' | 'whatsapp';
  status: 'pending' | 'sent' | 'failed';
  provider: string;
  providerMessageId?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  sentAt?: string | null;
}

interface NotificationRuntimeInfo {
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

interface AdminNotificationsTabProps {
  sessionToken: string;
  onToast: (message: string) => void;
}

const inputClass =
  'w-full rounded-md border border-gold-300 bg-ivory-100/60 px-3.5 py-2.5 text-sm text-obsidian-900 placeholder:text-gold-700/65 focus:border-gold-600 focus:bg-white focus:outline-none';

const labelClass =
  'block text-[11px] font-bold tracking-[0.05em] text-gold-800 mb-1.5';

const EVENT_LABEL: Record<NotificationLogItem['eventType'], string> = {
  registration_created: 'Nova inscrição',
  receipt_attached: 'Comprovante anexado',
  test: 'Teste administrativo',
};

const RECIPIENT_LABEL: Record<NotificationLogItem['recipientSlot'], string> = {
  admin1: 'Administrador 1',
  admin2: 'Administrador 2',
};

function formatDateTimeBR(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminNotificationsTab({
  sessionToken,
  onToast,
}: AdminNotificationsTabProps) {
  const [form, setForm] = useState<NotificationSettingsPayload>({
    admin1Email: '',
    admin1Whatsapp: '',
    admin2Email: '',
    admin2Whatsapp: '',
    updatedAt: '',
    updatedBy: '',
  });
  const [savedSnapshot, setSavedSnapshot] = useState({
    admin1Email: '',
    admin1Whatsapp: '',
    admin2Email: '',
    admin2Whatsapp: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [refreshingLogs, setRefreshingLogs] = useState(false);
  const [formError, setFormError] = useState('');
  const [savedFlash, setSavedFlash] = useState(false);
  const [runtime, setRuntime] = useState<NotificationRuntimeInfo | null>(null);
  const [logs, setLogs] = useState<NotificationLogItem[]>([]);
  const [testResults, setTestResults] = useState<
    NotificationDeliveryResultItem[] | null
  >(null);

  const loadSettingsAndLogs = useCallback(async () => {
    setLoading(true);
    setFormError('');
    try {
      const res = await fetch(apiUrl('/api/admin/notifications/settings'), {
        headers: { Authorization: `Bearer ${sessionToken}` },
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        settings?: NotificationSettingsPayload;
        runtime?: NotificationRuntimeInfo;
        logs?: NotificationLogItem[];
      };
      if (!res.ok || !data.ok) {
        setFormError(
          data.error || 'Não foi possível carregar as configurações de notificações.',
        );
        return;
      }
      if (data.settings) {
        const normalized = {
          admin1Email: data.settings.admin1Email || '',
          admin1Whatsapp: data.settings.admin1Whatsapp
            ? formatPhoneBR(data.settings.admin1Whatsapp)
            : '',
          admin2Email: data.settings.admin2Email || '',
          admin2Whatsapp: data.settings.admin2Whatsapp
            ? formatPhoneBR(data.settings.admin2Whatsapp)
            : '',
        };
        setForm({
          ...normalized,
          updatedAt: data.settings.updatedAt || '',
          updatedBy: data.settings.updatedBy || '',
        });
        setSavedSnapshot(normalized);
      }
      if (data.runtime) setRuntime(data.runtime);
      if (Array.isArray(data.logs)) setLogs(data.logs);
    } catch {
      setFormError('Erro de conexão ao carregar configurações de notificações.');
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    void loadSettingsAndLogs();
  }, [loadSettingsAndLogs]);

  async function handleRefreshLogs() {
    setRefreshingLogs(true);
    try {
      const res = await fetch(apiUrl('/api/admin/notifications/logs'), {
        headers: { Authorization: `Bearer ${sessionToken}` },
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        logs?: NotificationLogItem[];
      };
      if (res.ok && data.ok && Array.isArray(data.logs)) {
        setLogs(data.logs);
      }
    } finally {
      setRefreshingLogs(false);
    }
  }

  async function persistSettings(): Promise<boolean> {
    const res = await fetch(apiUrl('/api/admin/notifications/settings'), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        admin1Email: form.admin1Email.trim(),
        admin1Whatsapp: form.admin1Whatsapp.trim(),
        admin2Email: form.admin2Email.trim(),
        admin2Whatsapp: form.admin2Whatsapp.trim(),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      settings?: NotificationSettingsPayload;
      runtime?: NotificationRuntimeInfo;
    };
    if (!res.ok || !data.ok) {
      setFormError(
        data.error || 'Não foi possível salvar as configurações de notificações.',
      );
      return false;
    }
    if (data.settings) {
      const normalized = {
        admin1Email: data.settings.admin1Email || '',
        admin1Whatsapp: data.settings.admin1Whatsapp
          ? formatPhoneBR(data.settings.admin1Whatsapp)
          : '',
        admin2Email: data.settings.admin2Email || '',
        admin2Whatsapp: data.settings.admin2Whatsapp
          ? formatPhoneBR(data.settings.admin2Whatsapp)
          : '',
      };
      setForm({
        ...normalized,
        updatedAt: data.settings.updatedAt || '',
        updatedBy: data.settings.updatedBy || '',
      });
      setSavedSnapshot(normalized);
    }
    if (data.runtime) setRuntime(data.runtime);
    return true;
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      const saved = await persistSettings();
      if (!saved) return;
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 3000);
      onToast('Configurações de notificações salvas com segurança.');
    } catch {
      setFormError('Erro de conexão ao salvar configurações de notificações.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestNotifications() {
    setFormError('');
    setTestResults(null);
    setTesting(true);
    try {
      const hasUnsavedChanges =
        form.admin1Email.trim() !== savedSnapshot.admin1Email.trim() ||
        form.admin1Whatsapp.trim() !== savedSnapshot.admin1Whatsapp.trim() ||
        form.admin2Email.trim() !== savedSnapshot.admin2Email.trim() ||
        form.admin2Whatsapp.trim() !== savedSnapshot.admin2Whatsapp.trim();

      if (hasUnsavedChanges) {
        const saved = await persistSettings();
        if (!saved) return;
      }

      const res = await fetch(apiUrl('/api/admin/notifications/test'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ targetSlot: 'all' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        results?: NotificationDeliveryResultItem[];
        runtime?: NotificationRuntimeInfo;
        logs?: NotificationLogItem[];
      };
      if (!res.ok || !data.ok) {
        setFormError(
          data.error || 'Não foi possível executar o teste de notificações.',
        );
        return;
      }
      if (Array.isArray(data.results)) {
        setTestResults(data.results);
        const sentCount = data.results.filter((r) => r.status === 'sent').length;
        const failedCount = data.results.filter((r) => r.status === 'failed').length;
        if (sentCount > 0 && failedCount === 0) {
          onToast(`Teste real concluído: ${sentCount} notificação(ões) enviada(s).`);
        } else if (sentCount > 0 && failedCount > 0) {
          onToast(
            `Teste parcial: ${sentCount} enviada(s) e ${failedCount} com falha. Veja os detalhes abaixo.`,
          );
        } else if (failedCount > 0) {
          onToast(
            'Nenhuma notificação pôde ser entregue. Veja o motivo exato retornado abaixo.',
          );
        } else {
          onToast('Nenhum contato preenchido para teste.');
        }
      }
      if (data.runtime) setRuntime(data.runtime);
      if (Array.isArray(data.logs)) setLogs(data.logs);
    } catch {
      setFormError('Erro de conexão ao disparar o teste de notificações.');
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-8">
      <form
        onSubmit={handleSave}
        className="royal-panel rounded-xl p-6 space-y-6"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <Bell className="h-5 w-5 text-gold-700" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-obsidian-900">
              Configurações de Notificações
            </h2>
          </div>
          {form.updatedAt && (
            <span className="text-[11px] text-gold-700">
              Atualizado em {formatDateTimeBR(form.updatedAt)}
              {form.updatedBy ? ` por ${form.updatedBy}` : ''}
            </span>
          )}
        </div>

        <div className="flex items-start gap-3 rounded-lg border border-gold-400/70 bg-obsidian-950 px-4 py-3.5 text-xs leading-relaxed text-ivory-100">
          <Lock
            className="mt-0.5 h-4 w-4 shrink-0 text-gold-400"
            aria-hidden="true"
          />
          <div>
            <p className="font-bold text-gold-300">
              Notificações 100% privadas · Exclusivas para os 2 administradores
            </p>
            <p className="mt-1 text-ivory-200/90">
              Os contatos abaixo são armazenados de forma privada no Supabase com
              RLS restritivo, nunca são exibidos no site público e somente os dois
              administradores cadastrados recebem alertas automáticos quando um
              atleta concluir uma inscrição ou anexar um comprovante Pix.
            </p>
          </div>
        </div>

        {loading ? (
          <p className="py-6 text-center text-xs text-gold-700">
            Carregando configurações privadas de notificação...
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-lg border border-gold-300/70 bg-white p-5 space-y-4">
                <div className="flex items-center gap-2 border-b border-gold-200 pb-2.5">
                  <ShieldCheck
                    className="h-4 w-4 text-gold-700"
                    aria-hidden="true"
                  />
                  <h3 className="font-display text-sm font-bold text-obsidian-900">
                    Administrador 1
                  </h3>
                </div>

                <div>
                  <label htmlFor="admin1-email" className={labelClass}>
                    E-mail do Administrador 1
                  </label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold-700"
                      aria-hidden="true"
                    />
                    <input
                      id="admin1-email"
                      type="email"
                      placeholder="admin1@exemplo.com"
                      value={form.admin1Email}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, admin1Email: e.target.value }))
                      }
                      className={`${inputClass} pl-10`}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="admin1-whatsapp" className={labelClass}>
                    WhatsApp do Administrador 1 (com DDD)
                  </label>
                  <div className="relative">
                    <MessageCircle
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold-700"
                      aria-hidden="true"
                    />
                    <input
                      id="admin1-whatsapp"
                      type="tel"
                      inputMode="numeric"
                      placeholder="(51) 99999-9999"
                      value={form.admin1Whatsapp}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          admin1Whatsapp: formatPhoneBR(e.target.value),
                        }))
                      }
                      className={`${inputClass} pl-10 font-mono`}
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-gold-300/70 bg-white p-5 space-y-4">
                <div className="flex items-center gap-2 border-b border-gold-200 pb-2.5">
                  <ShieldCheck
                    className="h-4 w-4 text-gold-700"
                    aria-hidden="true"
                  />
                  <h3 className="font-display text-sm font-bold text-obsidian-900">
                    Administrador 2
                  </h3>
                </div>

                <div>
                  <label htmlFor="admin2-email" className={labelClass}>
                    E-mail do Administrador 2
                  </label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold-700"
                      aria-hidden="true"
                    />
                    <input
                      id="admin2-email"
                      type="email"
                      placeholder="admin2@exemplo.com"
                      value={form.admin2Email}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, admin2Email: e.target.value }))
                      }
                      className={`${inputClass} pl-10`}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="admin2-whatsapp" className={labelClass}>
                    WhatsApp do Administrador 2 (com DDD)
                  </label>
                  <div className="relative">
                    <MessageCircle
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold-700"
                      aria-hidden="true"
                    />
                    <input
                      id="admin2-whatsapp"
                      type="tel"
                      inputMode="numeric"
                      placeholder="(51) 99999-9999"
                      value={form.admin2Whatsapp}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          admin2Whatsapp: formatPhoneBR(e.target.value),
                        }))
                      }
                      className={`${inputClass} pl-10 font-mono`}
                    />
                  </div>
                </div>
              </div>
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                  aria-hidden="true"
                />
                <span>{formError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={saving || testing}
                className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {saving
                    ? 'Salvando...'
                    : savedFlash
                      ? 'Informações salvas!'
                      : 'Salvar e atualizar informações'}
                </span>
              </button>

              <button
                type="button"
                disabled={saving || testing}
                onClick={() => void handleTestNotifications()}
                className="gold-outline-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-semibold disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {testing ? 'Enviando teste...' : 'Testar notificações'}
                </span>
              </button>
            </div>

            {runtime && !runtime.fullyConfigured && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-950 space-y-2">
                <p className="font-bold">
                  {runtime.emailConfigured || runtime.whatsappConfigured
                    ? 'Configuração parcial dos serviços de envio'
                    : 'Serviços de envio ainda não configurados no servidor'}
                </p>
                <p>
                  Os contatos dos administradores são salvos normalmente no Supabase.
                  Para envios reais automáticos, publique a Supabase Edge Function{' '}
                  <code className="font-mono">admin-notifications</code> e configure
                  as secrets <code className="font-mono">RESEND_API_KEY</code>,{' '}
                  <code className="font-mono">WHATSAPP_ACCESS_TOKEN</code> e{' '}
                  <code className="font-mono">WHATSAPP_PHONE_NUMBER_ID</code> no
                  Supabase.
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 text-[11px] font-semibold">
                  <span>
                    Edge Function:{' '}
                    {runtime.edgeFunctionDeployed ? 'Ativa' : 'Pendente'}
                  </span>
                  <span>
                    E-mail (Resend):{' '}
                    {runtime.emailConfigured ? 'Configurado' : 'Pendente'}
                  </span>
                  <span>
                    WhatsApp Cloud API:{' '}
                    {runtime.whatsappConfigured ? 'Configurado' : 'Pendente'}
                  </span>
                </div>
                {runtime.edgeFunctionError && (
                  <p className="text-[11px] text-amber-900/90">
                    Detalhe: {runtime.edgeFunctionError}
                  </p>
                )}
              </div>
            )}

            {testResults && (
              <div className="rounded-lg border border-gold-300 bg-ivory-100/70 p-4 space-y-3">
                <h3 className="text-xs font-bold tracking-[0.04em] text-obsidian-950 uppercase">
                  Resultado do teste de envio
                </h3>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {testResults.map((item, idx) => (
                    <div
                      key={`${item.recipientSlot}-${item.channel}-${idx}`}
                      className="flex items-start gap-2.5 rounded-md border border-gold-200 bg-white px-3.5 py-2.5 text-xs"
                    >
                      {item.status === 'sent' ? (
                        <CheckCircle2
                          className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                          aria-hidden="true"
                        />
                      ) : item.status === 'skipped_unconfigured' ? (
                        <MinusCircle
                          className="mt-0.5 h-4 w-4 shrink-0 text-gold-600"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertCircle
                          className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-obsidian-900">
                          {RECIPIENT_LABEL[item.recipientSlot]} ·{' '}
                          {item.channel === 'email' ? 'E-mail' : 'WhatsApp'}
                        </p>
                        <p
                          className={
                            item.status === 'sent'
                              ? 'font-semibold text-emerald-700'
                              : item.status === 'skipped_unconfigured'
                                ? 'text-gold-700'
                                : 'font-semibold text-red-700'
                          }
                        >
                          {item.status === 'sent'
                            ? 'Enviado com sucesso'
                            : item.status === 'skipped_unconfigured'
                              ? 'Contato não preenchido (opcional)'
                              : 'Falha no envio'}
                        </p>
                        {item.status === 'sent' && item.providerMessageId && (
                          <p className="mt-0.5 break-all font-mono text-[11px] text-emerald-800/80">
                            ID: {item.providerMessageId}
                          </p>
                        )}
                        {item.error && item.status !== 'skipped_unconfigured' && (
                          <p className="mt-0.5 break-words text-[11px] text-obsidian-800">
                            {item.error}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </form>

      {/* Preview do modelo oficial de notificacao */}
      <div className="royal-panel rounded-xl p-6 space-y-4">
        <h3 className="font-display text-sm font-bold text-obsidian-900">
          Modelo automático enviado aos administradores
        </h3>
        <div className="rounded-xl border border-gold-400/60 bg-obsidian-950 p-5 text-xs leading-relaxed text-ivory-100 space-y-2.5">
          <p className="font-display text-sm font-bold text-gold-300">
            🚨 NOVA INSCRIÇÃO — ROYAL CUP POA
          </p>
          <p className="text-ivory-200">
            Uma nova inscrição está aguardando conferência administrativa.
          </p>
          <ul className="space-y-1 text-ivory-100">
            <li>• Nome do atleta: [Nome]</li>
            <li>• Equipe: [Nome da equipe]</li>
            <li>• Número da camiseta: [Número]</li>
            <li>• Número da inscrição: [Protocolo]</li>
            <li>• Data e horário: [Data e horário]</li>
            <li>
              • Status do pagamento:{' '}
              <span className="font-bold text-red-400">
                Pendente de conferência
              </span>
            </li>
          </ul>
          <p className="pt-1 text-ivory-200">
            Acesse o painel administrativo para verificar o comprovante e
            atualizar o status do pagamento.
          </p>
          <p className="pt-1 font-mono text-[11px] text-gold-300">
            [Acessar painel administrativo] →{' '}
            {runtime?.adminPanelUrl || 'https://royalcupoa.com.br/#/organizacao'}{' '}
            (exige autenticação administrativa)
          </p>
        </div>
      </div>

      {/* Historico de envios e falhas */}
      <div className="royal-panel overflow-hidden rounded-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gold-300/60 bg-ivory-100 px-6 py-4">
          <div>
            <h3 className="font-display text-sm font-bold text-obsidian-900">
              Registro de envios de notificações
            </h3>
            <p className="mt-0.5 text-[11px] text-gold-800">
              Auditoria de cada tentativa de envio (sucessos, falhas e prevenção
              automática contra duplicidade).
            </p>
          </div>
          <button
            type="button"
            disabled={refreshingLogs}
            onClick={() => void handleRefreshLogs()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gold-300 bg-white px-3 py-1.5 text-xs font-semibold text-obsidian-900 hover:border-gold-600 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-gold-700 ${refreshingLogs ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Atualizar</span>
          </button>
        </div>

        {logs.length === 0 ? (
          <p className="px-6 py-10 text-center text-xs text-gold-700">
            Nenhum envio de notificação registrado ainda.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-gold-300/60 bg-ivory-100/70 text-gold-800">
                <tr>
                  <th className="py-3 pl-5 pr-3">Data / Horário</th>
                  <th className="px-3 py-3">Evento</th>
                  <th className="px-3 py-3">Destinatário</th>
                  <th className="px-3 py-3">Canal</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="py-3 pl-3 pr-5">Detalhes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ivory-200">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-ivory-100/60">
                    <td className="py-3 pl-5 pr-3 font-mono text-[11px] text-obsidian-800 whitespace-nowrap">
                      {formatDateTimeBR(log.sentAt || log.createdAt)}
                    </td>
                    <td className="px-3 py-3 font-semibold text-obsidian-900 whitespace-nowrap">
                      {EVENT_LABEL[log.eventType]}
                    </td>
                    <td className="px-3 py-3 text-obsidian-800 whitespace-nowrap">
                      {RECIPIENT_LABEL[log.recipientSlot]}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 rounded border border-gold-300 bg-ivory-100 px-2 py-0.5 text-[11px] font-semibold text-obsidian-900">
                        {log.channel === 'email' ? (
                          <Mail className="h-3 w-3 text-gold-700" aria-hidden="true" />
                        ) : (
                          <MessageCircle
                            className="h-3 w-3 text-gold-700"
                            aria-hidden="true"
                          />
                        )}
                        <span>{log.channel === 'email' ? 'E-mail' : 'WhatsApp'}</span>
                      </span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {log.status === 'sent' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          <span>Enviado</span>
                        </span>
                      ) : log.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-bold text-red-800">
                          <AlertCircle className="h-3 w-3" aria-hidden="true" />
                          <span>Falhou</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                          Processando
                        </span>
                      )}
                    </td>
                    <td className="py-3 pl-3 pr-5 text-[11px] text-obsidian-800 max-w-[320px] break-words">
                      {log.status === 'sent'
                        ? log.providerMessageId
                          ? `ID: ${log.providerMessageId}`
                          : 'Entregue ao provedor'
                        : log.errorMessage || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
