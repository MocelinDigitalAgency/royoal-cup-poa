import { useMemo, useState } from 'react';
import { Search, Shield, Users, X } from 'lucide-react';
import type { AthleteRegistration, Team, TeamStatus } from '../types';
import { computeTeamAthleteCounts } from '../lib/compute';
import { TEAM_STATUS_LABEL } from '../lib/storage';
import { isSafeTeamImageSrc, normalizeText } from '../lib/validation';

interface TeamsSectionProps {
  teams: Team[];
  registrations: AthleteRegistration[];
}

export function TeamsSection({ teams, registrations }: TeamsSectionProps) {
  const [filter, setFilter] = useState<'ALL' | TeamStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [brokenCrests, setBrokenCrests] = useState<Record<string, boolean>>({});

  const athleteCounts = useMemo(
    () => computeTeamAthleteCounts(registrations),
    [registrations],
  );

  const activeTeams = useMemo(
    () => teams.filter((team) => team.status !== 'declined'),
    [teams],
  );

  const normalizedQuery = useMemo(
    () => normalizeText(searchQuery),
    [searchQuery],
  );

  const visibleTeams = useMemo(() => {
    return activeTeams.filter((team) => {
      if (filter !== 'ALL' && team.status !== filter) return false;
      if (!normalizedQuery) return true;
      return (
        normalizeText(team.name).includes(normalizedQuery) ||
        normalizeText(team.groupName || '').includes(normalizedQuery)
      );
    });
  }, [activeTeams, filter, normalizedQuery]);

  const confirmedCount = activeTeams.filter((t) => t.status === 'confirmed').length;
  const pendingCount = activeTeams.filter((t) => t.status === 'pending').length;
  const hasActiveFilter = filter !== 'ALL' || Boolean(normalizedQuery);

  return (
    <section id="equipes" className="relative bg-ivory-100 py-24 sm:py-28">
      <div className="royal-divider mx-auto max-w-[1280px]" />

      <div className="mx-auto mt-20 max-w-[1280px] px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <div>
            <p className="text-xs font-semibold tracking-[0.2em] text-gold-700">
              Equipes participantes
            </p>
            <h2
              className="mt-3 font-display text-balance font-bold tracking-[0.03em] gold-gradient-text"
              style={{ fontSize: 'clamp(1.75rem, 3vw, 2.5rem)', lineHeight: 1.18 }}
            >
              Clubes que disputam a coroa
            </h2>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-obsidian-800">
              Acompanhe as equipes confirmadas e em análise. Em respeito à LGPD,
              nenhum telefone ou dado pessoal de atleta é exibido publicamente.
            </p>
          </div>

          <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center lg:w-auto">
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-gold-600"
                aria-hidden="true"
              />
              <input
                id="teams-search"
                type="search"
                aria-label="Buscar equipe por nome ou grupo"
                placeholder="Buscar equipe ou grupo..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-lg border border-gold-300 bg-white py-2.5 pr-9 pl-10 text-xs font-medium text-obsidian-900 placeholder:text-gold-700/65 transition-colors focus:border-gold-600 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Limpar busca"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer rounded p-0.5 text-gold-700 hover:text-obsidian-950"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div
              role="tablist"
              aria-label="Filtrar equipes por status"
              className="inline-flex items-center gap-1 rounded-lg border border-gold-300 bg-white p-1 self-start overflow-x-auto max-w-full"
            >
              {[
                { id: 'ALL' as const, label: `Todas (${activeTeams.length})` },
                { id: 'confirmed' as const, label: `Confirmadas (${confirmedCount})` },
                { id: 'pending' as const, label: `Em análise (${pendingCount})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    filter === tab.id
                      ? 'bg-gold-400 text-obsidian-950'
                      : 'text-gold-800 hover:text-obsidian-950'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {visibleTeams.length === 0 ? (
          <div className="royal-panel mt-12 flex flex-col items-center justify-center rounded-xl px-6 py-16 text-center">
            <Shield className="h-10 w-10 text-gold-500" aria-hidden="true" />
            <h3 className="mt-4 font-display text-lg font-bold text-obsidian-900">
              {activeTeams.length === 0
                ? 'Nenhuma equipe registrada até o momento'
                : normalizedQuery
                  ? 'Nenhuma equipe encontrada para esta busca'
                  : 'Nenhuma equipe nesta categoria'}
            </h3>
            <p className="mt-2 max-w-md text-sm text-obsidian-800">
              {activeTeams.length === 0
                ? 'As equipes aparecerão aqui automaticamente conforme os atletas realizarem inscrições ou a organização confirmar os clubes.'
                : 'Altere o termo pesquisado ou selecione outro status para visualizar as equipes cadastradas.'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {hasActiveFilter && activeTeams.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setFilter('ALL');
                  }}
                  className="gold-metallic-btn inline-flex cursor-pointer items-center rounded-md px-5 py-2.5 text-xs font-bold whitespace-nowrap"
                >
                  Limpar busca e filtro
                </button>
              )}
              <a
                href="#inscricoes"
                className="gold-outline-btn inline-flex items-center rounded-md px-6 py-2.5 text-xs font-semibold whitespace-nowrap"
              >
                Inscrever atleta e equipe
              </a>
            </div>
          </div>
        ) : (
          <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {visibleTeams.map((team) => {
              const count = athleteCounts.get(team.id) ?? 0;
              const crestKey = `${team.id}:${team.crestImageUrl}`;
              const hasValidImage =
                Boolean(team.crestImageUrl) &&
                isSafeTeamImageSrc(team.crestImageUrl) &&
                !brokenCrests[crestKey];

              return (
                <article
                  key={team.id}
                  className="royal-panel flex items-center gap-5 rounded-xl p-6 transition-colors hover:border-gold-500"
                >
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-gold-400 bg-obsidian-950">
                    {hasValidImage ? (
                      <img
                        src={team.crestImageUrl}
                        alt={`Escudo da equipe ${team.name}`}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenCrests((prev) => ({ ...prev, [crestKey]: true }))
                        }
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="font-display text-lg font-bold tracking-wider text-gold-200">
                        {team.emblemInitials}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-display text-base font-bold text-obsidian-900">
                      {team.name}
                    </h3>
                    <p className="mt-1 text-xs text-gold-700">
                      {TEAM_STATUS_LABEL[team.status]}
                      <span className="mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      {team.groupName || 'Grupo a definir'}
                    </p>
                    <p className="mt-2 inline-flex items-center gap-1.5 font-mono text-xs font-semibold tabular-nums text-obsidian-800">
                      <Users className="h-3.5 w-3.5 text-gold-600" aria-hidden="true" />
                      <span>
                        {count} {count === 1 ? 'atleta inscrito' : 'atletas inscritos'}
                      </span>
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
