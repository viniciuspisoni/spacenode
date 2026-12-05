'use client'

// Blocos 3D 3.0 · visualizador. three.js puro (como o clássico), carregado
// via next/dynamic { ssr: false }.
//
// Mostra o bloco como ele vai entrar no projeto: apoiado no chão, com sombra
// de contato, e com as vistas que o arquiteto confere (3D, Frente, Planta,
// Lateral). As três vistas técnicas usam câmera ortográfica, sem giro: é a
// elevação de verdade. A escala por eixo acompanha as medidas ajustadas na
// tela, ao vivo, sem baixar nada de novo.
//
// O GLB chega em bytes (a tela já os tem para montar os downloads) e segue a
// convenção do glTF: Y para cima, frente para +Z, origem no chão.

import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import st from './Blocos3D.module.css'

export type BlockView = '3d' | 'frente' | 'planta' | 'lateral'

export interface BlockViewerProps {
  /** GLB leve (bytes). Trocar recarrega a cena. */
  glb: Uint8Array
  /** Escala por eixo, já na orientação final: largura, profundidade, altura. */
  scale?: { width: number; depth: number; height: number }
  /** Quartos de volta na frente (0–3), no mesmo sentido do rotateZ da malha. */
  turns?: number
  view: BlockView
  /** Caixa envolvente (as medidas que o bloco ocupa). */
  showBox?: boolean
}

interface Rig {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  persp: THREE.PerspectiveCamera
  ortho: THREE.OrthographicCamera
  controls: OrbitControls
  holder: THREE.Group
  box: THREE.Box3Helper
  ground: THREE.Mesh
  sun: THREE.DirectionalLight
  camera: THREE.Camera
  loaded: boolean
}

export default function BlockViewer({ glb, scale, turns, view, showBox = false }: BlockViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const rigRef = useRef<Rig | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')

  // Cena: uma por GLB.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    setPhase('loading')
    let disposed = false
    let raf = 0

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    container.appendChild(renderer.domElement)
    Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block' })

    const scene = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(renderer)
    const roomEnv = new RoomEnvironment()
    const envTarget = pmrem.fromScene(roomEnv, 0.04)
    scene.environment = envTarget.texture

    const sun = new THREE.DirectionalLight(0xffffff, 1.1)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.bias = -0.0005
    scene.add(sun, sun.target)

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShadowMaterial({ opacity: 0.22 }),
    )
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    scene.add(ground)

    const holder = new THREE.Group()
    scene.add(holder)
    const box = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(0x8a8a86))
    box.visible = false
    scene.add(box)

    const persp = new THREE.PerspectiveCamera(35, 1, 0.01, 1000)
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000)
    const controls = new OrbitControls(persp, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.addEventListener('start', () => { controls.autoRotate = false })
    // A tela rola: a roda sozinha passa para a página e o zoom fica no Ctrl/⌘ +
    // roda (a pinça do trackpad chega como roda com ctrlKey). Parar o evento na
    // captura, no pai, impede que ele chegue ao listener do OrbitControls.
    const onWheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation() }
    container.addEventListener('wheel', onWheel, { capture: true })

    const rig: Rig = { renderer, scene, persp, ortho, controls, holder, box, ground, sun, camera: persp, loaded: false }
    rigRef.current = rig

    const resize = () => {
      const w = container.clientWidth, h = container.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h, false)
      persp.aspect = w / h
      persp.updateProjectionMatrix()
      fitOrtho(rig, w / h)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(container)

    new GLTFLoader().parse(
      glb.slice().buffer as ArrayBuffer,
      '',
      gltf => {
        if (disposed) return
        gltf.scene.traverse(o => {
          const m = o as THREE.Mesh
          if (m.isMesh) { m.castShadow = true; m.receiveShadow = true }
        })
        holder.add(gltf.scene)
        rig.loaded = true
        setPhase('ready')
      },
      err => {
        if (disposed) return
        console.error('[BlockViewer] GLB inválido:', err)
        setPhase('error')
      },
    )

    const tick = () => {
      raf = requestAnimationFrame(tick)
      controls.update()
      renderer.render(scene, rig.camera)
    }
    tick()

    return () => {
      disposed = true
      rigRef.current = null
      cancelAnimationFrame(raf)
      observer.disconnect()
      container.removeEventListener('wheel', onWheel, { capture: true })
      controls.dispose()
      envTarget.dispose()
      roomEnv.dispose()
      pmrem.dispose()
      scene.traverse(obj => {
        const mesh = obj as THREE.Mesh
        if (mesh.geometry) mesh.geometry.dispose()
        const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
        for (const mat of mats) {
          for (const value of Object.values(mat)) if (value instanceof THREE.Texture) value.dispose()
          mat.dispose()
        }
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [glb])

  // Escala, vista e caixa: mexem na cena que já existe.
  const sw = scale?.width ?? 1, sd = scale?.depth ?? 1, sh = scale?.height ?? 1
  const q = (((turns ?? 0) % 4) + 4) % 4
  useEffect(() => {
    const rig = rigRef.current
    if (!rig || phase !== 'ready') return
    // A escala do three vale nos eixos do próprio modelo (antes do giro): com
    // quarto de volta ímpar, a largura final é a profundidade original.
    // glTF: x = largura, y = altura, z = profundidade. Girar em +Y aqui é o
    // mesmo que o rotateZ da malha canônica (Z para cima, frente −Y).
    rig.holder.rotation.y = (q * Math.PI) / 2
    if (q % 2) rig.holder.scale.set(sd, sh, sw)
    else rig.holder.scale.set(sw, sh, sd)
    rig.holder.updateMatrixWorld(true)
    const bbox = new THREE.Box3().setFromObject(rig.holder)
    rig.box.box.copy(bbox)
    rig.box.visible = showBox
    frame(rig, bbox, view)
  }, [phase, sw, sd, sh, q, view, showBox])

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0 }}>
      {phase === 'ready' && view === '3d' && (
        <span className={st.viewerHint}>Arraste para girar · Ctrl + rolagem aproxima</span>
      )}
      {phase === 'loading' && (
        <div style={S.center}>
          <div className={st.spinner} />
          <span style={S.note}>Carregando o bloco…</span>
        </div>
      )}
      {phase === 'error' && (
        <div style={S.center}>
          <span style={{ ...S.note, color: 'var(--color-error)' }}>
            Não deu para mostrar o bloco aqui. Os downloads continuam funcionando.
          </span>
        </div>
      )}
    </div>
  )
}

