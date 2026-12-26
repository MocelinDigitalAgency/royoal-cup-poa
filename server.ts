import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import QRCode from 'qrcode';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);

interface OrganizerRecord {
  id: 'manoella' | 'arthur';
  displayName: string;
  normalizedName: string;
  envVar: 'ADMIN_MANOELLA_PASSWORD' | 'ADMIN_ARTHUR_PASSWORD';
}

interface StoredCredential {
  salt: string;
  hashHex: string;
}

interface CredentialsFile {
  master?: StoredCredential;
  manoella?: StoredCredential;
  arthur?: StoredCredential;
}

interface ActiveSession {
  organizerId: OrganizerRecord['id'];
  displayName: string;
  expiresAt: number;
}

const ORGANIZERS: OrganizerRecord[] = [
  {
    id: 'manoella',
    displayName: 'Manoella Mocelin',
    normalizedName: 'manoella mocelin',
    envVar: 'ADMIN_MANOELLA_PASSWORD',
  },
  {
    id: 'arthur',
    displayName: 'Arthur Staub',
    normalizedName: 'arthur staub',
    envVar: 'ADMIN_ARTHUR_PASSWORD',
  },
];

const SESSION_TTL_MS = 1000 * 60 * 60 * 4; // 4 hours
const SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET?.trim() ||
  crypto.randomBytes(32).toString('hex');

const CREDENTIALS_STORE_PATH = path.resolve(
  __dirname,
  '.royal-cup-admin-creds.json',
);
const REGISTRATIONS_STORE_PATH = path.resolve(
  __dirname,
  '.royal-cup-registrations.json',
);
const PAYMENT_CONFIG_STORE_PATH = path.resolve(
  __dirname,
  '.royal-cup-payment-config.json',
);
const PUBLIC_PIX_CONFIG_PATH = path.resolve(
  __dirname,
  'src',
  'config',
  'publicPixConfig.json',
);
const SETTINGS_STORE_PATH = path.resolve(
  __dirname,
  '.royal-cup-settings.json',
);
const RECEIPTS_STORE_DIR = path.resolve(__dirname, '.royal-cup-receipts');
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024; // 4 MB decoded
const DEFAULT_FEE_CENTS = 4000; // R$ 40,00 per athlete
const STATIC_PIX_TXID = 'ROYALCUPPOA';

type PaymentStatusServer = 'awaiting_payment' | 'under_review' | 'paid';

interface ServerPaymentConfig {
  cnpjKey: string; // 14 digits only
  merchantName: string;
  merchantCity: string;
  bankName: string;
  feeCents: number;
  debitCardEnabled: boolean;
  checkoutUrl: string;
  updatedAt: string;
  updatedBy: string;
}

type PaymentHistoryActionServer =
  | 'notified'
  | 'confirmed'
  | 'rejected'
  | 'webhook_confirmed'
  | 'recovery_requested'
  | 'manual_linked';

interface PaymentHistoryEntryServer {
  id: string;
  action: PaymentHistoryActionServer;
  at: string;
  actor: string;
  amountCents: number;
  transactionId?: string;
  note?: string;
}

interface ServerAthleteRegistration {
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

function normalizeTransactionIdServer(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9._-]/g, '')
    .slice(0, 64);
}

function findDuplicateTransactionOwner(
  list: ServerAthleteRegistration[],
  txId: string,
  excludeRegId: string,
): ServerAthleteRegistration | undefined {
  const norm = normalizeTransactionIdServer(txId);
  if (!norm) return undefined;
  return list.find(
    (item) =>
      item.id !== excludeRegId &&
      Boolean(item.paymentTransactionId) &&
      normalizeTransactionIdServer(item.paymentTransactionId) === norm,
  );
}

function generateUniqueManualTransactionId(
  list: ServerAthleteRegistration[],
): string {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = `MAN-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    if (!findDuplicateTransactionOwner(list, candidate, '')) {
      return candidate;
    }
  }
  return `MAN-${Date.now().toString(36).toUpperCase()}`;
}

function appendPaymentHistory(
  existing: PaymentHistoryEntryServer[] | undefined,
  entry: Omit<PaymentHistoryEntryServer, 'id'>,
): PaymentHistoryEntryServer[] {
  const list = Array.isArray(existing) ? existing : [];
  const next: PaymentHistoryEntryServer = {
    id: `pay_${crypto.randomBytes(4).toString('hex')}`,
    ...entry,
  };
  return [next, ...list].slice(0, 50);
}

function readRegistrationsFile(): ServerAthleteRegistration[] {
  try {
    if (!fs.existsSync(REGISTRATIONS_STORE_PATH)) return [];
    const raw = fs.readFileSync(REGISTRATIONS_STORE_PATH, 'utf8');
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
      paymentStatus:
        item.paymentStatus === 'paid' || item.paymentStatus === 'under_review'
          ? item.paymentStatus
          : 'awaiting_payment',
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
        ? normalizeTransactionIdServer(item.paymentTransactionId)
        : undefined,
      paymentRejectedAt: item.paymentRejectedAt
        ? String(item.paymentRejectedAt)
        : undefined,
      paymentRejectedBy: item.paymentRejectedBy
        ? String(item.paymentRejectedBy)
        : undefined,
      paymentRejectionReason: item.paymentRejectionReason
        ? String(item.paymentRejectionReason).slice(0, 160)
        : undefined,
      paymentReceiptStoredFile: item.paymentReceiptStoredFile
        ? path.basename(String(item.paymentReceiptStoredFile))
        : undefined,
      paymentReceiptOriginalName: item.paymentReceiptOriginalName
        ? sanitizeReceiptDisplayName(String(item.paymentReceiptOriginalName))
        : undefined,
      paymentReceiptMime:
        item.paymentReceiptMime === 'image/jpeg' ||
        item.paymentReceiptMime === 'image/png' ||
        item.paymentReceiptMime === 'image/webp' ||
        item.paymentReceiptMime === 'application/pdf'
          ? item.paymentReceiptMime
          : undefined,
      paymentReceiptUploadedAt: item.paymentReceiptUploadedAt
        ? String(item.paymentReceiptUploadedAt)
        : undefined,
      paymentRecoveryRequested: Boolean(item.paymentRecoveryRequested),
      paymentRecoveryRequestedAt: item.paymentRecoveryRequestedAt
        ? String(item.paymentRecoveryRequestedAt)
        : undefined,
      paymentRecoveryNote: item.paymentRecoveryNote
        ? String(item.paymentRecoveryNote).slice(0, 300)
        : undefined,
      paymentLinkedManually: Boolean(item.paymentLinkedManually),
      paymentHistory: Array.isArray(item.paymentHistory)
        ? item.paymentHistory
            .filter(
              (h): h is PaymentHistoryEntryServer =>
                Boolean(h) &&
                typeof h === 'object' &&
                typeof (h as PaymentHistoryEntryServer).at === 'string' &&
                ((h as PaymentHistoryEntryServer).action === 'notified' ||
                  (h as PaymentHistoryEntryServer).action === 'confirmed' ||
                  (h as PaymentHistoryEntryServer).action === 'rejected' ||
                  (h as PaymentHistoryEntryServer).action === 'webhook_confirmed' ||
                  (h as PaymentHistoryEntryServer).action === 'recovery_requested' ||
                  (h as PaymentHistoryEntryServer).action === 'manual_linked'),
            )
            .slice(0, 50)
            .map((h) => ({
              id: String(h.id || `pay_${crypto.randomBytes(4).toString('hex')}`),
              action: h.action,
              at: String(h.at),
              actor: String(h.actor || 'Organização').slice(0, 80),
              amountCents:
                typeof h.amountCents === 'number' &&
                Number.isFinite(h.amountCents) &&
                h.amountCents > 0
                  ? Math.floor(h.amountCents)
                  : DEFAULT_FEE_CENTS,
              transactionId: h.transactionId
                ? normalizeTransactionIdServer(h.transactionId)
                : undefined,
              note: h.note ? String(h.note).slice(0, 240) : undefined,
            }))
        : undefined,
    }));
  } catch {
    return [];
  }
}

function writeRegistrationsFile(items: ServerAthleteRegistration[]): void {
  fs.writeFileSync(REGISTRATIONS_STORE_PATH, JSON.stringify(items, null, 2), {
    mode: 0o600,
    encoding: 'utf8',
  });
}

function sanitizeReceiptDisplayName(name: string): string {
  return name
    .replace(/[\r\n\0/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'comprovante';
}

function resolveConfinedReceiptPath(storedFile: string): string | null {
  const safeName = path.basename(storedFile);
  if (!safeName || !/^rcpt_[a-f0-9]{24}\.(jpg|png|webp|pdf)$/.test(safeName)) {
    return null;
  }
  const resolved = path.resolve(RECEIPTS_STORE_DIR, safeName);
  if (!resolved.startsWith(RECEIPTS_STORE_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function removeStoredReceiptFile(storedFile?: string): void {
  if (!storedFile) return;
  const resolved = resolveConfinedReceiptPath(storedFile);
  if (!resolved) return;
  try {
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // Ignore cleanup errors
  }
}

interface ValidatedReceipt {
  buffer: Buffer;
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  ext: 'jpg' | 'png' | 'webp' | 'pdf';
  originalName: string;
}

function parseAndValidateReceiptFile(raw: unknown): {
  receipt?: ValidatedReceipt;
  error?: string;
} {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object') {
    return { error: 'Arquivo de comprovante inválido.' };
  }
  const obj = raw as {
    name?: unknown;
    type?: unknown;
    dataUrl?: unknown;
  };
  const dataUrl = typeof obj.dataUrl === 'string' ? obj.dataUrl.trim() : '';
  if (!dataUrl) return {};

  const match = dataUrl.match(
    /^data:(image\/jpeg|image\/png|image\/webp|application\/pdf);base64,([A-Za-z0-9+/=]+)$/,
  );
  if (!match) {
    return {
      error: 'Envie o comprovante em JPG, PNG, WEBP ou PDF válido.',
    };
  }

  const declaredMime = match[1] as ValidatedReceipt['mime'];
  const base64Payload = match[2];
  // Quick pre-decode cap to prevent large memory allocations
  if (base64Payload.length > Math.ceil((MAX_RECEIPT_BYTES * 4) / 3) + 64) {
    return { error: 'O comprovante deve ter no máximo 4 MB.' };
  }

  const buffer = Buffer.from(base64Payload, 'base64');
  if (buffer.length < 16) {
    return { error: 'Arquivo de comprovante vazio ou corrompido.' };
  }
  if (buffer.length > MAX_RECEIPT_BYTES) {
    return { error: 'O comprovante deve ter no máximo 4 MB.' };
  }

  // Verify real file signature (magic bytes) against declared MIME type
  const isJpeg =
    buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isWebp =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const isPdf = buffer.subarray(0, 5).toString('ascii') === '%PDF-';

  let verifiedExt: ValidatedReceipt['ext'] | null = null;
  if (declaredMime === 'image/jpeg' && isJpeg) verifiedExt = 'jpg';
  else if (declaredMime === 'image/png' && isPng) verifiedExt = 'png';
  else if (declaredMime === 'image/webp' && isWebp) verifiedExt = 'webp';
  else if (declaredMime === 'application/pdf' && isPdf) verifiedExt = 'pdf';

  if (!verifiedExt) {
    return {
      error:
        'O conteúdo do arquivo não corresponde ao formato permitido (JPG, PNG, WEBP ou PDF).',
    };
  }

  const originalName = sanitizeReceiptDisplayName(
    typeof obj.name === 'string' ? obj.name : `comprovante.${verifiedExt}`,
  );

  return {
    receipt: {
      buffer,
      mime: declaredMime,
      ext: verifiedExt,
      originalName,
    },
  };
}

function saveValidatedReceiptFile(receipt: ValidatedReceipt): string {
  fs.mkdirSync(RECEIPTS_STORE_DIR, { recursive: true, mode: 0o700 });
  const storedFile = `rcpt_${crypto.randomBytes(12).toString('hex')}.${receipt.ext}`;
  const resolved = resolveConfinedReceiptPath(storedFile);
  if (!resolved) {
    throw new Error('Falha ao definir caminho seguro do comprovante.');
  }
  fs.writeFileSync(resolved, receipt.buffer, { mode: 0o600 });
  return storedFile;
}

function sanitizeRegistrationForAdmin(item: ServerAthleteRegistration) {
  const {
    paymentTokenHash: _hiddenToken,
    paymentReceiptStoredFile,
    ...safe
  } = item;
  return {
    ...safe,
    hasReceipt: Boolean(paymentReceiptStoredFile),
  };
}

function onlyDigitsServer(val: string): string {
  return val.replace(/\D/g, '');
}

function formatCnpjServer(digits: string): string {
  const clean = onlyDigitsServer(digits).slice(0, 14);
  if (clean.length !== 14) return clean;
  return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12, 14)}`;
}

