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
  awaiting_payment: 'Pendente',
  under_review: 'Aguardando conferência',
  paid: 'Pagamento confirmado',
};
