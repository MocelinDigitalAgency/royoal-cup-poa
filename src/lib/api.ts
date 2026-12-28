import type { PublicPaymentConfig } from '../types';

const rawBase =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env?.VITE_API_BASE_URL === 'string'
    ? import.meta.env.VITE_API_BASE_URL.trim()
    : '';

const PAYMENT_CONFIG_CACHE_KEY = 'royal_cup_poa_payment_cfg_v1';

function normalizeApiBase(value: string): string {
  if (!value) return '';
  try {
    const parsed = new URL(value);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) return '';
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export const API_BASE_URL = normalizeApiBase(rawBase);

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}

let warmupDispatched = false;

/**
 * Sends a single non-blocking lightweight wake-up ping to the Render API
 * so the backend is already warm before the visitor interacts with forms.
 */
export function warmUpBackend(): void {
  if (warmupDispatched || typeof window === 'undefined') return;
  warmupDispatched = true;
  try {
    void fetch(apiUrl('/api/ping'), {
      method: 'GET',
      cache: 'no-store',
      keepalive: true,
    }).catch(() => {
      // Silent background warm-up — never blocks or interrupts the UI
    });
  } catch {
    // Ignore environment fetch errors
  }
}

export function loadCachedPaymentConfig(): PublicPaymentConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PAYMENT_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PublicPaymentConfig>;
    if (typeof parsed.feeCents !== 'number' || !parsed.pixPayload) {
      return null;
    }
    return parsed as PublicPaymentConfig;
  } catch {
    return null;
  }
}

export function saveCachedPaymentConfig(config: PublicPaymentConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PAYMENT_CONFIG_CACHE_KEY,
      JSON.stringify(config),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export interface ApiJsonResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  isTransient: boolean;
  cancelled: boolean;
}

export interface FetchApiJsonOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  retryDelaysMs?: number[];
  timeoutMs?: number;
  /**
   * When true, only retries if the server clearly returned a pre-app
   * gateway wake-up status (502/503/504 or HTML splash), never retrying
   * after a network timeout on non-idempotent POST writes.
   */
  retryGatewayOnly?: boolean;
  isCancelled?: () => boolean;
}

function isGatewayWakeupStatus(status: number): boolean {
  return (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (status >= 520 && status <= 524)
  );
}

function looksLikeHtmlInterstitial(rawText: string): boolean {
  const head = rawText.trimStart().slice(0, 80).toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html');
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Fetches JSON from the Royal Cup POA API with transparent retry/backoff
 * when Render's free tier is waking up from inactivity.
 */
export async function fetchApiJson<T>(
  path: string,
  options: FetchApiJsonOptions = {},
): Promise<ApiJsonResult<T>> {
  const {
    method = 'GET',
    headers,
    body,
    retryDelaysMs = [1500, 2500, 4000, 5000, 6000],
    timeoutMs = 12000,
    retryGatewayOnly = false,
    isCancelled,
  } = options;

  const endpoint = apiUrl(path);

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    if (isCancelled?.()) {
      return {
        ok: false,
        status: 0,
        data: null,
        isTransient: false,
        cancelled: true,
      };
    }

    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId =
      controller && timeoutMs > 0
        ? window.setTimeout(() => controller.abort(), timeoutMs)
        : null;

    try {
      const response = await fetch(endpoint, {
        method,
        headers,
        body,
        cache: 'no-store',
        signal: controller?.signal,
      });
      if (timeoutId !== null) window.clearTimeout(timeoutId);

      if (isCancelled?.()) {
        return {
          ok: false,
          status: response.status,
          data: null,
          isTransient: false,
          cancelled: true,
        };
      }

      const rawText = await response.text();
      let parsed: T | null = null;
      let parsedJson = false;
      try {
        if (rawText) {
          parsed = JSON.parse(rawText) as T;
          parsedJson = true;
        }
      } catch {
        parsedJson = false;
      }

      if (response.ok && parsedJson && parsed !== null) {
        return {
          ok: true,
          status: response.status,
          data: parsed,
          isTransient: false,
          cancelled: false,
        };
      }

      const isGatewayWakeup =
        isGatewayWakeupStatus(response.status) ||
        (!parsedJson && looksLikeHtmlInterstitial(rawText));
      const isTransient =
        isGatewayWakeup || response.status >= 500 || !parsedJson;

      const canRetry = retryGatewayOnly ? isGatewayWakeup : isTransient;
      if (canRetry && attempt < retryDelaysMs.length) {
        await sleepMs(retryDelaysMs[attempt]);
        continue;
      }

      return {
        ok: false,
        status: response.status,
        data: parsedJson ? parsed : null,
        isTransient,
        cancelled: false,
      };
    } catch {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (isCancelled?.()) {
        return {
          ok: false,
          status: 0,
          data: null,
          isTransient: false,
          cancelled: true,
        };
      }
      if (!retryGatewayOnly && attempt < retryDelaysMs.length) {
        await sleepMs(retryDelaysMs[attempt]);
        continue;
      }
      return {
        ok: false,
        status: 0,
        data: null,
        isTransient: true,
        cancelled: false,
      };
    }
  }

  return {
    ok: false,
    status: 0,
    data: null,
    isTransient: true,
    cancelled: false,
  };
}
