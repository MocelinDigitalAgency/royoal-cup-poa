import { ArrowUp, Instagram, Mail, MessageCircle } from 'lucide-react';
import { buildWhatsAppUrl } from '../lib/payment';
import { RoyalLogo } from './RoyalLogo';

interface FooterProps {
  whatsappNumber?: string;
  instagramHandle?: string;
  contactEmail?: string;
  onSecretAdminTrigger: () => void;
  onOpenPrivacy: () => void;
}

export function Footer({
  whatsappNumber = '(51) 98026-9868',
  instagramHandle = 'https://www.instagram.com/royalcup.poa/',
  contactEmail = 'royalcupoa@gmail.com',
  onSecretAdminTrigger,
  onOpenPrivacy,
}: FooterProps) {
  const year = new Date().getFullYear();
  const waUrl = buildWhatsAppUrl(
    whatsappNumber,
    'Olá! Gostaria de obter informações sobre a Royal Cup POA.',
  );
  const rawInsta = instagramHandle.trim();
  const instaUrl = rawInsta
    ? rawInsta.startsWith('http')
      ? rawInsta
      : `https://www.instagram.com/${rawInsta.replace(/^@/, '')}/`
    : '';
  const instaDisplay = rawInsta
    ? rawInsta.startsWith('http')
      ? rawInsta
          .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '@')
          .replace(/\/$/, '')
      : `@${rawInsta.replace(/^@/, '')}`
    : '';
  const cleanEmail = contactEmail.trim();

  const handleScrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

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
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-medium text-gold-800">
              {waUrl && (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 transition-colors hover:text-obsidian-950"
                >
                  <MessageCircle className="h-3.5 w-3.5 text-gold-600" aria-hidden="true" />
                  <span>{whatsappNumber}</span>
                </a>
              )}
              {instaUrl && (
                <a
                  href={instaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 transition-colors hover:text-obsidian-950"
                >
                  <Instagram className="h-3.5 w-3.5 text-gold-600" aria-hidden="true" />
                  <span>{instaDisplay}</span>
                </a>
              )}
              {cleanEmail && (
                <a
                  href={`mailto:${cleanEmail}`}
                  className="inline-flex items-center gap-1.5 transition-colors hover:text-obsidian-950"
                >
                  <Mail className="h-3.5 w-3.5 text-gold-600" aria-hidden="true" />
                  <span>{cleanEmail}</span>
                </a>
              )}
            </div>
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

      <button
        type="button"
        onClick={handleScrollToTop}
        title="Voltar ao início"
        aria-label="Voltar ao início da página"
        className="gold-metallic-btn fixed bottom-5 left-5 z-40 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full shadow-lg ring-1 ring-gold-300/70 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl active:translate-y-0.5 active:scale-95 sm:bottom-6 sm:left-6"
      >
        <ArrowUp className="h-4 w-4" aria-hidden="true" />
      </button>
    </footer>
  );
}
