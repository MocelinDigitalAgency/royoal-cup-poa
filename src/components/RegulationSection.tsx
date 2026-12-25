import { Download, FileText, Lock } from 'lucide-react';
import type { TournamentSettings } from '../types';
import { isSafePdfUrlOrData } from '../lib/validation';

interface RegulationSectionProps {
  settings: TournamentSettings;
  onOpenPrivacy: () => void;
}

export function RegulationSection({
  settings,
  onOpenPrivacy,
}: RegulationSectionProps) {
  const pdfHref = settings.regulationPdfDataUrl
    ? settings.regulationPdfDataUrl
    : settings.regulationPdfUrl;
  const hasValidPdf = Boolean(pdfHref) && isSafePdfUrlOrData(pdfHref);
  const isDataUrl = Boolean(settings.regulationPdfDataUrl);

  return (
    <section
      id="regulamento"
      className="relative bg-white py-24 sm:py-28 scroll-mt-16"
    >
      <div className="royal-divider mx-auto max-w-[1280px]" />

      <div className="mx-auto mt-20 max-w-[1280px] px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <p className="text-xs font-semibold tracking-[0.2em] text-gold-700">
              Documento oficial
            </p>
            <h2
              className="mt-3 font-display text-balance font-bold tracking-[0.03em] gold-gradient-text"
              style={{ fontSize: 'clamp(1.75rem, 3vw, 2.5rem)', lineHeight: 1.18 }}
            >
              {settings.regulationTitle || 'Regulamento Oficial Royal Cup POA'}
            </h2>
            {settings.regulationUpdatedAt && (
              <p className="mt-2 text-xs text-gold-700">
                Última atualização:{' '}
                {new Date(settings.regulationUpdatedAt).toLocaleDateString('pt-BR')}
              </p>
            )}
            <p className="mt-5 text-sm leading-relaxed text-obsidian-800">
              {settings.regulationSummary}
            </p>

            <div className="royal-panel mt-8 rounded-xl bg-ivory-100/50 p-6">
              <div className="flex items-start gap-3">
                <FileText
                  className="mt-0.5 h-5 w-5 shrink-0 text-gold-700"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-sm font-bold text-obsidian-900">
                    Versão oficial em PDF
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-obsidian-800">
                    {hasValidPdf
                      ? settings.regulationPdfName || 'Regulamento Royal Cup POA.pdf'
                      : 'Arquivo PDF ainda não disponibilizado pela organização.'}
                  </p>
                </div>
              </div>

              {hasValidPdf ? (
                <a
                  href={pdfHref}
                  download={
                    isDataUrl
                      ? settings.regulationPdfName || 'regulamento-royal-cup-poa.pdf'
                      : undefined
                  }
                  target={isDataUrl ? undefined : '_blank'}
                  rel={isDataUrl ? undefined : 'noopener noreferrer'}
                  className="gold-metallic-btn mt-5 inline-flex w-full items-center justify-center gap-2 rounded-md px-5 py-3 text-xs font-bold tracking-[0.06em]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Baixar regulamento em PDF</span>
                </a>
              ) : (
                <p className="mt-4 border-t border-gold-300/60 pt-3 text-xs text-gold-700">
                  O arquivo oficial será publicado nesta seção pela organização
                  da Royal Cup POA.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenPrivacy}
              className="mt-5 inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-gold-800 underline decoration-gold-400 underline-offset-4 transition-colors hover:text-obsidian-950"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Consultar Política de Privacidade (LGPD)</span>
            </button>
          </div>

          <div className="lg:col-span-7">
            <div className="royal-panel rounded-xl p-6 sm:p-8">
              <h3 className="font-display text-lg font-bold text-obsidian-900">
                Diretrizes publicadas
              </h3>

              {settings.regulationArticles.length === 0 ? (
                <div className="mt-6 space-y-5 border-t border-gold-300/60 pt-6 text-sm text-obsidian-800">
                  <div>
                    <h4 className="font-display text-sm font-bold text-obsidian-900">
                      Elegibilidade e documentação
                    </h4>
                    <p className="mt-1 leading-relaxed text-obsidian-800">
                      A competição é destinada exclusivamente a atletas com idade
                      mínima de 18 anos completos. Cada atleta pode utilizar
                      apenas uma numeração exclusiva por equipe.
                    </p>
                  </div>
                  <div>
                    <h4 className="font-display text-sm font-bold text-obsidian-900">
                      Publicação completa pela organização
                    </h4>
                    <p className="mt-1 leading-relaxed text-obsidian-800">
                      Os artigos detalhados sobre tempo de jogo, substituições,
                      disciplina, cartões e critérios de desempate serão
                      publicados oficialmente nesta página e no PDF para download.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="mt-6 divide-y divide-ivory-200 border-t border-gold-300/60">
                  {settings.regulationArticles.map((article, idx) => (
                    <article key={article.id} className="py-5">
                      <h4 className="font-display text-sm font-bold text-obsidian-900">
                        <span className="mr-2 font-mono text-gold-700">
                          {String(idx + 1).padStart(2, '0')}.
                        </span>
                        {article.title}
                      </h4>
                      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-obsidian-800">
                        {article.content}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
