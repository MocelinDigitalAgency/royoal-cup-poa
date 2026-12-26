import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AthleteRegistration,
  PaymentCheckoutSession,
  PaymentStatus,
  PublicPaymentConfig,
  QrSvgData,
  RoyalCupDatabase,
} from './types';
import {
  ensureTeamForRegistration,
  loadDatabase,
  saveDatabase,
  sortNotices,
} from './lib/storage';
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
import { AdminPanel } from './components/AdminPanel';

export default function App() {
  const [db, setDb] = useState<RoyalCupDatabase>(() => loadDatabase());
  const dbRef = useRef(db);
  dbRef.current = db;

  const [adminOpen, setAdminOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentConfig, setPaymentConfig] = useState<PublicPaymentConfig | null>(null);
  const [paymentSession, setPaymentSession] = useState<PaymentCheckoutSession | null>(null);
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
      const res = await fetch('/api/payment/config', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as PublicPaymentConfig;
      setPaymentConfig(data);
    } catch {
      // Keep default R$ 40,00 fallback display when offline
    }
  }, []);

  const loadSiteSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/settings', { cache: 'no-store' });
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

  // Keep pathname (/pagamento) and hash routes (#jogos, #classificacao, hidden #/organizacao) synced
  useEffect(() => {
    const syncLocation = () => {
      const { pathname, hash } = window.location;
      if (pathname === '/pagamento' || pathname === '/pagamento/' || hash === '#pagamento') {
        setPaymentOpen(true);
      } else {
        setPaymentOpen(false);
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
  }, []);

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
    if (adminOpen || privacyOpen || paymentOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [adminOpen, privacyOpen, paymentOpen]);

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
    if (
      window.location.pathname === '/pagamento' ||
      window.location.pathname === '/pagamento/' ||
      window.location.hash === '#pagamento'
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

  const handlePaymentStatusUpdated = useCallback(
    (
      registrationId: string,
      nextStatus: PaymentStatus,
      meta?: {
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
        const response = await fetch('/api/registrations', {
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
        setPaymentOpen(true);
        if (window.location.pathname !== '/pagamento') {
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
        onSessionChange={setPaymentSession}
        onStatusUpdated={handlePaymentStatusUpdated}
        onBackToSite={handleClosePayment}
        onGoToRegistration={handleGoToRegistrationFromPayment}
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
