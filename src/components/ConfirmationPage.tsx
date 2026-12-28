import type { CSSProperties } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FileCheck2,
  Home,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { formatBRL } from '../lib/payment';
import { RoyalLogo } from './RoyalLogo';

export interface VerifiedConfirmationData {
  registrationId: string;
  paymentToken?: string;
  refCode: string;
  athleteName: string;
  teamName: string;
  jerseyNumber: number;
  championship: string;
  amountCents: number;
  paymentStatus: 'paid';
  registrationStatus: 'approved';
  paymentConfirmedAt?: string | null;
  paymentTransactionId?: string | null;
}

interface ConfirmationPageProps {
  open: boolean;
  loading: boolean;
  error: string;
  canRetry?: boolean;
  data: VerifiedConfirmationData | null;
  onRetry?: () => void;
  onViewRegistration: () => void;
  onBackHome: () => void;
}

interface ConfettiSpec {
  id: number;
  left: string;
  delay: string;
  duration: string;
  width: number;
  height: number;
  drift: string;
  rot: string;
  tone: string;
}

const GOLD_CONFETTI: ConfettiSpec[] = [
  { id: 1, left: '6%', delay: '0s', duration: '5.6s', width: 7, height: 12, drift: '22px', rot: '220deg', tone: '#EED06B' },
  { id: 2, left: '14%', delay: '1.1s', duration: '6.2s', width: 6, height: 10, drift: '-18px', rot: '290deg', tone: '#CAA02A' },
  { id: 3, left: '22%', delay: '0.4s', duration: '5.8s', width: 8, height: 8, drift: '26px', rot: '180deg', tone: '#F8E59D' },
  { id: 4, left: '31%', delay: '2.0s', duration: '6.5s', width: 6, height: 13, drift: '-22px', rot: '310deg', tone: '#D4A63B' },
  { id: 5, left: '41%', delay: '0.8s', duration: '5.4s', width: 7, height: 11, drift: '14px', rot: '245deg', tone: '#EED06B' },
  { id: 6, left: '52%', delay: '1.7s', duration: '6.1s', width: 6, height: 9, drift: '-16px', rot: '260deg', tone: '#F8E59D' },
  { id: 7, left: '63%', delay: '0.3s', duration: '5.9s', width: 8, height: 12, drift: '20px', rot: '200deg', tone: '#CAA02A' },
  { id: 8, left: '72%', delay: '2.3s', duration: '6.4s', width: 6, height: 10, drift: '-24px', rot: '330deg', tone: '#EED06B' },
  { id: 9, left: '81%', delay: '1.0s', duration: '5.7s', width: 7, height: 12, drift: '18px', rot: '275deg', tone: '#F8E59D' },
  { id: 10, left: '89%', delay: '1.9s', duration: '6.0s', width: 6, height: 9, drift: '-20px', rot: '215deg', tone: '#D4A63B' },
  { id: 11, left: '94%', delay: '0.6s', duration: '5.5s', width: 7, height: 11, drift: '-14px', rot: '250deg', tone: '#EED06B' },
  { id: 12, left: '47%', delay: '2.8s', duration: '6.3s', width: 5, height: 10, drift: '24px', rot: '300deg', tone: '#CAA02A' },
];