function isValidCnpjServer(value: string): boolean {
  const digits = onlyDigitsServer(value);
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const calc = (slice: string, weights: number[]): number => {
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) {
      sum += Number(slice[i]) * weights[i];
    }
    const mod = sum % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const d1 = calc(digits.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (d1 !== Number(digits[12])) return false;

  const d2 = calc(digits.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d2 === Number(digits[13]);
}

function isValidPixKeyValueServer(raw: string): boolean {
  const value = raw.trim();
  if (value.length < 6 || value.length > 80) return false;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return true;
  if (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    return true;
  }
  if (/[a-zA-ZÀ-ÿ]/.test(value)) return false;
  const digits = onlyDigitsServer(value);
  if (/^(\d)\1+$/.test(digits)) return false;
  if (digits.length === 14 && isValidCnpjServer(digits)) return true;
  if (digits.length === 11 || digits.length === 10) return true;
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    return true;
  }
  return false;
}

function isSafeHttpsUrl(value: string): boolean {
  if (!value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function readPaymentConfigFile(): Partial<ServerPaymentConfig> {
  try {
    if (!fs.existsSync(PAYMENT_CONFIG_STORE_PATH)) return {};
    const raw = fs.readFileSync(PAYMENT_CONFIG_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Partial<ServerPaymentConfig>)
      : {};
  } catch {
    return {};
  }
}

function writePaymentConfigFile(config: ServerPaymentConfig): void {
  fs.writeFileSync(PAYMENT_CONFIG_STORE_PATH, JSON.stringify(config, null, 2), {
    mode: 0o600,
    encoding: 'utf8',
  });
}

interface ServerRegulationArticle {
  id: string;
  title: string;
  content: string;
}

interface ServerSiteSettings {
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

function readSiteSettingsFile(): Partial<ServerSiteSettings> {
  try {
    if (!fs.existsSync(SETTINGS_STORE_PATH)) return {};
    const raw = fs.readFileSync(SETTINGS_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Partial<ServerSiteSettings>)
      : {};
  } catch {
    return {};
  }
}

function writeSiteSettingsFile(settings: Partial<ServerSiteSettings>): void {
  fs.writeFileSync(SETTINGS_STORE_PATH, JSON.stringify(settings, null, 2), {
    mode: 0o600,
    encoding: 'utf8',
  });
}

function isSafePdfDataUrl(value: string): boolean {
  if (!value) return true;
  if (!value.startsWith('data:application/pdf;base64,')) return false;
  // Cap raw base64 payload (~2MB PDF becomes ~2.7MB base64)
  return value.length <= 3_000_000;
}

function isPaymentEnvManaged(): boolean {
  return Boolean(process.env.PIX_CNPJ_KEY?.trim());
}

function readPublicPixDefaults(): Partial<ServerPaymentConfig> {
  try {
    if (!fs.existsSync(PUBLIC_PIX_CONFIG_PATH)) return {};
    const raw = fs.readFileSync(PUBLIC_PIX_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Partial<ServerPaymentConfig>)
      : {};
  } catch {
    return {};
  }
}

function getEffectivePaymentConfig(): ServerPaymentConfig {
  const fileCfg = readPaymentConfigFile();
  const publicDefaults = readPublicPixDefaults();
  const envCnpj = onlyDigitsServer(process.env.PIX_CNPJ_KEY?.trim() || '');
  const defaultCnpj = onlyDigitsServer(publicDefaults.cnpjKey || '');
  const cnpjKey =
    envCnpj && isValidCnpjServer(envCnpj)
      ? envCnpj
      : fileCfg.cnpjKey && isValidCnpjServer(fileCfg.cnpjKey)
        ? onlyDigitsServer(fileCfg.cnpjKey)
        : defaultCnpj && isValidCnpjServer(defaultCnpj)
          ? defaultCnpj
          : '';

  const rawEnvCheckout = process.env.PAYMENT_GATEWAY_URL?.trim() || '';
  const checkoutUrl = isSafeHttpsUrl(rawEnvCheckout)
    ? rawEnvCheckout
    : fileCfg.checkoutUrl && isSafeHttpsUrl(fileCfg.checkoutUrl)
      ? fileCfg.checkoutUrl.trim()
      : '';

  const feeCents =
    typeof fileCfg.feeCents === 'number' &&
    Number.isInteger(fileCfg.feeCents) &&
    fileCfg.feeCents >= 100 &&
    fileCfg.feeCents <= 100000
      ? fileCfg.feeCents
      : typeof publicDefaults.feeCents === 'number' &&
          Number.isInteger(publicDefaults.feeCents) &&
          publicDefaults.feeCents >= 100 &&
          publicDefaults.feeCents <= 100000
        ? publicDefaults.feeCents
        : DEFAULT_FEE_CENTS;

  return {
    cnpjKey,
    merchantName: (
      process.env.PIX_MERCHANT_NAME?.trim() ||
      fileCfg.merchantName ||
      publicDefaults.merchantName ||
      'ROYAL CUP POA'
    ).trim(),
    merchantCity: (
      process.env.PIX_MERCHANT_CITY?.trim() ||
      fileCfg.merchantCity ||
      publicDefaults.merchantCity ||
      'Porto Alegre'
    ).trim(),
    bankName: (
      process.env.PIX_BANK_NAME?.trim() ||
      fileCfg.bankName ||
      publicDefaults.bankName ||
      'Nubank PJ'
    ).trim(),
    feeCents,
    debitCardEnabled: Boolean(fileCfg.debitCardEnabled),
    checkoutUrl,
    updatedAt: typeof fileCfg.updatedAt === 'string' ? fileCfg.updatedAt : '',
    updatedBy: typeof fileCfg.updatedBy === 'string' ? fileCfg.updatedBy : '',
  };
}

function getStaticPixPayload(cfg: ServerPaymentConfig): string {
  if (!cfg.cnpjKey || !isValidCnpjServer(cfg.cnpjKey)) return '';
  return buildPixBrCode({
    cnpjKey: cfg.cnpjKey,
    merchantName: cfg.merchantName,
    merchantCity: cfg.merchantCity,
    amountCents: cfg.feeCents,
    txId: STATIC_PIX_TXID,
  });
}

interface QrSvgData {
  size: number;
  path: string;
}

function renderPixQrSvgData(pixPayload: string): QrSvgData | null {
  if (!pixPayload) return null;
  try {
    const qr = QRCode.create(pixPayload, { errorCorrectionLevel: 'M' });
    const size = qr.modules.size;
    if (!Number.isInteger(size) || size <= 0) return null;
    const parts: string[] = [];
    for (let y = 0; y < size; y++) {
      let x = 0;
      while (x < size) {
        if (qr.modules.get(x, y)) {
          const start = x;
          while (x < size && qr.modules.get(x, y)) x++;
          parts.push(`M${start},${y}h${x - start}v1h-${x - start}z`);
        } else {
          x++;
        }
      }
    }
    return { size, path: parts.join('') };
  } catch {
    return null;
  }
}

async function renderPixQrDataUrl(pixPayload: string): Promise<string> {
  if (!pixPayload) return '';
  try {
    return await QRCode.toDataURL(pixPayload, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#171206',
        light: '#FFFFFF',
      },
    });
  } catch {
    return '';
  }
}

async function renderPixQrBuffer(pixPayload: string): Promise<Buffer | null> {
  if (!pixPayload) return null;
  try {
    return await QRCode.toBuffer(pixPayload, {
      type: 'png',
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#171206',
        light: '#FFFFFF',
      },
    });
  } catch {
    return null;
  }
}

function isBankIntegrationConfigured(): boolean {
  return Boolean(process.env.PAYMENT_WEBHOOK_SECRET?.trim());
}

function toPublicPaymentConfig(cfg: ServerPaymentConfig) {
  const pixConfigured = Boolean(cfg.cnpjKey && isValidCnpjServer(cfg.cnpjKey));
  return {
    feeCents: cfg.feeCents,
    pixConfigured,
    pixMode: 'static' as const,
    pixPayload: pixConfigured ? getStaticPixPayload(cfg) : '',
    envManaged: isPaymentEnvManaged(),
    cnpjFormatted: pixConfigured ? formatCnpjServer(cfg.cnpjKey) : '',
    merchantName: pixConfigured ? cfg.merchantName : '',
    merchantCity: cfg.merchantCity,
    bankName: cfg.bankName || 'Nubank PJ',
    debitCardEnabled: Boolean(cfg.debitCardEnabled && cfg.checkoutUrl),
    checkoutUrl: cfg.checkoutUrl,
    bankIntegrationConfigured: isBankIntegrationConfigured(),
  };
}

function emvField(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

function sanitizePixAscii(input: string, maxLen: number): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, maxLen);
}

