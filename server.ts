import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import QRCode from 'qrcode';
import {
  createRoyalCupStorage,
  DuplicateTransactionError,
  StorageUnavailableError,
  type PaymentHistoryEntryServer,
  type PaymentStatusServer,
  type ServerAthleteRegistration,
  type ServerPaymentConfig,
  type ServerRegulationArticle,
  type ServerSiteSettings,
  type ValidatedReceiptPayload,
} from './server/storage.ts';
import {
  dispatchAdminNotification,
  getNotificationRuntimeStatus,
  isValidNotificationEmail,
  normalizeWhatsAppDigits,
  resolvePublicAdminPanelUrl,
} from './server/notifications.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);

function resolveProjectRoot(): string {
  const candidates = [__dirname, path.resolve(__dirname, '..'), process.cwd()];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'src', 'config', 'publicPixConfig.json'))) {
      return dir;
    }
  }
  return process.cwd();
}

const ROOT_DIR = resolveProjectRoot();
const storage = createRoyalCupStorage({ rootDir: ROOT_DIR, isProduction });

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
  jti: string;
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
  ROOT_DIR,
  '.royal-cup-admin-creds.json',
);
const PUBLIC_PIX_CONFIG_PATH = path.resolve(
  ROOT_DIR,
  'src',
  'config',
  'publicPixConfig.json',
);
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024; // 4 MB decoded
const DEFAULT_FEE_CENTS = 4000; // R$ 40,00 per athlete
const STATIC_PIX_TXID = 'ROYALCUPPOA';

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

function handleStorageError(err: unknown, res: Response): void {
  if (err instanceof DuplicateTransactionError) {
    res.status(409).json({ error: err.message });
    return;
  }
  if (err instanceof StorageUnavailableError) {
    res.status(503).json({ error: err.message });
    return;
  }
  const errName = err instanceof Error ? err.name : 'UnknownError';
  console.error(`[RoyalCup API] Storage error (${errName})`);
  res.status(500).json({
    error: 'Erro interno ao processar a solicitação. Tente novamente em instantes.',
  });
}

