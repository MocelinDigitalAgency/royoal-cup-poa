import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, Lock, ShieldAlert, X } from 'lucide-react';
import { RoyalLogo } from '../RoyalLogo';
import { apiUrl } from '../../lib/api';

interface AdminAuthGateProps {
  onAuthenticated: (token: string, organizerName: string) => void;
  onClose: () => void;
}

type GateStage = 'loading' | 'master-claim' | 'master-verify' | 'org-claim' | 'org-login';

export function AdminAuthGate({ onAuthenticated, onClose }: AdminAuthGateProps) {
  const [stage, setStage] = useState<GateStage>('loading');
  const [masterToken, setMasterToken] = useState<string>('');
  const [masterPassword, setMasterPassword] = useState('');
  const [masterPasswordConfirm, setMasterPasswordConfirm] = useState('');

  const [organizerName, setOrganizerName] = useState('');
  const [password, setPassword] = useState('');
  const [manoellaSetupPass, setManoellaSetupPass] = useState('');
  const [arthurSetupPass, setArthurSetupPass] = useState('');

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(apiUrl('/api/admin/master-status'))
      .then((res) => res.json())
      .then((data: { configured?: boolean }) => {
        if (!active) return;
        setStage(data.configured ? 'master-verify' : 'master-claim');
      })
      .catch(() => {
        if (active) onClose();
      });
    return () => {
      active = false;
    };
  }, [onClose]);

  async function proceedAfterMasterUnlocked(token: string) {
    setMasterToken(token);
    setMasterPassword('');
    setMasterPasswordConfirm('');
    setError('');
    try {
      const res = await fetch(apiUrl('/api/admin/status'));
      const data = (await res.json()) as { configured?: boolean };
      setStage(data.configured ? 'org-login' : 'org-claim');
    } catch {
      setError('Falha ao carregar status dos organizadores.');
    }
  }

  async function handleMasterClaim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (masterPassword.trim().length < 6) {
      setError('A senha mestre deve ter pelo menos 6 caracteres.');
      return;
    }
    if (masterPassword !== masterPasswordConfirm) {
      setError('As senhas digitadas não coincidem.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(apiUrl('/api/admin/master-claim'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ masterPassword: masterPassword.trim() }),
      });
      const data = (await res.json()) as { masterToken?: string; error?: string };
      if (!res.ok || !data.masterToken) {
        setError(data.error || 'Não foi possível definir a senha mestre.');
        return;
      }
      await proceedAfterMasterUnlocked(data.masterToken);
    } catch {
      setError('Falha de comunicação com o servidor.');
    } finally {
      setBusy(false);
    }
  }

  async function handleMasterVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!masterPassword) {
      onClose();
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(apiUrl('/api/admin/master-verify'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ masterPassword }),
      });
      const data = (await res.json()) as { ok?: boolean; masterToken?: string };
      if (!res.ok || !data.masterToken) {
        // Silently close so non-organizers stay on the public site and nothing happens
        setMasterPassword('');
        onClose();
        return;
      }
      await proceedAfterMasterUnlocked(data.masterToken);
    } catch {
      setMasterPassword('');
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function handleOrgClaim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    if (manoellaSetupPass.trim().length < 6 || arthurSetupPass.trim().length < 6) {
      setError('Defina senhas com pelo menos 6 caracteres para ambos os organizadores.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(apiUrl('/api/admin/claim'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Master-Token': masterToken,
        },
        body: JSON.stringify({
          manoellaPassword: manoellaSetupPass.trim(),
          arthurPassword: arthurSetupPass.trim(),
        }),
      });
      const data = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) {
        setError(data.error || 'Não foi possível salvar as senhas.');
        return;
      }
      setManoellaSetupPass('');
      setArthurSetupPass('');
      setStage('org-login');
    } catch {
      setError('Falha de comunicação ao configurar o servidor.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOrgLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!organizerName.trim() || !password) {
      setError('Informe o nome completo do organizador e a senha.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(apiUrl('/api/admin/login'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Master-Token': masterToken,
        },
        body: JSON.stringify({
          name: organizerName.trim(),
          password,
        }),
      });
      const data = (await response.json()) as {
        token?: string;
        organizerName?: string;
        error?: string;
      };
      if (!response.ok || !data.token || !data.organizerName) {
        setError(data.error || 'Nome ou senha inválidos.');
        return;
      }
      onAuthenticated(data.token, data.organizerName);
    } catch {
      setError('Falha de comunicação com o servidor. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  const inputClass =
    'mt-2 w-full rounded-md border border-gold-400/70 bg-white px-4 py-3 text-sm text-obsidian-900 placeholder:text-gold-700/70 focus:border-gold-600 focus:outline-none';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-auth-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-obsidian-950/60 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="royal-panel relative w-full max-w-md rounded-xl bg-white p-7 sm:p-9"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar"
          className="absolute top-5 right-5 cursor-pointer rounded-md border border-gold-300 bg-white p-1.5 text-gold-700 transition-colors hover:border-gold-600 hover:text-obsidian-900"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex flex-col items-center text-center">
          <RoyalLogo size="md" />
          <h2
            id="admin-auth-title"
            className="mt-4 font-display text-xl font-bold text-obsidian-900"
          >
            {stage === 'loading' && 'Royal Cup POA'}
            {stage === 'master-claim' && 'Configurar Senha Mestre'}
            {stage === 'master-verify' && 'Verificação'}
            {stage === 'org-claim' && 'Ativar Organizadores'}
            {stage === 'org-login' && 'Acesso da Organização'}
          </h2>
          {stage === 'master-claim' && (
            <p className="mt-2 text-xs leading-relaxed text-gold-800">
              Defina a senha mestre no servidor para proteger a entrada da área
              administrativa (ou configure ADMIN_MASTER_PASSWORD em Settings → Secrets).
            </p>
          )}
          {stage === 'org-claim' && (
            <p className="mt-2 text-xs leading-relaxed text-gold-800">
              Senha mestre validada. Defina as senhas dos organizadores autorizados.
            </p>
          )}
          {stage === 'org-login' && (
            <p className="mt-2 text-xs leading-relaxed text-gold-800">
              Informe nome e senha de organizador autorizado.
            </p>
          )}
        </div>

        {stage === 'master-claim' && (
          <form onSubmit={handleMasterClaim} className="mt-7 space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-md border border-gold-600 bg-ivory-100 px-3.5 py-2.5 text-xs text-obsidian-900"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 text-gold-700" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="master-setup-pass"
                className="block text-xs font-semibold tracking-[0.06em] text-gold-800"
              >
                Nova senha mestre
              </label>
              <input
                id="master-setup-pass"
                type="password"
                required
                autoFocus
                minLength={6}
                value={masterPassword}
                onChange={(e) => setMasterPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className={inputClass}
              />
            </div>

            <div>
              <label
                htmlFor="master-setup-confirm"
                className="block text-xs font-semibold tracking-[0.06em] text-gold-800"
              >
                Confirmar senha mestre
              </label>
              <input
                id="master-setup-confirm"
                type="password"
                required
                minLength={6}
                value={masterPasswordConfirm}
                onChange={(e) => setMasterPasswordConfirm(e.target.value)}
                placeholder="Repita a senha mestre"
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="gold-metallic-btn mt-2 inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-md px-5 py-3 text-xs font-bold tracking-[0.08em] disabled:opacity-60"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>{busy ? 'Salvando...' : 'Salvar senha mestre'}</span>
            </button>
          </form>
        )}

        {stage === 'master-verify' && (
          <form onSubmit={handleMasterVerify} className="mt-7 space-y-4">
            <div>
              <label
                htmlFor="master-verify-pass"
                className="block text-xs font-semibold tracking-[0.06em] text-gold-800"
              >
                Senha mestre
              </label>
              <input
                id="master-verify-pass"
                type="password"
                autoFocus
                autoComplete="off"
                value={masterPassword}
                onChange={(e) => setMasterPassword(e.target.value)}
                placeholder="Digite a senha mestre"
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="gold-metallic-btn mt-2 inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-md px-5 py-3 text-xs font-bold tracking-[0.08em] disabled:opacity-60"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>{busy ? 'Verificando...' : 'Continuar'}</span>
            </button>
          </form>
        )}

        {stage === 'org-claim' && (
          <form onSubmit={handleOrgClaim} className="mt-7 space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-md border border-gold-600 bg-ivory-100 px-3.5 py-2.5 text-xs text-obsidian-900"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 text-gold-700" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="setup-manoella"
                className="block text-xs font-semibold tracking-[0.06em] text-gold-800"
              >
                Senha de Manoella Mocelin
              </label>
              <input
                id="setup-manoella"
                type="password"
                required
                minLength={6}
                value={manoellaSetupPass}
                onChange={(e) => setManoellaSetupPass(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className={inputClass}
              />
            </div>

            <div>
              <label
                htmlFor="setup-arthur"
                className="block text-xs font-semibold tracking-[0.06em] text-gold-800"
              >
                Senha de Arthur Staub
              </label>
              <input
                id="setup-arthur"
                type="password"
                required
                minLength={6}
                value={arthurSetupPass}
                onChange={(e) => setArthurSetupPass(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="gold-metallic-btn mt-2 inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-md px-5 py-3 text-xs font-bold tracking-[0.08em] disabled:opacity-60"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>{busy ? 'Salvando...' : 'Ativar organizadores'}</span>
            </button>
          </form>
        )}

        {stage === 'org-login' && (
          <form onSubmit={handleOrgLogin} className="mt-7 space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-md border border-gold-600 bg-ivory-100 px-3.5 py-2.5 text-xs text-obsidian-900"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 text-gold-700" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="admin-name"
                className="block text-xs font-semibold tracking-[0.06em] text-gold-800"
              >
                Nome do organizador
              </label>
              <input
                id="admin-name"
                type="text"
                required
                autoFocus
                autoComplete="username"
                value={organizerName}
                onChange={(e) => setOrganizerName(e.target.value)}
                placeholder="Nome completo"
                className={inputClass}
              />
            </div>

            <div>
              <label
                htmlFor="admin-password"
                className="block text-xs font-semibold tracking-[0.06em] text-gold-800"
              >
                Senha
              </label>
              <input
                id="admin-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Digite sua senha"
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="gold-metallic-btn mt-2 inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-md px-5 py-3 text-xs font-bold tracking-[0.08em] disabled:opacity-60"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>{busy ? 'Validando...' : 'Entrar no painel'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