function computeCrc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildPixBrCode(params: {
  cnpjKey: string;
  merchantName: string;
  merchantCity: string;
  amountCents: number;
  txId: string;
}): string {
  const key = onlyDigitsServer(params.cnpjKey);
  if (!isValidCnpjServer(key)) return '';

  const amountStr = (params.amountCents / 100).toFixed(2);
  const name = sanitizePixAscii(params.merchantName, 25) || 'ROYAL CUP POA';
  const city = sanitizePixAscii(params.merchantCity, 15) || 'PORTO ALEGRE';
  const safeTxId =
    params.txId
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 25) || 'ROYALCUPPOA';

  const merchantAccountInfo =
    emvField('00', 'br.gov.bcb.pix') + emvField('01', key);
  const additionalDataField = emvField('05', safeTxId);

  const withoutCrc =
    emvField('00', '01') +
    emvField('26', merchantAccountInfo) +
    emvField('52', '0000') +
    emvField('53', '986') +
    emvField('54', amountStr) +
    emvField('58', 'BR') +
    emvField('59', name) +
    emvField('60', city) +
    emvField('62', additionalDataField) +
    '6304';

  return `${withoutCrc}${computeCrc16Ccitt(withoutCrc)}`;
}

// In-memory revoked/active session store keyed by token hash
const activeSessions = new Map<string, ActiveSession>();

// Short-lived tokens proving the caller passed the Master Password gate
const MASTER_TOKEN_TTL_MS = 1000 * 60 * 15; // 15 minutes
const activeMasterTokens = new Map<string, number>();

// Lightweight IP rate limiter for login attempts
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 1000 * 60 * 10; // 10 minutes

// Lightweight IP rate limiter for public /pagamento lookups
const lookupAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_LOOKUP_ATTEMPTS = 30;
const LOOKUP_WINDOW_MS = 1000 * 60 * 5; // 5 minutes

function normalizeName(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function hashToken(token: string): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(token)
    .digest('hex');
}

