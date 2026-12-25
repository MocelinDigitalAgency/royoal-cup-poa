import type { PaymentStatus } from '../types';

export const DEFAULT_REGISTRATION_FEE_CENTS = 4000;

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
  paid: 'Confirmado',
};
