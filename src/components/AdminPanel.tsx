import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Award,
  BarChart3,
  Bell,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  DollarSign,
  Download,
  Eye,
  FileText,
  History,
  ImagePlus,
  Link2,
  Lock,
  LogOut,
  Megaphone,
  MessageCircle,
  Paperclip,
  Phone,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Search,
  Shield,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  AthleteRegistration,
  AwardItem,
  Match,
  MatchStage,
  MatchStatus,
  OfficialNotice,
  PaymentHistoryAction,
  PaymentStatus,
  PublicPaymentConfig,
  RegistrationStatus,
  RoyalCupDatabase,
  Team,
  TeamStatus,
} from '../types';
import {
  buildWhatsAppUrl,
  formatBRL,
  formatCnpj,
  isValidCnpj,
  onlyDigits,
  PAYMENT_STATUS_LABEL,
} from '../lib/payment';
import { computeChampionshipStats, computeTeamAthleteCounts } from '../lib/compute';
import {
  ensureTeamForRegistration,
  exportDatabaseBackupJson,
  generateId,
  MATCH_STAGE_LABEL,
  MATCH_STATUS_LABEL,
  REG_STATUS_LABEL,
  TEAM_STATUS_LABEL,
} from '../lib/storage';
import {
  exportRegistrationsCsv,
  formatPhoneBR,
  getTeamInitials,
  isSafeHttpUrl,
  isSafeTeamImageSrc,
  normalizeText,
  validateAthleteRegistration,
} from '../lib/validation';
import { RoyalLogo } from './RoyalLogo';
import { AdminAuthGate } from './admin/AdminAuthGate';
import { AdminNotificationsTab } from './admin/AdminNotificationsTab';
import { apiUrl } from '../lib/api';

interface AdminPanelProps {
  open: boolean;
  db: RoyalCupDatabase;
  onUpdateDb: (updater: (prev: RoyalCupDatabase) => RoyalCupDatabase) => {
    ok: boolean;
    error?: string;
  };
  onClose: () => void;
  onPaymentConfigChanged?: () => void;
}

type AdminTab =
  | 'overview'
  | 'athletes'
  | 'payments'
  | 'teams'
  | 'matches'
  | 'awards'
  | 'notices'
  | 'notifications'
  | 'settings';

type PaymentQueueSubTab =
  | 'under_review'
  | 'recovery'
  | 'awaiting_payment'
  | 'paid'
  | 'history';

