import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type PaymentStatusServer =
  | 'awaiting_payment'
  | 'under_review'
  | 'paid'
  | 'not_found';

export type PaymentHistoryActionServer =
  | 'notified'
  | 'confirmed'
  | 'rejected'
  | 'webhook_confirmed'
  | 'recovery_requested'
  | 'manual_linked';

export interface PaymentHistoryEntryServer {
  id: string;
  action: PaymentHistoryActionServer;
  at: string;
  actor: string;
  amountCents: number;
  transactionId?: string;
  note?: string;
}

export interface ServerAthleteRegistration {
  id: string;
  fullName: string;
  age: number;
  phone: string;
  jerseyNumber: number;
  teamName: string;
  teamId: string;
  status: 'pending' | 'approved' | 'declined';
  acceptedRegulation: boolean;
  acceptedPrivacy: boolean;
  goals: number;
  createdAt: string;
  paymentStatus: PaymentStatusServer;
  paymentAmountCents: number;
  paymentRef: string;
  paymentTokenHash: string;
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
  paymentReceiptStoredFile?: string;
  paymentReceiptOriginalName?: string;
  paymentReceiptMime?: string;
  paymentReceiptUploadedAt?: string;
  paymentRecoveryRequested?: boolean;
  paymentRecoveryRequestedAt?: string;
  paymentRecoveryNote?: string;
  paymentLinkedManually?: boolean;
  paymentHistory?: PaymentHistoryEntryServer[];
}

export interface ServerPaymentConfig {
  cnpjKey: string;
  merchantName: string;
  merchantCity: string;
  bankName: string;
  feeCents: number;
  debitCardEnabled: boolean;
  checkoutUrl: string;
  updatedAt: string;
  updatedBy: string;
}

export interface ServerRegulationArticle {
  id: string;
  title: string;
  content: string;
}

export interface ServerSiteSettings {
  whatsappNumber: string;
  instagramHandle: string;
  contactEmail: string;
  locationVenue: string;
  regulationTitle: string;
  regulationSummary: string;
  regulationUpdatedAt: string;
  regulationUpdatedBy: string;
  regulationPdfUrl: string;
  regulationPdfName: string;
  regulationPdfDataUrl: string;
  regulationArticles: ServerRegulationArticle[];
  contactUpdatedAt: string;
  contactUpdatedBy: string;
  kickoffIsoDate: string;
  kickoffUpdatedAt: string;
  kickoffUpdatedBy: string;
}

export interface ServerAdminNotificationSettings {
  admin1Email: string;
  admin1Whatsapp: string;
  admin2Email: string;
  admin2Whatsapp: string;
  updatedAt: string;
  updatedBy: string;
}

export type NotificationEventTypeServer =
  | 'registration_created'
  | 'receipt_attached'
  | 'test';

export type NotificationRecipientSlotServer = 'admin1' | 'admin2';
export type NotificationChannelServer = 'email' | 'whatsapp';
export type NotificationDeliveryStatusServer = 'pending' | 'sent' | 'failed';

export interface ServerAdminNotificationLog {
  id: string;
  dedupKey: string;
  registrationId?: string | null;
  eventType: NotificationEventTypeServer;
  recipientSlot: NotificationRecipientSlotServer;
  channel: NotificationChannelServer;
  status: NotificationDeliveryStatusServer;
  provider: string;
  providerMessageId?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  sentAt?: string | null;
}

export interface ValidatedReceiptPayload {
  buffer: Buffer;
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  ext: 'jpg' | 'png' | 'webp' | 'pdf';
  originalName: string;
}

export type StorageMode = 'supabase' | 'local-dev' | 'unconfigured';

export class StorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

export class DuplicateTransactionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateTransactionError';
  }
}

const DEFAULT_FEE_CENTS = 4000;

interface RegistrationRow {
  id: string;
  full_name: string;
  age: number;
  phone: string;
  jersey_number: number;
  team_name: string;
  team_id: string;
  status: string;
  accepted_regulation: boolean;
  accepted_privacy: boolean;
  goals: number;
  created_at: string;
  payment_status: string;
  payment_amount_cents: number;
  payment_ref: string;
  payment_token_hash: string;
  payment_payer_name: string | null;
  payment_receipt_ref: string | null;
  payment_payer_bank: string | null;
  payment_notified_at: string | null;
  payment_confirmed_at: string | null;
  payment_confirmed_by: string | null;
  payment_transaction_id: string | null;
  payment_rejected_at: string | null;
  payment_rejected_by: string | null;
  payment_rejection_reason: string | null;
  has_receipt: boolean;
  payment_receipt_original_name: string | null;
  payment_receipt_mime: string | null;
  payment_receipt_uploaded_at: string | null;
  payment_recovery_requested: boolean;
  payment_recovery_requested_at: string | null;
  payment_recovery_note: string | null;
  payment_linked_manually: boolean;
  payment_history: unknown;
}

function normalizeHistory(raw: unknown): PaymentHistoryEntryServer[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> =>
      Boolean(entry && typeof entry === 'object'),
    )
    .map((entry) => ({
      id: String(entry.id ?? ''),
      action:
        entry.action === 'confirmed' ||
        entry.action === 'rejected' ||
        entry.action === 'webhook_confirmed' ||
        entry.action === 'recovery_requested' ||
        entry.action === 'manual_linked'
          ? entry.action
          : ('notified' as PaymentHistoryActionServer),
      at: String(entry.at ?? ''),
      actor: String(entry.actor ?? ''),
      amountCents:
        typeof entry.amountCents === 'number' && Number.isFinite(entry.amountCents)
          ? Math.floor(entry.amountCents)
          : DEFAULT_FEE_CENTS,
      transactionId: entry.transactionId ? String(entry.transactionId) : undefined,
      note: entry.note ? String(entry.note) : undefined,
    }));
}

