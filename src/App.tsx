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
  ensureTeamForRegistration,
  loadDatabase,
  saveDatabase,
  sortNotices,
} from './lib/storage';
import { apiUrl } from './lib/api';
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

  const [adminOpen, setAdminOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [confirmationLoading, setConfirmationLoading] = useState(false);
  const [confirmationError, setConfirmationError] = useState('');
  const [confirmationData, setConfirmationData] =
    useState<VerifiedConfirmationData | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PublicPaymentConfig | null>(null);
  const [paymentSession, setPaymentSession] = useState<PaymentCheckoutSession | null>(null);
  const [privateLinkLoading, setPrivateLinkLoading] = useState(false);
  const [privateLinkError, setPrivateLinkError] = useState('');
  const [centerTab, setCenterTab] = useState<CenterTab>('standings');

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
    try {
      const res = await fetch(apiUrl('/api/payment/config'), { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as PublicPaymentConfig;
      setPaymentConfig(data);
    } catch {
      // Keep default R$ 40,00 fallback display when offline
    }
  }, []);

  const loadSiteSettings = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/settings'), { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        settings?: Partial<RoyalCupDatabase['settings']>;
      };
      if (!data.ok || !data.settings || Object.keys(data.settings).length === 0) {
        return;
      }
      const nextServer = data.settings;
      const next: RoyalCupDatabase = {
        ...dbRef.current,
        settings: {
          ...dbRef.current.settings,
          ...nextServer,
          regulationArticles: Array.isArray(nextServer.regulationArticles)
            ? nextServer.regulationArticles
            : dbRef.current.settings.regulationArticles,
        },
      };
      saveDatabase(next);
      dbRef.current = next;
      setDb(next);
    } catch {
      // Keep cached local settings when offline
    }
  }, []);

  useEffect(() => {
    void loadPaymentConfig();
    void loadSiteSettings();
  }, [loadPaymentConfig, loadSiteSettings]);

  const loadPrivateAccessSession = useCallback(
    async (regId: string, token: string) => {
      setPrivateLinkLoading(true);
      setPrivateLinkError('');
      try {
        const params = new URLSearchParams({ id: regId, token });
        const res = await fetch(
          apiUrl(`/api/payments/private-access?${params.toString()}`),
          { cache: 'no-store' },
        );
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          payment?: PaymentCheckoutSession;
        };
        if (!res.ok || !data.ok || !data.payment) {
          setPrivateLinkError(
            data.error ||
              'Não foi possível abrir sua inscrição por este link privado. Consulte abaixo informando seus dados.',
          );
          return;
        }
        setPaymentSession(data.payment);
      } catch {
        setPrivateLinkError(
          'Erro de conexão ao consultar seu link privado. Tente novamente ou informe seus dados abaixo.',
        );
      } finally {
        setPrivateLinkLoading(false);
      }
    },
    [],
  );

  const loadVerifiedConfirmation = useCallback(
    async (regId: string, creds: { token?: string; ref?: string }) => {
      setConfirmationLoading(true);
      setConfirmationError('');
      setConfirmationData(null);
      try {
        const params = new URLSearchParams();
        if (creds.token) params.set('token', creds.token);
        if (creds.ref) params.set('ref', creds.ref);
        const res = await fetch(
          apiUrl(
            `/api/payments/${encodeURIComponent(regId)}/confirmation?${params.toString()}`,
          ),
          { cache: 'no-store' },
        );
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          confirmation?: VerifiedConfirmationData;
        };
        if (
          !res.ok ||
          !data.ok ||
          !data.confirmation ||
          data.confirmation.paymentStatus !== 'paid' ||
          data.confirmation.registrationStatus !== 'approved'
        ) {
          setConfirmationError(
            data.error ||
              'Esta página de confirmação só é exibida para inscrições efetivamente aprovadas no banco de dados.',
          );
          setConfirmationData(null);
          return;
        }
        setConfirmationData({
          ...data.confirmation,
          paymentToken: creds.token || data.confirmation.paymentToken,
        });
      } catch {
        setConfirmationError(
          'Erro de conexão ao validar a confirmação da sua inscrição. Tente novamente.',
        );
        setConfirmationData(null);
      } finally {
        setConfirmationLoading(false);
      }
    },
    [],
  );

  // Keep pathname (/pagamento, /confirmacao) and hash routes synced
  useEffect(() => {
    const parseRouteParams = (): { id: string; token: string; ref: string } => {
      const searchParams = new URLSearchParams(window.location.search);
      let id = searchParams.get('inscricao')?.trim() || '';
      let token = searchParams.get('chave')?.trim() || '';
      let ref = searchParams.get('ref')?.trim() || '';
      const hash = window.location.hash || '';
      const qIdx = hash.indexOf('?');
      if (qIdx !== -1) {
        const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
        id = id || hashParams.get('inscricao')?.trim() || '';
        token = token || hashParams.get('chave')?.trim() || '';
        ref = ref || hashParams.get('ref')?.trim() || '';
      }
      return { id, token, ref };
    };

    const syncLocation = () => {
      const { pathname, hash } = window.location;
      const normalizedHash = hash.toLowerCase();
      const isConfirmationRoute =
        pathname === '/confirmacao' ||
        pathname === '/confirmacao/' ||
        normalizedHash === '#confirmacao' ||
        normalizedHash.startsWith('#confirmacao?');
      const isPaymentRoute =
        pathname === '/pagamento' ||
        pathname === '/pagamento/' ||
        normalizedHash === '#pagamento' ||
        normalizedHash.startsWith('#pagamento?');

      if (isConfirmationRoute) {
        setPaymentOpen(false);
        setConfirmationOpen(true);
        const routeParams = parseRouteParams();
        if (routeParams.id && (routeParams.token || routeParams.ref)) {
          void loadVerifiedConfirmation(routeParams.id, {
            token: routeParams.token || undefined,
            ref: routeParams.ref || undefined,
          });
        } else {
          setConfirmationData(null);
          setConfirmationLoading(false);
          setConfirmationError(
            'A página de confirmação requer um link válido de inscrição já aprovada pela organização.',
          );
        }
      } else if (isPaymentRoute) {
        setConfirmationOpen(false);
        setPaymentOpen(true);
        const routeParams = parseRouteParams();
        if (routeParams.id && routeParams.token) {
          void loadPrivateAccessSession(routeParams.id, routeParams.token);
        }
      } else {
        setPaymentOpen(false);
        setConfirmationOpen(false);
      }

      if (hash === '#jogos') {
        setCenterTab('schedule');
      } else if (hash === '#classificacao') {
        setCenterTab('standings');
      } else if (hash === '#/organizacao' || hash === '#organizacao') {
        setAdminOpen(true);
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
    setPaymentOpen(true);
    if (window.location.pathname !== '/pagamento') {
      safePushUrl('/pagamento');
    }
  }, [safePushUrl]);

  const handleClosePayment = useCallback(() => {
    setPaymentOpen(false);
    setPrivateLinkError('');
    if (
      window.location.pathname === '/pagamento' ||
      window.location.pathname === '/pagamento/' ||
      window.location.hash.toLowerCase().startsWith('#pagamento')
    ) {
      safePushUrl('/');
    }
  }, [safePushUrl]);

  const handleGoToRegistrationFromPayment = useCallback(() => {
    setPaymentOpen(false);
    safePushUrl('/#inscricoes');
    window.setTimeout(() => {
      document.getElementById('inscricoes')?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  }, [safePushUrl]);

  const handleOpenConfirmation = useCallback(
    (sess: PaymentCheckoutSession) => {
      setPaymentOpen(false);
      setConfirmationOpen(true);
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
    setPaymentOpen(true);
    const regId =
      confirmationData?.registrationId || paymentSession?.registrationId;
    const token =
      confirmationData?.paymentToken || paymentSession?.paymentToken;
    if (regId && token) {
      const params = new URLSearchParams({ inscricao: regId, chave: token });
      safePushUrl(`/#pagamento?${params.toString()}`);
      if (!paymentSession || paymentSession.registrationId !== regId) {
        void loadPrivateAccessSession(regId, token);
      }
    } else {
      safePushUrl('/pagamento');
    }
  }, [confirmationData, loadPrivateAccessSession, paymentSession, safePushUrl]);

  const handleBackHomeFromConfirmation = useCallback(() => {
    setConfirmationOpen(false);
    setPaymentOpen(false);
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
      try {
        const response = await fetch(apiUrl('/api/registrations'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        const rawText = await response.text();
        let payload: {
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
        } = {};
        try {
          payload = rawText ? (JSON.parse(rawText) as typeof payload) : {};
        } catch {
          payload = {};
        }

        if (!response.ok || !payload.ok || !payload.registration) {
          return {
            ok: false,
            error:
              payload.error ||
              'Não foi possível enviar sua inscrição para a organização.',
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
                createdAt: saved.createdAt,
              }
            : null,
        );
        setPrivateLinkError('');
        setPaymentOpen(true);
        if (payload.payment?.registrationId && payload.payment?.paymentToken) {
          const params = new URLSearchParams({
            inscricao: payload.payment.registrationId,
            chave: payload.payment.paymentToken,
          });
          safePushUrl(`/#pagamento?${params.toString()}`);
        } else if (window.location.pathname !== '/pagamento') {
          safePushUrl('/pagamento');
        }

        return { ok: true };
      } catch {
        return {
          ok: false,
          error: 'Erro de conexão com o servidor. Tente novamente.',
        };
      }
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
        onSecretAdminTrigger={handleSecretAdminTrigger}
        onOpenPrivacy={() => setPrivacyOpen(true)}
      />

      <PrivacyModal open={privacyOpen} onClose={() => setPrivacyOpen(false)} />

      <PaymentPage
        open={paymentOpen}
        session={paymentSession}
        publicConfig={paymentConfig}
        organizationWhatsapp={db.settings.whatsappNumber}
        privateLinkLoading={privateLinkLoading}
        privateLinkError={privateLinkError}
        onSessionChange={(next) => {
          setPrivateLinkError('');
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
        data={confirmationData}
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