function fitOrtho(rig: Rig, aspect: number) {
  const half = (rig.ortho.top - rig.ortho.bottom) / 2 || 1
  rig.ortho.left = -half * aspect
  rig.ortho.right = half * aspect
  rig.ortho.updateProjectionMatrix()
}

function frame(rig: Rig, bbox: THREE.Box3, view: BlockView) {
  const size = bbox.getSize(new THREE.Vector3())
  const center = bbox.getCenter(new THREE.Vector3())
  const radius = Math.max(size.length() / 2, 0.01)
  const span = Math.max(size.x, size.y, size.z, 0.01)

  // Chão e sol do tamanho do bloco.
  rig.ground.scale.set(span * 6, span * 6, 1)
  rig.ground.position.set(center.x, 0, center.z)
  rig.sun.position.set(center.x + span * 1.2, span * 3, center.z + span * 1.6)
  rig.sun.target.position.set(center.x, 0, center.z)
  const cam = rig.sun.shadow.camera
  cam.left = -span * 1.5; cam.right = span * 1.5; cam.top = span * 1.5; cam.bottom = -span * 1.5
  cam.near = 0.01; cam.far = span * 8
  cam.updateProjectionMatrix()

  const controls = rig.controls
  const canvas = rig.renderer.domElement
  const aspect = (canvas.clientWidth || 1) / (canvas.clientHeight || 1)

  if (view === '3d') {
    const p = rig.persp
    const dist = (radius / Math.sin((p.fov * Math.PI) / 360)) * 1.05
    p.up.set(0, 1, 0)
    const dir = new THREE.Vector3(0.62, 0.42, 0.95).normalize()
    p.position.copy(center).addScaledVector(dir, dist)
    p.near = dist / 100; p.far = dist * 100
    p.updateProjectionMatrix()
    controls.object = p
    controls.enableRotate = true
    controls.autoRotate = false
    controls.minDistance = dist * 0.3
    controls.maxDistance = dist * 4
    controls.target.copy(center)
    rig.camera = p
  } else {
    // Elevações: câmera ortográfica no eixo, enquadrando a face com folga.
    const o = rig.ortho
    const [w, h] = view === 'frente' ? [size.x, size.y] : view === 'lateral' ? [size.z, size.y] : [size.x, size.z]
    const half = Math.max(h / 2, w / 2 / aspect) * 1.25
    o.top = half; o.bottom = -half
    o.zoom = 1
    fitOrtho(rig, aspect)
    const far = span * 10
    o.near = 0.001; o.far = far * 2
    if (view === 'frente') { o.up.set(0, 1, 0); o.position.set(center.x, center.y, center.z + far) }
    if (view === 'lateral') { o.up.set(0, 1, 0); o.position.set(center.x + far, center.y, center.z) }
    if (view === 'planta') { o.up.set(0, 0, -1); o.position.set(center.x, center.y + far, center.z) }
    o.lookAt(center)
    o.updateProjectionMatrix()
    controls.object = o
    controls.enableRotate = false
    controls.autoRotate = false
    controls.target.copy(center)
    rig.camera = o
  }
  controls.update()
}

const S: Record<string, React.CSSProperties> = {
  center: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, textAlign: 'center', padding: 24 },
  // Cor herdada do palco (Blocos3D.module.css → .viewer), nos dois temas.
  note: { fontSize: 13, color: 'inherit' },
}
