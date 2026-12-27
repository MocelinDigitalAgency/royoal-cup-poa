import type { PaymentStatus, QrSvgData } from '../types';
import rawPublicPixConfig from '../config/publicPixConfig.json';

export const DEFAULT_REGISTRATION_FEE_CENTS = 4000;

export interface StaticPublicPixConfig {
  feeCents: number;
  cnpjKey: string;
  cnpjFormatted: string;
  merchantName: string;
  merchantCity: string;
  bankName: string;
  txId: string;
  pixMode: 'static';
  pixPayload: string;
  qrSvg: QrSvgData;
}

export function computeCrc16Ccitt(payload: string): string {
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

export function validatePixBrCode(payload: string): boolean {
  if (!payload || payload.length < 30 || !payload.startsWith('000201')) {
    return false;
  }

  let index = 0;
  let hasPixGui = false;
  let hasBrlCurrency = false;
  let hasCountryBr = false;
  let crcField = '';

  while (index < payload.length) {
    if (index + 4 > payload.length) return false;
    const id = payload.slice(index, index + 2);
    const lenStr = payload.slice(index + 2, index + 4);
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(lenStr)) return false;
    const len = Number(lenStr);
    const valueStart = index + 4;
    const valueEnd = valueStart + len;
    if (valueEnd > payload.length) return false;
    const value = payload.slice(valueStart, valueEnd);

    if (id === '26' && value.toLowerCase().includes('br.gov.bcb.pix')) {
      hasPixGui = true;
    } else if (id === '53' && value === '986') {
      hasBrlCurrency = true;
    } else if (id === '58' && value === 'BR') {
      hasCountryBr = true;
    } else if (id === '63') {
      if (len !== 4 || valueEnd !== payload.length) return false;
      crcField = value.toUpperCase();
    }

    index = valueEnd;
  }

  if (!hasPixGui || !hasBrlCurrency || !hasCountryBr || !crcField) {
    return false;
  }

  const withoutCrc = payload.slice(0, -4);
  return computeCrc16Ccitt(withoutCrc) === crcField;
}

export const PUBLIC_PIX_DEFAULTS: StaticPublicPixConfig = {
  feeCents:
    typeof rawPublicPixConfig.feeCents === 'number'
      ? rawPublicPixConfig.feeCents
      : DEFAULT_REGISTRATION_FEE_CENTS,
  cnpjKey: rawPublicPixConfig.cnpjKey,
  cnpjFormatted: rawPublicPixConfig.cnpjFormatted,
  merchantName: rawPublicPixConfig.merchantName,
  merchantCity: rawPublicPixConfig.merchantCity,
  bankName: rawPublicPixConfig.bankName,
  txId: rawPublicPixConfig.txId,
  pixMode: 'static',
  pixPayload: rawPublicPixConfig.pixPayload,
  qrSvg: rawPublicPixConfig.qrSvg,
};

export function formatBRL(cents: number): string {
  const safe = Number.isFinite(cents) && cents >= 0 ? cents : DEFAULT_REGISTRATION_FEE_CENTS;
  return (safe / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

export function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

export function formatCnpj(value: string): string {
  const digits = onlyDigits(value).slice(0, 14);
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  if (digits.length <= 8) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5)}`;
  }
  if (digits.length <= 12) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

export function isValidCnpj(value: string): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const calcDigit = (slice: string, weights: number[]): number => {
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) {
      sum += Number(slice[i]) * weights[i];
    }
    const mod = sum % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const d1 = calcDigit(digits.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (d1 !== Number(digits[12])) return false;

  const d2 = calcDigit(digits.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d2 === Number(digits[13]);
}

export function formatCpf(value: string): string {
  const digits = onlyDigits(value).slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

export function isValidCpf(value: string): boolean {
  const digits = onlyDigits(value);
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
}

export function isValidPixKeyValue(raw: string): boolean {
  const value = raw.trim();
  if (value.length < 6 || value.length > 80) return false;

  // 1) E-mail Pix key
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
    return true;
  }

  // 2) Random Pix key (EVP UUID)
  if (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    return true;
  }

  // Reject free-text containing letters if it didn't match email or UUID
  if (/[a-zA-ZÀ-ÿ]/.test(value)) {
    return false;
  }

  const digits = onlyDigits(value);
  // Reject repeated digits like 00000000000
  if (/^(\d)\1+$/.test(digits)) return false;

  // 3) CNPJ (14 digits) — check digit verified
  if (digits.length === 14 && isValidCnpj(digits)) {
    return true;
  }

  // 4) CPF (11 digits) or Brazilian phone (+55 + 10-11 digits or 10-11 digits)
  if (digits.length === 11 || digits.length === 10) {
    return true;
  }
  if (
    (digits.length === 12 || digits.length === 13) &&
    digits.startsWith('55')
  ) {
    return true;
  }

  return false;
}

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  awaiting_payment: 'PENDENTE DE PAGAMENTO',
  under_review: 'PENDENTE DE CONFERÊNCIA',
  paid: 'PAGAMENTO LOCALIZADO',
  not_found: 'PAGAMENTO NÃO LOCALIZADO',
};

export function normalizeBrazilWhatsAppDigits(rawPhone: string): string {
  const digits = onlyDigits(rawPhone);
  if (!digits) return '';
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    return digits;
  }
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  if (digits.length >= 12 && digits.length <= 15) {
    return digits;
  }
  return '';
}

export function buildWhatsAppUrl(rawPhone: string, message: string): string {
  const digits = normalizeBrazilWhatsAppDigits(rawPhone);
  if (!digits) return '';
  const cleanMessage = message.trim();
  const query = cleanMessage ? `?text=${encodeURIComponent(cleanMessage)}` : '';
  return `https://wa.me/${digits}${query}`;
}

