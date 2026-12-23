import { Brandmark } from './Brandmark';

type LogoProps = {
  /** Altura do símbolo na assinatura oficial. */
  symbolSize?: number;
  color?: string;
  /** Encaixe na grade de pixel e borda lisa (ver Brandmark). */
  snap?: boolean;
  className?: string;
};

/** Compatibilidade para consumidores anteriores da assinatura horizontal. */
export function Logo({ symbolSize = 36, color = 'currentColor', snap, className }: LogoProps) {
  return (
    <span className={className} style={{ color, display: 'inline-flex' }}>
      <Brandmark size={symbolSize} snap={snap} />
    </span>
  );
}
