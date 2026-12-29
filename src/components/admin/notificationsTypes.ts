import type {
  AdminRecipientSlot,
  AthleteRegistration,
  ChampionshipEdition,
} from '../../types';

export type NotificationEventType =
  | 'registration_created'
  | 'receipt_attached'
  | 'payment_updated'
  | 'registration_confirmed'
  | 'test';

export type NotificationChannelStatus =
  | 'sent'
  | 'pending'
  | 'failed'
  | 'unconfigured';

export interface NotificationSettingsPayload {
  admin1Email: string;
  admin1Whatsapp: string;
  admin2Email: string;
  admin2Whatsapp: string;
  updatedAt: string;
  updatedBy: string;
}

export interface NotificationDeliveryResultItem {
  recipientSlot: AdminRecipientSlot;
  channel: 'email' | 'whatsapp';
  status: 'sent' | 'failed' | 'skipped_duplicate' | 'skipped_unconfigured';
  provider: string;
  attemptNumber?: number;
  providerMessageId?: string;
  error?: string;
}

export interface NotificationLogItem {
  id: string;
  dedupKey?: string;
  registrationId?: string | null;
  championshipId?: string | null;
  championshipName?: string | null;
  athleteName?: string | null;
  eventType: NotificationEventType;
  recipientSlot: AdminRecipientSlot;
  channel: 'email' | 'whatsapp';
  status: NotificationChannelStatus;
  attemptNumber?: number;
  provider: string;
  providerMessageId?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  sentAt?: string | null;
}

export interface NotificationRuntimeInfo {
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

export interface ChampionshipWithStats extends ChampionshipEdition {
  stats: {
    totalRegistrations: number;
    confirmedPayments: number;
    participantsCount: number;
    manoelaCount: number;
    arthurCount: number;
  };
}

export interface EnrichedAdminRegistration extends AthleteRegistration {
  championshipId: string;
  championshipName: string;
  assignedAdminSlot: AdminRecipientSlot;
  participatedInGames: boolean;
  emailNotificationStatus: NotificationChannelStatus;
  emailNotificationError?: string | null;
  emailNotificationAt?: string | null;
  whatsappNotificationStatus: NotificationChannelStatus;
  whatsappNotificationError?: string | null;
  whatsappNotificationAt?: string | null;
}

export const ADMIN_DISPLAY_NAME: Record<AdminRecipientSlot, string> = {
  admin1: 'Manoela Mocelin',
  admin2: 'Arthur',
};

export const ADMIN_FULL_LABEL: Record<AdminRecipientSlot, string> = {
  admin1: 'Administradora 1 · Manoela Mocelin',
  admin2: 'Administrador 2 · Arthur',
};

export const EVENT_LABEL: Record<NotificationEventType, string> = {
  registration_created: 'Nova inscrição',
  receipt_attached: 'Comprovante anexado',
  payment_updated: 'Atualização de pagamento',
  registration_confirmed: 'Confirmação de inscrição',
  test: 'Teste administrativo',
};

export function formatDateTimeBR(iso?: string | null): string {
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

export function getRegistrationStatusMeta(
  status: AthleteRegistration['status'],
): { label: string; className: string } {
  if (status === 'approved') {
    return {
      label: 'Confirmada',
      className: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
    };
  }
  if (status === 'declined') {
    return {
      label: 'Recusada',
      className: 'bg-red-100 text-red-800 border border-red-200',
    };
  }
  return {
    label: 'Pendente',
    className: 'bg-amber-100 text-amber-800 border border-amber-200',
  };
}

export function getPaymentStatusMeta(
  status?: AthleteRegistration['paymentStatus'],
): { label: string; className: string } {
  if (status === 'paid') {
    return {
      label: 'Confirmado',
      className: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
    };
  }
  if (status === 'under_review') {
    return {
      label: 'Em conferência',
      className: 'bg-amber-100 text-amber-800 border border-amber-200',
    };
  }
  if (status === 'not_found') {
    return {
      label: 'Não localizado',
      className: 'bg-red-100 text-red-800 border border-red-200',
    };
  }
  return {
    label: 'Aguardando Pix',
    className: 'bg-amber-50 text-amber-800 border border-amber-200',
  };
}

export function getChannelStatusMeta(status: NotificationChannelStatus): {
  label: string;
  dotClass: string;
  badgeClass: string;
} {
  if (status === 'sent') {
    return {
      label: 'Enviado',
      dotClass: 'bg-emerald-500',
      badgeClass: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
    };
  }
  if (status === 'failed') {
    return {
      label: 'Falha',
      dotClass: 'bg-red-500',
      badgeClass: 'bg-red-100 text-red-800 border border-red-200',
    };
  }
  if (status === 'unconfigured') {
    return {
      label: 'Não configurado',
      dotClass: 'bg-zinc-400',
      badgeClass: 'bg-zinc-100 text-zinc-700 border border-zinc-300',
    };
  }
  return {
    label: 'Pendente',
    dotClass: 'bg-amber-500',
    badgeClass: 'bg-amber-100 text-amber-800 border border-amber-200',
  };
}
