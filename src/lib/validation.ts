import type { AthleteRegistration } from '../types';

export const VALID_BRAZILIAN_DDDS = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19,
  21, 22, 24, 27, 28,
  31, 32, 33, 34, 35, 37, 38,
  41, 42, 43, 44, 45, 46,
  47, 48, 49,
  51, 53, 54, 55,
  61, 62, 63, 64, 65, 66, 67, 68, 69,
  71, 73, 74, 75, 77, 79,
  81, 82, 83, 84, 85, 86, 87, 88, 89,
  91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

export function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

export function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

export function formatPhoneBR(value: string): string {
  const digits = onlyDigits(value).slice(0, 11);
  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

export function isValidMobilePhoneBR(value: string): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 11) return false;
  const ddd = Number(digits.slice(0, 2));
  if (!VALID_BRAZILIAN_DDDS.has(ddd)) return false;
  if (digits[2] !== '9') return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  return true;
}

export function getTeamInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.length === 0) return 'RC';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function isSafeHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafePdfUrlOrData(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:application/pdf;base64,')) return true;
  return isSafeHttpUrl(trimmed);
}

export function isSafeTeamImageSrc(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) {
    return true;
  }
  return isSafeHttpUrl(trimmed);
}

export interface RegistrationFormInput {
  fullName: string;
  age: string;
  phone: string;
  jerseyNumber: string;
  teamName: string;
  acceptedRegulation: boolean;
  acceptedPrivacy: boolean;
}

export interface RegistrationValidationResult {
  valid: boolean;
  errors: Partial<Record<keyof RegistrationFormInput | 'general', string>>;
}

export function validateAthleteRegistration(
  input: RegistrationFormInput,
  existing: AthleteRegistration[],
  ignoreId?: string,
): RegistrationValidationResult {
  const errors: RegistrationValidationResult['errors'] = {};
  const trimmedName = input.fullName.trim();
  const normName = normalizeText(trimmedName);
  const nameWords = trimmedName.split(/\s+/).filter(Boolean);

  if (!trimmedName || nameWords.length < 2 || trimmedName.length < 5) {
    errors.fullName = 'Informe seu nome completo (nome e sobrenome).';
  } else if (trimmedName.length > 100) {
    errors.fullName = 'O nome deve ter no máximo 100 caracteres.';
  }

  const ageNum = Number(input.age);
  if (!input.age.trim() || !Number.isInteger(ageNum)) {
    errors.age = 'Informe sua idade em anos completos.';
  } else if (ageNum < 18) {
    errors.age = 'A participação na Royal Cup POA é permitida apenas para maiores de 18 anos.';
  } else if (ageNum > 90) {
    errors.age = 'Informe uma idade válida.';
  }

  const phoneDigits = onlyDigits(input.phone);
  if (!input.phone.trim()) {
    errors.phone = 'Informe seu número de celular com DDD.';
  } else if (!isValidMobilePhoneBR(phoneDigits)) {
    errors.phone = 'Digite um celular válido com DDD no formato (51) 99999-9999.';
  }

  const jerseyNum = Number(input.jerseyNumber);
  if (input.jerseyNumber.trim() === '' || !Number.isInteger(jerseyNum)) {
    errors.jerseyNumber = 'Informe o número da camiseta (0 a 99).';
  } else if (jerseyNum < 0 || jerseyNum > 99) {
    errors.jerseyNumber = 'O número da camiseta deve estar entre 0 e 99.';
  }

  const trimmedTeam = input.teamName.trim();
  const normTeam = normalizeText(trimmedTeam);
  if (!trimmedTeam || trimmedTeam.length < 2) {
    errors.teamName = 'Informe o nome da equipe que você irá representar.';
  } else if (trimmedTeam.length > 60) {
    errors.teamName = 'O nome da equipe deve ter no máximo 60 caracteres.';
  }

  if (!input.acceptedRegulation) {
    errors.acceptedRegulation = 'É obrigatório aceitar o regulamento oficial da competição.';
  }

  if (!input.acceptedPrivacy) {
    errors.acceptedPrivacy = 'É obrigatório aceitar a política de privacidade (LGPD).';
  }

  // Active registrations (declined entries free up their slot and jersey number)
  const activeRegistrations = existing.filter(
    (item) => item.id !== ignoreId && item.status !== 'declined',
  );

  if (!errors.phone) {
    const duplicatePhone = activeRegistrations.find(
      (item) => onlyDigits(item.phone) === phoneDigits,
    );
    if (duplicatePhone) {
      errors.general =
        'Já existe uma inscrição ativa vinculada a este número de celular.';
    }
  }

  if (!errors.general && !errors.fullName && !errors.teamName) {
    const duplicateAthlete = activeRegistrations.find(
      (item) =>
        normalizeText(item.fullName) === normName &&
        normalizeText(item.teamName) === normTeam,
    );
    if (duplicateAthlete) {
      errors.general =
        'Este atleta já possui uma inscrição ativa nesta equipe.';
    }
  }

  if (!errors.jerseyNumber && !errors.teamName) {
    const duplicateJersey = activeRegistrations.find(
      (item) =>
        normalizeText(item.teamName) === normTeam &&
        item.jerseyNumber === jerseyNum,
    );
    if (duplicateJersey) {
      errors.jerseyNumber = `O número ${jerseyNum} já está reservado por outro atleta na equipe "${trimmedTeam}". Escolha outro número.`;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function sanitizeCsvCell(value: string | number | boolean): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  // Guard against CSV formula injection in spreadsheet software
  const guarded = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function exportRegistrationsCsv(registrations: AthleteRegistration[]): void {
  const headers = [
    'ID',
    'Nome Completo',
    'Idade',
    'Celular',
    'Equipe',
    'Numero Camiseta',
    'Status',
    'Gols',
    'Aceite Regulamento',
    'Aceite LGPD',
    'Data Inscricao',
  ];

  const statusMap: Record<AthleteRegistration['status'], string> = {
    pending: 'Em análise',
    approved: 'Aprovada',
    declined: 'Recusada',
  };

  const rows = registrations.map((item) =>
    [
      item.id,
      item.fullName,
      item.age,
      formatPhoneBR(item.phone),
      item.teamName,
      item.jerseyNumber,
      statusMap[item.status],
      item.goals,
      item.acceptedRegulation ? 'Sim' : 'Não',
      item.acceptedPrivacy ? 'Sim' : 'Não',
      new Date(item.createdAt).toLocaleString('pt-BR'),
    ]
      .map(sanitizeCsvCell)
      .join(';'),
  );

  const csvContent = `\uFEFF${headers.map(sanitizeCsvCell).join(';')}\n${rows.join('\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `royal-cup-poa-inscricoes-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
