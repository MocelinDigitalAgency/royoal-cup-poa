import type {
  AthleteRegistration,
  Match,
  ScorerRow,
  StandingRow,
  Team,
} from '../types';

export function computeStandings(
  teams: Team[],
  matches: Match[],
  groupFilter?: string,
): StandingRow[] {
  const map = new Map<string, StandingRow>();

  teams
    .filter((team) => team.status !== 'declined')
    .filter((team) => !groupFilter || groupFilter === 'ALL' || team.groupName === groupFilter)
    .forEach((team) => {
      map.set(team.id, {
        teamId: team.id,
        teamName: team.name,
        groupName: team.groupName || 'A definir',
        emblemInitials: team.emblemInitials,
        crestImageUrl: team.crestImageUrl,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDiff: 0,
        points: 0,
      });
    });

  matches
    .filter(
      (match) =>
        match.stage === 'group' &&
        match.status === 'finished' &&
        match.homeScore !== null &&
        match.awayScore !== null,
    )
    .forEach((match) => {
      const home = map.get(match.homeTeamId);
      const away = map.get(match.awayTeamId);
      const hs = Number(match.homeScore);
      const as = Number(match.awayScore);

      if (home) {
        home.played += 1;
        home.goalsFor += hs;
        home.goalsAgainst += as;
        if (hs > as) {
          home.won += 1;
          home.points += 3;
        } else if (hs === as) {
          home.drawn += 1;
          home.points += 1;
        } else {
          home.lost += 1;
        }
        home.goalDiff = home.goalsFor - home.goalsAgainst;
      }

      if (away) {
        away.played += 1;
        away.goalsFor += as;
        away.goalsAgainst += hs;
        if (as > hs) {
          away.won += 1;
          away.points += 3;
        } else if (as === hs) {
          away.drawn += 1;
          away.points += 1;
        } else {
          away.lost += 1;
        }
        away.goalDiff = away.goalsFor - away.goalsAgainst;
      }
    });

  return Array.from(map.values()).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    if (b.goalDiff !== a.goalDiff) return b.goalDiff - a.goalDiff;
    if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
    return a.teamName.localeCompare(b.teamName, 'pt-BR');
  });
}

export function computeTopScorers(registrations: AthleteRegistration[]): ScorerRow[] {
  return registrations
    .filter((item) => item.status !== 'declined' && item.goals > 0)
    .sort((a, b) => {
      if (b.goals !== a.goals) return b.goals - a.goals;
      return a.fullName.localeCompare(b.fullName, 'pt-BR');
    })
    .map((item) => ({
      athleteId: item.id,
      fullName: item.fullName,
      teamName: item.teamName,
      jerseyNumber: item.jerseyNumber,
      goals: item.goals,
    }));
}

export function computeTeamAthleteCounts(
  registrations: AthleteRegistration[],
): Map<string, number> {
  const counts = new Map<string, number>();
  registrations
    .filter((item) => item.status !== 'declined')
    .forEach((item) => {
      counts.set(item.teamId, (counts.get(item.teamId) ?? 0) + 1);
    });
  return counts;
}

export function computeChampionshipStats(
  teams: Team[],
  registrations: AthleteRegistration[],
  matches: Match[],
) {
  const confirmedTeams = teams.filter((t) => t.status === 'confirmed').length;
  const activeRegistrations = registrations.filter((r) => r.status !== 'declined').length;
  const approvedAthletes = registrations.filter((r) => r.status === 'approved').length;
  const pendingAthletes = registrations.filter((r) => r.status === 'pending').length;
  const finishedMatches = matches.filter(
    (m) => m.status === 'finished' && m.homeScore !== null && m.awayScore !== null,
  );
  const totalGoals = finishedMatches.reduce(
    (sum, m) => sum + Number(m.homeScore ?? 0) + Number(m.awayScore ?? 0),
    0,
  );
  const avgGoals =
    finishedMatches.length > 0 ? totalGoals / finishedMatches.length : 0;

  return {
    confirmedTeams,
    totalTeams: teams.filter((t) => t.status !== 'declined').length,
    activeRegistrations,
    approvedAthletes,
    pendingAthletes,
    scheduledMatches: matches.filter((m) => m.status === 'scheduled').length,
    finishedMatchesCount: finishedMatches.length,
    totalGoals,
    avgGoals,
  };
}
