export type TeamStatus = 'confirmed' | 'pending' | 'declined';
export type RegistrationStatus = 'pending' | 'approved' | 'declined';
export type PaymentStatus = 'awaiting_payment' | 'under_review' | 'paid' | 'not_found';
export type MatchStage = 'group' | 'quarterfinal' | 'semifinal' | 'third_place' | 'final';
export type MatchStatus = 'scheduled' | 'finished' | 'postponed';

export type AwardCategoryKey =
  | 'champion'
  | 'runner_up'
  | 'top_scorer'
  | 'best_goalkeeper'
  | 'mvp';

export interface QrSvgData {
  size: number;
  path: string;
}

export interface PublicPaymentConfig {
  feeCents: number;
  pixConfigured: boolean;
  pixPayload?: string;
  qrSvg?: QrSvgData | null;
  qrDataUrl?: string;
  pixMode?: 'static' | 'dynamic';
  envManaged: boolean;
  cnpjFormatted: string;
  cnpjDigits?: string;
  merchantName: string;
  merchantCity: string;
  bankName: string;
  debitCardEnabled: boolean;
  checkoutUrl: string;
  bankIntegrationConfigured?: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export type PaymentHistoryAction =
  | 'notified'
  | 'confirmed'
  | 'rejected'
  | 'webhook_confirmed'
  | 'recovery_requested'
  | 'manual_linked';

export interface PaymentHistoryEntry {
  id: string;
  action: PaymentHistoryAction;
  at: string;
  actor: string;
  amountCents: number;
  transactionId?: string;
  note?: string;
}

export interface PaymentCheckoutSession {
  registrationId: string;
  paymentToken?: string;
  refCode: string;
  amountCents: number;
  athleteName: string;
  teamName: string;
  jerseyNumber: number;
  registrationStatus?: RegistrationStatus;
  paymentStatus: PaymentStatus;
  paymentNotifiedAt?: string;
  paymentConfirmedAt?: string;
  paymentTransactionId?: string;
  paymentRejectedAt?: string;
  paymentRejectionReason?: string;
  hasReceipt?: boolean;
  paymentReceiptOriginalName?: string;
  paymentRecoveryRequested?: boolean;
  paymentRecoveryRequestedAt?: string;
  pixConfigured: boolean;
  pixPayload: string;
  qrSvg?: QrSvgData | null;
  qrDataUrl?: string;
  pixMode?: 'static' | 'dynamic';
  cnpjFormatted: string;
  merchantName: string;
  merchantCity: string;
  bankName: string;
  debitCardEnabled?: boolean;
  checkoutUrl: string;
  bankIntegrationConfigured?: boolean;
  createdAt: string;
}

export interface TournamentSettings {
  kickoffIsoDate: string; // empty string if not set yet by admin
  registrationOpen: boolean;
  editionLabel: string;
  locationCity: string;
  locationVenue: string;
  whatsappNumber: string; // digits only e.g. 5551999999999
  instagramHandle: string; // without @ or full URL
  contactEmail: string;
  regulationTitle: string;
  regulationUpdatedAt: string;
  regulationSummary: string;
  regulationArticles: RegulationArticle[];
  regulationPdfUrl: string;
  regulationPdfName: string;
  regulationPdfDataUrl: string;
  contactUpdatedAt?: string;
  contactUpdatedBy?: string;
  regulationUpdatedBy?: string;
  kickoffUpdatedAt?: string;
  kickoffUpdatedBy?: string;
}

export interface RegulationArticle {
  id: string;
  title: string;
  content: string;
}

export interface Team {
  id: string;
  name: string;
  groupName: string;
  status: TeamStatus;
  emblemInitials: string;
  crestImageUrl: string;
  createdAt: string;
}

export type AdminRecipientSlot = 'admin1' | 'admin2';

export interface ChampionshipEdition {
  id: string;
  name: string;
  editionNumber: number;
  status: 'active' | 'archived';
  nextAdminSlot: AdminRecipientSlot;
  assignmentSequence: number;
  startedAt: string;
  endedAt?: string | null;
  endedBy?: string | null;
  archivedSummary?: Record<string, unknown>;
}

export interface AthleteRegistration {
  id: string;
  fullName: string;
  age: number;
  phone: string;
  jerseyNumber: number;
  teamName: string;
  teamId: string;
  status: RegistrationStatus;
  acceptedRegulation: boolean;
  acceptedPrivacy: boolean;
  goals: number;
  createdAt: string;
  championshipId?: string;
  championshipName?: string;
  assignedAdminSlot?: AdminRecipientSlot;
  assignedAdminOrder?: number;
  assignedAt?: string;
  participatedInGames?: boolean;
  participatedConfirmedAt?: string;
  participatedConfirmedBy?: string;
  paymentStatus?: PaymentStatus;
  paymentAmountCents?: number;
  paymentRef?: string;
  paymentPayerName?: string;
  paymentReceiptRef?: string;
  paymentPayerBank?: string;
  paymentNotifiedAt?: string;
  paymentConfirmedAt?: string;
  paymentConfirmedBy?: string;
  paymentTransactionId?: string;
  paymentRejectedAt?: string;
  paymentRejectedBy?: string;
  paymentRejectionReason?: string;
  hasReceipt?: boolean;
  paymentReceiptOriginalName?: string;
  paymentReceiptMime?: string;
  paymentReceiptUploadedAt?: string;
  paymentRecoveryRequested?: boolean;
  paymentRecoveryRequestedAt?: string;
  paymentRecoveryNote?: string;
  paymentLinkedManually?: boolean;
  paymentHistory?: PaymentHistoryEntry[];
}

export interface Match {
  id: string;
  stage: MatchStage;
  groupName: string;
  roundLabel: string;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number | null;
  awayScore: number | null;
  dateTime: string;
  venue: string;
  status: MatchStatus;
  notes: string;
}

export interface AwardItem {
  id: string;
  categoryKey: AwardCategoryKey;
  title: string;
  prizeDescription: string;
  recipientLabel: string;
  updatedAt: string;
}

export interface OfficialNotice {
  id: string;
  title: string;
  body: string;
  publishedAt: string;
  pinned: boolean;
}

export interface RoyalCupDatabase {
  version: number;
  settings: TournamentSettings;
  teams: Team[];
  registrations: AthleteRegistration[];
  matches: Match[];
  awards: AwardItem[];
  notices: OfficialNotice[];
}

export interface StandingRow {
  teamId: string;
  teamName: string;
  groupName: string;
  emblemInitials: string;
  crestImageUrl: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
}

export interface ScorerRow {
  athleteId: string;
  fullName: string;
  teamName: string;
  jerseyNumber: number;
  goals: number;
}
