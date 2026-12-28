import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AthleteRegistration,
  PaymentCheckoutSession,
  PaymentStatus,
  PublicPaymentConfig,
  QrSvgData,
  RegistrationStatus,
  RoyalCupDatabase,
} from './types';
import {
  DEFAULT_OFFICIAL_EMAIL,
  DEFAULT_OFFICIAL_INSTAGRAM,
  DEFAULT_OFFICIAL_WHATSAPP,
  ensureTeamForRegistration,
  loadDatabase,
  saveDatabase,
  sortNotices,
} from './lib/storage';
import {
  fetchApiJson,
  loadCachedPaymentConfig,
  saveCachedPaymentConfig,
  warmUpBackend,
} from './lib/api';
import { parseRoyalCupRoute } from './lib/payment';
import { Header } from './components/Header';
import { HeroSection } from './components/HeroSection';
import { AboutSection } from './components/AboutSection';
import { RegistrationSection } from './components/RegistrationSection';
import { TeamsSection } from './components/TeamsSection';
import {
  ChampionshipCenter,
  type CenterTab,
} from './components/ChampionshipCenter';
import { AwardsSection } from './components/AwardsSection';
import { RegulationSection } from './components/RegulationSection';
import { ContactSection } from './components/ContactSection';
import { Footer } from './components/Footer';
import { PrivacyModal } from './components/PrivacyModal';
import { PaymentPage } from './components/PaymentPage';
import {
  ConfirmationPage,
  type VerifiedConfirmationData,
} from './components/ConfirmationPage';
import { AdminPanel } from './components/AdminPanel';

