import { useState } from 'react';
import { Award, MapPin, ShieldCheck, Trophy, Users } from 'lucide-react';
import { ASSETS } from '../assets';

const PILLARS = [
  {
    number: '01',
    title: 'Futebol 7',
    description:
      'Formato dinâmico, intenso e técnico que valoriza posse de bola, ritmo e espetáculo em campo reduzido.',
    icon: Trophy,
  },
  {
    number: '02',
    title: 'Idade mínima de 18 anos',
    description:
      'Competição adulta com validação obrigatória de idade no ato da inscrição para integridade esportiva.',
    icon: ShieldCheck,
  },
  {
    number: '03',
    title: 'Porto Alegre – RS',
    description:
      'Sediada na capital gaúcha, reunindo equipes da cidade e da região metropolitana em estrutura profissional.',
    icon: MapPin,
  },
  {
    number: '04',
    title: 'Competição organizada',
    description:
      'Tabela, resultados, artilharia, cartões e regulamento centralizados com gestão transparente.',
    icon: Award,
  },
  {
    number: '05',
    title: 'Valorização dos atletas',
    description:
      'Premiações coletivas e individuais pensadas para reconhecer quem faz a diferença dentro de campo.',
    icon: Users,
  },
  {
    number: '06',
    title: 'Espírito esportivo',
    description:
      'Respeito às regras, aos adversários e à arbitragem como pilares inegociáveis de cada partida.',
    icon: ShieldCheck,
  },
] as const;

export function AboutSection() {
  const [imgError, setImgError] = useState(false);

  return (
    <section id="sobre" className="relative bg-ivory-100 py-24 sm:py-28">
      <div className="royal-divider mx-auto max-w-[1280px]" />

      <div className="mx-auto mt-20 max-w-[1280px] px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-stretch gap-12 lg:grid-cols-12 lg:gap-14">
          <div className="flex flex-col justify-between lg:col-span-6">
            <div>
              <p className="text-xs font-semibold tracking-[0.2em] text-gold-700">
                Sobre a organização
              </p>
              <h2
                className="mt-3 font-display text-balance font-bold tracking-[0.03em] gold-gradient-text"
                style={{ fontSize: 'clamp(1.75rem, 3.2vw, 2.75rem)', lineHeight: 1.16 }}
              >
                Excelência, organização e grandeza em cada disputa
              </h2>
              <p className="mt-6 text-base leading-relaxed text-obsidian-850">
                A <strong className="font-bold text-obsidian-950">Royal Cup POA</strong>{' '}
                nasce com o compromisso de profissionalizar a experiência do
                futebol amador em Porto Alegre. Cada detalhe — da abertura das
                inscrições à grande final — é conduzido com rigor organizacional,
                competitividade real e respeito absoluto aos atletas.
              </p>
              <p className="mt-4 text-base leading-relaxed text-obsidian-800">
                Mais do que reunir equipes em quadra, construímos um palco
                esportivo à altura da paixão pelo Futebol 7 gaúcho: ambiente
                imponente, informações transparentes em tempo real e proteção
                integral dos dados pessoais dos participantes.
              </p>
            </div>

            <div className="mt-10 border-t border-gold-300/70 pt-6">
              <p className="font-display text-sm font-semibold tracking-[0.12em] text-gold-800">
                Royal Cup Poa: Onde o futebol Coroa Os Seus Campeões.
              </p>
            </div>
          </div>

          <div className="relative lg:col-span-6">
            <div className="relative h-full min-h-[320px] overflow-hidden rounded-xl border border-gold-400/60 bg-obsidian-950 shadow-lg">
              {!imgError ? (
                <img
                  src={ASSETS.aboutAthletesGold}
                  alt="Atletas de Futebol 7 entrando em campo iluminado sob refletores dourados"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="h-full w-full object-cover object-center"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center p-10 text-center">
                  <Trophy className="h-12 w-12 text-gold-300" aria-hidden="true" />
                  <p className="mt-4 font-display text-lg text-gold-200">
                    Royal Cup POA
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mt-16 grid grid-cols-1 gap-x-8 gap-y-10 border-t border-gold-300/65 pt-14 sm:grid-cols-2 lg:grid-cols-3">
          {PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <div key={pillar.number} className="flex flex-col">
                <div className="flex items-center gap-3 text-gold-700">
                  <Icon className="h-4 w-4 shrink-0 text-gold-600" aria-hidden="true" />
                  <span className="font-mono text-xs font-semibold tabular-nums tracking-[0.14em]">
                    {pillar.number}
                  </span>
                </div>
                <h3 className="mt-3 font-display text-lg font-bold text-obsidian-900">
                  {pillar.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-obsidian-800">
                  {pillar.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
