import { useMemo, useState } from 'react';
import { BarChart3, Calendar, GitBranch, Target, Trophy } from 'lucide-react';
import type { AthleteRegistration, Match, MatchStage, Team } from '../types';
import {
  computeChampionshipStats,
  computeStandings,
  computeTopScorers,
} from '../lib/compute';
import {
  formatMatchDateTime,
  MATCH_STAGE_LABEL,
  MATCH_STATUS_LABEL,
} from '../lib/storage';

interface ChampionshipCenterProps {
  teams: Team[];
  registrations: AthleteRegistration[];
  matches: Match[];
  activeTab: CenterTab;
  onTabChange: (tab: CenterTab) => void;
}

export type CenterTab =
  | 'standings'
  | 'schedule'
  | 'results'
  | 'scorers'
  | 'knockout'
  | 'stats';

const TABS: { id: CenterTab; label: string; icon: typeof Trophy }[] = [
  { id: 'standings', label: 'Classificação', icon: Trophy },
  { id: 'schedule', label: 'Calendário', icon: Calendar },
  { id: 'results', label: 'Resultados', icon: Calendar },
  { id: 'scorers', label: 'Artilharia', icon: Target },
  { id: 'knockout', label: 'Mata-mata e Final', icon: GitBranch },
  { id: 'stats', label: 'Estatísticas', icon: BarChart3 },
];

