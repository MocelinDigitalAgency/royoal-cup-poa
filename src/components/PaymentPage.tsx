import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Lock,
  Paperclip,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type {
  PaymentCheckoutSession,
  PaymentStatus,
  PublicPaymentConfig,
  QrSvgData,
} from '../types';
import {
  formatBRL,
  PAYMENT_STATUS_LABEL,
  PUBLIC_PIX_DEFAULTS,
  validatePixBrCode,
} from '../lib/payment';
import { isSafeHttpUrl } from '../lib/validation';
import { RoyalLogo } from './RoyalLogo';

interface PaymentStatusMeta {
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
  onSessionChange: (next: PaymentCheckoutSession | null) => void;
  onStatusUpdated: (
    registrationId: string,
    nextStatus: PaymentStatus,
    meta?: PaymentStatusMeta,
  ) => void;
  onBackToSite: () => void;
  onGoToRegistration: () => void;
}

const QR_REFRESH_SECONDS = 300; // 5 minutes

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
  onSessionChange,
  onStatusUpdated,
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
    bankIntegrationConfigured?: boolean;
  } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(QR_REFRESH_SECONDS);
  const [refreshingQr, setRefreshingQr] = useState(false);
  const [qrUpdatedMsg, setQrUpdatedMsg] = useState('');
  const [qrError, setQrError] = useState(false);
  const [qrImgFailed, setQrImgFailed] = useState(false);
  const [qrPngVersion, setQrPngVersion] = useState(0);

  const [copied, setCopied] = useState<'pix' | 'cnpj' | null>(null);
  const [payerName, setPayerName] = useState('');
  const [receiptRef, setReceiptRef] = useState('');
  const [payerBank, setPayerBank] = useState('');
  const [notifying, setNotifying] = useState(false);
  const [checkingBankStatus, setCheckingBankStatus] = useState(false);
  const [notifyError, setNotifyError] = useState('');
  const [notifySuccess, setNotifySuccess] = useState(false);
  const [notifyReceiptFile, setNotifyReceiptFile] =
    useState<ReceiptUploadPayload | null>(null);

  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryPayerName, setRecoveryPayerName] = useState('');
  const [recoveryPayerBank, setRecoveryPayerBank] = useState('');
  const [recoveryEndToEndId, setRecoveryEndToEndId] = useState('');
  const [recoveryNote, setRecoveryNote] = useState('');
  const [recoveryReceiptFile, setRecoveryReceiptFile] =
    useState<ReceiptUploadPayload | null>(null);
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const [recoverySuccessMsg, setRecoverySuccessMsg] = useState('');

  const [lookupName, setLookupName] = useState('');
  const [lookupTeam, setLookupTeam] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState('');

  const amountCents =
    session?.amountCents ??
    serverQrMeta?.amountCents ??
    publicConfig?.feeCents ??
    PUBLIC_PIX_DEFAULTS.feeCents;
  // Prefer valid server-supplied config (supports admin updates), otherwise fall back to
  // committed public static Pix config so GitHub Pages & incognito tabs always render immediately.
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
    return `/api/payment/qrcode.png${qs ? `?${qs}` : ''}`;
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
  const bankIntegrationConfigured = Boolean(
    serverQrMeta?.bankIntegrationConfigured ??
      session?.bankIntegrationConfigured ??
      publicConfig?.bankIntegrationConfigured ??
      false,
  );
  const isActivelyLocating =
    checkingBankStatus ||
    (bankIntegrationConfigured && paymentStatus === 'under_review');
  const isManualConferenceActive =
    paymentStatus === 'under_review' ||
    (notifySuccess && paymentStatus !== 'paid');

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
          `/api/payment/qrcode${queryString ? `?${queryString}` : ''}`,
          { cache: 'no-store' },
        );
        if (!res.ok) {
          if (!validatePixBrCode(PUBLIC_PIX_DEFAULTS.pixPayload)) {
            setQrError(true);
          }
          return;
        }
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          // Static hosting (e.g. GitHub Pages) returns HTML for unknown routes; keep static public Pix config.
          return;
        }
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
          bankIntegrationConfigured?: boolean;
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
            bankIntegrationConfigured: Boolean(data.bankIntegrationConfigured),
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
              window.setTimeout(() => {
                setQrUpdatedMsg('');
              }, 3000);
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

  // Sync latest Pix configuration from backend when available (admin overrides / dynamic PSP)
  useEffect(() => {
    if (!open || paymentStatus === 'paid') return;
    void fetchLatestQrCode(false);
  }, [open, paymentStatus, fetchLatestQrCode]);

  // Countdown only runs when a real dynamic bank PSP integration is active
  useEffect(() => {
    if (!open || !pixConfigured || !isDynamicPix || paymentStatus === 'paid') {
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

  // Reset image fallback error flag whenever QR payload updates
  useEffect(() => {
    setQrImgFailed(false);
  }, [pixPayload, activeQrDataUrl]);

  useEffect(() => {
    setCopied(null);
    setNotifyError('');
    setNotifySuccess(session?.paymentStatus === 'under_review');
    setPayerName('');
    setReceiptRef('');
    setPayerBank('');
    setNotifyReceiptFile(null);
    setRecoveryError('');
    setRecoverySuccessMsg('');
    setRecoveryReceiptFile(null);
    setRecoveryEndToEndId('');
    setRecoveryNote('');
  }, [session?.registrationId, session?.paymentStatus]);

  // Live status check every 4 seconds while waiting for bank/organizer confirmation
  useEffect(() => {
    if (!open || !session?.registrationId || paymentStatus === 'paid') return;

    let cancelled = false;

    async function checkStatus() {
      if (!session) return;
      try {
        const refQuery = session.refCode
          ? `?ref=${encodeURIComponent(session.refCode)}`
          : '';
        const res = await fetch(
          `/api/payments/${encodeURIComponent(session.registrationId)}/status${refQuery}`,
          { cache: 'no-store' },
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          ok?: boolean;
          paymentStatus?: PaymentStatus;
          paymentNotifiedAt?: string | null;
          paymentConfirmedAt?: string | null;
          paymentTransactionId?: string | null;
          paymentRejectedAt?: string | null;
          paymentRejectionReason?: string | null;
          hasReceipt?: boolean;
          paymentReceiptOriginalName?: string | null;
          paymentRecoveryRequested?: boolean;
          paymentRecoveryRequestedAt?: string | null;
          bankIntegrationConfigured?: boolean;
        };
        if (cancelled || !data.ok || !data.paymentStatus) return;

        const changed =
          data.paymentStatus !== session.paymentStatus ||
          (data.paymentConfirmedAt || undefined) !== session.paymentConfirmedAt ||
          (data.paymentTransactionId || undefined) !== session.paymentTransactionId ||
          (data.paymentRejectedAt || undefined) !== session.paymentRejectedAt ||
          (data.paymentRejectionReason || undefined) !==
            session.paymentRejectionReason ||
          Boolean(data.hasReceipt) !== Boolean(session.hasReceipt) ||
          Boolean(data.paymentRecoveryRequested) !==
            Boolean(session.paymentRecoveryRequested) ||
          (data.paymentRecoveryRequestedAt || undefined) !==
            session.paymentRecoveryRequestedAt ||
          (typeof data.bankIntegrationConfigured === 'boolean' &&
            data.bankIntegrationConfigured !== session.bankIntegrationConfigured);

        if (changed) {
          if (data.paymentStatus === 'awaiting_payment') {
            setNotifySuccess(false);
          }
          onStatusUpdated(session.registrationId, data.paymentStatus, {
            paymentNotifiedAt: data.paymentNotifiedAt ?? null,
            paymentConfirmedAt: data.paymentConfirmedAt ?? null,
            paymentTransactionId: data.paymentTransactionId ?? null,
            paymentRejectedAt: data.paymentRejectedAt ?? null,
            paymentRejectionReason: data.paymentRejectionReason ?? null,
            hasReceipt: Boolean(data.hasReceipt),
            paymentReceiptOriginalName: data.paymentReceiptOriginalName ?? null,
            paymentRecoveryRequested: Boolean(data.paymentRecoveryRequested),
            paymentRecoveryRequestedAt: data.paymentRecoveryRequestedAt ?? null,
            bankIntegrationConfigured:
              typeof data.bankIntegrationConfigured === 'boolean'
                ? data.bankIntegrationConfigured
                : undefined,
          });
        }
      } catch {
        // Ignore transient network errors and retry on next poll
      }
    }

    void checkStatus();
    const interval = window.setInterval(() => {
      void checkStatus();
    }, 4000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [open, session, paymentStatus, onStatusUpdated]);

  if (!open) return null;

  async function handleCopy(text: string, target: 'pix' | 'cnpj') {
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
    setLookupError('');
    setLookingUp(true);
    try {
      const response = await fetch('/api/payments/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: lookupName.trim(),
          teamName: lookupTeam.trim(),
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
    if (!session || !session.paymentToken) return;

    const cleanPayer = payerName.trim();
    const cleanRef = receiptRef.trim();
    const cleanBank = payerBank.trim();
    if (cleanPayer.length < 3) {
      setNotifyError('Informe o nome do titular que efetuou o Pix.');
      return;
    }
    if (cleanBank.length < 2) {
      setNotifyError('Informe através de qual banco o pagamento foi realizado.');
      return;
    }

    setNotifyError('');
    setNotifying(true);
    try {
      const response = await fetch(
        `/api/payments/${encodeURIComponent(session.registrationId)}/notify`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentToken: session.paymentToken,
            payerName: cleanPayer,
            receiptRef: cleanRef,
            payerBank: cleanBank,
            receiptFile: notifyReceiptFile ?? undefined,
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
        bankIntegrationConfigured?: boolean;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        setNotifyError(
          data.error || 'Não foi possível registrar o aviso de pagamento.',
        );
        return;
      }
      const hasBankIntegration = Boolean(data.bankIntegrationConfigured);
      setNotifyReceiptFile(null);
      setNotifySuccess(data.paymentStatus !== 'paid');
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
          bankIntegrationConfigured: hasBankIntegration,
        },
      );

      // Only query real bank webhook status when an official PSP integration is configured.
      // Never simulate a bank lookup when no integration exists.
      if (hasBankIntegration && data.paymentStatus !== 'paid') {
        setCheckingBankStatus(true);
        try {
          const refQuery = session.refCode
            ? `?ref=${encodeURIComponent(session.refCode)}`
            : '';
          const statusRes = await fetch(
            `/api/payments/${encodeURIComponent(session.registrationId)}/status${refQuery}`,
            { cache: 'no-store' },
          );
          if (statusRes.ok) {
            const statusData = (await statusRes.json()) as {
              ok?: boolean;
              paymentStatus?: PaymentStatus;
              paymentConfirmedAt?: string | null;
              paymentTransactionId?: string | null;
              paymentNotifiedAt?: string | null;
              hasReceipt?: boolean;
              paymentReceiptOriginalName?: string | null;
              bankIntegrationConfigured?: boolean;
            };
            if (statusData.ok && statusData.paymentStatus) {
              onStatusUpdated(
                session.registrationId,
                statusData.paymentStatus,
                {
                  paymentNotifiedAt: statusData.paymentNotifiedAt ?? null,
                  paymentConfirmedAt: statusData.paymentConfirmedAt ?? null,
                  paymentTransactionId: statusData.paymentTransactionId ?? null,
                  hasReceipt: Boolean(statusData.hasReceipt),
                  paymentReceiptOriginalName:
                    statusData.paymentReceiptOriginalName ?? null,
                  bankIntegrationConfigured: Boolean(
                    statusData.bankIntegrationConfigured,
                  ),
                },
              );
            }
          }
        } finally {
          setCheckingBankStatus(false);
        }
      }
    } catch {
      setNotifyError('Erro de conexão ao enviar aviso. Tente novamente.');
    } finally {
      setNotifying(false);
    }
  }

  async function handleSubmitRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;

    const cleanEndToEnd = recoveryEndToEndId.trim();
    const cleanNote = recoveryNote.trim();
    if (!cleanEndToEnd && !cleanNote && !recoveryReceiptFile) {
      setRecoveryError(
        'Informe o EndToEnd ID, descreva o pagamento ou anexe o comprovante Pix.',
      );
      return;
    }

    setRecoveryError('');
    setRecoverySuccessMsg('');
    setRecoverySubmitting(true);
    try {
      const response = await fetch(
        `/api/payments/${encodeURIComponent(session.registrationId)}/recovery`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentToken: session.paymentToken || undefined,
            refCode: session.refCode,
            fullName: session.athleteName,
            teamName: session.teamName,
            payerName: recoveryPayerName.trim(),
            payerBank: recoveryPayerBank.trim(),
            endToEndId: cleanEndToEnd,
            note: cleanNote,
            receiptFile: recoveryReceiptFile ?? undefined,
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
            'Não foi possível registrar sua solicitação de recuperação.',
        );
        return;
      }

      setRecoverySuccessMsg(
        'Solicitação registrada com segurança! Não é necessário pagar novamente — a organização conferirá o extrato bancário.',
      );
      setRecoveryReceiptFile(null);
      setRecoveryEndToEndId('');
      setRecoveryNote('');
      setNotifySuccess(data.paymentStatus !== 'paid');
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
        'Erro de conexão ao enviar solicitação. Tente novamente.',
      );
    } finally {
      setRecoverySubmitting(false);
    }
  }

  const inputClass =
    'mt-1.5 w-full rounded-md border border-gold-300 bg-ivory-100/70 px-3.5 py-2.5 text-sm text-obsidian-900 placeholder:text-gold-700/65 transition-colors focus:border-gold-600 focus:bg-white focus:outline-none';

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
          className="gold-outline-btn inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Voltar ao site</span>
        </button>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-8 sm:px-6 sm:py-10">
        <div className="mx-auto max-w-[1040px] space-y-6">
          {/* Athlete Identification & Status Card */}
          <section className="royal-panel rounded-2xl p-6 sm:p-8">
            {session ? (
              <div className="space-y-6">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-2">
                    <p className="inline-flex items-center gap-2 text-xs font-bold tracking-[0.14em] text-gold-700 uppercase">
                      {paymentStatus === 'paid' ? (
                        <CheckCircle2 className="h-4 w-4 text-gold-700" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="h-4 w-4 text-gold-600" aria-hidden="true" />
                      )}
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

                <div className="grid grid-cols-1 gap-4 border-t border-gold-300/60 pt-5 sm:grid-cols-3">
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.06em] text-gold-700 uppercase">
                      Equipe
                    </p>
                    <p className="mt-1 truncate text-sm font-bold text-obsidian-950">
                      {session.teamName}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.06em] text-gold-700 uppercase">
                      Conta destino
                    </p>
                    <p className="mt-1 text-sm font-bold text-gold-800">
                      {bankName}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.06em] text-gold-700 uppercase">
                      Status do pagamento
                    </p>
                    <p
                      className={`mt-1 inline-flex items-center gap-1.5 text-sm font-bold ${
                        paymentStatus === 'paid'
                          ? 'text-emerald-700'
                          : paymentStatus === 'under_review'
                            ? 'text-orange-600'
                            : 'text-gold-800'
                      }`}
                    >
                      {paymentStatus === 'paid' ? (
                        <CheckCircle2
                          className="h-4 w-4 shrink-0 text-emerald-600"
                          aria-hidden="true"
                        />
                      ) : paymentStatus === 'under_review' ? (
                        <ClipboardCheck
                          className="h-4 w-4 shrink-0 text-orange-500"
                          aria-hidden="true"
                        />
                      ) : (
                        <Clock
                          className="h-4 w-4 shrink-0 text-gold-600"
                          aria-hidden="true"
                        />
                      )}
                      <span>{PAYMENT_STATUS_LABEL[paymentStatus]}</span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gold-300/50 pt-4 text-xs text-obsidian-800">
                  <span>
                    Endereço permanente:{' '}
                    <strong className="font-mono text-gold-800">/pagamento</strong>{' '}
                    (sem expiração e sem limite de acessos)
                  </span>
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
                      Use o mesmo endereço{' '}
                      <strong className="font-mono text-gold-800">/pagamento</strong>{' '}
                      a qualquer momento para consultar seu status (pendente ou
                      confirmado) e realizar o Pix diretamente para a conta{' '}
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

                <form
                  onSubmit={handleLookup}
                  className="rounded-xl border border-gold-300/80 bg-ivory-100/70 p-4 sm:p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="flex items-center gap-2 text-xs font-bold tracking-[0.08em] text-gold-800 uppercase">
                      <Search className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Identificar atleta inscrito</span>
                    </p>
                  </div>

                  {lookupError && (
                    <p
                      role="alert"
                      className="rounded-md border border-gold-600 bg-white px-3 py-2 text-xs font-medium text-obsidian-950"
                    >
                      {lookupError}
                    </p>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                    <div className="sm:col-span-5">
                      <label
                        htmlFor="lookup-name"
                        className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                      >
                        Nome completo do atleta
                      </label>
                      <input
                        id="lookup-name"
                        type="text"
                        required
                        placeholder="Como informado na inscrição"
                        value={lookupName}
                        onChange={(e) => setLookupName(e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label
                        htmlFor="lookup-team"
                        className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                      >
                        Nome da equipe
                      </label>
                      <input
                        id="lookup-team"
                        type="text"
                        required
                        placeholder="Nome da equipe"
                        value={lookupTeam}
                        onChange={(e) => setLookupTeam(e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="submit"
                        disabled={lookingUp}
                        className="gold-metallic-btn flex h-[42px] w-full cursor-pointer items-center justify-center rounded-md px-4 text-xs font-bold tracking-[0.05em] disabled:opacity-60"
                      >
                        {lookingUp ? 'CONSULTANDO...' : 'VER MEU STATUS'}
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

          {paymentStatus === 'paid' && session ? (
            /* Centered Confirmation Screen — hides all QR Code / Pix charge controls */
            <section
              role="status"
              aria-live="polite"
              className="mx-auto max-w-2xl rounded-3xl border border-emerald-500/45 bg-[#141414] p-7 text-center text-white shadow-2xl sm:p-10 space-y-6"
            >
              <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border-2 border-emerald-400/70 bg-emerald-500/15">
                <CheckCircle2
                  className="h-11 w-11 text-emerald-400"
                  aria-hidden="true"
                />
              </div>

              <div className="space-y-3">
                <h2 className="font-display text-3xl font-bold tracking-tight text-emerald-400 sm:text-4xl">
                  Pagamento confirmado!
                </h2>
                <p className="text-lg font-bold text-white">
                  Inscrição concluída com sucesso.
                </p>
                <p className="mx-auto max-w-lg text-sm leading-relaxed text-zinc-300">
                  Seu pagamento de{' '}
                  <strong className="font-mono font-bold text-white">
                    {formatBRL(amountCents)}
                  </strong>{' '}
                  foi recebido e sua participação na Royal Cup POA está
                  oficialmente confirmada.
                </p>
                <p className="pt-1 text-base font-medium text-zinc-400">
                  Nos vemos em campo! ⚽
                </p>
              </div>

              <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#1c1c1c] p-4 text-left text-xs text-zinc-300 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-400">Atleta</span>
                  <strong className="truncate font-semibold text-white">
                    {session.athleteName}
                  </strong>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-400">Equipe</span>
                  <strong className="truncate font-semibold text-white">
                    {session.teamName}
                  </strong>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-400">Status</span>
                  <strong className="font-semibold text-emerald-400">
                    {PAYMENT_STATUS_LABEL.paid}
                  </strong>
                </div>
                {session.paymentConfirmedAt && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-zinc-400">Confirmado em</span>
                    <span className="font-mono text-white">
                      {formatDateTimeBR(session.paymentConfirmedAt)}
                    </span>
                  </div>
                )}
                {session.paymentTransactionId && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-zinc-400">
                      ID da transação
                    </span>
                    <span className="truncate font-mono text-white">
                      {session.paymentTransactionId}
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={onBackToSite}
                  className="gold-metallic-btn inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl px-8 py-3 text-sm font-bold tracking-[0.04em]"
                >
                  <span>Voltar ao início</span>
                </button>
              </div>
            </section>
          ) : (
            <>
              {/* Visual Payment Flow Tracker matching reference diagram */}
              <section
                aria-label="Como funciona a confirmação do pagamento Pix"
                className="rounded-3xl border border-gold-500/35 bg-[#141414] p-5 text-white shadow-xl sm:p-7"
              >
                <div className="space-y-4">
                  {/* Step 1: Athlete makes Pix */}
                  <div className="flex items-start gap-3.5">
                    <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gold-400/35 bg-white/5 text-white">
                      <QrCode className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="font-display text-base font-bold text-white sm:text-lg">
                        Atleta realiza o Pix
                      </p>
                      <p className="text-xs text-zinc-400 sm:text-sm">
                        {formatBRL(amountCents)} diretamente na conta {bankName}.
                      </p>
                    </div>
                  </div>

                  <div className="pl-3.5 text-zinc-500">
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </div>

                  {/* Step 2: System attempts to locate payment */}
                  <div className="space-y-3.5">
                    <div className="flex items-center gap-3">
                      <div
                        className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border ${
                          isActivelyLocating
                            ? 'border-gold-400 bg-gold-500/15 text-gold-300'
                            : isManualConferenceActive
                              ? 'border-orange-400/70 bg-orange-500/15 text-orange-400'
                              : 'border-white/20 bg-white/5 text-white'
                        }`}
                      >
                        {isActivelyLocating && (
                          <span
                            aria-hidden="true"
                            className="absolute inset-0 animate-ping rounded-full bg-gold-400/25"
                          />
                        )}
                        <Search
                          className={`relative h-4 w-4 ${isActivelyLocating ? 'animate-pulse' : ''}`}
                          aria-hidden="true"
                        />
                      </div>
                      <div>
                        <p className="font-display text-base font-bold text-white sm:text-lg">
                          {isActivelyLocating
                            ? 'Estamos localizando seu pagamento Pix.'
                            : 'Sistema tenta localizar o pagamento'}
                        </p>
                        {isManualConferenceActive && !bankIntegrationConfigured && (
                          <p className="text-xs font-medium text-orange-300">
                            Sem integração automática ativa no {bankName} — encaminhado diretamente para conferência manual pela organização.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {/* Located outcome */}
                      <div
                        className={`rounded-2xl border p-4 transition-colors ${
                          bankIntegrationConfigured && isActivelyLocating
                            ? 'border-emerald-400/60 bg-emerald-500/10'
                            : 'border-white/10 bg-[#1b1b1b]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <CheckCircle2
                            className="h-5 w-5 shrink-0 text-emerald-400"
                            aria-hidden="true"
                          />
                          <p className="font-display text-sm font-bold text-white">
                            Localizado
                          </p>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                          Confirmação automática, se houver integração bancária.
                        </p>
                      </div>

                      {/* Not located outcome */}
                      <div
                        className={`rounded-2xl border p-4 transition-colors ${
                          isManualConferenceActive
                            ? 'border-orange-500/80 bg-orange-500/12'
                            : 'border-white/10 bg-[#1b1b1b]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <ClipboardCheck
                            className="h-5 w-5 shrink-0 text-orange-400"
                            aria-hidden="true"
                          />
                          <p className="font-display text-sm font-bold text-white">
                            Não localizado
                          </p>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
                          Conferência e confirmação manual pela administração.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-center text-zinc-500">
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </div>

                  {/* Step 3: Confirmation preview */}
                  <div className="rounded-2xl border border-white/10 bg-[#1b1b1b] px-4 py-5 text-center space-y-1.5">
                    <CheckCircle2
                      className="mx-auto h-7 w-7 text-emerald-400"
                      aria-hidden="true"
                    />
                    <p className="font-display text-base font-bold text-emerald-400">
                      Pagamento confirmado!
                    </p>
                    <p className="text-sm font-bold text-white">
                      Inscrição concluída com sucesso.
                    </p>
                    <p className="text-xs text-zinc-400">
                      Nos vemos em campo! ⚽
                    </p>
                  </div>
                </div>
              </section>

              {/* Main Grid: Pix QR Code + Debit Card + Manual Confirmation */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <section className="royal-panel rounded-2xl p-6 sm:p-7 lg:col-span-7 space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <QrCode className="h-5 w-5 text-gold-700" aria-hidden="true" />
                  <h3 className="font-display text-lg font-bold text-obsidian-950">
                    Pix direto na conta {bankName}
                  </h3>
                </div>
                <span className="font-mono text-[11px] font-bold tracking-[0.06em] text-gold-700 uppercase">
                  {isDynamicPix ? 'Renova a cada 5 min' : 'Pix estático oficial'}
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
                        (sem expiração automática). Confirmação manual pela
                        organização.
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
                          <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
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
                          <strong className="text-obsidian-950">{bankName}</strong>{' '}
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
                        favorecido corresponde ao CNPJ oficial acima ({bankName})
                        antes de confirmar{' '}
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
                        className="gold-metallic-btn inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md px-5 py-2.5 text-xs font-bold"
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
                    Houve uma falha ao consultar o servidor de pagamento. Clique
                    abaixo para tentar carregar novamente o QR Code e o código
                    Pix Copia e Cola de{' '}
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
                    Assim que a organização informar o CNPJ oficial vinculado à
                    conta PJ do{' '}
                    <strong className="text-obsidian-950">{bankName}</strong> no
                    painel administrativo, o QR Code e o código Pix Copia e Cola
                    de{' '}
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
                    <CreditCard className="h-4 w-4 text-gold-700" aria-hidden="true" />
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

            {/* Right Column: Manual Organizer Confirmation */}
            <aside className="royal-panel rounded-2xl p-6 sm:p-7 lg:col-span-5 space-y-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-gold-700" aria-hidden="true" />
                <h3 className="font-display text-base font-bold text-obsidian-950">
                  Conferência manual pela organização
                </h3>
              </div>

              {session?.paymentToken && !notifySuccess ? (
                <form onSubmit={handleNotifyPayment} className="space-y-4">
                  <p className="text-xs leading-relaxed text-obsidian-800">
                    Após realizar o Pix de{' '}
                    <strong className="font-mono text-obsidian-950">
                      {formatBRL(amountCents)}
                    </strong>{' '}
                    para a conta PJ do {bankName}, informe abaixo para acelerar
                    a conferência pela organização.
                  </p>

                  {session.paymentRejectedAt && paymentStatus === 'awaiting_payment' && (
                    <div
                      role="alert"
                      className="rounded-md border border-amber-500 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 space-y-1"
                    >
                      <p className="font-bold">
                        Aviso anterior não localizado no extrato
                      </p>
                      <p className="leading-snug text-amber-900">
                        {session.paymentRejectionReason ||
                          'Não foi possível confirmar o pagamento anterior. Confira os dados e envie novamente.'}
                      </p>
                    </div>
                  )}

                  {notifyError && (
                    <p
                      role="alert"
                      className="rounded-md border border-gold-600 bg-ivory-100 px-3 py-2 text-xs font-medium text-obsidian-950"
                    >
                      {notifyError}
                    </p>
                  )}

                  <div>
                    <label
                      htmlFor="payer-name"
                      className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                    >
                      Nome do titular que efetuou o Pix *
                    </label>
                    <input
                      id="payer-name"
                      type="text"
                      required
                      maxLength={80}
                      placeholder="Ex.: Nome completo do titular"
                      value={payerName}
                      onChange={(e) => setPayerName(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="receipt-ref"
                      className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                    >
                      ID da transação / E2E ou observação (opcional)
                    </label>
                    <input
                      id="receipt-ref"
                      type="text"
                      maxLength={80}
                      placeholder="Ex.: E182361202026... (se aparecer no comprovante)"
                      value={receiptRef}
                      onChange={(e) => {
                        setReceiptRef(e.target.value);
                        if (notifyError) setNotifyError('');
                      }}
                      className={inputClass}
                    />
                    <p className="mt-1 text-[11px] leading-snug text-gold-700">
                      Não é necessário informar sua chave Pix pessoal. Se quiser,
                      informe apenas o código E2E/ID do comprovante.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="payer-bank"
                      className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                    >
                      Através de qual banco foi feito o pagamento *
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
                      Anexar comprovante Pix (opcional · privado)
                    </label>
                    <label
                      htmlFor="notify-receipt-file"
                      className="mt-1.5 flex cursor-pointer items-center justify-between gap-2 rounded-md border border-dashed border-gold-400 bg-ivory-100/70 px-3.5 py-2.5 text-xs text-obsidian-900 transition-colors hover:border-gold-600 hover:bg-white"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Upload
                          className="h-3.5 w-3.5 shrink-0 text-gold-700"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {notifyReceiptFile
                            ? notifyReceiptFile.name
                            : 'Selecionar JPG, PNG, WEBP ou PDF (máx. 4 MB)'}
                        </span>
                      </span>
                      {notifyReceiptFile && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            setNotifyReceiptFile(null);
                          }}
                          className="shrink-0 cursor-pointer text-[11px] font-bold text-gold-800 hover:underline"
                        >
                          Remover
                        </button>
                      )}
                    </label>
                    <input
                      id="notify-receipt-file"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="sr-only"
                      onChange={(e) => handleReceiptFilePick(e, 'notify')}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={notifying}
                    className="gold-metallic-btn flex min-h-[46px] w-full cursor-pointer items-center justify-center rounded-md px-5 py-3 text-xs font-bold tracking-[0.06em] disabled:opacity-65"
                  >
                    {notifying
                      ? 'ENVIANDO PARA CONFERÊNCIA...'
                      : 'INFORMAR PAGAMENTO REALIZADO'}
                  </button>
                </form>
              ) : notifySuccess || paymentStatus === 'under_review' ? (
                <div
                  role="status"
                  className="rounded-xl border-2 border-orange-500/85 bg-orange-50 p-5 space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    {isActivelyLocating ? (
                      <div className="relative mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-orange-100 text-orange-600">
                        <span
                          aria-hidden="true"
                          className="absolute inset-0 animate-ping rounded-full bg-orange-400/30"
                        />
                        <Search
                          className="relative h-3.5 w-3.5 animate-pulse"
                          aria-hidden="true"
                        />
                      </div>
                    ) : (
                      <ClipboardCheck
                        className="mt-0.5 h-6 w-6 shrink-0 text-orange-500"
                        aria-hidden="true"
                      />
                    )}
                    <div className="space-y-1.5">
                      <p className="font-display text-sm font-bold text-orange-950">
                        {isActivelyLocating
                          ? 'Estamos localizando seu pagamento Pix.'
                          : 'Aguardando conferência manual pela administração'}
                      </p>
                      <p className="text-xs leading-relaxed text-orange-900">
                        {bankIntegrationConfigured ? (
                          <>
                            Seu pagamento de{' '}
                            <strong className="font-mono text-orange-950">
                              {formatBRL(amountCents)}
                            </strong>{' '}
                            está sendo verificado. Caso não seja localizado
                            automaticamente, a organização fará a conferência
                            manual no extrato do {bankName}.
                          </>
                        ) : (
                          <>
                            Seu aviso foi registrado e encaminhado diretamente
                            para conferência manual pela organização no extrato
                            da conta PJ do {bankName}.{' '}
                            <strong>Não é necessário pagar novamente.</strong>{' '}
                            Assim que for confirmado, esta tela será atualizada
                            automaticamente para{' '}
                            <strong className="text-emerald-800">
                              "Pagamento confirmado"
                            </strong>
                            .
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  {session?.hasReceipt && (
                    <p className="flex items-center gap-1.5 border-t border-orange-200 pt-2.5 text-[11px] font-semibold text-emerald-800">
                      <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Comprovante recebido de forma privada
                        {session.paymentReceiptOriginalName
                          ? `: ${session.paymentReceiptOriginalName}`
                          : '.'}
                      </span>
                    </p>
                  )}
                  <p className="text-[11px] font-medium text-orange-700">
                    Atualização automática ativa enquanto você permanece nesta
                    página.
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-gold-300/80 bg-ivory-100/70 p-5 space-y-2.5 text-xs leading-relaxed text-obsidian-800">
                  <p className="font-bold text-obsidian-950">
                    Como funciona a confirmação
                  </p>
                  <ol className="list-decimal space-y-2 pl-4">
                    <li>
                      Realize o Pix de{' '}
                      <strong className="font-mono text-obsidian-950">
                        {formatBRL(amountCents)}
                      </strong>{' '}
                      usando o QR Code ou Pix Copia e Cola acima.
                    </li>
                    <li>
                      O valor entra diretamente na conta PJ do{' '}
                      <strong className="text-obsidian-950">{bankName}</strong>{' '}
                      vinculada ao CNPJ oficial.
                    </li>
                    <li>
                      Assim que o recebimento for confirmado, seu status muda
                      automaticamente de{' '}
                      <strong className="text-obsidian-950">Pendente</strong>{' '}
                      para{' '}
                      <strong className="text-obsidian-950">
                        Pagamento confirmado
                      </strong>{' '}
                      nesta mesma tela.
                    </li>
                  </ol>
                </div>
              )}

              {session && paymentStatus !== 'paid' && (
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
                        <strong>Não pague novamente.</strong> Se você já efetuou
                        o Pix de{' '}
                        <strong className="font-mono">
                          {formatBRL(amountCents)}
                        </strong>
                        , anexe seu comprovante de forma privada e/ou informe o{' '}
                        <strong>EndToEnd ID</strong> para a organização localizar
                        e confirmar no extrato bancário.
                      </p>

                      {recoveryError && (
                        <p
                          role="alert"
                          className="rounded-md border border-amber-500 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-950"
                        >
                          {recoveryError}
                        </p>
                      )}

                      {recoverySuccessMsg && (
                        <p
                          role="status"
                          className="rounded-md border border-emerald-500 bg-emerald-50 px-3 py-2 text-[11px] font-medium text-emerald-950"
                        >
                          {recoverySuccessMsg}
                        </p>
                      )}

                      <div>
                        <label
                          htmlFor="recovery-e2e"
                          className="block text-[11px] font-bold text-gold-800"
                        >
                          EndToEnd ID / ID da transação (opcional)
                        </label>
                        <input
                          id="recovery-e2e"
                          type="text"
                          maxLength={64}
                          placeholder="Ex.: E182361202026..."
                          value={recoveryEndToEndId}
                          onChange={(e) => setRecoveryEndToEndId(e.target.value)}
                          className={inputClass}
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="recovery-payer"
                            className="block text-[11px] font-bold text-gold-800"
                          >
                            Titular pagador (opcional)
                          </label>
                          <input
                            id="recovery-payer"
                            type="text"
                            maxLength={80}
                            placeholder="Nome de quem pagou"
                            value={recoveryPayerName}
                            onChange={(e) => setRecoveryPayerName(e.target.value)}
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="recovery-bank"
                            className="block text-[11px] font-bold text-gold-800"
                          >
                            Banco usado (opcional)
                          </label>
                          <input
                            id="recovery-bank"
                            type="text"
                            maxLength={60}
                            placeholder="Ex.: Nubank, Itaú..."
                            value={recoveryPayerBank}
                            onChange={(e) => setRecoveryPayerBank(e.target.value)}
                            className={inputClass}
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="recovery-receipt-file"
                          className="block text-[11px] font-bold text-gold-800"
                        >
                          Comprovante Pix privado (JPG, PNG, WEBP ou PDF · máx. 4 MB)
                        </label>
                        <label
                          htmlFor="recovery-receipt-file"
                          className="mt-1.5 flex cursor-pointer items-center justify-between gap-2 rounded-md border border-dashed border-gold-400 bg-ivory-100/70 px-3 py-2 text-xs text-obsidian-900 hover:border-gold-600 hover:bg-white"
                        >
                          <span className="flex items-center gap-2 truncate">
                            <Paperclip
                              className="h-3.5 w-3.5 shrink-0 text-gold-700"
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              {recoveryReceiptFile
                                ? recoveryReceiptFile.name
                                : 'Anexar comprovante de forma segura'}
                            </span>
                          </span>
                          {recoveryReceiptFile && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                setRecoveryReceiptFile(null);
                              }}
                              className="shrink-0 cursor-pointer text-[11px] font-bold text-gold-800 hover:underline"
                            >
                              Remover
                            </button>
                          )}
                        </label>
                        <input
                          id="recovery-receipt-file"
                          type="file"
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          className="sr-only"
                          onChange={(e) => handleReceiptFilePick(e, 'recovery')}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="recovery-note"
                          className="block text-[11px] font-bold text-gold-800"
                        >
                          Data/hora aproximada ou observação (opcional)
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
                        disabled={recoverySubmitting}
                        className="gold-outline-btn flex w-full cursor-pointer items-center justify-center rounded-md px-4 py-2.5 text-xs font-bold disabled:opacity-60"
                      >
                        {recoverySubmitting
                          ? 'Enviando solicitação...'
                          : 'Enviar para localização e conferência'}
                      </button>

                      <p className="text-[10px] leading-snug text-gold-700">
                        O envio fica restrito apenas aos organizadores da Royal
                        Cup POA (nunca é publicado no site nem no GitHub) e não
                        confirma a inscrição sem conferência bancária real.
                      </p>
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
                    nesta página. Guarde o comprovante do seu banco para eventual
                    conferência.
                  </span>
                </p>
              </div>
            </aside>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