function normalizePaymentStatus(
  raw: unknown,
  hasRejectedAt: boolean,
): PaymentStatusServer {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (val === 'paid' || val === 'PAGO') return 'paid';
  if (val === 'under_review' || val === 'AGUARDANDO_CONFERENCIA') {
    return 'under_review';
  }
  if (val === 'not_found' || val === 'NAO_LOCALIZADO') return 'not_found';
  if (hasRejectedAt) return 'not_found';
  return 'awaiting_payment';
}

function rowToRegistration(row: RegistrationRow): ServerAthleteRegistration {
  return {
    id: String(row.id ?? ''),
    fullName: String(row.full_name ?? ''),
    age: Number(row.age ?? 18),
    phone: String(row.phone ?? ''),
    jerseyNumber: Number(row.jersey_number ?? 0),
    teamName: String(row.team_name ?? ''),
    teamId: String(row.team_id ?? ''),
    status:
      row.status === 'approved' || row.status === 'declined'
        ? row.status
        : 'pending',
    acceptedRegulation: Boolean(row.accepted_regulation),
    acceptedPrivacy: Boolean(row.accepted_privacy),
    goals: Number(row.goals ?? 0),
    createdAt: String(row.created_at ?? new Date().toISOString()),
    paymentStatus: normalizePaymentStatus(
      row.payment_status,
      Boolean(row.payment_rejected_at),
    ),
    paymentAmountCents:
      typeof row.payment_amount_cents === 'number' &&
      Number.isFinite(row.payment_amount_cents) &&
      row.payment_amount_cents > 0
        ? Math.floor(row.payment_amount_cents)
        : DEFAULT_FEE_CENTS,
    paymentRef: String(row.payment_ref ?? ''),
    paymentTokenHash: String(row.payment_token_hash ?? ''),
    paymentPayerName: row.payment_payer_name ?? undefined,
    paymentReceiptRef: row.payment_receipt_ref ?? undefined,
    paymentPayerBank: row.payment_payer_bank ?? undefined,
    paymentNotifiedAt: row.payment_notified_at ?? undefined,
    paymentConfirmedAt: row.payment_confirmed_at ?? undefined,
    paymentConfirmedBy: row.payment_confirmed_by ?? undefined,
    paymentTransactionId: row.payment_transaction_id ?? undefined,
    paymentRejectedAt: row.payment_rejected_at ?? undefined,
    paymentRejectedBy: row.payment_rejected_by ?? undefined,
    paymentRejectionReason: row.payment_rejection_reason ?? undefined,
    hasReceipt: Boolean(row.has_receipt),
    paymentReceiptOriginalName: row.payment_receipt_original_name ?? undefined,
    paymentReceiptMime: row.payment_receipt_mime ?? undefined,
    paymentReceiptUploadedAt: row.payment_receipt_uploaded_at ?? undefined,
    paymentRecoveryRequested: Boolean(row.payment_recovery_requested),
    paymentRecoveryRequestedAt: row.payment_recovery_requested_at ?? undefined,
    paymentRecoveryNote: row.payment_recovery_note ?? undefined,
    paymentLinkedManually: Boolean(row.payment_linked_manually),
    paymentHistory: normalizeHistory(row.payment_history),
  };
}

function registrationToRow(item: ServerAthleteRegistration): RegistrationRow {
  return {
    id: item.id,
    full_name: item.fullName,
    age: item.age,
    phone: item.phone,
    jersey_number: item.jerseyNumber,
    team_name: item.teamName,
    team_id: item.teamId,
    status: item.status,
    accepted_regulation: item.acceptedRegulation,
    accepted_privacy: item.acceptedPrivacy,
    goals: item.goals,
    created_at: item.createdAt,
    payment_status: item.paymentStatus,
    payment_amount_cents: item.paymentAmountCents,
    payment_ref: item.paymentRef,
    payment_token_hash: item.paymentTokenHash,
    payment_payer_name: item.paymentPayerName ?? null,
    payment_receipt_ref: item.paymentReceiptRef ?? null,
    payment_payer_bank: item.paymentPayerBank ?? null,
    payment_notified_at: item.paymentNotifiedAt ?? null,
    payment_confirmed_at: item.paymentConfirmedAt ?? null,
    payment_confirmed_by: item.paymentConfirmedBy ?? null,
    payment_transaction_id: item.paymentTransactionId ?? null,
    payment_rejected_at: item.paymentRejectedAt ?? null,
    payment_rejected_by: item.paymentRejectedBy ?? null,
    payment_rejection_reason: item.paymentRejectionReason ?? null,
    has_receipt: Boolean(item.hasReceipt || item.paymentReceiptStoredFile),
    payment_receipt_original_name: item.paymentReceiptOriginalName ?? null,
    payment_receipt_mime: item.paymentReceiptMime ?? null,
    payment_receipt_uploaded_at: item.paymentReceiptUploadedAt ?? null,
    payment_recovery_requested: Boolean(item.paymentRecoveryRequested),
    payment_recovery_requested_at: item.paymentRecoveryRequestedAt ?? null,
    payment_recovery_note: item.paymentRecoveryNote ?? null,
    payment_linked_manually: Boolean(item.paymentLinkedManually),
    payment_history: Array.isArray(item.paymentHistory)
      ? item.paymentHistory.slice(0, 50)
      : [],
  };
}

