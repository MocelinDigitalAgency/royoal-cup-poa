import { Instagram, Mail, MapPin, MessageCircle } from 'lucide-react';
import type { TournamentSettings } from '../types';
import { onlyDigits } from '../lib/validation';

interface ContactSectionProps {
  settings: TournamentSettings;
}

export function ContactSection({ settings }: ContactSectionProps) {
  const waDigits = onlyDigits(settings.whatsappNumber);
  const hasWhatsapp = waDigits.length >= 10;
  const waFullNumber = waDigits.startsWith('55') ? waDigits : `55${waDigits}`;
  const waUrl = hasWhatsapp
    ? `https://wa.me/${waFullNumber}?text=${encodeURIComponent(
        'Olá! Gostaria de obter informações sobre a Royal Cup POA.',
      )}`
    : '';

  const rawInsta = settings.instagramHandle.trim();
  const hasInstagram = rawInsta.length > 0;
  const instaHandleDisplay = rawInsta.startsWith('http')
    ? rawInsta.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '@').replace(/\/$/, '')
    : `@${rawInsta.replace(/^@/, '')}`;
  const instaUrl = hasInstagram
    ? rawInsta.startsWith('http')
      ? rawInsta
      : `https://instagram.com/${rawInsta.replace(/^@/, '')}`
    : '';

  const cleanEmail = settings.contactEmail.trim();
  const hasEmail = cleanEmail.length > 0;
  const mailtoUrl = hasEmail
    ? `mailto:${cleanEmail}?subject=${encodeURIComponent(
        'Informações — Royal Cup POA',
      )}`
    : '';

  return (
    <section
      id="contato"
      className="relative bg-ivory-100 py-24 sm:py-28 scroll-mt-16"
    >
      <div className="royal-divider mx-auto max-w-[1280px]" />

      <div className="mx-auto mt-20 max-w-[1280px] px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-[0.2em] text-gold-700">
            Canais oficiais
          </p>
          <h2
            className="mt-3 font-display text-balance font-bold tracking-[0.03em] gold-gradient-text"
            style={{ fontSize: 'clamp(1.75rem, 3vw, 2.5rem)', lineHeight: 1.18 }}
          >
            Fale com a organização
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-obsidian-800">
            Tire dúvidas sobre inscrições, datas, regulamento e credenciamento
            de equipes pelos canais oficiais da Royal Cup POA.
          </p>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          <div className="royal-panel flex flex-col justify-between rounded-xl p-7">
            <div>
              <MessageCircle
                className="h-6 w-6 text-gold-600"
                aria-hidden="true"
              />
              <h3 className="mt-4 font-display text-lg font-bold text-obsidian-900">
                WhatsApp
              </h3>
              <p className="mt-2 text-sm text-obsidian-800">
                {hasWhatsapp
                  ? `Atendimento oficial: ${settings.whatsappNumber}`
                  : 'Número oficial a ser publicado em breve pela organização.'}
              </p>
            </div>
            {hasWhatsapp ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="gold-metallic-btn mt-6 inline-flex items-center justify-center rounded-md px-5 py-3 text-xs font-bold tracking-[0.06em]"
              >
                Iniciar conversa no WhatsApp
              </a>
            ) : (
              <p className="mt-6 text-xs text-gold-700">Canal oficial</p>
            )}
          </div>

          <div className="royal-panel flex flex-col justify-between rounded-xl p-7">
            <div>
              <Mail className="h-6 w-6 text-gold-600" aria-hidden="true" />
              <h3 className="mt-4 font-display text-lg font-bold text-obsidian-900">
                Gmail
              </h3>
              <p className="mt-2 break-all text-sm text-obsidian-800">
                {hasEmail
                  ? `E-mail oficial: ${cleanEmail}`
                  : 'E-mail oficial a ser publicado em breve pela organização.'}
              </p>
            </div>
            {hasEmail ? (
              <a
                href={mailtoUrl}
                className="gold-metallic-btn mt-6 inline-flex items-center justify-center rounded-md px-5 py-3 text-xs font-bold tracking-[0.06em]"
              >
                Enviar mensagem pelo Gmail
              </a>
            ) : (
              <p className="mt-6 text-xs text-gold-700">Canal oficial</p>
            )}
          </div>

          <div className="royal-panel flex flex-col justify-between rounded-xl p-7">
            <div>
              <Instagram className="h-6 w-6 text-gold-600" aria-hidden="true" />
              <h3 className="mt-4 font-display text-lg font-bold text-obsidian-900">
                Instagram
              </h3>
              <p className="mt-2 text-sm text-obsidian-800">
                {hasInstagram
                  ? `Acompanhe novidades e bastidores: ${instaHandleDisplay}`
                  : 'Perfil oficial a ser divulgado em breve pela organização.'}
              </p>
            </div>
            {hasInstagram ? (
              <a
                href={instaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="gold-outline-btn mt-6 inline-flex items-center justify-center rounded-md px-5 py-3 text-xs font-semibold tracking-[0.06em]"
              >
                Seguir no Instagram
              </a>
            ) : (
              <p className="mt-6 text-xs text-gold-700">Redes sociais oficiais</p>
            )}
          </div>

          <div className="royal-panel flex flex-col justify-between rounded-xl p-7">
            <div>
              <MapPin className="h-6 w-6 text-gold-600" aria-hidden="true" />
              <h3 className="mt-4 font-display text-lg font-bold text-obsidian-900">
                Localização
              </h3>
              <p className="mt-2 text-sm font-medium text-obsidian-900">
                {settings.locationCity || 'Porto Alegre – RS'}
              </p>
              <p className="mt-1 text-xs text-gold-700">
                {settings.locationVenue
                  ? settings.locationVenue
                  : 'Arena oficial a ser anunciada pela organização'}
              </p>
            </div>

            <p className="mt-6 text-xs text-gold-700">Porto Alegre – RS</p>
          </div>
        </div>
      </div>
    </section>
  );
}
