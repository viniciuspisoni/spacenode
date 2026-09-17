import { LEGAL_CNPJ, LEGAL_NAME, SUPPORT_EMAIL, SUPPORT_WHATSAPP_URL } from '@/lib/support'
import { Brandmark } from '@/components/brand'
import Link from 'next/link'
import InstallLink from '@/components/pwa/InstallLink'

export default function Footer() {
  return (
    <footer className="spn-footer">
      <div className="spn-footer-brand">
        <Link href="/" aria-label="SpaceNode — início" className="spn-footer-logo">
          <Brandmark size={32} />
        </Link>
        <span>SpaceNode · 2026 · {LEGAL_NAME} · CNPJ {LEGAL_CNPJ}</span>
      </div>

      <div className="spn-footer-links">
        <a href="/sketchup">PLUGIN SKETCHUP</a>
        {/* Vizinho do plugin porque é a mesma intenção — levar o SpaceNode
            para dentro do computador. Só existe quando o navegador de fato
            oferece instalação e o app ainda não está instalado. */}
        <InstallLink className="spn-install-link" label="INSTALAR APP" />
        <a href="/termos">TERMOS</a>
        <a href="/privacidade">PRIVACIDADE</a>
        <a href={`mailto:${SUPPORT_EMAIL}`}>CONTATO</a>
        <a href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer">WHATSAPP</a>
        <a href="https://instagram.com/spacenode.app" target="_blank" rel="noopener noreferrer">INSTAGRAM</a>
      </div>

      <style jsx>{`
        .spn-footer {
          position: relative;
          z-index: 1;
          padding: 32px 40px;
          border-top: 0.5px solid var(--glass-line);
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 16px;
          color: var(--color-text-tertiary);
        }
        .spn-footer-brand {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 12px;
          font-size: 11px;
          letter-spacing: -0.01em;
          font-weight: 400;
        }
        .spn-footer-logo { color: var(--color-text-primary); }
        .spn-footer-links {
          display: flex;
          gap: 24px;
          font-size: 10px;
          letter-spacing: 0.18em;
          text-transform: uppercase;
          font-weight: 500;
        }
        .spn-footer-links a {
          transition: color 0.2s;
          cursor: pointer;
        }
        .spn-footer-links a:hover {
          color: var(--color-text-primary);
        }
        /* O gatilho de instalação é <button> e vem de outro componente — o
           styled-jsx não o alcança sem :global(), e o <button> não herda do
           contêiner o que o <a> herda. letter-spacing e text-transform
           precisam ser explícitos: o reset do Tailwind zera os dois em
           button, e sem eles o item sai em caixa baixa e sem tracking no
           meio de vizinhos versalete. (Sem crase neste comentário: ele vive
           dentro do template literal do styled-jsx.) */
        .spn-footer-links :global(.spn-install-link) {
          font: inherit;
          letter-spacing: inherit;
          text-transform: inherit;
          background: none;
          border: 0;
          padding: 0;
          color: inherit;
          transition: color 0.2s;
          cursor: pointer;
        }
        .spn-footer-links :global(.spn-install-link:hover) {
          color: var(--color-text-primary);
        }

        @media (max-width: 768px) {
          .spn-footer-brand { align-items: center; }
          .spn-footer {
            flex-direction: column;
            padding: 28px 20px 120px;
            gap: 20px;
            text-align: center;
          }
          .spn-footer-links {
            gap: 14px 20px;
            flex-wrap: wrap;
            justify-content: center;
          }
        }
      `}</style>
    </footer>
  );
}