export function ConfirmationPage({
  open,
  loading,
  error,
  canRetry = false,
  data,
  onRetry,
  onViewRegistration,
  onBackHome,
}: ConfirmationPageProps) {
  if (!open) return null;

  const isVerifiedApproved =
    Boolean(data) &&
    data?.paymentStatus === 'paid' &&
    data?.registrationStatus === 'approved';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Confirmação oficial de inscrição Royal Cup POA"
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[#080704] text-white"
    >
      {/* Subtle radial gold stadium atmosphere */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(212,166,59,0.16)_0%,rgba(12,9,3,0.92)_52%,#080704_100%)]"
      />

      {/* Subtle falling golden confetti (verified approved state only) */}
      {isVerifiedApproved && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 h-[460px] overflow-hidden"
        >
          {GOLD_CONFETTI.map((piece) => {
            const style = {
              left: piece.left,
              width: `${piece.width}px`,
              height: `${piece.height}px`,
              backgroundColor: piece.tone,
              animationDelay: piece.delay,
              animationDuration: piece.duration,
              '--confetti-drift': piece.drift,
              '--confetti-rot': piece.rot,
            } as CSSProperties;
            return (
              <span
                key={piece.id}
                style={style}
                className="royal-confetti-piece absolute -top-4 rounded-[2px] opacity-0"
              />
            );
          })}
        </div>
      )}

      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6 sm:py-14">
        <div className="w-full max-w-[680px] space-y-8">
          {/* Official Royal Cup POA Emblem */}
          <div className="flex flex-col items-center gap-3 text-center">
            <RoyalLogo size="lg" />
            <p className="font-display text-xs font-bold tracking-[0.22em] text-gold-300 uppercase">
              Royal Cup POA
            </p>
          </div>

          {loading ? (
            <section
              role="status"
              className="rounded-3xl border border-[#D4A63B]/35 bg-[#110E08]/95 px-6 py-12 text-center shadow-2xl sm:px-10 space-y-4"
            >
              <RefreshCw
                className="mx-auto h-8 w-8 animate-spin text-gold-300"
                aria-hidden="true"
              />
              <h1 className="font-display text-xl font-bold tracking-[0.06em] text-white uppercase">
                Validando sua inscrição
              </h1>
              <p className="mx-auto max-w-md text-sm text-zinc-300">
                Consultando a aprovação oficial do seu pagamento no banco de dados
                da Royal Cup POA...
              </p>
            </section>
          ) : !isVerifiedApproved || !data ? (
            <section
              role="alert"
              className="rounded-3xl border border-[#D4A63B]/35 bg-[#110E08]/95 px-6 py-10 text-center shadow-2xl sm:px-10 space-y-5"
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-red-500/50 bg-red-500/10 text-red-400">
                <AlertCircle className="h-7 w-7" aria-hidden="true" />
              </div>
              <div className="space-y-2">
                <h1 className="font-display text-xl font-bold tracking-[0.04em] text-white uppercase">
                  Confirmação indisponível
                </h1>
                <p className="mx-auto max-w-md text-sm leading-relaxed text-zinc-300">
                  {error ||
                    'Esta página de confirmação só pode ser exibida após a aprovação do pagamento pela administração da Royal Cup POA.'}
                </p>
              </div>
              <div className="flex flex-col justify-center gap-3 pt-2 sm:flex-row">
                {canRetry && onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="gold-metallic-btn inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl px-6 py-3 text-xs font-bold tracking-[0.06em] whitespace-nowrap"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    <span>TENTAR NOVAMENTE</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onViewRegistration}
                  className={
                    canRetry && onRetry
                      ? 'inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#D4A63B]/45 bg-transparent px-6 py-3 text-xs font-bold tracking-[0.06em] text-gold-200 transition-colors hover:border-[#D4A63B] hover:bg-white/5 whitespace-nowrap'
                      : 'gold-metallic-btn inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl px-6 py-3 text-xs font-bold tracking-[0.06em] whitespace-nowrap'
                  }
                >
                  <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                  <span>CONSULTAR MINHA INSCRIÇÃO</span>
                </button>
                <button
                  type="button"
                  onClick={onBackHome}
                  className="inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#D4A63B]/45 bg-transparent px-6 py-3 text-xs font-bold tracking-[0.06em] text-gold-200 transition-colors hover:border-[#D4A63B] hover:bg-white/5 whitespace-nowrap"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>VOLTAR À PÁGINA INICIAL</span>
                </button>
              </div>
            </section>
          ) : (
            <section className="rounded-3xl border border-[#D4A63B]/45 bg-[#110E08]/95 px-6 py-9 shadow-[0_24px_70px_-20px_rgba(0,0,0,0.85)] sm:px-10 sm:py-11 space-y-8">
              {/* Top Confirmation Hero */}
              <div className="text-center space-y-4">
                <div className="animate-confirm-icon relative mx-auto flex h-20 w-20 items-center justify-center rounded-full border-2 border-emerald-400/80 bg-emerald-500/15 shadow-[0_0_32px_rgba(16,185,129,0.28)]">
                  <span
                    aria-hidden="true"
                    className="absolute -inset-2 rounded-full border border-emerald-400/25"
                  />
                  <CheckCircle2
                    className="h-11 w-11 text-emerald-400"
                    aria-hidden="true"
                  />
                </div>

                <div className="space-y-2.5 pt-1">
                  <h1 className="font-display text-2xl font-bold tracking-[0.06em] text-emerald-400 uppercase text-balance sm:text-3xl">
                    PAGAMENTO CONFIRMADO!
                  </h1>
                  <p className="font-display text-lg font-bold tracking-[0.04em] text-gold-200 uppercase text-balance sm:text-xl">
                    INSCRIÇÃO CONCLUÍDA COM SUCESSO!
                  </p>
                </div>

                <div className="mx-auto max-w-lg space-y-3 pt-1 text-sm leading-relaxed text-zinc-200 sm:text-base">
                  <p className="font-semibold text-white">
                    Obrigado por fazer parte da Royal Cup POA!
                  </p>
                  <p className="text-zinc-300">
                    Sua vaga está garantida. Prepare-se para viver uma experiência
                    única, defender as cores da sua equipe e mostrar seu talento
                    dentro de campo.
                  </p>
                  <p className="pt-2 font-display text-base font-bold tracking-[0.1em] text-gold-300 uppercase sm:text-lg">
                    NOS VEMOS EM CAMPO! ⚽
                  </p>
                </div>
              </div>

              {/* Hairline Gold Divider */}
              <div className="h-px bg-gradient-to-r from-transparent via-[#D4A63B]/55 to-transparent" />

              {/* Individual Registration Summary */}
              <div className="space-y-4">
                <h2 className="text-center font-display text-xs font-bold tracking-[0.16em] text-gold-300 uppercase">
                  Resumo individual da inscrição
                </h2>

                <dl className="grid grid-cols-1 gap-x-6 gap-y-4 rounded-2xl border border-[#D4A63B]/25 bg-white/[0.03] p-5 sm:grid-cols-2 sm:p-6">
                  <div>
                    <dt className="text-[11px] font-semibold tracking-[0.08em] text-zinc-400 uppercase">
                      Nome do atleta
                    </dt>
                    <dd className="mt-1 text-sm font-bold text-white sm:text-base">
                      {data.athleteName}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] font-semibold tracking-[0.08em] text-zinc-400 uppercase">
                      Equipe
                    </dt>
                    <dd className="mt-1 text-sm font-bold text-white sm:text-base">
                      {data.teamName}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] font-semibold tracking-[0.08em] text-zinc-400 uppercase">
                      Número da camiseta
                    </dt>
                    <dd className="mt-1 font-mono text-sm font-bold tabular-nums text-gold-200 sm:text-base">
                      #{data.jerseyNumber}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] font-semibold tracking-[0.08em] text-zinc-400 uppercase">
                      Campeonato
                    </dt>
                    <dd className="mt-1 text-sm font-bold text-white sm:text-base">
                      {data.championship || 'Royal Cup POA'}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] font-semibold tracking-[0.08em] text-zinc-400 uppercase">
                      Valor pago
                    </dt>
                    <dd className="mt-1 font-mono text-sm font-bold tabular-nums text-white sm:text-base">
                      {formatBRL(data.amountCents)}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] font-semibold tracking-[0.08em] text-zinc-400 uppercase">
                      Número da inscrição
                    </dt>
                    <dd className="mt-1 font-mono text-sm font-bold tabular-nums text-gold-300 sm:text-base">
                      {data.refCode}
                    </dd>
                  </div>

                  <div className="border-t border-white/10 pt-4 sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                    <dt className="text-[11px] font-semibold tracking-[0.08em] text-zinc-400 uppercase">
                      Status
                    </dt>
                    <dd className="inline-flex items-center gap-1.5 text-sm font-bold tracking-[0.08em] text-emerald-400 uppercase">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>CONFIRMADO</span>
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col gap-3 pt-1 sm:flex-row">
                <button
                  type="button"
                  onClick={onViewRegistration}
                  className="gold-metallic-btn flex min-h-[48px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-6 py-3 text-xs font-bold tracking-[0.08em] whitespace-nowrap"
                >
                  <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>VER MINHA INSCRIÇÃO</span>
                </button>
                <button
                  type="button"
                  onClick={onBackHome}
                  className="flex min-h-[48px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#D4A63B]/55 bg-white/[0.03] px-6 py-3 text-xs font-bold tracking-[0.08em] text-gold-200 transition-colors hover:border-[#D4A63B] hover:bg-white/[0.08] hover:text-white whitespace-nowrap"
                >
                  <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>VOLTAR À PÁGINA INICIAL</span>
                </button>
              </div>

              {/* Quiet Security Footer */}
              <p className="flex items-center justify-center gap-1.5 text-xs text-zinc-400">
                <Lock className="h-3.5 w-3.5 shrink-0 text-gold-400" aria-hidden="true" />
                <span>Confirmação validada no banco de dados oficial · Royal Cup POA</span>
              </p>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
