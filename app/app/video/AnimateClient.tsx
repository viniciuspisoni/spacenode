'use client'

// Animar 3.0 — root client.
//
// Duas camadas de IA por trás de uma tela simples:
//   1. Leitura  — visão lê a imagem (espaço, o que pode se mover, âncoras)
//                 e pré-escolhe o movimento. Grátis.
//   2. Animação — o take vira um brief arquitetônico e vai para o melhor
//                 motor de imagem→vídeo do momento, numa fila durável.
//
// Casca: `.spn-tool` do kit de vidro (painel à esquerda, palco à direita).

import { useEffect, useRef, useState } from 'react'
import { useAmbient } from '@/components/app/glass'
import { EditV2ImportModal } from '@/components/editar/EditV2ImportModal'
import { toMediaProxyUrl } from '@/lib/storage/media-url'
import { isTakeId } from '@/lib/video/direction/takes'
import { isDurationId, isFormatId } from '@/lib/video/direction/engines'
import AnimateHeader from './_components/AnimateHeader'
import AnimarPanel from './_components/AnimarPanel'
import AnimarStage from './_components/AnimarStage'
import VideoHistoryCarousel, { type VideoHistoryItem } from './_components/VideoHistoryCarousel'
import { useAnimar } from './_hooks/useAnimar'
import { useImageUpload } from './_hooks/useImageUpload'

interface AnimateClientProps {
  initialCredits: number
  initialSourceUrl?: string | null
}

function imageSize(preview: string): Promise<{ w: number; h: number }> {
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve({ w: img.naturalWidth || 16, h: img.naturalHeight || 9 })
    img.onerror = () => resolve({ w: 16, h: 9 })
    img.src = preview
  })
}

export default function AnimateClient({ initialCredits, initialSourceUrl }: AnimateClientProps) {
  const { state, dispatch, setImage, clear, generate, nodeCost } = useAnimar(initialCredits)
  const [importOpen, setImportOpen] = useState(false)
  const importedRef = useRef<string | null>(null)

  useAmbient(state.imagePreview ?? state.result?.inputUrl ?? null)

  async function handleImage(file: File, preview: string) {
    const size = await imageSize(preview)
    void setImage(file, preview, size)
  }

  const { loadFile } = useImageUpload({
    onLoaded: r => void handleImage(r.file, r.preview),
    onError: message => dispatch({ type: 'error', message }),
  })

  async function importFromHistory(url: string) {
    setImportOpen(false)
    try {
      const res = await fetch(toMediaProxyUrl(url) ?? url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const type = blob.type.startsWith('image/') ? blob.type : 'image/jpeg'
      loadFile(new File([blob], `historico.${type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'jpg'}`, { type }))
    } catch (error) {
      console.error('[Animar] import do histórico falhou:', error)
      dispatch({ type: 'error', message: 'Não foi possível importar esta imagem. Baixe o arquivo e envie manualmente.' })
    }
  }

  // Deep link (?source=) vindo do Renderizar, do histórico ou do plugin.
  useEffect(() => {
    if (!initialSourceUrl || importedRef.current === initialSourceUrl) return
    importedRef.current = initialSourceUrl
    const frame = requestAnimationFrame(() => void importFromHistory(initialSourceUrl))
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSourceUrl])

  // Card do carrossel: abre o vídeo no palco (player + baixar) e deixa o
  // painel com a mesma configuração, pronta para outro take.
  function openFromHistory(item: VideoHistoryItem) {
    const s = item.settings
    const duration = (s?.duration ?? item.lighting ?? '').replace(/s$/, '')
    if (state.phase === 'generating' || !item.output_url || item.status === 'failed') {
      dispatch({
        type: 'reuse',
        take: isTakeId(s?.camera_motion) ? s.camera_motion : undefined,
        format: isFormatId(s?.aspect_ratio) ? s.aspect_ratio : undefined,
        duration: isDurationId(duration) ? duration : undefined,
      })
      return
    }
    dispatch({
      type: 'success',
      result: {
        outputUrl: item.output_url,
        inputUrl: item.input_url,
        take: s?.camera_motion ?? '',
        format: s?.aspect_ratio ?? '16:9',
        duration: duration || '5',
        nodesCharged: item.cost_credits,
        historyId: item.id,
      },
    })
  }

  // "Novo take" sobre um vídeo reaberto (sem imagem carregada): traz de volta
  // a imagem de origem para gerar de novo.
  function newTake() {
    if (state.imageFile || !state.result?.inputUrl) {
      dispatch({ type: 'back' })
      return
    }
    void importFromHistory(state.result.inputUrl)
  }

  return (
    <div className="spn-animar-shell" style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      <AnimateHeader />

      <div className="spn-tool">
        <AnimarPanel state={state} dispatch={dispatch} nodeCost={nodeCost} onGenerate={generate} />

        <div style={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <section className="spn-tool-stage spn-glass" style={{ flex: 1, alignItems: 'stretch' }}>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <AnimarStage
                state={state}
                onImage={(file, preview) => void handleImage(file, preview)}
                onImageError={message => dispatch({ type: 'error', message })}
                onPickFromHistory={() => setImportOpen(true)}
                onClear={clear}
                onBack={() => dispatch({ type: 'back' })}
                onNewTake={newTake}
              />
            </div>
          </section>

          <VideoHistoryCarousel
            key={`history-${state.generated}`}
            activeId={state.phase === 'success' ? state.result?.historyId ?? null : null}
            onOpen={openFromHistory}
          />
        </div>
      </div>

      <EditV2ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSelect={url => void importFromHistory(url)}
        includeUpscales
      />
    </div>
  )
}
