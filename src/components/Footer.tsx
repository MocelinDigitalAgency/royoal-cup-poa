import { RoyalLogo } from './RoyalLogo';

interface FooterProps {
  onSecretAdminTrigger: () => void;
  onOpenPrivacy: () => void;
}

export function Footer({ onSecretAdminTrigger, onOpenPrivacy }: FooterProps) {
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-gold-300/60 bg-ivory-100 py-14">
      <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col items-start justify-between gap-8 md:flex-row md:items-center">
          <div>
            <button
              type="button"
              onClick={onSecretAdminTrigger}
              className="cursor-default text-left focus-visible:outline-none"
              aria-label="Royal Cup POA"
            >
              <RoyalLogo size="sm" showWordmark />
            </button>
            <p className="mt-3 font-display text-xs tracking-[0.12em] text-gold-700">
              Royal Cup Poa: Onde o futebol Coroa Os Seus Campeões.
            </p>
            <p className="mt-1 text-xs text-gold-800">
              Porto Alegre – Rio Grande do Sul · Futebol 7
            </p>
          </div>

          <nav
            aria-label="Links do rodapé"
            className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-gold-800"
          >
            <a href="#inicio" className="hover:text-obsidian-900">
              Início
            </a>
            <a href="#sobre" className="hover:text-obsidian-900">
              Sobre
            </a>
            <a href="#inscricoes" className="hover:text-obsidian-900">
              Inscrições
            </a>
            <a href="#equipes" className="hover:text-obsidian-900">
              Equipes
            </a>
            <a href="#classificacao" className="hover:text-obsidian-900">
              Classificação
            </a>
            <a href="#regulamento" className="hover:text-obsidian-900">
              Regulamento
            </a>
            <a href="#contato" className="hover:text-obsidian-900">
              Contato
            </a>
          </nav>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-4 border-t border-gold-300/50 pt-6 text-xs text-gold-700 sm:flex-row sm:items-center">
          <p>© {year} Royal Cup POA. Todos os direitos reservados.</p>

          <button
            type="button"
            onClick={onOpenPrivacy}
            className="cursor-pointer transition-colors hover:text-obsidian-900"
          >
            Política de Privacidade (LGPD)
          </button>
        </div>
      </div>
    </footer>
  );
}