export default function App() {
  const [db, setDb] = useState<RoyalCupDatabase>(() => loadDatabase());
  const dbRef = useRef(db);
  dbRef.current = db;

  const initialRouteRef = useRef(parseRoyalCupRoute());
  const initialRoute = initialRouteRef.current;

  const [adminOpen, setAdminOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(
    () => initialRoute.view === 'payment',
  );
  const [confirmationOpen, setConfirmationOpen] = useState(
    () => initialRoute.view === 'confirmation',
  );
  const [confirmationLoading, setConfirmationLoading] = useState(
    () => initialRoute.view === 'confirmation',
  );
  const [confirmationError, setConfirmationError] = useState('');
  const [confirmationCanRetry, setConfirmationCanRetry] = useState(false);
  const [confirmationParams, setConfirmationParams] = useState<{
    id: string;
    token?: string;
    ref?: string;
  } | null>(() =>
    initialRoute.view === 'confirmation' &&
    initialRoute.id &&
    (initialRoute.token || initialRoute.ref)
      ? {
          id: initialRoute.id,
          token: initialRoute.token || undefined,
          ref: initialRoute.ref || undefined,
        }
      : null,
  );
  const [confirmationData, setConfirmationData] =
    useState<VerifiedConfirmationData | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PublicPaymentConfig | null>(
    () => loadCachedPaymentConfig(),
  );
  const [paymentSession, setPaymentSession] = useState<PaymentCheckoutSession | null>(null);
  const [privateLinkMode, setPrivateLinkMode] = useState(
    () => initialRoute.view === 'payment' && initialRoute.hasPrivateCredentials,
  );
  const [privateLinkLoading, setPrivateLinkLoading] = useState(
    () => initialRoute.view === 'payment' && initialRoute.hasPrivateCredentials,
  );
  const [privateLinkError, setPrivateLinkError] = useState('');
  const [privateLinkCanRetry, setPrivateLinkCanRetry] = useState(false);
  const [privateLinkParams, setPrivateLinkParams] = useState<{
    id: string;
    token: string;
  } | null>(() =>
    initialRoute.view === 'payment' && initialRoute.hasPrivateCredentials
      ? { id: initialRoute.id, token: initialRoute.token }
      : null,
  );
  const [suppressAutoRedirect, setSuppressAutoRedirect] = useState(false);
  const [centerTab, setCenterTab] = useState<CenterTab>('standings');
  const privateLinkReqIdRef = useRef(0);
  const confirmationReqIdRef = useRef(0);

  // Discreet 5-tap counter on the footer emblem
  const tapCounterRef = useRef<{ count: number; lastTap: number }>({
    count: 0,
    lastTap: 0,
  });

  const openHiddenAdmin = useCallback(() => {
    setAdminOpen(true);
  }, []);

  const handleSecretAdminTrigger = useCallback(() => {
    const now = Date.now();
    const state = tapCounterRef.current;
    if (now - state.lastTap > 1800) {
      state.count = 1;
    } else {
      state.count += 1;
    }
    state.lastTap = now;
    if (state.count >= 5) {
      state.count = 0;
      openHiddenAdmin();
    }
  }, [openHiddenAdmin]);

  const loadPaymentConfig = useCallback(async () => {
    const result = await fetchApiJson<PublicPaymentConfig>(
      '/api/payment/config',
      {
        retryDelaysMs: [1500, 3000, 5000, 7000],
        timeoutMs: 12000,
      },
    );
    if (!result.ok || !result.data) return;
    setPaymentConfig(result.data);
    saveCachedPaymentConfig(result.data);
  }, []);

  const loadSiteSettings = useCallback(async () => {
    const result = await fetchApiJson<{
      ok?: boolean;
      settings?: Partial<RoyalCupDatabase['settings']>;
    }>('/api/settings', {
      retryDelaysMs: [1500, 3000, 5000, 7000],
      timeoutMs: 12000,
    });
    if (
      !result.ok ||
      !result.data?.ok ||
      !result.data.settings ||
      Object.keys(result.data.settings).length === 0
    ) {
      return;
    }
    const nextServer = result.data.settings;
    const next: RoyalCupDatabase = {
      ...dbRef.current,
      settings: {
        ...dbRef.current.settings,
        ...nextServer,
        whatsappNumber:
          nextServer.whatsappNumber?.trim() ||
          dbRef.current.settings.whatsappNumber?.trim() ||
          DEFAULT_OFFICIAL_WHATSAPP,
        instagramHandle:
          nextServer.instagramHandle?.trim() ||
          dbRef.current.settings.instagramHandle?.trim() ||
          DEFAULT_OFFICIAL_INSTAGRAM,
        contactEmail:
          nextServer.contactEmail?.trim() ||
          dbRef.current.settings.contactEmail?.trim() ||
          DEFAULT_OFFICIAL_EMAIL,
        regulationArticles: Array.isArray(nextServer.regulationArticles)
          ? nextServer.regulationArticles
          : dbRef.current.settings.regulationArticles,
      },
    };
    saveDatabase(next);
    dbRef.current = next;
    setDb(next);
  }, []);

  useEffect(() => {
    warmUpBackend();
    void loadPaymentConfig();
    void loadSiteSettings();
  }, [loadPaymentConfig, loadSiteSettings]);

  const loadPrivateAccessSession = useCallback(
    async (regId: string, token: string) => {
      const reqId = ++privateLinkReqIdRef.current;
      setPrivateLinkLoading(true);
      setPrivateLinkError('');
      setPrivateLinkCanRetry(false);
      setPaymentSession((prev) =>
        prev && prev.registrationId === regId ? prev : null,
      );

      const params = new URLSearchParams({ id: regId, token });
      const result = await fetchApiJson<{
        ok?: boolean;
        error?: string;
        payment?: PaymentCheckoutSession;
      }>(`/api/payments/private-access?${params.toString()}`, {
        retryDelaysMs: [1500, 2500, 4000, 5000, 6000, 7000, 8000],
        timeoutMs: 12000,
        isCancelled: () => reqId !== privateLinkReqIdRef.current,
      });

      if (result.cancelled || reqId !== privateLinkReqIdRef.current) return;

      if (result.ok && result.data?.ok && result.data.payment) {
        setPaymentSession(result.data.payment);
        setPrivateLinkError('');
        setPrivateLinkCanRetry(false);
        setPrivateLinkLoading(false);
        return;
      }

      setPaymentSession(null);
      setPrivateLinkCanRetry(result.isTransient);
      setPrivateLinkError(
        result.data?.error ||
          (result.isTransient
            ? 'O servidor oficial está finalizando a inicialização ou temporariamente indisponível. Clique em "Tentar novamente" em alguns segundos.'
            : 'Link privado de acompanhamento inválido ou inscrição não localizada.'),
      );
      setPrivateLinkLoading(false);
    },
    [],
  );

  const loadVerifiedConfirmation = useCallback(
    async (regId: string, creds: { token?: string; ref?: string }) => {
      const reqId = ++confirmationReqIdRef.current;
      setConfirmationLoading(true);
      setConfirmationError('');
      setConfirmationCanRetry(false);
      setConfirmationData(null);

      const params = new URLSearchParams();
      if (creds.token) params.set('token', creds.token);
      else if (creds.ref) params.set('ref', creds.ref);

      const result = await fetchApiJson<{
        ok?: boolean;
        error?: string;
        confirmation?: VerifiedConfirmationData;
      }>(
        `/api/payments/${encodeURIComponent(regId)}/confirmation?${params.toString()}`,
        {
          retryDelaysMs: [1500, 2500, 4000, 5000, 6000, 7000, 8000],
          timeoutMs: 12000,
          isCancelled: () => reqId !== confirmationReqIdRef.current,
        },
      );

      if (result.cancelled || reqId !== confirmationReqIdRef.current) return;

      if (
        !result.ok ||
        !result.data?.ok ||
        !result.data.confirmation ||
        result.data.confirmation.paymentStatus !== 'paid' ||
        result.data.confirmation.registrationStatus !== 'approved'
      ) {
        setConfirmationCanRetry(result.isTransient);
        setConfirmationError(
          result.data?.error ||
            (result.isTransient
              ? 'O servidor oficial está inicializando ou temporariamente indisponível. Clique em "Tentar novamente" em alguns segundos.'
              : 'Esta página de confirmação só é exibida para inscrições efetivamente aprovadas no banco de dados.'),
        );
        setConfirmationData(null);
        setConfirmationLoading(false);
        return;
      }

      setConfirmationCanRetry(false);
      setConfirmationData({
        ...result.data.confirmation,
        paymentToken: creds.token || result.data.confirmation.paymentToken,
      });
      setConfirmationLoading(false);
    },
    [],
  );

  // Keep pathname (/pagamento, /confirmacao) and hash routes synced across tabs, refreshes, and devices
  useEffect(() => {
    const syncLocation = () => {
      const route = parseRoyalCupRoute();
      const { hash } = window.location;

      if (route.view === 'confirmation') {
        privateLinkReqIdRef.current += 1;
        setPaymentOpen(false);
        setPrivateLinkMode(false);
        setPrivateLinkLoading(false);
        setPrivateLinkError('');
        setPrivateLinkCanRetry(false);
        setSuppressAutoRedirect(false);
        setConfirmationOpen(true);
        if (route.id && (route.token || route.ref)) {
          const nextParams = {
            id: route.id,
            token: route.token || undefined,
            ref: route.ref || undefined,
          };
          setConfirmationParams(nextParams);
          void loadVerifiedConfirmation(route.id, {
            token: route.token || undefined,
            ref: route.ref || undefined,
          });
        } else {
          confirmationReqIdRef.current += 1;
          setConfirmationParams(null);
          setConfirmationData(null);
          setConfirmationLoading(false);
          setConfirmationCanRetry(false);
          setConfirmationError(
            'A página de confirmação requer um link válido de inscrição já aprovada pela organização.',
          );
        }
      } else if (route.view === 'payment') {
        confirmationReqIdRef.current += 1;
        setConfirmationOpen(false);
        setPaymentOpen(true);
        if (route.hasPrivateCredentials) {
          setPrivateLinkMode(true);
          setPrivateLinkParams({ id: route.id, token: route.token });
          setSuppressAutoRedirect(false);
          try {
            const canonicalParams = new URLSearchParams({
              inscricao: route.id,
              chave: route.token,
            });
            const canonicalUrl = `/#pagamento?${canonicalParams.toString()}`;
            if (
              window.location.pathname !== '/' ||
              window.location.search !== '' ||
              window.location.hash !== `#pagamento?${canonicalParams.toString()}`
            ) {
              window.history.replaceState(null, '', canonicalUrl);
            }
          } catch {
            // Ignore history API restrictions in sandboxed environments
          }
          void loadPrivateAccessSession(route.id, route.token);
        } else {
          privateLinkReqIdRef.current += 1;
          setPrivateLinkMode(false);
          setPrivateLinkLoading(false);
          setPrivateLinkError('');
          setPrivateLinkCanRetry(false);
          setPrivateLinkParams(null);
        }
      } else {
        privateLinkReqIdRef.current += 1;
        confirmationReqIdRef.current += 1;
        setPaymentOpen(false);
        setConfirmationOpen(false);
        setPrivateLinkMode(false);
        setPrivateLinkLoading(false);
        setPrivateLinkError('');
        setPrivateLinkCanRetry(false);
        setPrivateLinkParams(null);
        setSuppressAutoRedirect(false);
      }

      if (hash === '#jogos') {
        setCenterTab('schedule');
      } else if (hash === '#classificacao') {
        setCenterTab('standings');
      } else if (hash === '#/organizacao' || hash === '#organizacao') {
        setAdminOpen(true);
      }

      // Preserve the current section anchor on hard refresh (Ctrl + Shift + R)
      const normalizedAnchor = hash.replace(/^#/, '').toLowerCase();
      const knownAnchors = new Set([
        'inicio',
        'sobre',
        'inscricoes',
        'equipes',
        'classificacao',
        'jogos',
        'premiacao',
        'regulamento',
        'contato',
      ]);
      if (route.view === 'home' && knownAnchors.has(normalizedAnchor)) {
        const targetId =
          normalizedAnchor === 'jogos' ? 'classificacao' : normalizedAnchor;
        window.requestAnimationFrame(() => {
          document.getElementById(targetId)?.scrollIntoView({ behavior: 'auto' });
        });
      }
    };
    syncLocation();
    window.addEventListener('hashchange', syncLocation);
    window.addEventListener('popstate', syncLocation);
    return () => {
      window.removeEventListener('hashchange', syncLocation);
      window.removeEventListener('popstate', syncLocation);
    };
  }, [loadPrivateAccessSession, loadVerifiedConfirmation]);

  // Hidden keyboard shortcut: Ctrl + Shift + A (or Cmd + Shift + A)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        openHiddenAdmin();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openHiddenAdmin]);

  // Lock body scroll when full-screen overlays are open
  useEffect(() => {
    if (adminOpen || privacyOpen || paymentOpen || confirmationOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [adminOpen, privacyOpen, paymentOpen, confirmationOpen]);

  const updateDb = useCallback(
    (updater: (prev: RoyalCupDatabase) => RoyalCupDatabase) => {
      const next = updater(dbRef.current);
      const result = saveDatabase(next);
      if (result.ok) {
        dbRef.current = next;
        setDb(next);
      }
      return result;
    },
    [],
  );

  const handleCloseAdmin = useCallback(() => {
    setAdminOpen(false);
    if (
      window.location.hash === '#/organizacao' ||
      window.location.hash === '#organizacao'
    ) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  const safePushUrl = useCallback((url: string) => {
    try {
      window.history.pushState(null, '', url);
    } catch {
      // Ignore history API restrictions in sandboxed environments; React state still routes properly.
    }
  }, []);

  const handleOpenPayment = useCallback(() => {
    setPrivateLinkMode(false);
    setPrivateLinkLoading(false);
    setPrivateLinkError('');
    setPrivateLinkCanRetry(false);
    setPrivateLinkParams(null);
    setSuppressAutoRedirect(false);
    setPaymentOpen(true);
    if (window.location.hash.toLowerCase() !== '#pagamento') {
      safePushUrl('/#pagamento');
    }
  }, [safePushUrl]);

  const handleClosePayment = useCallback(() => {
    privateLinkReqIdRef.current += 1;
    setPaymentOpen(false);
    setPrivateLinkMode(false);
    setPrivateLinkLoading(false);
    setPrivateLinkError('');
    setPrivateLinkCanRetry(false);
    setPrivateLinkParams(null);
    setSuppressAutoRedirect(false);
    const route = parseRoyalCupRoute();
    if (route.view === 'payment' || route.hasPrivateCredentials) {
      safePushUrl('/');
    }
  }, [safePushUrl]);

  const handleExitPrivateLinkMode = useCallback(() => {
    privateLinkReqIdRef.current += 1;
    setPrivateLinkMode(false);
    setPrivateLinkLoading(false);
    setPrivateLinkError('');
    setPrivateLinkCanRetry(false);
    setPrivateLinkParams(null);
    setSuppressAutoRedirect(false);
    setPaymentSession(null);
    safePushUrl('/#pagamento');
  }, [safePushUrl]);

  const handleRetryPrivateLink = useCallback(() => {
    if (!privateLinkParams) return;
    void loadPrivateAccessSession(privateLinkParams.id, privateLinkParams.token);
  }, [loadPrivateAccessSession, privateLinkParams]);

  const handleRetryConfirmation = useCallback(() => {
    if (!confirmationParams) return;
    void loadVerifiedConfirmation(confirmationParams.id, {
      token: confirmationParams.token,
      ref: confirmationParams.ref,
    });
  }, [confirmationParams, loadVerifiedConfirmation]);

  const handleGoToRegistrationFromPayment = useCallback(() => {
    privateLinkReqIdRef.current += 1;
    setPaymentOpen(false);
    setPrivateLinkMode(false);
    setPrivateLinkLoading(false);
    setPrivateLinkError('');
    setPrivateLinkCanRetry(false);
    setPrivateLinkParams(null);
    setSuppressAutoRedirect(false);
    safePushUrl('/#inscricoes');
    window.setTimeout(() => {
      document.getElementById('inscricoes')?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  }, [safePushUrl]);

  const handleOpenConfirmation = useCallback(
    (sess: PaymentCheckoutSession) => {
      setPaymentOpen(false);
      setSuppressAutoRedirect(false);
      setConfirmationOpen(true);
      setConfirmationParams({
        id: sess.registrationId,
        token: sess.paymentToken,
        ref: sess.refCode,
      });
      const params = new URLSearchParams({ inscricao: sess.registrationId });
      if (sess.paymentToken) {
        params.set('chave', sess.paymentToken);
      } else if (sess.refCode) {
        params.set('ref', sess.refCode);
      }
      safePushUrl(`/#confirmacao?${params.toString()}`);
      void loadVerifiedConfirmation(sess.registrationId, {
        token: sess.paymentToken,
        ref: sess.refCode,
      });
    },
    [loadVerifiedConfirmation, safePushUrl],
  );

  const handleViewRegistrationFromConfirmation = useCallback(() => {
    setConfirmationOpen(false);
    setSuppressAutoRedirect(true);
    setPaymentOpen(true);
    const regId =
      confirmationData?.registrationId || paymentSession?.registrationId;
    const token =
      confirmationData?.paymentToken || paymentSession?.paymentToken;
    if (regId && token) {
      setPrivateLinkMode(true);
      setPrivateLinkParams({ id: regId, token });
      const params = new URLSearchParams({ inscricao: regId, chave: token });
      safePushUrl(`/#pagamento?${params.toString()}`);
      if (!paymentSession || paymentSession.registrationId !== regId) {
        void loadPrivateAccessSession(regId, token);
      }
    } else {
      setPrivateLinkMode(false);
      safePushUrl('/#pagamento');
    }
  }, [confirmationData, loadPrivateAccessSession, paymentSession, safePushUrl]);

  const handleBackHomeFromConfirmation = useCallback(() => {
    privateLinkReqIdRef.current += 1;
    setConfirmationOpen(false);
    setPaymentOpen(false);
    setPrivateLinkMode(false);
    setPrivateLinkLoading(false);
    setPrivateLinkError('');
    setPrivateLinkCanRetry(false);
    setPrivateLinkParams(null);
    setSuppressAutoRedirect(false);
    setConfirmationError('');
    safePushUrl('/');
  }, [safePushUrl]);

  const handlePaymentStatusUpdated = useCallback(
    (
      registrationId: string,
      nextStatus: PaymentStatus,
      meta?: {
        registrationStatus?: RegistrationStatus;
        paymentConfirmedAt?: string | null;
        paymentTransactionId?: string | null;
        paymentNotifiedAt?: string | null;
        paymentRejectedAt?: string | null;
        paymentRejectionReason?: string | null;
        hasReceipt?: boolean;
        paymentReceiptOriginalName?: string | null;
        paymentRecoveryRequested?: boolean;
        paymentRecoveryRequestedAt?: string | null;
        bankIntegrationConfigured?: boolean;
      },
    ) => {
      setPaymentSession((prev) =>
        prev && prev.registrationId === registrationId
          ? {
              ...prev,
              paymentStatus: nextStatus,
              registrationStatus:
                meta?.registrationStatus !== undefined
                  ? meta.registrationStatus
                  : nextStatus === 'paid'
                    ? 'approved'
                    : prev.registrationStatus,
              paymentConfirmedAt:
                meta?.paymentConfirmedAt !== undefined
                  ? meta.paymentConfirmedAt || undefined
                  : prev.paymentConfirmedAt,
              paymentTransactionId:
                meta?.paymentTransactionId !== undefined
                  ? meta.paymentTransactionId || undefined
                  : prev.paymentTransactionId,
              paymentNotifiedAt:
                meta?.paymentNotifiedAt !== undefined
                  ? meta.paymentNotifiedAt || undefined
                  : prev.paymentNotifiedAt,
              paymentRejectedAt:
                meta?.paymentRejectedAt !== undefined
                  ? meta.paymentRejectedAt || undefined
                  : prev.paymentRejectedAt,
              paymentRejectionReason:
                meta?.paymentRejectionReason !== undefined
                  ? meta.paymentRejectionReason || undefined
                  : prev.paymentRejectionReason,
              hasReceipt:
                meta?.hasReceipt !== undefined
                  ? meta.hasReceipt
                  : prev.hasReceipt,
              paymentReceiptOriginalName:
                meta?.paymentReceiptOriginalName !== undefined
                  ? meta.paymentReceiptOriginalName || undefined
                  : prev.paymentReceiptOriginalName,
              paymentRecoveryRequested:
                meta?.paymentRecoveryRequested !== undefined
                  ? meta.paymentRecoveryRequested
                  : prev.paymentRecoveryRequested,
              paymentRecoveryRequestedAt:
                meta?.paymentRecoveryRequestedAt !== undefined
                  ? meta.paymentRecoveryRequestedAt || undefined
                  : prev.paymentRecoveryRequestedAt,
              bankIntegrationConfigured:
                meta?.bankIntegrationConfigured !== undefined
                  ? meta.bankIntegrationConfigured
                  : prev.bankIntegrationConfigured,
            }
          : prev,
      );
      updateDb((prev) => ({
        ...prev,
        registrations: prev.registrations.map((r) =>
          r.id === registrationId
            ? {
                ...r,
                paymentStatus: nextStatus,
                status:
                  nextStatus === 'paid' && r.status === 'pending'
                    ? 'approved'
                    : r.status,
                paymentConfirmedAt:
                  meta?.paymentConfirmedAt !== undefined
                    ? meta.paymentConfirmedAt || undefined
                    : r.paymentConfirmedAt,
                paymentTransactionId:
                  meta?.paymentTransactionId !== undefined
                    ? meta.paymentTransactionId || undefined
                    : r.paymentTransactionId,
                paymentNotifiedAt:
                  meta?.paymentNotifiedAt !== undefined
                    ? meta.paymentNotifiedAt || undefined
                    : r.paymentNotifiedAt,
                paymentRejectedAt:
                  meta?.paymentRejectedAt !== undefined
                    ? meta.paymentRejectedAt || undefined
                    : r.paymentRejectedAt,
                paymentRejectionReason:
                  meta?.paymentRejectionReason !== undefined
                    ? meta.paymentRejectionReason || undefined
                    : r.paymentRejectionReason,
                hasReceipt:
                  meta?.hasReceipt !== undefined
                    ? meta.hasReceipt
                    : r.hasReceipt,
                paymentReceiptOriginalName:
                  meta?.paymentReceiptOriginalName !== undefined
                    ? meta.paymentReceiptOriginalName || undefined
                    : r.paymentReceiptOriginalName,
                paymentRecoveryRequested:
                  meta?.paymentRecoveryRequested !== undefined
                    ? meta.paymentRecoveryRequested
                    : r.paymentRecoveryRequested,
                paymentRecoveryRequestedAt:
                  meta?.paymentRecoveryRequestedAt !== undefined
                    ? meta.paymentRecoveryRequestedAt || undefined
                    : r.paymentRecoveryRequestedAt,
              }
            : r,
        ),
      }));
    },
    [updateDb],
  );

  const handlePublicRegistration = useCallback(
    async (data: {
      fullName: string;
      age: number;
      phone: string;
      jerseyNumber: number;
      teamName: string;
      acceptedRegulation: boolean;
      acceptedPrivacy: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
      const result = await fetchApiJson<{
        ok?: boolean;
        error?: string;
        registration?: {
          id: string;
          teamName: string;
          jerseyNumber: number;
          status: 'pending';
          paymentStatus: PaymentStatus;
          paymentAmountCents: number;
          paymentRef: string;
          createdAt: string;
        };
        payment?: {
          registrationId: string;
          paymentToken: string;
          refCode: string;
          amountCents: number;
          paymentStatus: PaymentStatus;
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
        };
      }>('/api/registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        retryDelaysMs: [2000, 3500, 5000],
        timeoutMs: 18000,
        retryGatewayOnly: true,
      });

      const payload = result.data ?? {};
      if (!result.ok || !payload.ok || !payload.registration) {
        return {
          ok: false,
          error:
            payload.error ||
            (result.isTransient
              ? 'O servidor oficial está inicializando no momento. Aguarde alguns segundos e clique em enviar novamente.'
              : 'Não foi possível enviar sua inscrição para a organização.'),
        };
      }

        const saved = payload.registration;
        updateDb((prev) => {
          const { team, nextTeams } = ensureTeamForRegistration(
            prev.teams,
            saved.teamName,
          );
          const newReg: AthleteRegistration = {
            id: saved.id,
            fullName: data.fullName,
            age: data.age,
            phone: data.phone,
            jerseyNumber: saved.jerseyNumber,
            teamName: team.name,
            teamId: team.id,
            status: 'pending',
            acceptedRegulation: data.acceptedRegulation,
            acceptedPrivacy: data.acceptedPrivacy,
            goals: 0,
            createdAt: saved.createdAt,
            paymentStatus: saved.paymentStatus ?? 'awaiting_payment',
            paymentAmountCents: saved.paymentAmountCents ?? 4000,
            paymentRef: saved.paymentRef ?? '',
          };
          return {
            ...prev,
            teams: nextTeams,
            registrations: [newReg, ...prev.registrations],
          };
        });

        setPaymentSession(
          payload.payment
            ? {
                ...payload.payment,
                athleteName: data.fullName,
                teamName: saved.teamName,
                jerseyNumber: saved.jerseyNumber,
                registrationStatus: saved.status,
                createdAt: saved.createdAt,
              }
            : null,
        );
        setPrivateLinkMode(false);
        setPrivateLinkLoading(false);
        setPrivateLinkError('');
        setPrivateLinkCanRetry(false);
        setSuppressAutoRedirect(false);
        setPaymentOpen(true);
        if (payload.payment?.registrationId && payload.payment?.paymentToken) {
          setPrivateLinkParams({
            id: payload.payment.registrationId,
            token: payload.payment.paymentToken,
          });
          const params = new URLSearchParams({
            inscricao: payload.payment.registrationId,
            chave: payload.payment.paymentToken,
          });
          safePushUrl(`/#pagamento?${params.toString()}`);
        } else if (window.location.hash.toLowerCase() !== '#pagamento') {
          safePushUrl('/#pagamento');
        }

        return { ok: true };
    },
    [safePushUrl, updateDb],
  );

  const latestNotice = useMemo(() => {
    const sorted = sortNotices(db.notices);
    return sorted[0] ?? null;
  }, [db.notices]);

  return (
    <div className="min-h-screen bg-white text-obsidian-900">
      <Header onOpenAdmin={openHiddenAdmin} />

      <main>
        <HeroSection
          kickoffIsoDate={db.settings.kickoffIsoDate}
          registrationOpen={db.settings.registrationOpen}
          editionLabel={db.settings.editionLabel}
          latestNotice={latestNotice}
        />

        <AboutSection />

        <RegistrationSection
          registrationOpen={db.settings.registrationOpen}
          feeCents={paymentConfig?.feeCents ?? 4000}
          teams={db.teams}
          registrations={db.registrations}
          onSubmitRegistration={handlePublicRegistration}
          onOpenPayment={handleOpenPayment}
          onOpenPrivacy={() => setPrivacyOpen(true)}
        />

        <TeamsSection teams={db.teams} registrations={db.registrations} />

        <ChampionshipCenter
          teams={db.teams}
          registrations={db.registrations}
          matches={db.matches}
          activeTab={centerTab}
          onTabChange={setCenterTab}
        />

        <AwardsSection awards={db.awards} />

        <RegulationSection
          settings={db.settings}
          onOpenPrivacy={() => setPrivacyOpen(true)}
        />

        <ContactSection settings={db.settings} />
      </main>

      <Footer
        whatsappNumber={db.settings.whatsappNumber}
        instagramHandle={db.settings.instagramHandle}
        contactEmail={db.settings.contactEmail}
        onSecretAdminTrigger={handleSecretAdminTrigger}
        onOpenPrivacy={() => setPrivacyOpen(true)}
      />

      <PrivacyModal open={privacyOpen} onClose={() => setPrivacyOpen(false)} />

      <PaymentPage
        open={paymentOpen}
        session={paymentSession}
        publicConfig={paymentConfig}
        organizationWhatsapp={db.settings.whatsappNumber}
        privateLinkMode={privateLinkMode}
        privateLinkLoading={privateLinkLoading}
        privateLinkError={privateLinkError}
        privateLinkCanRetry={privateLinkCanRetry}
        suppressAutoRedirect={suppressAutoRedirect}
        onRetryPrivateLink={handleRetryPrivateLink}
        onExitPrivateLinkMode={handleExitPrivateLinkMode}
        onSessionChange={(next) => {
          setPrivateLinkError('');
          setPrivateLinkCanRetry(false);
          setSuppressAutoRedirect(false);
          if (!next) {
            handleExitPrivateLinkMode();
            return;
          }
          setPaymentSession(next);
        }}
        onStatusUpdated={handlePaymentStatusUpdated}
        onOpenConfirmation={handleOpenConfirmation}
        onBackToSite={handleClosePayment}
        onGoToRegistration={handleGoToRegistrationFromPayment}
      />

      <ConfirmationPage
        open={confirmationOpen}
        loading={confirmationLoading}
        error={confirmationError}
        canRetry={confirmationCanRetry}
        data={confirmationData}
        onRetry={handleRetryConfirmation}
        onViewRegistration={handleViewRegistrationFromConfirmation}
        onBackHome={handleBackHomeFromConfirmation}
      />

      <AdminPanel
        open={adminOpen}
        db={db}
        onUpdateDb={updateDb}
        onClose={handleCloseAdmin}
        onPaymentConfigChanged={() => {
          void loadPaymentConfig();
        }}
      />
    </div>
  );
}