const PAYMENT_HISTORY_LABEL: Record<PaymentHistoryAction, string> = {
  notified: 'Pagamento informado',
  confirmed: 'Pagamento confirmado',
  rejected: 'Pagamento rejeitado',
  webhook_confirmed: 'Confirmado via Banco/PSP',
  recovery_requested: 'Não localizado / Recuperação',
  manual_linked: 'Vinculado manualmente',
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

const inputClass =
  'w-full rounded-md border border-gold-300 bg-ivory-100/60 px-3.5 py-2.5 text-sm text-obsidian-900 placeholder:text-gold-700/65 focus:border-gold-600 focus:bg-white focus:outline-none';

const labelClass =
  'block text-[11px] font-bold tracking-[0.05em] text-gold-800 mb-1.5';

export function AdminPanel({
  open,
  db,
  onUpdateDb,
  onClose,
  onPaymentConfigChanged,
}: AdminPanelProps) {
  // Token kept strictly in React memory (never persisted to localStorage/sessionStorage)
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [organizerName, setOrganizerName] = useState<string>('');
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [feedback, setFeedback] = useState<string>('');

  const [searchTerm, setSearchTerm] = useState('');
  const [regStatusFilter, setRegStatusFilter] = useState<'ALL' | RegistrationStatus>('ALL');
  const [editingAthleteId, setEditingAthleteId] = useState<string | null>(null);
  const [athleteForm, setAthleteForm] = useState({
    fullName: '',
    age: '20',
    phone: '',
    jerseyNumber: '',
    teamName: '',
    goals: '0',
    status: 'approved' as RegistrationStatus,
  });
  const [athleteError, setAthleteError] = useState('');

  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [teamForm, setTeamForm] = useState({
    name: '',
    groupName: 'Grupo A',
    status: 'confirmed' as TeamStatus,
    crestImageUrl: '',
  });
  const [teamLogoError, setTeamLogoError] = useState('');
  const [teamLogoFileName, setTeamLogoFileName] = useState('');

  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [matchForm, setMatchForm] = useState({
    stage: 'group' as MatchStage,
    groupName: 'Grupo A',
    roundLabel: 'Rodada 1',
    homeTeamId: '',
    awayTeamId: '',
    homeScore: '',
    awayScore: '',
    dateTime: '',
    venue: '',
    status: 'scheduled' as MatchStatus,
    notes: '',
  });

  const [noticeForm, setNoticeForm] = useState({
    title: '',
    body: '',
    pinned: false,
  });

  const [articleForm, setArticleForm] = useState({
    title: '',
    content: '',
  });

  const [newPassword, setNewPassword] = useState('');
  const [paymentForm, setPaymentForm] = useState({
    cnpjKey: '',
    merchantName: '',
    merchantCity: 'Porto Alegre',
    bankName: 'Nubank PJ',
    feeReais: '40,00',
    debitCardEnabled: false,
    checkoutUrl: '',
    envManaged: false,
    updatedAt: '',
    updatedBy: '',
  });
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentSubTab, setPaymentSubTab] =
    useState<PaymentQueueSubTab>('under_review');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [txIdDrafts, setTxIdDrafts] = useState<Record<string, string>>({});
  const [paymentActionModal, setPaymentActionModal] = useState<{
    item: AthleteRegistration;
    action: 'confirm' | 'not_found';
  } | null>(null);
  const [rejectReasonDraft, setRejectReasonDraft] = useState('');
  const [busyPaymentId, setBusyPaymentId] = useState<string | null>(null);
  const [manualLinkOpen, setManualLinkOpen] = useState(false);
  const [manualLinkForm, setManualLinkForm] = useState({
    registrationId: '',
    transactionId: '',
    payerName: '',
    payerBank: '',
    paidAt: '',
    note: '',
    confirmNow: false,
  });
  const [linkingManual, setLinkingManual] = useState(false);
  const [receiptPreview, setReceiptPreview] = useState<{
    athleteName: string;
    fileName: string;
    mime: string;
    blobUrl: string;
  } | null>(null);
  const [loadingReceiptId, setLoadingReceiptId] = useState<string | null>(null);
  const [awardDrafts, setAwardDrafts] = useState<
    Record<string, { title: string; prizeDescription: string; recipientLabel: string }>
  >({});
  const [savedAwardId, setSavedAwardId] = useState<string | null>(null);

  useEffect(() => {
    setAwardDrafts((prev) => {
      const next = { ...prev };
      for (const award of db.awards) {
        if (!next[award.id]) {
          next[award.id] = {
            title: award.title,
            prizeDescription: award.prizeDescription,
            recipientLabel: award.recipientLabel,
          };
        }
      }
      return next;
    });
  }, [db.awards]);

  function handleSaveAward(award: AwardItem) {
    const draft = awardDrafts[award.id] ?? {
      title: award.title,
      prizeDescription: award.prizeDescription,
      recipientLabel: award.recipientLabel,
    };
    const nextTitle = draft.title.trim() || award.title;
    const nextPrize = draft.prizeDescription.trim();
    const nextRecipient = draft.recipientLabel.trim();

    const res = onUpdateDb((prev) => ({
      ...prev,
      awards: prev.awards.map((a) =>
        a.id === award.id
          ? {
              ...a,
              title: nextTitle,
              prizeDescription: nextPrize,
              recipientLabel: nextRecipient,
              updatedAt: new Date().toISOString(),
            }
          : a,
      ),
    }));
    if (res.ok) {
      showToast(`Premiação "${nextTitle}" salva com sucesso.`);
      setAwardDrafts((prev) => ({
        ...prev,
        [award.id]: {
          title: nextTitle,
          prizeDescription: nextPrize,
          recipientLabel: nextRecipient,
        },
      }));
      setSavedAwardId(award.id);
      window.setTimeout(() => {
        setSavedAwardId((curr) => (curr === award.id ? null : curr));
      }, 2500);
    } else {
      showToast(res.error || 'Erro ao salvar premiação.');
    }
  }

  const [kickoffDraft, setKickoffDraft] = useState(db.settings.kickoffIsoDate);
  const [savingKickoff, setSavingKickoff] = useState(false);
  const [savedKickoffFlash, setSavedKickoffFlash] = useState(false);

  useEffect(() => {
    setKickoffDraft(db.settings.kickoffIsoDate);
  }, [db.settings.kickoffIsoDate]);

  async function handleSaveKickoff() {
    setSavingKickoff(true);
    try {
      const nextValue = kickoffDraft.trim();
      const serverRes = await saveSettingsOnServer({
        section: 'kickoff',
        kickoffIsoDate: nextValue,
      });
      if (!serverRes.ok) {
        showToast(serverRes.error || 'Erro ao salvar data de abertura.');
        return;
      }
      const savedValue = serverRes.settings?.kickoffIsoDate ?? nextValue;
      onUpdateDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          kickoffIsoDate: savedValue,
          kickoffUpdatedAt:
            serverRes.settings?.kickoffUpdatedAt ?? new Date().toISOString(),
          kickoffUpdatedBy: serverRes.settings?.kickoffUpdatedBy ?? organizerName,
        },
      }));
      setKickoffDraft(savedValue);
      setSavedKickoffFlash(true);
      window.setTimeout(() => setSavedKickoffFlash(false), 2500);
      showToast(
        savedValue
          ? 'Data de abertura salva com sucesso.'
          : 'Data de abertura removida.',
      );
    } finally {
      setSavingKickoff(false);
    }
  }

  async function handleResetKickoff() {
    setSavingKickoff(true);
    try {
      const serverRes = await saveSettingsOnServer({
        section: 'kickoff',
        kickoffIsoDate: '',
      });
      if (!serverRes.ok) {
        showToast(serverRes.error || 'Erro ao resetar data de abertura.');
        return;
      }
      onUpdateDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          kickoffIsoDate: '',
          kickoffUpdatedAt:
            serverRes.settings?.kickoffUpdatedAt ?? new Date().toISOString(),
          kickoffUpdatedBy: serverRes.settings?.kickoffUpdatedBy ?? organizerName,
        },
      }));
      setKickoffDraft('');
      showToast('Data de abertura resetada.');
    } finally {
      setSavingKickoff(false);
    }
  }

  const [contactDraft, setContactDraft] = useState({
    whatsappNumber: db.settings.whatsappNumber,
    instagramHandle: db.settings.instagramHandle,
    contactEmail: db.settings.contactEmail,
    locationVenue: db.settings.locationVenue,
  });
  const [savingContact, setSavingContact] = useState(false);
  const [savedContactFlash, setSavedContactFlash] = useState(false);

  const [regulationDraft, setRegulationDraft] = useState({
    regulationTitle: db.settings.regulationTitle,
    regulationSummary: db.settings.regulationSummary,
    regulationPdfUrl: db.settings.regulationPdfUrl,
  });
  const [savingRegulation, setSavingRegulation] = useState(false);
  const [savedRegulationFlash, setSavedRegulationFlash] = useState(false);

  const [articleDrafts, setArticleDrafts] = useState<
    Record<string, { title: string; content: string }>
  >({});
  const [savedArticleId, setSavedArticleId] = useState<string | null>(null);

  useEffect(() => {
    setContactDraft({
      whatsappNumber: db.settings.whatsappNumber,
      instagramHandle: db.settings.instagramHandle,
      contactEmail: db.settings.contactEmail,
      locationVenue: db.settings.locationVenue,
    });
  }, [
    db.settings.whatsappNumber,
    db.settings.instagramHandle,
    db.settings.contactEmail,
    db.settings.locationVenue,
  ]);

  useEffect(() => {
    setRegulationDraft({
      regulationTitle: db.settings.regulationTitle,
      regulationSummary: db.settings.regulationSummary,
      regulationPdfUrl: db.settings.regulationPdfUrl,
    });
  }, [
    db.settings.regulationTitle,
    db.settings.regulationSummary,
    db.settings.regulationPdfUrl,
  ]);

  useEffect(() => {
    setArticleDrafts((prev) => {
      const next = { ...prev };
      for (const art of db.settings.regulationArticles) {
        if (!next[art.id]) {
          next[art.id] = { title: art.title, content: art.content };
        }
      }
      return next;
    });
  }, [db.settings.regulationArticles]);

  async function saveSettingsOnServer(
    payload: Record<string, unknown>,
  ): Promise<{ ok: boolean; error?: string; settings?: Partial<RoyalCupDatabase['settings']> }> {
    if (!sessionToken) {
      return { ok: false, error: 'Sessão inválida. Faça login novamente.' };
    }
    try {
      const res = await fetch(apiUrl('/api/admin/settings'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        settings?: Partial<RoyalCupDatabase['settings']>;
      };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Não foi possível salvar no servidor.' };
      }
      return { ok: true, settings: data.settings };
    } catch {
      return { ok: false, error: 'Erro de conexão ao salvar no servidor.' };
    }
  }

  async function handleSaveContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingContact(true);
    try {
      const serverRes = await saveSettingsOnServer({
        section: 'contact',
        whatsappNumber: contactDraft.whatsappNumber,
        instagramHandle: contactDraft.instagramHandle,
        contactEmail: contactDraft.contactEmail,
        locationVenue: contactDraft.locationVenue,
      });
      if (!serverRes.ok) {
        showToast(serverRes.error || 'Erro ao salvar contato.');
        return;
      }
      const nextSettings = serverRes.settings ?? {};
      onUpdateDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          whatsappNumber:
            nextSettings.whatsappNumber ?? contactDraft.whatsappNumber.trim(),
          instagramHandle:
            nextSettings.instagramHandle ?? contactDraft.instagramHandle.trim(),
          contactEmail:
            nextSettings.contactEmail ?? contactDraft.contactEmail.trim(),
          locationVenue:
            nextSettings.locationVenue ?? contactDraft.locationVenue.trim(),
          contactUpdatedAt:
            nextSettings.contactUpdatedAt ?? new Date().toISOString(),
          contactUpdatedBy: nextSettings.contactUpdatedBy ?? organizerName,
        },
      }));
      showToast('Contato e localização salvos com sucesso.');
      setSavedContactFlash(true);
      window.setTimeout(() => setSavedContactFlash(false), 2500);
    } finally {
      setSavingContact(false);
    }
  }

  async function handleSaveRegulation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingRegulation(true);
    try {
      const trimmedUrl = regulationDraft.regulationPdfUrl.trim();
      const serverRes = await saveSettingsOnServer({
        section: 'regulation',
        regulationTitle: regulationDraft.regulationTitle,
        regulationSummary: regulationDraft.regulationSummary,
        regulationPdfUrl: trimmedUrl,
        ...(trimmedUrl ? { regulationPdfDataUrl: '', regulationPdfName: '' } : {}),
      });
      if (!serverRes.ok) {
        showToast(serverRes.error || 'Erro ao salvar regulamento.');
        return;
      }
      const nextSettings = serverRes.settings ?? {};
      onUpdateDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          regulationTitle:
            nextSettings.regulationTitle ??
            (regulationDraft.regulationTitle.trim() ||
              'Regulamento Oficial Royal Cup POA'),
          regulationSummary:
            nextSettings.regulationSummary ??
            regulationDraft.regulationSummary.trim(),
          regulationPdfUrl: nextSettings.regulationPdfUrl ?? trimmedUrl,
          regulationPdfDataUrl: trimmedUrl
            ? ''
            : nextSettings.regulationPdfDataUrl ?? prev.settings.regulationPdfDataUrl,
          regulationPdfName: trimmedUrl
            ? ''
            : nextSettings.regulationPdfName ?? prev.settings.regulationPdfName,
          regulationUpdatedAt:
            nextSettings.regulationUpdatedAt ?? new Date().toISOString(),
          regulationUpdatedBy: nextSettings.regulationUpdatedBy ?? organizerName,
        },
      }));
      showToast('Regulamento e link de PDF salvos com sucesso.');
      setSavedRegulationFlash(true);
      window.setTimeout(() => setSavedRegulationFlash(false), 2500);
    } finally {
      setSavingRegulation(false);
    }
  }

  async function handleAddArticle() {
    const title = articleForm.title.trim();
    const content = articleForm.content.trim();
    if (!title || !content) {
      showToast('Preencha o título e o conteúdo do artigo.');
      return;
    }
    const nextArticles = [
      ...db.settings.regulationArticles,
      { id: generateId('art'), title, content },
    ];
    const serverRes = await saveSettingsOnServer({
      section: 'regulation',
      regulationArticles: nextArticles,
    });
    if (!serverRes.ok) {
      showToast(serverRes.error || 'Erro ao salvar artigo.');
      return;
    }
    const savedList =
      serverRes.settings?.regulationArticles ?? nextArticles;
    onUpdateDb((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        regulationArticles: savedList,
        regulationUpdatedAt:
          serverRes.settings?.regulationUpdatedAt ?? new Date().toISOString(),
        regulationUpdatedBy:
          serverRes.settings?.regulationUpdatedBy ?? organizerName,
      },
    }));
    setArticleForm({ title: '', content: '' });
    showToast('Artigo adicionado e salvo com sucesso.');
  }

  async function handleSaveArticle(articleId: string) {
    const draft = articleDrafts[articleId];
    if (!draft || !draft.title.trim() || !draft.content.trim()) {
      showToast('Título e conteúdo do artigo são obrigatórios.');
      return;
    }
    const nextArticles = db.settings.regulationArticles.map((a) =>
      a.id === articleId
        ? { ...a, title: draft.title.trim(), content: draft.content.trim() }
        : a,
    );
    const serverRes = await saveSettingsOnServer({
      section: 'regulation',
      regulationArticles: nextArticles,
    });
    if (!serverRes.ok) {
      showToast(serverRes.error || 'Erro ao salvar artigo.');
      return;
    }
    const savedList =
      serverRes.settings?.regulationArticles ?? nextArticles;
    onUpdateDb((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        regulationArticles: savedList,
        regulationUpdatedAt:
          serverRes.settings?.regulationUpdatedAt ?? new Date().toISOString(),
        regulationUpdatedBy:
          serverRes.settings?.regulationUpdatedBy ?? organizerName,
      },
    }));
    setSavedArticleId(articleId);
    window.setTimeout(() => {
      setSavedArticleId((curr) => (curr === articleId ? null : curr));
    }, 2500);
    showToast('Artigo atualizado e salvo com sucesso.');
  }

  async function handleRemoveArticle(articleId: string) {
    const nextArticles = db.settings.regulationArticles.filter(
      (a) => a.id !== articleId,
    );
    const serverRes = await saveSettingsOnServer({
      section: 'regulation',
      regulationArticles: nextArticles,
    });
    if (!serverRes.ok) {
      showToast(serverRes.error || 'Erro ao remover artigo.');
      return;
    }
    const savedList =
      serverRes.settings?.regulationArticles ?? nextArticles;
    onUpdateDb((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        regulationArticles: savedList,
        regulationUpdatedAt:
          serverRes.settings?.regulationUpdatedAt ?? new Date().toISOString(),
        regulationUpdatedBy:
          serverRes.settings?.regulationUpdatedBy ?? organizerName,
      },
    }));
    setArticleDrafts((prev) => {
      const next = { ...prev };
      delete next[articleId];
      return next;
    });
    showToast('Artigo removido.');
  }

  async function handleRemoveAttachedPdf() {
    const serverRes = await saveSettingsOnServer({
      section: 'regulation',
      regulationPdfDataUrl: '',
      regulationPdfName: '',
    });
    if (!serverRes.ok) {
      showToast(serverRes.error || 'Erro ao remover PDF.');
      return;
    }
    onUpdateDb((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        regulationPdfDataUrl: '',
        regulationPdfName: '',
        regulationUpdatedAt:
          serverRes.settings?.regulationUpdatedAt ?? new Date().toISOString(),
        regulationUpdatedBy:
          serverRes.settings?.regulationUpdatedBy ?? organizerName,
      },
    }));
    showToast('PDF anexado removido.');
  }

  const paymentSummary = useMemo(() => {
    const active = db.registrations.filter((r) => r.status !== 'declined');
    const paid = active.filter((r) => r.paymentStatus === 'paid');
    const underReview = active.filter((r) => r.paymentStatus === 'under_review');
    const notFound = active.filter((r) => r.paymentStatus === 'not_found');
    const recovery = active.filter(
      (r) =>
        r.paymentStatus !== 'paid' &&
        (r.paymentStatus === 'not_found' ||
          Boolean(r.paymentRecoveryRequested) ||
          Boolean(r.hasReceipt)),
    );
    const awaiting = active.filter(
      (r) => !r.paymentStatus || r.paymentStatus === 'awaiting_payment',
    );
    const totalConfirmedCents = paid.reduce(
      (sum, item) => sum + (item.paymentAmountCents ?? 4000),
      0,
    );
    const approvedCount = active.filter((r) => r.status === 'approved').length;
    const receiptsCount = active.filter((r) => Boolean(r.hasReceipt)).length;
    return {
      paidCount: paid.length,
      underReviewCount: underReview.length,
      recoveryCount: recovery.length,
      awaitingCount: awaiting.length,
      pendingPaymentsCount: awaiting.length + underReview.length + notFound.length,
      approvedCount,
      receiptsCount,
      totalConfirmedCents,
    };
  }, [db.registrations]);

  const paymentQueues = useMemo(() => {
    const q = normalizeText(paymentSearch);
    const matchesSearch = (item: AthleteRegistration) => {
      if (!q) return true;
      return (
        normalizeText(item.fullName).includes(q) ||
        normalizeText(item.teamName).includes(q) ||
        normalizeText(item.phone || '').includes(q) ||
        normalizeText(item.id).includes(q) ||
        normalizeText(item.paymentRef || '').includes(q) ||
        normalizeText(item.paymentTransactionId || '').includes(q) ||
        normalizeText(item.paymentPayerName || '').includes(q) ||
        normalizeText(item.paymentPayerBank || '').includes(q) ||
        normalizeText(item.paymentReceiptRef || '').includes(q)
      );
    };

    const active = db.registrations.filter((r) => r.status !== 'declined');
    const underReview = active
      .filter((r) => r.paymentStatus === 'under_review')
      .filter(matchesSearch)
      .sort(
        (a, b) =>
          new Date(b.paymentNotifiedAt || b.createdAt).getTime() -
          new Date(a.paymentNotifiedAt || a.createdAt).getTime(),
      );
    const recovery = active
      .filter(
        (r) =>
          r.paymentStatus !== 'paid' &&
          (r.paymentStatus === 'not_found' ||
            Boolean(r.paymentRecoveryRequested) ||
            Boolean(r.hasReceipt)),
      )
      .filter(matchesSearch)
      .sort(
        (a, b) =>
          new Date(
            b.paymentRejectedAt ||
              b.paymentRecoveryRequestedAt ||
              b.paymentReceiptUploadedAt ||
              b.createdAt,
          ).getTime() -
          new Date(
            a.paymentRejectedAt ||
              a.paymentRecoveryRequestedAt ||
              a.paymentReceiptUploadedAt ||
              a.createdAt,
          ).getTime(),
      );
    const awaiting = active
      .filter((r) => !r.paymentStatus || r.paymentStatus === 'awaiting_payment')
      .filter(matchesSearch)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
    const paid = active
      .filter((r) => r.paymentStatus === 'paid')
      .filter(matchesSearch)
      .sort(
        (a, b) =>
          new Date(b.paymentConfirmedAt || b.createdAt).getTime() -
          new Date(a.paymentConfirmedAt || a.createdAt).getTime(),
      );

    const history = db.registrations
      .flatMap((reg) => {
        if (Array.isArray(reg.paymentHistory) && reg.paymentHistory.length > 0) {
          return reg.paymentHistory.map((h) => ({
            ...h,
            registrationId: reg.id,
            paymentRef: reg.paymentRef || '',
            athleteName: reg.fullName,
            teamName: reg.teamName,
          }));
        }
        const synthetic: {
          id: string;
          action: PaymentHistoryAction;
          at: string;
          actor: string;
          amountCents: number;
          transactionId?: string;
          note?: string;
          registrationId: string;
          paymentRef: string;
          athleteName: string;
          teamName: string;
        }[] = [];
        if (reg.paymentConfirmedAt) {
          synthetic.push({
            id: `${reg.id}-confirmed`,
            action: 'confirmed',
            at: reg.paymentConfirmedAt,
            actor: reg.paymentConfirmedBy || 'Organização',
            amountCents: reg.paymentAmountCents ?? 4000,
            transactionId: reg.paymentTransactionId,
            note: 'Pagamento confirmado.',
            registrationId: reg.id,
            paymentRef: reg.paymentRef || '',
            athleteName: reg.fullName,
            teamName: reg.teamName,
          });
        }
        if (reg.paymentNotifiedAt) {
          synthetic.push({
            id: `${reg.id}-notified`,
            action: 'notified',
            at: reg.paymentNotifiedAt,
            actor: reg.paymentPayerName || reg.fullName,
            amountCents: reg.paymentAmountCents ?? 4000,
            note: [
              reg.paymentPayerBank ? `Banco: ${reg.paymentPayerBank}` : '',
              reg.paymentReceiptRef ? `Ref.: ${reg.paymentReceiptRef}` : '',
            ]
              .filter(Boolean)
              .join(' · '),
            registrationId: reg.id,
            paymentRef: reg.paymentRef || '',
            athleteName: reg.fullName,
            teamName: reg.teamName,
          });
        }
        return synthetic;
      })
      .filter((entry) => {
        if (!q) return true;
        return (
          normalizeText(entry.athleteName).includes(q) ||
          normalizeText(entry.teamName).includes(q) ||
          normalizeText(entry.registrationId).includes(q) ||
          normalizeText(entry.paymentRef).includes(q) ||
          normalizeText(entry.transactionId || '').includes(q) ||
          normalizeText(entry.actor).includes(q) ||
          normalizeText(entry.note || '').includes(q)
        );
      })
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

    return { underReview, recovery, awaiting, paid, history };
  }, [db.registrations, paymentSearch]);

  const stats = useMemo(
    () => computeChampionshipStats(db.teams, db.registrations, db.matches),
    [db.teams, db.registrations, db.matches],
  );

  const teamCounts = useMemo(
    () => computeTeamAthleteCounts(db.registrations),
    [db.registrations],
  );

  const filteredAthletes = useMemo(() => {
    const q = normalizeText(searchTerm);
    return db.registrations
      .filter((item) =>
        regStatusFilter === 'ALL' ? true : item.status === regStatusFilter,
      )
      .filter((item) => {
        if (!q) return true;
        return (
          normalizeText(item.fullName).includes(q) ||
          normalizeText(item.teamName).includes(q)
        );
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
  }, [db.registrations, regStatusFilter, searchTerm]);

  useEffect(() => {
    if (!open || !sessionToken) return;
    if (
      activeTab !== 'overview' &&
      activeTab !== 'athletes' &&
      activeTab !== 'payments'
    ) {
      return;
    }

    let cancelled = false;

    async function fetchServerRegistrations() {
      try {
        const res = await fetch(apiUrl('/api/admin/registrations'), {
          headers: { Authorization: `Bearer ${sessionToken}` },
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          registrations?: AthleteRegistration[];
        };
        if (cancelled || !Array.isArray(data.registrations)) return;

        const serverList = data.registrations;
        let addedCount = 0;

        onUpdateDb((prev) => {
          let nextTeams = prev.teams;
          const byId = new Map(prev.registrations.map((r) => [r.id, r]));
          let changed = false;

          for (const srv of serverList) {
            const { team, nextTeams: updatedTeams } = ensureTeamForRegistration(
              nextTeams,
              srv.teamName,
            );
            if (updatedTeams !== nextTeams) {
              nextTeams = updatedTeams;
              changed = true;
            }

            const existing = byId.get(srv.id);
            if (!existing) {
              byId.set(srv.id, {
                ...srv,
                teamName: team.name,
                teamId: team.id,
              });
              addedCount += 1;
              changed = true;
            } else if (
              existing.status !== srv.status ||
              existing.goals !== srv.goals ||
              existing.paymentStatus !== srv.paymentStatus ||
              existing.paymentNotifiedAt !== srv.paymentNotifiedAt ||
              existing.paymentConfirmedAt !== srv.paymentConfirmedAt ||
              existing.paymentConfirmedBy !== srv.paymentConfirmedBy ||
              existing.paymentTransactionId !== srv.paymentTransactionId ||
              existing.paymentRejectedAt !== srv.paymentRejectedAt ||
              existing.paymentRejectionReason !== srv.paymentRejectionReason ||
              existing.paymentPayerName !== srv.paymentPayerName ||
              existing.paymentReceiptRef !== srv.paymentReceiptRef ||
              existing.paymentPayerBank !== srv.paymentPayerBank ||
              existing.paymentRef !== srv.paymentRef ||
              Boolean(existing.hasReceipt) !== Boolean(srv.hasReceipt) ||
              existing.paymentReceiptOriginalName !==
                srv.paymentReceiptOriginalName ||
              Boolean(existing.paymentRecoveryRequested) !==
                Boolean(srv.paymentRecoveryRequested) ||
              existing.paymentRecoveryRequestedAt !==
                srv.paymentRecoveryRequestedAt ||
              existing.paymentRecoveryNote !== srv.paymentRecoveryNote ||
              Boolean(existing.paymentLinkedManually) !==
                Boolean(srv.paymentLinkedManually) ||
              (existing.paymentHistory?.length ?? 0) !==
                (srv.paymentHistory?.length ?? 0)
            ) {
              byId.set(srv.id, {
                ...existing,
                status: srv.status,
                goals: srv.goals,
                paymentStatus: srv.paymentStatus,
                paymentAmountCents: srv.paymentAmountCents,
                paymentRef: srv.paymentRef,
                paymentPayerName: srv.paymentPayerName,
                paymentReceiptRef: srv.paymentReceiptRef,
                paymentPayerBank: srv.paymentPayerBank,
                paymentNotifiedAt: srv.paymentNotifiedAt,
                paymentConfirmedAt: srv.paymentConfirmedAt,
                paymentConfirmedBy: srv.paymentConfirmedBy,
                paymentTransactionId: srv.paymentTransactionId,
                paymentRejectedAt: srv.paymentRejectedAt,
                paymentRejectedBy: srv.paymentRejectedBy,
                paymentRejectionReason: srv.paymentRejectionReason,
                hasReceipt: srv.hasReceipt,
                paymentReceiptOriginalName: srv.paymentReceiptOriginalName,
                paymentReceiptMime: srv.paymentReceiptMime,
                paymentReceiptUploadedAt: srv.paymentReceiptUploadedAt,
                paymentRecoveryRequested: srv.paymentRecoveryRequested,
                paymentRecoveryRequestedAt: srv.paymentRecoveryRequestedAt,
                paymentRecoveryNote: srv.paymentRecoveryNote,
                paymentLinkedManually: srv.paymentLinkedManually,
                paymentHistory: srv.paymentHistory,
              });
              changed = true;
            }
          }

          if (!changed) return prev;

          return {
            ...prev,
            teams: nextTeams,
            registrations: Array.from(byId.values()).sort(
              (a, b) =>
                new Date(b.createdAt).getTime() -
                new Date(a.createdAt).getTime(),
            ),
          };
        });

        if (!cancelled && addedCount > 0) {
          const msg =
            addedCount === 1
              ? '1 nova inscrição recebida da página pública.'
              : `${addedCount} novas inscrições recebidas da página pública.`;
          setFeedback(msg);
          window.setTimeout(() => {
            setFeedback((curr) => (curr === msg ? '' : curr));
          }, 4500);
        }
      } catch {
        // Ignore transient network errors while syncing inbox
      }
    }

    void fetchServerRegistrations();
    const interval = window.setInterval(() => {
      void fetchServerRegistrations();
    }, 8000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [open, sessionToken, activeTab, onUpdateDb]);

  useEffect(() => {
    if (!open || !sessionToken) return;
    let cancelled = false;

    async function fetchAdminPaymentConfig() {
      try {
        const res = await fetch(apiUrl('/api/admin/payment-config'), {
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok || cancelled) return;
        const cfg = (await res.json()) as PublicPaymentConfig;
        if (cancelled) return;
        setPaymentForm({
          cnpjKey: cfg.cnpjDigits ? formatCnpj(cfg.cnpjDigits) : cfg.cnpjFormatted || '',
          merchantName: cfg.merchantName || '',
          merchantCity: cfg.merchantCity || 'Porto Alegre',
          bankName: cfg.bankName || 'Nubank PJ',
          feeReais: ((cfg.feeCents ?? 4000) / 100).toFixed(2).replace('.', ','),
          debitCardEnabled: Boolean(cfg.debitCardEnabled),
          checkoutUrl: cfg.checkoutUrl || '',
          envManaged: Boolean(cfg.envManaged),
          updatedAt: cfg.updatedAt || '',
          updatedBy: cfg.updatedBy || '',
        });
      } catch {
        // Ignore transient network error loading payment config
      }
    }

    void fetchAdminPaymentConfig();
    return () => {
      cancelled = true;
    };
  }, [open, sessionToken]);

  if (!open) return null;

  if (!sessionToken) {
    return (
      <AdminAuthGate
        onAuthenticated={(token, name) => {
          setSessionToken(token);
          setOrganizerName(name);
        }}
        onClose={onClose}
      />
    );
  }

  function showToast(msg: string) {
    setFeedback(msg);
    window.setTimeout(() => {
      setFeedback((curr) => (curr === msg ? '' : curr));
    }, 3500);
  }

  function saveMutation(
    updater: (prev: RoyalCupDatabase) => RoyalCupDatabase,
    msg: string,
  ) {
    const res = onUpdateDb(updater);
    if (res.ok) {
      showToast(msg);
    } else {
      showToast(res.error || 'Erro ao salvar alterações.');
    }
  }

  async function syncServerAthleteUpdate(
    id: string,
    payload: {
      status?: RegistrationStatus;
      goals?: number;
      paymentStatus?: PaymentStatus;
      paymentAction?: 'confirm' | 'reject' | 'not_found';
      transactionId?: string;
      rejectionReason?: string;
    },
  ): Promise<{
    ok: boolean;
    error?: string;
    registration?: AthleteRegistration;
  }> {
    if (!sessionToken) {
      return { ok: false, error: 'Sessão administrativa expirada.' };
    }
    try {
      const res = await fetch(apiUrl(`/api/admin/registrations/${encodeURIComponent(id)}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        registration?: AthleteRegistration;
      };
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: data.error || 'Não foi possível atualizar o registro no servidor.',
        };
      }
      return { ok: true, registration: data.registration };
    } catch {
      return {
        ok: false,
        error: 'Erro de conexão com o servidor ao salvar pagamento.',
      };
    }
  }

  function applyServerRegistrationPatch(updated: AthleteRegistration) {
    onUpdateDb((prev) => ({
      ...prev,
      registrations: prev.registrations.map((r) =>
        r.id === updated.id
          ? {
              ...r,
              status: updated.status,
              goals: updated.goals,
              paymentStatus: updated.paymentStatus,
              paymentAmountCents: updated.paymentAmountCents,
              paymentRef: updated.paymentRef,
              paymentPayerName: updated.paymentPayerName,
              paymentReceiptRef: updated.paymentReceiptRef,
              paymentPayerBank: updated.paymentPayerBank,
              paymentNotifiedAt: updated.paymentNotifiedAt,
              paymentConfirmedAt: updated.paymentConfirmedAt,
              paymentConfirmedBy: updated.paymentConfirmedBy,
              paymentTransactionId: updated.paymentTransactionId,
              paymentRejectedAt: updated.paymentRejectedAt,
              paymentRejectedBy: updated.paymentRejectedBy,
              paymentRejectionReason: updated.paymentRejectionReason,
              hasReceipt: updated.hasReceipt,
              paymentReceiptOriginalName: updated.paymentReceiptOriginalName,
              paymentReceiptMime: updated.paymentReceiptMime,
              paymentReceiptUploadedAt: updated.paymentReceiptUploadedAt,
              paymentRecoveryRequested: updated.paymentRecoveryRequested,
              paymentRecoveryRequestedAt: updated.paymentRecoveryRequestedAt,
              paymentRecoveryNote: updated.paymentRecoveryNote,
              paymentLinkedManually: updated.paymentLinkedManually,
              paymentHistory: updated.paymentHistory,
            }
          : r,
      ),
    }));
  }

  function closeReceiptPreview() {
    setReceiptPreview((curr) => {
      if (curr?.blobUrl) {
        URL.revokeObjectURL(curr.blobUrl);
      }
      return null;
    });
  }

  async function handleViewPrivateReceipt(item: AthleteRegistration) {
    if (!sessionToken) {
      showToast('Sessão administrativa expirada.');
      return;
    }
    setLoadingReceiptId(item.id);
    try {
      const res = await fetch(
        apiUrl(`/api/admin/registrations/${encodeURIComponent(item.id)}/receipt`),
        {
          headers: { Authorization: `Bearer ${sessionToken}` },
          cache: 'no-store',
        },
      );
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        showToast(
          errData.error || 'Não foi possível carregar o comprovante privado.',
        );
        return;
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      setReceiptPreview((prev) => {
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        return {
          athleteName: item.fullName,
          fileName: item.paymentReceiptOriginalName || 'comprovante',
          mime: blob.type || item.paymentReceiptMime || 'application/octet-stream',
          blobUrl,
        };
      });
    } catch {
      showToast('Erro de conexão ao buscar comprovante privado.');
    } finally {
      setLoadingReceiptId(null);
    }
  }

  async function handleManualLinkPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sessionToken) return;
    if (!manualLinkForm.registrationId) {
      showToast('Selecione a inscrição para vincular o pagamento.');
      return;
    }
    if (manualLinkForm.transactionId.trim().length < 6) {
      showToast('Informe o EndToEnd ID ou identificador da transação bancária.');
      return;
    }
    setLinkingManual(true);
    try {
      const res = await fetch(apiUrl('/api/admin/payments/manual-link'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          registrationId: manualLinkForm.registrationId,
          transactionId: manualLinkForm.transactionId.trim(),
          payerName: manualLinkForm.payerName.trim(),
          payerBank: manualLinkForm.payerBank.trim(),
          paidAt: manualLinkForm.paidAt.trim() || undefined,
          note: manualLinkForm.note.trim(),
          confirmNow: manualLinkForm.confirmNow,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        registration?: AthleteRegistration;
      };
      if (!res.ok || !data.ok || !data.registration) {
        showToast(
          data.error || 'Não foi possível vincular o pagamento manualmente.',
        );
        return;
      }
      applyServerRegistrationPatch(data.registration);
      setManualLinkForm({
        registrationId: '',
        transactionId: '',
        payerName: '',
        payerBank: '',
        paidAt: '',
        note: '',
        confirmNow: false,
      });
      setManualLinkOpen(false);
      showToast(
        manualLinkForm.confirmNow
          ? `Pagamento vinculado e confirmado para ${data.registration.fullName}!`
          : `Pagamento vinculado para conferência de ${data.registration.fullName}.`,
      );
    } catch {
      showToast('Erro de conexão ao vincular pagamento manualmente.');
    } finally {
      setLinkingManual(false);
    }
  }

  function openPaymentActionModal(
    item: AthleteRegistration,
    action: 'confirm' | 'not_found',
  ) {
    setRejectReasonDraft('');
    setPaymentActionModal({ item, action });
  }

  async function handleConfirmPayment(item: AthleteRegistration) {
    const draftTxId = (txIdDrafts[item.id] ?? '').trim();
    setBusyPaymentId(item.id);
    try {
      const result = await syncServerAthleteUpdate(item.id, {
        paymentAction: 'confirm',
        transactionId: draftTxId || undefined,
      });
      if (!result.ok || !result.registration) {
        showToast(
          result.error || 'Erro ao confirmar pagamento no servidor.',
        );
        return;
      }
      applyServerRegistrationPatch(result.registration);
      setTxIdDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setPaymentActionModal(null);
      showToast(
        `Pagamento de ${item.fullName} confirmado por ${organizerName}! Inscrição aprovada e liberada para o atleta.`,
      );
    } finally {
      setBusyPaymentId(null);
    }
  }

  async function handleRejectPayment(item: AthleteRegistration) {
    const reason = rejectReasonDraft.trim();
    setBusyPaymentId(item.id);
    try {
      const result = await syncServerAthleteUpdate(item.id, {
        paymentAction: 'not_found',
        rejectionReason: reason || undefined,
      });
      if (!result.ok || !result.registration) {
        showToast(
          result.error || 'Erro ao marcar pagamento como não localizado.',
        );
        return;
      }
      applyServerRegistrationPatch(result.registration);
      setPaymentActionModal(null);
      setRejectReasonDraft('');
      showToast(
        `Pagamento de ${item.fullName} marcado como "PAGAMENTO NÃO LOCALIZADO".`,
      );
    } finally {
      setBusyPaymentId(null);
    }
  }

  function buildAthleteWhatsAppLink(item: AthleteRegistration): string {
    const amountLabel = formatBRL(item.paymentAmountCents ?? 4000);
    const refLabel = item.paymentRef || item.id;
    const pStatus = item.paymentStatus ?? 'awaiting_payment';
    const message =
      pStatus === 'paid'
        ? `Olá, ${item.fullName}! Seu pagamento de ${amountLabel} na Royal Cup POA foi confirmado e sua inscrição (${refLabel}) pela equipe ${item.teamName} está oficialmente aprovada! Sua vaga está garantida. Nos vemos em campo!`
        : pStatus === 'not_found'
          ? `Olá, ${item.fullName}! Aqui é a organização da Royal Cup POA. Ainda não localizamos o seu pagamento Pix de ${amountLabel} referente à inscrição ${refLabel} (equipe ${item.teamName}). Por favor, envie o comprovante por aqui para concluirmos a conferência — não é necessário realizar outro pagamento.`
          : `Olá, ${item.fullName}! Aqui é a organização da Royal Cup POA sobre a sua inscrição ${refLabel} pela equipe ${item.teamName}. Recebemos sua solicitação de conferência do Pix de ${amountLabel} e estamos verificando seu pagamento.`;
    return buildWhatsAppUrl(item.phone || '', message);
  }

  async function handleSavePaymentConfig(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sessionToken) return;

    const cleanCnpj = onlyDigits(paymentForm.cnpjKey);
    if (paymentForm.cnpjKey.trim() && !isValidCnpj(cleanCnpj)) {
      showToast('CNPJ inválido. Confira os 14 dígitos informados.');
      return;
    }

    const parsedReais = Number(
      paymentForm.feeReais.replace(/\./g, '').replace(',', '.'),
    );
    const feeCents =
      Number.isFinite(parsedReais) && parsedReais >= 1 && parsedReais <= 1000
        ? Math.round(parsedReais * 100)
        : 4000;

    setSavingPayment(true);
    try {
      const res = await fetch(apiUrl('/api/admin/payment-config'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          cnpjKey: cleanCnpj,
          merchantName: paymentForm.merchantName.trim(),
          merchantCity: paymentForm.merchantCity.trim() || 'Porto Alegre',
          bankName: paymentForm.bankName.trim() || 'Nubank PJ',
          feeCents,
          debitCardEnabled: paymentForm.debitCardEnabled,
          checkoutUrl: paymentForm.checkoutUrl.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        config?: PublicPaymentConfig;
      };
      if (!res.ok || !data.ok || !data.config) {
        showToast(data.error || 'Erro ao salvar dados de recebimento CNPJ.');
        return;
      }
      setPaymentForm({
        cnpjKey: data.config.cnpjDigits
          ? formatCnpj(data.config.cnpjDigits)
          : data.config.cnpjFormatted || '',
        merchantName: data.config.merchantName || '',
        merchantCity: data.config.merchantCity || 'Porto Alegre',
        bankName: data.config.bankName || 'Nubank PJ',
        feeReais: (data.config.feeCents / 100).toFixed(2).replace('.', ','),
        debitCardEnabled: Boolean(data.config.debitCardEnabled),
        checkoutUrl: data.config.checkoutUrl || '',
        envManaged: Boolean(data.config.envManaged),
        updatedAt: data.config.updatedAt || '',
        updatedBy: data.config.updatedBy || '',
      });
      onPaymentConfigChanged?.();
      showToast('Conta CNPJ e valor de inscrição atualizados com sucesso.');
    } catch {
      showToast('Erro de comunicação ao salvar configuração de pagamento.');
    } finally {
      setSavingPayment(false);
    }
  }

  async function syncServerAthleteDelete(id: string) {
    if (!sessionToken) return;
    try {
      await fetch(apiUrl(`/api/admin/registrations/${encodeURIComponent(id)}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
    } catch {
      // Local-only manually added records or transient network error
    }
  }

  async function handleLogout() {
    const token = sessionToken;
    closeReceiptPreview();
    setPaymentActionModal(null);
    setSessionToken(null);
    setOrganizerName('');
    onUpdateDb((prev) => ({
      ...prev,
      registrations: prev.registrations.map((r) => ({
        ...r,
        phone: '',
        paymentPayerName: undefined,
        paymentReceiptRef: undefined,
        paymentPayerBank: undefined,
        paymentTransactionId: undefined,
        paymentRecoveryNote: undefined,
        paymentRejectionReason: undefined,
        paymentHistory: undefined,
      })),
    }));
    if (token) {
      try {
        await fetch(apiUrl('/api/admin/logout'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Ignore network errors on logout cleanup
      }
    }
  }

  async function handleChangePassword() {
    if (newPassword.trim().length < 6) {
      showToast('A nova senha deve ter no mínimo 6 caracteres.');
      return;
    }
    try {
      const res = await fetch(apiUrl('/api/admin/change-password'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ newPassword: newPassword.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        showToast(data.error || 'Não foi possível alterar a senha.');
        return;
      }
      setNewPassword('');
      showToast('Senha atualizada com sucesso no servidor.');
    } catch {
      showToast('Erro de comunicação ao atualizar a senha.');
    }
  }

  function handleSaveAthlete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAthleteError('');
    const validation = validateAthleteRegistration(
      {
        fullName: athleteForm.fullName,
        age: athleteForm.age,
        phone: athleteForm.phone,
        jerseyNumber: athleteForm.jerseyNumber,
        teamName: athleteForm.teamName,
        acceptedRegulation: true,
        acceptedPrivacy: true,
      },
      db.registrations,
      editingAthleteId ?? undefined,
    );
    if (!validation.valid) {
      const firstErr = Object.values(validation.errors).find(Boolean);
      setAthleteError(firstErr || 'Verifique os dados informados.');
      return;
    }

    const goalsNum = Math.max(0, Math.floor(Number(athleteForm.goals) || 0));

    saveMutation((prev) => {
      const normTeam = normalizeText(athleteForm.teamName);
      let team = prev.teams.find((t) => normalizeText(t.name) === normTeam);
      let nextTeams = prev.teams;
      if (!team) {
        team = {
          id: generateId('team'),
          name: athleteForm.teamName.trim(),
          groupName: 'A definir',
          status: 'confirmed',
          emblemInitials: getTeamInitials(athleteForm.teamName),
          crestImageUrl: '',
          createdAt: new Date().toISOString(),
        };
        nextTeams = [...prev.teams, team];
      }

      if (editingAthleteId) {
        return {
          ...prev,
          teams: nextTeams,
          registrations: prev.registrations.map((item) =>
            item.id === editingAthleteId
              ? {
                  ...item,
                  fullName: athleteForm.fullName.trim(),
                  age: Number(athleteForm.age),
                  phone: athleteForm.phone,
                  jerseyNumber: Number(athleteForm.jerseyNumber),
                  teamName: team.name,
                  teamId: team.id,
                  goals: goalsNum,
                  status: athleteForm.status,
                }
              : item,
          ),
        };
      }

      const newAthlete: AthleteRegistration = {
        id: generateId('reg'),
        fullName: athleteForm.fullName.trim(),
        age: Number(athleteForm.age),
        phone: athleteForm.phone,
        jerseyNumber: Number(athleteForm.jerseyNumber),
        teamName: team.name,
        teamId: team.id,
        status: athleteForm.status,
        acceptedRegulation: true,
        acceptedPrivacy: true,
        goals: goalsNum,
        createdAt: new Date().toISOString(),
      };
      return {
        ...prev,
        teams: nextTeams,
        registrations: [newAthlete, ...prev.registrations],
      };
    }, editingAthleteId ? 'Atleta atualizado.' : 'Atleta cadastrado.');

    if (editingAthleteId) {
      void syncServerAthleteUpdate(editingAthleteId, {
        status: athleteForm.status,
        goals: goalsNum,
      });
    }

    setEditingAthleteId(null);
    setAthleteForm({
      fullName: '',
      age: '20',
      phone: '',
      jerseyNumber: '',
      teamName: '',
      goals: '0',
      status: 'approved',
    });
  }

  function startEditAthlete(item: AthleteRegistration) {
    setEditingAthleteId(item.id);
    setAthleteError('');
    setAthleteForm({
      fullName: item.fullName,
      age: String(item.age),
      phone: formatPhoneBR(item.phone),
      jerseyNumber: String(item.jerseyNumber),
      teamName: item.teamName,
      goals: String(item.goals),
      status: item.status,
    });
  }

  function handleTeamLogoFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    if (!allowedTypes.has(file.type)) {
      setTeamLogoError('Envie uma imagem PNG, JPG ou WEBP.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setTeamLogoError('A imagem do logo deve ter no máximo 5 MB.');
      return;
    }

    setTeamLogoError('');
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        setTeamLogoError('Não foi possível ler a imagem selecionada.');
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 256;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const targetWidth = Math.max(1, Math.round((img.width || maxDim) * scale));
          const targetHeight = Math.max(1, Math.round((img.height || maxDim) * scale));

          const canvas = document.createElement('canvas');
          canvas.width = targetWidth;
          canvas.height = targetHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            setTeamForm((p) => ({ ...p, crestImageUrl: rawDataUrl }));
            setTeamLogoFileName(file.name);
            return;
          }

          ctx.clearRect(0, 0, targetWidth, targetHeight);
          ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

          const preferWebp = canvas.toDataURL('image/webp', 0.88);
          const optimizedDataUrl = preferWebp.startsWith('data:image/webp')
            ? preferWebp
            : canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.88);

          setTeamForm((p) => ({ ...p, crestImageUrl: optimizedDataUrl }));
          setTeamLogoFileName(file.name);
          setTeamLogoError('');
        } catch {
          setTeamForm((p) => ({ ...p, crestImageUrl: rawDataUrl }));
          setTeamLogoFileName(file.name);
        }
      };
      img.onerror = () => {
        setTeamLogoError('Arquivo de imagem inválido. Tente outra foto.');
      };
      img.src = rawDataUrl;
    };
    reader.onerror = () => {
      setTeamLogoError('Não foi possível ler a imagem selecionada.');
    };
    reader.readAsDataURL(file);
  }

  function handleResetTeamForm() {
    setEditingTeamId(null);
    setTeamLogoError('');
    setTeamLogoFileName('');
    setTeamForm({
      name: '',
      groupName: 'Grupo A',
      status: 'confirmed',
      crestImageUrl: '',
    });
  }

  function findTargetTeamForForm(): Team | undefined {
    if (editingTeamId) {
      return db.teams.find((t) => t.id === editingTeamId);
    }
    const norm = normalizeText(teamForm.name);
    if (!norm) return undefined;
    return db.teams.find((t) => normalizeText(t.name) === norm);
  }

  function handleSaveTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = teamForm.name.trim();
    if (name.length < 2) return;
    const safeCrest =
      teamForm.crestImageUrl.trim() && isSafeTeamImageSrc(teamForm.crestImageUrl)
        ? teamForm.crestImageUrl.trim()
        : '';

    const matchedTeam = findTargetTeamForForm();
    const targetId = editingTeamId ?? matchedTeam?.id ?? null;

    saveMutation((prev) => {
      if (targetId) {
        return {
          ...prev,
          teams: prev.teams.map((t) =>
            t.id === targetId
              ? {
                  ...t,
                  name,
                  groupName: teamForm.groupName.trim() || 'A definir',
                  status: teamForm.status,
                  emblemInitials: getTeamInitials(name),
                  crestImageUrl: safeCrest,
                }
              : t,
          ),
          registrations: prev.registrations.map((r) =>
            r.teamId === targetId ? { ...r, teamName: name } : r,
          ),
        };
      }
      const newTeam: Team = {
        id: generateId('team'),
        name,
        groupName: teamForm.groupName.trim() || 'A definir',
        status: teamForm.status,
        emblemInitials: getTeamInitials(name),
        crestImageUrl: safeCrest,
        createdAt: new Date().toISOString(),
      };
      return { ...prev, teams: [...prev.teams, newTeam] };
    }, targetId ? 'Equipe e logo salvos com sucesso.' : 'Equipe cadastrada com sucesso.');

    handleResetTeamForm();
  }

  function handleSaveMatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!matchForm.homeTeamId || !matchForm.awayTeamId) {
      showToast('Selecione as duas equipes da partida.');
      return;
    }
    if (matchForm.homeTeamId === matchForm.awayTeamId) {
      showToast('As equipes mandante e visitante devem ser diferentes.');
      return;
    }

    const isFinished = matchForm.status === 'finished';
    const homeScore =
      isFinished && matchForm.homeScore !== '' ? Number(matchForm.homeScore) : isFinished ? 0 : null;
    const awayScore =
      isFinished && matchForm.awayScore !== '' ? Number(matchForm.awayScore) : isFinished ? 0 : null;

    saveMutation((prev) => {
      const payload: Match = {
        id: editingMatchId || generateId('match'),
        stage: matchForm.stage,
        groupName: matchForm.stage === 'group' ? matchForm.groupName.trim() : '',
        roundLabel: matchForm.roundLabel.trim(),
        homeTeamId: matchForm.homeTeamId,
        awayTeamId: matchForm.awayTeamId,
        homeScore,
        awayScore,
        dateTime: matchForm.dateTime,
        venue: matchForm.venue.trim(),
        status: matchForm.status,
        notes: matchForm.notes.trim(),
      };
      if (editingMatchId) {
        return {
          ...prev,
          matches: prev.matches.map((m) => (m.id === editingMatchId ? payload : m)),
        };
      }
      return { ...prev, matches: [...prev.matches, payload] };
    }, editingMatchId ? 'Partida atualizada.' : 'Partida criada.');

    setEditingMatchId(null);
    setMatchForm({
      stage: 'group',
      groupName: 'Grupo A',
      roundLabel: 'Rodada 1',
      homeTeamId: '',
      awayTeamId: '',
      homeScore: '',
      awayScore: '',
      dateTime: '',
      venue: '',
      status: 'scheduled',
      notes: '',
    });
  }

  function handlePdfFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf') {
      showToast('Envie exclusivamente um arquivo no formato PDF.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showToast('O PDF deve ter até 2 MB. Para arquivos maiores, use um link HTTPS.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      void (async () => {
        const serverRes = await saveSettingsOnServer({
          section: 'regulation',
          regulationPdfDataUrl: dataUrl,
          regulationPdfName: file.name,
        });
        if (!serverRes.ok) {
          showToast(serverRes.error || 'Erro ao salvar PDF no servidor.');
          return;
        }
        onUpdateDb((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            regulationPdfUrl: '',
            regulationPdfDataUrl: dataUrl,
            regulationPdfName: file.name,
            regulationUpdatedAt:
              serverRes.settings?.regulationUpdatedAt ?? new Date().toISOString(),
            regulationUpdatedBy:
              serverRes.settings?.regulationUpdatedBy ?? organizerName,
          },
        }));
        setSavedRegulationFlash(true);
        window.setTimeout(() => setSavedRegulationFlash(false), 2500);
        showToast('Arquivo PDF do regulamento salvo com sucesso.');
      })();
    };
    reader.readAsDataURL(file);
  }

  const tabs: {
    id: AdminTab;
    label: string;
    icon: typeof Users;
    badge?: number;
  }[] = [
    { id: 'overview', label: 'Visão Geral', icon: BarChart3 },
    { id: 'athletes', label: 'Atletas', icon: Users },
    {
      id: 'payments',
      label: 'Pagamentos',
      icon: DollarSign,
      badge: paymentSummary.underReviewCount || undefined,
    },
    { id: 'teams', label: 'Equipes', icon: Shield },
    { id: 'matches', label: 'Jogos e Placares', icon: Calendar },
    { id: 'awards', label: 'Premiações', icon: Award },
    { id: 'notices', label: 'Avisos', icon: Megaphone },
    { id: 'notifications', label: 'Notificações', icon: Bell },
    { id: 'settings', label: 'Regulamento e Contato', icon: FileText },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Painel Administrativo Royal Cup POA"
      className="fixed inset-0 z-50 flex flex-col bg-ivory-100 text-obsidian-900"
    >
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-gold-300/70 bg-white px-4 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <RoyalLogo size="sm" />
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-bold tracking-[0.1em] text-obsidian-900">
              Painel Administrativo
            </h1>
            <p className="truncate text-[11px] font-medium text-gold-700">
              Organizador(a): {organizerName}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gold-400 bg-white px-3 py-2 text-xs font-semibold text-gold-800 transition-colors hover:border-gold-600 hover:text-obsidian-950"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Sair</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel administrativo"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gold-500 bg-gold-400 px-3 py-2 text-xs font-bold text-obsidian-950 transition-colors hover:brightness-105"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Voltar ao site</span>
          </button>
        </div>
      </header>

      <nav
        aria-label="Seções do painel administrativo"
        className="flex shrink-0 gap-1 overflow-x-auto border-b border-gold-300/60 bg-white px-4 py-2 sm:px-6"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-gold-400 text-obsidian-950'
                  : 'text-gold-800 hover:bg-ivory-200 hover:text-obsidian-950'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
              {tab.badge ? (
                <span className="ml-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-obsidian-950 px-1 font-mono text-[10px] font-bold text-gold-300">
                  {tab.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="shrink-0 border-b border-gold-500 bg-ivory-200 px-6 py-2.5 text-center text-xs font-bold text-obsidian-950"
        >
          {feedback}
        </div>
      )}

      <main className="flex-1 overflow-y-auto px-4 py-8 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-[1280px] space-y-8">
          {activeTab === 'overview' && (
            <div className="space-y-8">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: 'Inscrições ativas', value: stats.activeRegistrations },
                  { label: 'Aprovadas', value: stats.approvedAthletes },
                  { label: 'Pagos (CNPJ)', value: paymentSummary.paidCount },
                  { label: 'Em conferência', value: paymentSummary.underReviewCount },
                  { label: 'Receita confirmada', value: formatBRL(paymentSummary.totalConfirmedCents) },
                  { label: 'Equipes confirmadas', value: stats.confirmedTeams },
                ].map((kpi) => (
                  <div key={kpi.label} className="royal-panel rounded-lg p-4">
                    <p className="text-[11px] font-semibold text-gold-700">
                      {kpi.label}
                    </p>
                    <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-obsidian-950">
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="royal-panel rounded-xl p-6 space-y-5">
                  <h2 className="font-display text-base font-bold text-obsidian-900">
                    Controle rápido de inscrições
                  </h2>
                  <p className="text-xs leading-relaxed text-obsidian-800">
                    Status atual:{' '}
                    <strong className="text-obsidian-950">
                      {db.settings.registrationOpen
                        ? 'Inscrições ABERTAS ao público'
                        : 'Inscrições ENCERRADAS'}
                    </strong>
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      saveMutation(
                        (prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            registrationOpen: !prev.settings.registrationOpen,
                          },
                        }),
                        db.settings.registrationOpen
                          ? 'Inscrições encerradas com sucesso.'
                          : 'Inscrições reabertas com sucesso.',
                      )
                    }
                    className={
                      db.settings.registrationOpen
                        ? 'gold-outline-btn cursor-pointer rounded-md px-5 py-2.5 text-xs font-bold'
                        : 'gold-metallic-btn cursor-pointer rounded-md px-5 py-2.5 text-xs font-bold'
                    }
                  >
                    {db.settings.registrationOpen
                      ? 'Encerrar inscrições'
                      : 'Abrir inscrições'}
                  </button>
                </div>

                <div className="royal-panel rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-base font-bold text-obsidian-900">
                    Contagem regressiva da página inicial
                  </h2>
                  <div>
                    <label htmlFor="kickoff-date" className={labelClass}>
                      Data e hora oficial de abertura
                    </label>
                    <input
                      id="kickoff-date"
                      type="datetime-local"
                      value={kickoffDraft}
                      onChange={(e) => setKickoffDraft(e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                    <div className="mt-3 flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={savingKickoff}
                        onClick={() => void handleSaveKickoff()}
                        className="gold-metallic-btn inline-flex cursor-pointer items-center gap-1.5 rounded-md px-4 py-2 text-xs font-bold disabled:opacity-65"
                      >
                        {savedKickoffFlash ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Salvo</span>
                          </>
                        ) : (
                          <>
                            <Save className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{savingKickoff ? 'Salvando...' : 'Salvar data'}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={
                          savingKickoff ||
                          (!kickoffDraft && !db.settings.kickoffIsoDate)
                        }
                        onClick={() => void handleResetKickoff()}
                        className="gold-outline-btn inline-flex cursor-pointer items-center gap-1.5 rounded-md px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Resetar data</span>
                      </button>
                      {kickoffDraft !== db.settings.kickoffIsoDate && (
                        <span className="text-[11px] font-medium text-gold-700">
                          Alteração pendente
                        </span>
                      )}
                    </div>
                    {db.settings.kickoffUpdatedBy && (
                      <p className="mt-2 text-[11px] text-gold-700">
                        Última atualização por {db.settings.kickoffUpdatedBy}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => exportRegistrationsCsv(db.registrations)}
                      className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-4 py-2 text-xs font-bold"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Exportar inscrições (CSV / Excel)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => exportDatabaseBackupJson(db)}
                      className="gold-outline-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Backup JSON</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'athletes' && (
            <div className="space-y-8">
              <form
                onSubmit={handleSaveAthlete}
                className="royal-panel rounded-xl p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-obsidian-900">
                    {editingAthleteId ? 'Editar atleta' : 'Cadastrar atleta manualmente'}
                  </h2>
                  {editingAthleteId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAthleteId(null);
                        setAthleteError('');
                      }}
                      className="cursor-pointer text-xs font-semibold text-gold-700 hover:text-obsidian-950"
                    >
                      Cancelar edição
                    </button>
                  )}
                </div>

                {athleteError && (
                  <p className="rounded-md border border-gold-600 bg-ivory-100 px-3 py-2 text-xs font-medium text-obsidian-950">
                    {athleteError}
                  </p>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="lg:col-span-2">
                    <label className={labelClass}>Nome completo</label>
                    <input
                      type="text"
                      required
                      value={athleteForm.fullName}
                      onChange={(e) =>
                        setAthleteForm((p) => ({ ...p, fullName: e.target.value }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Idade (18+)</label>
                    <input
                      type="number"
                      min={18}
                      max={90}
                      required
                      value={athleteForm.age}
                      onChange={(e) =>
                        setAthleteForm((p) => ({ ...p, age: e.target.value }))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Celular com DDD</label>
                    <input
                      type="tel"
                      required
                      placeholder="(51) 99999-9999"
                      value={athleteForm.phone}
                      onChange={(e) =>
                        setAthleteForm((p) => ({
                          ...p,
                          phone: formatPhoneBR(e.target.value),
                        }))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Equipe</label>
                    <input
                      type="text"
                      required
                      list="admin-teams-list"
                      value={athleteForm.teamName}
                      onChange={(e) =>
                        setAthleteForm((p) => ({ ...p, teamName: e.target.value }))
                      }
                      className={inputClass}
                    />
                    <datalist id="admin-teams-list">
                      {db.teams.map((t) => (
                        <option key={t.id} value={t.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className={labelClass}>Nº camiseta</label>
                    <input
                      type="number"
                      min={0}
                      max={99}
                      required
                      value={athleteForm.jerseyNumber}
                      onChange={(e) =>
                        setAthleteForm((p) => ({
                          ...p,
                          jerseyNumber: e.target.value,
                        }))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Gols (artilharia)</label>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={athleteForm.goals}
                      onChange={(e) =>
                        setAthleteForm((p) => ({ ...p, goals: e.target.value }))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Status</label>
                    <select
                      value={athleteForm.status}
                      onChange={(e) =>
                        setAthleteForm((p) => ({
                          ...p,
                          status: e.target.value as RegistrationStatus,
                        }))
                      }
                      className={inputClass}
                    >
                      <option value="pending">Em análise</option>
                      <option value="approved">Aprovada</option>
                      <option value="declined">Recusada</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{editingAthleteId ? 'Salvar alterações' : 'Adicionar atleta'}</span>
                </button>
              </form>

              <div className="royal-panel overflow-hidden rounded-xl">
                <div className="flex flex-col gap-3 border-b border-gold-300/60 bg-ivory-100/70 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1 max-w-md">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-gold-600"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      placeholder="Pesquisar por atleta ou equipe..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="w-full rounded-md border border-gold-300 bg-white py-2 pl-10 pr-3 text-sm text-obsidian-900 placeholder:text-gold-700/65 focus:border-gold-600 focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filtrar status de inscrição"
                      value={regStatusFilter}
                      onChange={(e) =>
                        setRegStatusFilter(
                          e.target.value as 'ALL' | RegistrationStatus,
                        )
                      }
                      className="rounded-md border border-gold-300 bg-white px-3 py-2 text-xs text-obsidian-900 focus:border-gold-600 focus:outline-none"
                    >
                      <option value="ALL">Todos os status</option>
                      <option value="pending">Em análise</option>
                      <option value="approved">Aprovadas</option>
                      <option value="declined">Recusadas</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => exportRegistrationsCsv(filteredAthletes)}
                      className="gold-outline-btn inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Exportar CSV</span>
                    </button>
                  </div>
                </div>

                {filteredAthletes.length === 0 ? (
                  <p className="px-6 py-12 text-center text-sm text-gold-700">
                    Nenhuma inscrição encontrada.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[960px] text-left text-xs">
                      <thead className="border-b border-gold-300/60 bg-ivory-100 text-gold-800">
                        <tr>
                          <th className="py-3 pl-5 pr-3">Atleta</th>
                          <th className="px-3 py-3">Idade</th>
                          <th className="px-3 py-3">Celular (privado)</th>
                          <th className="px-3 py-3">Equipe</th>
                          <th className="px-3 py-3 text-right">Camisa</th>
                          <th className="px-3 py-3 text-right">Gols</th>
                          <th className="px-3 py-3">Pagamento</th>
                          <th className="px-3 py-3">Status</th>
                          <th className="py-3 pl-3 pr-5 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-ivory-200">
                        {filteredAthletes.map((item) => {
                          const pStatus = item.paymentStatus ?? 'awaiting_payment';
                          return (
                            <tr key={item.id} className="hover:bg-ivory-100/70">
                              <td className="py-3.5 pl-5 pr-3">
                                <p className="font-bold text-obsidian-900">
                                  {item.fullName}
                                </p>
                                {item.paymentRef && (
                                  <p className="font-mono text-[10px] text-gold-700">
                                    Protocolo: {item.paymentRef}
                                  </p>
                                )}
                              </td>
                              <td className="px-3 py-3.5 font-mono tabular-nums text-obsidian-800">
                                {item.age}
                              </td>
                              <td className="px-3 py-3.5 font-mono tabular-nums text-obsidian-800">
                                {formatPhoneBR(item.phone)}
                              </td>
                              <td className="px-3 py-3.5 text-obsidian-900">
                                {item.teamName}
                              </td>
                              <td className="px-3 py-3.5 text-right font-mono tabular-nums text-obsidian-800">
                                #{item.jerseyNumber}
                              </td>
                              <td className="px-3 py-3.5 text-right font-mono font-bold tabular-nums text-obsidian-950">
                                {item.goals}
                              </td>
                              <td className="px-3 py-3.5">
                                <div className="space-y-1">
                                  <p className="font-semibold text-obsidian-900">
                                    {PAYMENT_STATUS_LABEL[pStatus]} ·{' '}
                                    <span className="font-mono">
                                      {formatBRL(item.paymentAmountCents ?? 4000)}
                                    </span>
                                  </p>
                                  {(item.paymentPayerName ||
                                    item.paymentReceiptRef ||
                                    item.paymentPayerBank) && (
                                    <p className="text-[10px] text-gold-700">
                                      {[
                                        item.paymentPayerName,
                                        item.paymentReceiptRef,
                                        item.paymentPayerBank,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                  )}
                                  {pStatus !== 'paid' && (
                                    <button
                                      type="button"
                                      disabled={busyPaymentId === item.id}
                                      onClick={() =>
                                        openPaymentActionModal(item, 'confirm')
                                      }
                                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-gold-500 bg-white px-2 py-0.5 text-[10px] font-bold text-gold-800 hover:bg-gold-400 hover:text-obsidian-950 disabled:opacity-55"
                                    >
                                      <DollarSign className="h-3 w-3" aria-hidden="true" />
                                      <span>
                                        {busyPaymentId === item.id
                                          ? 'Confirmando...'
                                          : 'Confirmar pagamento'}
                                      </span>
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3.5 font-medium text-gold-800">
                                {REG_STATUS_LABEL[item.status]}
                              </td>
                              <td className="py-3.5 pl-3 pr-5">
                                <div className="flex items-center justify-end gap-1.5">
                                  {item.status !== 'approved' && (
                                    <button
                                      type="button"
                                      title="Aprovar"
                                      onClick={() => {
                                        saveMutation(
                                          (prev) => ({
                                            ...prev,
                                            registrations: prev.registrations.map((r) =>
                                              r.id === item.id
                                                ? { ...r, status: 'approved' }
                                                : r,
                                            ),
                                          }),
                                          `Inscrição de ${item.fullName} aprovada.`,
                                        );
                                        void syncServerAthleteUpdate(item.id, {
                                          status: 'approved',
                                        });
                                      }}
                                      className="cursor-pointer rounded border border-gold-500 bg-white px-2 py-1 text-gold-800 hover:bg-gold-400 hover:text-obsidian-950"
                                    >
                                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  )}
                                  {item.status !== 'declined' && (
                                    <button
                                      type="button"
                                      title="Recusar"
                                      onClick={() => {
                                        saveMutation(
                                          (prev) => ({
                                            ...prev,
                                            registrations: prev.registrations.map((r) =>
                                              r.id === item.id
                                                ? { ...r, status: 'declined' }
                                                : r,
                                            ),
                                          }),
                                          `Inscrição de ${item.fullName} recusada.`,
                                        );
                                        void syncServerAthleteUpdate(item.id, {
                                          status: 'declined',
                                        });
                                      }}
                                      className="cursor-pointer rounded border border-gold-300 bg-white px-2 py-1 text-gold-700 hover:border-gold-600 hover:text-obsidian-950"
                                    >
                                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => startEditAthlete(item)}
                                    className="cursor-pointer rounded border border-gold-300 bg-white px-2 py-1 text-gold-800 hover:border-gold-600 hover:text-obsidian-950"
                                  >
                                    Editar
                                  </button>
                                  <button
                                    type="button"
                                    title="Excluir"
                                    onClick={() => {
                                      saveMutation(
                                        (prev) => ({
                                          ...prev,
                                          registrations: prev.registrations.filter(
                                            (r) => r.id !== item.id,
                                          ),
                                        }),
                                        'Atleta removido.',
                                      );
                                      void syncServerAthleteDelete(item.id);
                                    }}
                                    className="cursor-pointer rounded border border-ivory-300 bg-white px-2 py-1 text-gold-700 hover:border-gold-600 hover:text-obsidian-950"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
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
            </div>
          )}

          {activeTab === 'payments' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {[
                  {
                    label: 'Pagamentos recebidos',
                    value: paymentSummary.paidCount,
                    accent: 'text-emerald-700',
                    border: 'border-emerald-300/90',
                  },
                  {
                    label: 'Pagamentos pendentes',
                    value: paymentSummary.pendingPaymentsCount,
                    accent: 'text-orange-600',
                    border: 'border-orange-300/90',
                  },
                  {
                    label: 'Valor total arrecadado',
                    value: formatBRL(paymentSummary.totalConfirmedCents),
                    accent: 'text-emerald-700',
                    border: 'border-emerald-300/90',
                  },
                  {
                    label: 'Inscrições confirmadas',
                    value: paymentSummary.approvedCount,
                    accent: 'text-emerald-700',
                    border: 'border-gold-300/80',
                  },
                  {
                    label: 'Aguardando pagamento',
                    value: paymentSummary.awaitingCount,
                    accent: 'text-obsidian-950',
                    border: 'border-gold-300/80',
                  },
                  {
                    label: 'Aguardando conferência',
                    value: paymentSummary.underReviewCount,
                    accent: 'text-orange-600',
                    border: 'border-orange-300/90',
                  },
                  {
                    label: 'Comprovantes enviados',
                    value: paymentSummary.receiptsCount,
                    accent: 'text-gold-800',
                    border: 'border-gold-400/80',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className={`royal-panel rounded-lg border p-4 ${kpi.border}`}
                  >
                    <p className="text-[11px] font-semibold text-gold-700">
                      {kpi.label}
                    </p>
                    <p
                      className={`mt-2 font-mono text-2xl font-bold tabular-nums ${kpi.accent}`}
                    >
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="royal-panel rounded-xl p-5 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        {
                          id: 'under_review',
                          label: `Aguardando conferência (${paymentQueues.underReview.length})`,
                          icon: Clock,
                        },
                        {
                          id: 'recovery',
                          label: `Não localizados (${paymentQueues.recovery.length})`,
                          icon: Paperclip,
                        },
                        {
                          id: 'awaiting_payment',
                          label: `Pendentes (${paymentQueues.awaiting.length})`,
                          icon: AlertCircle,
                        },
                        {
                          id: 'paid',
                          label: `Confirmados (${paymentQueues.paid.length})`,
                          icon: CheckCircle2,
                        },
                        {
                          id: 'history',
                          label: `Histórico (${paymentQueues.history.length})`,
                          icon: History,
                        },
                      ] as {
                        id: PaymentQueueSubTab;
                        label: string;
                        icon: typeof Clock;
                      }[]
                    ).map((sub) => {
                      const SubIcon = sub.icon;
                      const active = paymentSubTab === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => setPaymentSubTab(sub.id)}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                            active
                              ? 'bg-obsidian-950 text-gold-300'
                              : 'border border-gold-300 bg-white text-gold-800 hover:bg-ivory-200'
                          }`}
                        >
                          <SubIcon className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{sub.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setManualLinkOpen((curr) => !curr)}
                    className="gold-outline-btn inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-bold"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {manualLinkOpen
                        ? 'Fechar vínculo manual'
                        : 'Vincular pagamento manualmente'}
                    </span>
                  </button>
                </div>

                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold-600"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={paymentSearch}
                    onChange={(e) => setPaymentSearch(e.target.value)}
                    placeholder="Buscar por nome do atleta, equipe, ID da inscrição ou EndToEnd ID..."
                    className="w-full rounded-md border border-gold-300 bg-white py-2.5 pl-9 pr-3 text-xs text-obsidian-900 placeholder:text-gold-700/65 focus:border-gold-600 focus:outline-none"
                  />
                </div>

                {manualLinkOpen && (
                  <form
                    onSubmit={handleManualLinkPayment}
                    className="space-y-3 rounded-xl border border-gold-400 bg-ivory-100/80 p-4"
                  >
                    <div className="space-y-1">
                      <h3 className="font-display text-sm font-bold text-obsidian-950">
                        Vincular pagamento recebido manualmente
                      </h3>
                      <p className="text-[11px] leading-relaxed text-obsidian-800">
                        Localizou um Pix de R$ 40,00 no extrato do Nubank PJ?
                        Vincule o <strong>EndToEnd ID</strong> diretamente à
                        inscrição do atleta. O sistema bloqueia IDs já usados em
                        outra inscrição.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <label className={labelClass}>
                          Inscrição existente *
                        </label>
                        <select
                          required
                          value={manualLinkForm.registrationId}
                          onChange={(e) =>
                            setManualLinkForm((p) => ({
                              ...p,
                              registrationId: e.target.value,
                            }))
                          }
                          className={inputClass}
                        >
                          <option value="">Selecione um atleta...</option>
                          {db.registrations
                            .filter((r) => r.status !== 'declined')
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.fullName} — {r.teamName} ({r.paymentRef || r.id}) [
                                {PAYMENT_STATUS_LABEL[r.paymentStatus ?? 'awaiting_payment']}]
                              </option>
                            ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelClass}>
                          EndToEnd ID / Transação Pix *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={64}
                          placeholder="Ex.: E182361202026..."
                          value={manualLinkForm.transactionId}
                          onChange={(e) =>
                            setManualLinkForm((p) => ({
                              ...p,
                              transactionId: e.target.value,
                            }))
                          }
                          className={`${inputClass} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={labelClass}>
                          Data/horário do Pix (opcional)
                        </label>
                        <input
                          type="datetime-local"
                          value={manualLinkForm.paidAt}
                          onChange={(e) =>
                            setManualLinkForm((p) => ({
                              ...p,
                              paidAt: e.target.value,
                            }))
                          }
                          className={`${inputClass} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={labelClass}>
                          Nome do pagador no extrato (opcional)
                        </label>
                        <input
                          type="text"
                          maxLength={80}
                          value={manualLinkForm.payerName}
                          onChange={(e) =>
                            setManualLinkForm((p) => ({
                              ...p,
                              payerName: e.target.value,
                            }))
                          }
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label className={labelClass}>
                          Banco pagador (opcional)
                        </label>
                        <input
                          type="text"
                          maxLength={60}
                          placeholder="Ex.: Nubank, Itaú, Sicredi..."
                          value={manualLinkForm.payerBank}
                          onChange={(e) =>
                            setManualLinkForm((p) => ({
                              ...p,
                              payerBank: e.target.value,
                            }))
                          }
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label className={labelClass}>
                          Observação (opcional)
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          placeholder="Ex.: Recuperado pelo extrato do dia"
                          value={manualLinkForm.note}
                          onChange={(e) =>
                            setManualLinkForm((p) => ({
                              ...p,
                              note: e.target.value,
                            }))
                          }
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-obsidian-900">
                      <input
                        type="checkbox"
                        checked={manualLinkForm.confirmNow}
                        onChange={(e) =>
                          setManualLinkForm((p) => ({
                            ...p,
                            confirmNow: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 accent-emerald-600"
                      />
                      <span>
                        Já conferi o recebimento real de R$ 40,00 no extrato
                        Nubank PJ — confirmar pagamento agora
                      </span>
                    </label>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        disabled={linkingManual}
                        className="gold-metallic-btn inline-flex cursor-pointer items-center gap-1.5 rounded-md px-4 py-2 text-xs font-bold disabled:opacity-60"
                      >
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {linkingManual
                            ? 'Vinculando...'
                            : manualLinkForm.confirmNow
                              ? 'Vincular e confirmar pagamento'
                              : 'Vincular para conferência'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setManualLinkOpen(false)}
                        className="cursor-pointer rounded-md border border-gold-300 bg-white px-4 py-2 text-xs font-semibold text-obsidian-800 hover:bg-ivory-200"
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}

                <p className="text-[11px] leading-relaxed text-gold-800">
                  Confira sempre o extrato real da conta PJ (Nubank) antes de
                  confirmar. Comprovantes anexados ficam restritos aos
                  organizadores e nunca bastam sozinhos para aprovação.
                </p>
              </div>

              {paymentSubTab === 'history' ? (
                <div className="royal-panel overflow-hidden rounded-xl">
                  {paymentQueues.history.length === 0 ? (
                    <div className="p-8 text-center text-sm text-gold-700">
                      Nenhum evento de pagamento registrado ainda.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[960px] text-left text-xs">
                        <thead className="border-b border-gold-300/60 bg-ivory-100 text-gold-800">
                          <tr>
                            <th className="py-3 pl-5 pr-3">Data / horário</th>
                            <th className="px-3 py-3">Evento</th>
                            <th className="px-3 py-3">Atleta</th>
                            <th className="px-3 py-3">Inscrição</th>
                            <th className="px-3 py-3">Equipe</th>
                            <th className="px-3 py-3 text-right">Valor</th>
                            <th className="px-3 py-3">EndToEnd ID / TxID</th>
                            <th className="py-3 pl-3 pr-5">Responsável / Obs.</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-ivory-200">
                          {paymentQueues.history.map((entry) => (
                            <tr key={entry.id} className="hover:bg-ivory-100/70">
                              <td className="py-3 pl-5 pr-3 font-mono text-[11px] text-obsidian-800 whitespace-nowrap">
                                {formatDateTimeBR(entry.at)}
                              </td>
                              <td className="px-3 py-3 font-bold text-obsidian-950 whitespace-nowrap">
                                {PAYMENT_HISTORY_LABEL[entry.action]}
                              </td>
                              <td className="px-3 py-3 font-semibold text-obsidian-900">
                                {entry.athleteName}
                              </td>
                              <td className="px-3 py-3 font-mono text-[10px] text-gold-800 whitespace-nowrap">
                                {entry.paymentRef || entry.registrationId}
                              </td>
                              <td className="px-3 py-3 text-obsidian-800">
                                {entry.teamName}
                              </td>
                              <td className="px-3 py-3 text-right font-mono font-semibold text-obsidian-950">
                                {formatBRL(entry.amountCents)}
                              </td>
                              <td className="px-3 py-3 font-mono text-[11px] text-gold-800">
                                {entry.transactionId || '—'}
                              </td>
                              <td className="py-3 pl-3 pr-5 text-[11px] text-obsidian-800">
                                <span className="font-semibold">
                                  {entry.actor}
                                </span>
                                {entry.note ? ` · ${entry.note}` : ''}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : (
                <div className="royal-panel overflow-hidden rounded-xl">
                  <div className="border-b border-gold-300/60 bg-ivory-100/80 px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-obsidian-950">
                      {paymentSubTab === 'under_review'
                        ? 'Pagamentos aguardando conferência'
                        : paymentSubTab === 'recovery'
                          ? 'Pagamentos não localizados / com comprovante'
                          : paymentSubTab === 'awaiting_payment'
                            ? 'Inscrições aguardando envio do Pix'
                            : 'Pagamentos confirmados'}
                    </h3>
                    <span className="text-[11px] font-semibold text-gold-800">
                      Conferência manual exclusiva para administradores autenticados
                    </span>
                  </div>
                  {(() => {
                    const rows =
                      paymentSubTab === 'under_review'
                        ? paymentQueues.underReview
                        : paymentSubTab === 'recovery'
                          ? paymentQueues.recovery
                          : paymentSubTab === 'awaiting_payment'
                            ? paymentQueues.awaiting
                            : paymentQueues.paid;
                    if (rows.length === 0) {
                      return (
                        <div className="p-8 text-center text-sm text-gold-700">
                          {paymentSubTab === 'under_review'
                            ? 'Nenhum pagamento aguardando conferência no momento.'
                            : paymentSubTab === 'recovery'
                              ? 'Nenhum pagamento marcado como não localizado no momento.'
                              : paymentSubTab === 'awaiting_payment'
                                ? 'Nenhum pagamento pendente encontrado.'
                                : 'Nenhum pagamento confirmado ainda.'}
                        </div>
                      );
                    }
                    return (
                      <div className="divide-y divide-ivory-200">
                        {rows.map((item) => {
                          const pStatus = item.paymentStatus ?? 'awaiting_payment';
                          const isBusy = busyPaymentId === item.id;
                          const whatsappHref = buildAthleteWhatsAppLink(item);
                          const txDisplay =
                            item.paymentTransactionId ||
                            item.paymentReceiptRef ||
                            'Não informado';
                          const sentAt =
                            item.paymentNotifiedAt ||
                            item.paymentReceiptUploadedAt ||
                            item.createdAt;
                          return (
                            <div
                              key={item.id}
                              className="flex flex-col gap-5 p-5 lg:flex-row lg:items-start lg:justify-between hover:bg-ivory-100/50"
                            >
                              <div className="min-w-0 flex-1 space-y-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="font-display text-base font-bold text-obsidian-950">
                                    {item.fullName}
                                  </p>
                                  <span className="text-xs font-semibold text-gold-800">
                                    {item.teamName} · Camisa #{item.jerseyNumber}
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1 rounded px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.05em] ${
                                      pStatus === 'paid'
                                        ? 'bg-emerald-100 text-emerald-900'
                                        : 'bg-red-100 text-red-800'
                                    }`}
                                  >
                                    {pStatus === 'paid' ? (
                                      <CheckCircle2
                                        className="h-3 w-3"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <AlertCircle
                                        className="h-3 w-3"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>{PAYMENT_STATUS_LABEL[pStatus]}</span>
                                  </span>
                                </div>

                                <dl className="grid grid-cols-1 gap-x-5 gap-y-2 rounded-lg border border-gold-300/45 bg-ivory-50/70 p-3.5 text-xs sm:grid-cols-2 xl:grid-cols-3">
                                  <div>
                                    <dt className="text-[10px] font-bold tracking-[0.06em] text-gold-800 uppercase">
                                      Campeonato
                                    </dt>
                                    <dd className="mt-0.5 font-semibold text-obsidian-950">
                                      Royal Cup POA
                                    </dd>
                                  </div>

                                  <div>
                                    <dt className="text-[10px] font-bold tracking-[0.06em] text-gold-800 uppercase">
                                      Valor da inscrição
                                    </dt>
                                    <dd className="mt-0.5 font-mono font-bold text-obsidian-950">
                                      {formatBRL(item.paymentAmountCents ?? 4000)}
                                    </dd>
                                  </div>

                                  <div>
                                    <dt className="text-[10px] font-bold tracking-[0.06em] text-gold-800 uppercase">
                                      Telefone
                                    </dt>
                                    <dd className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-obsidian-900">
                                      <Phone
                                        className="h-3 w-3 text-gold-700"
                                        aria-hidden="true"
                                      />
                                      <span>{item.phone || 'Não informado'}</span>
                                    </dd>
                                  </div>

                                  <div>
                                    <dt className="text-[10px] font-bold tracking-[0.06em] text-gold-800 uppercase">
                                      Titular do Pix
                                    </dt>
                                    <dd className="mt-0.5 font-semibold text-obsidian-950">
                                      {item.paymentPayerName || 'Não informado'}
                                    </dd>
                                  </div>

                                  <div>
                                    <dt className="text-[10px] font-bold tracking-[0.06em] text-gold-800 uppercase">
                                      Banco utilizado
                                    </dt>
                                    <dd className="mt-0.5 font-semibold text-obsidian-950">
                                      {item.paymentPayerBank || 'Não informado'}
                                    </dd>
                                  </div>

                                  <div>
                                    <dt className="text-[10px] font-bold tracking-[0.06em] text-gold-800 uppercase">
                                      CPF / ID da transação
                                    </dt>
                                    <dd className="mt-0.5 break-all font-mono text-[11px] text-obsidian-900">
                                      {item.paymentReceiptRef &&
                                      item.paymentTransactionId &&
                                      item.paymentReceiptRef !==
                                        item.paymentTransactionId
                                        ? `${item.paymentReceiptRef} · ${item.paymentTransactionId}`
                                        : txDisplay}
                                    </dd>
                                  </div>

                                  <div>
                                    <dt className="text-[10px] font-bold tracking-[0.06em] text-gold-800 uppercase">
                                      Data e horário do envio
                                    </dt>
                                    <dd className="mt-0.5 font-mono text-[11px] text-obsidian-900">
                                      {formatDateTimeBR(sentAt)}
                                    </dd>
                                  </div>

                                  <div>
                                    <dt className="text-[10px] font-bold tracking-[0.06em] text-gold-800 uppercase">
                                      Comprovante anexado
                                    </dt>
                                    <dd className="mt-0.5 text-[11px] font-semibold">
                                      {item.hasReceipt ? (
                                        <span className="inline-flex items-center gap-1 text-emerald-800">
                                          <Paperclip
                                            className="h-3 w-3 shrink-0"
                                            aria-hidden="true"
                                          />
                                          <span className="truncate max-w-[200px]">
                                            {item.paymentReceiptOriginalName ||
                                              'Anexado (privado)'}
                                          </span>
                                        </span>
                                      ) : (
                                        <span className="text-red-700">
                                          Não anexado
                                        </span>
                                      )}
                                    </dd>
                                  </div>

                                  <div>
                                    <dt className="text-[10px] font-bold tracking-[0.06em] text-gold-800 uppercase">
                                      Nº da inscrição · Status
                                    </dt>
                                    <dd className="mt-0.5 font-mono text-[11px] text-obsidian-900">
                                      {item.paymentRef || item.id} ·{' '}
                                      <span className="font-sans font-semibold">
                                        {REG_STATUS_LABEL[item.status]}
                                      </span>
                                    </dd>
                                  </div>
                                </dl>

                                {item.paymentRecoveryNote &&
                                  pStatus !== 'paid' && (
                                    <p className="text-[11px] text-obsidian-800">
                                      <strong className="text-obsidian-950">
                                        Relato do atleta:
                                      </strong>{' '}
                                      {item.paymentRecoveryNote}
                                    </p>
                                  )}

                                {item.paymentConfirmedAt && pStatus === 'paid' && (
                                  <p className="text-xs font-semibold text-emerald-800">
                                    Confirmado por{' '}
                                    {item.paymentConfirmedBy || 'Organização'} em{' '}
                                    {formatDateTimeBR(item.paymentConfirmedAt)}
                                  </p>
                                )}

                                {item.paymentRejectedAt &&
                                  pStatus !== 'paid' && (
                                    <p className="text-[11px] font-medium text-red-700">
                                      Marcado como não localizado em{' '}
                                      {formatDateTimeBR(item.paymentRejectedAt)}
                                      {item.paymentRejectedBy
                                        ? ` (${item.paymentRejectedBy})`
                                        : ''}
                                      :{' '}
                                      {item.paymentRejectionReason ||
                                        'Pagamento não localizado no extrato.'}
                                    </p>
                                  )}
                              </div>

                              <div className="flex shrink-0 flex-col gap-2 lg:w-[320px]">
                                <button
                                  type="button"
                                  disabled={
                                    !item.hasReceipt ||
                                    loadingReceiptId === item.id
                                  }
                                  onClick={() =>
                                    void handleViewPrivateReceipt(item)
                                  }
                                  className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-gold-500 bg-white px-3 py-2 text-[11px] font-bold tracking-[0.04em] text-obsidian-950 uppercase transition-colors hover:bg-ivory-200 disabled:cursor-not-allowed disabled:border-ivory-300 disabled:bg-ivory-100 disabled:text-gold-700/60"
                                >
                                  <Eye
                                    className="h-3.5 w-3.5 shrink-0 text-gold-700"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {loadingReceiptId === item.id
                                      ? 'ABRINDO COMPROVANTE...'
                                      : item.hasReceipt
                                        ? 'VISUALIZAR COMPROVANTE'
                                        : 'SEM COMPROVANTE ANEXADO'}
                                  </span>
                                </button>

                                {pStatus !== 'paid' && (
                                  <>
                                    <input
                                      type="text"
                                      maxLength={64}
                                      value={txIdDrafts[item.id] ?? ''}
                                      onChange={(e) =>
                                        setTxIdDrafts((prev) => ({
                                          ...prev,
                                          [item.id]: e.target.value,
                                        }))
                                      }
                                      placeholder="EndToEnd ID do extrato (opcional)"
                                      className="w-full rounded-md border border-gold-300 bg-white px-3 py-1.5 font-mono text-[11px] text-obsidian-900 placeholder:text-gold-700/65 focus:border-gold-600 focus:outline-none"
                                    />

                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        openPaymentActionModal(item, 'confirm')
                                      }
                                      className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-[11px] font-bold tracking-[0.04em] text-white uppercase transition-colors hover:bg-emerald-700 disabled:opacity-60"
                                    >
                                      <CheckCircle2
                                        className="h-3.5 w-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>
                                        {isBusy
                                          ? 'PROCESSANDO...'
                                          : 'CONFIRMAR PAGAMENTO'}
                                      </span>
                                    </button>

                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        openPaymentActionModal(
                                          item,
                                          'not_found',
                                        )
                                      }
                                      className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-red-400 bg-white px-3 py-2 text-[11px] font-bold tracking-[0.04em] text-red-700 uppercase transition-colors hover:bg-red-50 disabled:opacity-60"
                                    >
                                      <AlertCircle
                                        className="h-3.5 w-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>PAGAMENTO NÃO LOCALIZADO</span>
                                    </button>
                                  </>
                                )}

                                {whatsappHref && (
                                  <a
                                    href={whatsappHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-md border border-emerald-600/70 bg-emerald-50 px-3 py-2 text-[11px] font-bold tracking-[0.04em] text-emerald-900 uppercase transition-colors hover:bg-emerald-100"
                                  >
                                    <MessageCircle
                                      className="h-3.5 w-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>CONTATAR PELO WHATSAPP</span>
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}

              {receiptPreview && (
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Visualizar comprovante Pix privado"
                  className="fixed inset-0 z-[60] flex items-center justify-center bg-obsidian-950/75 p-4"
                >
                  <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
                    <div className="flex items-center justify-between gap-3 border-b border-gold-300 px-5 py-3.5">
                      <div className="min-w-0">
                        <p className="truncate font-display text-sm font-bold text-obsidian-950">
                          Comprovante privado — {receiptPreview.athleteName}
                        </p>
                        <p className="truncate text-[11px] text-gold-700">
                          {receiptPreview.fileName}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={closeReceiptPreview}
                        aria-label="Fechar comprovante"
                        className="cursor-pointer rounded-md border border-gold-300 p-1.5 text-obsidian-900 hover:bg-ivory-200"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="flex-1 overflow-auto bg-ivory-100 p-4 flex items-center justify-center">
                      {receiptPreview.mime === 'application/pdf' ? (
                        <iframe
                          title="Comprovante PDF privado"
                          src={receiptPreview.blobUrl}
                          className="h-[65vh] w-full rounded border border-gold-300 bg-white"
                        />
                      ) : (
                        <img
                          src={receiptPreview.blobUrl}
                          alt={`Comprovante Pix de ${receiptPreview.athleteName}`}
                          className="max-h-[65vh] w-auto rounded border border-gold-300 bg-white object-contain"
                        />
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-gold-300 bg-white px-5 py-3">
                      <a
                        href={receiptPreview.blobUrl}
                        download={receiptPreview.fileName}
                        className="gold-outline-btn inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-bold"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Baixar arquivo</span>
                      </a>
                      <button
                        type="button"
                        onClick={closeReceiptPreview}
                        className="cursor-pointer rounded-md bg-obsidian-950 px-4 py-2 text-xs font-bold text-gold-300 hover:opacity-90"
                      >
                        Fechar
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'teams' && (
            <div className="space-y-8">
              <form
                onSubmit={handleSaveTeam}
                className="royal-panel rounded-xl p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-obsidian-900">
                    {editingTeamId ? 'Editar equipe' : 'Cadastrar nova equipe'}
                  </h2>
                  {editingTeamId && (
                    <button
                      type="button"
                      onClick={handleResetTeamForm}
                      className="cursor-pointer text-xs font-semibold text-gold-700 hover:text-obsidian-950"
                    >
                      Cancelar edição
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className={labelClass}>Nome da equipe</label>
                    <input
                      type="text"
                      required
                      value={teamForm.name}
                      onChange={(e) =>
                        setTeamForm((p) => ({ ...p, name: e.target.value }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Grupo</label>
                    <input
                      type="text"
                      placeholder="Ex.: Grupo A"
                      value={teamForm.groupName}
                      onChange={(e) =>
                        setTeamForm((p) => ({ ...p, groupName: e.target.value }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Status</label>
                    <select
                      value={teamForm.status}
                      onChange={(e) =>
                        setTeamForm((p) => ({
                          ...p,
                          status: e.target.value as TeamStatus,
                        }))
                      }
                      className={inputClass}
                    >
                      <option value="confirmed">Confirmada</option>
                      <option value="pending">Em análise</option>
                      <option value="declined">Não confirmada</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Foto do logo da equipe (opcional)</label>
                    <div className="flex items-center gap-2.5 rounded-md border border-gold-300 bg-white px-2.5 py-1.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-gold-400 bg-obsidian-950">
                        {teamForm.crestImageUrl &&
                        isSafeTeamImageSrc(teamForm.crestImageUrl) ? (
                          <img
                            src={teamForm.crestImageUrl}
                            alt="Prévia do logo da equipe"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <ImagePlus
                            className="h-3.5 w-3.5 text-gold-300"
                            aria-hidden="true"
                          />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-gold-300 bg-ivory-100 px-2.5 py-1 text-[11px] font-semibold text-obsidian-900 transition-colors hover:border-gold-600 hover:bg-gold-50">
                          <ImagePlus className="h-3.5 w-3.5 text-gold-700" aria-hidden="true" />
                          <span>
                            {teamForm.crestImageUrl ? 'Trocar foto' : 'Adicionar foto'}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={handleTeamLogoFileChange}
                            className="sr-only"
                          />
                        </label>
                        {teamLogoFileName && (
                          <p className="mt-0.5 truncate text-[10px] text-gold-700">
                            {teamLogoFileName}
                          </p>
                        )}
                      </div>

                      {teamForm.crestImageUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setTeamForm((p) => ({ ...p, crestImageUrl: '' }));
                            setTeamLogoFileName('');
                            setTeamLogoError('');
                          }}
                          title="Remover foto do logo"
                          aria-label="Remover foto do logo"
                          className="cursor-pointer rounded p-1 text-gold-700 hover:bg-ivory-100 hover:text-obsidian-950"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    {teamLogoError && (
                      <p className="mt-1 text-[11px] font-medium text-red-700">
                        {teamLogoError}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="submit"
                    className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {editingTeamId || findTargetTeamForForm()
                        ? 'Salvar'
                        : 'Salvar equipe'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleResetTeamForm}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-gold-300 bg-white px-4 py-2.5 text-xs font-semibold text-obsidian-900 transition-colors hover:border-gold-600 hover:bg-ivory-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-gold-700" aria-hidden="true" />
                    <span>Resetar</span>
                  </button>
                </div>
              </form>

              <div className="royal-panel overflow-hidden rounded-xl">
                {db.teams.length === 0 ? (
                  <p className="px-6 py-12 text-center text-sm text-gold-700">
                    Nenhuma equipe cadastrada ainda.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[600px] text-left text-xs">
                      <thead className="border-b border-gold-300/60 bg-ivory-100 text-gold-800">
                        <tr>
                          <th className="py-3 pl-5 pr-3">Equipe</th>
                          <th className="px-3 py-3">Grupo</th>
                          <th className="px-3 py-3">Atletas</th>
                          <th className="px-3 py-3">Status</th>
                          <th className="py-3 pl-3 pr-5 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-ivory-200">
                        {db.teams.map((team) => (
                          <tr key={team.id} className="hover:bg-ivory-100/70">
                            <td className="py-3.5 pl-5 pr-3 font-bold text-obsidian-900">
                              <div className="flex items-center gap-2.5">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-gold-400 bg-obsidian-950">
                                  {team.crestImageUrl &&
                                  isSafeTeamImageSrc(team.crestImageUrl) ? (
                                    <img
                                      src={team.crestImageUrl}
                                      alt={`Logo ${team.name}`}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <span className="font-display text-[10px] font-bold text-gold-200">
                                      {team.emblemInitials}
                                    </span>
                                  )}
                                </div>
                                <span>{team.name}</span>
                              </div>
                            </td>
                            <td className="px-3 py-3.5 text-obsidian-800">
                              {team.groupName}
                            </td>
                            <td className="px-3 py-3.5 font-mono tabular-nums text-obsidian-800">
                              {teamCounts.get(team.id) ?? 0}
                            </td>
                            <td className="px-3 py-3.5 font-medium text-gold-800">
                              {TEAM_STATUS_LABEL[team.status]}
                            </td>
                            <td className="py-3.5 pl-3 pr-5">
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingTeamId(team.id);
                                    setTeamLogoError('');
                                    setTeamLogoFileName('');
                                    setTeamForm({
                                      name: team.name,
                                      groupName: team.groupName,
                                      status: team.status,
                                      crestImageUrl: team.crestImageUrl,
                                    });
                                  }}
                                  className="cursor-pointer rounded border border-gold-300 bg-white px-2.5 py-1 text-gold-800 hover:border-gold-600"
                                >
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    saveMutation(
                                      (prev) => ({
                                        ...prev,
                                        teams: prev.teams.filter(
                                          (t) => t.id !== team.id,
                                        ),
                                      }),
                                      'Equipe removida.',
                                    )
                                  }
                                  className="cursor-pointer rounded border border-ivory-300 bg-white px-2 py-1 text-gold-700 hover:border-gold-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'matches' && (
            <div className="space-y-8">
              <form
                onSubmit={handleSaveMatch}
                className="royal-panel rounded-xl p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-obsidian-900">
                    {editingMatchId ? 'Editar partida e placar' : 'Agendar partida / lançar resultado'}
                  </h2>
                  {editingMatchId && (
                    <button
                      type="button"
                      onClick={() => setEditingMatchId(null)}
                      className="cursor-pointer text-xs font-semibold text-gold-700 hover:text-obsidian-950"
                    >
                      Cancelar edição
                    </button>
                  )}
                </div>

                {db.teams.length < 2 && (
                  <p className="text-xs text-gold-700">
                    Cadastre ao menos 2 equipes na aba &ldquo;Equipes&rdquo; para criar partidas.
                  </p>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className={labelClass}>Fase</label>
                    <select
                      value={matchForm.stage}
                      onChange={(e) =>
                        setMatchForm((p) => ({
                          ...p,
                          stage: e.target.value as MatchStage,
                        }))
                      }
                      className={inputClass}
                    >
                      {Object.entries(MATCH_STAGE_LABEL).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Grupo / Rodada</label>
                    <input
                      type="text"
                      placeholder="Ex.: Grupo A"
                      value={matchForm.groupName}
                      onChange={(e) =>
                        setMatchForm((p) => ({ ...p, groupName: e.target.value }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Data e hora</label>
                    <input
                      type="datetime-local"
                      value={matchForm.dateTime}
                      onChange={(e) =>
                        setMatchForm((p) => ({ ...p, dateTime: e.target.value }))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Local / Arena</label>
                    <input
                      type="text"
                      placeholder="Ex.: Quadra 1 – Porto Alegre"
                      value={matchForm.venue}
                      onChange={(e) =>
                        setMatchForm((p) => ({ ...p, venue: e.target.value }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Mandante</label>
                    <select
                      value={matchForm.homeTeamId}
                      onChange={(e) =>
                        setMatchForm((p) => ({
                          ...p,
                          homeTeamId: e.target.value,
                        }))
                      }
                      className={inputClass}
                    >
                      <option value="">Selecione...</option>
                      {db.teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Visitante</label>
                    <select
                      value={matchForm.awayTeamId}
                      onChange={(e) =>
                        setMatchForm((p) => ({
                          ...p,
                          awayTeamId: e.target.value,
                        }))
                      }
                      className={inputClass}
                    >
                      <option value="">Selecione...</option>
                      {db.teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Status da partida</label>
                    <select
                      value={matchForm.status}
                      onChange={(e) =>
                        setMatchForm((p) => ({
                          ...p,
                          status: e.target.value as MatchStatus,
                        }))
                      }
                      className={inputClass}
                    >
                      {Object.entries(MATCH_STATUS_LABEL).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className={labelClass}>Gols Mand.</label>
                      <input
                        type="number"
                        min={0}
                        value={matchForm.homeScore}
                        onChange={(e) =>
                          setMatchForm((p) => ({
                            ...p,
                            homeScore: e.target.value,
                          }))
                        }
                        className={`${inputClass} font-mono`}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Gols Visit.</label>
                      <input
                        type="number"
                        min={0}
                        value={matchForm.awayScore}
                        onChange={(e) =>
                          setMatchForm((p) => ({
                            ...p,
                            awayScore: e.target.value,
                          }))
                        }
                        className={`${inputClass} font-mono`}
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{editingMatchId ? 'Salvar partida' : 'Adicionar partida'}</span>
                </button>
              </form>

              <div className="space-y-3">
                {db.matches.length === 0 ? (
                  <div className="royal-panel rounded-xl px-6 py-12 text-center text-sm text-gold-700">
                    Nenhuma partida cadastrada.
                  </div>
                ) : (
                  db.matches.map((match) => {
                    const homeName =
                      db.teams.find((t) => t.id === match.homeTeamId)?.name || '—';
                    const awayName =
                      db.teams.find((t) => t.id === match.awayTeamId)?.name || '—';
                    return (
                      <div
                        key={match.id}
                        className="royal-panel flex flex-col justify-between gap-4 rounded-xl p-5 sm:flex-row sm:items-center"
                      >
                        <div>
                          <p className="text-xs font-medium text-gold-700">
                            {MATCH_STAGE_LABEL[match.stage]} ·{' '}
                            {MATCH_STATUS_LABEL[match.status]}
                          </p>
                          <p className="mt-1 font-display text-sm font-bold text-obsidian-900">
                            {homeName}{' '}
                            <span className="mx-2 font-mono text-gold-800">
                              {match.status === 'finished'
                                ? `${match.homeScore ?? 0} – ${match.awayScore ?? 0}`
                                : 'vs'}
                            </span>{' '}
                            {awayName}
                          </p>
                          <p className="mt-0.5 text-xs text-obsidian-800">
                            {match.dateTime
                              ? new Date(match.dateTime).toLocaleString('pt-BR')
                              : 'Data a definir'}{' '}
                            · {match.venue || 'Local a definir'}
                          </p>
                        </div>

                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMatchId(match.id);
                              setMatchForm({
                                stage: match.stage,
                                groupName: match.groupName,
                                roundLabel: match.roundLabel,
                                homeTeamId: match.homeTeamId,
                                awayTeamId: match.awayTeamId,
                                homeScore:
                                  match.homeScore !== null
                                    ? String(match.homeScore)
                                    : '',
                                awayScore:
                                  match.awayScore !== null
                                    ? String(match.awayScore)
                                    : '',
                                dateTime: match.dateTime,
                                venue: match.venue,
                                status: match.status,
                                notes: match.notes,
                              });
                            }}
                            className="cursor-pointer rounded border border-gold-400 bg-white px-3 py-1.5 text-xs font-semibold text-gold-800 hover:border-gold-600"
                          >
                            Editar / Placar
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              saveMutation(
                                (prev) => ({
                                  ...prev,
                                  matches: prev.matches.filter(
                                    (m) => m.id !== match.id,
                                  ),
                                }),
                                'Partida excluída.',
                              )
                            }
                            className="cursor-pointer rounded border border-ivory-300 bg-white px-2.5 py-1.5 text-gold-700 hover:border-gold-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {activeTab === 'awards' && (
            <div className="space-y-5">
              <p className="text-xs text-obsidian-800">
                Edite os títulos, descrições/valores oficiais e vencedores de cada
                categoria. Campos em branco aparecem publicamente como &ldquo;a
                definir&rdquo;.
              </p>
              {db.awards.map((award: AwardItem) => {
                const draft = awardDrafts[award.id] ?? {
                  title: award.title,
                  prizeDescription: award.prizeDescription,
                  recipientLabel: award.recipientLabel,
                };
                const isDirty =
                  draft.title !== award.title ||
                  draft.prizeDescription !== award.prizeDescription ||
                  draft.recipientLabel !== award.recipientLabel;
                const justSaved = savedAwardId === award.id;

                return (
                  <form
                    key={award.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSaveAward(award);
                    }}
                    className="royal-panel rounded-xl p-6 space-y-4"
                  >
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                      <div>
                        <label
                          htmlFor={`award-title-${award.id}`}
                          className={labelClass}
                        >
                          Categoria
                        </label>
                        <input
                          id={`award-title-${award.id}`}
                          type="text"
                          value={draft.title}
                          onChange={(e) =>
                            setAwardDrafts((prev) => ({
                              ...prev,
                              [award.id]: {
                                ...draft,
                                title: e.target.value,
                              },
                            }))
                          }
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`award-prize-${award.id}`}
                          className={labelClass}
                        >
                          Descrição / Premiação oficial
                        </label>
                        <input
                          id={`award-prize-${award.id}`}
                          type="text"
                          placeholder="Ex.: Troféu oficial + medalhas..."
                          value={draft.prizeDescription}
                          onChange={(e) =>
                            setAwardDrafts((prev) => ({
                              ...prev,
                              [award.id]: {
                                ...draft,
                                prizeDescription: e.target.value,
                              },
                            }))
                          }
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`award-recipient-${award.id}`}
                          className={labelClass}
                        >
                          Vencedor (opcional)
                        </label>
                        <input
                          id={`award-recipient-${award.id}`}
                          type="text"
                          placeholder="Nome da equipe ou atleta"
                          value={draft.recipientLabel}
                          onChange={(e) =>
                            setAwardDrafts((prev) => ({
                              ...prev,
                              [award.id]: {
                                ...draft,
                                recipientLabel: e.target.value,
                              },
                            }))
                          }
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-gold-300/50 pt-3">
                      {isDirty && (
                        <span className="text-[11px] font-medium text-gold-700">
                          Alterações pendentes
                        </span>
                      )}
                      <button
                        type="submit"
                        className="gold-metallic-btn inline-flex cursor-pointer items-center gap-1.5 rounded-md px-4 py-2 text-xs font-bold"
                      >
                        {justSaved ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Salvo</span>
                          </>
                        ) : (
                          <>
                            <Save className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Salvar</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                );
              })}
            </div>
          )}

          {activeTab === 'notices' && (
            <div className="space-y-8">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!noticeForm.title.trim() || !noticeForm.body.trim()) return;
                  const newNotice: OfficialNotice = {
                    id: generateId('notice'),
                    title: noticeForm.title.trim(),
                    body: noticeForm.body.trim(),
                    publishedAt: new Date().toISOString(),
                    pinned: noticeForm.pinned,
                  };
                  saveMutation(
                    (prev) => ({
                      ...prev,
                      notices: [newNotice, ...prev.notices],
                    }),
                    'Aviso oficial publicado na página inicial.',
                  );
                  setNoticeForm({ title: '', body: '', pinned: false });
                }}
                className="royal-panel rounded-xl p-6 space-y-4"
              >
                <h2 className="font-display text-base font-bold text-obsidian-900">
                  Publicar aviso oficial
                </h2>
                <div>
                  <label className={labelClass}>Título</label>
                  <input
                    type="text"
                    required
                    value={noticeForm.title}
                    onChange={(e) =>
                      setNoticeForm((p) => ({ ...p, title: e.target.value }))
                    }
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Mensagem</label>
                  <textarea
                    rows={3}
                    required
                    value={noticeForm.body}
                    onChange={(e) =>
                      setNoticeForm((p) => ({ ...p, body: e.target.value }))
                    }
                    className={inputClass}
                  />
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-obsidian-800">
                  <input
                    type="checkbox"
                    checked={noticeForm.pinned}
                    onChange={(e) =>
                      setNoticeForm((p) => ({ ...p, pinned: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#B3891C]"
                  />
                  <span>Fixar no topo da página inicial</span>
                </label>
                <div>
                  <button
                    type="submit"
                    className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold"
                  >
                    <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Publicar aviso</span>
                  </button>
                </div>
              </form>

              <div className="space-y-3">
                {db.notices.length === 0 ? (
                  <p className="royal-panel rounded-xl px-6 py-12 text-center text-sm text-gold-700">
                    Nenhum aviso publicado até o momento.
                  </p>
                ) : (
                  db.notices.map((notice) => (
                    <div
                      key={notice.id}
                      className="royal-panel flex flex-col justify-between gap-4 rounded-xl p-5 sm:flex-row sm:items-start"
                    >
                      <div>
                        <p className="text-xs text-gold-700">
                          {new Date(notice.publishedAt).toLocaleString('pt-BR')}
                          {notice.pinned ? ' · Fixado' : ''}
                        </p>
                        <h3 className="mt-1 font-display text-sm font-bold text-obsidian-900">
                          {notice.title}
                        </h3>
                        <p className="mt-1 text-xs text-obsidian-800">
                          {notice.body}
                        </p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            saveMutation(
                              (prev) => ({
                                ...prev,
                                notices: prev.notices.map((n) =>
                                  n.id === notice.id
                                    ? { ...n, pinned: !n.pinned }
                                    : n,
                                ),
                              }),
                              notice.pinned ? 'Aviso desafixado.' : 'Aviso fixado.',
                            )
                          }
                          className="cursor-pointer rounded border border-gold-300 bg-white px-2.5 py-1.5 text-gold-800 hover:border-gold-600"
                        >
                          <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            saveMutation(
                              (prev) => ({
                                ...prev,
                                notices: prev.notices.filter(
                                  (n) => n.id !== notice.id,
                                ),
                              }),
                              'Aviso excluído.',
                            )
                          }
                          className="cursor-pointer rounded border border-ivory-300 bg-white px-2.5 py-1.5 text-gold-700 hover:border-gold-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="space-y-8">
              <form
                onSubmit={handleSavePaymentConfig}
                className="royal-panel rounded-xl p-6 space-y-5"
              >
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-5 w-5 text-gold-700" aria-hidden="true" />
                    <h2 className="font-display text-base font-bold text-obsidian-900">
                      Recebimento de inscrições via Pix (Conta CNPJ)
                    </h2>
                  </div>
                  {paymentForm.updatedAt && (
                    <span className="text-[11px] text-gold-700">
                      Atualizado por {paymentForm.updatedBy || 'organização'}
                    </span>
                  )}
                </div>

                <p className="text-xs leading-relaxed text-obsidian-800">
                  Cadastre o CNPJ oficial vinculado à chave Pix da Royal Cup POA.
                  O site gera automaticamente um QR Code oficial e o código Pix
                  Copia e Cola com o valor definido abaixo para cair diretamente
                  na conta PJ da organização.
                </p>

                {paymentForm.envManaged && (
                  <p className="rounded-md border border-gold-500 bg-ivory-100 px-3.5 py-2.5 text-xs font-medium text-obsidian-950">
                    A chave CNPJ está definida pelas variáveis de ambiente
                    (Settings → Secrets). Para alterar a chave, atualize{' '}
                    <code className="font-mono">PIX_CNPJ_KEY</code> nas
                    configurações do ambiente.
                  </p>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <label htmlFor="pay-cnpj" className={labelClass}>
                      CNPJ oficial (chave Pix)
                    </label>
                    <input
                      id="pay-cnpj"
                      type="text"
                      placeholder="00.000.000/0000-00"
                      value={paymentForm.cnpjKey}
                      onChange={(e) =>
                        setPaymentForm((p) => ({
                          ...p,
                          cnpjKey: formatCnpj(e.target.value),
                        }))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-merchant" className={labelClass}>
                      Razão Social / Titular da conta PJ
                    </label>
                    <input
                      id="pay-merchant"
                      type="text"
                      placeholder="Ex.: Royal Cup POA Eventos Ltda"
                      value={paymentForm.merchantName}
                      onChange={(e) =>
                        setPaymentForm((p) => ({
                          ...p,
                          merchantName: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-fee" className={labelClass}>
                      Valor por atleta (R$)
                    </label>
                    <input
                      id="pay-fee"
                      type="text"
                      inputMode="decimal"
                      placeholder="40,00"
                      value={paymentForm.feeReais}
                      onChange={(e) =>
                        setPaymentForm((p) => ({
                          ...p,
                          feeReais: e.target.value,
                        }))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-bank" className={labelClass}>
                      Banco / Instituição
                    </label>
                    <input
                      id="pay-bank"
                      type="text"
                      placeholder="Nubank PJ"
                      value={paymentForm.bankName}
                      onChange={(e) =>
                        setPaymentForm((p) => ({
                          ...p,
                          bankName: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-city" className={labelClass}>
                      Cidade da conta
                    </label>
                    <input
                      id="pay-city"
                      type="text"
                      placeholder="Porto Alegre"
                      value={paymentForm.merchantCity}
                      onChange={(e) =>
                        setPaymentForm((p) => ({
                          ...p,
                          merchantCity: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-checkout" className={labelClass}>
                      URL HTTPS do gateway (cartão de débito)
                    </label>
                    <input
                      id="pay-checkout"
                      type="url"
                      placeholder="https://... (opcional para futuro gateway)"
                      value={paymentForm.checkoutUrl}
                      onChange={(e) =>
                        setPaymentForm((p) => ({
                          ...p,
                          checkoutUrl: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-obsidian-800">
                  <input
                    type="checkbox"
                    checked={paymentForm.debitCardEnabled}
                    onChange={(e) =>
                      setPaymentForm((p) => ({
                        ...p,
                        debitCardEnabled: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-[#B3891C]"
                  />
                  <span>
                    Habilitar botão de cartão de débito na rota{' '}
                    <code className="font-mono">/pagamento</code> (exige URL HTTPS acima)
                  </span>
                </label>

                <div>
                  <button
                    type="submit"
                    disabled={savingPayment}
                    className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold disabled:opacity-65"
                  >
                    <DollarSign className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {savingPayment
                        ? 'Salvando dados...'
                        : 'Salvar conta CNPJ e valor'}
                    </span>
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleSaveContact}
                className="royal-panel rounded-xl p-6 space-y-5"
              >
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="font-display text-base font-bold text-obsidian-900">
                    Contato e localização oficial
                  </h2>
                  {db.settings.contactUpdatedBy && (
                    <span className="text-[11px] text-gold-700">
                      Atualizado por {db.settings.contactUpdatedBy}
                    </span>
                  )}
                </div>

                <p className="text-xs leading-relaxed text-obsidian-800">
                  Tanto Manoella Mocelin quanto Arthur Staub podem editar e
                  salvar qualquer campo abaixo. As alterações ficam disponíveis
                  imediatamente para ambos e no site oficial.
                </p>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="cfg-whatsapp" className={labelClass}>
                      WhatsApp (com DDD)
                    </label>
                    <input
                      id="cfg-whatsapp"
                      type="text"
                      placeholder="Ex.: (51) 99999-9999"
                      value={contactDraft.whatsappNumber}
                      onChange={(e) =>
                        setContactDraft((p) => ({
                          ...p,
                          whatsappNumber: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-instagram" className={labelClass}>
                      Instagram (@usuario ou URL)
                    </label>
                    <input
                      id="cfg-instagram"
                      type="text"
                      placeholder="Ex.: @royalcuppoa"
                      value={contactDraft.instagramHandle}
                      onChange={(e) =>
                        setContactDraft((p) => ({
                          ...p,
                          instagramHandle: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-email" className={labelClass}>
                      E-mail oficial
                    </label>
                    <input
                      id="cfg-email"
                      type="email"
                      placeholder="contato@..."
                      value={contactDraft.contactEmail}
                      onChange={(e) =>
                        setContactDraft((p) => ({
                          ...p,
                          contactEmail: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-venue" className={labelClass}>
                      Arena / Local em Porto Alegre
                    </label>
                    <input
                      id="cfg-venue"
                      type="text"
                      placeholder="Ex.: Complexo Esportivo..."
                      value={contactDraft.locationVenue}
                      onChange={(e) =>
                        setContactDraft((p) => ({
                          ...p,
                          locationVenue: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-gold-300/50 pt-4">
                  {(contactDraft.whatsappNumber !== db.settings.whatsappNumber ||
                    contactDraft.instagramHandle !== db.settings.instagramHandle ||
                    contactDraft.contactEmail !== db.settings.contactEmail ||
                    contactDraft.locationVenue !== db.settings.locationVenue) && (
                    <span className="text-[11px] font-medium text-gold-700">
                      Alterações pendentes
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={savingContact}
                    className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold disabled:opacity-65"
                  >
                    {savedContactFlash ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Salvo</span>
                      </>
                    ) : (
                      <>
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {savingContact
                            ? 'Salvando...'
                            : 'Salvar contato e localização'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              <div className="royal-panel rounded-xl p-6 space-y-5">
                <form onSubmit={handleSaveRegulation} className="space-y-5">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <h2 className="font-display text-base font-bold text-obsidian-900">
                      Regulamento oficial e PDF para download
                    </h2>
                    {db.settings.regulationUpdatedBy && (
                      <span className="text-[11px] text-gold-700">
                        Atualizado por {db.settings.regulationUpdatedBy}
                      </span>
                    )}
                  </div>

                  <div>
                    <label htmlFor="cfg-reg-title" className={labelClass}>
                      Título do regulamento / contrato
                    </label>
                    <input
                      id="cfg-reg-title"
                      type="text"
                      value={regulationDraft.regulationTitle}
                      onChange={(e) =>
                        setRegulationDraft((p) => ({
                          ...p,
                          regulationTitle: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="cfg-reg-summary" className={labelClass}>
                      Resumo do regulamento
                    </label>
                    <textarea
                      id="cfg-reg-summary"
                      rows={3}
                      value={regulationDraft.regulationSummary}
                      onChange={(e) =>
                        setRegulationDraft((p) => ({
                          ...p,
                          regulationSummary: e.target.value,
                        }))
                      }
                      className={inputClass}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="cfg-reg-pdf-url" className={labelClass}>
                        Link HTTPS para PDF externo (opcional)
                      </label>
                      <input
                        id="cfg-reg-pdf-url"
                        type="url"
                        placeholder="https://.../regulamento.pdf"
                        value={regulationDraft.regulationPdfUrl}
                        onChange={(e) =>
                          setRegulationDraft((p) => ({
                            ...p,
                            regulationPdfUrl: e.target.value,
                          }))
                        }
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-reg-pdf-file" className={labelClass}>
                        Ou anexar arquivo PDF (até 2 MB)
                      </label>
                      <input
                        id="cfg-reg-pdf-file"
                        type="file"
                        accept="application/pdf"
                        onChange={handlePdfFileUpload}
                        className="block w-full rounded-md border border-gold-300 bg-white px-3 py-2 text-xs text-obsidian-800 file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-gold-400 file:px-3 file:py-1 file:text-xs file:font-bold file:text-obsidian-950"
                      />
                    </div>
                  </div>

                  {db.settings.regulationPdfDataUrl && (
                    <div className="flex items-center justify-between rounded-md border border-gold-300 bg-ivory-100 px-4 py-2.5 text-xs">
                      <span className="font-medium text-obsidian-900">
                        PDF anexado: {db.settings.regulationPdfName}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveAttachedPdf()}
                        className="cursor-pointer font-semibold text-gold-700 hover:text-obsidian-950"
                      >
                        Remover
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-3 border-t border-gold-300/50 pt-4">
                    {(regulationDraft.regulationTitle !== db.settings.regulationTitle ||
                      regulationDraft.regulationSummary !== db.settings.regulationSummary ||
                      regulationDraft.regulationPdfUrl !== db.settings.regulationPdfUrl) && (
                      <span className="text-[11px] font-medium text-gold-700">
                        Alterações pendentes
                      </span>
                    )}
                    <button
                      type="submit"
                      disabled={savingRegulation}
                      className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold disabled:opacity-65"
                    >
                      {savedRegulationFlash ? (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Salvo</span>
                        </>
                      ) : (
                        <>
                          <Save className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {savingRegulation
                              ? 'Salvando...'
                              : 'Salvar regulamento e PDF'}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </form>

                <div className="border-t border-gold-300/60 pt-5 space-y-4">
                  <h3 className="font-display text-sm font-bold text-obsidian-900">
                    Adicionar capítulo / artigo ao regulamento
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      placeholder="Título do artigo"
                      value={articleForm.title}
                      onChange={(e) =>
                        setArticleForm((p) => ({ ...p, title: e.target.value }))
                      }
                      className={inputClass}
                    />
                    <input
                      type="text"
                      placeholder="Conteúdo detalhado"
                      value={articleForm.content}
                      onChange={(e) =>
                        setArticleForm((p) => ({ ...p, content: e.target.value }))
                      }
                      className={`${inputClass} sm:col-span-2`}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleAddArticle()}
                    className="gold-outline-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Adicionar e salvar artigo</span>
                  </button>

                  {db.settings.regulationArticles.length > 0 && (
                    <div className="mt-4 space-y-3">
                      {db.settings.regulationArticles.map((art) => {
                        const draft = articleDrafts[art.id] ?? {
                          title: art.title,
                          content: art.content,
                        };
                        const isDirty =
                          draft.title !== art.title ||
                          draft.content !== art.content;
                        const justSaved = savedArticleId === art.id;

                        return (
                          <div
                            key={art.id}
                            className="rounded-lg border border-gold-300/80 bg-ivory-100/70 p-4 space-y-3"
                          >
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                              <input
                                type="text"
                                aria-label="Título do artigo"
                                value={draft.title}
                                onChange={(e) =>
                                  setArticleDrafts((prev) => ({
                                    ...prev,
                                    [art.id]: {
                                      ...draft,
                                      title: e.target.value,
                                    },
                                  }))
                                }
                                className={inputClass}
                              />
                              <input
                                type="text"
                                aria-label="Conteúdo do artigo"
                                value={draft.content}
                                onChange={(e) =>
                                  setArticleDrafts((prev) => ({
                                    ...prev,
                                    [art.id]: {
                                      ...draft,
                                      content: e.target.value,
                                    },
                                  }))
                                }
                                className={`${inputClass} sm:col-span-2`}
                              />
                            </div>
                            <div className="flex flex-wrap items-center justify-end gap-2.5">
                              {isDirty && (
                                <span className="text-[11px] font-medium text-gold-700">
                                  Alterações pendentes
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleSaveArticle(art.id)}
                                className="gold-metallic-btn inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-bold"
                              >
                                {justSaved ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Salvo</span>
                                  </>
                                ) : (
                                  <>
                                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Salvar</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRemoveArticle(art.id)}
                                className="cursor-pointer rounded-md border border-gold-300 bg-white px-3 py-1.5 text-xs font-semibold text-gold-800 hover:border-gold-600 hover:text-obsidian-950"
                              >
                                Remover
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="royal-panel rounded-xl p-6 space-y-4">
                <h2 className="font-display text-base font-bold text-obsidian-900">
                  Alterar minha senha ({organizerName})
                </h2>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="flex-1 max-w-sm">
                    <label htmlFor="new-admin-pw" className={labelClass}>
                      Nova senha (mínimo 6 caracteres)
                    </label>
                    <input
                      id="new-admin-pw"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleChangePassword}
                    className="gold-outline-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-5 py-2.5 text-xs font-semibold"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Atualizar senha</span>
                  </button>
                </div>
              </div>
            </div>
          )}
          {activeTab === 'notifications' && sessionToken && (
            <AdminNotificationsTab
              sessionToken={sessionToken}
              onToast={showToast}
              onChampionshipStarted={(newEditionName) => {
                onUpdateDb((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    editionLabel: newEditionName || prev.settings.editionLabel,
                  },
                  registrations: [],
                }));
              }}
            />
          )}
        </div>

        {paymentActionModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              paymentActionModal.action === 'confirm'
                ? 'Confirmar aprovação do pagamento Pix'
                : 'Confirmar marcação de pagamento não localizado'
            }
            className="fixed inset-0 z-[70] flex items-center justify-center bg-obsidian-950/75 p-4"
          >
            <div className="w-full max-w-lg overflow-hidden rounded-xl border border-gold-400/70 bg-white shadow-2xl">
              <div className="flex items-center justify-between gap-3 border-b border-gold-300 bg-ivory-100 px-5 py-4">
                <div className="flex items-center gap-2">
                  {paymentActionModal.action === 'confirm' ? (
                    <CheckCircle2
                      className="h-5 w-5 text-emerald-600"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertCircle
                      className="h-5 w-5 text-red-600"
                      aria-hidden="true"
                    />
                  )}
                  <h3 className="font-display text-sm font-bold text-obsidian-950 uppercase">
                    {paymentActionModal.action === 'confirm'
                      ? 'Confirmar pagamento Pix'
                      : 'Confirmar pagamento não localizado'}
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={busyPaymentId === paymentActionModal.item.id}
                  onClick={() => setPaymentActionModal(null)}
                  aria-label="Fechar confirmação"
                  className="cursor-pointer rounded-md border border-gold-300 p-1.5 text-obsidian-900 hover:bg-ivory-200 disabled:opacity-50"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-4 p-5">
                <p className="text-xs leading-relaxed text-obsidian-800">
                  {paymentActionModal.action === 'confirm'
                    ? `Tem certeza que deseja confirmar o pagamento de ${paymentActionModal.item.fullName}? A inscrição será imediatamente aprovada no banco de dados com o registro de ${organizerName} e o atleta será redirecionado para a tela oficial de confirmação.`
                    : `Tem certeza que deseja marcar o pagamento de ${paymentActionModal.item.fullName} como "PAGAMENTO NÃO LOCALIZADO"? O atleta verá a orientação para reenviar o comprovante ou falar com a organização.`}
                </p>

                <dl className="grid grid-cols-2 gap-3 rounded-lg border border-gold-300/60 bg-ivory-100/70 p-3.5 text-xs">
                  <div>
                    <dt className="text-[10px] font-bold text-gold-800 uppercase">
                      Atleta
                    </dt>
                    <dd className="mt-0.5 font-bold text-obsidian-950">
                      {paymentActionModal.item.fullName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold text-gold-800 uppercase">
                      Equipe · Camisa
                    </dt>
                    <dd className="mt-0.5 font-semibold text-obsidian-950">
                      {paymentActionModal.item.teamName} · #
                      {paymentActionModal.item.jerseyNumber}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold text-gold-800 uppercase">
                      Valor · Inscrição
                    </dt>
                    <dd className="mt-0.5 font-mono font-bold text-obsidian-950">
                      {formatBRL(
                        paymentActionModal.item.paymentAmountCents ?? 4000,
                      )}{' '}
                      ·{' '}
                      {paymentActionModal.item.paymentRef ||
                        paymentActionModal.item.id}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold text-gold-800 uppercase">
                      Titular · Banco
                    </dt>
                    <dd className="mt-0.5 font-semibold text-obsidian-950">
                      {paymentActionModal.item.paymentPayerName ||
                        'Não informado'}{' '}
                      ·{' '}
                      {paymentActionModal.item.paymentPayerBank ||
                        'Não informado'}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[10px] font-bold text-gold-800 uppercase">
                      Administrador responsável
                    </dt>
                    <dd className="mt-0.5 font-semibold text-obsidian-950">
                      {organizerName}
                    </dd>
                  </div>
                </dl>

                {paymentActionModal.action === 'confirm' ? (
                  <div>
                    <label
                      htmlFor="modal-confirm-txid"
                      className="mb-1 block text-[11px] font-bold text-obsidian-900 uppercase"
                    >
                      ID da transação / EndToEnd ID (opcional)
                    </label>
                    <input
                      id="modal-confirm-txid"
                      type="text"
                      maxLength={64}
                      value={txIdDrafts[paymentActionModal.item.id] ?? ''}
                      onChange={(e) =>
                        setTxIdDrafts((prev) => ({
                          ...prev,
                          [paymentActionModal.item.id]: e.target.value,
                        }))
                      }
                      placeholder="Ex.: E182361202026..."
                      className="w-full rounded-md border border-gold-300 bg-white px-3 py-2 font-mono text-xs text-obsidian-900 focus:border-gold-600 focus:outline-none"
                    />
                  </div>
                ) : (
                  <div>
                    <label
                      htmlFor="modal-reject-reason"
                      className="mb-1 block text-[11px] font-bold text-obsidian-900 uppercase"
                    >
                      Observação para o registro interno (opcional)
                    </label>
                    <input
                      id="modal-reject-reason"
                      type="text"
                      maxLength={160}
                      value={rejectReasonDraft}
                      onChange={(e) => setRejectReasonDraft(e.target.value)}
                      placeholder="Ex.: valor não identificado no extrato Nubank PJ"
                      className="w-full rounded-md border border-red-300 bg-white px-3 py-2 text-xs text-obsidian-900 focus:border-red-500 focus:outline-none"
                    />
                  </div>
                )}

                <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    disabled={busyPaymentId === paymentActionModal.item.id}
                    onClick={() => setPaymentActionModal(null)}
                    className="inline-flex min-h-[42px] cursor-pointer items-center justify-center rounded-md border border-gold-300 bg-white px-4 py-2 text-xs font-bold text-obsidian-900 hover:bg-ivory-100 disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  {paymentActionModal.action === 'confirm' ? (
                    <button
                      type="button"
                      disabled={busyPaymentId === paymentActionModal.item.id}
                      onClick={() =>
                        void handleConfirmPayment(paymentActionModal.item)
                      }
                      className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-5 py-2 text-xs font-bold text-white uppercase hover:bg-emerald-700 disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {busyPaymentId === paymentActionModal.item.id
                          ? 'CONFIRMANDO...'
                          : 'CONFIRMAR PAGAMENTO'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyPaymentId === paymentActionModal.item.id}
                      onClick={() =>
                        void handleRejectPayment(paymentActionModal.item)
                      }
                      className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-md bg-red-600 px-5 py-2 text-xs font-bold text-white uppercase hover:bg-red-700 disabled:opacity-60"
                    >
                      <AlertCircle className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {busyPaymentId === paymentActionModal.item.id
                          ? 'REGISTRANDO...'
                          : 'CONFIRMAR NÃO LOCALIZADO'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
