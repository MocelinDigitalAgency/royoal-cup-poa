import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Eye,
  Mail,
  MessageCircle,
  Phone,
  RotateCcw,
  ShieldCheck,
  Trophy,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ADMIN_DISPLAY_NAME,
  EVENT_LABEL,
  formatDateTimeBR,
  getChannelStatusMeta,
  getPaymentStatusMeta,
  getRegistrationStatusMeta,
  type ChampionshipWithStats,
  type EnrichedAdminRegistration,
  type NotificationLogItem,
} from './notificationsTypes';

interface RegistrationDetailModalProps {
  athlete: EnrichedAdminRegistration;
  logs: NotificationLogItem[];
  retryingKey: string | null;
  updatingParticipationId: string | null;
  onClose: () => void;
  onRetryNotification: (
    registrationId: string,
    eventType: NotificationLogItem['eventType'],
    channel?: 'email' | 'whatsapp',
  ) => Promise<void>;
  onToggleParticipation: (
    athlete: EnrichedAdminRegistration,
    participated: boolean,
  ) => Promise<void>;
}

export function RegistrationDetailModal({
  athlete,
  logs,
  retryingKey,
  updatingParticipationId,
  onClose,
  onRetryNotification,
  onToggleParticipation,
}: RegistrationDetailModalProps) {
  const regMeta = getRegistrationStatusMeta(athlete.status);
  const payMeta = getPaymentStatusMeta(athlete.paymentStatus);
  const emailMeta = getChannelStatusMeta(athlete.emailNotificationStatus);
  const waMeta = getChannelStatusMeta(athlete.whatsappNotificationStatus);
  const athleteLogs = useMemo(
    () => logs.filter((l) => l.registrationId === athlete.id),
    [logs, athlete.id],
  );
  const isToggling = updatingParticipationId === athlete.id;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Detalhes da inscrição de ${athlete.fullName}`}
      className="fixed inset-0 z-[75] flex items-center justify-center bg-obsidian-950/75 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-gold-400/70 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-gold-300 bg-obsidian-950 px-5 py-4 text-ivory-100">
          <div className="min-w-0">
            <p className="text-[10px] font-bold tracking-[0.14em] text-gold-400 uppercase">
              Detalhes da Inscrição · {athlete.championshipName}
            </p>
            <h3 className="mt-0.5 truncate font-display text-base font-bold text-white">
              {athlete.fullName}{' '}
              <span className="ml-1 rounded bg-gold-500/20 px-1.5 py-0.5 font-mono text-xs text-gold-300">
                #{athlete.jerseyNumber}
              </span>
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes da inscrição"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-gold-400/40 text-gold-300 hover:bg-obsidian-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-gold-200 bg-ivory-100/60 p-3.5 space-y-1.5">
              <p className="text-[10px] font-bold tracking-wider text-gold-800 uppercase">
                Dados do Atleta
              </p>
              <p className="text-obsidian-900">
                <span className="font-semibold">Equipe:</span> {athlete.teamName}
              </p>
              <p className="flex items-center gap-1.5 text-obsidian-900">
                <Phone className="h-3.5 w-3.5 text-gold-700" aria-hidden="true" />
                <span className="font-mono">{athlete.phone}</span>
              </p>
              <p className="text-obsidian-900">
                <span className="font-semibold">Idade:</span> {athlete.age} anos ·{' '}
                <span className="font-semibold">Camisa:</span> #{athlete.jerseyNumber}
              </p>
              <p className="text-obsidian-900">
                <span className="font-semibold">Protocolo:</span>{' '}
                <span className="font-mono">{athlete.paymentRef || '—'}</span>
              </p>
              <p className="text-obsidian-800">
                <span className="font-semibold">Inscrito em:</span>{' '}
                {formatDateTimeBR(athlete.createdAt)}
              </p>
            </div>

            <div className="rounded-lg border border-gold-200 bg-ivory-100/60 p-3.5 space-y-2">
              <p className="text-[10px] font-bold tracking-wider text-gold-800 uppercase">
                Responsável & Status
              </p>
              <div className="flex items-center gap-1.5 font-bold text-obsidian-900">
                <ShieldCheck className="h-4 w-4 text-gold-700" aria-hidden="true" />
                <span>
                  Responsável: {ADMIN_DISPLAY_NAME[athlete.assignedAdminSlot]}
                </span>
                {athlete.assignedAdminOrder ? (
                  <span className="font-mono text-[10px] text-gold-700">
                    (#{athlete.assignedAdminOrder} na fila)
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold ${regMeta.className}`}
                >
                  Inscrição: {regMeta.label}
                </span>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold ${payMeta.className}`}
                >
                  Pagamento: {payMeta.label}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${emailMeta.badgeClass}`}
                >
                  <Mail className="h-3 w-3" aria-hidden="true" />
                  <span>E-mail: {emailMeta.label}</span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${waMeta.badgeClass}`}
                >
                  <MessageCircle className="h-3 w-3" aria-hidden="true" />
                  <span>WhatsApp: {waMeta.label}</span>
                </span>
              </div>
              {athlete.paymentTransactionId && (
                <p className="break-all font-mono text-[10px] text-emerald-800">
                  TX Pix: {athlete.paymentTransactionId}
                </p>
              )}
            </div>
          </div>

          {/* Controle explicito de participacao real nos jogos */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gold-300 bg-obsidian-950 px-4 py-3 text-ivory-100">
            <div className="min-w-0 flex-1">
              <p className="font-bold text-gold-300">
                Participação real nos jogos do campeonato
              </p>
              <p className="mt-0.5 text-[11px] text-ivory-200/85">
                {athlete.participatedInGames
                  ? `Participação confirmada em ${formatDateTimeBR(athlete.participatedConfirmedAt)}${athlete.participatedConfirmedBy ? ` por ${athlete.participatedConfirmedBy}` : ''}.`
                  : 'Inscrição e pagamento não marcam participação automaticamente. Confirme abaixo somente após o atleta efetivamente jogar.'}
              </p>
            </div>
            {athlete.status !== 'declined' && (
              <button
                type="button"
                disabled={isToggling}
                onClick={() =>
                  void onToggleParticipation(athlete, !athlete.participatedInGames)
                }
                className={
                  athlete.participatedInGames
                    ? 'inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-emerald-400/60 bg-emerald-500/20 px-3 py-1.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-60'
                    : 'gold-metallic-btn inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-bold disabled:opacity-60'
                }
              >
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {isToggling
                    ? 'Salvando...'
                    : athlete.participatedInGames
                      ? 'Participou dos jogos ✓ (Desmarcar)'
                      : 'Confirmar participação nos jogos'}
                </span>
              </button>
            )}
          </div>

          {/* Reenvio exclusivo ao administrador responsavel */}
          <div className="rounded-lg border border-gold-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-display text-xs font-bold text-obsidian-900 uppercase">
                Notificações enviadas para{' '}
                {ADMIN_DISPLAY_NAME[athlete.assignedAdminSlot]}
              </h4>
              <div className="flex flex-wrap gap-2">
                {athlete.emailNotificationStatus === 'failed' && (
                  <button
                    type="button"
                    disabled={Boolean(retryingKey)}
                    onClick={() =>
                      void onRetryNotification(
                        athlete.id,
                        'registration_created',
                        'email',
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-800 hover:bg-red-100 disabled:opacity-60"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Reenviar E-mail</span>
                  </button>
                )}
                {athlete.whatsappNotificationStatus === 'failed' && (
                  <button
                    type="button"
                    disabled={Boolean(retryingKey)}
                    onClick={() =>
                      void onRetryNotification(
                        athlete.id,
                        'registration_created',
                        'whatsapp',
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-800 hover:bg-red-100 disabled:opacity-60"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Reenviar WhatsApp</span>
                  </button>
                )}
              </div>
            </div>

            {athleteLogs.length === 0 ? (
              <p className="py-4 text-center text-[11px] text-gold-700">
                Nenhum envio de notificação registrado para esta inscrição até o momento.
              </p>
            ) : (
              <div className="divide-y divide-ivory-200 rounded-md border border-gold-200">
                {athleteLogs.map((log) => {
                  const st = getChannelStatusMeta(log.status);
                  const retryId = `${athlete.id}:${log.eventType}:${log.channel}`;
                  return (
                    <div
                      key={log.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-obsidian-900">
                            {EVENT_LABEL[log.eventType]}
                          </span>
                          <span className="rounded border border-gold-200 bg-ivory-100 px-1.5 py-0.5 text-[10px] font-semibold">
                            {log.channel === 'email' ? 'E-mail' : 'WhatsApp'}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${st.badgeClass}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`}
                            />
                            <span>{st.label}</span>
                          </span>
                        </div>
                        <p className="text-[11px] text-obsidian-700">
                          {formatDateTimeBR(log.sentAt || log.createdAt)} ·{' '}
                          {log.status === 'sent'
                            ? log.providerMessageId
                              ? `ID: ${log.providerMessageId}`
                              : 'Entregue'
                            : log.errorMessage || '—'}
                        </p>
                      </div>
                      {log.status === 'failed' && (
                        <button
                          type="button"
                          disabled={retryingKey === retryId}
                          onClick={() =>
                            void onRetryNotification(
                              athlete.id,
                              log.eventType,
                              log.channel,
                            )
                          }
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-gold-400 bg-white px-2.5 py-1 text-[10px] font-bold text-obsidian-900 hover:bg-ivory-100 disabled:opacity-60"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {retryingKey === retryId
                              ? 'Reenviando...'
                              : 'Tentar novamente'}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end border-t border-gold-200 bg-ivory-100 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="gold-outline-btn cursor-pointer rounded-md px-4 py-2 text-xs font-semibold"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}