function sanitizeReceiptDisplayName(name: string): string {
  return name
    .replace(/[\r\n\0/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'comprovante';
}

function parseAndValidateReceiptFile(raw: unknown): {
  receipt?: ValidatedReceiptPayload;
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

  const declaredMime = match[1] as ValidatedReceiptPayload['mime'];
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

  let verifiedExt: ValidatedReceiptPayload['ext'] | null = null;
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

function sanitizeRegistrationForAdmin(item: ServerAthleteRegistration) {
  const {
    paymentTokenHash: _hiddenToken,
    paymentReceiptStoredFile,
    ...safe
  } = item;
  return {
    ...safe,
    hasReceipt: Boolean(item.hasReceipt || paymentReceiptStoredFile),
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

async function getEffectivePaymentConfig(): Promise<ServerPaymentConfig> {
  const fileCfg = await storage.readPaymentConfig();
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

// Manual Pix verification only (automatic bank integration intentionally disabled)
function isBankIntegrationConfigured(): boolean {
  return false;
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

// Revoked signed session JTIs (pruned on expiry)
const revokedSessionIds = new Map<string, number>();

// Short-lived signed tokens proving the caller passed the Master Password gate
const MASTER_TOKEN_TTL_MS = 1000 * 60 * 15; // 15 minutes

// Lightweight IP rate limiter for login attempts
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 1000 * 60 * 10; // 10 minutes

// Lightweight IP rate limiter for public /pagamento lookups
const lookupAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_LOOKUP_ATTEMPTS = 30;
const LOOKUP_WINDOW_MS = 1000 * 60 * 5; // 5 minutes

// Dedicated IP rate limiter for private tracking links (allows reloads & shared Wi-Fi while blocking brute force)
const privateAccessAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_PRIVATE_ACCESS_ATTEMPTS = 60;
const PRIVATE_ACCESS_WINDOW_MS = 1000 * 60 * 5; // 5 minutes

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
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  if (
    !cleanA ||
    cleanA.length !== cleanB.length ||
    cleanA.length % 2 !== 0 ||
    !/^[0-9a-f]+$/.test(cleanA) ||
    !/^[0-9a-f]+$/.test(cleanB)
  ) {
    return false;
  }
  const bufA = Buffer.from(cleanA, 'hex');
  const bufB = Buffer.from(cleanB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function verifyPaymentToken(token: string, storedHash: string): boolean {
  const cleanToken = token.trim();
  const cleanHash = storedHash.trim().toLowerCase();
  if (!cleanToken || cleanToken.length < 10 || !cleanHash) return false;
  return (
    timingSafeHexEqual(sha256Hex(cleanToken), cleanHash) ||
    timingSafeHexEqual(hashToken(cleanToken), cleanHash)
  );
}

function paymentStatusToApiCode(
  status: PaymentStatusServer,
): 'PENDENTE' | 'AGUARDANDO_CONFERENCIA' | 'PAGO' | 'NAO_LOCALIZADO' {
  if (status === 'paid') return 'PAGO';
  if (status === 'under_review') return 'AGUARDANDO_CONFERENCIA';
  if (status === 'not_found') return 'NAO_LOCALIZADO';
  return 'PENDENTE';
}

function signStatelessToken(payload: Record<string, unknown>): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function verifyStatelessToken<T extends { exp?: unknown }>(
  token: string,
): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  if (!timingSafeStringEqual(sigB64, expectedSig)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as T;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function pruneRevokedSessions(): void {
  const now = Date.now();
  for (const [jti, exp] of revokedSessionIds.entries()) {
    if (now > exp) revokedSessionIds.delete(jti);
  }
}

function readCredentialsFile(): CredentialsFile {
  if (isProduction) return {};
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
  if (isProduction) return;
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
  if (isProduction) return false;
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
  if (isProduction) return false;
  const fileCreds = readCredentialsFile();
  return Boolean(fileCreds.master?.hashHex && fileCreds.master?.salt);
}

function verifyMasterPassword(password: string): boolean {
  const envMaster = process.env.ADMIN_MASTER_PASSWORD?.trim();
  if (envMaster) {
    return timingSafeStringEqual(password, envMaster);
  }
  if (isProduction) return false;
  const fileCreds = readCredentialsFile();
  if (!fileCreds.master?.salt || !fileCreds.master?.hashHex) return false;
  const candidateHex = deriveScryptHex(password, fileCreds.master.salt);
  return timingSafeHexEqual(candidateHex, fileCreds.master.hashHex);
}

function createMasterToken(): string {
  return signStatelessToken({
    typ: 'master',
    jti: crypto.randomBytes(12).toString('base64url'),
    exp: Date.now() + MASTER_TOKEN_TTL_MS,
  });
}

function hasValidMasterToken(req: Request): boolean {
  const header = req.headers['x-master-token'];
  if (typeof header !== 'string' || header.trim().length < 10) return false;
  const parsed = verifyStatelessToken<{ typ?: unknown; exp?: unknown }>(
    header.trim(),
  );
  return Boolean(parsed && parsed.typ === 'master');
}

function verifyOrganizerPassword(org: OrganizerRecord, password: string): boolean {
  const envPass = process.env[org.envVar]?.trim();
  if (envPass) {
    return timingSafeStringEqual(password, envPass);
  }
  if (isProduction) return false;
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
  const parsed = verifyStatelessToken<{
    typ?: unknown;
    sub?: unknown;
    name?: unknown;
    jti?: unknown;
    exp?: unknown;
  }>(token);
  if (
    !parsed ||
    parsed.typ !== 'session' ||
    typeof parsed.jti !== 'string' ||
    typeof parsed.exp !== 'number' ||
    (parsed.sub !== 'manoella' && parsed.sub !== 'arthur') ||
    typeof parsed.name !== 'string'
  ) {
    return null;
  }
  if (revokedSessionIds.has(parsed.jti)) return null;
  return {
    organizerId: parsed.sub,
    displayName: parsed.name,
    expiresAt: parsed.exp,
    jti: parsed.jti,
  };
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function checkRateLimit(req: Request): boolean {
  const ip = getClientIp(req);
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
  const ip = getClientIp(req);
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

function checkPrivateAccessRateLimit(req: Request): boolean {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = privateAccessAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    privateAccessAttempts.set(ip, {
      count: 1,
      resetAt: now + PRIVATE_ACCESS_WINDOW_MS,
    });
    return true;
  }
  if (entry.count >= MAX_PRIVATE_ACCESS_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

function createSessionToken(org: OrganizerRecord): string {
  return signStatelessToken({
    typ: 'session',
    sub: org.id,
    name: org.displayName,
    jti: crypto.randomBytes(16).toString('base64url'),
    exp: Date.now() + SESSION_TTL_MS,
  });
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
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
  // Strict CORS allowlist for cross-origin calls from GitHub Pages (https://royalcupoa.com.br)
  const allowedOrigins = new Set<string>([
    'https://royalcupoa.com.br',
    'https://www.royalcupoa.com.br',
    ...(process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter((s) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(s)),
  ]);
  app.use('/api', (req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const origin = req.headers.origin;
    if (typeof origin === 'string' && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET,POST,PUT,DELETE,OPTIONS',
      );
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type,Authorization,X-Master-Token',
      );
      res.setHeader('Access-Control-Max-Age', '86400');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  const defaultJsonParser = express.json({ limit: '64kb' });
  const receiptJsonParser = express.json({ limit: '7mb' });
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

  // Ultra-lightweight liveness / wake-up probe (zero database overhead)
  app.get('/api/ping', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      service: 'royal-cup-poa-api',
      timestamp: new Date().toISOString(),
    });
  });

  // Healthcheck endpoint for Render & Supabase database connectivity verification
  app.get('/api/health', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const health = await storage.checkHealth();
    res.status(health.connected ? 200 : 503).json({
      ok: health.connected,
      service: 'royal-cup-poa-api',
      environment: isProduction ? 'production' : 'development',
      storage: health.storage,
      databaseConnected: health.connected,
      ...(health.errorCode ? { dbErrorCode: health.errorCode } : {}),
      ...(health.errorMessage && !isProduction ? { dbErrorMessage: health.errorMessage } : {}),
      manualConfirmationOnly: true,
      adminEnvConfigured: {
        master: Boolean(process.env.ADMIN_MASTER_PASSWORD?.trim()),
        manoella: Boolean(process.env.ADMIN_MANOELLA_PASSWORD?.trim()),
        arthur: Boolean(process.env.ADMIN_ARTHUR_PASSWORD?.trim()),
      },
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/admin/master-status', (_req: Request, res: Response) => {
    res.json({
      configured: isMasterConfigured(),
      envManaged: isProduction || isMasterEnvSet(),
    });
  });

  app.post('/api/admin/master-claim', (req: Request, res: Response) => {
    if (isProduction) {
      res.status(403).json({
        error:
          'Em produção, as senhas administrativas são gerenciadas exclusivamente pelas variáveis de ambiente do servidor.',
      });
      return;
    }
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
      envManaged: isProduction || isAnyEnvPasswordSet(),
    });
  });

  app.post('/api/admin/claim', (req: Request, res: Response) => {
    if (isProduction) {
      res.status(403).json({
        error:
          'Em produção, as senhas administrativas são gerenciadas exclusivamente pelas variáveis de ambiente do servidor.',
      });
      return;
    }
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
    const session = getAuthenticatedSession(req);
    if (session) {
      pruneRevokedSessions();
      revokedSessionIds.set(session.jti, session.expiresAt);
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', (req: Request, res: Response) => {
    if (isProduction) {
      res.status(403).json({
        error:
          'Em produção, as senhas administrativas são gerenciadas exclusivamente pelas variáveis de ambiente do servidor.',
      });
      return;
    }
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
          'Esta senha é gerenciada pelas variáveis de ambiente do servidor. Altere-a diretamente por lá.',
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
    try {
      const cfg = await getEffectivePaymentConfig();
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
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Public site contact & regulation settings (synced across organizers & visitors)
  app.get('/api/settings', async (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const stored = await storage.readSiteSettings();
      const settings: Partial<ServerSiteSettings> = {
        ...stored,
        whatsappNumber: stored.whatsappNumber?.trim() || '(51) 98026-9868',
        instagramHandle:
          stored.instagramHandle?.trim() ||
          'https://www.instagram.com/royalcup.poa/',
        contactEmail: stored.contactEmail?.trim() || 'royalcupoa@gmail.com',
      };
      res.json({ ok: true, settings });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Admin shared site settings update (both Manoella Mocelin and Arthur Staub have full edit access)
  app.put(
    '/api/admin/settings',
    express.json({ limit: '4mb' }),
    async (req: Request, res: Response) => {
      const session = getAuthenticatedSession(req);
      if (!session) {
        res.status(401).json({ error: 'Sessão inválida ou expirada.' });
        return;
      }

      try {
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

        const current = await storage.readSiteSettings();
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

        await storage.writeSiteSettings(next);
        res.json({ ok: true, settings: next });
      } catch (err) {
        handleStorageError(err, res);
      }
    },
  );

  // Serves the official static Pix BR Code (no simulated expiration without a dynamic bank PSP)
  app.get('/api/payment/qrcode', async (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const cfg = await getEffectivePaymentConfig();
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
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Real PNG binary endpoint for the official static Pix QR Code
  app.get('/api/payment/qrcode.png', async (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const cfg = await getEffectivePaymentConfig();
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
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Admin payment CNPJ config (requires verified organizer session token)
  app.get('/api/admin/payment-config', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      const cfg = await getEffectivePaymentConfig();
      res.json({
        ...toPublicPaymentConfig(cfg),
        cnpjDigits: cfg.cnpjKey,
        updatedAt: cfg.updatedAt,
        updatedBy: cfg.updatedBy,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.put('/api/admin/payment-config', async (req: Request, res: Response) => {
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

    try {
      await storage.writePaymentConfig(nextConfig);
      const effective = await getEffectivePaymentConfig();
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
    } catch (err) {
      handleStorageError(err, res);
    }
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

    try {
      const allRegs = await storage.listRegistrations();
      const list = allRegs.filter((r) => r.status !== 'declined');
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

      const cfg = await getEffectivePaymentConfig();
      const pixConfigured = Boolean(cfg.cnpjKey && isValidCnpjServer(cfg.cnpjKey));
      const staticPayload = pixConfigured ? getStaticPixPayload(cfg) : '';
      const qrSvg = staticPayload ? renderPixQrSvgData(staticPayload) : null;
      const qrDataUrl = staticPayload ? await renderPixQrDataUrl(staticPayload) : '';

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        payment: {
          registrationId: found.id,
          refCode: found.paymentRef,
          athleteName: found.fullName,
          teamName: found.teamName,
          jerseyNumber: found.jerseyNumber,
          registrationStatus: found.status,
          amountCents: found.paymentAmountCents,
          paymentStatus: found.paymentStatus,
          statusCode: paymentStatusToApiCode(found.paymentStatus),
          paymentNotifiedAt: found.paymentNotifiedAt,
          paymentConfirmedAt: found.paymentConfirmedAt,
          paymentTransactionId: found.paymentTransactionId,
          paymentRejectedAt: found.paymentRejectedAt,
          paymentRejectionReason: found.paymentRejectionReason,
          hasReceipt: Boolean(found.hasReceipt || found.paymentReceiptStoredFile),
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
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Secure individual private tracking link lookup (/#pagamento?inscricao=<id>&chave=<token>)
  // Validates the cryptographic athlete token against paymentTokenHash (never leaks phone, age, CPF, or admin data)
  app.get('/api/payments/private-access', async (req: Request, res: Response) => {
    if (!checkPrivateAccessRateLimit(req)) {
      res.status(429).json({
        error: 'Muitas consultas em sequência. Aguarde alguns minutos e tente novamente.',
      });
      return;
    }

    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';

    if (!id || !token || token.length < 10) {
      res.status(400).json({
        error: 'Link privado de acompanhamento inválido ou incompleto.',
      });
      return;
    }

    try {
      const found = await storage.findRegistrationById(id);
      if (!found || found.status === 'declined') {
        res.status(404).json({
          error: 'Inscrição não encontrada para este link privado.',
        });
        return;
      }

      if (!verifyPaymentToken(token, found.paymentTokenHash)) {
        res.status(401).json({
          error: 'Chave privada inválida para esta inscrição.',
        });
        return;
      }

      const cfg = await getEffectivePaymentConfig();
      const pixConfigured = Boolean(cfg.cnpjKey && isValidCnpjServer(cfg.cnpjKey));
      const staticPayload = pixConfigured ? getStaticPixPayload(cfg) : '';
      const qrSvg = staticPayload ? renderPixQrSvgData(staticPayload) : null;
      const qrDataUrl = staticPayload ? await renderPixQrDataUrl(staticPayload) : '';

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.json({
        ok: true,
        payment: {
          registrationId: found.id,
          paymentToken: token,
          refCode: found.paymentRef,
          athleteName: found.fullName,
          teamName: found.teamName,
          jerseyNumber: found.jerseyNumber,
          registrationStatus: found.status,
          amountCents: found.paymentAmountCents,
          paymentStatus: found.paymentStatus,
          statusCode: paymentStatusToApiCode(found.paymentStatus),
          paymentNotifiedAt: found.paymentNotifiedAt,
          paymentConfirmedAt: found.paymentConfirmedAt,
          paymentTransactionId: found.paymentTransactionId,
          paymentRejectedAt: found.paymentRejectedAt,
          paymentRejectionReason: found.paymentRejectionReason,
          hasReceipt: Boolean(found.hasReceipt || found.paymentReceiptStoredFile),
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
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Serializa validacao de duplicidade + alocacao Round Robin + gravacao no processo
  // (complementa o lock transacional FOR UPDATE no PostgreSQL do Supabase)
  let registrationCreateQueue: Promise<void> = Promise.resolve();
  async function withRegistrationCreateLock<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = registrationCreateQueue;
    registrationCreateQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  // Public athlete registration endpoint (sends directly to organizers' shared database & opens payment)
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

    try {
      const creationResult = await withRegistrationCreateLock(async () => {
        const existing = await storage.listRegistrations();
        const active = existing.filter((item) => item.status !== 'declined');
        const normTeam = normalizeName(teamName);
        const normAthlete = normalizeName(fullName);

        if (active.some((item) => onlyDigitsServer(item.phone) === phoneDigits)) {
          return {
            conflict: 'Já existe uma inscrição ativa vinculada a este número de celular.',
          } as const;
        }
        if (
          active.some(
            (item) =>
              normalizeName(item.fullName) === normAthlete &&
              normalizeName(item.teamName) === normTeam,
          )
        ) {
          return {
            conflict: 'Este atleta já possui uma inscrição ativa nesta equipe.',
          } as const;
        }
        if (
          active.some(
            (item) =>
              normalizeName(item.teamName) === normTeam &&
              item.jerseyNumber === jerseyNumber,
          )
        ) {
          return {
            conflict: `O número ${jerseyNumber} já está reservado por outro atleta na equipe "${teamName}".`,
          } as const;
        }

        const paymentCfg = await getEffectivePaymentConfig();
        const regId = `reg_${crypto.randomBytes(4).toString('hex')}`;
        const refCode = `RC${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        const paymentToken = crypto.randomBytes(18).toString('base64url');
        const createdAt = new Date().toISOString();

        // Alocacao atomica Round Robin (1: Manoela, 2: Arthur, 3: Manoela, 4: Arthur...)
        const allocation = await storage.allocateRoundRobinAssignment(regId);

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
          championshipId: allocation.championshipId,
          assignedAdminSlot: allocation.assignedAdminSlot,
          assignedAdminOrder: allocation.assignedAdminOrder,
          assignedAt: allocation.assignedAt,
          participatedInGames: false,
          paymentStatus: 'awaiting_payment',
          paymentAmountCents: paymentCfg.feeCents,
          paymentRef: refCode,
          paymentTokenHash: sha256Hex(paymentToken),
          hasReceipt: false,
        };

        await storage.insertRegistration(entry);
        return { entry, allocation, paymentCfg, paymentToken } as const;
      });

      if ('conflict' in creationResult) {
        res.status(409).json({ error: creationResult.conflict });
        return;
      }

      const { entry, allocation, paymentCfg, paymentToken } = creationResult;

      // Disparo assincrono e nao-bloqueante EXCLUSIVO ao administrador responsavel (Round Robin)
      void dispatchAdminNotification(storage, {
        eventType: 'registration_created',
        targetSlot: allocation.assignedAdminSlot,
        registrationId: entry.id,
        championshipId: allocation.championshipId,
        championshipName: allocation.championshipName,
        athleteName: entry.fullName,
        teamName: entry.teamName,
        jerseyNumber: entry.jerseyNumber,
        protocol: entry.paymentRef,
        createdAtIso: entry.createdAt,
        paymentStatusLabel: 'Pendente de conferência',
        adminPanelUrl: resolvePublicAdminPanelUrl(),
      }).catch(() => {
        // Falha de envio jamais impede a inscricao do atleta
      });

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
          statusCode: paymentStatusToApiCode(entry.paymentStatus),
          paymentAmountCents: entry.paymentAmountCents,
          paymentRef: entry.paymentRef,
          createdAt: entry.createdAt,
        },
        payment: {
          registrationId: entry.id,
          paymentToken,
          refCode: entry.paymentRef,
          amountCents: entry.paymentAmountCents,
          paymentStatus: entry.paymentStatus,
          statusCode: paymentStatusToApiCode(entry.paymentStatus),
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
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Athlete clicks "Já realizei o pagamento" -> saves AGUARDANDO_CONFERENCIA (NEVER marks as paid)
  const formatCpfServer = (raw: string): string => {
    const digits = raw.replace(/\D/g, '').slice(0, 11);
    if (digits.length !== 11) return digits;
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
  };

  const isValidCpfServer = (raw: string): boolean => {
    const digits = raw.replace(/\D/g, '');
    if (digits.length !== 11) return false;
    if (/^(\d)\1{10}$/.test(digits)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i += 1) {
      sum += Number(digits[i]) * (10 - i);
    }
    let check1 = (sum * 10) % 11;
    if (check1 === 10) check1 = 0;
    if (check1 !== Number(digits[9])) return false;
    sum = 0;
    for (let i = 0; i < 10; i += 1) {
      sum += Number(digits[i]) * (11 - i);
    }
    let check2 = (sum * 10) % 11;
    if (check2 === 10) check2 = 0;
    return check2 === Number(digits[10]);
  };

  // Authorizes via private paymentToken OR exact normalized (refCode + fullName + teamName)
  app.post('/api/payments/:id/notify', async (req: Request, res: Response) => {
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
      payerCpf?: unknown;
      receiptRef?: unknown;
      payerBank?: unknown;
      receiptFile?: unknown;
    };

    try {
      const existing = await storage.listRegistrations({ includeArchived: true });
      const current = existing.find((item) => item.id === id);
      if (!current) {
        res.status(404).json({ error: 'Inscrição não encontrada.' });
        return;
      }

      const token =
        typeof body.paymentToken === 'string' ? body.paymentToken.trim() : '';
      const tokenAuthorized = verifyPaymentToken(token, current.paymentTokenHash);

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
          error: 'Não autorizado para atualizar este pagamento. Consulte sua inscrição novamente.',
        });
        return;
      }

      if (current.paymentStatus === 'paid') {
        res.status(409).json({
          error: 'Este pagamento já foi confirmado pela administração.',
        });
        return;
      }

      // Prevent duplicate receipt submissions while a receipt is already awaiting manual review
      if (current.paymentStatus === 'under_review' && current.hasReceipt) {
        res.status(409).json({
          error:
            'Seu comprovante já foi enviado e está pendente de conferência pela organização. Não é necessário enviar novamente.',
        });
        return;
      }

      const payerName =
        typeof body.payerName === 'string' ? body.payerName.trim().slice(0, 80) : '';
      const rawCpf =
        typeof body.payerCpf === 'string' ? body.payerCpf.trim().slice(0, 20) : '';
      const receiptRef =
        typeof body.receiptRef === 'string' ? body.receiptRef.trim().slice(0, 80) : '';
      const payerBank =
        typeof body.payerBank === 'string' ? body.payerBank.trim().slice(0, 60) : '';

      if (payerName.length < 3) {
        res.status(400).json({
          error: 'Informe o nome completo do titular do Pix (obrigatório).',
        });
        return;
      }

      if (!isValidCpfServer(rawCpf)) {
        res.status(400).json({
          error: 'Informe um CPF válido do titular do Pix (obrigatório).',
        });
        return;
      }
      const formattedCpf = formatCpfServer(rawCpf);

      if (payerBank.length < 2) {
        res.status(400).json({
          error: 'Informe o banco utilizado para o pagamento (obrigatório).',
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
      if (!receipt) {
        res.status(400).json({
          error:
            'É obrigatório anexar o comprovante Pix (JPG, PNG, WEBP ou PDF de até 4 MB).',
        });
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

      const now = new Date().toISOString();
      const nextStoredFile = await storage.saveReceipt(
        id,
        receipt,
        current.paymentReceiptStoredFile,
      );

      const storedRefValue = receiptRef
        ? `CPF: ${formattedCpf} · Ref.: ${receiptRef}`
        : `CPF: ${formattedCpf}`;

      const updated: ServerAthleteRegistration = {
        ...current,
        paymentStatus: 'under_review',
        paymentPayerName: payerName,
        paymentReceiptRef: storedRefValue,
        paymentPayerBank: payerBank,
        paymentNotifiedAt: now,
        paymentRejectedAt: undefined,
        paymentRejectedBy: undefined,
        paymentRejectionReason: undefined,
        hasReceipt: true,
        paymentReceiptStoredFile: nextStoredFile,
        paymentReceiptOriginalName: receipt.originalName,
        paymentReceiptMime: receipt.mime,
        paymentReceiptUploadedAt: now,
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
            `CPF: ${formattedCpf}`,
            `Banco: ${payerBank}`,
            receiptRef ? `Ref./E2E: ${receiptRef}` : '',
            `Comprovante anexado: ${receipt.originalName}`,
          ]
            .filter(Boolean)
            .join(' · '),
        }),
      };
      await storage.updateRegistration(updated);

      // Envia nova notificacao privada EXCLUSIVAMENTE ao administrador responsavel (sem alterar o vinculo)
      if (!current.hasReceipt) {
        const editions = await storage.listChampionships().catch(() => []);
        const editionName =
          editions.find((e) => e.id === updated.championshipId)?.name || undefined;
        void dispatchAdminNotification(storage, {
          eventType: 'receipt_attached',
          targetSlot: updated.assignedAdminSlot || 'admin1',
          registrationId: updated.id,
          championshipId: updated.championshipId,
          championshipName: editionName,
          athleteName: updated.fullName,
          teamName: updated.teamName,
          jerseyNumber: updated.jerseyNumber,
          protocol: updated.paymentRef,
          createdAtIso: now,
          paymentStatusLabel: 'Comprovante anexado · Pendente de conferência',
          adminPanelUrl: resolvePublicAdminPanelUrl(),
        }).catch(() => {
          // Falha de envio jamais bloqueia o envio do comprovante
        });
      }

      res.json({
        ok: true,
        paymentStatus: 'under_review',
        statusCode: 'AGUARDANDO_CONFERENCIA',
        paymentNotifiedAt: now,
        hasReceipt: true,
        paymentReceiptOriginalName: receipt.originalName,
        bankIntegrationConfigured: false,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Payment recovery endpoint: athlete reports missing payment & optionally attaches private receipt
  // Works either with paymentToken OR exact normalized match of (fullName + teamName + refCode)
  // NEVER marks the registration as paid automatically!
  app.post('/api/payments/:id/recovery', async (req: Request, res: Response) => {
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

    try {
      const existing = await storage.listRegistrations({ includeArchived: true });
      const current = existing.find((item) => item.id === id);
      if (!current) {
        res.status(404).json({ error: 'Inscrição não encontrada.' });
        return;
      }

      const token =
        typeof body.paymentToken === 'string' ? body.paymentToken.trim() : '';
      const tokenAuthorized = verifyPaymentToken(token, current.paymentTokenHash);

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
        res.status(409).json({
          error: 'Este pagamento já foi confirmado pela administração.',
        });
        return;
      }

      if (current.paymentStatus === 'under_review' && current.hasReceipt) {
        res.status(409).json({
          error:
            'Seu comprovante já foi enviado e está pendente de conferência pela organização. Não é necessário enviar novamente.',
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

      if (payerName.length < 3) {
        res.status(400).json({
          error: 'Informe o nome completo do titular do Pix (obrigatório).',
        });
        return;
      }

      if (payerBank.length < 2) {
        res.status(400).json({
          error: 'Informe o banco utilizado para o pagamento (obrigatório).',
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

      if (!receipt) {
        res.status(400).json({
          error:
            'É obrigatório anexar o comprovante Pix (JPG, PNG, WEBP ou PDF de até 4 MB) para reenviar a solicitação.',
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
      const nextStoredFile = await storage.saveReceipt(
        id,
        receipt,
        current.paymentReceiptStoredFile,
      );

      const updated: ServerAthleteRegistration = {
        ...current,
        paymentStatus: 'under_review',
        paymentPayerName: payerName,
        paymentPayerBank: payerBank,
        paymentReceiptRef: endToEndId || current.paymentReceiptRef || undefined,
        paymentNotifiedAt: now,
        paymentRejectedAt: undefined,
        paymentRejectedBy: undefined,
        paymentRejectionReason: undefined,
        hasReceipt: true,
        paymentReceiptStoredFile: nextStoredFile,
        paymentReceiptOriginalName: receipt.originalName,
        paymentReceiptMime: receipt.mime,
        paymentReceiptUploadedAt: now,
        paymentRecoveryRequested: true,
        paymentRecoveryRequestedAt: now,
        paymentRecoveryNote:
          note || current.paymentRecoveryNote || 'Reenvio de comprovante para conferência manual.',
        paymentHistory: appendPaymentHistory(current.paymentHistory, {
          action: 'recovery_requested',
          at: now,
          actor: payerName,
          amountCents: current.paymentAmountCents,
          transactionId: endToEndId || undefined,
          note: [
            'Reenvio de comprovante / Recuperação',
            `Banco: ${payerBank}`,
            `Comprovante: ${receipt.originalName}`,
            note,
          ]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 240),
        }),
      };
      await storage.updateRegistration(updated);

      if (!current.hasReceipt) {
        const editions = await storage.listChampionships().catch(() => []);
        const editionName =
          editions.find((e) => e.id === updated.championshipId)?.name || undefined;
        void dispatchAdminNotification(storage, {
          eventType: 'receipt_attached',
          targetSlot: updated.assignedAdminSlot || 'admin1',
          registrationId: updated.id,
          championshipId: updated.championshipId,
          championshipName: editionName,
          athleteName: updated.fullName,
          teamName: updated.teamName,
          jerseyNumber: updated.jerseyNumber,
          protocol: updated.paymentRef,
          createdAtIso: now,
          paymentStatusLabel: 'Comprovante anexado · Pendente de conferência',
          adminPanelUrl: resolvePublicAdminPanelUrl(),
        }).catch(() => {
          // Falha de envio jamais bloqueia o envio do comprovante
        });
      }

      res.json({
        ok: true,
        paymentStatus: 'under_review',
        statusCode: 'AGUARDANDO_CONFERENCIA',
        paymentNotifiedAt: now,
        paymentRecoveryRequested: true,
        paymentRecoveryRequestedAt: now,
        hasReceipt: true,
        paymentReceiptOriginalName: receipt.originalName,
        bankIntegrationConfigured: false,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Live non-PII payment status check (polled every 10s by /pagamento across devices)
  // Requires matching ref code or private athlete token to protect individual consultation
  app.get('/api/payments/:id/status', async (req: Request, res: Response) => {
    const id = req.params.id;
    const refQuery =
      typeof req.query.ref === 'string'
        ? req.query.ref.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';
    const tokenQuery =
      typeof req.query.token === 'string' ? req.query.token.trim() : '';

    if (!refQuery && !tokenQuery) {
      res.status(401).json({ error: 'Credencial de consulta obrigatória.' });
      return;
    }

    try {
      const found = await storage.findRegistrationById(id);
      if (!found || found.status === 'declined') {
        res.status(404).json({ error: 'Inscrição não encontrada.' });
        return;
      }

      const tokenAuthorized = tokenQuery
        ? verifyPaymentToken(tokenQuery, found.paymentTokenHash)
        : false;
      const refAuthorized =
        !tokenQuery &&
        Boolean(
          refQuery &&
            timingSafeStringEqual(found.paymentRef.toUpperCase(), refQuery),
        );

      if (!tokenAuthorized && !refAuthorized) {
        res.status(401).json({ error: 'Não autorizado para consultar esta inscrição.' });
        return;
      }

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.json({
        ok: true,
        paymentStatus: found.paymentStatus,
        statusCode: paymentStatusToApiCode(found.paymentStatus),
        registrationStatus: found.status,
        amountCents: found.paymentAmountCents,
        paymentNotifiedAt: found.paymentNotifiedAt || null,
        paymentConfirmedAt: found.paymentConfirmedAt || null,
        paymentTransactionId: found.paymentTransactionId || null,
        paymentRejectedAt: found.paymentRejectedAt || null,
        paymentRejectionReason: found.paymentRejectionReason || null,
        hasReceipt: Boolean(found.hasReceipt || found.paymentReceiptStoredFile),
        paymentReceiptOriginalName: found.paymentReceiptOriginalName || null,
        paymentRecoveryRequested: Boolean(found.paymentRecoveryRequested),
        paymentRecoveryRequestedAt: found.paymentRecoveryRequestedAt || null,
        bankIntegrationConfigured: false,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Exclusive confirmation verification endpoint: ONLY succeeds if DB has paymentStatus === 'paid' and status === 'approved'
  app.get('/api/payments/:id/confirmation', async (req: Request, res: Response) => {
    if (!checkLookupRateLimit(req)) {
      res.status(429).json({
        error: 'Muitas consultas em sequência. Aguarde alguns minutos e tente novamente.',
      });
      return;
    }

    const id = req.params.id;
    const refQuery =
      typeof req.query.ref === 'string'
        ? req.query.ref.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';
    const tokenQuery =
      typeof req.query.token === 'string' ? req.query.token.trim() : '';

    if (!refQuery && !tokenQuery) {
      res.status(401).json({ error: 'Link de confirmação inválido ou incompleto.' });
      return;
    }

    try {
      const found = await storage.findRegistrationById(id);
      if (!found || found.status === 'declined') {
        res.status(404).json({ error: 'Inscrição não encontrada.' });
        return;
      }

      const tokenAuthorized = tokenQuery
        ? verifyPaymentToken(tokenQuery, found.paymentTokenHash)
        : false;
      const refAuthorized =
        !tokenQuery &&
        Boolean(
          refQuery &&
            timingSafeStringEqual(found.paymentRef.toUpperCase(), refQuery),
        );

      if (!tokenAuthorized && !refAuthorized) {
        res.status(401).json({ error: 'Acesso não autorizado a esta confirmação.' });
        return;
      }

      if (found.paymentStatus !== 'paid' || found.status !== 'approved') {
        res.status(403).json({
          ok: false,
          error:
            'Esta inscrição ainda não possui pagamento aprovado pela administração no banco de dados.',
          paymentStatus: found.paymentStatus,
          registrationStatus: found.status,
        });
        return;
      }

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.json({
        ok: true,
        confirmation: {
          registrationId: found.id,
          paymentToken: tokenAuthorized ? tokenQuery : undefined,
          refCode: found.paymentRef,
          athleteName: found.fullName,
          teamName: found.teamName,
          jerseyNumber: found.jerseyNumber,
          championship: 'Royal Cup POA',
          amountCents: found.paymentAmountCents,
          paymentStatus: 'paid',
          registrationStatus: 'approved',
          paymentConfirmedAt: found.paymentConfirmedAt || null,
          paymentTransactionId: found.paymentTransactionId || null,
        },
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Automatic bank confirmation is intentionally disabled in this version.
  // All Pix payments remain awaiting manual review until approved by an authorized admin.
  app.post('/api/payments/webhook', (_req: Request, res: Response) => {
    res.status(503).json({
      error:
        'Confirmação bancária automática desativada. Os pagamentos Pix são confirmados manualmente pelo painel administrativo.',
    });
  });

  // Organizer-only registrations list (requires verified Bearer token)
  app.get('/api/admin/registrations', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store, private');
      const scope = typeof req.query.scope === 'string' ? req.query.scope : '';
      const champId =
        typeof req.query.championshipId === 'string'
          ? req.query.championshipId.trim()
          : '';
      const items = await storage.listRegistrations(
        scope === 'all'
          ? { includeArchived: true }
          : champId
            ? { championshipId: champId }
            : undefined,
      );
      res.json({
        registrations: items.map(sanitizeRegistrationForAdmin),
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.put('/api/admin/registrations/:id', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    const id = req.params.id;
    const body = (req.body ?? {}) as Partial<ServerAthleteRegistration> & {
      paymentAction?: 'confirm' | 'reject' | 'not_found';
      transactionId?: unknown;
      rejectionReason?: unknown;
    };

    try {
      const existing = await storage.listRegistrations({ includeArchived: true });
      const current = existing.find((item) => item.id === id);
      if (!current) {
        res.status(404).json({ error: 'Inscrição não encontrada.' });
        return;
      }
      const now = new Date().toISOString();
      const editions = await storage.listChampionships().catch(() => []);
      const editionName =
        editions.find((e) => e.id === current.championshipId)?.name || undefined;

      const nextGoals =
        typeof body.goals === 'number' && Number.isFinite(body.goals) && body.goals >= 0
          ? Math.floor(body.goals)
          : current.goals;

      // Dedicated "Pagamento não localizado" / reject action
      if (body.paymentAction === 'reject' || body.paymentAction === 'not_found') {
        if (current.paymentStatus === 'paid') {
          res.status(409).json({
            error: 'Este pagamento já foi confirmado e não pode ser marcado como não localizado.',
          });
          return;
        }
        const reason =
          typeof body.rejectionReason === 'string'
            ? body.rejectionReason.trim().slice(0, 160)
            : '';
        const updated: ServerAthleteRegistration = {
          ...current,
          goals: nextGoals,
          paymentStatus: 'not_found',
          paymentConfirmedAt: undefined,
          paymentConfirmedBy: undefined,
          paymentRejectedAt: now,
          paymentRejectedBy: session.displayName,
          paymentRejectionReason:
            reason ||
            'Pagamento não localizado no extrato bancário. Entre em contato com a organização pelo WhatsApp.',
          paymentHistory: appendPaymentHistory(current.paymentHistory, {
            action: 'rejected',
            at: now,
            actor: session.displayName,
            amountCents: current.paymentAmountCents,
            note:
              reason ||
              'Pagamento não localizado no extrato bancário pela administração.',
          }),
        };
        await storage.updateRegistration(updated);

        void dispatchAdminNotification(storage, {
          eventType: 'payment_updated',
          dedupSuffix: 'not_found',
          targetSlot: updated.assignedAdminSlot || 'admin1',
          registrationId: updated.id,
          championshipId: updated.championshipId,
          championshipName: editionName,
          athleteName: updated.fullName,
          teamName: updated.teamName,
          jerseyNumber: updated.jerseyNumber,
          protocol: updated.paymentRef,
          createdAtIso: now,
          paymentStatusLabel: 'Pagamento não localizado',
          adminPanelUrl: resolvePublicAdminPanelUrl(),
        }).catch(() => undefined);

        res.json({
          ok: true,
          statusCode: paymentStatusToApiCode(updated.paymentStatus),
          registration: sanitizeRegistrationForAdmin(updated),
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
        const wasAlreadyApproved = current.status === 'approved';
        const promotedStatus =
          body.status === undefined && nextStatus === 'pending'
            ? 'approved'
            : nextStatus;

        const updated: ServerAthleteRegistration = {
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
        await storage.updateRegistration(updated);

        if (!wasAlreadyPaid) {
          void dispatchAdminNotification(storage, {
            eventType: 'payment_updated',
            dedupSuffix: 'paid',
            targetSlot: updated.assignedAdminSlot || 'admin1',
            registrationId: updated.id,
            championshipId: updated.championshipId,
            championshipName: editionName,
            athleteName: updated.fullName,
            teamName: updated.teamName,
            jerseyNumber: updated.jerseyNumber,
            protocol: updated.paymentRef,
            createdAtIso: now,
            paymentStatusLabel: 'Pagamento confirmado',
            adminPanelUrl: resolvePublicAdminPanelUrl(),
          }).catch(() => undefined);
        }

        if (!wasAlreadyApproved && updated.status === 'approved') {
          void dispatchAdminNotification(storage, {
            eventType: 'registration_confirmed',
            targetSlot: updated.assignedAdminSlot || 'admin1',
            registrationId: updated.id,
            championshipId: updated.championshipId,
            championshipName: editionName,
            athleteName: updated.fullName,
            teamName: updated.teamName,
            jerseyNumber: updated.jerseyNumber,
            protocol: updated.paymentRef,
            createdAtIso: now,
            paymentStatusLabel: 'Pagamento confirmado · Inscrição aprovada',
            adminPanelUrl: resolvePublicAdminPanelUrl(),
          }).catch(() => undefined);
        }

        res.json({
          ok: true,
          registration: sanitizeRegistrationForAdmin(updated),
        });
        return;
      }

      const nextPaymentStatus: PaymentStatusServer =
        body.paymentStatus === 'awaiting_payment' ||
        body.paymentStatus === 'under_review' ||
        body.paymentStatus === 'not_found'
          ? body.paymentStatus
          : current.paymentStatus;

      const updated: ServerAthleteRegistration = {
        ...current,
        status: nextStatus,
        goals: nextGoals,
        paymentStatus: nextPaymentStatus,
      };
      await storage.updateRegistration(updated);

      if (current.status !== 'approved' && updated.status === 'approved') {
        void dispatchAdminNotification(storage, {
          eventType: 'registration_confirmed',
          targetSlot: updated.assignedAdminSlot || 'admin1',
          registrationId: updated.id,
          championshipId: updated.championshipId,
          championshipName: editionName,
          athleteName: updated.fullName,
          teamName: updated.teamName,
          jerseyNumber: updated.jerseyNumber,
          protocol: updated.paymentRef,
          createdAtIso: now,
          paymentStatusLabel:
            updated.paymentStatus === 'paid'
              ? 'Pagamento confirmado · Inscrição aprovada'
              : 'Inscrição aprovada',
          adminPanelUrl: resolvePublicAdminPanelUrl(),
        }).catch(() => undefined);
      }

      res.json({
        ok: true,
        statusCode: paymentStatusToApiCode(updated.paymentStatus),
        registration: sanitizeRegistrationForAdmin(updated),
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Organizer-only private receipt viewer/download (never exposed publicly)
  app.get('/api/admin/registrations/:id/receipt', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    const id = req.params.id;
    try {
      const found = await storage.findRegistrationById(id);
      if (!found || (!found.hasReceipt && !found.paymentReceiptStoredFile)) {
        res.status(404).json({ error: 'Comprovante não encontrado para esta inscrição.' });
        return;
      }
      const loaded = await storage.loadReceipt(found);
      if (!loaded) {
        res.status(404).json({ error: 'Arquivo do comprovante não localizado no servidor.' });
        return;
      }
      const safeMime =
        loaded.mime === 'image/jpeg' ||
        loaded.mime === 'image/png' ||
        loaded.mime === 'image/webp' ||
        loaded.mime === 'application/pdf'
          ? loaded.mime
          : 'application/octet-stream';
      const downloadName = sanitizeReceiptDisplayName(
        loaded.originalName || found.paymentReceiptOriginalName || 'comprovante',
      ).replace(/[^a-zA-Z0-9._-]/g, '_');

      res.setHeader('Content-Type', safeMime);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store, private');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${downloadName}"`,
      );
      res.send(loaded.buffer);
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Organizer-only manual linking of an identified Nubank PJ bank credit to an existing registration
  app.post('/api/admin/payments/manual-link', async (req: Request, res: Response) => {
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

    try {
      const existing = await storage.listRegistrations({ includeArchived: true });
      const current = existing.find((item) => item.id === regId);
      if (!current) {
        res.status(404).json({ error: 'Inscrição não encontrada.' });
        return;
      }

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

      const updated: ServerAthleteRegistration = {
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
      await storage.updateRegistration(updated);
      res.json({
        ok: true,
        registration: sanitizeRegistrationForAdmin(updated),
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Private Admin Notification Settings & Delivery Audit (STRICTLY AUTHENTICATED ADMINS ONLY)
  app.get('/api/admin/notifications/settings', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store');
      const [settings, logs, runtime, playedAthletes] = await Promise.all([
        storage.readAdminNotificationSettings(),
        storage.listAdminNotificationLogs(80),
        getNotificationRuntimeStatus(storage, { forceRefresh: true }),
        storage.readPlayedAthletesState(),
      ]);
      res.json({
        ok: true,
        settings,
        runtime,
        logs,
        playedAthletes,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.put('/api/admin/notifications/settings', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      const body = (req.body ?? {}) as {
        admin1Email?: unknown;
        admin1Whatsapp?: unknown;
        admin2Email?: unknown;
        admin2Whatsapp?: unknown;
      };

      const admin1Email =
        typeof body.admin1Email === 'string' ? body.admin1Email.trim().slice(0, 160) : '';
      const admin1Whatsapp =
        typeof body.admin1Whatsapp === 'string'
          ? body.admin1Whatsapp.trim().slice(0, 32)
          : '';
      const admin2Email =
        typeof body.admin2Email === 'string' ? body.admin2Email.trim().slice(0, 160) : '';
      const admin2Whatsapp =
        typeof body.admin2Whatsapp === 'string'
          ? body.admin2Whatsapp.trim().slice(0, 32)
          : '';

      if (admin1Email && !isValidNotificationEmail(admin1Email)) {
        res.status(400).json({ error: 'Informe um e-mail válido para o Administrador 1.' });
        return;
      }
      if (admin2Email && !isValidNotificationEmail(admin2Email)) {
        res.status(400).json({ error: 'Informe um e-mail válido para o Administrador 2.' });
        return;
      }
      if (admin1Whatsapp && !normalizeWhatsAppDigits(admin1Whatsapp)) {
        res.status(400).json({
          error: 'Informe um WhatsApp válido com DDD para o Administrador 1 (ex.: (51) 99999-9999).',
        });
        return;
      }
      if (admin2Whatsapp && !normalizeWhatsAppDigits(admin2Whatsapp)) {
        res.status(400).json({
          error: 'Informe um WhatsApp válido com DDD para o Administrador 2 (ex.: (51) 99999-9999).',
        });
        return;
      }

      const nextSettings = {
        admin1Email,
        admin1Whatsapp,
        admin2Email,
        admin2Whatsapp,
        updatedAt: new Date().toISOString(),
        updatedBy: session.displayName,
      };
      await storage.writeAdminNotificationSettings(nextSettings);
      const runtime = await getNotificationRuntimeStatus(storage);

      res.json({
        ok: true,
        settings: nextSettings,
        runtime,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.post('/api/admin/notifications/test', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store');
      const body = (req.body ?? {}) as { targetSlot?: unknown };
      const targetSlot =
        body.targetSlot === 'admin1' || body.targetSlot === 'admin2'
          ? body.targetSlot
          : 'all';

      const settings = await storage.readAdminNotificationSettings();
      const hasAdmin1 = Boolean(settings.admin1Email || settings.admin1Whatsapp);
      const hasAdmin2 = Boolean(settings.admin2Email || settings.admin2Whatsapp);
      const hasTargetContact =
        targetSlot === 'admin1'
          ? hasAdmin1
          : targetSlot === 'admin2'
            ? hasAdmin2
            : hasAdmin1 || hasAdmin2;

      if (!hasTargetContact) {
        res.status(400).json({
          error:
            targetSlot === 'admin1'
              ? 'Preencha e salve pelo menos um e-mail ou WhatsApp do Administrador 1 antes de testar.'
              : targetSlot === 'admin2'
                ? 'Preencha e salve pelo menos um e-mail ou WhatsApp do Administrador 2 antes de testar.'
                : 'Cadastre e salve pelo menos um e-mail ou WhatsApp de administrador antes de testar as notificações.',
        });
        return;
      }

      const dispatch = await dispatchAdminNotification(storage, {
        eventType: 'test',
        targetSlot,
        athleteName: 'Atleta Teste (Verificação Interna)',
        teamName: 'Equipe Teste Royal Cup POA',
        jerseyNumber: 10,
        protocol: 'RC-TESTE-0001',
        createdAtIso: new Date().toISOString(),
        paymentStatusLabel: 'Pendente de conferência',
        adminPanelUrl: resolvePublicAdminPanelUrl(),
        triggeredBy: session.displayName,
      });

      const [logs, runtime] = await Promise.all([
        storage.listAdminNotificationLogs(80),
        getNotificationRuntimeStatus(storage, { forceRefresh: true }),
      ]);
      res.json({
        ok: true,
        transport: dispatch.transport,
        results: dispatch.results,
        edgeError: dispatch.edgeError,
        runtime,
        logs,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.get('/api/admin/notifications/logs', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store');
      const [logs, playedAthletes] = await Promise.all([
        storage.listAdminNotificationLogs(80),
        storage.readPlayedAthletesState(),
      ]);
      res.json({ ok: true, logs, playedAthletes });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.get('/api/admin/notifications/overview', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store, private');
      const [settings, runtime, championships, allRegs, rawLogs] =
        await Promise.all([
          storage.readAdminNotificationSettings(),
          getNotificationRuntimeStatus(storage, { forceRefresh: true }),
          storage.listChampionships(),
          storage.listRegistrations({ includeArchived: true }),
          storage.listAdminNotificationLogs(300),
        ]);

      const activeChampionship =
        championships.find((e) => e.status === 'active') ||
        championships[0] || {
          id: 'ed_initial',
          name: 'Royal Cup POA — Edição 1',
          editionNumber: 1,
          status: 'active' as const,
          nextAdminSlot: 'admin1' as const,
          assignmentSequence: 0,
          startedAt: new Date().toISOString(),
          endedAt: null,
          endedBy: null,
        };

      const editionById = new Map(championships.map((e) => [e.id, e]));
      const regById = new Map(allRegs.map((r) => [r.id, r]));

      // Enrich logs with athleteName and championshipName without mutating historical DB records
      const enrichedLogs = rawLogs.map((log) => {
        const reg = log.registrationId ? regById.get(log.registrationId) : undefined;
        const champId = log.championshipId || reg?.championshipId || null;
        const champName =
          log.championshipName ||
          (champId ? editionById.get(champId)?.name : null) ||
          (log.eventType === 'test' ? activeChampionship.name : null);
        const athleteName =
          log.athleteName ||
          reg?.fullName ||
          (log.eventType === 'test' ? 'Teste administrativo' : null);
        return {
          ...log,
          championshipId: champId,
          championshipName: champName,
          athleteName,
        };
      });

      // Compute latest email/whatsapp delivery status per registration for its assigned admin
      type ChannelSummary = {
        status: 'sent' | 'pending' | 'failed' | 'unconfigured';
        error?: string | null;
        at?: string | null;
        eventType?: string | null;
      };
      const emailStatusByReg = new Map<string, ChannelSummary>();
      const waStatusByReg = new Map<string, ChannelSummary>();

      for (const log of enrichedLogs) {
        if (!log.registrationId || log.eventType === 'test') continue;
        const targetMap =
          log.channel === 'email' ? emailStatusByReg : waStatusByReg;
        if (!targetMap.has(log.registrationId)) {
          targetMap.set(log.registrationId, {
            status: log.status,
            error: log.errorMessage ?? null,
            at: log.sentAt || log.createdAt,
            eventType: log.eventType,
          });
        }
      }

      const enrichRegistration = (reg: ServerAthleteRegistration) => {
        const safe = sanitizeRegistrationForAdmin(reg);
        const champId = reg.championshipId || activeChampionship.id;
        const champName =
          editionById.get(champId)?.name || activeChampionship.name;
        const slot = reg.assignedAdminSlot || 'admin1';
        const adminEmailConfigured =
          slot === 'admin2'
            ? Boolean(settings.admin2Email.trim())
            : Boolean(settings.admin1Email.trim());
        const adminWaConfigured =
          slot === 'admin2'
            ? Boolean(settings.admin2Whatsapp.trim())
            : Boolean(settings.admin1Whatsapp.trim());

        const emailInfo = emailStatusByReg.get(reg.id) ?? {
          status: adminEmailConfigured ? ('pending' as const) : ('unconfigured' as const),
          error: adminEmailConfigured
            ? null
            : 'E-mail do administrador responsável não configurado.',
          at: null,
          eventType: null,
        };
        const waInfo = waStatusByReg.get(reg.id) ?? {
          status: adminWaConfigured ? ('pending' as const) : ('unconfigured' as const),
          error: adminWaConfigured
            ? null
            : 'WhatsApp do administrador responsável não configurado.',
          at: null,
          eventType: null,
        };

        return {
          ...safe,
          championshipId: champId,
          championshipName: champName,
          assignedAdminSlot: slot,
          participatedInGames: Boolean(reg.participatedInGames),
          emailNotificationStatus: emailInfo.status,
          emailNotificationError: emailInfo.error ?? null,
          emailNotificationAt: emailInfo.at ?? null,
          whatsappNotificationStatus: waInfo.status,
          whatsappNotificationError: waInfo.error ?? null,
          whatsappNotificationAt: waInfo.at ?? null,
        };
      };

      const allEnriched = allRegs.map(enrichRegistration);
      const activeEnriched = allEnriched.filter(
        (r) => r.championshipId === activeChampionship.id,
      );

      const championshipsWithStats = championships.map((ed) => {
        const edRegs = allEnriched.filter((r) => r.championshipId === ed.id);
        return {
          ...ed,
          stats: {
            totalRegistrations: edRegs.length,
            confirmedPayments: edRegs.filter((r) => r.paymentStatus === 'paid').length,
            participantsCount: edRegs.filter((r) => r.participatedInGames).length,
            manoelaCount: edRegs.filter((r) => r.assignedAdminSlot === 'admin1').length,
            arthurCount: edRegs.filter((r) => r.assignedAdminSlot === 'admin2').length,
          },
        };
      });

      res.json({
        ok: true,
        settings,
        runtime,
        activeChampionship:
          championshipsWithStats.find((e) => e.id === activeChampionship.id) ??
          {
            ...activeChampionship,
            stats: {
              totalRegistrations: activeEnriched.length,
              confirmedPayments: activeEnriched.filter(
                (r) => r.paymentStatus === 'paid',
              ).length,
              participantsCount: activeEnriched.filter(
                (r) => r.participatedInGames,
              ).length,
              manoelaCount: activeEnriched.filter(
                (r) => r.assignedAdminSlot === 'admin1',
              ).length,
              arthurCount: activeEnriched.filter(
                (r) => r.assignedAdminSlot === 'admin2',
              ).length,
            },
          },
        championships: championshipsWithStats,
        activeRegistrations: activeEnriched,
        allRegistrations: allEnriched,
        logs: enrichedLogs,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Reenvio exclusivo ao administrador responsavel (NUNCA transfere o atleta para o outro administrador)
  app.post('/api/admin/notifications/retry', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store, private');
      const body = (req.body ?? {}) as {
        registrationId?: unknown;
        eventType?: unknown;
        channel?: unknown;
      };
      const registrationId =
        typeof body.registrationId === 'string' ? body.registrationId.trim() : '';
      if (!registrationId) {
        res.status(400).json({ error: 'Informe a inscrição para reenviar a notificação.' });
        return;
      }

      const reg = await storage.findRegistrationById(registrationId);
      if (!reg) {
        res.status(404).json({ error: 'Inscrição não encontrada.' });
        return;
      }

      const eventType =
        body.eventType === 'receipt_attached' ||
        body.eventType === 'payment_updated' ||
        body.eventType === 'registration_confirmed'
          ? body.eventType
          : 'registration_created';

      const channelFilter =
        body.channel === 'email' || body.channel === 'whatsapp'
          ? body.channel
          : undefined;

      const editions = await storage.listChampionships().catch(() => []);
      const editionName =
        editions.find((e) => e.id === reg.championshipId)?.name || undefined;

      const responsibleSlot = reg.assignedAdminSlot || 'admin1';
      const paymentStatusLabel =
        reg.paymentStatus === 'paid'
          ? 'Pagamento confirmado'
          : reg.paymentStatus === 'not_found'
            ? 'Pagamento não localizado'
            : reg.hasReceipt
              ? 'Comprovante anexado · Pendente de conferência'
              : 'Pendente de conferência';

      const dispatch = await dispatchAdminNotification(storage, {
        eventType,
        targetSlot: responsibleSlot,
        channelFilter,
        registrationId: reg.id,
        championshipId: reg.championshipId,
        championshipName: editionName,
        athleteName: reg.fullName,
        teamName: reg.teamName,
        jerseyNumber: reg.jerseyNumber,
        protocol: reg.paymentRef,
        createdAtIso: reg.createdAt,
        paymentStatusLabel,
        adminPanelUrl: resolvePublicAdminPanelUrl(),
        triggeredBy: session.displayName,
      });

      res.json({
        ok: true,
        assignedAdminSlot: responsibleSlot,
        transport: dispatch.transport,
        results: dispatch.results,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Confirmacao explicita de participacao real nos jogos (nao inferida por inscricao ou pagamento)
  app.put('/api/admin/registrations/:id/participation', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    const id = req.params.id;
    const body = (req.body ?? {}) as { participated?: unknown };
    if (typeof body.participated !== 'boolean') {
      res.status(400).json({ error: 'Informe o status de participação válido.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store, private');
      const current = await storage.findRegistrationById(id);
      if (!current) {
        res.status(404).json({ error: 'Inscrição não encontrada.' });
        return;
      }
      if (body.participated && current.status === 'declined') {
        res.status(409).json({
          error: 'Não é possível confirmar participação de uma inscrição recusada.',
        });
        return;
      }

      const now = new Date().toISOString();
      const updated: ServerAthleteRegistration = {
        ...current,
        participatedInGames: body.participated,
        participatedConfirmedAt: body.participated ? now : undefined,
        participatedConfirmedBy: body.participated
          ? session.displayName
          : undefined,
      };
      await storage.updateRegistration(updated);
      res.json({
        ok: true,
        registration: sanitizeRegistrationForAdmin(updated),
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Listagem de edicoes do campeonato (ativa + arquivadas)
  app.get('/api/admin/championships', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store, private');
      const [championships, allRegs] = await Promise.all([
        storage.listChampionships(),
        storage.listRegistrations({ includeArchived: true }),
      ]);
      const items = championships.map((ed) => {
        const edRegs = allRegs.filter((r) => r.championshipId === ed.id);
        return {
          ...ed,
          stats: {
            totalRegistrations: edRegs.length,
            confirmedPayments: edRegs.filter((r) => r.paymentStatus === 'paid').length,
            participantsCount: edRegs.filter((r) => Boolean(r.participatedInGames)).length,
            manoelaCount: edRegs.filter((r) => (r.assignedAdminSlot || 'admin1') === 'admin1').length,
            arthurCount: edRegs.filter((r) => r.assignedAdminSlot === 'admin2').length,
          },
        };
      });
      res.json({ ok: true, championships: items });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  // Encerramento seguro da edicao atual + arquivamento nao destrutivo + inicio de nova edicao (reinicia Round Robin em Manoela)
  app.post('/api/admin/championships/archive-and-start', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store, private');
      const body = (req.body ?? {}) as {
        confirmed?: unknown;
        newEditionName?: unknown;
      };
      if (body.confirmed !== true) {
        res.status(400).json({
          error: 'Confirmação explícita obrigatória para encerrar a edição atual e iniciar um novo campeonato.',
        });
        return;
      }

      const newEditionName =
        typeof body.newEditionName === 'string'
          ? body.newEditionName.trim().slice(0, 120)
          : '';

      const activeRegs = await storage.listRegistrations();
      const summary = {
        totalRegistrations: activeRegs.length,
        confirmedPayments: activeRegs.filter((r) => r.paymentStatus === 'paid').length,
        participantsCount: activeRegs.filter((r) => Boolean(r.participatedInGames)).length,
        manoelaCount: activeRegs.filter((r) => (r.assignedAdminSlot || 'admin1') === 'admin1').length,
        arthurCount: activeRegs.filter((r) => r.assignedAdminSlot === 'admin2').length,
        archivedAt: new Date().toISOString(),
        archivedBy: session.displayName,
      };

      const result = await storage.archiveAndStartNewChampionship({
        newName: newEditionName || undefined,
        actor: session.displayName,
        summary,
      });

      res.json({
        ok: true,
        archivedEdition: result.archivedEdition,
        newEdition: result.newEdition,
        summary,
      });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.get('/api/admin/notifications/played-athletes', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store');
      const playedAthletes = await storage.readPlayedAthletesState();
      res.json({ ok: true, playedAthletes });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.put('/api/admin/notifications/played-athletes', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store');
      const body = (req.body ?? {}) as { athleteIds?: unknown };
      if (!Array.isArray(body.athleteIds)) {
        res.status(400).json({ error: 'Lista de atletas inválida.' });
        return;
      }
      const cleanedIds = Array.from(
        new Set(
          body.athleteIds
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter((item) => item.length > 0 && item.length <= 120),
        ),
      ).slice(0, 500);

      const current = await storage.readPlayedAthletesState();
      const nextState = {
        athleteIds: cleanedIds,
        updatedAt: new Date().toISOString(),
        updatedBy: session.displayName,
        lastResetAt: current.lastResetAt,
        lastResetBy: current.lastResetBy,
      };
      await storage.writePlayedAthletesState(nextState);
      res.json({ ok: true, playedAthletes: nextState });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.post('/api/admin/notifications/played-athletes/reset', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store');
      const now = new Date().toISOString();
      const nextState = {
        athleteIds: [],
        updatedAt: now,
        updatedBy: session.displayName,
        lastResetAt: now,
        lastResetBy: session.displayName,
      };
      await storage.writePlayedAthletesState(nextState);
      res.json({ ok: true, playedAthletes: nextState });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  app.delete('/api/admin/registrations/:id', async (req: Request, res: Response) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }
    const id = req.params.id;
    try {
      await storage.deleteRegistrationById(id);
      res.json({ ok: true });
    } catch (err) {
      handleStorageError(err, res);
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const backendOnly = process.env.BACKEND_ONLY === 'true';
    const distDir = path.resolve(ROOT_DIR, 'dist');
    const hasBuiltFrontend =
      !backendOnly && fs.existsSync(path.join(distDir, 'index.html'));
    if (hasBuiltFrontend) {
      app.use(
        '/assets',
        express.static(path.join(distDir, 'assets'), {
          maxAge: '1y',
          immutable: true,
        }),
      );
      app.use(
        express.static(distDir, {
          setHeaders(res, filePath) {
            if (filePath.endsWith('.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        }),
      );
      app.get('*', (_req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      // Backend-only deployment mode on Render (frontend hosted separately on GitHub Pages)
      app.get('/', (_req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: true,
          service: 'royal-cup-poa-api',
          frontend: 'https://royalcupoa.com.br',
          ping: '/api/ping',
          health: '/api/health',
        });
      });
      app.use((_req: Request, res: Response) => {
        res.status(404).json({ error: 'Rota não encontrada.' });
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Royal Cup POA server listening on port ${PORT} (storage: ${storage.getStorageMode()})`,
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
