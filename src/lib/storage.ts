import type {
  AwardItem,
  Match,
  OfficialNotice,
  RoyalCupDatabase,
  Team,
  TournamentSettings,
} from '../types';
import { getTeamInitials, normalizeText } from './validation';

const STORAGE_KEY = 'royal_cup_poa_db_v1';
export const DEFAULT_OFFICIAL_WHATSAPP = '(51) 98026-9868';
export const DEFAULT_OFFICIAL_EMAIL = 'royalcupoa@gmail.com';
export const DEFAULT_OFFICIAL_INSTAGRAM = 'https://www.instagram.com/royalcup.poa/';

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createInitialAwards(): AwardItem[] {
  return [
    {
      id: 'award_champion',
      categoryKey: 'champion',
      title: 'Equipe campeã',
      prizeDescription: 'Troféu oficial da Royal Cup POA e medalhas.',
      recipientLabel: '',
      updatedAt: '',
    },
    {
      id: 'award_runner_up',
      categoryKey: 'runner_up',
      title: 'Equipe vice-campeã',
      prizeDescription: 'Somente medalhas (sem troféu).',
      recipientLabel: '',
      updatedAt: '',
    },
    {
      id: 'award_top_scorer',
      categoryKey: 'top_scorer',
      title: 'Artilheiro',
      prizeDescription: '',
      recipientLabel: '',
      updatedAt: '',
    },
    {
      id: 'award_best_goalkeeper',
      categoryKey: 'best_goalkeeper',
      title: 'Melhor goleiro',
      prizeDescription: '',
      recipientLabel: '',
      updatedAt: '',
    },
    {
      id: 'award_mvp',
      categoryKey: 'mvp',
      title: 'Destaque do campeonato',
      prizeDescription: '',
      recipientLabel: '',
      updatedAt: '',
    },
  ];
}

export function createInitialSettings(): TournamentSettings {
  return {
    kickoffIsoDate: '',
    registrationOpen: true,
    editionLabel: 'Edição Oficial · Porto Alegre – RS',
    locationCity: 'Porto Alegre – RS',
    locationVenue: '',
    whatsappNumber: DEFAULT_OFFICIAL_WHATSAPP,
    instagramHandle: DEFAULT_OFFICIAL_INSTAGRAM,
    contactEmail: DEFAULT_OFFICIAL_EMAIL,
    regulationTitle: 'Regulamento Oficial Royal Cup POA',
    regulationUpdatedAt: '',
    regulationSummary:
      'O documento oficial com normas técnicas, critérios de desempate, disciplina, elegibilidade etária (mínimo 18 anos) e conduta esportiva é publicado e atualizado exclusivamente pela organização da Royal Cup POA.',
    regulationArticles: [],
    regulationPdfUrl: '',
    regulationPdfName: '',
    regulationPdfDataUrl: '',
  };
}

export function createEmptyDatabase(): RoyalCupDatabase {
  return {
    version: 1,
    settings: createInitialSettings(),
    teams: [],
    registrations: [],
    matches: [],
    awards: createInitialAwards(),
    notices: [],
  };
}

export function loadDatabase(): RoyalCupDatabase {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyDatabase();
    const parsed = JSON.parse(raw) as Partial<RoyalCupDatabase>;
    const empty = createEmptyDatabase();
    return {
      version: 1,
      settings: {
        ...empty.settings,
        ...(parsed.settings ?? {}),
        whatsappNumber:
          parsed.settings?.whatsappNumber?.trim() || DEFAULT_OFFICIAL_WHATSAPP,
        instagramHandle:
          parsed.settings?.instagramHandle?.trim() || DEFAULT_OFFICIAL_INSTAGRAM,
        contactEmail:
          parsed.settings?.contactEmail?.trim() || DEFAULT_OFFICIAL_EMAIL,
        regulationArticles: Array.isArray(parsed.settings?.regulationArticles)
          ? parsed.settings.regulationArticles
          : [],
      },
      teams: Array.isArray(parsed.teams) ? parsed.teams : [],
      registrations: Array.isArray(parsed.registrations) ? parsed.registrations : [],
      matches: Array.isArray(parsed.matches) ? parsed.matches : [],
      awards:
        Array.isArray(parsed.awards) && parsed.awards.length > 0
          ? parsed.awards
          : empty.awards,
      notices: Array.isArray(parsed.notices) ? parsed.notices : [],
    };
  } catch {
    return createEmptyDatabase();
  }
}

export function saveDatabase(db: RoyalCupDatabase): { ok: boolean; error?: string } {
  try {
    const sanitizedForLocalCache: RoyalCupDatabase = {
      ...db,
      registrations: db.registrations.map((r) => ({
        id: r.id,
        fullName: r.fullName,
        age: r.age,
        phone: '',
        jerseyNumber: r.jerseyNumber,
        teamName: r.teamName,
        teamId: r.teamId,
        status: r.status,
        acceptedRegulation: r.acceptedRegulation,
        acceptedPrivacy: r.acceptedPrivacy,
        goals: r.goals,
        createdAt: r.createdAt,
        paymentStatus: r.paymentStatus,
        paymentAmountCents: r.paymentAmountCents,
        paymentRef: r.paymentRef,
        hasReceipt: r.hasReceipt,
      })),
    };
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(sanitizedForLocalCache),
    );
    return { ok: true };
  } catch {
    return {
      ok: false,
      error:
        'Limite de armazenamento local atingido. Remova PDFs muito grandes ou exporte um backup.',
    };
  }
}

export function ensureTeamForRegistration(
  teams: Team[],
  teamName: string,
): { team: Team; nextTeams: Team[] } {
  const norm = normalizeText(teamName);
  const existing = teams.find((t) => normalizeText(t.name) === norm);
  if (existing) {
    return { team: existing, nextTeams: teams };
  }
  const newTeam: Team = {
    id: generateId('team'),
    name: teamName.trim(),
    groupName: 'A definir',
    status: 'pending',
    emblemInitials: getTeamInitials(teamName),
    crestImageUrl: '',
    createdAt: new Date().toISOString(),
  };
  return { team: newTeam, nextTeams: [...teams, newTeam] };
}

export function exportDatabaseBackupJson(db: RoyalCupDatabase): void {
  const blob = new Blob([JSON.stringify(db, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `royal-cup-poa-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function formatMatchDateTime(iso: string): string {
  if (!iso) return 'Data a definir';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Data a definir';
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const MATCH_STAGE_LABEL: Record<Match['stage'], string> = {
  group: 'Fase de grupos',
  quarterfinal: 'Quartas de final',
  semifinal: 'Semifinal',
  third_place: 'Disputa de 3º lugar',
  final: 'Grande Final',
};

export const MATCH_STATUS_LABEL: Record<Match['status'], string> = {
  scheduled: 'Agendada',
  finished: 'Encerrada',
  postponed: 'Adiada',
};

export const TEAM_STATUS_LABEL: Record<Team['status'], string> = {
  confirmed: 'Confirmada',
  pending: 'Em análise',
  declined: 'Não confirmada',
};

export const REG_STATUS_LABEL: Record<'pending' | 'approved' | 'declined', string> = {
  pending: 'Em análise',
  approved: 'Aprovada',
  declined: 'Recusada',
};

export function sortNotices(notices: OfficialNotice[]): OfficialNotice[] {
  return [...notices].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });
}
