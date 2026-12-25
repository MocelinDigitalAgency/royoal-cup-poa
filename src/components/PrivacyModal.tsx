import { ShieldCheck, X } from 'lucide-react';

interface PrivacyModalProps {
  open: boolean;
  onClose: () => void;
}

export function PrivacyModal({ open, onClose }: PrivacyModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lgpd-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-obsidian-950/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="royal-panel relative max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 sm:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-gold-300/60 pb-4">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 text-gold-600" aria-hidden="true" />
            <h2
              id="lgpd-title"
              className="font-display text-lg font-bold text-obsidian-900"
            >
              Política de Privacidade (LGPD)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar política de privacidade"
            className="cursor-pointer rounded-md border border-gold-300 bg-white p-1.5 text-gold-700 transition-colors hover:border-gold-600 hover:text-obsidian-950"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-6 space-y-5 text-sm leading-relaxed text-obsidian-800">
          <p>
            A <strong className="text-obsidian-950">Royal Cup POA</strong> trata os
            dados pessoais dos atletas em conformidade com a Lei Geral de
            Proteção de Dados Pessoais (Lei nº 13.709/2018 – LGPD).
          </p>

          <div>
            <h3 className="font-display text-sm font-bold text-obsidian-900">
              1. Dados coletados
            </h3>
            <p className="mt-1">
              No formulário de inscrição são solicitados nome completo, idade
              (para comprovação de maioridade mínima de 18 anos), número de
              celular com DDD, número da camiseta e equipe representada.
            </p>
          </div>

          <div>
            <h3 className="font-display text-sm font-bold text-obsidian-900">
              2. Finalidade e restrição de exibição pública
            </h3>
            <p className="mt-1">
              Os dados são utilizados exclusivamente para gestão das inscrições,
              validação de elenco, comunicação oficial da organização e controle
              de numeração das equipes. Números de telefone e informações
              pessoais nunca são exibidos publicamente nas páginas do site.
            </p>
          </div>

          <div>
            <h3 className="font-display text-sm font-bold text-obsidian-900">
              3. Armazenamento e segurança
            </h3>
            <p className="mt-1">
              O acesso à gestão administrativa é restrito aos organizadores
              autorizados mediante autenticação verificada no servidor.
            </p>
          </div>

          <div>
            <h3 className="font-display text-sm font-bold text-obsidian-900">
              4. Direitos do titular
            </h3>
            <p className="mt-1">
              O atleta pode solicitar correção, atualização ou exclusão de seus
              dados pessoais a qualquer momento através dos canais oficiais de
              contato da Royal Cup POA.
            </p>
          </div>
        </div>

        <div className="mt-8 flex justify-end border-t border-gold-300/60 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="gold-metallic-btn cursor-pointer rounded-md px-6 py-2.5 text-xs font-bold tracking-[0.06em]"
          >
            Entendi
          </button>
        </div>
      </div>
    </div>
  );
}
