import { useEffect, useState } from 'react';
import { ArrowRight, Award, Megaphone, Trophy } from 'lucide-react';
import { ASSETS } from '../assets';
import type { OfficialNotice } from '../types';
import { RoyalLogo } from './RoyalLogo';

interface HeroSectionProps {
  kickoffIsoDate: string;
  registrationOpen: boolean;
  editionLabel: string;
  latestNotice: OfficialNotice | null;
}

interface TimeRemaining {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  started: boolean;
}

function getTimeRemaining(targetIso: string): TimeRemaining | null {
  if (!targetIso) return null;
  const target = new Date(targetIso).getTime();
  if (Number.isNaN(target)) return null;
  const diff = target - Date.now();
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, started: true };
  }
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const minutes = Math.floor((diff / (1000 * 60)) % 60);
  const seconds = Math.floor((diff / 1000) % 60);
  return { days, hours, minutes, seconds, started: false };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function HeroSection({
  kickoffIsoDate,
  registrationOpen,
  editionLabel,
  latestNotice,
}: HeroSectionProps) {
  const [heroImgError, setHeroImgError] = useState(false);
  const [remaining, setRemaining] = useState<TimeRemaining | null>(() =>
    getTimeRemaining(kickoffIsoDate),
  );

  useEffect(() => {
    setRemaining(getTimeRemaining(kickoffIsoDate));
    if (!kickoffIsoDate) return;
    const timer = window.setInterval(() => {
      setRemaining(getTimeRemaining(kickoffIsoDate));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [kickoffIsoDate]);

  const formattedKickoff = kickoffIsoDate
    ? new Date(kickoffIsoDate).toLocaleString('pt-BR', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  return (
    <section
      id="inicio"
      className="relative flex w-full flex-col items-center overflow-hidden bg-white pt-28 pb-20 sm:pt-32 sm:pb-24"
    >
      {/* Subtle warm golden top luminance on crisp white */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 left-1/2 h-[380px] w-[920px] -translate-x-1/2 rounded-full animate-gold-ambient"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(202,160,42,0.14) 0%, rgba(238,208,107,0.06) 48%, transparent 74%)',
        }}
      />

      <div className="relative z-10 mx-auto flex w-full max-w-[1240px] flex-col items-center px-4 text-center sm:px-6 lg:px-8">
        <div className="animate-fade-slide mb-5">
          <RoyalLogo size="xl" />
        </div>

        <p className="mb-4 text-xs font-semibold tracking-[0.2em] text-gold-700">
          {editionLabel}
          <span className="mx-2 text-gold-400" aria-hidden="true">
            ·
          </span>
          {registrationOpen ? 'Inscrições abertas' : 'Inscrições encerradas'}
        </p>

        <h1
          className="font-display text-balance font-bold tracking-[0.03em] gold-gradient-text"
          style={{
            fontSize: 'clamp(2.1rem, 4.5vw, 3.85rem)',
            lineHeight: 1.12,
          }}
        >
          Grandes equipes. Grandes disputas. Uma só coroa.
        </h1>

        <p className="mt-5 max-w-2xl text-base leading-relaxed text-obsidian-800 sm:text-lg">
          O campeonato de Futebol 7 que promete elevar o nível da competição em
          Porto Alegre.
        </p>

        {/* Primary and Secondary CTAs */}
        <div className="mt-8 flex flex-col items-center gap-4 sm:flex-row">
          <a
            href="#inscricoes"
            className="gold-metallic-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md px-8 py-3.5 text-sm font-bold tracking-[0.04em] whitespace-nowrap shrink-0"
          >
            <span>Realizar inscrição</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </a>

          <a
            href="#sobre"
            className="gold-outline-btn inline-flex min-h-[48px] items-center justify-center rounded-md px-8 py-3.5 text-sm font-semibold tracking-[0.04em] whitespace-nowrap shrink-0"
          >
            Conhecer o campeonato
          </a>
        </div>

        {/* Framed illuminated stadium showcase + countdown on crisp white canvas */}
        <div className="mt-12 grid w-full grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
          <div className="relative min-h-[240px] overflow-hidden rounded-xl border border-gold-400/60 bg-obsidian-950 shadow-lg lg:col-span-7">
            {!heroImgError ? (
              <img
                src={ASSETS.heroStadiumGold}
                alt="Estádio de Futebol 7 iluminado com refletores dourados à noite"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgError(true)}
                className="h-full w-full object-cover object-center"
              />
            ) : (
              <div
                className="h-full w-full"
                style={{
                  background:
                    'radial-gradient(ellipse at 50% 0%, rgba(212,175,55,0.28) 0%, rgba(12,9,3,0.96) 65%)',
                }}
              />
            )}
          </div>

          <div className="royal-panel flex flex-col justify-center rounded-xl p-6 sm:p-8 lg:col-span-5">
            <div className="mb-5 flex flex-col items-center gap-1 text-center">
              <h2 className="font-display text-sm font-bold tracking-[0.14em] text-obsidian-900">
                Contagem regressiva para a abertura
              </h2>
              <p className="text-xs text-gold-700">
                {remaining
                  ? remaining.started
                    ? 'A bola já rolou — acompanhe na Central do Campeonato'
                    : `Início oficial previsto: ${formattedKickoff}`
                  : 'Data oficial de abertura a ser confirmada pela organização'}
              </p>
            </div>

            <div
              className="grid grid-cols-4 gap-2.5 sm:gap-3"
              aria-label="Contagem regressiva"
            >
              {[
                { label: 'Dias', value: remaining ? pad2(remaining.days) : '--' },
                { label: 'Horas', value: remaining ? pad2(remaining.hours) : '--' },
                {
                  label: 'Minutos',
                  value: remaining ? pad2(remaining.minutes) : '--',
                },
                {
                  label: 'Segundos',
                  value: remaining ? pad2(remaining.seconds) : '--',
                },
              ].map((unit) => (
                <div
                  key={unit.label}
                  className="flex flex-col items-center rounded-lg border border-gold-300/80 bg-ivory-100 px-2 py-4"
                >
                  <span className="font-mono text-2xl font-bold tabular-nums text-obsidian-900 sm:text-3xl">
                    {unit.value}
                  </span>
                  <span className="mt-1 text-[10px] font-semibold tracking-[0.08em] text-gold-700 sm:text-[11px]">
                    {unit.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Highlighted Official Podium Prizes */}
        <a
          href="#premiacoes"
          className="royal-panel mt-6 grid w-full grid-cols-1 gap-4 rounded-xl border-2 border-gold-400/80 bg-ivory-100/90 px-6 py-5 text-left transition-colors hover:border-gold-600 sm:grid-cols-2 sm:items-center sm:gap-8"
        >
          <div className="flex items-start gap-3.5">
            <Trophy className="mt-0.5 h-6 w-6 shrink-0 text-gold-600" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-bold tracking-[0.14em] text-gold-700 uppercase">
                1º Lugar · Equipe campeã
              </p>
              <p className="mt-0.5 font-display text-base font-bold text-obsidian-950 sm:text-lg">
                Troféu oficial e medalha
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3.5 border-t border-gold-300/65 pt-4 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-8">
            <Award className="mt-0.5 h-6 w-6 shrink-0 text-gold-600" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-bold tracking-[0.14em] text-gold-700 uppercase">
                2º Lugar · Vice-campeã
              </p>
              <p className="mt-0.5 font-display text-base font-bold text-obsidian-950 sm:text-lg">
                Somente medalha
              </p>
            </div>
          </div>
        </a>

        {/* Official Notice (only rendered when admin publishes one) */}
        {latestNotice && (
          <div className="royal-panel mt-6 flex w-full max-w-3xl items-start gap-3.5 rounded-lg bg-ivory-100 p-4 text-left sm:p-5">
            <Megaphone
              className="mt-0.5 h-4 w-4 shrink-0 text-gold-700"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-gold-700">
                <span className="font-semibold text-obsidian-900">
                  Aviso oficial
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {new Date(latestNotice.publishedAt).toLocaleDateString(
                    'pt-BR',
                  )}
                </span>
              </div>
              <p className="mt-1 text-sm font-semibold text-obsidian-900">
                {latestNotice.title}
              </p>
              <p className="mt-0.5 text-sm leading-relaxed text-obsidian-800">
                {latestNotice.body}
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