export function ChampionshipCenter({
  teams,
  registrations,
  matches,
  activeTab,
  onTabChange,
}: ChampionshipCenterProps) {
  const [groupFilter, setGroupFilter] = useState<string>('ALL');

  const teamMap = useMemo(() => {
    const map = new Map<string, Team>();
    teams.forEach((team) => map.set(team.id, team));
    return map;
  }, [teams]);

  const groups = useMemo(() => {
    const unique = new Set<string>();
    teams
      .filter((t) => t.status !== 'declined' && t.groupName && t.groupName !== 'A definir')
      .forEach((t) => unique.add(t.groupName));
    return Array.from(unique).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [teams]);

  const standings = useMemo(
    () => computeStandings(teams, matches, groupFilter),
    [teams, matches, groupFilter],
  );

  const scorers = useMemo(
    () => computeTopScorers(registrations),
    [registrations],
  );

  const stats = useMemo(
    () => computeChampionshipStats(teams, registrations, matches),
    [teams, registrations, matches],
  );

  const scheduledMatches = useMemo(
    () =>
      [...matches]
        .filter((m) => m.status !== 'finished')
        .sort((a, b) => (a.dateTime || '9999').localeCompare(b.dateTime || '9999')),
    [matches],
  );

  const finishedMatches = useMemo(
    () =>
      [...matches]
        .filter((m) => m.status === 'finished')
        .sort((a, b) => (b.dateTime || '').localeCompare(a.dateTime || '')),
    [matches],
  );

  const knockoutStages: MatchStage[] = [
    'quarterfinal',
    'semifinal',
    'third_place',
    'final',
  ];

  const renderTeamName = (teamId: string) =>
    teamMap.get(teamId)?.name || 'Equipe a definir';

  return (
    <section
      id="classificacao"
      className="relative bg-white py-24 sm:py-28 scroll-mt-16"
    >
      <div id="jogos" className="relative -top-24" aria-hidden="true" />
      <div className="royal-divider mx-auto max-w-[1280px]" />

      <div className="mx-auto mt-20 max-w-[1280px] px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-[0.2em] text-gold-700">
            Central do campeonato
          </p>
          <h2
            className="mt-3 font-display text-balance font-bold tracking-[0.03em] gold-gradient-text"
            style={{ fontSize: 'clamp(1.75rem, 3vw, 2.5rem)', lineHeight: 1.18 }}
          >
            Tabela, jogos, artilharia e fase decisiva
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-obsidian-800">
            Todas as informações desta central são calculadas e atualizadas
            diretamente pela organização da Royal Cup POA.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Seções da central do campeonato"
          className="mt-10 flex flex-wrap gap-2 border-b border-gold-300/60 pb-4"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-md border px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-gold-500 bg-gold-400 text-obsidian-950'
                    : 'border-gold-300 bg-white text-gold-800 hover:border-gold-500 hover:text-obsidian-950'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-8">
          {activeTab === 'standings' && (
            <div className="royal-panel overflow-hidden rounded-xl">
              <div className="flex flex-col justify-between gap-4 border-b border-gold-300/60 bg-ivory-100/70 px-6 py-4 sm:flex-row sm:items-center">
                <div>
                  <h3 className="font-display text-base font-bold text-obsidian-900">
                    Tabela de classificação
                  </h3>
                  <p className="text-xs text-gold-700">
                    Critérios: Pontos · Vitórias · Saldo de gols · Gols pró
                  </p>
                </div>

                {groups.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setGroupFilter('ALL')}
                      className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        groupFilter === 'ALL'
                          ? 'bg-gold-400 text-obsidian-950'
                          : 'border border-gold-300 bg-white text-gold-800 hover:text-obsidian-950'
                      }`}
                    >
                      Todos
                    </button>
                    {groups.map((grp) => (
                      <button
                        key={grp}
                        type="button"
                        onClick={() => setGroupFilter(grp)}
                        className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          groupFilter === grp
                            ? 'bg-gold-400 text-obsidian-950'
                            : 'border border-gold-300 bg-white text-gold-800 hover:text-obsidian-950'
                        }`}
                      >
                        {grp}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {standings.length === 0 ? (
                <div className="px-6 py-16 text-center">
                  <Trophy className="mx-auto h-9 w-9 text-gold-500" aria-hidden="true" />
                  <p className="mt-4 font-display text-base font-bold text-obsidian-900">
                    Classificação aguardando abertura da competição
                  </p>
                  <p className="mt-1.5 text-sm text-obsidian-800">
                    Assim que as equipes e os resultados da fase de grupos forem
                    lançados, a tabela será atualizada automaticamente.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-left text-sm">
                    <thead className="border-b border-gold-300/60 bg-ivory-100 text-xs font-bold text-gold-800">
                      <tr>
                        <th className="py-3.5 pl-6 pr-3">#</th>
                        <th className="px-3 py-3.5">Equipe</th>
                        <th className="px-3 py-3.5">Grupo</th>
                        <th className="px-3 py-3.5 text-right font-mono">P</th>
                        <th className="px-3 py-3.5 text-right font-mono">J</th>
                        <th className="px-3 py-3.5 text-right font-mono">V</th>
                        <th className="px-3 py-3.5 text-right font-mono">E</th>
                        <th className="px-3 py-3.5 text-right font-mono">D</th>
                        <th className="px-3 py-3.5 text-right font-mono">GP</th>
                        <th className="px-3 py-3.5 text-right font-mono">GC</th>
                        <th className="py-3.5 pl-3 pr-6 text-right font-mono">SG</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ivory-200">
                      {standings.map((row, index) => (
                        <tr
                          key={row.teamId}
                          className="transition-colors hover:bg-ivory-100/70"
                        >
                          <td className="py-4 pl-6 pr-3 font-mono text-xs font-bold tabular-nums text-gold-700">
                            {index + 1}
                          </td>
                          <td className="px-3 py-4 font-bold text-obsidian-900">
                            {row.teamName}
                          </td>
                          <td className="px-3 py-4 text-xs text-gold-700">
                            {row.groupName}
                          </td>
                          <td className="px-3 py-4 text-right font-mono font-bold tabular-nums text-obsidian-950">
                            {row.points}
                          </td>
                          <td className="px-3 py-4 text-right font-mono tabular-nums text-obsidian-800">
                            {row.played}
                          </td>
                          <td className="px-3 py-4 text-right font-mono tabular-nums text-obsidian-800">
                            {row.won}
                          </td>
                          <td className="px-3 py-4 text-right font-mono tabular-nums text-obsidian-800">
                            {row.drawn}
                          </td>
                          <td className="px-3 py-4 text-right font-mono tabular-nums text-obsidian-800">
                            {row.lost}
                          </td>
                          <td className="px-3 py-4 text-right font-mono tabular-nums text-obsidian-800">
                            {row.goalsFor}
                          </td>
                          <td className="px-3 py-4 text-right font-mono tabular-nums text-obsidian-800">
                            {row.goalsAgainst}
                          </td>
                          <td className="py-4 pl-3 pr-6 text-right font-mono font-semibold tabular-nums text-gold-800">
                            {row.goalDiff > 0 ? `+${row.goalDiff}` : row.goalDiff}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'schedule' && (
            <div className="space-y-4">
              {scheduledMatches.length === 0 ? (
                <div className="royal-panel rounded-xl px-6 py-16 text-center">
                  <Calendar className="mx-auto h-9 w-9 text-gold-500" aria-hidden="true" />
                  <p className="mt-4 font-display text-base font-bold text-obsidian-900">
                    Nenhuma partida agendada no momento
                  </p>
                  <p className="mt-1.5 text-sm text-obsidian-800">
                    As datas, horários e locais das rodadas serão publicados pela
                    organização.
                  </p>
                </div>
              ) : (
                scheduledMatches.map((match) => (
                  <article
                    key={match.id}
                    className="royal-panel flex flex-col justify-between gap-4 rounded-xl p-6 md:flex-row md:items-center"
                  >
                    <div className="text-xs text-gold-700 md:w-56 shrink-0">
                      <p className="font-bold text-obsidian-900">
                        {MATCH_STAGE_LABEL[match.stage]}
                        {match.groupName ? ` · ${match.groupName}` : ''}
                      </p>
                      <p className="mt-1 font-mono tabular-nums text-gold-800">
                        {formatMatchDateTime(match.dateTime)}
                      </p>
                      <p className="mt-0.5">{match.venue || 'Local a definir'}</p>
                    </div>

                    <div className="flex flex-1 items-center justify-center gap-4 text-center">
                      <span className="flex-1 text-right font-display text-base font-bold text-obsidian-900">
                        {renderTeamName(match.homeTeamId)}
                      </span>
                      <span className="font-mono text-xs font-bold text-gold-700 px-3">
                        vs
                      </span>
                      <span className="flex-1 text-left font-display text-base font-bold text-obsidian-900">
                        {renderTeamName(match.awayTeamId)}
                      </span>
                    </div>

                    <div className="text-xs font-medium text-gold-700 md:w-36 md:text-right shrink-0">
                      <span>{match.roundLabel || MATCH_STATUS_LABEL[match.status]}</span>
                    </div>
                  </article>
                ))
              )}
            </div>
          )}

          {activeTab === 'results' && (
            <div className="space-y-4">
              {finishedMatches.length === 0 ? (
                <div className="royal-panel rounded-xl px-6 py-16 text-center">
                  <Trophy className="mx-auto h-9 w-9 text-gold-500" aria-hidden="true" />
                  <p className="mt-4 font-display text-base font-bold text-obsidian-900">
                    Nenhum resultado encerrado até o momento
                  </p>
                  <p className="mt-1.5 text-sm text-obsidian-800">
                    Os placares oficiais aparecerão aqui após o término das
                    partidas.
                  </p>
                </div>
              ) : (
                finishedMatches.map((match) => (
                  <article
                    key={match.id}
                    className="royal-panel flex flex-col justify-between gap-4 rounded-xl p-6 md:flex-row md:items-center"
                  >
                    <div className="text-xs text-gold-700 md:w-56 shrink-0">
                      <p className="font-bold text-obsidian-900">
                        {MATCH_STAGE_LABEL[match.stage]}
                        {match.groupName ? ` · ${match.groupName}` : ''}
                      </p>
                      <p className="mt-1 font-mono tabular-nums text-gold-800">
                        {formatMatchDateTime(match.dateTime)}
                      </p>
                    </div>

                    <div className="flex flex-1 items-center justify-center gap-4 text-center">
                      <span className="flex-1 text-right font-display text-base font-bold text-obsidian-900">
                        {renderTeamName(match.homeTeamId)}
                      </span>
                      <span className="rounded-md border border-gold-400 bg-ivory-100 px-4 py-1.5 font-mono text-lg font-bold tabular-nums text-obsidian-950">
                        {match.homeScore ?? 0} – {match.awayScore ?? 0}
                      </span>
                      <span className="flex-1 text-left font-display text-base font-bold text-obsidian-900">
                        {renderTeamName(match.awayTeamId)}
                      </span>
                    </div>

                    <div className="text-xs font-medium text-gold-700 md:w-36 md:text-right shrink-0">
                      {MATCH_STATUS_LABEL[match.status]}
                    </div>
                  </article>
                ))
              )}
            </div>
          )}

          {activeTab === 'scorers' && (
            <div className="royal-panel overflow-hidden rounded-xl">
              <div className="border-b border-gold-300/60 bg-ivory-100/70 px-6 py-4">
                <h3 className="font-display text-base font-bold text-obsidian-900">
                  Artilharia oficial
                </h3>
                <p className="text-xs text-gold-700">
                  Atletas com gols registrados pela organização
                </p>
              </div>

              {scorers.length === 0 ? (
                <div className="px-6 py-16 text-center">
                  <Target className="mx-auto h-9 w-9 text-gold-500" aria-hidden="true" />
                  <p className="mt-4 font-display text-base font-bold text-obsidian-900">
                    Ranking de artilharia aguardando gols oficiais
                  </p>
                  <p className="mt-1.5 text-sm text-obsidian-800">
                    O ranking é atualizado conforme os gols são computados pela
                    organização.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left text-sm">
                    <thead className="border-b border-gold-300/60 bg-ivory-100 text-xs font-bold text-gold-800">
                      <tr>
                        <th className="py-3.5 pl-6 pr-3">Pos.</th>
                        <th className="px-3 py-3.5">Atleta</th>
                        <th className="px-3 py-3.5">Equipe</th>
                        <th className="px-3 py-3.5 text-right font-mono">Camisa</th>
                        <th className="py-3.5 pl-3 pr-6 text-right font-mono">Gols</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ivory-200">
                      {scorers.map((row, idx) => (
                        <tr
                          key={row.athleteId}
                          className="transition-colors hover:bg-ivory-100/70"
                        >
                          <td className="py-4 pl-6 pr-3 font-mono text-xs font-bold tabular-nums text-gold-700">
                            {idx + 1}º
                          </td>
                          <td className="px-3 py-4 font-bold text-obsidian-900">
                            {row.fullName}
                          </td>
                          <td className="px-3 py-4 text-xs text-gold-800">
                            {row.teamName}
                          </td>
                          <td className="px-3 py-4 text-right font-mono tabular-nums text-gold-700">
                            #{row.jerseyNumber}
                          </td>
                          <td className="py-4 pl-3 pr-6 text-right font-mono text-base font-bold tabular-nums text-obsidian-950">
                            {row.goals}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'knockout' && (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
              {knockoutStages.map((stage) => {
                const stageMatches = matches.filter((m) => m.stage === stage);
                return (
                  <div
                    key={stage}
                    className="royal-panel flex flex-col rounded-xl p-5"
                  >
                    <h3 className="border-b border-gold-300/60 pb-3 font-display text-sm font-bold tracking-[0.06em] text-obsidian-900">
                      {MATCH_STAGE_LABEL[stage]}
                    </h3>

                    {stageMatches.length === 0 ? (
                      <p className="py-8 text-center text-xs text-gold-700">
                        Confrontos a definir após conclusão da fase anterior.
                      </p>
                    ) : (
                      <div className="mt-4 space-y-4">
                        {stageMatches.map((match) => (
                          <div
                            key={match.id}
                            className="rounded-lg border border-gold-300/75 bg-ivory-100 p-3.5"
                          >
                            <p className="text-[11px] font-medium text-gold-700">
                              {formatMatchDateTime(match.dateTime)}
                            </p>
                            <div className="mt-2 space-y-1.5 text-sm">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-bold text-obsidian-900">
                                  {renderTeamName(match.homeTeamId)}
                                </span>
                                <span className="font-mono font-bold tabular-nums text-obsidian-950">
                                  {match.status === 'finished'
                                    ? match.homeScore ?? 0
                                    : '–'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-bold text-obsidian-900">
                                  {renderTeamName(match.awayTeamId)}
                                </span>
                                <span className="font-mono font-bold tabular-nums text-obsidian-950">
                                  {match.status === 'finished'
                                    ? match.awayScore ?? 0
                                    : '–'}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {activeTab === 'stats' && (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  label: 'Equipes confirmadas',
                  value: String(stats.confirmedTeams),
                  sub: `${stats.totalTeams} registradas no total`,
                },
                {
                  label: 'Atletas aprovados',
                  value: String(stats.approvedAthletes),
                  sub: `${stats.activeRegistrations} inscrições ativas`,
                },
                {
                  label: 'Partidas encerradas',
                  value: String(stats.finishedMatchesCount),
                  sub: `${stats.scheduledMatches} agendadas`,
                },
                {
                  label: 'Gols marcados',
                  value: String(stats.totalGoals),
                  sub: `Média de ${stats.avgGoals.toFixed(1)} por jogo`,
                },
              ].map((kpi) => (
                <div key={kpi.label} className="royal-panel rounded-xl p-6">
                  <p className="text-xs font-semibold tracking-[0.06em] text-gold-700">
                    {kpi.label}
                  </p>
                  <p className="mt-3 font-mono text-3xl font-bold tabular-nums text-obsidian-950">
                    {kpi.value}
                  </p>
                  <p className="mt-1.5 text-xs text-obsidian-800">{kpi.sub}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
