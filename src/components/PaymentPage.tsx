import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileCheck2,
  Link2,
  Lock,
  MessageCircle,
  Paperclip,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  PaymentCheckoutSession,
  PaymentStatus,
  PublicPaymentConfig,
  QrSvgData,
  RegistrationStatus,
} from '../types';
import {
  buildPrivateTrackingUrl,
  buildWhatsAppUrl,
  formatBRL,
  formatCpf,
  isValidCpf,
  onlyDigits,
  PAYMENT_STATUS_LABEL,
  PUBLIC_PIX_DEFAULTS,
  validatePixBrCode,
} from '../lib/payment';
import { isSafeHttpUrl } from '../lib/validation';
import { apiUrl } from '../lib/api';
import { RoyalLogo } from './RoyalLogo';

interface PaymentStatusMeta {
  registrationStatus?: RegistrationStatus;
  paymentConfirmedAt?: string | null;
  paymentTransactionId?: string | null;
  paymentNotifiedAt?: string | null;
  paymentRejectedAt?: string | null;
  paymentRejectionReason?: string | null;
  hasReceipt?: boolean;
  paymentReceiptOriginalName?: string | null;
  paymentRecoveryRequested?: boolean;
  paymentRecoveryRequestedAt?: string | null;
  bankIntegrationConfigured?: boolean;
}

interface ReceiptUploadPayload {
  name: string;
  type: string;
  sizeBytes: number;
  dataUrl: string;
}

const ALLOWED_RECEIPT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024; // 4 MB

interface PaymentPageProps {
  open: boolean;
  session: PaymentCheckoutSession | null;
  publicConfig: PublicPaymentConfig | null;
  organizationWhatsapp?: string;
  privateLinkMode?: boolean;
  privateLinkLoading?: boolean;
  privateLinkError?: string;
  privateLinkCanRetry?: boolean;
  suppressAutoRedirect?: boolean;
  onRetryPrivateLink?: () => void;
  onExitPrivateLinkMode?: () => void;
  onSessionChange: (next: PaymentCheckoutSession | null) => void;
  onStatusUpdated: (
    registrationId: string,
    nextStatus: PaymentStatus,
    meta?: PaymentStatusMeta,
  ) => void;
  onOpenConfirmation: (session: PaymentCheckoutSession) => void;
  onBackToSite: () => void;
  onGoToRegistration: () => void;
}

const QR_REFRESH_SECONDS = 300; // 5 minutes
const STATUS_POLL_INTERVAL_MS = 10000; // 10 seconds
const APPROVAL_REDIRECT_DELAY_MS = 2000; // 2 seconds

