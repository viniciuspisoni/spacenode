'use client'

import type { CSSProperties } from 'react'
import { useInstallApp } from './useInstallApp'
import InstallHelpDialog from './InstallHelpDialog'

/**
 * Gatilho de instalação sem aparência própria — quem monta decide o visual
 * (`className` para contextos com styled-jsx, `style` para os que usam estilo
 * inline). Serve a landing e o login; dentro do /app o ponto de entrada é o
 * InstallAppItem, que tem a métrica da sidebar.
 *
 * Toda a decisão de mostrar/esconder e o que fazer no clique vem do hook
 * compartilhado — aqui não há regra nenhuma.
 */
export default function InstallLink({
  className,
  style,
  label = 'Instalar app',
}: {
  className?: string
  style?: CSSProperties
  label?: string
}) {
  const { mode, install, helpOpen, closeHelp } = useInstallApp()

  if (mode === 'hidden') return null

  return (
    <>
      <button
        type="button"
        onClick={install}
        className={className}
        style={style}
        title="Instalar o SpaceNode como aplicativo"
      >
        {label}
      </button>
      {helpOpen && <InstallHelpDialog onClose={closeHelp} />}
    </>
  )
}
