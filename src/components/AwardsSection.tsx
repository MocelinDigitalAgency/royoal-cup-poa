import { useState } from 'react';
import { Award, Crown, Shield, Target, Trophy } from 'lucide-react';
import { ASSETS } from '../assets';
import type { AwardCategoryKey, AwardItem } from '../types';

interface AwardsSectionProps {
  awards: AwardItem[];
}

const CATEGORY_META: Record<
  AwardCategoryKey,
  { icon: typeof Trophy; subtitle: string; order: number }
> = {
  champion: {
    icon: Trophy,
    subtitle: 'Título máximo da temporada',
    order: 1,
  },
  runner_up: {
    icon: Award,
    subtitle: 'Vice-campeonato oficial',
    order: 2,
  },
  top_scorer: {
    icon: Target,
    subtitle: 'Maior goleador do torneio',
    order: 3,
  },
  best_goalkeeper: {
    icon: Shield,
    subtitle: 'Referência defensiva da edição',
    order: 4,
  },
  mvp: {
    icon: Crown,
    subtitle: 'Melhor atleta da competição',
    order: 5,
  },
};

export function AwardsSection({ awards }: AwardsSectionProps) {
  const [trophyErr, setTrophyErr] = useState(false);
  const [medalsErr, setMedalsErr] = useState(false);

  const ordered = [...awards].sort(
    (a, b) =>
      (CATEGORY_META[a.categoryKey]?.order ?? 9) -
      (CATEGORY_META[b.categoryKey]?.order ?? 9),
  );

  const championAward = ordered.find((a) => a.categoryKey === 'champion');
  const runnerUpAward = ordered.find((a) => a.categoryKey === 'runner_up');
  const individualAwards = ordered.filter(
    (a) => a.categoryKey !== 'champion' && a.categoryKey !== 'runner_up',
  );

  return (
    <section id="premiacoes" className="relative bg-ivory-100 py-24 sm:py-28">
      <div className="royal-divider mx-auto max-w-[1280px]" />

      <div className="mx-auto mt-20 max-w-[1280px] px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-[0.2em] text-gold-700">
            Premiações oficiais
          </p>
          <h2
            className="mt-3 font-display text-balance font-bold tracking-[0.03em] gold-gradient-text"
            style={{ fontSize: 'clamp(1.75rem, 3vw, 2.5rem)', lineHeight: 1.18 }}
          >
            Glória reservada aos protagonistas
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-obsidian-800">
            Premiação oficial garantida para os dois melhores times da edição:
            a <strong className="font-bold text-obsidian-950">equipe campeã</strong>{' '}
            recebe <strong className="font-bold text-obsidian-950">troféu e medalha</strong>,
            e o <strong className="font-bold text-obsidian-950">segundo lugar</strong>{' '}
            recebe <strong className="font-bold text-obsidian-950">somente medalha</strong>.
          </p>
        </div>

        <div className="mt-12 grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
          <div className="relative min-h-[300px] overflow-hidden rounded-xl border border-gold-400/60 bg-obsidian-950 shadow-lg lg:col-span-5">
            {!trophyErr ? (
              <img
                src={ASSETS.trophyRoyalGold}
                alt="Troféu dourado oficial com coroa da Royal Cup POA"
                referrerPolicy="no-referrer"
                onError={() => setTrophyErr(true)}
                className="h-full w-full object-cover object-center"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Trophy className="h-16 w-16 text-gold-300" aria-hidden="true" />
              </div>
            )}
          </div>

          <div className="flex flex-col justify-between gap-6 lg:col-span-7">
            <article className="royal-panel flex flex-1 flex-col justify-between rounded-xl border-2 border-gold-500/80 bg-white p-7 sm:p-8">
              <div>
                <div className="flex items-center gap-2.5 text-xs font-bold tracking-[0.14em] text-gold-700 uppercase">
                  <Trophy className="h-4 w-4 text-gold-600" aria-hidden="true" />
                  <span>1º Lugar · Premiação principal</span>
                </div>
                <h3 className="mt-3 font-display text-2xl font-bold text-obsidian-950 sm:text-3xl">
                  {championAward?.title || 'Equipe campeã'}
                </h3>
                <p className="mt-2 font-display text-lg font-bold gold-gradient-text sm:text-xl">
                  Troféu oficial + Medalha
                </p>
                <p className="mt-3 text-sm leading-relaxed text-obsidian-800 sm:text-base">
                  {championAward?.prizeDescription
                    ? championAward.prizeDescription
                    : 'A equipe campeã conquista o troféu oficial da Royal Cup POA e medalhas.'}
                </p>
              </div>

              <div className="mt-6 border-t border-gold-300/65 pt-4 text-xs text-gold-700">
                <span>Vencedor: </span>
                <span className="font-bold text-obsidian-900">
                  {championAward?.recipientLabel || 'Em disputa na edição atual'}
                </span>
              </div>
            </article>

            <article className="royal-panel flex flex-col justify-between rounded-xl border border-gold-400/75 bg-ivory-200/45 p-7 sm:p-8">
              <div>
                <div className="flex items-center gap-2.5 text-xs font-bold tracking-[0.14em] text-gold-700 uppercase">
                  <Award className="h-4 w-4 text-gold-600" aria-hidden="true" />
                  <span>2º Lugar · Vice-campeonato</span>
                </div>
                <h3 className="mt-3 font-display text-xl font-bold text-obsidian-950 sm:text-2xl">
                  {runnerUpAward?.title || 'Equipe vice-campeã'}
                </h3>
                <p className="mt-2 font-display text-base font-bold text-gold-800 sm:text-lg">
                  Somente Medalha
                </p>
                <p className="mt-2.5 text-sm leading-relaxed text-obsidian-800">
                  {runnerUpAward?.prizeDescription
                    ? runnerUpAward.prizeDescription
                    : 'A equipe que ficar em segundo lugar recebe somente medalhas (não acompanha troféu).'}
                </p>
              </div>

              <div className="mt-5 border-t border-gold-300/65 pt-4 text-xs text-gold-700">
                <span>Vencedor: </span>
                <span className="font-bold text-obsidian-900">
                  {runnerUpAward?.recipientLabel || 'Em disputa na edição atual'}
                </span>
              </div>
            </article>
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {individualAwards.map((award) => {
            const meta = CATEGORY_META[award.categoryKey];
            const Icon = meta.icon;
            return (
              <article
                key={award.id}
                className="royal-panel flex flex-col justify-between rounded-xl p-6"
              >
                <div>
                  <Icon className="h-5 w-5 text-gold-600" aria-hidden="true" />
                  <h3 className="mt-4 font-display text-lg font-bold text-obsidian-900">
                    {award.title}
                  </h3>
                  <p className="mt-1 text-xs font-medium text-gold-700">
                    {meta.subtitle}
                  </p>
                  <p className="mt-4 text-sm leading-relaxed text-obsidian-800">
                    {award.prizeDescription
                      ? award.prizeDescription
                      : 'Premiação a ser definida pela organização.'}
                  </p>
                </div>

                <div className="mt-6 border-t border-gold-300/60 pt-3.5 text-xs text-gold-700">
                  {award.recipientLabel ? (
                    <span className="font-bold text-obsidian-900">
                      {award.recipientLabel}
                    </span>
                  ) : (
                    <span>A definir</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        <div className="mt-10 overflow-hidden rounded-xl border border-gold-400/60 bg-obsidian-950 shadow-lg">
          <div className="relative h-56 sm:h-72">
            {!medalsErr ? (
              <img
                src={ASSETS.awardsMedalsGold}
                alt="Troféus individuais dourados de artilheiro, melhor goleiro e destaque"
                referrerPolicy="no-referrer"
                onError={() => setMedalsErr(true)}
                className="h-full w-full object-cover object-center"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Crown className="h-12 w-12 text-gold-300" aria-hidden="true" />
              </div>
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-obsidian-950/90 via-obsidian-950/20 to-transparent"
            />
            <p className="absolute bottom-5 left-6 right-6 font-display text-sm tracking-[0.12em] text-gold-200 sm:text-base">
              Chuteira de Ouro · Luva de Ouro · Coroa de Destaque
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