function formatDateTimeBR(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = String(Math.floor(safe / 60)).padStart(2, '0');
  const secs = String(safe % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function PaymentPage({
  open,
  session,
  publicConfig,
  organizationWhatsapp = '',
  privateLinkMode = false,
  privateLinkLoading = false,
  privateLinkError = '',
  privateLinkCanRetry = false,
  suppressAutoRedirect = false,
  onRetryPrivateLink,
  onExitPrivateLinkMode,
  onSessionChange,
  onStatusUpdated,
  onOpenConfirmation,
  onBackToSite,
  onGoToRegistration,
}: PaymentPageProps) {
  const [serverQrMeta, setServerQrMeta] = useState<{
    pixConfigured: boolean;
    pixMode: 'static' | 'dynamic';
    pixPayload: string;
    qrSvg: QrSvgData | null;
    qrDataUrl: string;
    txId: string;
    amountCents?: number;
    cnpjFormatted?: string;
    merchantName?: string;
    merchantCity?: string;
    bankName?: string;
  } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(QR_REFRESH_SECONDS);
  const [refreshingQr, setRefreshingQr] = useState(false);
  const [qrUpdatedMsg, setQrUpdatedMsg] = useState('');
  const [qrError, setQrError] = useState(false);
  const [qrImgFailed, setQrImgFailed] = useState(false);
  const [qrPngVersion, setQrPngVersion] = useState(0);

  const [copied, setCopied] = useState<'pix' | 'cnpj' | 'link' | null>(null);
  const [payerName, setPayerName] = useState('');
  const [payerCpf, setPayerCpf] = useState('');
  const [payerBank, setPayerBank] = useState('');
  const [notifying, setNotifying] = useState(false);
  const [notifyError, setNotifyError] = useState('');
  const [notifyReceiptFile, setNotifyReceiptFile] =
    useState<ReceiptUploadPayload | null>(null);
  const notifyFileInputRef = useRef<HTMLInputElement | null>(null);

  const [trackingDetailsOpen, setTrackingDetailsOpen] = useState(() =>
    Boolean(privateLinkMode),
  );
  const [manualChecking, setManualChecking] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState('');
  const [manualCheckError, setManualCheckError] = useState('');
  const [redirectingToConfirmation, setRedirectingToConfirmation] =
    useState(false);

  // Resubmission / Recovery form (mandatory fields + mandatory receipt)
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryPayerName, setRecoveryPayerName] = useState('');
  const [recoveryPayerBank, setRecoveryPayerBank] = useState('');
  const [recoveryEndToEndId, setRecoveryEndToEndId] = useState('');
  const [recoveryNote, setRecoveryNote] = useState('');
  const [recoveryReceiptFile, setRecoveryReceiptFile] =
    useState<ReceiptUploadPayload | null>(null);
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const recoveryFileInputRef = useRef<HTMLInputElement | null>(null);

  const [lookupRef, setLookupRef] = useState('');
  const [lookupName, setLookupName] = useState('');
  const [lookupTeam, setLookupTeam] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState('');

  const amountCents =
    session?.amountCents ??
    serverQrMeta?.amountCents ??
    publicConfig?.feeCents ??
    PUBLIC_PIX_DEFAULTS.feeCents;

  const activeSource =
    serverQrMeta?.pixConfigured &&
    serverQrMeta.pixPayload &&
    validatePixBrCode(serverQrMeta.pixPayload)
      ? {
          pixPayload: serverQrMeta.pixPayload,
          qrSvg: serverQrMeta.qrSvg ?? null,
          qrDataUrl: serverQrMeta.qrDataUrl || '',
          pixMode: serverQrMeta.pixMode,
          txId: serverQrMeta.txId || '',
        }
      : session?.pixConfigured &&
          session.pixPayload &&
          validatePixBrCode(session.pixPayload)
        ? {
            pixPayload: session.pixPayload,
            qrSvg: session.qrSvg ?? null,
            qrDataUrl: session.qrDataUrl || '',
            pixMode: session.pixMode || 'static',
            txId: session.refCode || '',
          }
        : publicConfig?.pixConfigured &&
            publicConfig.pixPayload &&
            validatePixBrCode(publicConfig.pixPayload)
          ? {
              pixPayload: publicConfig.pixPayload,
              qrSvg: publicConfig.qrSvg ?? null,
              qrDataUrl: publicConfig.qrDataUrl || '',
              pixMode: publicConfig.pixMode || 'static',
              txId: PUBLIC_PIX_DEFAULTS.txId,
            }
          : validatePixBrCode(PUBLIC_PIX_DEFAULTS.pixPayload)
            ? {
                pixPayload: PUBLIC_PIX_DEFAULTS.pixPayload,
                qrSvg: PUBLIC_PIX_DEFAULTS.qrSvg,
                qrDataUrl: '',
                pixMode: PUBLIC_PIX_DEFAULTS.pixMode,
                txId: PUBLIC_PIX_DEFAULTS.txId,
              }
            : {
                pixPayload: '',
                qrSvg: null,
                qrDataUrl: '',
                pixMode: 'static' as const,
                txId: '',
              };

  const pixPayload = activeSource.pixPayload;
  const pixMode: 'static' | 'dynamic' = activeSource.pixMode;
  const isDynamicPix = pixMode === 'dynamic';
  const activeQrSvg =
    activeSource.qrSvg &&
    activeSource.qrSvg.size > 0 &&
    activeSource.qrSvg.path
      ? activeSource.qrSvg
      : null;
  const activeQrDataUrl = activeSource.qrDataUrl;
  const dynamicTxId = isDynamicPix ? activeSource.txId : '';
  const pixConfigured = Boolean(pixPayload);

  const qrPngUrl = (() => {
    const params = new URLSearchParams();
    if (session?.refCode) params.set('ref', session.refCode);
    if (qrPngVersion > 0) params.set('v', String(qrPngVersion));
    const qs = params.toString();
    return apiUrl(`/api/payment/qrcode.png${qs ? `?${qs}` : ''}`);
  })();

  const cnpjFormatted =
    session?.cnpjFormatted ||
    serverQrMeta?.cnpjFormatted ||
    publicConfig?.cnpjFormatted ||
    PUBLIC_PIX_DEFAULTS.cnpjFormatted;
  const merchantName =
    session?.merchantName ||
    serverQrMeta?.merchantName ||
    publicConfig?.merchantName ||
    PUBLIC_PIX_DEFAULTS.merchantName;
  const bankName =
    session?.bankName ||
    serverQrMeta?.bankName ||
    publicConfig?.bankName ||
    PUBLIC_PIX_DEFAULTS.bankName;
  const merchantCity =
    session?.merchantCity ||
    serverQrMeta?.merchantCity ||
    publicConfig?.merchantCity ||
    PUBLIC_PIX_DEFAULTS.merchantCity;
  const checkoutUrl = session?.checkoutUrl || publicConfig?.checkoutUrl || '';
  const safeCheckoutUrl = isSafeHttpUrl(checkoutUrl) ? checkoutUrl : '';
  const debitCardEnabled = Boolean(
    (session?.debitCardEnabled ?? publicConfig?.debitCardEnabled) &&
      safeCheckoutUrl,
  );
  const paymentStatus: PaymentStatus =
    session?.paymentStatus ?? 'awaiting_payment';

  const privateTrackingUrl =
    session?.registrationId && session?.paymentToken
      ? buildPrivateTrackingUrl(session.registrationId, session.paymentToken)
      : '';

  const orgWhatsAppUrl = session
    ? buildWhatsAppUrl(
        organizationWhatsapp,
        `Olá! Sou ${session.athleteName}, da equipe ${session.teamName} (inscrição ${session.refCode}), na Royal Cup POA. Meu pagamento Pix de ${formatBRL(amountCents)} apareceu como não localizado e gostaria de falar com a equipe para conferência.`,
      )
    : '';

  // Strict client-side readiness for mandatory receipt form
  const isNotifyFormReady =
    payerName.trim().length >= 3 &&
    isValidCpf(payerCpf) &&
    payerBank.trim().length >= 2 &&
    Boolean(notifyReceiptFile);

  const isRecoveryFormReady =
    recoveryPayerName.trim().length >= 3 &&
    recoveryPayerBank.trim().length >= 2 &&
    Boolean(recoveryReceiptFile);

  const fetchLatestQrCode = useCallback(
    async (showNotice = false) => {
      setRefreshingQr(true);
      setQrError(false);
      try {
        const params = new URLSearchParams();
        if (session?.refCode) params.set('ref', session.refCode);
        if (showNotice) params.set('force', '1');
        const queryString = params.toString();
        const res = await fetch(
          apiUrl(`/api/payment/qrcode${queryString ? `?${queryString}` : ''}`),
          { cache: 'no-store' },
        );
        if (!res.ok) {
          if (!validatePixBrCode(PUBLIC_PIX_DEFAULTS.pixPayload)) {
            setQrError(true);
          }
          return;
        }
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) return;

        const data = (await res.json()) as {
          pixConfigured?: boolean;
          pixMode?: 'static' | 'dynamic';
          pixPayload?: string;
          qrSvg?: QrSvgData | null;
          qrDataUrl?: string;
          amountCents?: number;
          cnpjFormatted?: string;
          merchantName?: string;
          merchantCity?: string;
          bankName?: string;
          remainingSeconds?: number;
          txId?: string;
        };
        if (
          data.pixConfigured &&
          data.pixPayload &&
          validatePixBrCode(data.pixPayload)
        ) {
          const nextMode = data.pixMode === 'dynamic' ? 'dynamic' : 'static';
          setServerQrMeta({
            pixConfigured: true,
            pixMode: nextMode,
            pixPayload: data.pixPayload,
            qrSvg: data.qrSvg ?? null,
            qrDataUrl: data.qrDataUrl || '',
            txId: data.txId || '',
            amountCents: data.amountCents,
            cnpjFormatted: data.cnpjFormatted,
            merchantName: data.merchantName,
            merchantCity: data.merchantCity,
            bankName: data.bankName,
          });
          setQrImgFailed(false);
          setQrPngVersion((v) => v + 1);
          if (nextMode === 'dynamic') {
            setSecondsLeft(
              showNotice
                ? QR_REFRESH_SECONDS
                : typeof data.remainingSeconds === 'number' &&
                    data.remainingSeconds > 0
                  ? data.remainingSeconds
                  : QR_REFRESH_SECONDS,
            );
            if (showNotice) {
              setQrUpdatedMsg(
                'Novo QR Code gerado! Contagem reiniciada para 05:00.',
              );
              window.setTimeout(() => setQrUpdatedMsg(''), 3000);
            }
          }
        }
      } catch {
        if (!validatePixBrCode(PUBLIC_PIX_DEFAULTS.pixPayload)) {
          setQrError(true);
        }
      } finally {
        setRefreshingQr(false);
      }
    },
    [session?.refCode],
  );

  useEffect(() => {
    if (!open || paymentStatus !== 'awaiting_payment') return;
    void fetchLatestQrCode(false);
  }, [open, paymentStatus, fetchLatestQrCode]);

  useEffect(() => {
    if (
      !open ||
      !pixConfigured ||
      !isDynamicPix ||
      paymentStatus !== 'awaiting_payment'
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          void fetchLatestQrCode(true);
          return QR_REFRESH_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, pixConfigured, isDynamicPix, paymentStatus, fetchLatestQrCode]);

  useEffect(() => {
    setQrImgFailed(false);
  }, [pixPayload, activeQrDataUrl]);

  useEffect(() => {
    setCopied(null);
    setNotifyError('');
    setPayerName('');
    setPayerCpf('');
    setPayerBank('');
    setNotifyReceiptFile(null);
    setRecoveryError('');
    setRecoveryReceiptFile(null);
    setRecoveryEndToEndId('');
    setRecoveryNote('');
    setRecoveryPayerName('');
    setRecoveryPayerBank('');
    setRecoveryOpen(false);
    setManualCheckError('');
    setTrackingDetailsOpen(Boolean(privateLinkMode));
  }, [session?.registrationId, session?.paymentStatus, privateLinkMode]);

  // Automatic 2-second redirect to the exclusive Confirmation Page whenever payment is confirmed
  // (both on live status transition and when opening/refreshing a private link of an already approved athlete),
  // unless the athlete explicitly clicked "VER MINHA INSCRIÇÃO" from ConfirmationPage.
  useEffect(() => {
    const isApprovedPaid =
      Boolean(open && session) &&
      session?.paymentStatus === 'paid' &&
      (session?.registrationStatus === 'approved' ||
        session?.registrationStatus === undefined);

    if (!isApprovedPaid || suppressAutoRedirect || !session) {
      setRedirectingToConfirmation(false);
      return;
    }

    setRedirectingToConfirmation(true);
    const timer = window.setTimeout(() => {
      setRedirectingToConfirmation(false);
      onOpenConfirmation(session);
    }, APPROVAL_REDIRECT_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [open, session, suppressAutoRedirect, onOpenConfirmation]);

  const checkStatusOnce = useCallback(
    async (isManual = false) => {
      if (!session?.registrationId) return;
      if (isManual) {
        setManualChecking(true);
        setManualCheckError('');
      }
      try {
        const params = new URLSearchParams();
        if (session.paymentToken) {
          params.set('token', session.paymentToken);
        } else if (session.refCode) {
          params.set('ref', session.refCode);
        }
        const qs = params.toString();
        const res = await fetch(
          apiUrl(
            `/api/payments/${encodeURIComponent(session.registrationId)}/status${qs ? `?${qs}` : ''}`,
          ),
          { cache: 'no-store' },
        );
        if (!res.ok) {
          if (isManual) {
            setManualCheckError(
              'Não foi possível consultar o status agora. Nova verificação automática em 10 segundos.',
            );
          }
          return;
        }
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          paymentStatus?: PaymentStatus;
          registrationStatus?: RegistrationStatus;
          paymentNotifiedAt?: string | null;
          paymentConfirmedAt?: string | null;
          paymentTransactionId?: string | null;
          paymentRejectedAt?: string | null;
          paymentRejectionReason?: string | null;
          hasReceipt?: boolean;
          paymentReceiptOriginalName?: string | null;
          paymentRecoveryRequested?: boolean;
          paymentRecoveryRequestedAt?: string | null;
        };
        if (!data.ok || !data.paymentStatus) {
          if (isManual) {
            setManualCheckError(
              'Resposta inesperada do servidor. Tentaremos novamente em 10 segundos.',
            );
          }
          return;
        }

        setLastCheckedAt(
          new Date().toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }),
        );
        setManualCheckError('');

        const changed =
          data.paymentStatus !== session.paymentStatus ||
          (data.registrationStatus || undefined) !==
            session.registrationStatus ||
          (data.paymentConfirmedAt || undefined) !==
            session.paymentConfirmedAt ||
          (data.paymentTransactionId || undefined) !==
            session.paymentTransactionId ||
          (data.paymentRejectedAt || undefined) !==
            session.paymentRejectedAt ||
          (data.paymentRejectionReason || undefined) !==
            session.paymentRejectionReason ||
          Boolean(data.hasReceipt) !== Boolean(session.hasReceipt) ||
          Boolean(data.paymentRecoveryRequested) !==
            Boolean(session.paymentRecoveryRequested) ||
          (data.paymentRecoveryRequestedAt || undefined) !==
            session.paymentRecoveryRequestedAt;

        if (changed) {
          onStatusUpdated(session.registrationId, data.paymentStatus, {
            registrationStatus: data.registrationStatus,
            paymentNotifiedAt: data.paymentNotifiedAt ?? null,
            paymentConfirmedAt: data.paymentConfirmedAt ?? null,
            paymentTransactionId: data.paymentTransactionId ?? null,
            paymentRejectedAt: data.paymentRejectedAt ?? null,
            paymentRejectionReason: data.paymentRejectionReason ?? null,
            hasReceipt: Boolean(data.hasReceipt),
            paymentReceiptOriginalName: data.paymentReceiptOriginalName ?? null,
            paymentRecoveryRequested: Boolean(data.paymentRecoveryRequested),
            paymentRecoveryRequestedAt: data.paymentRecoveryRequestedAt ?? null,
          });
        }
      } catch {
        if (isManual) {
          setManualCheckError(
            'Erro de conexão ao verificar agora. Nova tentativa automática em 10 segundos.',
          );
        }
      } finally {
        if (isManual) setManualChecking(false);
      }
    },
    [session, onStatusUpdated],
  );

  // Automatic status polling every 10 seconds while not yet approved
  useEffect(() => {
    if (!open || !session?.registrationId || paymentStatus === 'paid') return;

    void checkStatusOnce(false);
    const interval = window.setInterval(() => {
      void checkStatusOnce(false);
    }, STATUS_POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [open, session?.registrationId, paymentStatus, checkStatusOnce]);

  if (!open) return null;

  async function handleCopy(text: string, target: 'pix' | 'cnpj' | 'link') {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(target);
      window.setTimeout(() => {
        setCopied((curr) => (curr === target ? null : curr));
      }, 2800);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        setCopied(target);
        window.setTimeout(() => {
          setCopied((curr) => (curr === target ? null : curr));
        }, 2800);
      } finally {
        document.body.removeChild(textarea);
      }
    }
  }

  async function handleLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanRef = lookupRef.trim();
    const cleanName = lookupName.trim();
    const cleanTeam = lookupTeam.trim();
    if (!cleanRef && (!cleanName || !cleanTeam)) {
      setLookupError(
        'Informe o número da inscrição ou o nome completo e a equipe cadastrada.',
      );
      return;
    }
    setLookupError('');
    setLookingUp(true);
    try {
      const response = await fetch(apiUrl('/api/payments/lookup'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          refCode: cleanRef || undefined,
          fullName: cleanName || undefined,
          teamName: cleanTeam || undefined,
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        payment?: PaymentCheckoutSession;
      };
      if (!response.ok || !data.ok || !data.payment) {
        setLookupError(
          data.error ||
            'Não foi possível localizar sua inscrição com os dados informados.',
        );
        return;
      }
      onSessionChange(data.payment);
    } catch {
      setLookupError('Erro de conexão ao consultar inscrição. Tente novamente.');
    } finally {
      setLookingUp(false);
    }
  }

  function handleReceiptFilePick(
    event: ChangeEvent<HTMLInputElement>,
    target: 'notify' | 'recovery',
  ) {
    const setErr = target === 'notify' ? setNotifyError : setRecoveryError;
    const setFile =
      target === 'notify' ? setNotifyReceiptFile : setRecoveryReceiptFile;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!ALLOWED_RECEIPT_TYPES.has(file.type)) {
      setErr('Formato inválido. Envie JPG, PNG, WEBP ou PDF.');
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      setErr('O arquivo do comprovante deve ter no máximo 4 MB.');
      return;
    }
    setErr('');
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        setErr('Não foi possível ler o arquivo selecionado.');
        return;
      }
      setFile({
        name: file.name,
        type: file.type,
        sizeBytes: file.size,
        dataUrl,
      });
    };
    reader.onerror = () => {
      setErr('Erro ao carregar o arquivo. Tente novamente.');
    };
    reader.readAsDataURL(file);
  }

  async function handleNotifyPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;

    const cleanPayer = payerName.trim();
    const cleanCpf = formatCpf(payerCpf);
    const cleanBank = payerBank.trim();

    if (cleanPayer.length < 3) {
      setNotifyError('Informe o nome completo do titular do Pix (obrigatório).');
      return;
    }
    if (!isValidCpf(cleanCpf)) {
      setNotifyError('Informe um CPF válido do titular do Pix (obrigatório).');
      return;
    }
    if (cleanBank.length < 2) {
      setNotifyError('Informe o banco utilizado para o pagamento (obrigatório).');
      return;
    }
    if (!notifyReceiptFile) {
      setNotifyError(
        'É obrigatório anexar o comprovante Pix (JPG, PNG, WEBP ou PDF de até 4 MB).',
      );
      return;
    }

    setNotifyError('');
    setNotifying(true);
    try {
      const response = await fetch(
        apiUrl(
          `/api/payments/${encodeURIComponent(session.registrationId)}/notify`,
        ),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentToken: session.paymentToken || undefined,
            refCode: session.refCode,
            fullName: session.athleteName,
            teamName: session.teamName,
            payerName: cleanPayer,
            payerCpf: cleanCpf,
            payerBank: cleanBank,
            receiptFile: {
              name: notifyReceiptFile.name,
              type: notifyReceiptFile.type,
              dataUrl: notifyReceiptFile.dataUrl,
            },
          }),
        },
      );
      const data = (await response.json()) as {
        ok?: boolean;
        paymentStatus?: PaymentStatus;
        paymentNotifiedAt?: string | null;
        paymentConfirmedAt?: string | null;
        paymentTransactionId?: string | null;
        hasReceipt?: boolean;
        paymentReceiptOriginalName?: string | null;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        setNotifyError(
          data.error || 'Não foi possível enviar o comprovante. Tente novamente.',
        );
        return;
      }
      setNotifyReceiptFile(null);
      onStatusUpdated(
        session.registrationId,
        data.paymentStatus ?? 'under_review',
        {
          paymentNotifiedAt: data.paymentNotifiedAt ?? null,
          paymentConfirmedAt: data.paymentConfirmedAt ?? null,
          paymentTransactionId: data.paymentTransactionId ?? null,
          paymentRejectedAt: null,
          paymentRejectionReason: null,
          hasReceipt: Boolean(data.hasReceipt),
          paymentReceiptOriginalName: data.paymentReceiptOriginalName ?? null,
        },
      );
    } catch {
      setNotifyError('Erro de conexão ao enviar comprovante. Tente novamente.');
    } finally {
      setNotifying(false);
    }
  }

  async function handleSubmitRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;

    const cleanPayer = recoveryPayerName.trim();
    const cleanBank = recoveryPayerBank.trim();
    const cleanEndToEnd = recoveryEndToEndId.trim();
    const cleanNote = recoveryNote.trim();

    if (cleanPayer.length < 3) {
      setRecoveryError(
        'Informe o nome completo do titular do Pix (obrigatório).',
      );
      return;
    }
    if (cleanBank.length < 2) {
      setRecoveryError(
        'Informe o banco utilizado para o pagamento (obrigatório).',
      );
      return;
    }
    if (!recoveryReceiptFile) {
      setRecoveryError(
        'É obrigatório anexar o comprovante Pix (JPG, PNG, WEBP ou PDF de até 4 MB).',
      );
      return;
    }

    setRecoveryError('');
    setRecoverySubmitting(true);
    try {
      const response = await fetch(
        apiUrl(
          `/api/payments/${encodeURIComponent(session.registrationId)}/recovery`,
        ),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentToken: session.paymentToken || undefined,
            refCode: session.refCode,
            fullName: session.athleteName,
            teamName: session.teamName,
            payerName: cleanPayer,
            payerBank: cleanBank,
            endToEndId: cleanEndToEnd || undefined,
            note: cleanNote || undefined,
            receiptFile: {
              name: recoveryReceiptFile.name,
              type: recoveryReceiptFile.type,
              dataUrl: recoveryReceiptFile.dataUrl,
            },
          }),
        },
      );
      const data = (await response.json()) as {
        ok?: boolean;
        paymentStatus?: PaymentStatus;
        paymentNotifiedAt?: string | null;
        paymentConfirmedAt?: string | null;
        paymentTransactionId?: string | null;
        hasReceipt?: boolean;
        paymentReceiptOriginalName?: string | null;
        paymentRecoveryRequested?: boolean;
        paymentRecoveryRequestedAt?: string | null;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        setRecoveryError(
          data.error ||
            'Não foi possível reenviar o comprovante. Tente novamente.',
        );
        return;
      }

      setRecoveryReceiptFile(null);
      setRecoveryEndToEndId('');
      setRecoveryNote('');
      setRecoveryPayerName('');
      setRecoveryPayerBank('');
      setRecoveryOpen(false);
      onStatusUpdated(
        session.registrationId,
        data.paymentStatus ?? 'under_review',
        {
          paymentNotifiedAt: data.paymentNotifiedAt ?? null,
          paymentConfirmedAt: data.paymentConfirmedAt ?? null,
          paymentTransactionId: data.paymentTransactionId ?? null,
          paymentRejectedAt: null,
          paymentRejectionReason: null,
          hasReceipt: Boolean(data.hasReceipt),
          paymentReceiptOriginalName: data.paymentReceiptOriginalName ?? null,
          paymentRecoveryRequested: true,
          paymentRecoveryRequestedAt: data.paymentRecoveryRequestedAt ?? null,
        },
      );
    } catch {
      setRecoveryError(
        'Erro de conexão ao reenviar comprovante. Tente novamente.',
      );
    } finally {
      setRecoverySubmitting(false);
    }
  }

  const inputClass =
    'mt-1.5 w-full rounded-md border border-gold-300 bg-ivory-100/70 px-3.5 py-2.5 text-sm text-obsidian-900 placeholder:text-gold-700/65 transition-colors focus:border-gold-600 focus:bg-white focus:outline-none';

  const statusTone =
    paymentStatus === 'paid'
      ? {
          textClass: 'text-emerald-700',
          iconClass: 'text-emerald-600',
          Icon: CheckCircle2,
        }
      : paymentStatus === 'not_found'
        ? {
            textClass: 'text-red-700',
            iconClass: 'text-red-600',
            Icon: AlertCircle,
          }
        : {
            textClass: 'text-red-700',
            iconClass: 'text-red-600',
            Icon: Clock,
          };
  const StatusIcon = statusTone.Icon;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Página permanente de pagamento Royal Cup POA"
      className="fixed inset-0 z-50 flex flex-col bg-ivory-100 text-obsidian-900"
    >
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-gold-300/75 bg-white px-4 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <RoyalLogo size="sm" />
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-bold tracking-[0.08em] text-obsidian-900 uppercase">
              Central de Pagamentos
            </h1>
            <p className="flex items-center gap-1.5 truncate text-[11px] font-medium text-gold-700">
              <Lock className="h-3 w-3 shrink-0 text-gold-600" aria-hidden="true" />
              <span>Rota permanente /pagamento · Recebimento {bankName}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onBackToSite}
          className="gold-outline-btn inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold whitespace-nowrap"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Voltar ao site</span>
        </button>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-8 sm:px-6 sm:py-10">
        <div className="mx-auto max-w-[1040px] space-y-6">
          {/* Upper Athlete Identification & Dynamic Payment Status Card (always preserved) */}
          <section className="royal-panel rounded-2xl p-6 sm:p-8">
            {session ? (
              <div className="space-y-6">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-2">
                    <p className="inline-flex items-center gap-2 text-xs font-bold tracking-[0.14em] text-gold-700 uppercase">
                      <ShieldCheck
                        className="h-4 w-4 text-gold-600"
                        aria-hidden="true"
                      />
                      <span>Identificação do atleta inscrito</span>
                    </p>
                    <h2 className="font-display text-2xl font-bold text-obsidian-950">
                      {session.athleteName}
                    </h2>
                    <p className="text-sm text-obsidian-800">
                      Equipe:{' '}
                      <strong className="font-bold text-obsidian-950">
                        {session.teamName}
                      </strong>{' '}
                      · Camisa{' '}
                      <span className="font-mono font-bold text-gold-800">
                        #{session.jerseyNumber}
                      </span>
                    </p>
                  </div>

                  <div className="shrink-0 rounded-xl border border-gold-400/75 bg-ivory-100 px-5 py-3.5 text-left sm:text-right">
                    <p className="text-[11px] font-bold tracking-[0.08em] text-gold-700 uppercase">
                      Valor individual
                    </p>
                    <p className="mt-0.5 font-mono text-3xl font-bold tabular-nums text-obsidian-950">
                      {formatBRL(amountCents)}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 border-t border-gold-300/60 pt-5 sm:grid-cols-4">
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.06em] text-gold-700 uppercase">
                      Campeonato
                    </p>
                    <p className="mt-1 truncate text-sm font-bold text-obsidian-950">
                      Royal Cup POA
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.06em] text-gold-700 uppercase">
                      Nº da inscrição
                    </p>
                    <p className="mt-1 font-mono text-sm font-bold text-gold-800">
                      {session.refCode}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.06em] text-gold-700 uppercase">
                      Banco de destino
                    </p>
                    <p className="mt-1 text-sm font-bold text-obsidian-950">
                      {bankName}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.06em] text-gold-700 uppercase">
                      Status do pagamento
                    </p>
                    <p
                      role="status"
                      aria-live="polite"
                      className={`mt-1 inline-flex items-center gap-1.5 text-sm font-bold tracking-[0.02em] ${statusTone.textClass}`}
                    >
                      <StatusIcon
                        className={`h-4 w-4 shrink-0 ${statusTone.iconClass}`}
                        aria-hidden="true"
                      />
                      <span>{PAYMENT_STATUS_LABEL[paymentStatus]}</span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gold-300/50 pt-4 text-xs text-obsidian-800">
                  <div className="flex flex-wrap items-center gap-3">
                    {privateTrackingUrl ? (
                      <button
                        type="button"
                        onClick={() => handleCopy(privateTrackingUrl, 'link')}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gold-400 bg-ivory-100 px-3 py-1.5 text-[11px] font-bold text-gold-800 transition-colors hover:border-gold-600 hover:bg-white hover:text-obsidian-950"
                      >
                        {copied === 'link' ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Link privado copiado</span>
                          </>
                        ) : (
                          <>
                            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Copiar link privado de acompanhamento</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <span>
                        Endereço permanente:{' '}
                        <strong className="font-mono text-gold-800">
                          /pagamento
                        </strong>
                      </span>
                    )}

                    {privateLinkMode && paymentStatus === 'awaiting_payment' && (
                      <button
                        type="button"
                        disabled={manualChecking}
                        onClick={() => void checkStatusOnce(true)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gold-300 bg-white px-3 py-1.5 text-[11px] font-bold text-obsidian-900 transition-colors hover:border-gold-600 hover:text-obsidian-950 disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 text-gold-700 ${manualChecking ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>
                          {manualChecking ? 'Verificando...' : 'Verificar agora'}
                        </span>
                      </button>
                    )}

                    {privateLinkMode && paymentStatus === 'awaiting_payment' && (
                      <span className="text-[11px] font-medium text-gold-800">
                        Atualização automática a cada 10s
                        {lastCheckedAt ? ` · ${lastCheckedAt}` : ''}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onSessionChange(null);
                      setLookupError('');
                    }}
                    className="cursor-pointer font-semibold text-gold-800 underline decoration-gold-400 underline-offset-4 hover:text-obsidian-950"
                  >
                    Consultar outro atleta
                  </button>
                </div>
                {privateLinkMode &&
                  paymentStatus === 'awaiting_payment' &&
                  manualCheckError && (
                    <p
                      role="alert"
                      className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
                    >
                      {manualCheckError}
                    </p>
                  )}
              </div>
            ) : privateLinkMode ? (
              <div className="py-8 text-center space-y-5">
                {privateLinkLoading ? (
                  <div role="status" className="space-y-4">
                    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-gold-400 bg-ivory-100 text-gold-700">
                      <RefreshCw
                        className="h-7 w-7 animate-spin"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-bold tracking-[0.14em] text-gold-700 uppercase">
                        Acompanhamento individual · Link privado
                      </p>
                      <h2 className="font-display text-2xl font-bold text-obsidian-950">
                        Carregando sua inscrição...
                      </h2>
                      <p className="mx-auto max-w-md text-sm text-obsidian-800">
                        Validando sua chave privada e consultando o status
                        atualizado diretamente no banco de dados oficial da
                        Royal Cup POA.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div role="alert" className="space-y-5">
                    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-red-300 bg-red-50 text-red-600">
                      <AlertCircle className="h-7 w-7" aria-hidden="true" />
                    </div>
                    <div className="space-y-2">
                      <h2 className="font-display text-2xl font-bold text-obsidian-950">
                        Não foi possível abrir este link privado
                      </h2>
                      <p className="mx-auto max-w-lg text-sm leading-relaxed text-obsidian-800">
                        {privateLinkError ||
                          'O link privado informado é inválido ou a inscrição não foi localizada no banco de dados.'}
                      </p>
                    </div>
                    <div className="flex flex-col items-center justify-center gap-3 pt-1 sm:flex-row">
                      {privateLinkCanRetry && onRetryPrivateLink && (
                        <button
                          type="button"
                          onClick={onRetryPrivateLink}
                          className="gold-metallic-btn inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-lg px-6 py-2.5 text-xs font-bold tracking-[0.06em] whitespace-nowrap"
                        >
                          <RefreshCw className="h-4 w-4" aria-hidden="true" />
                          <span>TENTAR NOVAMENTE</span>
                        </button>
                      )}
                      {onExitPrivateLinkMode && (
                        <button
                          type="button"
                          onClick={onExitPrivateLinkMode}
                          className="gold-outline-btn inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-lg px-6 py-2.5 text-xs font-bold tracking-[0.06em] whitespace-nowrap"
                        >
                          <Search className="h-4 w-4" aria-hidden="true" />
                          <span>CONSULTAR MINHA INSCRIÇÃO</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onBackToSite}
                        className="inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-gold-300 bg-white px-5 py-2.5 text-xs font-bold tracking-[0.06em] text-obsidian-900 transition-colors hover:border-gold-600 whitespace-nowrap"
                      >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        <span>VOLTAR AO SITE</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-xs font-bold tracking-[0.14em] text-gold-700 uppercase">
                      Página permanente · Sem expiração
                    </p>
                    <h2 className="mt-1.5 font-display text-2xl font-bold gold-gradient-text">
                      Pagamento da Inscrição — Royal Cup POA
                    </h2>
                    <p className="mt-1.5 max-w-2xl text-sm text-obsidian-800">
                      Consulte sua inscrição a qualquer momento ou acesse pelo
                      seu link privado para acompanhar o status do pagamento Pix
                      na conta{' '}
                      <strong className="text-obsidian-950">{bankName}</strong>.
                    </p>
                  </div>

                  <div className="shrink-0 rounded-xl border border-gold-400/75 bg-ivory-100 px-5 py-3 text-left sm:text-right">
                    <p className="text-[11px] font-bold tracking-[0.08em] text-gold-700 uppercase">
                      Valor individual
                    </p>
                    <p className="mt-0.5 font-mono text-2xl font-bold tabular-nums text-obsidian-950">
                      {formatBRL(amountCents)}
                    </p>
                  </div>
                </div>

                {privateLinkLoading && (
                  <div
                    role="status"
                    className="flex items-center gap-2.5 rounded-xl border border-gold-400 bg-ivory-100 px-4 py-3 text-xs font-semibold text-obsidian-900"
                  >
                    <RefreshCw
                      className="h-4 w-4 animate-spin text-gold-700"
                      aria-hidden="true"
                    />
                    <span>Carregando sua inscrição pelo link privado...</span>
                  </div>
                )}

                {privateLinkError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-medium text-red-900"
                  >
                    {privateLinkError}
                  </p>
                )}

                <form
                  onSubmit={handleLookup}
                  className="rounded-xl border border-gold-300/80 bg-ivory-100/70 p-4 sm:p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="flex items-center gap-2 text-xs font-bold tracking-[0.08em] text-gold-800 uppercase">
                      <Search className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Consultar minha inscrição</span>
                    </p>
                    <span className="text-[11px] text-gold-700">
                      Informe o número da inscrição ou nome completo + equipe
                    </span>
                  </div>

                  {lookupError && (
                    <p
                      role="alert"
                      className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
                    >
                      {lookupError}
                    </p>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                    <div className="sm:col-span-3">
                      <label
                        htmlFor="lookup-ref"
                        className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                      >
                        Nº da inscrição (opcional)
                      </label>
                      <input
                        id="lookup-ref"
                        type="text"
                        placeholder="Ex.: RC1A2B3C4D"
                        value={lookupRef}
                        onChange={(e) => setLookupRef(e.target.value)}
                        className={`${inputClass} font-mono uppercase`}
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label
                        htmlFor="lookup-name"
                        className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                      >
                        Nome completo do atleta
                      </label>
                      <input
                        id="lookup-name"
                        type="text"
                        placeholder="Como informado na inscrição"
                        value={lookupName}
                        onChange={(e) => setLookupName(e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label
                        htmlFor="lookup-team"
                        className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                      >
                        Nome da equipe
                      </label>
                      <input
                        id="lookup-team"
                        type="text"
                        placeholder="Nome da equipe"
                        value={lookupTeam}
                        onChange={(e) => setLookupTeam(e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="submit"
                        disabled={lookingUp}
                        className="gold-metallic-btn flex h-[42px] w-full cursor-pointer items-center justify-center rounded-md px-3 text-xs font-bold tracking-[0.05em] disabled:opacity-60"
                      >
                        {lookingUp ? 'BUSCANDO...' : 'CONSULTAR'}
                      </button>
                    </div>
                  </div>

                  <p className="text-[11px] text-gold-700">
                    Ainda não fez sua inscrição?{' '}
                    <button
                      type="button"
                      onClick={onGoToRegistration}
                      className="cursor-pointer font-bold text-gold-800 underline decoration-gold-400 underline-offset-4 hover:text-obsidian-950"
                    >
                      Preencher formulário oficial
                    </button>
                  </p>
                </form>
              </div>
            )}
          </section>

          {/* Conditional Body Below Upper Card */}
          {!session && privateLinkMode ? null : session &&
            paymentStatus === 'under_review' ? (
            /* Requirement 4: Light-background centered confirmation & direct individual tracking view */
            <section
              role="status"
              aria-live="polite"
              className="royal-panel mx-auto max-w-2xl rounded-2xl px-6 py-9 text-center sm:px-10 sm:py-11 space-y-6"
            >
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-gold-400 bg-ivory-100 text-gold-700">
                <FileCheck2 className="h-8 w-8" aria-hidden="true" />
              </div>

              <div className="space-y-3">
                <h3 className="font-display text-2xl font-bold tracking-[0.04em] text-obsidian-950 uppercase sm:text-3xl">
                  {privateLinkMode
                    ? 'ACOMPANHAMENTO DA INSCRIÇÃO'
                    : 'COMPROVANTE ENVIADO COM SUCESSO!'}
                </h3>
                <div className="mx-auto max-w-lg space-y-2.5 text-sm leading-relaxed text-obsidian-800 sm:text-base">
                  <p className="font-semibold text-obsidian-950">
                    Recebemos seu comprovante de pagamento.
                  </p>
                  <p>Nossa equipe está realizando a conferência manual.</p>
                  <p>
                    Assim que o pagamento for identificado, sua inscrição será
                    confirmada.
                  </p>
                  <p className="pt-1 font-bold text-gold-800">
                    Não é necessário realizar outro pagamento.
                  </p>
                </div>
              </div>

              {session.hasReceipt && (
                <p className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-800">
                  <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Comprovante recebido
                    {session.paymentReceiptOriginalName
                      ? `: ${session.paymentReceiptOriginalName}`
                      : ''}
                    {session.paymentNotifiedAt
                      ? ` · ${formatDateTimeBR(session.paymentNotifiedAt)}`
                      : ''}
                  </span>
                </p>
              )}

              {!privateLinkMode && (
                <div className="flex flex-col items-center justify-center gap-3 pt-1 sm:flex-row">
                  <button
                    type="button"
                    onClick={() => setTrackingDetailsOpen((curr) => !curr)}
                    className="gold-metallic-btn inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-lg px-7 py-3 text-xs font-bold tracking-[0.08em] whitespace-nowrap"
                  >
                    <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>ACOMPANHAR MINHA INSCRIÇÃO</span>
                  </button>
                </div>
              )}

              {(privateLinkMode || trackingDetailsOpen) && (
                <div className="mx-auto max-w-lg rounded-xl border border-gold-300/80 bg-ivory-100/80 p-5 text-left space-y-4 animate-fade-slide">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold tracking-[0.06em] text-gold-800 uppercase">
                      Acompanhamento em tempo real
                    </p>
                    <button
                      type="button"
                      disabled={manualChecking}
                      onClick={() => void checkStatusOnce(true)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gold-400 bg-white px-3 py-1.5 text-xs font-bold text-gold-800 transition-colors hover:border-gold-600 hover:text-obsidian-950 disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${manualChecking ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>
                        {manualChecking ? 'Verificando...' : 'Verificar agora'}
                      </span>
                    </button>
                  </div>

                  <p className="text-xs leading-relaxed text-obsidian-800">
                    Esta página verifica automaticamente a cada{' '}
                    <strong>10 segundos</strong>. Assim que um administrador
                    aprovar seu pagamento, o status mudará para{' '}
                    <strong className="text-emerald-700">
                      PAGAMENTO LOCALIZADO
                    </strong>{' '}
                    e você será redirecionado para sua confirmação oficial.
                  </p>

                  {lastCheckedAt && (
                    <p className="text-[11px] font-medium text-gold-800">
                      Última verificação em tempo real: {lastCheckedAt}
                    </p>
                  )}

                  {manualCheckError && (
                    <p
                      role="alert"
                      className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-medium text-red-900"
                    >
                      {manualCheckError}
                    </p>
                  )}

                  {privateTrackingUrl && (
                    <div className="space-y-2 border-t border-gold-300/60 pt-3">
                      <p className="text-[11px] font-semibold text-gold-800">
                        Link privado individual (salve para consultar depois):
                      </p>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          readOnly
                          value={privateTrackingUrl}
                          onFocus={(e) => e.target.select()}
                          className="w-full rounded-md border border-gold-300 bg-white px-3 py-2 font-mono text-[11px] text-obsidian-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleCopy(privateTrackingUrl, 'link')}
                          className="gold-outline-btn inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3.5 py-2 text-[11px] font-bold whitespace-nowrap"
                        >
                          {copied === 'link' ? (
                            <>
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Copiado</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Copiar link</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="border-t border-gold-300/60 pt-4">
                <p className="inline-flex items-center justify-center gap-2 text-xs font-medium text-gold-800">
                  <RefreshCw
                    className="h-3.5 w-3.5 animate-[spin_4s_linear_infinite] text-gold-600"
                    aria-hidden="true"
                  />
                  <span>
                    Atualização automática ativa a cada 10 segundos — não é
                    necessário recarregar a página
                  </span>
                </p>
              </div>
            </section>
          ) : session && paymentStatus === 'not_found' ? (
            /* Requirement 8: Payment Not Found state — light-theme card, NO QR Code / no automatic request for new payment */
            <section
              role="alert"
              className="royal-panel mx-auto max-w-2xl rounded-2xl border-red-300 px-6 py-9 text-center sm:px-10 sm:py-11 space-y-6"
            >
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-red-300 bg-red-50 text-red-600">
                <AlertCircle className="h-8 w-8" aria-hidden="true" />
              </div>

              <div className="space-y-3">
                <h3 className="font-display text-2xl font-bold tracking-[0.04em] text-red-700 uppercase sm:text-3xl">
                  PAGAMENTO NÃO LOCALIZADO
                </h3>
                <p className="mx-auto max-w-lg text-sm leading-relaxed text-obsidian-800 sm:text-base">
                  Não conseguimos identificar seu pagamento até o momento.
                  Confira as informações enviadas ou entre em contato com nossa
                  equipe para que possamos ajudar.
                </p>
                <p className="text-sm font-bold text-obsidian-950">
                  Não é necessário realizar um novo pagamento.
                </p>
              </div>

              {session.paymentRejectionReason && (
                <p className="mx-auto max-w-lg rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-xs font-medium text-red-900">
                  Observação da organização: {session.paymentRejectionReason}
                </p>
              )}

              <div className="flex flex-col justify-center gap-3 pt-1 sm:flex-row">
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryOpen((curr) => !curr);
                    setRecoveryError('');
                  }}
                  className="gold-metallic-btn inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-lg px-6 py-3 text-xs font-bold tracking-[0.08em] whitespace-nowrap"
                >
                  <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>REENVIAR COMPROVANTE</span>
                </button>

                {orgWhatsAppUrl ? (
                  <a
                    href={orgWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-6 py-3 text-xs font-bold tracking-[0.08em] text-white transition-colors hover:bg-emerald-700 whitespace-nowrap"
                  >
                    <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>FALAR COM A ORGANIZAÇÃO</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={onBackToSite}
                    className="gold-outline-btn inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-lg px-6 py-3 text-xs font-bold tracking-[0.08em] whitespace-nowrap"
                  >
                    <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>FALAR COM A ORGANIZAÇÃO</span>
                  </button>
                )}
              </div>

              {recoveryOpen && (
                <form
                  onSubmit={handleSubmitRecovery}
                  className="mx-auto max-w-lg space-y-4 rounded-xl border border-gold-300 bg-ivory-100/75 p-5 text-left animate-fade-slide"
                >
                  <div className="space-y-1">
                    <h4 className="font-display text-sm font-bold text-obsidian-950">
                      Reenviar comprovante Pix para conferência
                    </h4>
                    <p className="text-xs text-obsidian-800">
                      Preencha os dados do Pix já realizado e anexe um
                      comprovante legível (JPG, PNG, WEBP ou PDF até 4 MB).{' '}
                      <strong>Não realize outro pagamento.</strong>
                    </p>
                  </div>

                  {recoveryError && (
                    <p
                      role="alert"
                      className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
                    >
                      {recoveryError}
                    </p>
                  )}

                  <div>
                    <label
                      htmlFor="resend-payer-name"
                      className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                    >
                      Nome completo do titular do Pix *
                    </label>
                    <input
                      id="resend-payer-name"
                      type="text"
                      required
                      maxLength={80}
                      placeholder={session.athleteName}
                      value={recoveryPayerName}
                      onChange={(e) => {
                        setRecoveryPayerName(e.target.value);
                        if (recoveryError) setRecoveryError('');
                      }}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="resend-e2e"
                      className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                    >
                      ID da transação / E2E (opcional)
                    </label>
                    <input
                      id="resend-e2e"
                      type="text"
                      maxLength={80}
                      placeholder="Ex.: E182361202026..."
                      value={recoveryEndToEndId}
                      onChange={(e) => setRecoveryEndToEndId(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="resend-payer-bank"
                      className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                    >
                      Banco utilizado para pagamento *
                    </label>
                    <input
                      id="resend-payer-bank"
                      type="text"
                      required
                      maxLength={60}
                      placeholder="Ex.: Nubank, Sicredi, Itaú, Inter, Caixa..."
                      value={recoveryPayerBank}
                      onChange={(e) => {
                        setRecoveryPayerBank(e.target.value);
                        if (recoveryError) setRecoveryError('');
                      }}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="resend-receipt-file"
                      className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                    >
                      Anexar comprovante Pix (Obrigatório) *
                    </label>
                    <input
                      ref={recoveryFileInputRef}
                      id="resend-receipt-file"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="sr-only"
                      onChange={(e) => handleReceiptFilePick(e, 'recovery')}
                    />
                    {recoveryReceiptFile ? (
                      <div className="mt-1.5 rounded-lg border border-emerald-400 bg-emerald-50/80 p-3 space-y-2">
                        <div className="flex items-start gap-2 text-xs text-emerald-950">
                          <CheckCircle2
                            className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-emerald-900">
                              Comprovante anexado
                            </p>
                            <p className="truncate font-mono text-[11px] text-emerald-900">
                              {recoveryReceiptFile.name}
                              {recoveryReceiptFile.sizeBytes > 0
                                ? ` (${formatFileSize(recoveryReceiptFile.sizeBytes)})`
                                : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => recoveryFileInputRef.current?.click()}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-gold-400 bg-white px-2.5 py-1 text-[11px] font-bold text-gold-800 hover:bg-ivory-100"
                          >
                            <Upload className="h-3 w-3" aria-hidden="true" />
                            <span>Substituir</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setRecoveryReceiptFile(null)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-bold text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>Remover</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => recoveryFileInputRef.current?.click()}
                        className="mt-1.5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-gold-400 bg-white px-3.5 py-3 text-xs font-semibold text-obsidian-900 transition-colors hover:border-gold-600 hover:bg-ivory-100"
                      >
                        <Upload
                          className="h-4 w-4 shrink-0 text-gold-700"
                          aria-hidden="true"
                        />
                        <span>
                          Selecionar comprovante (JPG, PNG, WEBP ou PDF · máx. 4
                          MB)
                        </span>
                      </button>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="resend-note"
                      className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                    >
                      Observação para a equipe (opcional)
                    </label>
                    <textarea
                      id="resend-note"
                      rows={2}
                      maxLength={300}
                      placeholder="Ex.: Horário aproximado ou conta de terceiro utilizada."
                      value={recoveryNote}
                      onChange={(e) => setRecoveryNote(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!isRecoveryFormReady || recoverySubmitting}
                    className="gold-metallic-btn flex min-h-[46px] w-full cursor-pointer items-center justify-center rounded-md px-5 py-2.5 text-xs font-bold tracking-[0.06em] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {recoverySubmitting
                      ? 'ENVIANDO COMPROVANTE...'
                      : 'ENVIAR COMPROVANTE PARA CONFERÊNCIA'}
                  </button>
                </form>
              )}

              <div className="border-t border-gold-300/60 pt-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <p className="inline-flex items-center justify-center gap-2 text-xs font-medium text-gold-800">
                    <RefreshCw
                      className="h-3.5 w-3.5 animate-[spin_4s_linear_infinite] text-gold-600"
                      aria-hidden="true"
                    />
                    <span>
                      Atualização automática ativa a cada 10 segundos
                      {lastCheckedAt ? ` · ${lastCheckedAt}` : ''}
                    </span>
                  </p>
                  <button
                    type="button"
                    disabled={manualChecking}
                    onClick={() => void checkStatusOnce(true)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gold-400 bg-white px-3 py-1.5 text-xs font-bold text-gold-800 transition-colors hover:border-gold-600 hover:text-obsidian-950 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${manualChecking ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>
                      {manualChecking ? 'Verificando...' : 'Verificar agora'}
                    </span>
                  </button>
                </div>
                {manualCheckError && (
                  <p
                    role="alert"
                    className="mx-auto max-w-md rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-medium text-red-900"
                  >
                    {manualCheckError}
                  </p>
                )}
              </div>
            </section>
          ) : session && paymentStatus === 'paid' ? (
            /* Approved registration view on /pagamento (either during 2s redirect or when returning via VER MINHA INSCRIÇÃO) */
            <section
              role="status"
              aria-live="polite"
              className="royal-panel mx-auto max-w-2xl rounded-2xl border-emerald-300 px-6 py-9 text-center sm:px-10 sm:py-11 space-y-5"
            >
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-emerald-400 bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-9 w-9" aria-hidden="true" />
              </div>

              <div className="space-y-2">
                <h3 className="font-display text-2xl font-bold tracking-[0.04em] text-emerald-700 uppercase sm:text-3xl">
                  PAGAMENTO LOCALIZADO!
                </h3>
                <p className="mx-auto max-w-md text-sm leading-relaxed text-obsidian-800 sm:text-base">
                  {redirectingToConfirmation
                    ? 'Seu pagamento foi aprovado pela organização! Redirecionando para sua página oficial de confirmação...'
                    : 'Seu pagamento foi aprovado pela organização e sua inscrição na Royal Cup POA está confirmada.'}
                </p>
              </div>

              {(session.paymentConfirmedAt || session.paymentTransactionId) && (
                <div className="mx-auto max-w-sm rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-left text-xs text-obsidian-800 space-y-1.5">
                  {session.paymentConfirmedAt && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-emerald-900">Confirmado em</span>
                      <span className="font-mono font-semibold text-obsidian-950">
                        {formatDateTimeBR(session.paymentConfirmedAt)}
                      </span>
                    </div>
                  )}
                  {session.paymentTransactionId && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="shrink-0 text-emerald-900">
                        ID da transação
                      </span>
                      <span className="truncate font-mono font-semibold text-obsidian-950">
                        {session.paymentTransactionId}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col justify-center gap-3 pt-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => onOpenConfirmation(session)}
                  className="gold-metallic-btn inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-lg px-7 py-3 text-xs font-bold tracking-[0.08em] whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>ABRIR CONFIRMAÇÃO OFICIAL</span>
                </button>
                <button
                  type="button"
                  onClick={onBackToSite}
                  className="gold-outline-btn inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-lg px-6 py-3 text-xs font-bold tracking-[0.08em] whitespace-nowrap"
                >
                  <span>VOLTAR À PÁGINA INICIAL</span>
                </button>
              </div>
            </section>
          ) : (
            /* Main Grid: Pix QR Code + Debit Card + Mandatory Receipt Confirmation Form */
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <section className="royal-panel rounded-2xl p-6 sm:p-7 lg:col-span-7 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <QrCode
                      className="h-5 w-5 text-gold-700"
                      aria-hidden="true"
                    />
                    <h3 className="font-display text-lg font-bold text-obsidian-950">
                      Pix direto na conta {bankName}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] font-bold tracking-[0.06em] text-gold-700 uppercase">
                    {isDynamicPix
                      ? 'Renova a cada 5 min'
                      : 'Pix estático oficial'}
                  </span>
                </div>

                {pixConfigured ? (
                  <>
                    {isDynamicPix ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gold-400/75 bg-ivory-100/90 px-4 py-2.5 text-xs">
                        <div className="flex items-center gap-2 text-obsidian-900">
                          <RefreshCw
                            className={`h-3.5 w-3.5 text-gold-700 ${refreshingQr ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>
                            Por segurança, este QR Code atualiza em{' '}
                            <strong className="font-mono font-bold tabular-nums text-obsidian-950">
                              {formatCountdown(secondsLeft)}
                            </strong>
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={refreshingQr}
                          onClick={() => void fetchLatestQrCode(true)}
                          className="cursor-pointer font-bold text-gold-800 underline decoration-gold-400 underline-offset-4 hover:text-obsidian-950 disabled:opacity-60"
                        >
                          Atualizar agora
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2.5 rounded-lg border border-gold-400/75 bg-ivory-100/90 px-4 py-2.5 text-xs text-obsidian-900">
                        <ShieldCheck
                          className="h-3.5 w-3.5 shrink-0 text-gold-700"
                          aria-hidden="true"
                        />
                        <span>
                          QR Code estático oficial da conta{' '}
                          <strong className="font-bold text-obsidian-950">
                            {bankName}
                          </strong>{' '}
                          (sem expiração automática). Conferência manual pela
                          organização após envio do comprovante.
                        </span>
                      </div>
                    )}

                    {isDynamicPix && qrUpdatedMsg && (
                      <p
                        role="status"
                        className="text-xs font-semibold text-gold-800"
                      >
                        {qrUpdatedMsg}
                      </p>
                    )}

                    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
                      <div className="shrink-0 rounded-xl border-2 border-gold-400 bg-white p-3 shadow-sm">
                        {activeQrSvg ? (
                          <svg
                            viewBox={`0 0 ${activeQrSvg.size + 6} ${activeQrSvg.size + 6}`}
                            width={192}
                            height={192}
                            role="img"
                            aria-label={`QR Code Pix de ${formatBRL(amountCents)} para o CNPJ ${cnpjFormatted} (${bankName})`}
                            className="block h-44 w-44 sm:h-48 sm:w-48"
                            shapeRendering="crispEdges"
                          >
                            <rect
                              x={0}
                              y={0}
                              width={activeQrSvg.size + 6}
                              height={activeQrSvg.size + 6}
                              fill="#FFFFFF"
                            />
                            <g transform="translate(3, 3)">
                              <path d={activeQrSvg.path} fill="#171206" />
                            </g>
                          </svg>
                        ) : activeQrDataUrl && !qrImgFailed ? (
                          <img
                            src={activeQrDataUrl}
                            alt={`QR Code Pix de ${formatBRL(amountCents)} para o CNPJ ${cnpjFormatted} (${bankName})`}
                            className="block h-44 w-44 object-contain sm:h-48 sm:w-48"
                            onError={() => setQrImgFailed(true)}
                          />
                        ) : pixConfigured && !qrImgFailed && !qrError ? (
                          <img
                            src={qrPngUrl}
                            alt={`QR Code Pix de ${formatBRL(amountCents)} para o CNPJ ${cnpjFormatted} (${bankName})`}
                            className="block h-44 w-44 object-contain sm:h-48 sm:w-48"
                            onError={() => setQrImgFailed(true)}
                          />
                        ) : qrError || qrImgFailed ? (
                          <div className="flex h-44 w-44 flex-col items-center justify-center gap-2 p-3 text-center text-xs font-medium text-obsidian-800 sm:h-48 sm:w-48">
                            <span>Não foi possível exibir o QR Code agora.</span>
                            <button
                              type="button"
                              onClick={() => {
                                setQrImgFailed(false);
                                void fetchLatestQrCode(true);
                              }}
                              className="cursor-pointer font-bold text-gold-800 underline decoration-gold-400 underline-offset-4 hover:text-obsidian-950"
                            >
                              Tentar novamente
                            </button>
                          </div>
                        ) : (
                          <div className="flex h-44 w-44 items-center justify-center text-xs font-semibold text-gold-700 sm:h-48 sm:w-48">
                            Gerando QR Code...
                          </div>
                        )}
                      </div>

                      <div className="w-full space-y-3 text-sm">
                        <div className="rounded-xl border border-gold-300/80 bg-ivory-100/70 p-4 space-y-2.5">
                          <p className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] text-gold-700 uppercase">
                            <Building2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>Recebedor oficial ({bankName})</span>
                          </p>
                          <p className="font-bold text-obsidian-950">
                            {merchantName}
                          </p>

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gold-300/60 pt-2.5">
                            <div>
                              <p className="text-[11px] text-gold-700">
                                Chave Pix (CNPJ)
                              </p>
                              <p className="font-mono text-sm font-bold text-obsidian-950">
                                {cnpjFormatted}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopy(cnpjFormatted, 'cnpj')}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-gold-400 bg-white px-2.5 py-1.5 text-[11px] font-bold text-gold-800 transition-colors hover:border-gold-600 hover:text-obsidian-950"
                            >
                              {copied === 'cnpj' ? (
                                <>
                                  <Check className="h-3 w-3" aria-hidden="true" />
                                  <span>Copiado</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" aria-hidden="true" />
                                  <span>Copiar CNPJ</span>
                                </>
                              )}
                            </button>
                          </div>

                          <p className="text-xs text-obsidian-800">
                            Instituição:{' '}
                            <strong className="text-obsidian-950">
                              {bankName}
                            </strong>{' '}
                            · {merchantCity}
                          </p>
                          {dynamicTxId && (
                            <p className="font-mono text-[10px] text-gold-700">
                              Código da janela atual: {dynamicTxId}
                            </p>
                          )}
                        </div>

                        <p className="text-xs leading-relaxed text-obsidian-800">
                          Ao abrir o aplicativo do seu banco, confira se o
                          favorecido corresponde ao CNPJ oficial acima (
                          {bankName}) antes de confirmar{' '}
                          <strong className="font-bold text-obsidian-950">
                            {formatBRL(amountCents)}
                          </strong>
                          .
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-gold-300/60 pt-5">
                      <label
                        htmlFor="pix-copy-paste"
                        className="block text-xs font-bold tracking-[0.06em] text-gold-800 uppercase"
                      >
                        Pix Copia e Cola
                      </label>
                      <div className="flex flex-col gap-2.5 sm:flex-row">
                        <input
                          id="pix-copy-paste"
                          type="text"
                          readOnly
                          value={pixPayload}
                          onFocus={(e) => e.target.select()}
                          className="w-full rounded-md border border-gold-300 bg-ivory-100/70 px-3.5 py-2.5 font-mono text-xs text-obsidian-900 focus:border-gold-600 focus:bg-white focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleCopy(pixPayload, 'pix')}
                          className="gold-metallic-btn inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold whitespace-nowrap"
                        >
                          {copied === 'pix' ? (
                            <>
                              <Check className="h-4 w-4" aria-hidden="true" />
                              <span>Código copiado</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-4 w-4" aria-hidden="true" />
                              <span>Copiar código Pix</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </>
                ) : qrError ? (
                  <div className="rounded-xl border border-gold-400/70 bg-ivory-100/80 p-5 text-sm leading-relaxed text-obsidian-800 space-y-3">
                    <p className="font-bold text-obsidian-950">
                      Não foi possível carregar o QR Code do Pix agora
                    </p>
                    <p>
                      Houve uma falha ao consultar o servidor de pagamento.
                      Clique abaixo para tentar carregar novamente o QR Code e o
                      código Pix Copia e Cola de{' '}
                      <strong className="font-mono text-obsidian-950">
                        {formatBRL(amountCents)}
                      </strong>
                      .
                    </p>
                    <button
                      type="button"
                      disabled={refreshingQr}
                      onClick={() => void fetchLatestQrCode(true)}
                      className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-4 py-2 text-xs font-bold disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${refreshingQr ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Tentar novamente</span>
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-gold-400/70 bg-ivory-100/80 p-5 text-sm leading-relaxed text-obsidian-800 space-y-3">
                    <p className="font-bold text-obsidian-950">
                      Chave Pix CNPJ aguardando cadastro pela organização
                    </p>
                    <p>
                      Assim que a organização informar o CNPJ oficial vinculado
                      à conta PJ do{' '}
                      <strong className="text-obsidian-950">{bankName}</strong>{' '}
                      no painel administrativo, o QR Code e o código Pix Copia e
                      Cola de{' '}
                      <strong className="font-mono text-obsidian-950">
                        {formatBRL(amountCents)}
                      </strong>{' '}
                      serão exibidos automaticamente nesta página.
                    </p>
                    <button
                      type="button"
                      disabled={refreshingQr}
                      onClick={() => void fetchLatestQrCode(true)}
                      className="gold-outline-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-4 py-2 text-xs font-bold disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${refreshingQr ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Verificar novamente</span>
                    </button>
                  </div>
                )}

                {/* Future Debit Card Gateway Integration */}
                <div className="border-t border-gold-300/60 pt-5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <CreditCard
                        className="h-4 w-4 text-gold-700"
                        aria-hidden="true"
                      />
                      <h4 className="font-display text-sm font-bold text-obsidian-950">
                        Cartão de débito
                      </h4>
                    </div>
                    <span className="text-[11px] font-bold tracking-[0.06em] text-gold-700 uppercase">
                      {debitCardEnabled ? 'Disponível' : 'Em breve'}
                    </span>
                  </div>

                  {debitCardEnabled ? (
                    <a
                      href={safeCheckoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="gold-outline-btn inline-flex w-full items-center justify-center gap-2 rounded-md px-5 py-3 text-xs font-bold"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      <span>Pagar com cartão de débito (gateway seguro)</span>
                    </a>
                  ) : (
                    <p className="text-xs leading-relaxed text-gold-700">
                      A opção de pagamento por cartão de débito poderá ser
                      habilitada futuramente pela organização mediante integração
                      com um gateway compatível.
                    </p>
                  )}
                </div>
              </section>

              {/* Right Column: Manual Organizer Confirmation (Mandatory Receipt) */}
              <aside className="royal-panel rounded-2xl p-6 sm:p-7 lg:col-span-5 space-y-5">
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    className="h-5 w-5 text-gold-700"
                    aria-hidden="true"
                  />
                  <h3 className="font-display text-base font-bold text-obsidian-950">
                    Conferência manual pela organização
                  </h3>
                </div>

                {session ? (
                  <form onSubmit={handleNotifyPayment} className="space-y-4">
                    <p className="text-xs leading-relaxed text-obsidian-800">
                      Após realizar o Pix de{' '}
                      <strong className="font-mono text-obsidian-950">
                        {formatBRL(amountCents)}
                      </strong>{' '}
                      para a conta PJ do {bankName}, preencha os dados abaixo e
                      anexe o comprovante obrigatório para conferência manual.
                    </p>

                    {notifyError && (
                      <p
                        role="alert"
                        className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
                      >
                        {notifyError}
                      </p>
                    )}

                    <div>
                      <label
                        htmlFor="payer-name"
                        className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                      >
                        Nome completo do titular do Pix *
                      </label>
                      <input
                        id="payer-name"
                        type="text"
                        required
                        maxLength={80}
                        placeholder={session.athleteName}
                        value={payerName}
                        onChange={(e) => {
                          setPayerName(e.target.value);
                          if (notifyError) setNotifyError('');
                        }}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="payer-cpf"
                        className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                      >
                        CPF do titular do Pix *
                      </label>
                      <input
                        id="payer-cpf"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        required
                        maxLength={14}
                        placeholder="000.000.000-00"
                        value={payerCpf}
                        onChange={(e) => {
                          setPayerCpf(formatCpf(e.target.value));
                          if (notifyError) setNotifyError('');
                        }}
                        className={`${inputClass} font-mono`}
                      />
                      {onlyDigits(payerCpf).length === 11 &&
                        !isValidCpf(payerCpf) && (
                          <p className="mt-1 text-[11px] font-medium text-red-700">
                            CPF inválido. Confira os 11 dígitos informados.
                          </p>
                        )}
                    </div>

                    <div>
                      <label
                        htmlFor="payer-bank"
                        className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                      >
                        Banco utilizado para pagamento *
                      </label>
                      <input
                        id="payer-bank"
                        type="text"
                        required
                        maxLength={60}
                        placeholder="Ex.: Nubank, Sicredi, Itaú, Inter, Caixa..."
                        value={payerBank}
                        onChange={(e) => {
                          setPayerBank(e.target.value);
                          if (notifyError) setNotifyError('');
                        }}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="notify-receipt-file"
                        className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                      >
                        Anexar comprovante Pix (Obrigatório) *
                      </label>
                      <input
                        ref={notifyFileInputRef}
                        id="notify-receipt-file"
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="sr-only"
                        onChange={(e) => handleReceiptFilePick(e, 'notify')}
                      />

                      {notifyReceiptFile ? (
                        <div className="mt-1.5 rounded-lg border border-emerald-400 bg-emerald-50/80 p-3 space-y-2.5">
                          <div className="flex items-start gap-2 text-xs text-emerald-950">
                            <CheckCircle2
                              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-emerald-900">
                                Comprovante anexado com sucesso
                              </p>
                              <p className="truncate font-mono text-[11px] text-emerald-900">
                                {notifyReceiptFile.name}
                                {notifyReceiptFile.sizeBytes > 0
                                  ? ` · ${formatFileSize(notifyReceiptFile.sizeBytes)}`
                                  : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                notifyFileInputRef.current?.click()
                              }
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-gold-400 bg-white px-2.5 py-1 text-[11px] font-bold text-gold-800 transition-colors hover:bg-ivory-100"
                            >
                              <Upload className="h-3 w-3" aria-hidden="true" />
                              <span>Substituir</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setNotifyReceiptFile(null)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-bold text-red-700 transition-colors hover:bg-red-50"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              <span>Remover</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => notifyFileInputRef.current?.click()}
                          className="mt-1.5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-gold-400 bg-ivory-100/70 px-3.5 py-3 text-xs font-semibold text-obsidian-900 transition-colors hover:border-gold-600 hover:bg-white"
                        >
                          <Upload
                            className="h-4 w-4 shrink-0 text-gold-700"
                            aria-hidden="true"
                          />
                          <span>
                            Selecionar JPG, PNG, WEBP ou PDF (máx. 4 MB)
                          </span>
                        </button>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={!isNotifyFormReady || notifying}
                      className="gold-metallic-btn flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-md px-5 py-3 text-xs font-bold tracking-[0.06em] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {notifying
                        ? 'ENVIANDO COMPROVANTE...'
                        : 'INFORMAR PAGAMENTO REALIZADO'}
                    </button>

                    {!isNotifyFormReady && (
                      <p className="text-[11px] text-gold-700">
                        Preencha o titular do Pix, o CPF, o banco utilizado e
                        anexe um comprovante válido para liberar o envio.
                      </p>
                    )}
                  </form>
                ) : (
                  <div className="rounded-xl border border-gold-300/80 bg-ivory-100/70 p-5 space-y-2.5 text-xs leading-relaxed text-obsidian-800">
                    <p className="font-bold text-obsidian-950">
                      Como funciona a confirmação manual
                    </p>
                    <ol className="list-decimal space-y-2 pl-4">
                      <li>
                        Consulte sua inscrição acima (ou abra seu link privado).
                      </li>
                      <li>
                        Realize o Pix de{' '}
                        <strong className="font-mono text-obsidian-950">
                          {formatBRL(amountCents)}
                        </strong>{' '}
                        diretamente para a conta PJ do{' '}
                        <strong className="text-obsidian-950">{bankName}</strong>
                        .
                      </li>
                      <li>
                        Preencha o titular, o banco utilizado, anexe o
                        comprovante Pix obrigatório e clique em{' '}
                        <strong className="text-obsidian-950">
                          "Informar pagamento realizado"
                        </strong>
                        .
                      </li>
                      <li>
                        Assim que a administração confirmar o recebimento, o
                        status mudará automaticamente para{' '}
                        <strong className="text-emerald-700">
                          PAGAMENTO LOCALIZADO
                        </strong>
                        .
                      </li>
                    </ol>
                  </div>
                )}

                {session && (
                  <div className="border-t border-gold-300/60 pt-4 space-y-3">
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryOpen((curr) => !curr);
                        setRecoveryError('');
                      }}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-gold-400/80 bg-ivory-100/80 px-3.5 py-2.5 text-left text-xs font-bold text-obsidian-900 transition-colors hover:border-gold-600 hover:bg-white"
                    >
                      <span className="flex items-center gap-2">
                        <AlertCircle
                          className="h-4 w-4 shrink-0 text-gold-700"
                          aria-hidden="true"
                        />
                        <span>
                          Já paguei, mas meu pagamento não foi localizado
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] font-semibold text-gold-700">
                        {recoveryOpen ? 'Fechar' : 'Recuperar'}
                      </span>
                    </button>

                    {recoveryOpen && (
                      <form
                        onSubmit={handleSubmitRecovery}
                        className="space-y-3 rounded-xl border border-gold-400/75 bg-white p-4"
                      >
                        <p className="text-[11px] leading-relaxed text-obsidian-800">
                          <strong>Não pague novamente.</strong> Informe os dados
                          obrigatórios do Pix já realizado e anexe o comprovante
                          (JPG, PNG, WEBP ou PDF até 4 MB) para conferência.
                        </p>

                        {recoveryError && (
                          <p
                            role="alert"
                            className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-[11px] font-medium text-red-900"
                          >
                            {recoveryError}
                          </p>
                        )}

                        <div>
                          <label
                            htmlFor="recovery-payer"
                            className="block text-[11px] font-bold text-gold-800"
                          >
                            Nome completo do titular do Pix *
                          </label>
                          <input
                            id="recovery-payer"
                            type="text"
                            required
                            maxLength={80}
                            placeholder="Nome de quem efetuou o Pix"
                            value={recoveryPayerName}
                            onChange={(e) => {
                              setRecoveryPayerName(e.target.value);
                              if (recoveryError) setRecoveryError('');
                            }}
                            className={inputClass}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="recovery-e2e"
                            className="block text-[11px] font-bold text-gold-800"
                          >
                            ID da transação / E2E (opcional)
                          </label>
                          <input
                            id="recovery-e2e"
                            type="text"
                            maxLength={64}
                            placeholder="Ex.: E182361202026..."
                            value={recoveryEndToEndId}
                            onChange={(e) =>
                              setRecoveryEndToEndId(e.target.value)
                            }
                            className={inputClass}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="recovery-bank"
                            className="block text-[11px] font-bold text-gold-800"
                          >
                            Banco utilizado para pagamento *
                          </label>
                          <input
                            id="recovery-bank"
                            type="text"
                            required
                            maxLength={60}
                            placeholder="Ex.: Nubank, Itaú, Sicredi..."
                            value={recoveryPayerBank}
                            onChange={(e) => {
                              setRecoveryPayerBank(e.target.value);
                              if (recoveryError) setRecoveryError('');
                            }}
                            className={inputClass}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="recovery-receipt-file"
                            className="block text-[11px] font-bold text-gold-800"
                          >
                            Anexar comprovante Pix (Obrigatório) *
                          </label>
                          <input
                            ref={recoveryFileInputRef}
                            id="recovery-receipt-file"
                            type="file"
                            accept="image/jpeg,image/png,image/webp,application/pdf"
                            className="sr-only"
                            onChange={(e) =>
                              handleReceiptFilePick(e, 'recovery')
                            }
                          />
                          {recoveryReceiptFile ? (
                            <div className="mt-1.5 rounded-lg border border-emerald-400 bg-emerald-50/80 p-2.5 space-y-2">
                              <div className="flex items-start gap-2 text-xs text-emerald-950">
                                <CheckCircle2
                                  className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                                  aria-hidden="true"
                                />
                                <p className="min-w-0 flex-1 truncate font-mono text-[11px] font-semibold">
                                  {recoveryReceiptFile.name}
                                </p>
                              </div>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    recoveryFileInputRef.current?.click()
                                  }
                                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-gold-400 bg-white px-2 py-0.5 text-[11px] font-bold text-gold-800 hover:bg-ivory-100"
                                >
                                  Substituir
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRecoveryReceiptFile(null)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-300 bg-white px-2 py-0.5 text-[11px] font-bold text-red-700 hover:bg-red-50"
                                >
                                  Remover
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                recoveryFileInputRef.current?.click()
                              }
                              className="mt-1.5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-gold-400 bg-ivory-100/70 px-3 py-2.5 text-xs font-semibold text-obsidian-900 hover:border-gold-600 hover:bg-white"
                            >
                              <Paperclip
                                className="h-3.5 w-3.5 shrink-0 text-gold-700"
                                aria-hidden="true"
                              />
                              <span>Anexar comprovante obrigatório</span>
                            </button>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor="recovery-note"
                            className="block text-[11px] font-bold text-gold-800"
                          >
                            Observação (opcional)
                          </label>
                          <textarea
                            id="recovery-note"
                            rows={2}
                            maxLength={300}
                            placeholder="Ex.: Fiz o Pix ontem às 19h30 pela conta de outra pessoa."
                            value={recoveryNote}
                            onChange={(e) => setRecoveryNote(e.target.value)}
                            className={inputClass}
                          />
                        </div>

                        <button
                          type="submit"
                          disabled={!isRecoveryFormReady || recoverySubmitting}
                          className="gold-outline-btn flex w-full cursor-pointer items-center justify-center rounded-md px-4 py-2.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {recoverySubmitting
                            ? 'Enviando solicitação...'
                            : 'Enviar comprovante para conferência'}
                        </button>
                      </form>
                    )}
                  </div>
                )}

                <div className="border-t border-gold-300/60 pt-4 text-[11px] leading-relaxed text-gold-800">
                  <p className="flex items-start gap-2">
                    <Lock
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-600"
                      aria-hidden="true"
                    />
                    <span>
                      A Royal Cup POA nunca realiza confirmações simuladas nem
                      solicita senhas bancárias ou dados de cartão diretamente
                      nesta página. Seu comprovante fica armazenado de forma
                      privada e restrita à administração.
                    </span>
                  </p>
                </div>
              </aside>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