export function createRoyalCupStorage(options: {
  rootDir: string;
  isProduction: boolean;
}) {
  const registrationsPath = path.resolve(
    options.rootDir,
    '.royal-cup-registrations.json',
  );
  const paymentConfigPath = path.resolve(
    options.rootDir,
    '.royal-cup-payment-config.json',
  );
  const settingsPath = path.resolve(
    options.rootDir,
    '.royal-cup-settings.json',
  );
  const adminNotificationSettingsPath = path.resolve(
    options.rootDir,
    '.royal-cup-admin-notifications.json',
  );
  const adminNotificationLogsPath = path.resolve(
    options.rootDir,
    '.royal-cup-admin-notification-logs.json',
  );
  const receiptsDir = path.resolve(options.rootDir, '.royal-cup-receipts');

  const rawSupabaseUrl = process.env.SUPABASE_URL?.trim() || '';
  const supabaseUrl = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(
    rawSupabaseUrl.replace(/\/+$/, ''),
  )
    ? rawSupabaseUrl.replace(/\/+$/, '')
    : '';
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  const receiptsBucket =
    (process.env.SUPABASE_RECEIPTS_BUCKET?.trim() || 'payment-receipts').replace(
      /[^a-z0-9-_]/gi,
      '',
    ) || 'payment-receipts';
  const hasSupabase = Boolean(supabaseUrl && supabaseServiceKey);

  const supabase: SupabaseClient | null = hasSupabase
    ? createClient(supabaseUrl, supabaseServiceKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      })
    : null;

  const mode: StorageMode = supabase
    ? 'supabase'
    : options.isProduction
      ? 'unconfigured'
      : 'local-dev';

  const STORAGE_POINTER_PREFIX = 'storage://';

  function parseStoragePointer(
    raw: string,
  ): { bucket: string; objectPath: string } | null {
    if (!raw.startsWith(STORAGE_POINTER_PREFIX)) return null;
    const rest = raw.slice(STORAGE_POINTER_PREFIX.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0 || slashIdx >= rest.length - 1) return null;
    const bucket = rest.slice(0, slashIdx);
    const objectPath = rest.slice(slashIdx + 1);
    if (!bucket || !objectPath || objectPath.includes('..')) return null;
    return { bucket, objectPath };
  }

  async function removeSupabaseStorageObjectIfPointer(
    registrationId: string,
  ): Promise<void> {
    if (!supabase) return;
    try {
      const { data } = await supabase
        .from('payment_receipts')
        .select('file_base64')
        .eq('registration_id', registrationId)
        .maybeSingle();
      const raw = (data as { file_base64?: string } | null)?.file_base64 || '';
      const ptr = parseStoragePointer(raw);
      if (ptr) {
        await supabase.storage.from(ptr.bucket).remove([ptr.objectPath]);
      }
    } catch {
      // Best-effort private bucket cleanup
    }
  }

  function requireConfigured(): void {
    if (mode === 'unconfigured') {
      throw new StorageUnavailableError(
        'Banco de dados Supabase não configurado no servidor. Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.',
      );
    }
  }

  function resolveConfinedReceiptPath(storedFile: string): string | null {
    if (
      !storedFile ||
      storedFile.includes('/') ||
      storedFile.includes('\\') ||
      !/^[a-zA-Z0-9._-]+$/.test(storedFile)
    ) {
      return null;
    }
    const resolved = path.resolve(receiptsDir, storedFile);
    if (!resolved.startsWith(receiptsDir + path.sep)) return null;
    return resolved;
  }

  function removeLocalReceiptFile(storedFile?: string): void {
    if (!storedFile) return;
    const resolved = resolveConfinedReceiptPath(storedFile);
    if (!resolved) return;
    try {
      if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
    } catch {
      // Ignore best-effort cleanup error
    }
  }

  function readLocalRegistrations(): ServerAthleteRegistration[] {
    try {
      if (!fs.existsSync(registrationsPath)) return [];
      const raw = fs.readFileSync(registrationsPath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return (parsed as Partial<ServerAthleteRegistration>[]).map((item) => ({
        id: String(item.id ?? ''),
        fullName: String(item.fullName ?? ''),
        age: Number(item.age ?? 18),
        phone: String(item.phone ?? ''),
        jerseyNumber: Number(item.jerseyNumber ?? 0),
        teamName: String(item.teamName ?? ''),
        teamId: String(item.teamId ?? ''),
        status:
          item.status === 'approved' || item.status === 'declined'
            ? item.status
            : 'pending',
        acceptedRegulation: Boolean(item.acceptedRegulation),
        acceptedPrivacy: Boolean(item.acceptedPrivacy),
        goals: Number(item.goals ?? 0),
        createdAt: String(item.createdAt ?? new Date().toISOString()),
        paymentStatus: normalizePaymentStatus(
          item.paymentStatus,
          Boolean(item.paymentRejectedAt),
        ),
        paymentAmountCents:
          typeof item.paymentAmountCents === 'number' &&
          Number.isFinite(item.paymentAmountCents) &&
          item.paymentAmountCents > 0
            ? Math.floor(item.paymentAmountCents)
            : DEFAULT_FEE_CENTS,
        paymentRef: String(item.paymentRef ?? ''),
        paymentTokenHash: String(item.paymentTokenHash ?? ''),
        paymentPayerName: item.paymentPayerName
          ? String(item.paymentPayerName)
          : undefined,
        paymentReceiptRef: item.paymentReceiptRef
          ? String(item.paymentReceiptRef)
          : undefined,
        paymentPayerBank: item.paymentPayerBank
          ? String(item.paymentPayerBank)
          : undefined,
        paymentNotifiedAt: item.paymentNotifiedAt
          ? String(item.paymentNotifiedAt)
          : undefined,
        paymentConfirmedAt: item.paymentConfirmedAt
          ? String(item.paymentConfirmedAt)
          : undefined,
        paymentConfirmedBy: item.paymentConfirmedBy
          ? String(item.paymentConfirmedBy)
          : undefined,
        paymentTransactionId: item.paymentTransactionId
          ? String(item.paymentTransactionId)
          : undefined,
        paymentRejectedAt: item.paymentRejectedAt
          ? String(item.paymentRejectedAt)
          : undefined,
        paymentRejectedBy: item.paymentRejectedBy
          ? String(item.paymentRejectedBy)
          : undefined,
        paymentRejectionReason: item.paymentRejectionReason
          ? String(item.paymentRejectionReason)
          : undefined,
        hasReceipt: Boolean(item.hasReceipt || item.paymentReceiptStoredFile),
        paymentReceiptStoredFile: item.paymentReceiptStoredFile
          ? String(item.paymentReceiptStoredFile)
          : undefined,
        paymentReceiptOriginalName: item.paymentReceiptOriginalName
          ? String(item.paymentReceiptOriginalName)
          : undefined,
        paymentReceiptMime: item.paymentReceiptMime
          ? String(item.paymentReceiptMime)
          : undefined,
        paymentReceiptUploadedAt: item.paymentReceiptUploadedAt
          ? String(item.paymentReceiptUploadedAt)
          : undefined,
        paymentRecoveryRequested: Boolean(item.paymentRecoveryRequested),
        paymentRecoveryRequestedAt: item.paymentRecoveryRequestedAt
          ? String(item.paymentRecoveryRequestedAt)
          : undefined,
        paymentRecoveryNote: item.paymentRecoveryNote
          ? String(item.paymentRecoveryNote)
          : undefined,
        paymentLinkedManually: Boolean(item.paymentLinkedManually),
        paymentHistory: normalizeHistory(item.paymentHistory),
      }));
    } catch {
      return [];
    }
  }

  function writeLocalRegistrations(items: ServerAthleteRegistration[]): void {
    fs.writeFileSync(registrationsPath, JSON.stringify(items, null, 2), {
      mode: 0o600,
      encoding: 'utf8',
    });
  }

  function isMissingTableError(
    error: { code?: string; message?: string } | null | undefined,
  ): boolean {
    if (!error) return false;
    return (
      error.code === 'PGRST205' ||
      error.code === '42P01' ||
      /could not find the table/i.test(error.message || '')
    );
  }

  function saveLocalReceipt(
    receipt: ValidatedReceiptPayload,
    previousLocalStoredFile?: string,
  ): string {
    fs.mkdirSync(receiptsDir, { recursive: true, mode: 0o700 });
    const storedFile = `rcpt_${crypto.randomBytes(12).toString('hex')}.${receipt.ext}`;
    const resolved = resolveConfinedReceiptPath(storedFile);
    if (!resolved) {
      throw new Error('Falha ao definir caminho seguro do comprovante.');
    }
    fs.writeFileSync(resolved, receipt.buffer, { mode: 0o600 });
    if (previousLocalStoredFile && previousLocalStoredFile !== storedFile) {
      removeLocalReceiptFile(previousLocalStoredFile);
    }
    return storedFile;
  }

  function loadLocalReceipt(
    registration: ServerAthleteRegistration,
  ): { buffer: Buffer; mime: string; originalName: string } | null {
    if (!registration.paymentReceiptStoredFile) return null;
    const resolved = resolveConfinedReceiptPath(
      registration.paymentReceiptStoredFile,
    );
    if (!resolved || !fs.existsSync(resolved)) return null;
    return {
      buffer: fs.readFileSync(resolved),
      mime: registration.paymentReceiptMime || 'application/octet-stream',
      originalName: registration.paymentReceiptOriginalName || 'comprovante',
    };
  }

  function readLocalSettingsFile(): Partial<ServerSiteSettings> {
    try {
      if (!fs.existsSync(settingsPath)) return {};
      const parsed = JSON.parse(
        fs.readFileSync(settingsPath, 'utf8'),
      ) as unknown;
      return parsed && typeof parsed === 'object'
        ? (parsed as Partial<ServerSiteSettings>)
        : {};
    } catch {
      return {};
    }
  }

  function readLocalPaymentConfigFile(): Partial<ServerPaymentConfig> {
    try {
      if (!fs.existsSync(paymentConfigPath)) return {};
      const parsed = JSON.parse(
        fs.readFileSync(paymentConfigPath, 'utf8'),
      ) as unknown;
      return parsed && typeof parsed === 'object'
        ? (parsed as Partial<ServerPaymentConfig>)
        : {};
    } catch {
      return {};
    }
  }

  return {
    getStorageMode(): StorageMode {
      return mode;
    },

    async checkHealth(): Promise<{
      connected: boolean;
      storage: StorageMode;
      errorCode?: string;
      errorMessage?: string;
    }> {
      if (mode === 'unconfigured') {
        return { connected: false, storage: 'unconfigured' };
      }
      if (mode === 'local-dev') {
        return { connected: true, storage: 'local-dev' };
      }
      if (!supabase) {
        return { connected: false, storage: 'unconfigured' };
      }
      try {
        const { error } = await supabase
          .from('registrations')
          .select('id, created_at')
          .limit(1);
        if (error) {
          console.error('[supabase] checkHealth error:', error.code, error.message);
          return {
            connected: false,
            storage: 'supabase',
            errorCode: isMissingTableError(error)
              ? 'SCHEMA_NOT_INITIALIZED'
              : error.code || 'UNKNOWN',
            errorMessage: isMissingTableError(error)
              ? 'Execute supabase/schema.sql no SQL Editor do Supabase para criar as tabelas.'
              : error.message || 'Database error',
          };
        }
        return { connected: true, storage: 'supabase' };
      } catch (err) {
        return {
          connected: false,
          storage: 'supabase',
          errorCode: 'EXCEPTION',
          errorMessage: err instanceof Error ? err.message : 'Unknown exception',
        };
      }
    },

    async listRegistrations(): Promise<ServerAthleteRegistration[]> {
      requireConfigured();
      if (mode === 'local-dev') {
        return readLocalRegistrations();
      }
      const { data, error } = await supabase!
        .from('registrations')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) {
        if (isMissingTableError(error)) {
          if (!options.isProduction) {
            return readLocalRegistrations();
          }
          throw new StorageUnavailableError(
            'As tabelas do Supabase ainda não foram criadas. Execute supabase/schema.sql no SQL Editor do Supabase.',
          );
        }
        console.error('[supabase] listRegistrations error:', error.code, error.message);
        throw new StorageUnavailableError(
          'Falha ao consultar inscrições no banco de dados.',
        );
      }
      return (data as RegistrationRow[]).map(rowToRegistration);
    },

    async findRegistrationById(
      id: string,
    ): Promise<ServerAthleteRegistration | null> {
      requireConfigured();
      if (mode === 'local-dev') {
        return readLocalRegistrations().find((r) => r.id === id) ?? null;
      }
      const { data, error } = await supabase!
        .from('registrations')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) {
        if (isMissingTableError(error)) {
          if (!options.isProduction) {
            return readLocalRegistrations().find((r) => r.id === id) ?? null;
          }
          throw new StorageUnavailableError(
            'As tabelas do Supabase ainda não foram criadas. Execute supabase/schema.sql no SQL Editor do Supabase.',
          );
        }
        throw new StorageUnavailableError(
          'Falha ao localizar inscrição no banco de dados.',
        );
      }
      return data ? rowToRegistration(data as RegistrationRow) : null;
    },

    async insertRegistration(entry: ServerAthleteRegistration): Promise<void> {
      requireConfigured();
      if (mode === 'local-dev') {
        const existing = readLocalRegistrations();
        writeLocalRegistrations([entry, ...existing]);
        return;
      }
      const { error } = await supabase!
        .from('registrations')
        .insert(registrationToRow(entry));
      if (error) {
        if (isMissingTableError(error)) {
          if (!options.isProduction) {
            const existing = readLocalRegistrations();
            writeLocalRegistrations([entry, ...existing]);
            return;
          }
          throw new StorageUnavailableError(
            'As tabelas do Supabase ainda não foram criadas. Execute supabase/schema.sql no SQL Editor do Supabase.',
          );
        }
        if (error.code === '23505') {
          throw new DuplicateTransactionError(
            'Registro duplicado detectado no banco de dados.',
          );
        }
        throw new StorageUnavailableError(
          'Falha ao salvar inscrição no banco de dados.',
        );
      }
    },

    async updateRegistration(entry: ServerAthleteRegistration): Promise<void> {
      requireConfigured();
      if (mode === 'local-dev') {
        const existing = readLocalRegistrations();
        const idx = existing.findIndex((item) => item.id === entry.id);
        if (idx === -1) return;
        existing[idx] = entry;
        writeLocalRegistrations(existing);
        return;
      }
      const row = registrationToRow(entry);
      const { error } = await supabase!
        .from('registrations')
        .update(row)
        .eq('id', entry.id);
      if (error) {
        if (isMissingTableError(error)) {
          if (!options.isProduction) {
            const existing = readLocalRegistrations();
            const idx = existing.findIndex((item) => item.id === entry.id);
            if (idx === -1) return;
            existing[idx] = entry;
            writeLocalRegistrations(existing);
            return;
          }
          throw new StorageUnavailableError(
            'As tabelas do Supabase ainda não foram criadas. Execute supabase/schema.sql no SQL Editor do Supabase.',
          );
        }
        if (
          error.code === '23514' &&
          entry.paymentStatus === 'not_found' &&
          entry.paymentRejectedAt
        ) {
          // Graceful compatibility if an existing Supabase table hasn't updated its CHECK constraint yet
          const fallbackRow: RegistrationRow = {
            ...row,
            payment_status: 'awaiting_payment',
          };
          const fallbackRes = await supabase!
            .from('registrations')
            .update(fallbackRow)
            .eq('id', entry.id);
          if (!fallbackRes.error) {
            return;
          }
        }
        if (error.code === '23505') {
          throw new DuplicateTransactionError(
            'Este identificador de transação Pix já está vinculado a outra inscrição.',
          );
        }
        throw new StorageUnavailableError(
          'Falha ao atualizar inscrição no banco de dados.',
        );
      }
    },

    async deleteRegistrationById(id: string): Promise<void> {
      requireConfigured();
      if (mode === 'local-dev') {
        const existing = readLocalRegistrations();
        const target = existing.find((item) => item.id === id);
        if (target?.paymentReceiptStoredFile) {
          removeLocalReceiptFile(target.paymentReceiptStoredFile);
        }
        writeLocalRegistrations(existing.filter((item) => item.id !== id));
        return;
      }
      // Remove private Storage object first (if stored in bucket), then cascade-delete DB rows
      await removeSupabaseStorageObjectIfPointer(id);
      const { error } = await supabase!
        .from('registrations')
        .delete()
        .eq('id', id);
      if (error) {
        if (isMissingTableError(error) && !options.isProduction) {
          const existing = readLocalRegistrations();
          const target = existing.find((item) => item.id === id);
          if (target?.paymentReceiptStoredFile) {
            removeLocalReceiptFile(target.paymentReceiptStoredFile);
          }
          writeLocalRegistrations(existing.filter((item) => item.id !== id));
          return;
        }
        throw new StorageUnavailableError(
          'Falha ao remover inscrição no banco de dados.',
        );
      }
    },

    async saveReceipt(
      registrationId: string,
      receipt: ValidatedReceiptPayload,
      previousLocalStoredFile?: string,
    ): Promise<string | undefined> {
      requireConfigured();
      if (mode === 'local-dev') {
        return saveLocalReceipt(receipt, previousLocalStoredFile);
      }

      // Clean up any previous private storage object before uploading replacement
      await removeSupabaseStorageObjectIfPointer(registrationId);

      // Prefer private Supabase Storage bucket (public = false, service_role only);
      // transparently fall back to RLS-locked payment_receipts table if bucket is not yet provisioned
      const safeRegSegment = registrationId.replace(/[^a-zA-Z0-9_-]/g, '');
      const objectPath = `${safeRegSegment}/rcpt_${crypto.randomBytes(12).toString('hex')}.${receipt.ext}`;
      let storedPayload = receipt.buffer.toString('base64');

      try {
        const uploadRes = await supabase!.storage
          .from(receiptsBucket)
          .upload(objectPath, receipt.buffer, {
            contentType: receipt.mime,
            upsert: true,
            cacheControl: '0',
          });
        if (!uploadRes.error) {
          storedPayload = `${STORAGE_POINTER_PREFIX}${receiptsBucket}/${objectPath}`;
        }
      } catch {
        // Fallback to RLS-locked payment_receipts table below
      }

      const { error } = await supabase!.from('payment_receipts').upsert(
        {
          registration_id: registrationId,
          original_name: receipt.originalName,
          mime_type: receipt.mime,
          file_base64: storedPayload,
          size_bytes: receipt.buffer.length,
          uploaded_at: new Date().toISOString(),
        },
        { onConflict: 'registration_id' },
      );
      if (error) {
        if (isMissingTableError(error)) {
          if (!options.isProduction) {
            return saveLocalReceipt(receipt, previousLocalStoredFile);
          }
          throw new StorageUnavailableError(
            'As tabelas do Supabase ainda não foram criadas. Execute supabase/schema.sql no SQL Editor do Supabase.',
          );
        }
        throw new StorageUnavailableError(
          'Falha ao armazenar comprovante privado no banco de dados.',
        );
      }
      return undefined;
    },

    async loadReceipt(
      registration: ServerAthleteRegistration,
    ): Promise<{ buffer: Buffer; mime: string; originalName: string } | null> {
      requireConfigured();
      if (mode === 'local-dev') {
        return loadLocalReceipt(registration);
      }

      const { data, error } = await supabase!
        .from('payment_receipts')
        .select('original_name, mime_type, file_base64')
        .eq('registration_id', registration.id)
        .maybeSingle();
      if (error) {
        if (isMissingTableError(error) && !options.isProduction) {
          return loadLocalReceipt(registration);
        }
        return null;
      }
      if (!data) {
        return !options.isProduction ? loadLocalReceipt(registration) : null;
      }
      const row = data as {
        original_name: string;
        mime_type: string;
        file_base64: string;
      };

      const ptr = parseStoragePointer(row.file_base64 || '');
      if (ptr) {
        const dlRes = await supabase!.storage
          .from(ptr.bucket)
          .download(ptr.objectPath);
        if (dlRes.error || !dlRes.data) return null;
        const arrBuf = await dlRes.data.arrayBuffer();
        return {
          buffer: Buffer.from(arrBuf),
          mime: row.mime_type || 'application/octet-stream',
          originalName: row.original_name || 'comprovante',
        };
      }

      return {
        buffer: Buffer.from(row.file_base64, 'base64'),
        mime: row.mime_type || 'application/octet-stream',
        originalName: row.original_name || 'comprovante',
      };
    },

    async readSiteSettings(): Promise<Partial<ServerSiteSettings>> {
      if (mode === 'unconfigured') return {};
      if (mode === 'local-dev') {
        return readLocalSettingsFile();
      }
      try {
        const { data, error } = await supabase!
          .from('site_settings')
          .select('settings_json')
          .eq('id', 'default')
          .maybeSingle();
        if (error) {
          if (isMissingTableError(error) && !options.isProduction) {
            return readLocalSettingsFile();
          }
          return {};
        }
        if (!data) return {};
        const json = (data as { settings_json?: unknown }).settings_json;
        return json && typeof json === 'object'
          ? (json as Partial<ServerSiteSettings>)
          : {};
      } catch {
        return {};
      }
    },

    async writeSiteSettings(
      settings: Partial<ServerSiteSettings>,
    ): Promise<void> {
      requireConfigured();
      if (mode === 'local-dev') {
        fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), {
          mode: 0o600,
          encoding: 'utf8',
        });
        return;
      }
      const { error } = await supabase!.from('site_settings').upsert(
        {
          id: 'default',
          settings_json: settings,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' },
      );
      if (error) {
        if (isMissingTableError(error) && !options.isProduction) {
          fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), {
            mode: 0o600,
            encoding: 'utf8',
          });
          return;
        }
        throw new StorageUnavailableError(
          'Falha ao salvar configurações no banco de dados.',
        );
      }
    },

    async readPaymentConfig(): Promise<Partial<ServerPaymentConfig>> {
      if (mode === 'unconfigured') return {};
      if (mode === 'local-dev') {
        return readLocalPaymentConfigFile();
      }
      try {
        const { data, error } = await supabase!
          .from('payment_config')
          .select('config_json')
          .eq('id', 'default')
          .maybeSingle();
        if (error) {
          if (isMissingTableError(error) && !options.isProduction) {
            return readLocalPaymentConfigFile();
          }
          return {};
        }
        if (!data) return {};
        const json = (data as { config_json?: unknown }).config_json;
        return json && typeof json === 'object'
          ? (json as Partial<ServerPaymentConfig>)
          : {};
      } catch {
        return {};
      }
    },

    async writePaymentConfig(config: ServerPaymentConfig): Promise<void> {
      requireConfigured();
      if (mode === 'local-dev') {
        fs.writeFileSync(paymentConfigPath, JSON.stringify(config, null, 2), {
          mode: 0o600,
          encoding: 'utf8',
        });
        return;
      }
      const { error } = await supabase!.from('payment_config').upsert(
        {
          id: 'default',
          config_json: config,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' },
      );
      if (error) {
        if (isMissingTableError(error) && !options.isProduction) {
          fs.writeFileSync(paymentConfigPath, JSON.stringify(config, null, 2), {
            mode: 0o600,
            encoding: 'utf8',
          });
          return;
        }
        throw new StorageUnavailableError(
          'Falha ao salvar configuração de pagamento no banco de dados.',
        );
      }
    },

    getSupabaseEdgeConfig(): { supabaseUrl: string; serviceRoleKey: string } | null {
      if (!supabaseUrl || !supabaseServiceKey) return null;
      return { supabaseUrl, serviceRoleKey: supabaseServiceKey };
    },

    async readAdminNotificationSettings(): Promise<ServerAdminNotificationSettings> {
      const empty: ServerAdminNotificationSettings = {
        admin1Email: '',
        admin1Whatsapp: '',
        admin2Email: '',
        admin2Whatsapp: '',
        updatedAt: '',
        updatedBy: '',
      };

      const readLocal = (): ServerAdminNotificationSettings => {
        try {
          if (!fs.existsSync(adminNotificationSettingsPath)) return empty;
          const raw = fs.readFileSync(adminNotificationSettingsPath, 'utf8');
          const parsed = JSON.parse(raw) as Partial<ServerAdminNotificationSettings>;
          return {
            admin1Email: String(parsed.admin1Email ?? '').trim(),
            admin1Whatsapp: String(parsed.admin1Whatsapp ?? '').trim(),
            admin2Email: String(parsed.admin2Email ?? '').trim(),
            admin2Whatsapp: String(parsed.admin2Whatsapp ?? '').trim(),
            updatedAt: String(parsed.updatedAt ?? ''),
            updatedBy: String(parsed.updatedBy ?? ''),
          };
        } catch {
          return empty;
        }
      };

      if (mode === 'unconfigured') return empty;
      if (mode === 'local-dev') return readLocal();

      try {
        const { data, error } = await supabase!
          .from('admin_notification_settings')
          .select(
            'admin1_email, admin1_whatsapp, admin2_email, admin2_whatsapp, updated_at, updated_by',
          )
          .eq('id', 'default')
          .maybeSingle();
        if (error) {
          if (isMissingTableError(error) && !options.isProduction) {
            return readLocal();
          }
          return empty;
        }
        if (!data) return empty;
        const row = data as {
          admin1_email?: string;
          admin1_whatsapp?: string;
          admin2_email?: string;
          admin2_whatsapp?: string;
          updated_at?: string;
          updated_by?: string;
        };
        return {
          admin1Email: String(row.admin1_email ?? '').trim(),
          admin1Whatsapp: String(row.admin1_whatsapp ?? '').trim(),
          admin2Email: String(row.admin2_email ?? '').trim(),
          admin2Whatsapp: String(row.admin2_whatsapp ?? '').trim(),
          updatedAt: String(row.updated_at ?? ''),
          updatedBy: String(row.updated_by ?? ''),
        };
      } catch {
        return empty;
      }
    },

    async writeAdminNotificationSettings(
      settings: ServerAdminNotificationSettings,
    ): Promise<void> {
      requireConfigured();

      const writeLocal = () => {
        fs.writeFileSync(
          adminNotificationSettingsPath,
          JSON.stringify(settings, null, 2),
          { mode: 0o600, encoding: 'utf8' },
        );
      };

      if (mode === 'local-dev') {
        writeLocal();
        return;
      }

      const { error } = await supabase!
        .from('admin_notification_settings')
        .upsert(
          {
            id: 'default',
            admin1_email: settings.admin1Email,
            admin1_whatsapp: settings.admin1Whatsapp,
            admin2_email: settings.admin2Email,
            admin2_whatsapp: settings.admin2Whatsapp,
            updated_at: settings.updatedAt || new Date().toISOString(),
            updated_by: settings.updatedBy,
          },
          { onConflict: 'id' },
        );
      if (error) {
        if (isMissingTableError(error)) {
          if (!options.isProduction) {
            writeLocal();
            return;
          }
          throw new StorageUnavailableError(
            'As tabelas de notificação do Supabase ainda não foram criadas. Execute o supabase/schema.sql atualizado no SQL Editor do Supabase.',
          );
        }
        throw new StorageUnavailableError(
          'Falha ao salvar configurações privadas de notificação no Supabase.',
        );
      }
    },

    async reserveNotificationLog(entry: {
      id: string;
      dedupKey: string;
      registrationId?: string | null;
      eventType: NotificationEventTypeServer;
      recipientSlot: NotificationRecipientSlotServer;
      channel: NotificationChannelServer;
      provider: string;
      createdAt: string;
    }): Promise<{ reserved: boolean; duplicate: boolean }> {
      const readLocalLogs = (): ServerAdminNotificationLog[] => {
        try {
          if (!fs.existsSync(adminNotificationLogsPath)) return [];
          const raw = fs.readFileSync(adminNotificationLogsPath, 'utf8');
          const parsed = JSON.parse(raw) as unknown;
          return Array.isArray(parsed)
            ? (parsed as ServerAdminNotificationLog[])
            : [];
        } catch {
          return [];
        }
      };

      const writeLocalLogs = (list: ServerAdminNotificationLog[]) => {
        fs.writeFileSync(
          adminNotificationLogsPath,
          JSON.stringify(list.slice(0, 200), null, 2),
          { mode: 0o600, encoding: 'utf8' },
        );
      };

      const reserveLocal = (): { reserved: boolean; duplicate: boolean } => {
        const list = readLocalLogs();
        if (entry.eventType !== 'test') {
          const alreadyExists = list.some(
            (item) =>
              item.dedupKey === entry.dedupKey &&
              (item.status === 'pending' || item.status === 'sent'),
          );
          if (alreadyExists) {
            return { reserved: false, duplicate: true };
          }
        }
        writeLocalLogs([
          {
            ...entry,
            status: 'pending',
            providerMessageId: null,
            errorMessage: null,
            sentAt: null,
          },
          ...list,
        ]);
        return { reserved: true, duplicate: false };
      };

      if (mode === 'unconfigured') {
        return { reserved: false, duplicate: false };
      }
      if (mode === 'local-dev') {
        return reserveLocal();
      }

      const { error } = await supabase!
        .from('admin_notification_logs')
        .insert({
          id: entry.id,
          dedup_key: entry.dedupKey,
          registration_id:
            entry.eventType === 'test' ? null : entry.registrationId ?? null,
          event_type: entry.eventType,
          recipient_slot: entry.recipientSlot,
          channel: entry.channel,
          status: 'pending',
          provider: entry.provider,
          created_at: entry.createdAt,
        });

      if (error) {
        if (error.code === '23505') {
          return { reserved: false, duplicate: true };
        }
        if (isMissingTableError(error) && !options.isProduction) {
          return reserveLocal();
        }
        return { reserved: false, duplicate: false };
      }

      return { reserved: true, duplicate: false };
    },

    async finalizeNotificationLog(
      id: string,
      update: {
        status: 'sent' | 'failed';
        providerMessageId?: string | null;
        errorMessage?: string | null;
        sentAt?: string | null;
      },
    ): Promise<void> {
      const finalizeLocal = () => {
        try {
          if (!fs.existsSync(adminNotificationLogsPath)) return;
          const raw = fs.readFileSync(adminNotificationLogsPath, 'utf8');
          const parsed = JSON.parse(raw) as ServerAdminNotificationLog[];
          if (!Array.isArray(parsed)) return;
          const next = parsed.map((item) =>
            item.id === id
              ? {
                  ...item,
                  status: update.status,
                  providerMessageId: update.providerMessageId ?? null,
                  errorMessage: update.errorMessage ?? null,
                  sentAt: update.sentAt ?? null,
                }
              : item,
          );
          fs.writeFileSync(
            adminNotificationLogsPath,
            JSON.stringify(next.slice(0, 200), null, 2),
            { mode: 0o600, encoding: 'utf8' },
          );
        } catch {
          // Best-effort log update
        }
      };

      if (mode === 'unconfigured') return;
      if (mode === 'local-dev') {
        finalizeLocal();
        return;
      }

      try {
        const { error } = await supabase!
          .from('admin_notification_logs')
          .update({
            status: update.status,
            provider_message_id: update.providerMessageId ?? null,
            error_message: update.errorMessage
              ? update.errorMessage.slice(0, 300)
              : null,
            sent_at: update.sentAt ?? null,
          })
          .eq('id', id);
        if (error && isMissingTableError(error) && !options.isProduction) {
          finalizeLocal();
        }
      } catch {
        // Best-effort log update
      }
    },

    async listAdminNotificationLogs(
      limit = 40,
    ): Promise<ServerAdminNotificationLog[]> {
      const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
      const readLocalLogs = (): ServerAdminNotificationLog[] => {
        try {
          if (!fs.existsSync(adminNotificationLogsPath)) return [];
          const raw = fs.readFileSync(adminNotificationLogsPath, 'utf8');
          const parsed = JSON.parse(raw) as unknown;
          return Array.isArray(parsed)
            ? (parsed as ServerAdminNotificationLog[]).slice(0, safeLimit)
            : [];
        } catch {
          return [];
        }
      };

      if (mode === 'unconfigured') return [];
      if (mode === 'local-dev') return readLocalLogs();

      try {
        const { data, error } = await supabase!
          .from('admin_notification_logs')
          .select(
            'id, dedup_key, registration_id, event_type, recipient_slot, channel, status, provider, provider_message_id, error_message, created_at, sent_at',
          )
          .order('created_at', { ascending: false })
          .limit(safeLimit);
        if (error) {
          if (isMissingTableError(error) && !options.isProduction) {
            return readLocalLogs();
          }
          return [];
        }
        return (
          (data as {
            id: string;
            dedup_key: string;
            registration_id: string | null;
            event_type: string;
            recipient_slot: string;
            channel: string;
            status: string;
            provider: string;
            provider_message_id: string | null;
            error_message: string | null;
            created_at: string;
            sent_at: string | null;
          }[]) ?? []
        ).map((row) => ({
          id: String(row.id),
          dedupKey: String(row.dedup_key),
          registrationId: row.registration_id,
          eventType:
            row.event_type === 'receipt_attached' || row.event_type === 'test'
              ? row.event_type
              : 'registration_created',
          recipientSlot: row.recipient_slot === 'admin2' ? 'admin2' : 'admin1',
          channel: row.channel === 'whatsapp' ? 'whatsapp' : 'email',
          status:
            row.status === 'sent' || row.status === 'failed'
              ? row.status
              : 'pending',
          provider: String(row.provider ?? ''),
          providerMessageId: row.provider_message_id,
          errorMessage: row.error_message,
          createdAt: String(row.created_at),
          sentAt: row.sent_at,
        }));
      } catch {
        return [];
      }
    },
  };
}
