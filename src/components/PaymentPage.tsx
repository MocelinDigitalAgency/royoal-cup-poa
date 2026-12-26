import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Lock,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type {
  PaymentCheckoutSession,
  PaymentStatus,
  PublicPaymentConfig,
  QrSvgData,
} from '../types';
import {
  formatBRL,
  isValidPixKeyValue,
  PAYMENT_STATUS_LABEL,
} from '../lib/payment';
import { isSafeHttpUrl } from '../lib/validation';
import { RoyalLogo } from './RoyalLogo';

interface PaymentPageProps {
  open: boolean;
  session: PaymentCheckoutSession | null;
  publicConfig: PublicPaymentConfig | null;
  onSessionChange: (next: PaymentCheckoutSession | null) => void;
  onStatusUpdated: (registrationId: string, nextStatus: PaymentStatus) => void;
  onBackToSite: () => void;
  onGoToRegistration: () => void;
}

const QR_REFRESH_SECONDS = 300; // 5 minutes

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
  const [rotatedMeta, setRotatedMeta] = useState<{
    pixConfigured: boolean;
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
  const [qrUnconfiguredConfirmed, setQrUnconfiguredConfirmed] = useState(false);

  const [copied, setCopied] = useState<'pix' | 'cnpj' | null>(null);
  const [payerName, setPayerName] = useState('');
  const [receiptRef, setReceiptRef] = useState('');
  const [payerBank, setPayerBank] = useState('');
  const [notifying, setNotifying] = useState(false);
  const [notifyError, setNotifyError] = useState('');
  const [notifySuccess, setNotifySuccess] = useState(false);

  const [lookupMode, setLookupMode] = useState<'name' | 'ref'>('name');
  const [lookupRef, setLookupRef] = useState('');
  const [lookupName, setLookupName] = useState('');
  const [lookupTeam, setLookupTeam] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState('');

  const amountCents =
    session?.amountCents ??
    rotatedMeta?.amountCents ??
    publicConfig?.feeCents ??
    4000;
  // Keep payload, SVG path, and PNG fallback strictly tied to the same source
  const activeSource = rotatedMeta?.pixPayload
    ? {
        pixPayload: rotatedMeta.pixPayload,
        qrSvg: rotatedMeta.qrSvg ?? null,
        qrDataUrl: rotatedMeta.qrDataUrl || '',
      }
    : session?.pixPayload
      ? {
          pixPayload: session.pixPayload,
          qrSvg: session.qrSvg ?? null,
          qrDataUrl: session.qrDataUrl || '',
        }
      : {
          pixPayload: publicConfig?.pixPayload || '',
          qrSvg: publicConfig?.qrSvg ?? null,
          qrDataUrl: publicConfig?.qrDataUrl || '',
        };
  const pixPayload = activeSource.pixPayload;
  const activeQrSvg =
    activeSource.qrSvg &&
    activeSource.qrSvg.size > 0 &&
    activeSource.qrSvg.path
      ? activeSource.qrSvg
      : null;
  const activeQrDataUrl = activeSource.qrDataUrl;
  const rotatedTxId = rotatedMeta?.txId || '';
  const pixConfigured = Boolean(
    (rotatedMeta?.pixConfigured ||
      session?.pixConfigured ||
      publicConfig?.pixConfigured) &&
      pixPayload,
  );
  const qrPngUrl = (() => {
    const params = new URLSearchParams();
    if (session?.refCode) params.set('ref', session.refCode);
    if (qrPngVersion > 0) params.set('v', String(qrPngVersion));
    const qs = params.toString();
    return `/api/payment/qrcode.png${qs ? `?${qs}` : ''}`;
  })();
  const cnpjFormatted =
    session?.cnpjFormatted ||
    rotatedMeta?.cnpjFormatted ||
    publicConfig?.cnpjFormatted ||
    '';
  const merchantName =
    session?.merchantName ||
    rotatedMeta?.merchantName ||
    publicConfig?.merchantName ||
    'Royal Cup POA';
  const bankName =
    session?.bankName ||
    rotatedMeta?.bankName ||
    publicConfig?.bankName ||
    'Nubank PJ';
  const merchantCity =
    session?.merchantCity ||
    rotatedMeta?.merchantCity ||
    publicConfig?.merchantCity ||
    'Porto Alegre';
  const checkoutUrl = session?.checkoutUrl || publicConfig?.checkoutUrl || '';
  const safeCheckoutUrl = isSafeHttpUrl(checkoutUrl) ? checkoutUrl : '';
  const debitCardEnabled = Boolean(
    (session?.debitCardEnabled ?? publicConfig?.debitCardEnabled) &&
      safeCheckoutUrl,
  );
  const paymentStatus: PaymentStatus =
    session?.paymentStatus ?? 'awaiting_payment';

  const fetchFreshQrCode = useCallback(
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
          setQrError(true);
          return;
        }
        const data = (await res.json()) as {
          pixConfigured?: boolean;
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
        if (data.pixConfigured && data.pixPayload) {
          setRotatedMeta({
            pixConfigured: true,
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
          setQrUnconfiguredConfirmed(false);
          setQrImgFailed(false);
          setQrPngVersion((v) => v + 1);
        } else if (data.pixConfigured === false) {
          setRotatedMeta({
            pixConfigured: false,
            pixPayload: '',
            qrSvg: null,
            qrDataUrl: '',
            txId: '',
          });
          setQrUnconfiguredConfirmed(true);
        }
        setSecondsLeft(
          showNotice
            ? QR_REFRESH_SECONDS
            : typeof data.remainingSeconds === 'number' &&
                data.remainingSeconds > 0
              ? data.remainingSeconds
              : QR_REFRESH_SECONDS,
        );
        if (showNotice) {
          setQrUpdatedMsg('Novo QR Code gerado! Contagem reiniciada para 05:00.');
          window.setTimeout(() => {
            setQrUpdatedMsg('');
          }, 3000);
        }
      } catch {
        setQrError(true);
        setSecondsLeft(QR_REFRESH_SECONDS);
      } finally {
        setRefreshingQr(false);
      }
    },
    [session?.refCode],
  );

  // Fetch a fresh rotating QR code whenever /pagamento opens or athlete changes
  useEffect(() => {
    if (!open || paymentStatus === 'paid') return;
    void fetchFreshQrCode(false);
  }, [open, paymentStatus, fetchFreshQrCode]);

  // Countdown every second and auto-refresh every 5 minutes
  useEffect(() => {
    if (!open || !pixConfigured || paymentStatus === 'paid') return;

    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          void fetchFreshQrCode(true);
          return QR_REFRESH_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [open, pixConfigured, paymentStatus, fetchFreshQrCode]);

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
  }, [session?.registrationId, session?.paymentStatus]);

  // Live status check every 6 seconds while waiting for bank/organizer confirmation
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
        };
        if (
          !cancelled &&
          data.ok &&
          data.paymentStatus &&
          data.paymentStatus !== session.paymentStatus
        ) {
          onStatusUpdated(session.registrationId, data.paymentStatus);
        }
      } catch {
        // Ignore transient network errors and retry on next poll
      }
    }

    void checkStatus();
    const interval = window.setInterval(() => {
      void checkStatus();
    }, 6000);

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
      const body =
        lookupMode === 'ref'
          ? { refCode: lookupRef.trim() }
          : { fullName: lookupName.trim(), teamName: lookupTeam.trim() };

      const response = await fetch('/api/payments/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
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

  async function handleNotifyPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !session.paymentToken) return;

    const cleanPayer = payerName.trim();
    const cleanPixKey = receiptRef.trim();
    const cleanBank = payerBank.trim();
    if (cleanPayer.length < 3) {
      setNotifyError('Informe o nome do titular que efetuou o Pix.');
      return;
    }
    if (!isValidPixKeyValue(cleanPixKey)) {
      setNotifyError(
        'Não escreva "chave selecionada" ou o tipo da chave. Digite a própria chave Pix utilizada (CPF, CNPJ, e-mail, celular com DDD ou chave aleatória UUID).',
      );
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
            receiptRef: cleanPixKey,
            payerBank: cleanBank,
          }),
        },
      );
      const data = (await response.json()) as {
        ok?: boolean;
        paymentStatus?: PaymentStatus;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        setNotifyError(
          data.error || 'Não foi possível registrar o aviso de pagamento.',
        );
        return;
      }
      setNotifySuccess(true);
      onStatusUpdated(
        session.registrationId,
        data.paymentStatus ?? 'under_review',
      );
    } catch {
      setNotifyError('Erro de conexão ao enviar aviso. Tente novamente.');
    } finally {
      setNotifying(false);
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

                <div className="grid grid-cols-2 gap-4 border-t border-gold-300/60 pt-5 sm:grid-cols-4">
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.06em] text-gold-700 uppercase">
                      Protocolo
                    </p>
                    <p className="mt-1 font-mono text-sm font-bold text-obsidian-950">
                      {session.refCode || '—'}
                    </p>
                  </div>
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
                    <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-bold text-gold-800">
                      {paymentStatus === 'paid' ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-gold-700" aria-hidden="true" />
                      ) : (
                        <Clock className="h-4 w-4 shrink-0 text-gold-600" aria-hidden="true" />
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
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setLookupMode('name');
                          setLookupError('');
                        }}
                        className={`cursor-pointer rounded px-3 py-1 text-[11px] font-bold transition-colors ${
                          lookupMode === 'name'
                            ? 'bg-gold-400 text-obsidian-950'
                            : 'border border-gold-300 bg-white text-gold-800 hover:border-gold-600'
                        }`}
                      >
                        Nome + Equipe
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLookupMode('ref');
                          setLookupError('');
                        }}
                        className={`cursor-pointer rounded px-3 py-1 text-[11px] font-bold transition-colors ${
                          lookupMode === 'ref'
                            ? 'bg-gold-400 text-obsidian-950'
                            : 'border border-gold-300 bg-white text-gold-800 hover:border-gold-600'
                        }`}
                      >
                        Protocolo
                      </button>
                    </div>
                  </div>

                  {lookupError && (
                    <p
                      role="alert"
                      className="rounded-md border border-gold-600 bg-white px-3 py-2 text-xs font-medium text-obsidian-950"
                    >
                      {lookupError}
                    </p>
                  )}

                  {lookupMode === 'name' ? (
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
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                      <div className="sm:col-span-9">
                        <label
                          htmlFor="lookup-ref"
                          className="block text-[11px] font-bold tracking-[0.05em] text-gold-800"
                        >
                          Protocolo da inscrição
                        </label>
                        <input
                          id="lookup-ref"
                          type="text"
                          required
                          placeholder="Ex.: RCA1B2C3D4"
                          value={lookupRef}
                          onChange={(e) => setLookupRef(e.target.value.toUpperCase())}
                          className={`${inputClass} font-mono`}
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
                  )}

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

          {/* Main Grid: Rotating 5-Minute Pix QR Code + Debit Card + Manual Confirmation */}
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
                  Renova a cada 5 min
                </span>
              </div>

              {pixConfigured ? (
                <>
                  {/* 5-minute auto-refresh security bar */}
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
                      onClick={() => void fetchFreshQrCode(true)}
                      className="cursor-pointer font-bold text-gold-800 underline decoration-gold-400 underline-offset-4 hover:text-obsidian-950 disabled:opacity-60"
                    >
                      Atualizar agora
                    </button>
                  </div>

                  {qrUpdatedMsg && (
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
                              void fetchFreshQrCode(true);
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
                        {rotatedTxId && (
                          <p className="font-mono text-[10px] text-gold-700">
                            Código da janela atual: {rotatedTxId}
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
              ) : qrError && !qrUnconfiguredConfirmed ? (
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
                    onClick={() => void fetchFreshQrCode(true)}
                    className="gold-metallic-btn inline-flex cursor-pointer items-center gap-2 rounded-md px-4 py-2 text-xs font-bold disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshingQr ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Tentar novamente</span>
                  </button>
                </div>
              ) : !qrUnconfiguredConfirmed && refreshingQr ? (
                <div className="flex items-center gap-3 rounded-xl border border-gold-400/70 bg-ivory-100/80 p-5 text-sm font-medium text-obsidian-800">
                  <RefreshCw
                    className="h-4 w-4 animate-spin text-gold-700"
                    aria-hidden="true"
                  />
                  <span>Carregando QR Code do Pix...</span>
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
                    painel administrativo, o QR Code (atualizado a cada 5
                    minutos) e o código Pix Copia e Cola de{' '}
                    <strong className="font-mono text-obsidian-950">
                      {formatBRL(amountCents)}
                    </strong>{' '}
                    serão exibidos automaticamente nesta página.
                  </p>
                  <button
                    type="button"
                    disabled={refreshingQr}
                    onClick={() => void fetchFreshQrCode(true)}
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

              {paymentStatus === 'paid' && session ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-xl border-2 border-gold-500 bg-ivory-200/80 p-5 space-y-2.5"
                >
                  <p className="flex items-start gap-2 text-sm font-bold text-obsidian-950">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-gold-700" aria-hidden="true" />
                    <span>
                      Pagamento realizado e inscrição concluída com sucesso!
                    </span>
                  </p>
                  <p className="text-xs leading-relaxed text-obsidian-800">
                    O crédito de{' '}
                    <strong className="font-mono text-obsidian-950">
                      {formatBRL(amountCents)}
                    </strong>{' '}
                    foi confirmado na conta PJ do {bankName} e a participação de{' '}
                    <strong className="text-obsidian-950">
                      {session.athleteName}
                    </strong>{' '}
                    pela equipe{' '}
                    <strong className="text-obsidian-950">
                      {session.teamName}
                    </strong>{' '}
                    está oficialmente concluída.
                  </p>
                </div>
              ) : session?.paymentToken && !notifySuccess ? (
                <form onSubmit={handleNotifyPayment} className="space-y-4">
                  <p className="text-xs leading-relaxed text-obsidian-800">
                    Não há confirmação automática. Após realizar o Pix de{' '}
                    <strong className="font-mono text-obsidian-950">
                      {formatBRL(amountCents)}
                    </strong>{' '}
                    para a conta PJ do {bankName}, avise a organização abaixo
                    para agilizar a conferência bancária.
                  </p>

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
                      Chave Pix utilizada (digite a própria chave) *
                    </label>
                    <input
                      id="receipt-ref"
                      type="text"
                      required
                      maxLength={80}
                      placeholder="Ex.: 123.456.789-00, seu@email.com ou (51) 99999-9999"
                      value={receiptRef}
                      onChange={(e) => {
                        setReceiptRef(e.target.value);
                        if (notifyError) setNotifyError('');
                      }}
                      className={inputClass}
                    />
                    <p className="mt-1 text-[11px] leading-snug text-gold-700">
                      Insira exatamente a chave usada (CPF, CNPJ, e-mail, celular
                      com DDD ou chave aleatória UUID). Não escreva "chave
                      selecionada".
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
                  className="rounded-xl border border-gold-500 bg-ivory-200/75 p-5 space-y-2"
                >
                  <p className="text-sm font-bold text-obsidian-950">
                    Aguardando conferência bancária
                  </p>
                  <p className="text-xs leading-relaxed text-obsidian-800">
                    Seu aviso foi registrado. Assim que o valor de{' '}
                    <strong className="font-mono text-obsidian-950">
                      {formatBRL(amountCents)}
                    </strong>{' '}
                    for confirmado na conta PJ do {bankName}, esta tela exibirá
                    automaticamente{' '}
                    <strong className="text-obsidian-950">
                      "Pagamento realizado e inscrição concluída com sucesso!"
                    </strong>
                  </p>
                  <p className="pt-1 text-[11px] font-medium text-gold-700">
                    Verificando atualização automaticamente em tempo real...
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
                      usando o QR Code (que atualiza a cada 5 minutos) ou Copia
                      e Cola acima.
                    </li>
                    <li>
                      O valor entra diretamente na conta PJ do{' '}
                      <strong className="text-obsidian-950">{bankName}</strong>{' '}
                      vinculada ao CNPJ oficial.
                    </li>
                    <li>
                      Os administradores conferem o extrato bancário e alteram
                      seu status de{' '}
                      <strong className="text-obsidian-950">Pendente</strong>{' '}
                      para{' '}
                      <strong className="text-obsidian-950">Confirmado</strong>.
                    </li>
                  </ol>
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
        </div>
      </main>
    </div>
  );
}