function deriveScryptHex(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readCredentialsFile(): CredentialsFile {
  try {
    if (!fs.existsSync(CREDENTIALS_STORE_PATH)) return {};
    const raw = fs.readFileSync(CREDENTIALS_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as CredentialsFile;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCredentialsFile(data: CredentialsFile): void {
  fs.writeFileSync(CREDENTIALS_STORE_PATH, JSON.stringify(data, null, 2), {
    mode: 0o600,
    encoding: 'utf8',
  });
}

function isAnyEnvPasswordSet(): boolean {
  return ORGANIZERS.some((org) => Boolean(process.env[org.envVar]?.trim()));
}

function isOrganizerConfigured(org: OrganizerRecord): boolean {
  if (process.env[org.envVar]?.trim()) return true;
  const fileCreds = readCredentialsFile();
  return Boolean(fileCreds[org.id]?.hashHex && fileCreds[org.id]?.salt);
}

function isSystemConfigured(): boolean {
  return ORGANIZERS.some((org) => isOrganizerConfigured(org));
}

function isMasterEnvSet(): boolean {
  return Boolean(process.env.ADMIN_MASTER_PASSWORD?.trim());
}

function isMasterConfigured(): boolean {
  if (isMasterEnvSet()) return true;
  const fileCreds = readCredentialsFile();
  return Boolean(fileCreds.master?.hashHex && fileCreds.master?.salt);
}

function verifyMasterPassword(password: string): boolean {
  const envMaster = process.env.ADMIN_MASTER_PASSWORD?.trim();
  if (envMaster) {
    return timingSafeStringEqual(password, envMaster);
  }
  const fileCreds = readCredentialsFile();
  if (!fileCreds.master?.salt || !fileCreds.master?.hashHex) return false;
  const candidateHex = deriveScryptHex(password, fileCreds.master.salt);
  return timingSafeHexEqual(candidateHex, fileCreds.master.hashHex);
}

function createMasterToken(): string {
  const token = crypto.randomBytes(24).toString('base64url');
  activeMasterTokens.set(hashToken(token), Date.now() + MASTER_TOKEN_TTL_MS);
  return token;
}

function hasValidMasterToken(req: Request): boolean {
  const header = req.headers['x-master-token'];
  if (typeof header !== 'string' || header.trim().length < 10) return false;
  const key = hashToken(header.trim());
  const expiresAt = activeMasterTokens.get(key);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    activeMasterTokens.delete(key);
    return false;
  }
  return true;
}

function verifyOrganizerPassword(org: OrganizerRecord, password: string): boolean {
  const envPass = process.env[org.envVar]?.trim();
  if (envPass) {
    return timingSafeStringEqual(password, envPass);
  }
  const fileCreds = readCredentialsFile();
  const stored = fileCreds[org.id];
  if (!stored?.salt || !stored?.hashHex) return false;
  const candidateHex = deriveScryptHex(password, stored.salt);
  return timingSafeHexEqual(candidateHex, stored.hashHex);
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 10 ? token : null;
}

function getAuthenticatedSession(req: Request): ActiveSession | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const key = hashToken(token);
  const session = activeSessions.get(key);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(key);
    return null;
  }
  return session;
}

function checkRateLimit(req: Request): boolean {
  const ip =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.socket.remoteAddress) || 'unknown';
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (entry.count >= MAX_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

function checkLookupRateLimit(req: Request): boolean {
  const ip =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.socket.remoteAddress) || 'unknown';
  const now = Date.now();
  const entry = lookupAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    lookupAttempts.set(ip, { count: 1, resetAt: now + LOOKUP_WINDOW_MS });
    return true;
  }
  if (entry.count >= MAX_LOOKUP_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

function createSessionToken(org: OrganizerRecord): string {
  const token = crypto.randomBytes(32).toString('base64url');
  const key = hashToken(token);
  activeSessions.set(key, {
    organizerId: org.id,
    displayName: org.displayName,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return token;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  // Never expose private server-side data files, env files, or uploaded receipts via Vite/static middleware
  app.use((req: Request, res: Response, next) => {
    const decodedPath = (() => {
      try {
        return decodeURIComponent(req.path);
      } catch {
        return req.path;
      }
    })();
    if (/(^|\/)(\.royal-cup-|\.env)/i.test(decodedPath)) {
      res.status(404).end();
      return;
    }
    next();
  });
  const defaultJsonParser = express.json({ limit: '64kb' });
  const receiptJsonParser = express.json({ limit: '6mb' });
  app.use((req: Request, res: Response, next) => {
    if (req.path === '/api/admin/settings') {
      next();
      return;
    }
    if (
      req.method === 'POST' &&
      /^\/api\/payments\/[^/]+\/(notify|recovery)$/.test(req.path)
    ) {
      receiptJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.get('/api/admin/master-status', (_req: Request, res: Response) => {
    res.json({
      configured: isMasterConfigured(),
      envManaged: isMasterEnvSet(),
    });
  });

  app.post('/api/admin/master-claim', (req: Request, res: Response) => {
    if (isMasterEnvSet() || isMasterConfigured()) {
      res.status(403).json({
        error: 'A senha mestre já está configurada.',
      });
      return;
    }

    const body = (req.body ?? {}) as { masterPassword?: unknown };
    const masterPass =
      typeof body.masterPassword === 'string' ? body.masterPassword.trim() : '';

    if (masterPass.length < 6) {
      res.status(400).json({
        error: 'A senha mestre deve ter pelo menos 6 caracteres.',
      });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const existing = readCredentialsFile();
    existing.master = {
      salt,
      hashHex: deriveScryptHex(masterPass, salt),
    };
    writeCredentialsFile(existing);

    const masterToken = createMasterToken();
    res.json({ ok: true, masterToken });
  });

  app.post('/api/admin/master-verify', (req: Request, res: Response) => {
    if (!checkRateLimit(req)) {
      res.status(429).json({ ok: false });
      return;
    }

    if (!isMasterConfigured()) {
      res.status(409).json({ ok: false });
      return;
    }

    const body = (req.body ?? {}) as { masterPassword?: unknown };
    const rawMaster =
      typeof body.masterPassword === 'string' ? body.masterPassword : '';

    if (!rawMaster || !verifyMasterPassword(rawMaster)) {
      res.status(401).json({ ok: false });
      return;
    }

    const masterToken = createMasterToken();
    res.json({ ok: true, masterToken });
  });

  app.get('/api/admin/status', (_req: Request, res: Response) => {
    res.json({
      configured: isSystemConfigured(),
      envManaged: isAnyEnvPasswordSet(),
    });
  });

  app.post('/api/admin/claim', (req: Request, res: Response) => {
    if (!hasValidMasterToken(req)) {
      res.status(401).json({
        error: 'Valide a senha mestre antes de configurar os organizadores.',
      });
      return;
    }

    if (isAnyEnvPasswordSet() || isSystemConfigured()) {
      res.status(403).json({
        error: 'As credenciais dos organizadores já foram configuradas.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      manoellaPassword?: unknown;
      arthurPassword?: unknown;
    };
    const mPass =
      typeof body.manoellaPassword === 'string' ? body.manoellaPassword.trim() : '';
    const aPass =
      typeof body.arthurPassword === 'string' ? body.arthurPassword.trim() : '';

    if (mPass.length < 6 || aPass.length < 6) {
      res.status(400).json({
        error: 'Defina senhas com pelo menos 6 caracteres para ambos os organizadores.',
      });
      return;
    }

    const mSalt = crypto.randomBytes(16).toString('hex');
    const aSalt = crypto.randomBytes(16).toString('hex');

    const existing = readCredentialsFile();
    writeCredentialsFile({
      ...existing,
      manoella: { salt: mSalt, hashHex: deriveScryptHex(mPass, mSalt) },
      arthur: { salt: aSalt, hashHex: deriveScryptHex(aPass, aSalt) },
    });

    res.json({ ok: true });
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    if (!hasValidMasterToken(req)) {
      res.status(401).json({
        error: 'Acesso não autorizado.',
      });
      return;
    }

    if (!checkRateLimit(req)) {
      res.status(429).json({
        error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
      });
      return;
    }

    if (!isSystemConfigured()) {
      res.status(409).json({
        error: 'Credenciais ainda não configuradas neste servidor.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      name?: unknown;
      password?: unknown;
    };
    const rawName = typeof body.name === 'string' ? body.name : '';
    const rawPassword = typeof body.password === 'string' ? body.password : '';

    if (!rawName.trim() || !rawPassword) {
      res.status(400).json({ error: 'Informe nome e senha.' });
      return;
    }

    const norm = normalizeName(rawName);
    const matchedOrg = ORGANIZERS.find((org) => org.normalizedName === norm);

    if (!matchedOrg || !verifyOrganizerPassword(matchedOrg, rawPassword)) {
      res.status(401).json({ error: 'Nome ou senha inválidos.' });
      return;
    }

    const token = createSessionToken(matchedOrg);
    res.json({
      token,
      organizerName: matchedOrg.displayName,
    });
  });

  app.get('/api/admin/verify', (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ ok: false });
      return;
    }
    res.json({ ok: true, organizerName: session.displayName });
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (token) {
      activeSessions.delete(hashToken(token));
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }

    const org = ORGANIZERS.find((o) => o.id === session.organizerId);
    if (!org) {
      res.status(403).json({ error: 'Organizador não autorizado.' });
      return;
    }

    if (process.env[org.envVar]?.trim()) {
      res.status(400).json({
        error:
          'Esta senha é gerenciada pelas variáveis de ambiente (Settings → Secrets). Altere-a diretamente por lá.',
      });
      return;
    }

    const body = (req.body ?? {}) as { newPassword?: unknown };
    const nextPassword =
      typeof body.newPassword === 'string' ? body.newPassword.trim() : '';

    if (nextPassword.length < 6) {
      res.status(400).json({
        error: 'A nova senha deve ter no mínimo 6 caracteres.',
      });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const existing = readCredentialsFile();
    existing[org.id] = {
      salt,
      hashHex: deriveScryptHex(nextPassword, salt),
    };
    writeCredentialsFile(existing);

    res.json({ ok: true });
  });

  // Public payment config (non-PII fee & official CNPJ receiving data)
  app.get('/api/payment/config', async (_req: Request, res: Response) => {
    const cfg = getEffectivePaymentConfig();
    const publicCfg = toPublicPaymentConfig(cfg);
    const qrSvg = publicCfg.pixConfigured
      ? renderPixQrSvgData(publicCfg.pixPayload)
      : null;
    const qrDataUrl = publicCfg.pixConfigured
      ? await renderPixQrDataUrl(publicCfg.pixPayload)
      : '';
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ...publicCfg,
      qrSvg,
      qrDataUrl,
    });
  });

  // Public site contact & regulation settings (synced across organizers & visitors)
  app.get('/api/settings', (_req: Request, res: Response) => {
    res.json({ ok: true, settings: readSiteSettingsFile() });
  });

  // Admin shared site settings update (both Manoella Mocelin and Arthur Staub have full edit access)
  app.put(
    '/api/admin/settings',
    express.json({ limit: '4mb' }),
    (req: Request, res: Response) => {
      const session = getAuthenticatedSession(req);
      if (!session) {
        res.status(401).json({ error: 'Sessão inválida ou expirada.' });
        return;
      }

      const body = (req.body ?? {}) as {
        section?: unknown;
        whatsappNumber?: unknown;
        instagramHandle?: unknown;
        contactEmail?: unknown;
        locationVenue?: unknown;
        regulationTitle?: unknown;
        regulationSummary?: unknown;
        regulationPdfUrl?: unknown;
        regulationPdfName?: unknown;
        regulationPdfDataUrl?: unknown;
        regulationArticles?: unknown;
        kickoffIsoDate?: unknown;
      };

      const current = readSiteSettingsFile();
      const next: Partial<ServerSiteSettings> = { ...current };
      const nowIso = new Date().toISOString();
      const section = typeof body.section === 'string' ? body.section : 'all';

      if (section === 'kickoff' || section === 'all') {
        const rawKickoff =
          typeof body.kickoffIsoDate === 'string'
            ? body.kickoffIsoDate.trim().slice(0, 40)
            : '';
        if (rawKickoff && Number.isNaN(new Date(rawKickoff).getTime())) {
          res.status(400).json({ error: 'Data e hora de abertura inválidas.' });
          return;
        }
        next.kickoffIsoDate = rawKickoff;
        next.kickoffUpdatedAt = nowIso;
        next.kickoffUpdatedBy = session.displayName;
      }

      if (section === 'contact' || section === 'all') {
        if (typeof body.whatsappNumber === 'string') {
          next.whatsappNumber = body.whatsappNumber.trim().slice(0, 40);
        }
        if (typeof body.instagramHandle === 'string') {
          next.instagramHandle = body.instagramHandle.trim().slice(0, 120);
        }
        if (typeof body.contactEmail === 'string') {
          const email = body.contactEmail.trim().slice(0, 120);
          if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            res.status(400).json({ error: 'Informe um e-mail oficial válido.' });
            return;
          }
          next.contactEmail = email;
        }
        if (typeof body.locationVenue === 'string') {
          next.locationVenue = body.locationVenue.trim().slice(0, 160);
        }
        next.contactUpdatedAt = nowIso;
        next.contactUpdatedBy = session.displayName;
      }

      if (section === 'regulation' || section === 'all') {
        if (typeof body.regulationTitle === 'string') {
          next.regulationTitle =
            body.regulationTitle.trim().slice(0, 140) ||
            'Regulamento Oficial Royal Cup POA';
        }
        if (typeof body.regulationSummary === 'string') {
          next.regulationSummary = body.regulationSummary.trim().slice(0, 3000);
        }
        if (typeof body.regulationPdfUrl === 'string') {
          const pdfUrl = body.regulationPdfUrl.trim().slice(0, 500);
          if (pdfUrl && !isSafeHttpsUrl(pdfUrl)) {
            res.status(400).json({
              error: 'O link do PDF externo deve começar com https://',
            });
            return;
          }
          next.regulationPdfUrl = pdfUrl;
          if (pdfUrl) {
            next.regulationPdfDataUrl = '';
            next.regulationPdfName = '';
          }
        }
        if (typeof body.regulationPdfDataUrl === 'string') {
          const dataUrl = body.regulationPdfDataUrl.trim();
          if (!isSafePdfDataUrl(dataUrl)) {
            res.status(400).json({
              error: 'Envie apenas arquivos PDF válidos de até 2 MB.',
            });
            return;
          }
          next.regulationPdfDataUrl = dataUrl;
          if (dataUrl) {
            next.regulationPdfUrl = '';
          }
        }
        if (typeof body.regulationPdfName === 'string') {
          next.regulationPdfName = body.regulationPdfName.trim().slice(0, 120);
        }
        if (Array.isArray(body.regulationArticles)) {
          const cleaned: ServerRegulationArticle[] = [];
          for (const raw of body.regulationArticles.slice(0, 80)) {
            if (!raw || typeof raw !== 'object') continue;
            const art = raw as {
              id?: unknown;
              title?: unknown;
              content?: unknown;
            };
            const title = typeof art.title === 'string' ? art.title.trim().slice(0, 160) : '';
            const content =
              typeof art.content === 'string' ? art.content.trim().slice(0, 3000) : '';
            if (!title || !content) continue;
            const id =
              typeof art.id === 'string' && art.id.trim()
                ? art.id.trim().slice(0, 64)
                : `art_${crypto.randomBytes(4).toString('hex')}`;
            cleaned.push({ id, title, content });
          }
          next.regulationArticles = cleaned;
        }
        next.regulationUpdatedAt = nowIso;
        next.regulationUpdatedBy = session.displayName;
      }

      writeSiteSettingsFile(next);
      res.json({ ok: true, settings: next });
    },
  );

  // Serves the official static Pix BR Code (no simulated expiration without a dynamic bank PSP)
  app.get('/api/payment/qrcode', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = getEffectivePaymentConfig();
    const pixConfigured = Boolean(cfg.cnpjKey && isValidCnpjServer(cfg.cnpjKey));

    if (!pixConfigured) {
      res.json({
        pixConfigured: false,
        pixMode: 'static',
        pixPayload: '',
        qrSvg: null,
        qrDataUrl: '',
        amountCents: cfg.feeCents,
        cnpjFormatted: '',
        merchantName: '',
        merchantCity: cfg.merchantCity,
        bankName: cfg.bankName || 'Nubank PJ',
        bankIntegrationConfigured: isBankIntegrationConfigured(),
        txId: '',
      });
      return;
    }

    const pixPayload = getStaticPixPayload(cfg);
    const qrSvg = renderPixQrSvgData(pixPayload);
    const qrDataUrl = await renderPixQrDataUrl(pixPayload);

    res.json({
      pixConfigured: true,
      pixMode: 'static',
      pixPayload,
      qrSvg,
      qrDataUrl,
      amountCents: cfg.feeCents,
      cnpjFormatted: formatCnpjServer(cfg.cnpjKey),
      merchantName: cfg.merchantName,
      merchantCity: cfg.merchantCity,
      bankName: cfg.bankName || 'Nubank PJ',
      bankIntegrationConfigured: isBankIntegrationConfigured(),
      txId: STATIC_PIX_TXID,
    });
  });

  // Real PNG binary endpoint for the official static Pix QR Code
  app.get('/api/payment/qrcode.png', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = getEffectivePaymentConfig();
    const pixConfigured = Boolean(cfg.cnpjKey && isValidCnpjServer(cfg.cnpjKey));
    const pixPayload = pixConfigured ? getStaticPixPayload(cfg) : '';
    if (!pixConfigured || !pixPayload) {
      res.status(404).end();
      return;
    }
    const pngBuffer = await renderPixQrBuffer(pixPayload);
    if (!pngBuffer) {
      res.status(500).end();
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.send(pngBuffer);
  });

  // Admin payment CNPJ config (requires verified organizer session token)
  app.get('/api/admin/payment-config', (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    const cfg = getEffectivePaymentConfig();
    res.json({
      ...toPublicPaymentConfig(cfg),
      cnpjDigits: cfg.cnpjKey,
      updatedAt: cfg.updatedAt,
      updatedBy: cfg.updatedBy,
    });
  });

  app.put('/api/admin/payment-config', (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }

    const body = (req.body ?? {}) as {
      cnpjKey?: unknown;
      merchantName?: unknown;
      merchantCity?: unknown;
      bankName?: unknown;
      feeCents?: unknown;
      debitCardEnabled?: unknown;
      checkoutUrl?: unknown;
    };

    const rawCnpj = typeof body.cnpjKey === 'string' ? body.cnpjKey.trim() : '';
    const cnpjDigits = onlyDigitsServer(rawCnpj);
    if (rawCnpj && !isValidCnpjServer(cnpjDigits)) {
      res.status(400).json({
        error: 'CNPJ inválido. Confira os 14 dígitos informados.',
      });
      return;
    }

    const merchantName =
      typeof body.merchantName === 'string'
        ? body.merchantName.trim().slice(0, 80)
        : '';
    if (cnpjDigits && merchantName.length < 3) {
      res.status(400).json({
        error: 'Informe a Razão Social ou nome do titular da conta CNPJ.',
      });
      return;
    }

    const merchantCity =
      typeof body.merchantCity === 'string' && body.merchantCity.trim()
        ? body.merchantCity.trim().slice(0, 40)
        : 'Porto Alegre';
    const bankName =
      typeof body.bankName === 'string' && body.bankName.trim()
        ? body.bankName.trim().slice(0, 60)
        : 'Nubank PJ';

    const rawCheckout =
      typeof body.checkoutUrl === 'string' ? body.checkoutUrl.trim() : '';
    if (rawCheckout && !isSafeHttpsUrl(rawCheckout)) {
      res.status(400).json({
        error: 'O link de checkout externo deve começar com https://',
      });
      return;
    }

    const debitCardEnabled = Boolean(body.debitCardEnabled);
    if (debitCardEnabled && !rawCheckout) {
      res.status(400).json({
        error:
          'Informe a URL HTTPS do gateway compatível para habilitar cartão de débito.',
      });
      return;
    }

    const rawFee = Number(body.feeCents);
    const feeCents =
      Number.isInteger(rawFee) && rawFee >= 100 && rawFee <= 100000
        ? rawFee
        : DEFAULT_FEE_CENTS;

    const nextConfig: ServerPaymentConfig = {
      cnpjKey: cnpjDigits,
      merchantName: merchantName || 'ROYAL CUP POA',
      merchantCity,
      bankName,
      feeCents,
      debitCardEnabled,
      checkoutUrl: rawCheckout,
      updatedAt: new Date().toISOString(),
      updatedBy: session.displayName,
    };

    writePaymentConfigFile(nextConfig);
    const effective = getEffectivePaymentConfig();
    res.json({
      ok: true,
      config: {
        ...toPublicPaymentConfig(effective),
        debitCardEnabled: effective.debitCardEnabled,
        cnpjDigits: effective.cnpjKey,
        updatedAt: effective.updatedAt,
        updatedBy: effective.updatedBy,
      },
    });
  });

  // Public privacy-safe athlete lookup for the permanent /pagamento route
  // Never exposes phone, age, or other athletes; never returns a paymentToken.
  app.post('/api/payments/lookup', async (req: Request, res: Response) => {
    if (!checkLookupRateLimit(req)) {
      res.status(429).json({
        error: 'Muitas consultas em sequência. Aguarde alguns minutos e tente novamente.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      refCode?: unknown;
      fullName?: unknown;
      teamName?: unknown;
    };

    const rawRef =
      typeof body.refCode === 'string'
        ? body.refCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';
    const normFull =
      typeof body.fullName === 'string' ? normalizeName(body.fullName) : '';
    const normTeam =
      typeof body.teamName === 'string' ? normalizeName(body.teamName) : '';

    if (!rawRef && (!normFull || !normTeam)) {
      res.status(400).json({
        error: 'Informe o protocolo ou o nome completo e a equipe cadastrada.',
      });
      return;
    }

    const list = readRegistrationsFile().filter((r) => r.status !== 'declined');
    const found = rawRef
      ? list.find((r) => r.paymentRef.toUpperCase() === rawRef)
      : list.find(
          (r) =>
            normalizeName(r.fullName) === normFull &&
            normalizeName(r.teamName) === normTeam,
        );

    if (!found) {
      res.status(404).json({
        error:
          'Inscrição não localizada. Confira os dados exatamente como informados no cadastro.',
      });
      return;
    }

    const cfg = getEffectivePaymentConfig();
    const pixConfigured = Boolean(cfg.cnpjKey && isValidCnpjServer(cfg.cnpjKey));
    const staticPayload = pixConfigured ? getStaticPixPayload(cfg) : '';
    const qrSvg = staticPayload ? renderPixQrSvgData(staticPayload) : null;
    const qrDataUrl = staticPayload ? await renderPixQrDataUrl(staticPayload) : '';

    res.json({
      ok: true,
      payment: {
        registrationId: found.id,
        refCode: found.paymentRef,
        athleteName: found.fullName,
        teamName: found.teamName,
        jerseyNumber: found.jerseyNumber,
        amountCents: found.paymentAmountCents,
        paymentStatus: found.paymentStatus,
        paymentNotifiedAt: found.paymentNotifiedAt,
        paymentConfirmedAt: found.paymentConfirmedAt,
        paymentTransactionId: found.paymentTransactionId,
        paymentRejectedAt: found.paymentRejectedAt,
        paymentRejectionReason: found.paymentRejectionReason,
        hasReceipt: Boolean(found.paymentReceiptStoredFile),
        paymentReceiptOriginalName: found.paymentReceiptOriginalName,
        paymentRecoveryRequested: Boolean(found.paymentRecoveryRequested),
        paymentRecoveryRequestedAt: found.paymentRecoveryRequestedAt,
        pixConfigured,
        pixPayload: staticPayload,
        qrSvg,
        qrDataUrl,
        cnpjFormatted: pixConfigured ? formatCnpjServer(cfg.cnpjKey) : '',
        merchantName: pixConfigured ? cfg.merchantName : '',
        merchantCity: cfg.merchantCity,
        bankName: cfg.bankName || 'Nubank PJ',
        debitCardEnabled: Boolean(cfg.debitCardEnabled && cfg.checkoutUrl),
        checkoutUrl: cfg.checkoutUrl,
        bankIntegrationConfigured: isBankIntegrationConfigured(),
        createdAt: found.createdAt,
      },
    });
  });

  // Public athlete registration endpoint (sends directly to organizers' server inbox & opens payment)
  app.post('/api/registrations', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {
      fullName?: unknown;
      age?: unknown;
      phone?: unknown;
      jerseyNumber?: unknown;
      teamName?: unknown;
      acceptedRegulation?: unknown;
      acceptedPrivacy?: unknown;
    };

    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const age = Number(body.age);
    const phoneRaw = typeof body.phone === 'string' ? body.phone.trim() : '';
    const phoneDigits = onlyDigitsServer(phoneRaw);
    const jerseyNumber = Number(body.jerseyNumber);
    const teamName = typeof body.teamName === 'string' ? body.teamName.trim() : '';
    const acceptedRegulation = Boolean(body.acceptedRegulation);
    const acceptedPrivacy = Boolean(body.acceptedPrivacy);

    if (!fullName || fullName.length < 5 || fullName.length > 100 || fullName.split(/\s+/).length < 2) {
      res.status(400).json({ error: 'Informe seu nome completo (nome e sobrenome).' });
      return;
    }
    if (!Number.isInteger(age) || age < 18 || age > 90) {
      res.status(400).json({
        error: 'A participação na Royal Cup POA é permitida apenas para maiores de 18 anos.',
      });
      return;
    }
    if (phoneDigits.length !== 11 || phoneDigits[2] !== '9') {
      res.status(400).json({
        error: 'Digite um celular válido com DDD no formato (51) 99999-9999.',
      });
      return;
    }
    if (!Number.isInteger(jerseyNumber) || jerseyNumber < 0 || jerseyNumber > 99) {
      res.status(400).json({
        error: 'O número da camiseta deve estar entre 0 e 99.',
      });
      return;
    }
    if (!teamName || teamName.length < 2 || teamName.length > 60) {
      res.status(400).json({
        error: 'Informe o nome da equipe que você irá representar.',
      });
      return;
    }
    if (!acceptedRegulation || !acceptedPrivacy) {
      res.status(400).json({
        error: 'É obrigatório aceitar o regulamento e a política de privacidade (LGPD).',
      });
      return;
    }

    const existing = readRegistrationsFile();
    const active = existing.filter((item) => item.status !== 'declined');
    const normTeam = normalizeName(teamName);
    const normAthlete = normalizeName(fullName);

    if (active.some((item) => onlyDigitsServer(item.phone) === phoneDigits)) {
      res.status(409).json({
        error: 'Já existe uma inscrição ativa vinculada a este número de celular.',
      });
      return;
    }
    if (
      active.some(
        (item) =>
          normalizeName(item.fullName) === normAthlete &&
          normalizeName(item.teamName) === normTeam,
      )
    ) {
      res.status(409).json({
        error: 'Este atleta já possui uma inscrição ativa nesta equipe.',
      });
      return;
    }
    if (
      active.some(
        (item) =>
          normalizeName(item.teamName) === normTeam &&
          item.jerseyNumber === jerseyNumber,
      )
    ) {
      res.status(409).json({
        error: `O número ${jerseyNumber} já está reservado por outro atleta na equipe "${teamName}".`,
      });
      return;
    }

    const paymentCfg = getEffectivePaymentConfig();
    const regId = `reg_${crypto.randomBytes(4).toString('hex')}`;
    const refCode = `RC${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const paymentToken = crypto.randomBytes(18).toString('base64url');
    const createdAt = new Date().toISOString();

    const entry: ServerAthleteRegistration = {
      id: regId,
      fullName,
      age,
      phone: phoneRaw,
      jerseyNumber,
      teamName,
      teamId: `team_${normTeam.replace(/[^a-z0-9]/g, '_').slice(0, 24)}`,
      status: 'pending',
      acceptedRegulation,
      acceptedPrivacy,
      goals: 0,
      createdAt,
      paymentStatus: 'awaiting_payment',
      paymentAmountCents: paymentCfg.feeCents,
      paymentRef: refCode,
      paymentTokenHash: hashToken(paymentToken),
    };

    writeRegistrationsFile([entry, ...existing]);

    const pixConfigured = Boolean(
      paymentCfg.cnpjKey && isValidCnpjServer(paymentCfg.cnpjKey),
    );
    const pixPayload = pixConfigured ? getStaticPixPayload(paymentCfg) : '';
    const qrSvg = pixPayload ? renderPixQrSvgData(pixPayload) : null;
    const qrDataUrl = pixPayload ? await renderPixQrDataUrl(pixPayload) : '';

    res.status(201).json({
      ok: true,
      registration: {
        id: entry.id,
        teamName: entry.teamName,
        jerseyNumber: entry.jerseyNumber,
        status: entry.status,
        paymentStatus: entry.paymentStatus,
        paymentAmountCents: entry.paymentAmountCents,
        paymentRef: entry.paymentRef,
        createdAt: entry.createdAt,
      },
      payment: {
        registrationId: entry.id,
        paymentToken,
        refCode,
        amountCents: entry.paymentAmountCents,
        paymentStatus: entry.paymentStatus,
        pixConfigured,
        pixPayload,
        qrSvg,
        qrDataUrl,
        cnpjFormatted: pixConfigured ? formatCnpjServer(paymentCfg.cnpjKey) : '',
        merchantName: pixConfigured ? paymentCfg.merchantName : '',
        merchantCity: paymentCfg.merchantCity,
        bankName: paymentCfg.bankName || 'Nubank PJ',
        debitCardEnabled: Boolean(
          paymentCfg.debitCardEnabled && paymentCfg.checkoutUrl,
        ),
        checkoutUrl: paymentCfg.checkoutUrl,
        bankIntegrationConfigured: isBankIntegrationConfigured(),
      },
    });
  });

  // Athlete notifies organizers that payment was made (NEVER marks as paid directly)
  app.post('/api/payments/:id/notify', (req: Request, res: Response) => {
    const id = req.params.id;
    const body = (req.body ?? {}) as {
      paymentToken?: unknown;
      payerName?: unknown;
      receiptRef?: unknown;
      payerBank?: unknown;
      receiptFile?: unknown;
    };
    const token =
      typeof body.paymentToken === 'string' ? body.paymentToken.trim() : '';
    if (!token || token.length < 10) {
      res.status(401).json({ error: 'Token de pagamento inválido.' });
      return;
    }

    const existing = readRegistrationsFile();
    const index = existing.findIndex((item) => item.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Inscrição não encontrada.' });
      return;
    }

    const current = existing[index];
    if (
      !current.paymentTokenHash ||
      !timingSafeHexEqual(hashToken(token), current.paymentTokenHash)
    ) {
      res.status(401).json({ error: 'Não autorizado para atualizar este pagamento.' });
      return;
    }

    if (current.paymentStatus === 'paid') {
      res.json({
        ok: true,
        paymentStatus: 'paid',
        paymentConfirmedAt: current.paymentConfirmedAt || null,
        paymentTransactionId: current.paymentTransactionId || null,
      });
      return;
    }

    const payerName =
      typeof body.payerName === 'string' ? body.payerName.trim().slice(0, 80) : '';
    const receiptRef =
      typeof body.receiptRef === 'string' ? body.receiptRef.trim().slice(0, 80) : '';
    const payerBank =
      typeof body.payerBank === 'string' ? body.payerBank.trim().slice(0, 60) : '';

    if (payerName.length < 3) {
      res.status(400).json({
        error: 'Informe o nome do titular que efetuou o Pix.',
      });
      return;
    }
    if (payerBank.length < 2) {
      res.status(400).json({
        error: 'Informe através de qual banco o pagamento foi realizado.',
      });
      return;
    }

    const { receipt, error: receiptError } = parseAndValidateReceiptFile(
      body.receiptFile,
    );
    if (receiptError) {
      res.status(400).json({ error: receiptError });
      return;
    }

    // Optional transaction/E2E reference: block reusing a confirmed transaction ID from another athlete
    if (receiptRef && !/\s/.test(receiptRef) && receiptRef.length >= 10) {
      const duplicateOwner = findDuplicateTransactionOwner(existing, receiptRef, id);
      if (duplicateOwner) {
        res.status(409).json({
          error:
            'Este identificador de transação já foi utilizado para confirmar outra inscrição.',
        });
        return;
      }
    }

    let storedFile = current.paymentReceiptStoredFile;
    let originalName = current.paymentReceiptOriginalName;
    let receiptMime = current.paymentReceiptMime;
    let uploadedAt = current.paymentReceiptUploadedAt;
    const now = new Date().toISOString();

    if (receipt) {
      const nextStoredFile = saveValidatedReceiptFile(receipt);
      if (storedFile && storedFile !== nextStoredFile) {
        removeStoredReceiptFile(storedFile);
      }
      storedFile = nextStoredFile;
      originalName = receipt.originalName;
      receiptMime = receipt.mime;
      uploadedAt = now;
    }

    existing[index] = {
      ...current,
      paymentStatus: 'under_review',
      paymentPayerName: payerName,
      paymentReceiptRef: receiptRef || current.paymentReceiptRef || undefined,
      paymentPayerBank: payerBank,
      paymentNotifiedAt: now,
      paymentRejectedAt: undefined,
      paymentRejectedBy: undefined,
      paymentRejectionReason: undefined,
      paymentReceiptStoredFile: storedFile,
      paymentReceiptOriginalName: originalName,
      paymentReceiptMime: receiptMime,
      paymentReceiptUploadedAt: uploadedAt,
      paymentHistory: appendPaymentHistory(current.paymentHistory, {
        action: 'notified',
        at: now,
        actor: payerName,
        amountCents: current.paymentAmountCents,
        transactionId:
          receiptRef && !/\s/.test(receiptRef) && receiptRef.length >= 10
            ? normalizeTransactionIdServer(receiptRef)
            : undefined,
        note: [
          `Banco: ${payerBank}`,
          receiptRef ? `Ref.: ${receiptRef}` : '',
          receipt ? `Comprovante anexado: ${receipt.originalName}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      }),
    };
    writeRegistrationsFile(existing);

    res.json({
      ok: true,
      paymentStatus: 'under_review',
      paymentNotifiedAt: now,
      hasReceipt: Boolean(storedFile),
      paymentReceiptOriginalName: originalName || null,
      bankIntegrationConfigured: isBankIntegrationConfigured(),
    });
  });

  // Payment recovery endpoint: athlete reports missing payment & optionally attaches private receipt
  // Works either with paymentToken OR exact normalized match of (fullName + teamName + refCode)
  // NEVER marks the registration as paid automatically!
  app.post('/api/payments/:id/recovery', (req: Request, res: Response) => {
    if (!checkLookupRateLimit(req)) {
      res.status(429).json({
        error: 'Muitas solicitações em sequência. Aguarde alguns minutos e tente novamente.',
      });
      return;
    }

    const id = req.params.id;
    const body = (req.body ?? {}) as {
      paymentToken?: unknown;
      refCode?: unknown;
      fullName?: unknown;
      teamName?: unknown;
      payerName?: unknown;
      payerBank?: unknown;
      endToEndId?: unknown;
      note?: unknown;
      receiptFile?: unknown;
    };

    const existing = readRegistrationsFile();
    const index = existing.findIndex((item) => item.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Inscrição não encontrada.' });
      return;
    }

    const current = existing[index];
    const token =
      typeof body.paymentToken === 'string' ? body.paymentToken.trim() : '';
    const tokenAuthorized =
      token.length >= 10 &&
      Boolean(current.paymentTokenHash) &&
      timingSafeHexEqual(hashToken(token), current.paymentTokenHash);

    const reqRef =
      typeof body.refCode === 'string'
        ? body.refCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';
    const reqFull =
      typeof body.fullName === 'string' ? normalizeName(body.fullName) : '';
    const reqTeam =
      typeof body.teamName === 'string' ? normalizeName(body.teamName) : '';

    const identityAuthorized =
      Boolean(reqRef && reqFull && reqTeam) &&
      current.paymentRef.toUpperCase() === reqRef &&
      normalizeName(current.fullName) === reqFull &&
      normalizeName(current.teamName) === reqTeam;

    if (!tokenAuthorized && !identityAuthorized) {
      res.status(401).json({
        error: 'Não foi possível validar sua inscrição. Localize seu cadastro novamente.',
      });
      return;
    }

    if (current.paymentStatus === 'paid') {
      res.json({
        ok: true,
        paymentStatus: 'paid',
        paymentConfirmedAt: current.paymentConfirmedAt || null,
        paymentTransactionId: current.paymentTransactionId || null,
      });
      return;
    }

    const payerName =
      typeof body.payerName === 'string' ? body.payerName.trim().slice(0, 80) : '';
    const payerBank =
      typeof body.payerBank === 'string' ? body.payerBank.trim().slice(0, 60) : '';
    const endToEndId = normalizeTransactionIdServer(body.endToEndId);
    const note =
      typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';

    const { receipt, error: receiptError } = parseAndValidateReceiptFile(
      body.receiptFile,
    );
    if (receiptError) {
      res.status(400).json({ error: receiptError });
      return;
    }

    if (!endToEndId && !note && !receipt) {
      res.status(400).json({
        error:
          'Informe o EndToEnd ID, descreva o pagamento ou anexe o comprovante Pix para análise.',
      });
      return;
    }

    if (endToEndId) {
      const duplicateOwner = findDuplicateTransactionOwner(existing, endToEndId, id);
      if (duplicateOwner) {
        res.status(409).json({
          error:
            'Este EndToEnd ID já foi utilizado para confirmar outra inscrição.',
        });
        return;
      }
    }

    const now = new Date().toISOString();
    let storedFile = current.paymentReceiptStoredFile;
    let originalName = current.paymentReceiptOriginalName;
    let receiptMime = current.paymentReceiptMime;
    let uploadedAt = current.paymentReceiptUploadedAt;

    if (receipt) {
      const nextStoredFile = saveValidatedReceiptFile(receipt);
      if (storedFile && storedFile !== nextStoredFile) {
        removeStoredReceiptFile(storedFile);
      }
      storedFile = nextStoredFile;
      originalName = receipt.originalName;
      receiptMime = receipt.mime;
      uploadedAt = now;
    }

    existing[index] = {
      ...current,
      paymentStatus: 'under_review',
      paymentPayerName: payerName || current.paymentPayerName || undefined,
      paymentPayerBank: payerBank || current.paymentPayerBank || undefined,
      paymentReceiptRef: endToEndId || current.paymentReceiptRef || undefined,
      paymentNotifiedAt: current.paymentNotifiedAt || now,
      paymentRejectedAt: undefined,
      paymentRejectedBy: undefined,
      paymentRejectionReason: undefined,
      paymentReceiptStoredFile: storedFile,
      paymentReceiptOriginalName: originalName,
      paymentReceiptMime: receiptMime,
      paymentReceiptUploadedAt: uploadedAt,
      paymentRecoveryRequested: true,
      paymentRecoveryRequestedAt: now,
      paymentRecoveryNote:
        note || current.paymentRecoveryNote || 'Atleta informou pagamento não localizado.',
      paymentHistory: appendPaymentHistory(current.paymentHistory, {
        action: 'recovery_requested',
        at: now,
        actor: payerName || current.fullName,
        amountCents: current.paymentAmountCents,
        transactionId: endToEndId || undefined,
        note: [
          'Pagamento não localizado / Recuperação',
          payerBank ? `Banco: ${payerBank}` : '',
          receipt ? `Comprovante: ${receipt.originalName}` : '',
          note,
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 240),
      }),
    };
    writeRegistrationsFile(existing);

    res.json({
      ok: true,
      paymentStatus: 'under_review',
      paymentNotifiedAt: existing[index].paymentNotifiedAt,
      paymentRecoveryRequested: true,
      paymentRecoveryRequestedAt: now,
      hasReceipt: Boolean(storedFile),
      paymentReceiptOriginalName: originalName || null,
      bankIntegrationConfigured: isBankIntegrationConfigured(),
    });
  });

  // Live non-PII payment status check (polled by /pagamento while waiting)
  app.get('/api/payments/:id/status', (req: Request, res: Response) => {
    const id = req.params.id;
    const refQuery =
      typeof req.query.ref === 'string'
        ? req.query.ref.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';

    const list = readRegistrationsFile();
    const found = list.find(
      (item) =>
        item.id === id &&
        (!refQuery || item.paymentRef.toUpperCase() === refQuery),
    );
    if (!found) {
      res.status(404).json({ error: 'Inscrição não encontrada.' });
      return;
    }

    res.json({
      ok: true,
      paymentStatus: found.paymentStatus,
      registrationStatus: found.status,
      paymentNotifiedAt: found.paymentNotifiedAt || null,
      paymentConfirmedAt: found.paymentConfirmedAt || null,
      paymentTransactionId: found.paymentTransactionId || null,
      paymentRejectedAt: found.paymentRejectedAt || null,
      paymentRejectionReason: found.paymentRejectionReason || null,
      hasReceipt: Boolean(found.paymentReceiptStoredFile),
      paymentReceiptOriginalName: found.paymentReceiptOriginalName || null,
      paymentRecoveryRequested: Boolean(found.paymentRecoveryRequested),
      paymentRecoveryRequestedAt: found.paymentRecoveryRequestedAt || null,
      bankIntegrationConfigured: isBankIntegrationConfigured(),
    });
  });

  // Real-time payment webhook for compatible bank/PSP gateways (Efí, Mercado Pago, Asaas, etc.)
  // Disabled (503) until PAYMENT_WEBHOOK_SECRET is configured in server environment variables.
  app.post('/api/payments/webhook', (req: Request, res: Response) => {
    const secret = process.env.PAYMENT_WEBHOOK_SECRET?.trim() || '';
    if (!secret) {
      res.status(503).json({
        error: 'Webhook bancário não configurado neste servidor.',
      });
      return;
    }

    const headerSecret = req.headers['x-webhook-secret'];
    if (
      typeof headerSecret !== 'string' ||
      !timingSafeStringEqual(headerSecret.trim(), secret)
    ) {
      res.status(401).json({ error: 'Assinatura do webhook inválida.' });
      return;
    }

    const body = (req.body ?? {}) as {
      refCode?: unknown;
      registrationId?: unknown;
      status?: unknown;
      transactionId?: unknown;
      endToEndId?: unknown;
      txId?: unknown;
      txid?: unknown;
      amountCents?: unknown;
      amount?: unknown;
    };
    const isPaidEvent =
      body.status === 'paid' ||
      body.status === 'confirmed' ||
      body.status === 'approved' ||
      body.status === 'CONCLUIDA';
    if (!isPaidEvent) {
      res.json({ ok: true, ignored: true });
      return;
    }

    const refCode =
      typeof body.refCode === 'string'
        ? body.refCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';
    const regId =
      typeof body.registrationId === 'string' ? body.registrationId.trim() : '';

    if (!refCode && !regId) {
      res.status(400).json({ error: 'Informe refCode ou registrationId.' });
      return;
    }

    const incomingTxId = normalizeTransactionIdServer(
      body.transactionId ?? body.endToEndId ?? body.txId ?? body.txid,
    );

    const existing = readRegistrationsFile();
    const index = existing.findIndex(
      (item) =>
        (regId && item.id === regId) ||
        (refCode && item.paymentRef.toUpperCase() === refCode),
    );
    if (index === -1) {
      res.status(404).json({ error: 'Inscrição não localizada.' });
      return;
    }

    const current = existing[index];

    // Verify paid amount matches required fee when provided by the bank/PSP payload
    const reportedCents =
      typeof body.amountCents === 'number' && Number.isFinite(body.amountCents)
        ? Math.round(body.amountCents)
        : typeof body.amount === 'number' && Number.isFinite(body.amount)
          ? Math.round(body.amount * 100)
          : null;
    if (reportedCents !== null && reportedCents < current.paymentAmountCents) {
      res.status(400).json({
        error: 'Valor recebido inferior à taxa obrigatória de inscrição.',
      });
      return;
    }

    // Prevent reusing the same transaction ID across different athletes
    if (incomingTxId) {
      const duplicateOwner = findDuplicateTransactionOwner(
        existing,
        incomingTxId,
        current.id,
      );
      if (duplicateOwner) {
        res.status(409).json({
          error: 'Transação já vinculada a outra inscrição.',
        });
        return;
      }
    }

    // Idempotent replay when already confirmed for the same athlete
    if (current.paymentStatus === 'paid') {
      if (
        incomingTxId &&
        current.paymentTransactionId &&
        normalizeTransactionIdServer(current.paymentTransactionId) !== incomingTxId
      ) {
        res.status(409).json({
          error: 'Inscrição já confirmada com outra transação.',
        });
        return;
      }
      res.json({
        ok: true,
        alreadyConfirmed: true,
        paymentStatus: 'paid',
        paymentTransactionId: current.paymentTransactionId || null,
      });
      return;
    }

    const now = new Date().toISOString();
    const txId =
      incomingTxId ||
      `WHK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    existing[index] = {
      ...current,
      status: current.status === 'pending' ? 'approved' : current.status,
      paymentStatus: 'paid',
      paymentConfirmedAt: now,
      paymentConfirmedBy: 'Confirmação automática (Banco/PSP)',
      paymentTransactionId: txId,
      paymentRejectedAt: undefined,
      paymentRejectedBy: undefined,
      paymentRejectionReason: undefined,
      paymentHistory: appendPaymentHistory(current.paymentHistory, {
        action: 'webhook_confirmed',
        at: now,
        actor: 'Integração Bancária (PSP)',
        amountCents: reportedCents ?? current.paymentAmountCents,
        transactionId: txId,
        note: 'Pagamento confirmado automaticamente via webhook autenticado.',
      }),
    };
    writeRegistrationsFile(existing);
    res.json({
      ok: true,
      paymentStatus: 'paid',
      paymentConfirmedAt: now,
      paymentTransactionId: txId,
    });
  });

  // Organizer-only registrations list (requires verified Bearer token)
  app.get('/api/admin/registrations', (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    res.json({
      registrations: readRegistrationsFile().map(sanitizeRegistrationForAdmin),
    });
  });

  app.put('/api/admin/registrations/:id', (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    const id = req.params.id;
    const body = (req.body ?? {}) as Partial<ServerAthleteRegistration> & {
      paymentAction?: 'confirm' | 'reject';
      transactionId?: unknown;
      rejectionReason?: unknown;
    };
    const existing = readRegistrationsFile();
    const index = existing.findIndex((item) => item.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Inscrição não encontrada.' });
      return;
    }
    const current = existing[index];
    const now = new Date().toISOString();

    const nextGoals =
      typeof body.goals === 'number' && Number.isFinite(body.goals) && body.goals >= 0
        ? Math.floor(body.goals)
        : current.goals;

    // Dedicated reject action
    if (body.paymentAction === 'reject') {
      if (current.paymentStatus === 'paid') {
        res.status(409).json({
          error: 'Este pagamento já foi confirmado e não pode ser rejeitado.',
        });
        return;
      }
      const reason =
        typeof body.rejectionReason === 'string'
          ? body.rejectionReason.trim().slice(0, 160)
          : '';
      existing[index] = {
        ...current,
        goals: nextGoals,
        paymentStatus: 'awaiting_payment',
        paymentConfirmedAt: undefined,
        paymentConfirmedBy: undefined,
        paymentRejectedAt: now,
        paymentRejectedBy: session.displayName,
        paymentRejectionReason:
          reason || 'Pagamento não localizado no extrato bancário.',
        paymentHistory: appendPaymentHistory(current.paymentHistory, {
          action: 'rejected',
          at: now,
          actor: session.displayName,
          amountCents: current.paymentAmountCents,
          note:
            reason || 'Pagamento não localizado no extrato bancário.',
        }),
      };
      writeRegistrationsFile(existing);
      res.json({
        ok: true,
        registration: sanitizeRegistrationForAdmin(existing[index]),
      });
      return;
    }

    const nextStatus =
      body.status === 'pending' ||
      body.status === 'approved' ||
      body.status === 'declined'
        ? body.status
        : current.status;

    const isConfirmAction =
      body.paymentAction === 'confirm' || body.paymentStatus === 'paid';

    if (isConfirmAction) {
      const providedTxId = normalizeTransactionIdServer(
        body.transactionId ?? body.paymentTransactionId,
      );
      if (providedTxId) {
        const duplicateOwner = findDuplicateTransactionOwner(
          existing,
          providedTxId,
          id,
        );
        if (duplicateOwner) {
          res.status(409).json({
            error: `O ID de transação "${providedTxId}" já está vinculado à inscrição de ${duplicateOwner.fullName} (${duplicateOwner.teamName}).`,
          });
          return;
        }
      }

      const txId =
        providedTxId ||
        current.paymentTransactionId ||
        generateUniqueManualTransactionId(existing);

      // Final duplicate safety check
      const collision = findDuplicateTransactionOwner(existing, txId, id);
      if (collision) {
        res.status(409).json({
          error: `O ID de transação "${txId}" já está em uso em outra inscrição.`,
        });
        return;
      }

      const wasAlreadyPaid = current.paymentStatus === 'paid';
      const promotedStatus =
        body.status === undefined && nextStatus === 'pending'
          ? 'approved'
          : nextStatus;

      existing[index] = {
        ...current,
        status: promotedStatus,
        goals: nextGoals,
        paymentStatus: 'paid',
        paymentConfirmedAt: current.paymentConfirmedAt || now,
        paymentConfirmedBy: current.paymentConfirmedBy || session.displayName,
        paymentTransactionId: txId,
        paymentRejectedAt: undefined,
        paymentRejectedBy: undefined,
        paymentRejectionReason: undefined,
        paymentRecoveryRequested: false,
        paymentHistory: wasAlreadyPaid
          ? current.paymentHistory
          : appendPaymentHistory(current.paymentHistory, {
              action: 'confirmed',
              at: now,
              actor: session.displayName,
              amountCents: current.paymentAmountCents,
              transactionId: txId,
              note: providedTxId
                ? 'Conferência manual concluída com ID da transação.'
                : 'Conferência manual concluída no extrato bancário.',
            }),
      };
      writeRegistrationsFile(existing);
      res.json({
        ok: true,
        registration: sanitizeRegistrationForAdmin(existing[index]),
      });
      return;
    }

    const nextPaymentStatus: PaymentStatusServer =
      body.paymentStatus === 'awaiting_payment' ||
      body.paymentStatus === 'under_review'
        ? body.paymentStatus
        : current.paymentStatus;

    existing[index] = {
      ...current,
      status: nextStatus,
      goals: nextGoals,
      paymentStatus: nextPaymentStatus,
    };
    writeRegistrationsFile(existing);
    res.json({
      ok: true,
      registration: sanitizeRegistrationForAdmin(existing[index]),
    });
  });

  // Organizer-only private receipt viewer/download (never exposed publicly)
  app.get('/api/admin/registrations/:id/receipt', (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    const id = req.params.id;
    const found = readRegistrationsFile().find((item) => item.id === id);
    if (!found || !found.paymentReceiptStoredFile) {
      res.status(404).json({ error: 'Comprovante não encontrado para esta inscrição.' });
      return;
    }
    const resolved = resolveConfinedReceiptPath(found.paymentReceiptStoredFile);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Arquivo do comprovante não localizado no servidor.' });
      return;
    }
    const safeMime =
      found.paymentReceiptMime === 'image/jpeg' ||
      found.paymentReceiptMime === 'image/png' ||
      found.paymentReceiptMime === 'image/webp' ||
      found.paymentReceiptMime === 'application/pdf'
        ? found.paymentReceiptMime
        : 'application/octet-stream';
    const downloadName = sanitizeReceiptDisplayName(
      found.paymentReceiptOriginalName || 'comprovante',
    ).replace(/[^a-zA-Z0-9._-]/g, '_');

    res.setHeader('Content-Type', safeMime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${downloadName}"`,
    );
    res.sendFile(resolved);
  });

  // Organizer-only manual linking of an identified Nubank PJ bank credit to an existing registration
  app.post('/api/admin/payments/manual-link', (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    const body = (req.body ?? {}) as {
      registrationId?: unknown;
      transactionId?: unknown;
      payerName?: unknown;
      payerBank?: unknown;
      paidAt?: unknown;
      note?: unknown;
      confirmNow?: unknown;
    };

    const regId =
      typeof body.registrationId === 'string' ? body.registrationId.trim() : '';
    const txId = normalizeTransactionIdServer(body.transactionId);
    const payerName =
      typeof body.payerName === 'string' ? body.payerName.trim().slice(0, 80) : '';
    const payerBank =
      typeof body.payerBank === 'string' ? body.payerBank.trim().slice(0, 60) : '';
    const note =
      typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
    const confirmNow = Boolean(body.confirmNow);

    if (!regId) {
      res.status(400).json({ error: 'Selecione uma inscrição existente.' });
      return;
    }
    if (!txId || txId.length < 6) {
      res.status(400).json({
        error: 'Informe o EndToEnd ID ou identificador da transação bancária (mín. 6 caracteres).',
      });
      return;
    }

    const existing = readRegistrationsFile();
    const index = existing.findIndex((item) => item.id === regId);
    if (index === -1) {
      res.status(404).json({ error: 'Inscrição não encontrada.' });
      return;
    }

    const current = existing[index];
    const duplicateOwner = findDuplicateTransactionOwner(existing, txId, current.id);
    if (duplicateOwner) {
      res.status(409).json({
        error: `O EndToEnd ID "${txId}" já está vinculado à inscrição de ${duplicateOwner.fullName} (${duplicateOwner.teamName}).`,
      });
      return;
    }

    if (
      current.paymentStatus === 'paid' &&
      current.paymentTransactionId &&
      normalizeTransactionIdServer(current.paymentTransactionId) !== txId
    ) {
      res.status(409).json({
        error: `Esta inscrição já está confirmada com outra transação (${current.paymentTransactionId}).`,
      });
      return;
    }

    let paidAtIso = new Date().toISOString();
    if (typeof body.paidAt === 'string' && body.paidAt.trim()) {
      const parsed = new Date(body.paidAt.trim());
      if (!Number.isNaN(parsed.getTime())) {
        paidAtIso = parsed.toISOString();
      }
    }
    const now = new Date().toISOString();

    existing[index] = {
      ...current,
      status:
        confirmNow && current.status === 'pending' ? 'approved' : current.status,
      paymentStatus: confirmNow ? 'paid' : 'under_review',
      paymentPayerName: payerName || current.paymentPayerName || undefined,
      paymentPayerBank: payerBank || current.paymentPayerBank || undefined,
      paymentReceiptRef: txId,
      paymentTransactionId: txId,
      paymentNotifiedAt: current.paymentNotifiedAt || paidAtIso,
      paymentConfirmedAt: confirmNow
        ? paidAtIso
        : current.paymentConfirmedAt,
      paymentConfirmedBy: confirmNow
        ? session.displayName
        : current.paymentConfirmedBy,
      paymentRejectedAt: undefined,
      paymentRejectedBy: undefined,
      paymentRejectionReason: undefined,
      paymentRecoveryRequested: confirmNow
        ? false
        : current.paymentRecoveryRequested,
      paymentLinkedManually: true,
      paymentHistory: appendPaymentHistory(current.paymentHistory, {
        action: 'manual_linked',
        at: now,
        actor: session.displayName,
        amountCents: current.paymentAmountCents,
        transactionId: txId,
        note: [
          confirmNow
            ? 'Pagamento vinculado e confirmado após conferência bancária'
            : 'Pagamento vinculado para conferência',
          payerName ? `Pagador: ${payerName}` : '',
          payerBank ? `Banco: ${payerBank}` : '',
          note,
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 240),
      }),
    };
    writeRegistrationsFile(existing);
    res.json({
      ok: true,
      registration: sanitizeRegistrationForAdmin(existing[index]),
    });
  });

  app.delete('/api/admin/registrations/:id', (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    const id = req.params.id;
    const existing = readRegistrationsFile();
    const target = existing.find((item) => item.id === id);
    if (target?.paymentReceiptStoredFile) {
      removeStoredReceiptFile(target.paymentReceiptStoredFile);
    }
    const next = existing.filter((item) => item.id !== id);
    writeRegistrationsFile(next);
    res.json({ ok: true });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Royal Cup POA server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
