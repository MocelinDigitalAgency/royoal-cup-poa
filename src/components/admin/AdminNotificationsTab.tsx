import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Archive,
  Bell,
  CheckCircle2,
  Eye,
  Filter,
  Lock,
  Mail,
  MessageCircle,
  MinusCircle,
  Phone,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Trophy,
  UserCheck,
  Users,
} from 'lucide-react';
import { apiUrl } from '../../lib/api';
import { formatPhoneBR } from '../../lib/validation';
import type { AdminRecipientSlot } from '../../types';
import {
  ADMIN_DISPLAY_NAME,
  ADMIN_FULL_LABEL,
  EVENT_LABEL,
  formatDateTimeBR,
  getChannelStatusMeta,
  getPaymentStatusMeta,
  getRegistrationStatusMeta,
  type ChampionshipWithStats,
  type EnrichedAdminRegistration,
  type NotificationChannelStatus,
  type NotificationDeliveryResultItem,
  type NotificationLogItem,
  type NotificationRuntimeInfo,
  type NotificationSettingsPayload,
} from './notificationsTypes';
import {
  ArchiveChampionshipConfirmModal,
  ArchivedChampionshipsModal,
  RegistrationDetailModal,
} from './NotificationsModals';

interface AdminNotificationsTabProps {
  sessionToken: string;
  onToast: (message: string) => void;
  onChampionshipStarted?: (newEditionName: string) => void;
}

const inputClass =
  'w-full rounded-md border border-gold-300 bg-ivory-100/60 px-3.5 py-2.5 text-sm text-obsidian-900 placeholder:text-gold-700/65 focus:border-gold-600 focus:bg-white focus:outline-none';

const labelClass =
  'block text-[11px] font-bold tracking-[0.05em] text-gold-800 mb-1.5';

const compactInputClass =
  'w-full rounded-md border border-gold-300 bg-ivory-100/50 py-1.5 px-2.5 text-xs text-obsidian-900 placeholder:text-gold-700/65 focus:border-gold-600 focus:bg-white focus:outline-none';

type AthleteStatusFilter =
  | 'all'
  | 'reg_pending'
  | 'reg_approved'
  | 'reg_declined'
  | 'pay_paid'
  | 'pay_under_review'
  | 'pay_awaiting'
  | 'pay_not_found'
  | 'notif_failed';

function matchesAthleteFilter(
  athlete: EnrichedAdminRegistration,
  search: string,
  statusFilter: AthleteStatusFilter,
): boolean {
  const q = search.trim().toLowerCase();
  if (q) {
    const matchText =
      athlete.fullName.toLowerCase().includes(q) ||
      athlete.teamName.toLowerCase().includes(q) ||
      athlete.phone.toLowerCase().includes(q) ||
      String(athlete.jerseyNumber).includes(q) ||
      (athlete.paymentRef || '').toLowerCase().includes(q);
    if (!matchText) return false;
  }

  switch (statusFilter) {
    case 'reg_pending':
      return athlete.status === 'pending';
    case 'reg_approved':
      return athlete.status === 'approved';
    case 'reg_declined':
      return athlete.status === 'declined';
    case 'pay_paid':
      return athlete.paymentStatus === 'paid';
    case 'pay_under_review':
      return athlete.paymentStatus === 'under_review';
    case 'pay_awaiting':
      return (
        !athlete.paymentStatus || athlete.paymentStatus === 'awaiting_payment'
      );
    case 'pay_not_found':
      return athlete.paymentStatus === 'not_found';
    case 'notif_failed':
      return (
        athlete.emailNotificationStatus === 'failed' ||
        athlete.whatsappNotificationStatus === 'failed'
      );
    default:
      return true;
  }
}

interface AdminAssignedColumnProps {
  slot: AdminRecipientSlot;
  title: string;
  subtitle: string;
  isNextInQueue: boolean;
  athletes: EnrichedAdminRegistration[];
  search: string;
  statusFilter: AthleteStatusFilter;
  retryingKey: string | null;
  onSearchChange: (value: string) => void;
  onStatusFilterChange: (value: AthleteStatusFilter) => void;
  onInspect: (athlete: EnrichedAdminRegistration) => void;
  onRetryChannel: (
    registrationId: string,
    channel: 'email' | 'whatsapp',
  ) => Promise<void>;
}