interface ArchivedChampionshipsModalProps {
  championships: ChampionshipWithStats[];
  allRegistrations: EnrichedAdminRegistration[];
  onClose: () => void;
  onInspectAthlete: (athlete: EnrichedAdminRegistration) => void;
}

export function ArchivedChampionshipsModal({
  championships,
  allRegistrations,
  onClose,
  onInspectAthlete,
}: ArchivedChampionshipsModalProps) {
  const archivedList = useMemo(
    () => championships.filter((c) => c.status === 'archived'),
    [championships],
  );
  const [selectedId, setSelectedId] = useState<string>(
    archivedList[0]?.id ?? '',
  );

  const selectedEdition =
    archivedList.find((c) => c.id === selectedId) ?? archivedList[0] ?? null;

  const editionAthletes = useMemo(
    () =>
      selectedEdition
        ? allRegistrations.filter((r) => r.championshipId === selectedEdition.id)
        : [],
    [allRegistrations, selectedEdition],
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Consultar campeonatos anteriores"
      className="fixed inset-0 z-[72] flex items-center justify-center bg-obsidian-950/75 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-gold-400/70 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-gold-300 bg-obsidian-950 px-5 py-4 text-ivory-100">
          <div className="flex items-center gap-2.5">
            <Archive className="h-5 w-5 text-gold-400" aria-hidden="true" />
            <div>
              <h3 className="font-display text-base font-bold text-gold-300">
                Campeonatos Anteriores Arquivados
              </h3>
              <p className="text-[11px] text-ivory-200/80">
                Todos os atletas, pagamentos, comprovantes e participações permanecem preservados para consulta.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar histórico de campeonatos"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-gold-400/40 text-gold-300 hover:bg-obsidian-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {archivedList.length === 0 ? (
            <div className="rounded-lg border border-gold-200 bg-ivory-100/70 px-6 py-12 text-center text-xs text-gold-800 space-y-1.5">
              <Trophy className="mx-auto h-7 w-7 text-gold-600" aria-hidden="true" />
              <p className="font-bold text-obsidian-900">
                Nenhum campeonato anterior arquivado ainda.
              </p>
              <p>
                Quando você encerrar uma edição e iniciar um novo campeonato, todo o histórico aparecerá aqui automaticamente.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {archivedList.map((ed) => {
                  const active = selectedEdition?.id === ed.id;
                  return (
                    <button
                      key={ed.id}
                      type="button"
                      onClick={() => setSelectedId(ed.id)}
                      className={
                        active
                          ? 'cursor-pointer rounded-md border border-gold-500 bg-obsidian-950 px-3.5 py-2 text-xs font-bold text-gold-300'
                          : 'cursor-pointer rounded-md border border-gold-300 bg-ivory-100 px-3.5 py-2 text-xs font-semibold text-obsidian-900 hover:border-gold-600'
                      }
                    >
                      {ed.name} ({ed.stats.totalRegistrations})
                    </button>
                  );
                })}
              </div>

              {selectedEdition && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div className="rounded-lg border border-gold-200 bg-ivory-100/60 p-3">
                      <p className="text-[10px] font-bold text-gold-800 uppercase">
                        Inscritos
                      </p>
                      <p className="mt-1 font-display text-lg font-bold text-obsidian-900">
                        {selectedEdition.stats.totalRegistrations}
                      </p>
                    </div>
                    <div className="rounded-lg border border-gold-200 bg-ivory-100/60 p-3">
                      <p className="text-[10px] font-bold text-gold-800 uppercase">
                        Pagos
                      </p>
                      <p className="mt-1 font-display text-lg font-bold text-emerald-700">
                        {selectedEdition.stats.confirmedPayments}
                      </p>
                    </div>
                    <div className="rounded-lg border border-gold-200 bg-ivory-100/60 p-3">
                      <p className="text-[10px] font-bold text-gold-800 uppercase">
                        Participantes
                      </p>
                      <p className="mt-1 font-display text-lg font-bold text-obsidian-900">
                        {selectedEdition.stats.participantsCount}
                      </p>
                    </div>
                    <div className="rounded-lg border border-gold-200 bg-ivory-100/60 p-3">
                      <p className="text-[10px] font-bold text-gold-800 uppercase">
                        Manoela
                      </p>
                      <p className="mt-1 font-display text-lg font-bold text-obsidian-900">
                        {selectedEdition.stats.manoelaCount}
                      </p>
                    </div>
                    <div className="rounded-lg border border-gold-200 bg-ivory-100/60 p-3">
                      <p className="text-[10px] font-bold text-gold-800 uppercase">
                        Arthur
                      </p>
                      <p className="mt-1 font-display text-lg font-bold text-obsidian-900">
                        {selectedEdition.stats.arthurCount}
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] text-gold-800">
                    Início: {formatDateTimeBR(selectedEdition.startedAt)} ·
                    Encerramento: {formatDateTimeBR(selectedEdition.endedAt)}
                    {selectedEdition.endedBy
                      ? ` por ${selectedEdition.endedBy}`
                      : ''}
                  </p>

                  {editionAthletes.length === 0 ? (
                    <p className="rounded-lg border border-gold-200 py-8 text-center text-xs text-gold-700">
                      Nenhum atleta registrado nesta edição arquivada.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-gold-200">
                      <table className="w-full min-w-[640px] text-left text-xs">
                        <thead className="border-b border-gold-200 bg-ivory-100 text-[11px] text-gold-800">
                          <tr>
                            <th className="px-3.5 py-2.5">Atleta</th>
                            <th className="px-3 py-2.5">Equipe</th>
                            <th className="px-3 py-2.5">Responsável</th>
                            <th className="px-3 py-2.5">Pagamento</th>
                            <th className="px-3 py-2.5">Participação</th>
                            <th className="px-3.5 py-2.5 text-right">Ação</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-ivory-200">
                          {editionAthletes.map((a) => {
                            const payMeta = getPaymentStatusMeta(a.paymentStatus);
                            return (
                              <tr key={a.id} className="hover:bg-ivory-100/50">
                                <td className="px-3.5 py-2.5 font-bold text-obsidian-900">
                                  {a.fullName}{' '}
                                  <span className="font-mono text-[10px] text-gold-800">
                                    #{a.jerseyNumber}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-obsidian-800">
                                  {a.teamName}
                                </td>
                                <td className="px-3 py-2.5 font-semibold text-obsidian-900">
                                  {ADMIN_DISPLAY_NAME[a.assignedAdminSlot]}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${payMeta.className}`}
                                  >
                                    {payMeta.label}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5">
                                  {a.participatedInGames ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                      <CheckCircle2
                                        className="h-3 w-3"
                                        aria-hidden="true"
                                      />
                                      <span>Participou</span>
                                    </span>
                                  ) : (
                                    <span className="text-[11px] text-zinc-500">
                                      Não confirmada
                                    </span>
                                  )}
                                </td>
                                <td className="px-3.5 py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => onInspectAthlete(a)}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-gold-300 bg-white px-2 py-1 text-[10px] font-semibold text-obsidian-900 hover:border-gold-600"
                                  >
                                    <Eye className="h-3 w-3" aria-hidden="true" />
                                    <span>Detalhes</span>
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex justify-end border-t border-gold-200 bg-ivory-100 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="gold-outline-btn cursor-pointer rounded-md px-4 py-2 text-xs font-semibold"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}

interface ArchiveChampionshipConfirmModalProps {
  currentEdition: ChampionshipWithStats;
  archiving: boolean;
  onCancel: () => void;
  onConfirm: (newEditionName: string) => Promise<void>;
}

export function ArchiveChampionshipConfirmModal({
  currentEdition,
  archiving,
  onCancel,
  onConfirm,
}: ArchiveChampionshipConfirmModalProps) {
  const defaultNextName = `Royal Cup POA — Edição ${currentEdition.editionNumber + 1}`;
  const [newEditionName, setNewEditionName] = useState(defaultNextName);
  const [explicitConfirm, setExplicitConfirm] = useState(false);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Confirmar encerramento do campeonato e início de nova edição"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-obsidian-950/80 p-4"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-gold-400 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-gold-300 bg-obsidian-950 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <AlertTriangle
              className="h-5 w-5 shrink-0 text-gold-400"
              aria-hidden="true"
            />
            <h3 className="font-display text-sm font-bold text-gold-300 uppercase">
              Encerrar Campeonato e Iniciar Nova Edição
            </h3>
          </div>
          <button
            type="button"
            disabled={archiving}
            onClick={onCancel}
            aria-label="Cancelar encerramento"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded text-gold-300 hover:bg-obsidian-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 leading-relaxed text-amber-950">
            <p className="font-semibold">
              Você está prestes a encerrar a edição atual da Royal Cup POA e
              iniciar um novo campeonato. Os dados da edição anterior serão
              arquivados e poderão ser consultados posteriormente. Deseja
              continuar?
            </p>
          </div>

          <div className="rounded-lg border border-gold-200 bg-ivory-100/70 p-3.5 text-[11px] text-obsidian-800 space-y-1">
            <p>
              • Edição a ser arquivada:{' '}
              <span className="font-bold text-obsidian-950">
                {currentEdition.name}
              </span>{' '}
              ({currentEdition.stats.totalRegistrations} inscritos preservados)
            </p>
            <p>
              • Nenhum dado será excluído do Supabase; senhas, chaves e integrações permanecem intactas.
            </p>
            <p>
              • A distribuição alternada será reiniciada começando novamente pela{' '}
              <span className="font-bold text-obsidian-950">Manoela Mocelin</span>.
            </p>
          </div>

          <div>
            <label
              htmlFor="new-edition-name"
              className="mb-1.5 block text-[11px] font-bold tracking-[0.04em] text-gold-800"
            >
              Nome da nova edição
            </label>
            <input
              id="new-edition-name"
              type="text"
              maxLength={120}
              value={newEditionName}
              onChange={(e) => setNewEditionName(e.target.value)}
              placeholder={defaultNextName}
              className="w-full rounded-md border border-gold-300 bg-ivory-100/50 px-3 py-2 text-xs text-obsidian-900 focus:border-gold-600 focus:bg-white focus:outline-none"
            />
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-gold-300 bg-white p-3">
            <input
              type="checkbox"
              checked={explicitConfirm}
              onChange={(e) => setExplicitConfirm(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-amber-600"
            />
            <span className="text-[11px] font-semibold text-obsidian-900">
              Confirmo explicitamente o arquivamento de &quot;{currentEdition.name}&quot; e a criação da nova edição.
            </span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-gold-200 bg-ivory-100 px-5 py-3.5">
          <button
            type="button"
            disabled={archiving}
            onClick={onCancel}
            className="gold-outline-btn cursor-pointer rounded-md px-4 py-2 text-xs font-semibold disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={archiving || !explicitConfirm}
            onClick={() => void onConfirm(newEditionName.trim() || defaultNextName)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-obsidian-950 px-4 py-2 text-xs font-bold text-gold-300 hover:bg-obsidian-800 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {archiving
                ? 'Arquivando e iniciando...'
                : 'Confirmar e iniciar nova edição'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
