import { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { RoyalLogo } from './RoyalLogo';

interface HeaderProps {
  onOpenAdmin?: () => void;
}

const NAV_ITEMS = [
  { href: '#inicio', label: 'Início' },
  { href: '#sobre', label: 'Sobre' },
  { href: '#inscricoes', label: 'Inscrições' },
  { href: '#equipes', label: 'Equipes' },
  { href: '#classificacao', label: 'Classificação' },
  { href: '#jogos', label: 'Jogos' },
  { href: '#premiacoes', label: 'Premiações' },
  { href: '#regulamento', label: 'Regulamento' },
  { href: '#contato', label: 'Contato' },
] as const;

export function Header({ onOpenAdmin }: HeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-40 transition-colors duration-200 ${
        scrolled
          ? 'bg-white/95 backdrop-blur-md border-b border-gold-300/60 shadow-sm'
          : 'bg-white/90 backdrop-blur-sm border-b border-ivory-300'
      }`}
    >
      <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
        <a
          href="#inicio"
          className="inline-flex items-center whitespace-nowrap shrink-0"
          aria-label="Royal Cup POA – Ir para o início"
        >
          <RoyalLogo size="sm" showWordmark onEmblemClick={onOpenAdmin} />
        </a>

        <nav
          aria-label="Navegação principal"
          className="hidden xl:flex items-center gap-5"
        >
          {NAV_ITEMS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="relative py-1 text-[13px] font-medium tracking-[0.02em] text-gold-800 transition-colors hover:text-obsidian-900 whitespace-nowrap shrink-0 after:absolute after:bottom-0 after:left-0 after:h-px after:w-0 after:bg-gold-500 after:transition-all after:duration-200 hover:after:w-full"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <a
            href="#inscricoes"
            className="gold-metallic-btn hidden sm:inline-flex items-center rounded-md px-4 py-2 text-xs font-bold tracking-[0.04em] whitespace-nowrap shrink-0"
          >
            Inscrever-se
          </a>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={mobileOpen}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-gold-400/70 bg-white text-gold-800 transition-colors hover:border-gold-600 hover:text-obsidian-900 xl:hidden cursor-pointer"
          >
            {mobileOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-gold-300/60 bg-white xl:hidden">
          <nav
            aria-label="Navegação mobile"
            className="mx-auto flex max-w-[1400px] flex-col px-4 py-4 sm:px-6"
          >
            {NAV_ITEMS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="border-b border-ivory-200 py-3 text-sm font-medium text-gold-800 transition-colors hover:text-obsidian-900"
              >
                {item.label}
              </a>
            ))}
            <a
              href="#inscricoes"
              onClick={() => setMobileOpen(false)}
              className="gold-metallic-btn mt-4 inline-flex items-center justify-center rounded-md px-4 py-3 text-sm font-bold"
            >
              Realizar inscrição
            </a>
          </nav>
        </div>
      )}
    </header>
  );
}