export function buildPrivateTrackingUrl(
  registrationId: string,
  paymentToken: string,
): string {
  if (!registrationId || !paymentToken || typeof window === 'undefined') {
    return '';
  }
  const params = new URLSearchParams({
    inscricao: registrationId,
    chave: paymentToken,
  });
  return `${window.location.origin}/#pagamento?${params.toString()}`;
}

export function buildPrivateConfirmationUrl(
  registrationId: string,
  paymentToken: string,
): string {
  if (!registrationId || !paymentToken || typeof window === 'undefined') {
    return '';
  }
  const params = new URLSearchParams({
    inscricao: registrationId,
    chave: paymentToken,
  });
  return `${window.location.origin}/#confirmacao?${params.toString()}`;
}

export interface ParsedRoyalCupRoute {
  view: 'home' | 'payment' | 'confirmation';
  id: string;
  token: string;
  ref: string;
  hasPrivateCredentials: boolean;
}

function safeDecodeQuerySource(raw: string): string {
  if (!raw) return '';
  let value = raw.replace(/&amp;/gi, '&');
  if (/%3F|%26|%3D/i.test(value)) {
    try {
      value = decodeURIComponent(value);
    } catch {
      // Keep original string if percent-encoding is malformed
    }
  }
  return value;
}

export function parseRoyalCupRoute(
  loc?: Pick<Location, 'pathname' | 'search' | 'hash'>,
): ParsedRoyalCupRoute {
  const target =
    loc ?? (typeof window !== 'undefined' ? window.location : null);
  if (!target) {
    return {
      view: 'home',
      id: '',
      token: '',
      ref: '',
      hasPrivateCredentials: false,
    };
  }

  const normalizedPath = (target.pathname || '/')
    .replace(/\/+$/, '')
    .toLowerCase();

  const decodedHash = safeDecodeQuerySource(target.hash || '');
  const hashWithoutPrefix = decodedHash.replace(/^#/, '');
  const hashQuestionIdx = hashWithoutPrefix.indexOf('?');
  const rawHashRoute =
    hashQuestionIdx !== -1
      ? hashWithoutPrefix.slice(0, hashQuestionIdx)
      : hashWithoutPrefix;
  const normalizedHashRoute = rawHashRoute
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .toLowerCase();

  const searchParams = new URLSearchParams(
    safeDecodeQuerySource((target.search || '').replace(/^\?/, '')),
  );
  const hashParams =
    hashQuestionIdx !== -1
      ? new URLSearchParams(hashWithoutPrefix.slice(hashQuestionIdx + 1))
      : new URLSearchParams();

  const getParam = (keys: string[]): string => {
    for (const key of keys) {
      const fromHash = hashParams.get(key)?.trim();
      if (fromHash) return fromHash;
      const fromSearch = searchParams.get(key)?.trim();
      if (fromSearch) return fromSearch;
    }
    return '';
  };

  const id = getParam(['inscricao', 'id']);
  const token = getParam(['chave', 'token']);
  const ref = getParam(['ref']);
  const hasPrivateCredentials = Boolean(id && token);

  const isConfirmationRoute =
    normalizedPath === '/confirmacao' ||
    normalizedHashRoute === 'confirmacao';
  const isPaymentRoute =
    normalizedPath === '/pagamento' ||
    normalizedPath === '/acompanhar' ||
    normalizedHashRoute === 'pagamento' ||
    normalizedHashRoute === 'acompanhar';

  let view: ParsedRoyalCupRoute['view'] = 'home';
  if (isConfirmationRoute) {
    view = 'confirmation';
  } else if (isPaymentRoute || hasPrivateCredentials) {
    view = 'payment';
  }

  return {
    view,
    id,
    token,
    ref,
    hasPrivateCredentials,
  };
}