function AdminAssignedColumn({
  slot,
  title,
  subtitle,
  isNextInQueue,
  athletes,
  search,
  statusFilter,
  retryingKey,
  onSearchChange,
  onStatusFilterChange,
  onInspect,
  onRetryChannel,
}: AdminAssignedColumnProps) {
  const filtered = useMemo(
    () =>
      athletes.filter((a) => matchesAthleteFilter(a, search, statusFilter)),
    [athletes, search, statusFilter],
  );

  return (
    <div className="royal-panel flex flex-col overflow-hidden rounded-xl">
      <div className="border-b border-gold-300/70 bg-obsidian-950 px-5 py-4 text-ivory-100">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className="h-4 w-4 shrink-0 text-gold-400"
                aria-hidden="true"
              />
              <h4 className="font-display text-sm font-bold text-gold-300 uppercase">
                {title}
              </h4>
            </div>
            <p className="mt-0.5 text-[11px] text-ivory-200/80">{subtitle}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="inline-flex items-center rounded-md border border-gold-400/50 bg-obsidian-900 px-2.5 py-1 text-[11px] font-bold text-gold-300">
              {athletes.length}{' '}
              {athletes.length === 1 ? 'atleta' : 'atletas'}
            </span>
            {isNextInQueue && (
              <span className="text-[10px] font-semibold text-emerald-300">
                Próximo da fila alternada
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Pesquisa e filtro por status proprios da coluna */}
      <div className="grid grid-cols-1 gap-2 border-b border-gold-200 bg-ivory-100/70 px-4 py-3 sm:grid-cols-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gold-700"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar atleta, equipe, telefone..."
            aria-label={`Pesquisar atletas de ${ADMIN_DISPLAY_NAME[slot]}`}
            className={`${compactInputClass} pl-8`}
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) =>
            onStatusFilterChange(e.target.value as AthleteStatusFilter)
          }
          aria-label={`Filtrar atletas de ${ADMIN_DISPLAY_NAME[slot]} por status`}
          className={compactInputClass}
        >
          <option value="all">Todos os status</option>
          <option value="reg_pending">Inscrição: Pendente</option>
          <option value="reg_approved">Inscrição: Confirmada</option>
          <option value="reg_declined">Inscrição: Recusada</option>
          <option value="pay_paid">Pagamento: Confirmado</option>
          <option value="pay_under_review">Pagamento: Em conferência</option>
          <option value="pay_awaiting">Pagamento: Aguardando Pix</option>
          <option value="pay_not_found">Pagamento: Não localizado</option>
          <option value="notif_failed">Notificação: Com falha</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <p className="px-5 py-10 text-center text-xs text-gold-700">
          {athletes.length === 0
            ? `Nenhum atleta atribuído a ${ADMIN_DISPLAY_NAME[slot]} na edição atual.`
            : 'Nenhum atleta encontrado para os filtros aplicados.'}
        </p>
      ) : (
        <div className="max-h-[460px] divide-y divide-ivory-200 overflow-y-auto">
          {filtered.map((athlete) => {
            const regMeta = getRegistrationStatusMeta(athlete.status);
            const payMeta = getPaymentStatusMeta(athlete.paymentStatus);
            const emailMeta = getChannelStatusMeta(
              athlete.emailNotificationStatus,
            );
            const waMeta = getChannelStatusMeta(
              athlete.whatsappNotificationStatus,
            );
            const emailRetryKey = `${athlete.id}:registration_created:email`;
            const waRetryKey = `${athlete.id}:registration_created:whatsapp`;

            return (
              <div
                key={athlete.id}
                className="space-y-2.5 px-4 py-3.5 text-xs hover:bg-ivory-100/60"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-obsidian-950">
                        {athlete.fullName}
                      </span>
                      <span className="rounded bg-obsidian-950 px-1.5 py-0.5 font-mono text-[10px] font-bold text-gold-300">
                        #{athlete.jerseyNumber}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-obsidian-800">
                      {athlete.teamName}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-obsidian-700">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone
                          className="h-3 w-3 text-gold-700"
                          aria-hidden="true"
                        />
                        {athlete.phone}
                      </span>
                      <span className="font-mono text-[10px] text-gold-800">
                        {formatDateTimeBR(athlete.createdAt)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onInspect(athlete)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-gold-400 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-obsidian-900 hover:border-gold-700 hover:bg-ivory-100"
                  >
                    <Eye className="h-3.5 w-3.5 text-gold-700" aria-hidden="true" />
                    <span>Ver detalhes</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${regMeta.className}`}
                  >
                    Inscrição: {regMeta.label}
                  </span>
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${payMeta.className}`}
                  >
                    Pagamento: {payMeta.label}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span
                    title={athlete.emailNotificationError || undefined}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${emailMeta.badgeClass}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${emailMeta.dotClass}`}
                    />
                    <Mail className="h-3 w-3" aria-hidden="true" />
                    <span>E-mail: {emailMeta.label}</span>
                  </span>
                  {athlete.emailNotificationStatus === 'failed' && (
                    <button
                      type="button"
                      disabled={retryingKey === emailRetryKey}
                      onClick={() => void onRetryChannel(athlete.id, 'email')}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-300 bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-800 hover:bg-red-100 disabled:opacity-60"
                    >
                      <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>
                        {retryingKey === emailRetryKey ? '...' : 'Reenviar'}
                      </span>
                    </button>
                  )}

                  <span
                    title={athlete.whatsappNotificationError || undefined}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${waMeta.badgeClass}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${waMeta.dotClass}`}
                    />
                    <MessageCircle className="h-3 w-3" aria-hidden="true" />
                    <span>WhatsApp: {waMeta.label}</span>
                  </span>
                  {athlete.whatsappNotificationStatus === 'failed' && (
                    <button
                      type="button"
                      disabled={retryingKey === waRetryKey}
                      onClick={() => void onRetryChannel(athlete.id, 'whatsapp')}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-300 bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-800 hover:bg-red-100 disabled:opacity-60"
                    >
                      <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>
                        {retryingKey === waRetryKey ? '...' : 'Reenviar'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AdminNotificationsTab({
  sessionToken,
  onToast,
  onChampionshipStarted,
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
  const [refreshing, setRefreshing] = useState(false);
  const [formError, setFormError] = useState('');
  const [savedFlash, setSavedFlash] = useState(false);
  const [runtime, setRuntime] = useState<NotificationRuntimeInfo | null>(null);
  const [testResults, setTestResults] = useState<
    NotificationDeliveryResultItem[] | null
  >(null);

  // Dados completos da aba (edicoes, atletas ativos, todos atletas, logs enriquecidos)
  const [activeChampionship, setActiveChampionship] =
    useState<ChampionshipWithStats | null>(null);
  const [championships, setChampionships] = useState<ChampionshipWithStats[]>(
    [],
  );
  const [activeRegistrations, setActiveRegistrations] = useState<
    EnrichedAdminRegistration[]
  >([]);
  const [allRegistrations, setAllRegistrations] = useState<
    EnrichedAdminRegistration[]
  >([]);
  const [logs, setLogs] = useState<NotificationLogItem[]>([]);

  // Filtros independentes das Colunas 1, 2 e 3
  const [manoelaSearch, setManoelaSearch] = useState('');
  const [manoelaStatusFilter, setManoelaStatusFilter] =
    useState<AthleteStatusFilter>('all');
  const [arthurSearch, setArthurSearch] = useState('');
  const [arthurStatusFilter, setArthurStatusFilter] =
    useState<AthleteStatusFilter>('all');
  const [participantSearch, setParticipantSearch] = useState('');
  const [participantEditionFilter, setParticipantEditionFilter] =
    useState<string>('all');
  const [participantAdminFilter, setParticipantAdminFilter] = useState<
    'all' | AdminRecipientSlot
  >('all');
  const [showConfirmParticipationPicker, setShowConfirmParticipationPicker] =
    useState(false);

  // Filtros da tabela de auditoria de notificacoes
  const [logAdminFilter, setLogAdminFilter] = useState<
    'all' | AdminRecipientSlot
  >('all');
  const [logAthleteSearch, setLogAthleteSearch] = useState('');
  const [logChampionshipFilter, setLogChampionshipFilter] =
    useState<string>('all');
  const [logChannelFilter, setLogChannelFilter] = useState<
    'all' | 'email' | 'whatsapp'
  >('all');
  const [logStatusFilter, setLogStatusFilter] = useState<
    'all' | NotificationChannelStatus
  >('all');

  // Modais e estados de acao
  const [selectedAthleteId, setSelectedAthleteId] = useState<string | null>(
    null,
  );
  const [showArchivedModal, setShowArchivedModal] = useState(false);
  const [showArchiveConfirmModal, setShowArchiveConfirmModal] = useState(false);
  const [archivingChampionship, setArchivingChampionship] = useState(false);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const [updatingParticipationId, setUpdatingParticipationId] = useState<
    string | null
  >(null);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setFormError('');
      try {
        const res = await fetch(apiUrl('/api/admin/notifications/overview'), {
          headers: { Authorization: `Bearer ${sessionToken}` },
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          settings?: NotificationSettingsPayload;
          runtime?: NotificationRuntimeInfo;
          activeChampionship?: ChampionshipWithStats;
          championships?: ChampionshipWithStats[];
          activeRegistrations?: EnrichedAdminRegistration[];
          allRegistrations?: EnrichedAdminRegistration[];
          logs?: NotificationLogItem[];
        };
        if (!res.ok || !data.ok) {
          setFormError(
            data.error ||
              'Não foi possível carregar os dados do painel de notificações.',
          );
          return;
        }
        if (data.settings && !silent) {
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
        if (data.activeChampionship)
          setActiveChampionship(data.activeChampionship);
        if (Array.isArray(data.championships))
          setChampionships(data.championships);
        if (Array.isArray(data.activeRegistrations))
          setActiveRegistrations(data.activeRegistrations);
        if (Array.isArray(data.allRegistrations))
          setAllRegistrations(data.allRegistrations);
        if (Array.isArray(data.logs)) setLogs(data.logs);
      } catch {
        setFormError('Erro de conexão ao carregar o painel de notificações.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [sessionToken],
  );

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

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
      await loadOverview(true);
    } catch {
      setFormError('Erro de conexão ao salvar configurações de notificações.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestNotifications(
    targetSlot: 'all' | AdminRecipientSlot = 'all',
  ) {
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
        body: JSON.stringify({ targetSlot }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        results?: NotificationDeliveryResultItem[];
        runtime?: NotificationRuntimeInfo;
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
        const failedCount = data.results.filter(
          (r) => r.status === 'failed',
        ).length;
        if (sentCount > 0 && failedCount === 0) {
          onToast(
            `Teste real concluído: ${sentCount} notificação(ões) enviada(s). A ordem da distribuição alternada não foi alterada.`,
          );
        } else if (sentCount > 0 && failedCount > 0) {
          onToast(
            `Teste parcial: ${sentCount} enviada(s) e ${failedCount} com falha.`,
          );
        } else if (failedCount > 0) {
          onToast(
            'Nenhuma notificação pôde ser entregue. Veja o motivo exato retornado abaixo.',
          );
        } else {
          onToast('Nenhum canal configurado para teste.');
        }
      }
      await loadOverview(true);
    } catch {
      setFormError('Erro de conexão ao disparar o teste de notificações.');
    } finally {
      setTesting(false);
    }
  }

  async function handleRetryNotification(
    registrationId: string,
    eventType: NotificationLogItem['eventType'],
    channel?: 'email' | 'whatsapp',
  ) {
    const key = `${registrationId}:${eventType}:${channel || 'all'}`;
    setRetryingKey(key);
    try {
      const res = await fetch(apiUrl('/api/admin/notifications/retry'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          registrationId,
          eventType: eventType === 'test' ? 'registration_created' : eventType,
          channel,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        assignedAdminSlot?: AdminRecipientSlot;
        results?: NotificationDeliveryResultItem[];
      };
      if (!res.ok || !data.ok) {
        onToast(
          data.error || 'Não foi possível reenviar a notificação ao administrador responsável.',
        );
        return;
      }
      const sent = (data.results ?? []).filter((r) => r.status === 'sent').length;
      const adminName = data.assignedAdminSlot
        ? ADMIN_DISPLAY_NAME[data.assignedAdminSlot]
        : 'administrador responsável';
      onToast(
        sent > 0
          ? `Notificação reenviada com sucesso exclusivamente para ${adminName}.`
          : `Tentativa registrada exclusivamente para ${adminName}. Confira o status no registro abaixo.`,
      );
      await loadOverview(true);
    } catch {
      onToast('Erro de conexão ao reenviar a notificação.');
    } finally {
      setRetryingKey(null);
    }
  }

  async function handleToggleParticipation(
    athlete: EnrichedAdminRegistration,
    participated: boolean,
  ) {
    setUpdatingParticipationId(athlete.id);
    try {
      const res = await fetch(
        apiUrl(
          `/api/admin/registrations/${encodeURIComponent(athlete.id)}/participation`,
        ),
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
          },
          body: JSON.stringify({ participated }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        onToast(
          data.error || 'Não foi possível atualizar a participação nos jogos.',
        );
        return;
      }
      onToast(
        participated
          ? `Participação de ${athlete.fullName} nos jogos confirmada com sucesso.`
          : `Participação de ${athlete.fullName} removida do histórico de jogos.`,
      );
      await loadOverview(true);
    } catch {
      onToast('Erro de conexão ao atualizar a participação do atleta.');
    } finally {
      setUpdatingParticipationId(null);
    }
  }

  async function handleConfirmArchiveAndStart(newEditionName: string) {
    setArchivingChampionship(true);
    try {
      const res = await fetch(
        apiUrl('/api/admin/championships/archive-and-start'),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
          },
          body: JSON.stringify({
            confirmed: true,
            newEditionName,
          }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        newEdition?: { name?: string };
      };
      if (!res.ok || !data.ok) {
        onToast(
          data.error ||
            'Não foi possível encerrar a edição atual e iniciar o novo campeonato.',
        );
        return;
      }
      setShowArchiveConfirmModal(false);
      onToast(
        `Edição anterior arquivada! "${data.newEdition?.name || newEditionName}" iniciada com distribuição reiniciada na Manoela Mocelin.`,
      );
      onChampionshipStarted?.(data.newEdition?.name || newEditionName);
      await loadOverview(true);
    } catch {
      onToast('Erro de conexão ao encerrar e iniciar nova edição.');
    } finally {
      setArchivingChampionship(false);
    }
  }

  const manoelaAthletes = useMemo(
    () =>
      activeRegistrations.filter((r) => r.assignedAdminSlot === 'admin1'),
    [activeRegistrations],
  );
  const arthurAthletes = useMemo(
    () =>
      activeRegistrations.filter((r) => r.assignedAdminSlot === 'admin2'),
    [activeRegistrations],
  );

  // Coluna 3: SOMENTE atletas com participacao real confirmada nos jogos
  const confirmedParticipants = useMemo(
    () =>
      allRegistrations.filter((a) => {
        if (!a.participatedInGames) return false;
        if (
          participantEditionFilter !== 'all' &&
          a.championshipId !== participantEditionFilter
        ) {
          return false;
        }
        if (
          participantAdminFilter !== 'all' &&
          a.assignedAdminSlot !== participantAdminFilter
        ) {
          return false;
        }
        const q = participantSearch.trim().toLowerCase();
        if (!q) return true;
        return (
          a.fullName.toLowerCase().includes(q) ||
          a.teamName.toLowerCase().includes(q) ||
          a.championshipName.toLowerCase().includes(q) ||
          String(a.jerseyNumber).includes(q)
        );
      }),
    [
      allRegistrations,
      participantEditionFilter,
      participantAdminFilter,
      participantSearch,
    ],
  );

  // Atletas elegiveis da edicao atual para confirmar participacao real nos jogos
  const activeEligibleForParticipation = useMemo(
    () => activeRegistrations.filter((a) => a.status !== 'declined'),
    [activeRegistrations],
  );

  // Logs filtrados da tabela de auditoria
  const filteredLogs = useMemo(
    () =>
      logs.filter((log) => {
        if (
          logAdminFilter !== 'all' &&
          log.recipientSlot !== logAdminFilter
        ) {
          return false;
        }
        if (
          logChampionshipFilter !== 'all' &&
          log.championshipId !== logChampionshipFilter
        ) {
          return false;
        }
        if (logChannelFilter !== 'all' && log.channel !== logChannelFilter) {
          return false;
        }
        if (logStatusFilter !== 'all' && log.status !== logStatusFilter) {
          return false;
        }
        const q = logAthleteSearch.trim().toLowerCase();
        if (!q) return true;
        return (
          (log.athleteName || '').toLowerCase().includes(q) ||
          (log.championshipName || '').toLowerCase().includes(q) ||
          (log.errorMessage || '').toLowerCase().includes(q) ||
          EVENT_LABEL[log.eventType].toLowerCase().includes(q)
        );
      }),
    [
      logs,
      logAdminFilter,
      logChampionshipFilter,
      logChannelFilter,
      logStatusFilter,
      logAthleteSearch,
    ],
  );

  const selectedAthlete = useMemo(
    () =>
      selectedAthleteId
        ? allRegistrations.find((r) => r.id === selectedAthleteId) ?? null
        : null,
    [allRegistrations, selectedAthleteId],
  );

  const archivedCount = useMemo(
    () => championships.filter((c) => c.status === 'archived').length,
    [championships],
  );

  return (
    <div className="space-y-8">
      {/* 1. Configuracoes privadas de contatos dos administradores */}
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
              Distribuição alternada automática (Round Robin) · Notificações 100% privadas
            </p>
            <p className="mt-1 text-ivory-200/90">
              Cada nova inscrição é atribuída automaticamente e de forma alternada
              entre <strong className="text-gold-300">Manoela Mocelin</strong> e{' '}
              <strong className="text-gold-300">Arthur</strong> (1º Manoela, 2º Arthur,
              3º Manoela...). Todas as notificações daquela inscrição (cadastro,
              comprovante Pix, atualização de pagamento e confirmação) são enviadas
              exclusivamente ao administrador responsável, sem duplicidade.
            </p>
          </div>
        </div>

        {loading ? (
          <p className="py-6 text-center text-xs text-gold-700">
            Carregando configurações privadas e distribuição de atletas...
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-lg border border-gold-300/70 bg-white p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-gold-200 pb-2.5">
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      className="h-4 w-4 text-gold-700"
                      aria-hidden="true"
                    />
                    <h3 className="font-display text-sm font-bold text-obsidian-900">
                      {ADMIN_FULL_LABEL.admin1}
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={saving || testing}
                    onClick={() => void handleTestNotifications('admin1')}
                    className="cursor-pointer rounded border border-gold-300 bg-ivory-100 px-2 py-1 text-[10px] font-bold text-obsidian-900 hover:border-gold-600 disabled:opacity-50"
                  >
                    Testar Manoela
                  </button>
                </div>

                <div>
                  <label htmlFor="admin1-email" className={labelClass}>
                    E-mail da Administradora 1
                  </label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold-700"
                      aria-hidden="true"
                    />
                    <input
                      id="admin1-email"
                      type="email"
                      placeholder="manoela@exemplo.com"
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
                    WhatsApp da Administradora 1 (com DDD)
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
                <div className="flex items-center justify-between gap-2 border-b border-gold-200 pb-2.5">
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      className="h-4 w-4 text-gold-700"
                      aria-hidden="true"
                    />
                    <h3 className="font-display text-sm font-bold text-obsidian-900">
                      {ADMIN_FULL_LABEL.admin2}
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={saving || testing}
                    onClick={() => void handleTestNotifications('admin2')}
                    className="cursor-pointer rounded border border-gold-300 bg-ivory-100 px-2 py-1 text-[10px] font-bold text-obsidian-900 hover:border-gold-600 disabled:opacity-50"
                  >
                    Testar Arthur
                  </button>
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
                      placeholder="arthur@exemplo.com"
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
                onClick={() => void handleTestNotifications('all')}
                className="gold-outline-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-semibold disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {testing ? 'Enviando teste...' : 'Testar notificações'}
                </span>
              </button>

              <span className="text-[11px] text-gold-800">
                Testes administrativos não alteram a fila alternada dos atletas reais.
              </span>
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
                          className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500"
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
                          {ADMIN_DISPLAY_NAME[item.recipientSlot]} ·{' '}
                          {item.channel === 'email' ? 'E-mail' : 'WhatsApp'}
                        </p>
                        <p
                          className={
                            item.status === 'sent'
                              ? 'font-semibold text-emerald-700'
                              : item.status === 'skipped_unconfigured'
                                ? 'text-zinc-600'
                                : 'font-semibold text-red-700'
                          }
                        >
                          {item.status === 'sent'
                            ? 'Enviado com sucesso'
                            : item.status === 'skipped_unconfigured'
                              ? 'Canal não configurado'
                              : 'Falha no envio'}
                        </p>
                        {item.status === 'sent' && item.providerMessageId && (
                          <p className="mt-0.5 break-all font-mono text-[11px] text-emerald-800/80">
                            ID: {item.providerMessageId}
                          </p>
                        )}
                        {item.error && (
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

      {/* 2. Quatro Colunas / Paineis Administrativos ACIMA do Registro de Envios */}
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold-300/70 bg-ivory-100 px-5 py-4">
          <div>
            <h3 className="font-display text-sm font-bold text-obsidian-900 uppercase">
              Central de Distribuição, Participantes e Edições
            </h3>
            <p className="mt-0.5 text-[11px] text-gold-800">
              {activeChampionship
                ? `Edição ativa: ${activeChampionship.name} · Próximo atleta vai para ${ADMIN_DISPLAY_NAME[activeChampionship.nextAdminSlot]}.`
                : 'Distribuição alternada ativa entre Manoela Mocelin e Arthur.'}
            </p>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadOverview(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gold-300 bg-white px-3 py-1.5 text-xs font-semibold text-obsidian-900 hover:border-gold-600 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-gold-700 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Atualizar painel</span>
          </button>
        </div>

        {/* Colunas 1 e 2: Manoela Mocelin & Arthur */}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <AdminAssignedColumn
            slot="admin1"
            title="Coluna 1 — Manoela Mocelin"
            subtitle="Atletas sob responsabilidade exclusiva da Administradora 1 na edição atual."
            isNextInQueue={activeChampionship?.nextAdminSlot === 'admin1'}
            athletes={manoelaAthletes}
            search={manoelaSearch}
            statusFilter={manoelaStatusFilter}
            retryingKey={retryingKey}
            onSearchChange={setManoelaSearch}
            onStatusFilterChange={setManoelaStatusFilter}
            onInspect={(a) => setSelectedAthleteId(a.id)}
            onRetryChannel={(regId, ch) =>
              handleRetryNotification(regId, 'registration_created', ch)
            }
          />

          <AdminAssignedColumn
            slot="admin2"
            title="Coluna 2 — Arthur"
            subtitle="Atletas sob responsabilidade exclusiva do Administrador 2 na edição atual."
            isNextInQueue={activeChampionship?.nextAdminSlot === 'admin2'}
            athletes={arthurAthletes}
            search={arthurSearch}
            statusFilter={arthurStatusFilter}
            retryingKey={retryingKey}
            onSearchChange={setArthurSearch}
            onStatusFilterChange={setArthurStatusFilter}
            onInspect={(a) => setSelectedAthleteId(a.id)}
            onRetryChannel={(regId, ch) =>
              handleRetryNotification(regId, 'registration_created', ch)
            }
          />
        </div>

        {/* Colunas 3 e 4: Historico de Participantes & Gerenciar Campeonato */}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          {/* COLUNA 3 — HISTORICO DE PARTICIPANTES */}
          <div className="royal-panel flex flex-col overflow-hidden rounded-xl">
            <div className="border-b border-gold-300/70 bg-ivory-100 px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Users
                      className="h-4 w-4 shrink-0 text-gold-700"
                      aria-hidden="true"
                    />
                    <h4 className="font-display text-sm font-bold text-obsidian-900 uppercase">
                      Coluna 3 — Histórico de Participantes
                    </h4>
                  </div>
                  <p className="mt-0.5 text-[11px] text-gold-800">
                    Apenas atletas que concluíram a inscrição e tiveram participação real nos jogos confirmada.
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="inline-flex items-center rounded-md border border-gold-300 bg-white px-2.5 py-1 text-[11px] font-bold text-obsidian-900">
                    {confirmedParticipants.length}{' '}
                    {confirmedParticipants.length === 1
                      ? 'participante'
                      : 'participantes'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setShowConfirmParticipationPicker((prev) => !prev)
                    }
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-gold-500 bg-obsidian-950 px-2.5 py-1 text-[11px] font-bold text-gold-300 hover:bg-obsidian-800"
                  >
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {showConfirmParticipationPicker
                        ? 'Fechar lista'
                        : 'Confirmar presença'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Painel administrativo rapido para confirmar participacao real nos jogos da edicao atual */}
            {showConfirmParticipationPicker && (
              <div className="border-b border-gold-300 bg-obsidian-950 px-4 py-3.5 text-ivory-100 space-y-2.5">
                <p className="text-[11px] font-bold text-gold-300">
                  Confirmar participação real nos jogos —{' '}
                  {activeChampionship?.name || 'Edição atual'}
                </p>
                {activeEligibleForParticipation.length === 0 ? (
                  <p className="text-[11px] text-ivory-200/80">
                    Nenhum atleta inscrito na edição atual disponível para confirmação.
                  </p>
                ) : (
                  <div className="max-h-48 divide-y divide-gold-400/20 overflow-y-auto rounded-md border border-gold-400/30 bg-obsidian-900">
                    {activeEligibleForParticipation.map((a) => {
                      const busy = updatingParticipationId === a.id;
                      return (
                        <div
                          key={a.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="font-bold text-white">
                              {a.fullName}
                            </span>{' '}
                            <span className="font-mono text-gold-300">
                              #{a.jerseyNumber}
                            </span>
                            <span className="ml-1.5 text-ivory-200/75">
                              · {a.teamName} ({ADMIN_DISPLAY_NAME[a.assignedAdminSlot]})
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleToggleParticipation(
                                a,
                                !a.participatedInGames,
                              )
                            }
                            className={
                              a.participatedInGames
                                ? 'cursor-pointer rounded border border-emerald-400/60 bg-emerald-500/20 px-2 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50'
                                : 'cursor-pointer rounded border border-gold-400/70 bg-gold-500/15 px-2 py-1 text-[10px] font-bold text-gold-200 hover:bg-gold-500/30 disabled:opacity-50'
                            }
                          >
                            {busy
                              ? 'Salvando...'
                              : a.participatedInGames
                                ? 'Participou ✓'
                                : 'Confirmar jogo'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Filtros da Coluna 3 (incluindo consulta a campeonatos anteriores) */}
            <div className="grid grid-cols-1 gap-2 border-b border-gold-200 bg-white px-4 py-3 sm:grid-cols-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gold-700"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={participantSearch}
                  onChange={(e) => setParticipantSearch(e.target.value)}
                  placeholder="Buscar atleta ou equipe..."
                  aria-label="Pesquisar histórico de participantes"
                  className={`${compactInputClass} pl-8`}
                />
              </div>
              <select
                value={participantEditionFilter}
                onChange={(e) => setParticipantEditionFilter(e.target.value)}
                aria-label="Filtrar participantes por edição do campeonato"
                className={compactInputClass}
              >
                <option value="all">Todas as edições</option>
                {championships.map((ed) => (
                  <option key={ed.id} value={ed.id}>
                    {ed.name} {ed.status === 'active' ? '(Ativa)' : '(Arquivada)'}
                  </option>
                ))}
              </select>
              <select
                value={participantAdminFilter}
                onChange={(e) =>
                  setParticipantAdminFilter(
                    e.target.value as 'all' | AdminRecipientSlot,
                  )
                }
                aria-label="Filtrar participantes por administrador responsável"
                className={compactInputClass}
              >
                <option value="all">Todos os administradores</option>
                <option value="admin1">Manoela Mocelin</option>
                <option value="admin2">Arthur</option>
              </select>
            </div>

            {confirmedParticipants.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-gold-700 space-y-1.5">
                <p className="font-semibold text-obsidian-900">
                  Nenhum atleta com participação em jogos confirmada para este filtro.
                </p>
                <p>
                  Clique em &quot;Confirmar presença&quot; acima ou abra os detalhes de um atleta para registrar sua participação real nos jogos.
                </p>
              </div>
            ) : (
              <div className="max-h-[420px] divide-y divide-ivory-200 overflow-y-auto">
                {confirmedParticipants.map((athlete) => {
                  const regMeta = getRegistrationStatusMeta(athlete.status);
                  const payMeta = getPaymentStatusMeta(athlete.paymentStatus);
                  return (
                    <div
                      key={athlete.id}
                      className="space-y-1.5 px-4 py-3 text-xs hover:bg-ivory-100/60"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-obsidian-950">
                              {athlete.fullName}
                            </span>
                            <span className="rounded bg-obsidian-950 px-1.5 py-0.5 font-mono text-[10px] font-bold text-gold-300">
                              #{athlete.jerseyNumber}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 border border-emerald-200">
                              <CheckCircle2
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                              <span>Participou dos jogos</span>
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-obsidian-800">
                            {athlete.teamName} · Responsável:{' '}
                            <span className="font-semibold">
                              {ADMIN_DISPLAY_NAME[athlete.assignedAdminSlot]}
                            </span>
                          </p>
                          <p className="text-[10px] font-semibold text-gold-800">
                            Edição: {athlete.championshipName}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedAthleteId(athlete.id)}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-gold-300 bg-white px-2 py-1 text-[10px] font-semibold text-obsidian-900 hover:border-gold-600"
                        >
                          <Eye className="h-3 w-3 text-gold-700" aria-hidden="true" />
                          <span>Detalhes</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${regMeta.className}`}
                        >
                          Inscrição: {regMeta.label}
                        </span>
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${payMeta.className}`}
                        >
                          Pagamento: {payMeta.label}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* COLUNA 4 — GERENCIAR CAMPEONATO */}
          <div className="royal-panel flex flex-col overflow-hidden rounded-xl">
            <div className="border-b border-gold-300/70 bg-obsidian-950 px-5 py-4 text-ivory-100">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Trophy
                      className="h-4 w-4 shrink-0 text-gold-400"
                      aria-hidden="true"
                    />
                    <h4 className="font-display text-sm font-bold text-gold-300 uppercase">
                      Coluna 4 — Gerenciar Campeonato
                    </h4>
                  </div>
                  <p className="mt-0.5 text-[11px] text-ivory-200/80">
                    Controle da edição ativa, arquivamento seguro e consulta de campeonatos anteriores.
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-bold text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <span>
                    {activeChampionship?.status === 'active'
                      ? 'Edição ativa'
                      : 'Arquivada'}
                  </span>
                </span>
              </div>
            </div>

            <div className="flex-1 space-y-5 p-5">
              <div className="rounded-lg border border-gold-300 bg-ivory-100/70 p-4">
                <p className="text-[10px] font-bold tracking-wider text-gold-800 uppercase">
                  Edição atual em andamento
                </p>
                <p className="mt-1 font-display text-lg font-bold text-obsidian-950">
                  {activeChampionship?.name || 'Royal Cup POA — Edição 1'}
                </p>
                <p className="mt-1 text-[11px] text-obsidian-700">
                  Iniciada em {formatDateTimeBR(activeChampionship?.startedAt)} ·
                  Próximo da fila alternada:{' '}
                  <strong className="text-obsidian-950">
                    {activeChampionship
                      ? ADMIN_DISPLAY_NAME[activeChampionship.nextAdminSlot]
                      : 'Manoela Mocelin'}
                  </strong>
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-gold-200 bg-white p-3.5">
                  <p className="text-[10px] font-bold text-gold-800 uppercase">
                    Total inscritos
                  </p>
                  <p className="mt-1 font-display text-xl font-bold text-obsidian-950">
                    {activeChampionship?.stats.totalRegistrations ??
                      activeRegistrations.length}
                  </p>
                </div>

                <div className="rounded-lg border border-gold-200 bg-white p-3.5">
                  <p className="text-[10px] font-bold text-gold-800 uppercase">
                    Pagamentos confirmados
                  </p>
                  <p className="mt-1 font-display text-xl font-bold text-emerald-700">
                    {activeChampionship?.stats.confirmedPayments ?? 0}
                  </p>
                </div>

                <div className="rounded-lg border border-gold-200 bg-white p-3.5">
                  <p className="text-[10px] font-bold text-gold-800 uppercase">
                    Atletas participantes
                  </p>
                  <p className="mt-1 font-display text-xl font-bold text-obsidian-950">
                    {activeChampionship?.stats.participantsCount ?? 0}
                  </p>
                </div>

                <div className="rounded-lg border border-gold-200 bg-white p-3.5">
                  <p className="text-[10px] font-bold text-gold-800 uppercase">
                    Atribuídos à Manoela
                  </p>
                  <p className="mt-1 font-display text-xl font-bold text-obsidian-950">
                    {activeChampionship?.stats.manoelaCount ??
                      manoelaAthletes.length}
                  </p>
                </div>

                <div className="rounded-lg border border-gold-200 bg-white p-3.5">
                  <p className="text-[10px] font-bold text-gold-800 uppercase">
                    Atribuídos ao Arthur
                  </p>
                  <p className="mt-1 font-display text-xl font-bold text-obsidian-950">
                    {activeChampionship?.stats.arthurCount ??
                      arthurAthletes.length}
                  </p>
                </div>

                <div className="rounded-lg border border-gold-200 bg-white p-3.5">
                  <p className="text-[10px] font-bold text-gold-800 uppercase">
                    Edições arquivadas
                  </p>
                  <p className="mt-1 font-display text-xl font-bold text-gold-800">
                    {archivedCount}
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 pt-1 sm:flex-row">
                <button
                  type="button"
                  onClick={() => setShowArchivedModal(true)}
                  className="gold-outline-btn inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-md px-4 py-2.5 text-xs font-bold"
                >
                  <Archive className="h-4 w-4" aria-hidden="true" />
                  <span>Consultar campeonatos anteriores</span>
                </button>

                <button
                  type="button"
                  disabled={!activeChampionship}
                  onClick={() => setShowArchiveConfirmModal(true)}
                  className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border border-gold-500 bg-obsidian-950 px-4 py-2.5 text-xs font-bold text-gold-300 hover:bg-obsidian-800 disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>Encerrar campeonato e iniciar nova edição</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Registro de Envios de Notificacoes (Tabela de Auditoria Completa com Filtros) */}
      <div className="royal-panel overflow-hidden rounded-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gold-300/60 bg-ivory-100 px-6 py-4">
          <div>
            <h3 className="font-display text-sm font-bold text-obsidian-900">
              Registro de envios de notificações
            </h3>
            <p className="mt-0.5 text-[11px] text-gold-800">
              Auditoria completa de envios por atleta, administrador responsável,
              edição, canal e status (preservando todo o histórico).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-100 px-2 py-0.5 text-emerald-800">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Enviado
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-100 px-2 py-0.5 text-amber-800">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              Pendente
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-100 px-2 py-0.5 text-red-800">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
              Falha
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-zinc-300 bg-zinc-100 px-2 py-0.5 text-zinc-700">
              <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
              Não configurado
            </span>
          </div>
        </div>

        {/* Barra de filtros da auditoria */}
        <div className="grid grid-cols-1 gap-2.5 border-b border-gold-200 bg-white px-5 py-3.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gold-700"
              aria-hidden="true"
            />
            <input
              type="text"
              value={logAthleteSearch}
              onChange={(e) => setLogAthleteSearch(e.target.value)}
              placeholder="Filtrar por atleta ou detalhe..."
              aria-label="Filtrar registros por atleta"
              className={`${compactInputClass} pl-8`}
            />
          </div>

          <select
            value={logAdminFilter}
            onChange={(e) =>
              setLogAdminFilter(e.target.value as 'all' | AdminRecipientSlot)
            }
            aria-label="Filtrar registros por administrador"
            className={compactInputClass}
          >
            <option value="all">Administrador: Todos</option>
            <option value="admin1">Manoela Mocelin</option>
            <option value="admin2">Arthur</option>
          </select>

          <select
            value={logChampionshipFilter}
            onChange={(e) => setLogChampionshipFilter(e.target.value)}
            aria-label="Filtrar registros por campeonato"
            className={compactInputClass}
          >
            <option value="all">Campeonato: Todas as edições</option>
            {championships.map((ed) => (
              <option key={ed.id} value={ed.id}>
                {ed.name}
              </option>
            ))}
          </select>

          <select
            value={logChannelFilter}
            onChange={(e) =>
              setLogChannelFilter(
                e.target.value as 'all' | 'email' | 'whatsapp',
              )
            }
            aria-label="Filtrar registros por canal"
            className={compactInputClass}
          >
            <option value="all">Canal: Todos</option>
            <option value="email">E-mail</option>
            <option value="whatsapp">WhatsApp</option>
          </select>

          <select
            value={logStatusFilter}
            onChange={(e) =>
              setLogStatusFilter(
                e.target.value as 'all' | NotificationChannelStatus,
              )
            }
            aria-label="Filtrar registros por status"
            className={compactInputClass}
          >
            <option value="all">Status: Todos</option>
            <option value="sent">Enviado / Confirmado</option>
            <option value="pending">Pendente</option>
            <option value="failed">Falha</option>
            <option value="unconfigured">Canal não configurado</option>
          </select>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-gold-700 space-y-1">
            <Filter className="mx-auto h-5 w-5 text-gold-600" aria-hidden="true" />
            <p>
              {logs.length === 0
                ? 'Nenhum envio de notificação registrado ainda.'
                : 'Nenhum registro encontrado para os filtros selecionados.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-xs">
              <thead className="border-b border-gold-300/60 bg-ivory-100/70 text-[11px] text-gold-800">
                <tr>
                  <th className="py-3 pl-5 pr-3">Data / Horário</th>
                  <th className="px-3 py-3">Evento</th>
                  <th className="px-3 py-3">Atleta</th>
                  <th className="px-3 py-3">Responsável</th>
                  <th className="px-3 py-3">Edição</th>
                  <th className="px-3 py-3">Canal</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="py-3 pl-3 pr-5">Detalhes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ivory-200">
                {filteredLogs.map((log) => {
                  const statusMeta = getChannelStatusMeta(log.status);
                  const retryId = `${log.registrationId || ''}:${log.eventType}:${log.channel}`;
                  return (
                    <tr key={log.id} className="hover:bg-ivory-100/60">
                      <td className="py-3 pl-5 pr-3 font-mono text-[11px] text-obsidian-800 whitespace-nowrap">
                        {formatDateTimeBR(log.sentAt || log.createdAt)}
                      </td>
                      <td className="px-3 py-3 font-semibold text-obsidian-900 whitespace-nowrap">
                        {EVENT_LABEL[log.eventType]}
                      </td>
                      <td className="px-3 py-3 font-medium text-obsidian-900 whitespace-nowrap">
                        {log.athleteName || '—'}
                      </td>
                      <td className="px-3 py-3 font-semibold text-obsidian-800 whitespace-nowrap">
                        {ADMIN_DISPLAY_NAME[log.recipientSlot]}
                      </td>
                      <td className="px-3 py-3 text-[11px] text-obsidian-700 whitespace-nowrap">
                        {log.championshipName || '—'}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 rounded border border-gold-300 bg-ivory-100 px-2 py-0.5 text-[11px] font-semibold text-obsidian-900">
                          {log.channel === 'email' ? (
                            <Mail
                              className="h-3 w-3 text-gold-700"
                              aria-hidden="true"
                            />
                          ) : (
                            <MessageCircle
                              className="h-3 w-3 text-gold-700"
                              aria-hidden="true"
                            />
                          )}
                          <span>
                            {log.channel === 'email' ? 'E-mail' : 'WhatsApp'}
                          </span>
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${statusMeta.badgeClass}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`}
                          />
                          <span>{statusMeta.label}</span>
                        </span>
                      </td>
                      <td className="py-3 pl-3 pr-5 text-[11px] text-obsidian-800 max-w-[300px] break-words">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {log.status === 'sent'
                              ? log.providerMessageId
                                ? `ID: ${log.providerMessageId}`
                                : 'Entregue ao provedor'
                              : log.errorMessage || '—'}
                          </span>
                          {log.status === 'failed' &&
                            log.registrationId &&
                            log.eventType !== 'test' && (
                              <button
                                type="button"
                                disabled={retryingKey === retryId}
                                onClick={() =>
                                  void handleRetryNotification(
                                    log.registrationId!,
                                    log.eventType,
                                    log.channel,
                                  )
                                }
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-800 hover:bg-red-100 disabled:opacity-60"
                              >
                                <RotateCcw
                                  className="h-2.5 w-2.5"
                                  aria-hidden="true"
                                />
                                <span>
                                  {retryingKey === retryId
                                    ? 'Reenviando...'
                                    : 'Reenviar'}
                                </span>
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modais interativos */}
      {selectedAthlete && (
        <RegistrationDetailModal
          athlete={selectedAthlete}
          logs={logs}
          retryingKey={retryingKey}
          updatingParticipationId={updatingParticipationId}
          onClose={() => setSelectedAthleteId(null)}
          onRetryNotification={handleRetryNotification}
          onToggleParticipation={handleToggleParticipation}
        />
      )}

      {showArchivedModal && (
        <ArchivedChampionshipsModal
          championships={championships}
          allRegistrations={allRegistrations}
          onClose={() => setShowArchivedModal(false)}
          onInspectAthlete={(a) => setSelectedAthleteId(a.id)}
        />
      )}

      {showArchiveConfirmModal && activeChampionship && (
        <ArchiveChampionshipConfirmModal
          currentEdition={activeChampionship}
          archiving={archivingChampionship}
          onCancel={() => setShowArchiveConfirmModal(false)}
          onConfirm={handleConfirmArchiveAndStart}
        />
      )}
    </div>
  );
}
