import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import type { AthleteRegistration, Team } from '../types';
import { formatBRL } from '../lib/payment';
import {
  formatPhoneBR,
  normalizeText,
  validateAthleteRegistration,
  type RegistrationFormInput,
} from '../lib/validation';

interface RegistrationSectionProps {
  registrationOpen: boolean;
  feeCents: number;
  teams: Team[];
  registrations: AthleteRegistration[];
  onSubmitRegistration: (data: {
    fullName: string;
    age: number;
    phone: string;
    jerseyNumber: number;
    teamName: string;
    acceptedRegulation: boolean;
    acceptedPrivacy: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onOpenPayment: () => void;
  onOpenPrivacy: () => void;
}

const INITIAL_FORM: RegistrationFormInput = {
  fullName: '',
  age: '',
  phone: '',
  jerseyNumber: '',
  teamName: '',
  acceptedRegulation: false,
  acceptedPrivacy: false,
};

export function RegistrationSection({
  registrationOpen,
  feeCents,
  teams,
  registrations,
  onSubmitRegistration,
  onOpenPayment,
  onOpenPrivacy,
}: RegistrationSectionProps) {
  const formattedFee = formatBRL(feeCents);
  const [form, setForm] = useState<RegistrationFormInput>(INITIAL_FORM);
  const [errors, setErrors] = useState<
    Partial<Record<keyof RegistrationFormInput | 'general', string>>
  >({});
  const [submittedSuccess, setSubmittedSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ageTouched, setAgeTouched] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  const trimmedAge = form.age.trim();
  const isUnderage =
    trimmedAge.length > 0 &&
    /^\d+$/.test(trimmedAge) &&
    Number(trimmedAge) < 18;
  const showLiveUnderageWarning =
    isUnderage && (trimmedAge.length >= 2 || trimmedAge === '0' || ageTouched);

  const teamSuggestions = useMemo(
    () =>
      teams
        .filter((t) => t.status !== 'declined')
        .map((t) => t.name)
        .sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [teams],
  );

  const reservedJerseysForTeam = useMemo(() => {
    const normTeam = normalizeText(form.teamName);
    if (!normTeam) return [];
    return registrations
      .filter(
        (item) =>
          item.status !== 'declined' &&
          normalizeText(item.teamName) === normTeam,
      )
      .map((item) => item.jerseyNumber)
      .sort((a, b) => a - b);
  }, [form.teamName, registrations]);

  function handleChange<K extends keyof RegistrationFormInput>(
    field: K,
    value: RegistrationFormInput[K],
  ) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined, general: undefined }));
    if (submittedSuccess) setSubmittedSuccess(false);
  }

  function focusFirstError(
    nextErrors: Partial<Record<keyof RegistrationFormInput | 'general', string>>,
  ) {
    const fieldOrder: Array<{
      key: keyof RegistrationFormInput;
      id: string;
    }> = [
      { key: 'fullName', id: 'reg-fullName' },
      { key: 'age', id: 'reg-age' },
      { key: 'phone', id: 'reg-phone' },
      { key: 'teamName', id: 'reg-teamName' },
      { key: 'jerseyNumber', id: 'reg-jersey' },
      { key: 'acceptedRegulation', id: 'reg-regulation' },
      { key: 'acceptedPrivacy', id: 'reg-privacy' },
    ];

    window.setTimeout(() => {
      const firstInvalid = fieldOrder.find((item) => Boolean(nextErrors[item.key]));
      if (firstInvalid) {
        const el = document.getElementById(firstInvalid.id);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          if (typeof el.focus === 'function') el.focus({ preventScroll: true });
          return;
        }
      }
      if (errorBannerRef.current) {
        errorBannerRef.current.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      } else {
        formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 30);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!registrationOpen) {
      const closedErr = { general: 'As inscrições estão encerradas no momento.' };
      setErrors(closedErr);
      focusFirstError(closedErr);
      return;
    }

    // Validate field formats locally; duplicate phone/athlete/jersey checks are enforced authoritatively by the server
    const validation = validateAthleteRegistration(form, []);
    if (!validation.valid) {
      setErrors(validation.errors);
      setSubmittedSuccess(false);
      focusFirstError(validation.errors);
      return;
    }

    setSubmitting(true);
    try {
      const result = await onSubmitRegistration({
        fullName: form.fullName.trim(),
        age: Number(form.age),
        phone: form.phone,
        jerseyNumber: Number(form.jerseyNumber),
        teamName: form.teamName.trim(),
        acceptedRegulation: form.acceptedRegulation,
        acceptedPrivacy: form.acceptedPrivacy,
      });

      if (!result.ok) {
        const serverErr = {
          general:
            result.error ||
            'Não foi possível concluir sua inscrição. Tente novamente.',
        };
        setErrors(serverErr);
        focusFirstError(serverErr);
        return;
      }

      setErrors({});
      setForm(INITIAL_FORM);
      setAgeTouched(false);
      setSubmittedSuccess(true);
    } finally {
      setSubmitting(false);
    }
  }

  const inputBaseClass =
    'mt-2 w-full rounded-md border border-gold-300 bg-ivory-100/60 px-4 py-3 text-sm text-obsidian-900 placeholder:text-gold-700/65 transition-colors focus:border-gold-600 focus:bg-white focus:outline-none';

  return (
    <section id="inscricoes" className="relative bg-white py-24 sm:py-28">
      <div className="royal-divider mx-auto max-w-[1280px]" />

      <div className="mx-auto mt-20 max-w-[1280px] px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-14">
          <div className="lg:col-span-5">
            <p className="text-xs font-semibold tracking-[0.2em] text-gold-700">
              Sistema oficial de inscrições
            </p>
            <h2
              className="mt-3 font-display text-balance font-bold tracking-[0.03em] gold-gradient-text"
              style={{ fontSize: 'clamp(1.75rem, 3vw, 2.5rem)', lineHeight: 1.18 }}
            >
              Garanta seu lugar na disputa pela coroa
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-obsidian-800">
              Preencha seus dados oficiais para solicitar participação na{' '}
              <strong className="font-bold text-obsidian-950">
                Royal Cup POA
              </strong>
              . Nosso sistema realiza validações automáticas para assegurar a
              integridade da competição.
            </p>

            <div className="mt-8 space-y-5 border-t border-gold-300/65 pt-7">
              <div className="flex items-start gap-3">
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0 text-gold-600"
                  aria-hidden="true"
                />
                <p className="text-sm text-obsidian-800">
                  <strong className="font-bold text-obsidian-950">
                    Classificação etária obrigatória:
                  </strong>{' '}
                  inscrições bloqueadas automaticamente para menores de 18 anos.
                </p>
              </div>

              <div className="flex items-start gap-3">
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0 text-gold-600"
                  aria-hidden="true"
                />
                <p className="text-sm text-obsidian-800">
                  <strong className="font-bold text-obsidian-950">
                    Numeração exclusiva por equipe:
                  </strong>{' '}
                  o sistema impede números de camiseta duplicados dentro do mesmo
                  time.
                </p>
              </div>

              <div className="flex items-start gap-3">
                <CreditCard
                  className="mt-0.5 h-4 w-4 shrink-0 text-gold-600"
                  aria-hidden="true"
                />
                <p className="text-sm text-obsidian-800">
                  <strong className="font-bold text-obsidian-950">
                    Taxa de inscrição: {formattedFee} por atleta.
                  </strong>{' '}
                  Ao confirmar o cadastro, você será direcionado automaticamente
                  para a página de pagamento seguro com envio direto para a conta
                  CNPJ da organização.
                </p>
              </div>

              <div className="flex items-start gap-3">
                <Lock
                  className="mt-0.5 h-4 w-4 shrink-0 text-gold-600"
                  aria-hidden="true"
                />
                <p className="text-sm text-obsidian-800">
                  <strong className="font-bold text-obsidian-950">
                    Proteção de dados (LGPD):
                  </strong>{' '}
                  seu celular nunca é exibido publicamente; o acesso é restrito
                  à organização.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="royal-panel rounded-xl p-6 sm:p-9">
              {!registrationOpen ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <Lock className="h-10 w-10 text-gold-600" aria-hidden="true" />
                  <h3 className="mt-4 font-display text-xl font-bold text-obsidian-900">
                    Inscrições temporariamente encerradas
                  </h3>
                  <p className="mt-2 max-w-md text-sm leading-relaxed text-obsidian-800">
                    A organização encerrou o recebimento de novas inscrições para
                    esta etapa. Em caso de dúvida, entre em contato pelos canais
                    oficiais.
                  </p>
                  <a
                    href="#contato"
                    className="gold-outline-btn mt-6 inline-flex items-center rounded-md px-6 py-2.5 text-xs font-semibold"
                  >
                    Ir para contato
                  </a>
                </div>
              ) : (
                <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-5">
                  {submittedSuccess && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-start gap-3 rounded-lg border border-gold-500 bg-ivory-200/70 p-4 text-sm text-obsidian-950"
                    >
                      <CheckCircle2
                        className="mt-0.5 h-5 w-5 shrink-0 text-gold-700"
                        aria-hidden="true"
                      />
                      <p className="font-medium leading-relaxed">
                        Inscrição recebida com sucesso! Você está um passo mais
                        perto de disputar a Royal Cup POA.
                      </p>
                    </div>
                  )}

                  {errors.general && (
                    <div
                      role="alert"
                      className="flex items-start gap-3 rounded-lg border border-gold-600 bg-ivory-100 p-4 text-sm text-obsidian-950"
                    >
                      <AlertTriangle
                        className="mt-0.5 h-5 w-5 shrink-0 text-gold-700"
                        aria-hidden="true"
                      />
                      <p>{errors.general}</p>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="reg-fullName"
                      className="block text-xs font-bold tracking-[0.05em] text-gold-800"
                    >
                      Nome completo do atleta *
                    </label>
                    <input
                      id="reg-fullName"
                      type="text"
                      required
                      maxLength={100}
                      autoComplete="name"
                      placeholder="Ex.: Nome e sobrenome completos"
                      value={form.fullName}
                      onChange={(e) => handleChange('fullName', e.target.value)}
                      className={inputBaseClass}
                      aria-invalid={Boolean(errors.fullName)}
                    />
                    {errors.fullName && (
                      <p className="mt-1.5 text-xs font-medium text-gold-800">
                        {errors.fullName}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="reg-age"
                        className="block text-xs font-bold tracking-[0.05em] text-gold-800"
                      >
                        Idade (mínimo 18 anos) *
                      </label>
                      <input
                        id="reg-age"
                        type="text"
                        required
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={2}
                        autoComplete="off"
                        placeholder="Ex.: 25"
                        value={form.age}
                        onChange={(e) => {
                          const digitsOnly = e.target.value
                            .replace(/\D/g, '')
                            .slice(0, 2);
                          handleChange('age', digitsOnly);
                        }}
                        onBlur={() => setAgeTouched(true)}
                        className={`${inputBaseClass} font-mono tabular-nums`}
                        aria-invalid={Boolean(errors.age || showLiveUnderageWarning)}
                      />
                      {(errors.age || showLiveUnderageWarning) && (
                        <p className="mt-1.5 text-xs font-medium text-gold-800">
                          {errors.age ||
                            'Inscrição bloqueada: a participação na Royal Cup POA é permitida apenas para maiores de 18 anos.'}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="reg-phone"
                        className="block text-xs font-bold tracking-[0.05em] text-gold-800"
                      >
                        Celular com DDD *
                      </label>
                      <input
                        id="reg-phone"
                        type="tel"
                        required
                        inputMode="tel"
                        autoComplete="tel"
                        placeholder="(51) 99999-9999"
                        value={form.phone}
                        onChange={(e) =>
                          handleChange('phone', formatPhoneBR(e.target.value))
                        }
                        className={`${inputBaseClass} font-mono tabular-nums`}
                        aria-invalid={Boolean(errors.phone)}
                      />
                      {errors.phone && (
                        <p className="mt-1.5 text-xs font-medium text-gold-800">
                          {errors.phone}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="reg-teamName"
                        className="block text-xs font-bold tracking-[0.05em] text-gold-800"
                      >
                        Nome da equipe que irá representar *
                      </label>
                      <input
                        id="reg-teamName"
                        type="text"
                        required
                        maxLength={60}
                        list="royal-teams-list"
                        placeholder="Digite o nome da sua equipe"
                        value={form.teamName}
                        onChange={(e) => handleChange('teamName', e.target.value)}
                        className={inputBaseClass}
                        aria-invalid={Boolean(errors.teamName)}
                      />
                      <datalist id="royal-teams-list">
                        {teamSuggestions.map((name) => (
                          <option key={name} value={name} />
                        ))}
                      </datalist>
                      {errors.teamName && (
                        <p className="mt-1.5 text-xs font-medium text-gold-800">
                          {errors.teamName}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="reg-jersey"
                        className="block text-xs font-bold tracking-[0.05em] text-gold-800"
                      >
                        Nº da camiseta *
                      </label>
                      <input
                        id="reg-jersey"
                        type="text"
                        required
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={2}
                        autoComplete="off"
                        placeholder="0 a 99"
                        value={form.jerseyNumber}
                        onChange={(e) => {
                          const digitsOnly = e.target.value
                            .replace(/\D/g, '')
                            .slice(0, 2);
                          handleChange('jerseyNumber', digitsOnly);
                        }}
                        className={`${inputBaseClass} font-mono tabular-nums`}
                        aria-invalid={Boolean(errors.jerseyNumber)}
                      />
                      {errors.jerseyNumber && (
                        <p className="mt-1.5 text-xs font-medium text-gold-800">
                          {errors.jerseyNumber}
                        </p>
                      )}
                    </div>
                  </div>

                  {reservedJerseysForTeam.length > 0 && (
                    <p className="text-xs text-gold-700">
                      Números já reservados nesta equipe:{' '}
                      <span className="font-mono font-semibold tabular-nums text-obsidian-900">
                        {reservedJerseysForTeam.join(', ')}
                      </span>
                    </p>
                  )}

                  <div className="space-y-3 border-t border-gold-300/60 pt-5">
                    <div>
                      <label className="flex cursor-pointer items-start gap-3 text-sm text-obsidian-850">
                        <input
                          id="reg-regulation"
                          type="checkbox"
                          checked={form.acceptedRegulation}
                          onChange={(e) =>
                            handleChange('acceptedRegulation', e.target.checked)
                          }
                          className="mt-1 h-4 w-4 shrink-0 rounded border-gold-500 bg-white accent-[#B3891C]"
                        />
                        <span>
                          Li e concordo integralmente com o{' '}
                          <a
                            href="#regulamento"
                            className="font-semibold text-gold-800 underline decoration-gold-400 underline-offset-4 hover:text-obsidian-950"
                          >
                            regulamento oficial da Royal Cup POA
                          </a>
                          . *
                        </span>
                      </label>
                      {errors.acceptedRegulation && (
                        <p className="mt-1 pl-7 text-xs font-medium text-gold-800">
                          {errors.acceptedRegulation}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="flex cursor-pointer items-start gap-3 text-sm text-obsidian-850">
                        <input
                          id="reg-privacy"
                          type="checkbox"
                          checked={form.acceptedPrivacy}
                          onChange={(e) =>
                            handleChange('acceptedPrivacy', e.target.checked)
                          }
                          className="mt-1 h-4 w-4 shrink-0 rounded border-gold-500 bg-white accent-[#B3891C]"
                        />
                        <span>
                          Autorizo o tratamento dos meus dados para gestão do
                          campeonato conforme a{' '}
                          <button
                            type="button"
                            onClick={onOpenPrivacy}
                            className="cursor-pointer font-semibold text-gold-800 underline decoration-gold-400 underline-offset-4 hover:text-obsidian-950"
                          >
                            política de privacidade (LGPD)
                          </button>
                          . *
                        </span>
                      </label>
                      {errors.acceptedPrivacy && (
                        <p className="mt-1 pl-7 text-xs font-medium text-gold-800">
                          {errors.acceptedPrivacy}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-lg border border-gold-400/75 bg-ivory-100/80 px-4 py-3">
                    <div>
                      <p className="text-[11px] font-bold tracking-[0.06em] text-gold-700 uppercase">
                        Taxa oficial de inscrição
                      </p>
                      <p className="text-xs text-obsidian-800">
                        Pagamento direto na conta CNPJ da organização
                      </p>
                    </div>
                    <p className="shrink-0 font-mono text-lg font-bold tabular-nums text-obsidian-950">
                      {formattedFee}
                    </p>
                  </div>

                  {(errors.general ||
                    Object.values(errors).some(Boolean)) && (
                    <div
                      ref={errorBannerRef}
                      role="alert"
                      className="flex flex-col gap-2 rounded-lg border border-gold-600 bg-ivory-100 p-4 text-xs text-obsidian-950 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-gold-700"
                          aria-hidden="true"
                        />
                        <p className="font-medium leading-relaxed">
                          {errors.general ||
                            'Revise os campos destacados acima antes de continuar para o pagamento.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenPayment}
                        className="shrink-0 cursor-pointer self-start text-left font-bold text-gold-800 underline decoration-gold-400 underline-offset-4 hover:text-obsidian-950 sm:self-center"
                      >
                        Já estou inscrito — ir para pagamento
                      </button>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || isUnderage}
                    className="gold-metallic-btn mt-4 flex min-h-[50px] w-full cursor-pointer items-center justify-center rounded-md px-6 py-3.5 text-sm font-bold tracking-[0.06em] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting
                      ? 'ENVIANDO E ABRINDO PAGAMENTO...'
                      : isUnderage
                        ? 'INSCRIÇÃO PERMITIDA APENAS PARA MAIORES DE 18 ANOS'
                        : `CONFIRMAR E PAGAR ${formattedFee}`}
                  </button>

                  <p className="text-center text-xs text-gold-700">
                    Já realizou sua inscrição e quer concluir o Pix?{' '}
                    <button
                      type="button"
                      onClick={onOpenPayment}
                      className="cursor-pointer font-bold text-gold-800 underline decoration-gold-400 underline-offset-4 hover:text-obsidian-950"
                    >
                      Abrir página de pagamento (/pagamento)
                    </button>
                  </p>
                </form>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
