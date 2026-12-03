# frozen_string_literal: true

# SpaceNode para SketchUp — núcleo do plugin.
#
# Regras de arquitetura deste arquivo:
# - TODO HTTP via Sketchup::Http::Request (assíncrono, callback na main
#   thread). Nunca Thread.new: a API do SketchUp não é thread-safe e o GVL
#   pode congelar o request até o usuário mexer o mouse.
# - Referências dos requests ficam em @http_requests até o callback — sem
#   isso o GC mata o request no meio e o download falha em silêncio.
# - Sintaxe compatível com Ruby 2.5 (sem rescue inline em bloco do…end):
#   o gate de versão em runtime só funciona se o arquivo PARSEAR em
#   SketchUp antigo.
# - A imagem sobe por upload direto ao Storage (sign → PUT → sourceKey);
#   o corpo JSON da Vercel tem teto de 4,5 MB e responde 413 em texto puro.

require 'sketchup.rb'
require 'base64'
require 'json'
require 'securerandom'
require 'time'
require 'tmpdir'
require 'fileutils'
require 'uri'
# Barra flutuante nativa (Windows): janela própria com alfa por pixel.
require_relative 'glass_bar'
require_relative 'render3'

module SpaceNode
  module SketchUp
    extend self

    VERSION = '2.0.0'
    PREFERENCES_KEY = 'com.spacenode.sketchup'
    DEFAULT_API_BASE_URL = 'https://spacenode.app'
    MIN_SKETCHUP_MAJOR = 21          # Ruby 2.7+; recomendado 2024+
    CATALOG_TTL_SECONDS = 6 * 3600
    GENERATE_TIMEOUT_SECONDS = 320   # /api/generate tem maxDuration=300
    UPLOAD_TIMEOUT_SECONDS = 120     # sign/PUT/confirm (Sketchup::Http não tem timeout)
    DOWNLOAD_TIMEOUT_SECONDS = 180   # download_to_file (render/vídeo) — não tinha watchdog
    VIDEO_STAGE_TIMEOUT_SECONDS = 60 # GET do preview antes de animar (mesmo valor do quote do Ampliar)
    CATALOG_MIN_VERSION = 11         # cache em disco mais velho que isso é descartado (v11 = bloco render3)

    # Strings do Ruby visíveis no painel (etapas/erros centrais). O grosso da
    # UI é traduzido no dialog; mensagens vindas do SERVIDOR seguem em pt-BR.
    RB_STRINGS = {
      'pt' => {
        :capturing => 'Capturando a vista…',
        :sending => 'Enviando o projeto…',
        :sending_materials => 'Enviando materiais do modelo…',
        :generating => 'Gerando na SpaceNode…',
        :editing => 'Editando na SpaceNode…',
        :upscaling => 'Ampliando na SpaceNode…',
        :renewing => 'Renovando sessão…',
        :cancelled => 'Geração cancelada.',
        :view_restored => 'Vista do render restaurada.',
        :no_floor => 'Não achei piso abaixo da câmera pra medir a altura do olho.',
        :mirror_select_face => 'Selecione no SketchUp a face do espelho (ou vidro) e clique de novo.',
        :mirror_select_inside => 'Entre no grupo com dois cliques e selecione a FACE do espelho — não o grupo inteiro.',
        :mirror_marked => 'Face marcada como espelho — o reflexo entra em toda captura.',
        :mirror_marked_glass => 'Face marcada como vidro — reflexo suave, com o que há atrás visível.',
        :mirror_marked_n => '%d faces marcadas como espelho.',
        :mirror_marked_glass_n => '%d faces marcadas como vidro.',
        :mirror_over_limit => 'Cada plano vira um render extra na captura — acima de %d, só os %d primeiros entram. Limpe o que não for espelho em Fotografia.',
        :downloading => 'Baixando o render…',
        :style_no_seed => 'Este render não tem semente — gere um novo pra travar o estilo.',
        :scene_base_name => 'Vista',
        :batch_save_empty => 'Nenhuma imagem do lote pra salvar.',
        :batch_save_no_dir => 'Salve o arquivo .skp primeiro — as imagens vão pra uma pasta ao lado dele.',
        :batch_save_busy => 'Já estou salvando as imagens deste lote.',
        :batch_saved_n => '%d imagens salvas ao lado do projeto.',
        :batch_resume_empty => 'Não há cenas pendentes pra retomar.',
        :batch_resume_other_model => 'As cenas pendentes são de outro arquivo. Abra o projeto do lote pra retomar.',
        :edit_mask_failed => 'Não consegui enviar a área marcada — Inserir precisa dela. Tente marcar de novo.',
        :scene_no_model => 'Nenhum modelo aberto pra criar a cena.',
        :scene_failed => 'Não consegui criar a cena.',
        :tb_panel => 'SpaceNode',
        :tb_panel_hint => 'Abrir o painel da SpaceNode',
        :tb_capture => 'Capturar vista',
        :tb_capture_hint => 'Capturar a vista atual no painel da SpaceNode',
        :tb_generate => 'Gerar render',
        :tb_generate_hint => 'Gerar o render da vista atual com os ajustes do painel',
        :tb_scene => 'Nova cena',
        :tb_scene_hint => 'Criar uma cena do SketchUp com a vista atual',
        :tb_scene_done => 'Cena criada: %s',
        :tb_mirror => 'Marcar espelho',
        :tb_mirror_hint => 'Marcar a face selecionada como espelho (o reflexo entra na captura)',
        :tb_float => 'Barra flutuante',
        :tb_float_hint => 'Mostrar ou esconder a barra flutuante em vidro',
        :tb_open => 'Abrir SpaceNode',
        :tb_open_hint => 'Mostrar ou esconder a barra flutuante da SpaceNode com as ferramentas',
        :reconciling => 'Conexão instável — verificando se o render foi concluído…',
        :connect_first => 'Conecte sua conta SpaceNode primeiro.',
        :mask_select_something => 'Selecione no SketchUp o grupo, o componente ou as faces que quer revisar e toque de novo.',
        :mask_no_pixels => 'A seleção não aparece neste render: está fora do quadro ou totalmente coberta.',
        :mask_rendering => 'Calculando a área da seleção…',
        :mask_too_big => 'Seleção grande demais pra mapear (mais de 250 mil faces). Selecione só a peça.',
        :mask_no_imagerep => 'Esta versão do SketchUp não expõe a imagem renderizada (ImageRep) — a máscara por seleção exige 2018 ou superior.',
        :edit_reconciling => 'Confirmando a edição no servidor…',
        :edit_unconfirmed => 'Não foi possível confirmar a edição. Confira Revisões ou o Histórico do site antes de tentar de novo — os Nodes podem ter sido usados.',
        :edit_recovered => 'Edição recuperada do servidor — nada foi cobrado em dobro.',
        :busy => 'Já existe uma geração em andamento.',
        :session_expired => 'Sua sessão expirou. Conecte novamente.',
        :pairing_waiting => 'Confirme o código no navegador…',
        :pairing_expired => 'O código expirou. Clique em Conectar pra gerar outro.',
        :pairing_failed => 'Não foi possível conectar. Tente de novo.',
        :save_title => 'Salvar render',
        :notif_plan_ready => 'Planta humanizada pronta',
        :notif_render_ready => 'Render pronto',
        :notif_batch_ready => 'Cenas prontas',
        :plan_capturing => 'Desenhando a planta do modelo…',
        :plan_generating => 'Humanizando a planta na SpaceNode…',
        :plan_no_model => 'Nenhum modelo aberto no SketchUp.',
        :plan_empty => 'O modelo está vazio — não há planta pra desenhar.',
        :plan_failed => 'Não foi possível desenhar a planta do modelo.',
        :plan_no_catalog => 'Reconecte pra atualizar o catálogo da planta.',
        :plan_invalid => 'Opção de planta inválida. Feche e reabra o painel pra atualizar o catálogo.',
        :plan_lost => 'A planta demorou demais. Confira o Histórico antes de tentar de novo.',
        :animar_prep => 'Preparando o vídeo…',
        :animar_sending => 'Enviando o render…',
        :animating => 'Animando na SpaceNode…',
        :animar_eta => 'costuma levar ~%d min',
        :animar_reconciling => 'Conexão instável — verificando se o vídeo foi concluído…',
        :downloading_video => 'Baixando o vídeo…',
        :save_video_title => 'Salvar vídeo',
        :video_cancel_warn => 'Cancelado no painel — o vídeo pode já ter sido gerado e cobrado. Veja o Histórico no site.',
        :notif_video_ready => 'Vídeo pronto',
        :notif_video_failed => 'A animação falhou',
        :notif_open_panel => 'Abrir painel'
      },
      'en' => {
        :capturing => 'Capturing the view…',
        :sending => 'Uploading the project…',
        :sending_materials => 'Uploading model materials…',
        :generating => 'Rendering on SpaceNode…',
        :editing => 'Editing on SpaceNode…',
        :upscaling => 'Upscaling on SpaceNode…',
        :renewing => 'Renewing session…',
        :cancelled => 'Generation cancelled.',
        :view_restored => 'Render view restored.',
        :no_floor => 'No floor found below the camera to measure the eye height.',
        :mirror_select_face => 'Select the mirror (or glass) face in SketchUp and click again.',
        :mirror_select_inside => 'Double-click into the group and select the mirror FACE — not the whole group.',
        :mirror_marked => 'Face marked as a mirror — the reflection goes into every capture.',
        :mirror_marked_glass => 'Face marked as glass — soft reflection, with what is behind still visible.',
        :mirror_marked_n => '%d faces marked as mirrors.',
        :mirror_marked_glass_n => '%d faces marked as glass.',
        :mirror_over_limit => 'Each plane is one extra render in the capture — above %d, only the first %d are used. Clear what is not a mirror under Photography.',
        :downloading => 'Downloading the render…',
        :style_no_seed => 'This render has no seed — generate a new one to lock the style.',
        :scene_base_name => 'View',
        :batch_save_empty => 'No batch images to save.',
        :batch_save_no_dir => 'Save the .skp file first — the images go to a folder next to it.',
        :batch_save_busy => 'Already saving the images from this batch.',
        :batch_saved_n => '%d images saved next to the project.',
        :batch_resume_empty => 'No pending scenes to resume.',
        :batch_resume_other_model => 'The pending scenes belong to another file. Open the batch project to resume.',
        :edit_mask_failed => 'Could not upload the marked area — Insert needs it. Try marking it again.',
        :scene_no_model => 'No open model to create the scene in.',
        :scene_failed => 'Could not create the scene.',
        :tb_panel => 'SpaceNode',
        :tb_panel_hint => 'Open the SpaceNode panel',
        :tb_capture => 'Capture view',
        :tb_capture_hint => 'Capture the current view into the SpaceNode panel',
        :tb_generate => 'Generate render',
        :tb_generate_hint => 'Render the current view with the panel settings',
        :tb_scene => 'New scene',
        :tb_scene_hint => 'Create a SketchUp scene from the current view',
        :tb_scene_done => 'Scene created: %s',
        :tb_mirror => 'Mark mirror',
        :tb_mirror_hint => 'Mark the selected face as a mirror (the reflection goes into the capture)',
        :tb_float => 'Floating bar',
        :tb_float_hint => 'Show or hide the floating glass bar',
        :tb_open => 'Open SpaceNode',
        :tb_open_hint => 'Show or hide the SpaceNode floating bar with the tools',
        :reconciling => 'Unstable connection — checking if the render finished…',
        :connect_first => 'Connect your SpaceNode account first.',
        :mask_select_something => 'Select in SketchUp the group, component or faces you want to revise, then tap again.',
        :mask_no_pixels => 'The selection does not show in this render: it is outside the frame or fully hidden.',
        :mask_rendering => 'Computing the selection area…',
        :mask_too_big => 'Selection too large to map (over 250k faces). Select just the piece.',
        :mask_no_imagerep => 'This SketchUp version does not expose the rendered image (ImageRep) — selection masks need 2018 or newer.',
        :edit_reconciling => 'Confirming the edit on the server…',
        :edit_unconfirmed => 'Could not confirm the edit. Check Revisions or the site History before trying again — Nodes may have been used.',
        :edit_recovered => 'Edit recovered from the server — nothing was charged twice.',
        :busy => 'A generation is already running.',
        :session_expired => 'Your session expired. Connect again.',
        :pairing_waiting => 'Confirm the code in your browser…',
        :pairing_expired => 'The code expired. Click Connect to get a new one.',
        :pairing_failed => 'Could not connect. Try again.',
        :save_title => 'Save render',
        :notif_plan_ready => 'Humanised plan ready',
        :notif_render_ready => 'Render ready',
        :notif_batch_ready => 'Scenes ready',
        :plan_capturing => 'Drawing the plan from the model…',
        :plan_generating => 'Humanising the plan at SpaceNode…',
        :plan_no_model => 'No model open in SketchUp.',
        :plan_empty => 'The model is empty — there is no plan to draw.',
        :plan_failed => 'Could not draw the plan from the model.',
        :plan_no_catalog => 'Reconnect to refresh the plan catalogue.',
        :plan_invalid => 'Invalid plan option. Close and reopen the panel to refresh the catalogue.',
        :plan_lost => 'The plan took too long. Check History before trying again.',
        :animar_prep => 'Preparing the video…',
        :animar_sending => 'Uploading the render…',
        :animating => 'Animating on SpaceNode…',
        :animar_eta => 'usually takes ~%d min',
        :animar_reconciling => 'Unstable connection — checking if the video finished…',
        :downloading_video => 'Downloading the video…',
        :save_video_title => 'Save video',
        :video_cancel_warn => 'Cancelled in the panel — the video may already have been generated and charged. Check History on the site.',
        :notif_video_ready => 'Video ready',
        :notif_video_failed => 'The animation failed',
        :notif_open_panel => 'Open panel'
      }
    }.freeze

    # Lado maior da captura por resolução de saída. O servidor normaliza em
    # 4096 px — capturar menos que isso pra 2K/4K joga fora o sinal
    # geométrico que o motor de fidelidade precisa.
    CAPTURE_EDGE = { 'hd' => 2048, '2k' => 3072, '4k' => 4096 }.freeze
    # Teto do PNG da captura (a área render-source aceita 15 MiB; o servidor
    # reencoda qualquer source > 9 MiB em JPEG 4:4:4). Acima disso a vista é
    # re-renderizada em JPEG pelo encoder do SketchUp. Subir pra 15 MiB só
    # depois de medir o croma desse JPEG e o upload de 15 MiB em escritório
    # (README 1.9.0, "Não medido"); o painel já registra o formato enviado.
    SOURCE_PNG_MAX_BYTES = 14_000_000

    # ── Fotografia (0.8.0) ───────────────────────────────────────────────
    # Convenções: o fov do SketchUp é o ângulo VERTICAL (fov_is_height?);
    # "lente" no painel é a focal equivalente full-frame medida pela ALTURA
    # do sensor (24 mm) — f = 12 / tan(fov_v / 2). Isso bate com a lente real
    # num quadro 3:2 e evita o número inflado que o SketchUp mostra (ele usa
    # a LARGURA de 36 mm sobre o fov vertical: 35° viram "57 mm", quando na
    # foto isso é um 38 mm).
    PHOTO_SENSOR_HALF_HEIGHT_MM = 12.0
    PHOTO_LENS_RANGE_MM = (8.0..400.0)
    PHOTO_ASPECT_RANGE = (0.3..4.0)
    PHOTO_EYE_RANGE_M = (0.2..12.0)
    # Nivelar (2 pontos): inclinação mínima pra valer a pena e máxima que o
    # fov de 120° do SketchUp comporta com folga (fov' = fov + 2·inclinação).
    PHOTO_LEVEL_MIN_DEG = 0.5
    PHOTO_LEVEL_MAX_DEG = 40.0
    PHOTO_FOV_MAX_DEG = 118.0
    PHOTO_GUIDES = %w[none thirds golden center diagonals].freeze
    INCH_PER_M = 39.3700787
    # Medidas do ambiente (1.2.0): faixas de sanidade. Raio que não acerta
    # nada (vista externa) ou acerta fora da faixa não vira fato — medida
    # errada no prompt é pior que medida nenhuma.
    ROOM_RAY_RANGE_M = (0.4..40.0)
    ROOM_CEILING_RANGE_M = (1.8..20.0)

    # ── Planta do modelo (1.3.0) ──────────────────────────────────────────
    #
    # A Planta humanizada já existe no site, e lá ela exige que o usuário TENHA
    # a planta como imagem: exportar do CAD, achar o arquivo, subir. Quem está
    # dentro do SketchUp já tem o desenho — falta só olhar de cima.
    #
    # A captura é o que um arquiteto chama de planta: câmera no topo em
    # projeção PARALELA (sem fuga), corte horizontal 1,20 m acima do piso e
    # render em linha escondida. É a planta técnica que a rota espera.
    PLAN_RENDER_MODE = 1              # hidden line — planta é desenho de linha
    PLAN_MARGIN = 1.06                # folga em volta do pavimento
    PLAN_CUT_HEIGHT_M = 1.2
    PLAN_CAPTURE_OPTIONS = {
      'RenderMode' => PLAN_RENDER_MODE,
      'DisplaySectionPlanes' => false,  # o retângulo do plano sujaria o desenho
      'DisplaySectionCuts' => true,     # ...mas o CORTE tem que aparecer
      'SectionCutFilled' => true,       # parede cortada cheia: é o que lê como parede
      'EdgeType' => 0,
      'JitterEdges' => false,
      'ExtendLines' => false,
      'DrawDepthQue' => false,
      'DrawLineEnds' => false,
      'DisplayFog' => false,
      'HideConstructionGeometry' => true,
      'DisplayColorByLayer' => false,
      'DisplayWatermarks' => false,
      'DisplaySketchAxes' => false,
      'DisplayInstanceAxes' => false,
      'DisplayText' => false,
      'DisplayDims' => false
    }.freeze

    # ── Espelhos (0.9.0) ──────────────────────────────────────────────────
    # Reflexo calculado NA CAPTURA: câmera refletida pelo plano da face,
    # render do que ela vê (geometria atrás do plano escondida), recorte da
    # região do espelho e textura projetada na face — tudo dentro de uma
    # operação abortada no fim (nada fica no modelo, nunca envelhece).
    MIRROR_KINDS = %w[mirror glass].freeze
    MIRROR_ALPHA = { 'mirror' => 1.0, 'glass' => 0.45 }.freeze
    MIRROR_PLANE_EPS_IN = 0.4          # ~1 cm: coplanar/atrás = escondido no render refletido
    MIRROR_REFLECTION_EDGE = 2048      # lado maior do render refletido (o viewport mostra texturas até 1024)
    MIRROR_MAX_PER_CAPTURE = 6         # planos distintos por captura (um render cada)
    MIRROR_MAX_ENTITIES = 400_000      # teto da varredura de ocultação

    # Higiene de captura: opções que poluem a imagem que a IA vê (sketchy
    # edges, extensão de linha, névoa, guias, grade de seção). Salvas e
    # RESTAURADAS MANUALMENTE — RenderingOptions não entram em operações.
    # 'EdgeType' 0 = arestas padrão (1 = sketchy/NPR) — a chave
    # 'DisplaySketchEdges' NÃO existe em RenderingOptions. Sombras vivem em
    # ShadowInfo, não aqui.
    CLEAN_CAPTURE_OPTIONS = {
      'DisplaySectionPlanes' => false,
      'EdgeType' => 0,
      'JitterEdges' => false,
      'ExtendLines' => false,
      'DrawDepthQue' => false,
      'DrawLineEnds' => false,
      'DisplayFog' => false,
      'HideConstructionGeometry' => true,
      # v2 (0.6.0): a IA preserva EXATAMENTE o que vê — e com a fidelidade
      # sempre máxima, um estilo X-ray, cor por tag, cotas, textos, eixos ou
      # marca d'água na tela viram "parte do projeto" no render. Tudo isso
      # fica de fora só durante a captura; chave inexistente na versão é
      # pulada por apply_rendering_options (leitura nil).
      'Texture' => true,
      'ModelTransparency' => false,
      'DisplayColorByLayer' => false,
      'DisplayWatermarks' => false,
      'DisplaySketchAxes' => false,
      'DisplayInstanceAxes' => false,
      'DisplayText' => false,
      'DisplayDims' => false,
      # Corte preenchido quando o usuário JÁ exibe cortes (não forçamos
      # DisplaySectionCuts: ligar um corte que ele escondeu mudaria a cena).
      'SectionCutFilled' => true,
      # 1.9.0: a LINHA do corte (3 px por padrão) é o mesmo contorno preto que
      # o perfil de 3 px da 1.5.0 — só que em volta do quadro inteiro, em todo
      # interior visto em corte de parede. Fica em 1 px; o preenchimento
      # (SectionCutFilled) continua, porque parede cortada lê como parede.
      'SectionCutWidth' => 1,
      # ── Traço gráfico (1.5.0) ────────────────────────────────────────────
      # O PERFIL é o que fazia a IA devolver arquitetura com cara de desenho.
      # Medido no SketchUp 2026 (projeto real de escritório, mesma câmera,
      # recorte da torre): com perfil 3 px, 44,4% do recorte é pixel escuro;
      # desligando o perfil, 21,2% — e caixilho, paginação e linha de piso
      # continuam todos legíveis (a aresta FINA é que desenha o projeto).
      # Só o perfil sai: a aresta fica.
      'DrawSilhouettes' => false,
      'SilhouetteWidth' => 1,
      'DrawProfilesOnly' => false,
      # Arestas de trás / geometria oculta viram linha fantasma sobre a face.
      'DrawBackEdges' => false,
      'DrawHidden' => false,
      'DrawHiddenGeometry' => false,
      'DrawHiddenObjects' => false,
      # Nome da cena escrito sobre a vista — elemento auxiliar, não projeto.
      'ShowViewName' => false
      #
      # MEDIDO E REJEITADO (não mexer, o teste está no README):
      # - EdgeColorMode => 0: apaga o caixilho junto com o traço (44,4% → 1,3%
      #   de pixel escuro; a fachada vira um borrão claro). A cor da aresta é
      #   escolha do estilo do usuário e fica como está.
      # - AmbientOcclusion => true: `write_image` sai IDÊNTICO (luminância
      #   147,9 → 148,0). É efeito de viewport e não entra na captura.
      # - TransparencySort => 2: sem efeito nenhum na imagem.
      # - Sombras: NÃO são forçadas aqui. Elas vivem no ShadowInfo e são a
      #   intenção de luz do usuário (o preset de sol já cuida disso).
    }.freeze

    # RenderMode do SketchUp: 0 wireframe, 1 hidden line, 2 shaded,
    # 3 shaded with textures, 5 monochrome. A captura fotográfica é a 3 —
    # wireframe/hidden line/monochrome viram "render de linhas" se forem
    # pra IA. Aplicado só quando o modo atual for outro inteiro conhecido.
    PHOTO_RENDER_MODE = 3

    # Edge map nativo: hidden-line (RenderMode 1) da MESMA câmera — mapa de
    # arestas geometricamente exato pro condicionamento estrutural do backend.
    # Sombras são desligadas via ShadowInfo no bloco da captura do edge.
    EDGE_CAPTURE_OPTIONS = {
      'RenderMode' => 1,
      # 1.9.0: estilos "sem arestas" (fotográficos, estilo Enscape) são comuns
      # em escritório — neles o hidden-line saía em BRANCO e ainda assim era
      # enviado como verdade geométrica, desligando o mapa derivado no
      # servidor. O mapa é estrutura, não desenho: a aresta é ligada aqui,
      # só durante este passe (a foto respeita o estilo do usuário).
      'EdgeDisplayMode' => 1,
      'SectionCutWidth' => 1,
      # Céu, chão e fundo não são estrutura: um estilo com céu em gradiente
      # virava meio-tom em massa e um de fundo escuro, linha branca sobre
      # preto — os dois reprovados na validação do servidor. Fundo branco e
      # aresta preta ("tudo igual") só neste passe; as cores entram por
      # edge_pass_colors (precisam de Sketchup::Color).
      'DrawHorizon' => false,
      'DrawGround' => false,
      'EdgeColorMode' => 0,
      'EdgeType' => 0,
      'JitterEdges' => false,
      'ExtendLines' => false,
      'DrawLineEnds' => false,
      'DisplayFog' => false,
      # O mapa é estrutura, não desenho: perfil de 3 px engrossa o contorno
      # do volume e é exatamente o traço que não queremos reforçar.
      'DrawSilhouettes' => false,
      'SilhouetteWidth' => 1,
      'ShowViewName' => false
    }.freeze

    # Presets de sol (hora local aplicada só durante a captura, com restauro).
    SUN_PRESETS = %w[atual manha meiodia tarde golden].freeze

    class ApiError < StandardError
      attr_reader :status

      def initialize(message, status = nil)
        super(message)
        @status = status
      end
    end

    # ── Entrada ──────────────────────────────────────────────────────────────

    def activate
      unless supported_version?
        ::UI.messagebox(
          "A SpaceNode precisa do SketchUp 20#{MIN_SKETCHUP_MAJOR} ou mais novo.\n" \
          "Recomendamos SketchUp 2024 ou superior."
        )
        return
      end
      cleanup_stale_captures
      show_dialog
    end

    def supported_version?
      ::Sketchup.version.to_i >= MIN_SKETCHUP_MAJOR
    rescue StandardError
      true
    end

    # 'auto' segue o idioma do SketchUp (Sketchup.get_locale, ex.: 'pt-BR',
    # 'en-US', 'fr' — parsing tolerante); override manual 'pt'/'en' nas
    # configurações do painel.
    def locale
      override = ::Sketchup.read_default(PREFERENCES_KEY, 'locale', 'auto').to_s
      return override if %w[pt en].include?(override)

      raw = begin
        ::Sketchup.get_locale.to_s
      rescue StandardError
        'en'
      end
      raw.downcase.start_with?('pt') ? 'pt' : 'en'
    end

    def t(key)
      table = RB_STRINGS[locale] || RB_STRINGS['pt']
      table[key] || RB_STRINGS['pt'][key] || key.to_s
    end

    def show_dialog
      if @dialog && @dialog.respond_to?(:visible?) && @dialog.visible?
        @dialog.bring_to_front if @dialog.respond_to?(:bring_to_front)
        send_state
        return
      end

      dialog = ::UI::HtmlDialog.new(
        :dialog_title => 'SpaceNode',
        :preferences_key => PREFERENCES_KEY,
        :scrollable => false,
        :resizable => true,
        :width => 440,
        :height => 780,
        :min_width => 380,
        :min_height => 560,
        :style => dialog_style
      )
      attach_callbacks(dialog)
      dialog.set_file(File.join(__dir__, 'dialog.html'))
      dialog.set_on_closed do
        # Só limpa se ainda somos o dialog corrente (um dialog antigo fechando
        # tarde não pode anular o novo).
        if @dialog.equal?(dialog)
          @dialog = nil
          detach_photo_observers
        end
      end
      @dialog = dialog
      dialog.show
    end

    def dialog_style
      defined?(::UI::HtmlDialog::STYLE_DIALOG) ? ::UI::HtmlDialog::STYLE_DIALOG : 1
    end

    def attach_callbacks(dialog)
      # 2.0.0: Ler a vista e escolher a opção do Renderizar 3.0 (render3.rb).
      attach_render3_callbacks(dialog)
      dialog.add_action_callback('ready') do |_ctx|
        begin
          on_panel_ready
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      # A página resolve o tema (escolha local → conta → SO); só ela sabe o
      # resultado, então é ela que manda pintar a moldura.
      dialog.add_action_callback('frameTheme') do |_ctx, raw|
        begin
          apply_window_chrome(parse_json(raw)['theme'])
        rescue StandardError
          nil
        end
      end
      dialog.add_action_callback('captureViewport') do |_ctx, raw|
        begin
          handle_capture(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      # Fotografia: ajustes persistentes (proporção/nivelar/guias) e ações
      # pontuais na câmera viva (lente, altura do olho).
      dialog.add_action_callback('setPhoto') do |_ctx, raw|
        begin
          handle_set_photo(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('applyLens') do |_ctx, raw|
        begin
          handle_apply_lens(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('applyEyeHeight') do |_ctx, raw|
        begin
          handle_apply_eye_height(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('cameraFacts') do |_ctx|
        begin
          emit_camera_facts
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      # Espelhos: marca/desmarca as faces selecionadas no SketchUp.
      dialog.add_action_callback('markMirror') do |_ctx, raw|
        begin
          handle_mark_mirror(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('unmarkMirror') do |_ctx, raw|
        begin
          handle_unmark_mirror(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      # Revisão de materiais: a seleção do SketchUp vira máscara alinhada ao
      # render base; o diário de revisões vive no .skp.
      dialog.add_action_callback('selectionMask') do |_ctx, raw|
        begin
          handle_selection_mask(raw)
        rescue StandardError => e
          emit('selectionMask', { :ok => false, :message => e.message })
        end
      end
      dialog.add_action_callback('journalDelete') do |_ctx, raw|
        begin
          handle_journal_delete(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('generate') do |_ctx, raw|
        begin
          handle_generate(raw)
        rescue StandardError => e
          # NUNCA fail_generation aqui: um erro deste callback com outra
          # geração em andamento soltaria o lock dela (cobrança dupla).
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('refreshCatalog') do |_ctx|
        begin
          refresh_catalog
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('generateBatch') do |_ctx, raw|
        begin
          handle_generate_batch(raw)
        rescue StandardError => e
          # generation:true: o painel armou a UI de lote no clique e um erro
          # aqui encerra a tentativa — precisa desarmar.
          emit_error(e.message, false, true)
        end
      end
      dialog.add_action_callback('saveBatch') do |_ctx, raw|
        begin
          handle_save_batch(raw)
        rescue StandardError => e
          # O painel fica em "salvando" até ouvir batchSaveDone — recusa que
          # só emitisse erro mataria os botões Salvar e Retomar pelo resto
          # da sessão.
          emit('batchSaveDone', { :saved => 0, :failed => [], :total => 0, :dir => '', :error => e.message })
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('resumeBatch') do |_ctx|
        begin
          handle_resume_batch
        rescue StandardError => e
          emit_error(e.message, false, true)
        end
      end
      dialog.add_action_callback('addScene') do |_ctx|
        begin
          handle_add_scene
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('listScenes') do |_ctx|
        begin
          list_scenes
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('listMaterials') do |_ctx|
        begin
          list_materials
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('restoreCamera') do |_ctx, raw|
        begin
          restore_camera(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('upscaleQuote') do |_ctx, raw|
        begin
          handle_upscale_quote(raw)
        rescue StandardError => e
          emit_error(e.message, false, true)
        end
      end
      dialog.add_action_callback('confirmUpscale') do |_ctx|
        begin
          run_upscale
        rescue StandardError => e
          emit_error(e.message, false, true)
        end
      end
      dialog.add_action_callback('cancelUpscale') do |_ctx|
        pending = @upscale_pending
        @upscale_pending = nil
        delete_quiet(pending[:path]) if pending
        # Sem status 'idle' aqui (1.9.0): o painel descarta a cotação ao trocar
        # de notice, inclusive logo antes de gerar — um idle atrasado derrubava
        # o overlay da geração em voo. Quem cotou já está parado.
      end
      dialog.add_action_callback('editQuote') do |_ctx, raw|
        begin
          handle_edit_quote(raw)
        rescue StandardError
          nil
        end
      end
      dialog.add_action_callback('applyEdit') do |_ctx, raw|
        begin
          handle_apply_edit(raw)
        rescue StandardError => e
          emit_error(e.message, false, true)
        end
      end
      dialog.add_action_callback('createSpace') do |_ctx, raw|
        begin
          handle_create_space(raw)
        rescue StandardError => e
          emit_error(e.message, false, true)
        end
      end
      dialog.add_action_callback('cancelGenerate') do |_ctx|
        begin
          handle_cancel
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('connect') do |_ctx|
        begin
          start_pairing
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('cancelPairing') do |_ctx|
        stop_pairing
        emit('pairingDone', { :ok => false })
        emit('status', { :stage => 'idle', :message => '' })
      end
      dialog.add_action_callback('disconnect') do |_ctx|
        clear_session
        send_state
      end
      dialog.add_action_callback('checkSession') do |_ctx|
        begin
          check_session
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('fetchHistory') do |_ctx, raw|
        begin
          fetch_history(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('saveResult') do |_ctx, raw|
        begin
          save_result_to_disk(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('saveProjectStyle') do |_ctx, raw|
        begin
          handle_save_project_style(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('clearProjectStyle') do |_ctx|
        begin
          handle_clear_project_style
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('persistState') do |_ctx, raw|
        write_json_default('panel_state', raw.to_s)
      end
      dialog.add_action_callback('saveSettings') do |_ctx, raw|
        begin
          handle_save_settings(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('refreshResult') do |_ctx, raw|
        begin
          refresh_result(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('animar') do |_ctx, raw|
        begin
          handle_animar(raw)
        rescue StandardError => e
          emit_error(e.message, false, true)
        end
      end

      dialog.add_action_callback('generatePlan') do |_ctx, raw|
        begin
          handle_generate_plan(raw)
        rescue StandardError => e
          emit_error(e.message, false, true)
        end
      end
      dialog.add_action_callback('saveVideo') do |_ctx, raw|
        begin
          save_video_to_disk(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('openVideo') do |_ctx, _raw|
        begin
          open_last_video
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('revealVideo') do |_ctx, _raw|
        reveal_last_video
      end
      dialog.add_action_callback('openUrl') do |_ctx, url|
        open_url(url)
      end
    end

    def on_panel_ready
      send_state
      attach_photo_observers
      emit_camera_facts
      emit_mirrors
      emit_journal
      # Catálogo em cache sai na hora (não depende de rede nem de sessão).
      # O que precisa do servidor passa pela renovação do dispositivo: antes,
      # painel aberto com o token de 1 h vencido buscava catálogo e sessão com
      # o token morto, levava 401 nos dois e mostrava "Não foi possível
      # carregar os presets" — e "Tentar de novo" repetia o mesmo token.
      # A renovação só rodava dentro de uma ação paga.
      cached = cached_catalog
      emit_catalog(cached) if cached
      list_scenes
      if authenticated?
        ensure_fresh_session(nil) do
          refresh_catalog unless cached
          check_session
        end
      end
      # Ação disparada na toolbar com o painel fechado: roda agora que ele
      # existe — capturar/gerar sem painel seria trabalho invisível.
      pending = @pending_toolbar_action
      @pending_toolbar_action = nil
      begin
        pending.call if pending
      rescue StandardError => e
        emit_error(e.message)
      end
    end

    # ── HTTP assíncrono (Sketchup::Http) ────────────────────────────────────

    def http_request(method, path_or_url, options = {})
      url = path_or_url.start_with?('http') ? path_or_url : "#{api_base_url}#{path_or_url}"
      http_method = resolve_http_method(method)
      request = ::Sketchup::Http::Request.new(url, http_method)

      headers = { 'Accept' => 'application/json', 'User-Agent' => "SPACENODE SketchUp/#{VERSION}" }
      headers['Authorization'] = "Bearer #{access_token}" unless options[:auth] == false
      headers['Content-Type'] = options[:content_type] if options[:content_type]
      headers.merge!(options[:headers]) if options[:headers]
      request.headers = headers
      request.body = options[:body] if options[:body]

      @http_requests ||= []
      @http_requests << request

      request.start do |req, response|
        @http_requests.delete(req)
        begin
          yield response
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      request
    end

    def resolve_http_method(method)
      case method
      when :post then ::Sketchup::Http::POST
      when :put  then ::Sketchup::Http::PUT
      else ::Sketchup::Http::GET
      end
    end

    def json_request(method, path, body, on_error, opts = {}, &on_success)
      options = {}
      options[:auth] = false if opts[:auth] == false
      if body
        options[:body] = JSON.generate(body)
        options[:content_type] = 'application/json'
      end
      http_request(method, path, options) do |response|
        handle_json_response(response, on_error, &on_success)
      end
    end

    def handle_json_response(response, on_error)
      status = response.status_code.to_i
      body = response.body.to_s
      data = nil
      begin
        data = body.empty? ? {} : JSON.parse(body)
      rescue JSON::ParserError
        data = nil
      end

      if status >= 200 && status < 300 && data
        yield data
        return
      end

      message =
        if data && (data['error'] || data['message'])
          # message primeiro: rotas novas usam error como código de máquina
          # ('insufficient_balance') e o texto humano vem em message.
          data['message'] || data['error']
        elsif status == 413
          'Imagem grande demais pro envio direto. Tente novamente.'
        elsif status.zero?
          'Não foi possível conectar à SpaceNode. Verifique sua internet.'
        else
          "Erro HTTP #{status}"
        end
      error = ApiError.new(message, status)
      handle_auth_failure if status == 401
      on_error.call(error)
    end

    # ── Sessão (pareamento por código — device flow) ─────────────────────────
    #
    # O plugin guarda APENAS device_id + device_secret (opaco, revogável no
    # servidor) + o access token corrente. Refresh token NUNCA chega aqui —
    # a renovação é POST /api/sketchup/pair/refresh, com o token custodiado
    # e rotacionado no servidor. O login acontece no NAVEGADOR DO SISTEMA
    # (UI.openURL) — onde a sessão Google do usuário vive.

    PAIR_POLL_MAX_SECONDS = 660

    def start_pairing
      stop_pairing

      device_name = begin
        "SketchUp #{::Sketchup.version.to_s.split('.').first} · #{ENV['COMPUTERNAME'] || ENV['HOSTNAME'] || 'desktop'}"
      rescue StandardError
        'SketchUp'
      end

      json_request(:post, '/api/sketchup/pair/start', { :deviceName => device_name },
                   proc { |e| emit_error(e.message) }, :auth => false) do |data|
        device_id = data['deviceId'].to_s
        secret = data['deviceSecret'].to_s
        code = data['userCode'].to_s
        url = data['verificationUrl'].to_s
        if device_id.empty? || secret.empty? || code.empty?
          emit_error(t(:pairing_failed))
        else
          @pairing = {
            :device_id => device_id,
            :secret => secret,
            :deadline => Time.now + [data['expiresIn'].to_i, PAIR_POLL_MAX_SECONDS].min
          }
          emit('pairing', { :code => code, :url => url, :expiresIn => data['expiresIn'].to_i })
          emit('status', { :stage => 'auth', :message => t(:pairing_waiting) })
          open_url(url)
          schedule_pair_poll([data['pollInterval'].to_i, 2].max)
        end
      end
    end

    def schedule_pair_poll(interval)
      pairing = @pairing
      return unless pairing

      ::UI.start_timer(interval, false) do
        begin
          poll_pairing(pairing, interval)
        rescue StandardError
          nil
        end
      end
    end

    def poll_pairing(pairing, interval)
      return unless @pairing.equal?(pairing)

      if Time.now > pairing[:deadline]
        stop_pairing
        emit('pairingDone', { :ok => false })
        emit_error(t(:pairing_expired))
        return
      end

      body = { :deviceId => pairing[:device_id], :deviceSecret => pairing[:secret] }
      on_error = proc do |error|
        next unless @pairing.equal?(pairing)

        status = error.respond_to?(:status) ? error.status.to_i : 0
        if status == 410
          stop_pairing
          emit('pairingDone', { :ok => false })
          emit_error(t(:pairing_expired))
        elsif status >= 400 && status != 429
          stop_pairing
          emit('pairingDone', { :ok => false })
          emit_error(error.message)
        else
          # rede/429: continua tentando até o deadline
          schedule_pair_poll(interval)
        end
      end
      json_request(:post, '/api/sketchup/pair/claim', body, on_error, :auth => false) do |data|
        next unless @pairing.equal?(pairing)

        if data['status'] == 'ready' && !data['accessToken'].to_s.empty?
          ::Sketchup.write_default(PREFERENCES_KEY, 'device_id', pairing[:device_id])
          ::Sketchup.write_default(PREFERENCES_KEY, 'device_secret', pairing[:secret])
          save_access_token(data['accessToken'].to_s, data['expiresAt'].to_i, data['userEmail'])
          stop_pairing
          emit('pairingDone', { :ok => true })
          send_state
          ensure_catalog
          check_session
        else
          schedule_pair_poll(interval)
        end
      end
    end

    def stop_pairing
      @pairing = nil
    end

    def save_access_token(token, expires_at, email = nil)
      ::Sketchup.write_default(PREFERENCES_KEY, 'access_token', token)
      ::Sketchup.write_default(PREFERENCES_KEY, 'expires_at', expires_at.to_i)
      ::Sketchup.write_default(PREFERENCES_KEY, 'user_email', email.to_s) unless email.nil?
    end

    def clear_session
      stop_pairing
      ::Sketchup.write_default(PREFERENCES_KEY, 'access_token', '')
      ::Sketchup.write_default(PREFERENCES_KEY, 'expires_at', 0)
      ::Sketchup.write_default(PREFERENCES_KEY, 'user_email', '')
      ::Sketchup.write_default(PREFERENCES_KEY, 'device_id', '')
      ::Sketchup.write_default(PREFERENCES_KEY, 'device_secret', '')
      @account_theme = nil
    end

    # 401 do servidor: com dispositivo pareado, só o access token cai (a
    # próxima ação renova via pair/refresh); sem dispositivo, desconecta.
    def handle_auth_failure
      if device_paired?
        ::Sketchup.write_default(PREFERENCES_KEY, 'expires_at', 0)
      else
        clear_session
      end
      send_state
    end

    def device_paired?
      !::Sketchup.read_default(PREFERENCES_KEY, 'device_id', '').to_s.empty? &&
        !::Sketchup.read_default(PREFERENCES_KEY, 'device_secret', '').to_s.empty?
    end

    def authenticated?
      device_paired? || !access_token.empty?
    end

    # Token utilizável sem renovar? expiresAt desconhecido conta como VENCIDO
    # (o contrário — "válido pra sempre" — era o bug B4 do MVP).
    def session_fresh?
      return false if access_token.empty?

      expires_at = ::Sketchup.read_default(PREFERENCES_KEY, 'expires_at', 0).to_i
      # Folga de 10 min (não 60 s): um lote de cenas em 4K ou o wizard do
      # Space levam mais que isso entre etapas — renovar cedo custa zero
      # (coalescido) e evita um 401 no meio de um lote pago.
      expires_at > Time.now.to_i + 600
    end

    def access_token
      ::Sketchup.read_default(PREFERENCES_KEY, 'access_token', '').to_s
    end

    # Garante token fresco e SEGUE (continuation): renova via pair/refresh
    # quando pareado. generation_scope marca se um fracasso deve desarmar a
    # UI de geração do painel.
    def ensure_fresh_session(generation_scope, &continuation)
      if session_fresh?
        continuation.call
        return
      end

      unless device_paired?
        # Token antigo (sem dispositivo) vencido não tem como renovar: limpa
        # de vez, senão o painel reabre "conectado" e cai aqui de novo.
        clear_session
        send_state
        session_step_failed(t(:session_expired), true, generation_scope)
        return
      end

      # Coalescing: a renovação é assíncrona (segundos). Um 2º clique nesse
      # intervalo NÃO pode disparar um 2º POST /pair/refresh — dois refreshes
      # concorrentes rotacionam o mesmo token e um 401 de corrida chamaria
      # clear_session, deslogando por baixo da geração. Enfileira a
      # continuação; um único refresh serve todas.
      @refresh_waiters ||= []
      @refresh_waiters << [continuation, generation_scope]
      return if @renewing

      @renewing = true
      emit('status', { :stage => 'auth', :message => t(:renewing) })
      body = {
        :deviceId => ::Sketchup.read_default(PREFERENCES_KEY, 'device_id', '').to_s,
        :deviceSecret => ::Sketchup.read_default(PREFERENCES_KEY, 'device_secret', '').to_s
      }
      finish = proc do |ok, message|
        @renewing = false
        waiters = @refresh_waiters || []
        @refresh_waiters = []
        waiters.each do |cont, scope|
          if ok
            # A continuação roda DENTRO do callback HTTP: uma exceção aqui
            # cairia no rescue genérico do http_request, que não encerra a
            # geração — overlay "Renovando sessão…" preso pra sempre.
            begin
              cont.call
            rescue StandardError => e
              session_step_failed(e.message, false, scope)
            end
          else
            session_step_failed(message[:text], message[:auth], scope)
          end
        end
      end
      on_error = proc do |error|
        status = error.respond_to?(:status) ? error.status.to_i : 0
        if status == 401
          clear_session
          send_state
          finish.call(false, { :text => t(:session_expired), :auth => true })
        else
          finish.call(false, { :text => error.message, :auth => false })
        end
      end
      json_request(:post, '/api/sketchup/pair/refresh', body, on_error, :auth => false) do |data|
        token = data['accessToken'].to_s
        if token.empty?
          finish.call(false, { :text => t(:session_expired), :auth => true })
        else
          save_access_token(token, data['expiresAt'].to_i)
          finish.call(true, nil)
        end
      end
    end

    # Falha de renovação/continuação: dentro de um lote ou do wizard do
    # Space (scope :batch/:space) o contexto precisa ser ENCERRADO por
    # fail_generation (restaura a cena, fecha o lote, solta @generating);
    # fora deles basta o erro visível.
    def session_step_failed(text, auth, scope)
      if scope == :batch && @generating
        # Sem sessão não há como continuar NENHUMA cena: encerra o lote de
        # uma vez (fail_generation por cena tentaria renovar N vezes e
        # produziria N erros iguais).
        finalize_batch(text, auth)
      elsif scope == :space && @generating
        fail_generation(text, auth)
      else
        emit_error(text, auth, scope ? true : false)
      end
    end

    def check_session
      return unless authenticated?

      # Token fresco antes de perguntar o saldo: um GET com token vencido
      # deslogava o painel (401 → handle_auth_failure) mesmo com o dispositivo
      # pareado e a renovação disponível.
      ensure_fresh_session(nil) do
        json_request(:get, '/api/sketchup/session', nil, method(:emit_api_error)) do |data|
          @balance = data['balance']
          @account_theme = %w[light dark system].include?(data['theme']) ? data['theme'] : nil
          emit('session', data)
          send_state
        end
      end
    end

    def emit_api_error(error)
      emit_error(error.message, error.respond_to?(:status) && error.status == 401)
    end

    # ── Catálogo (motores, custos, presets — fonte única remota) ───────────

    def ensure_catalog
      cached = cached_catalog
      if cached
        emit_catalog(cached)
        return
      end
      refresh_catalog
    end

    # Distribuímos .rbz FORA do Extension Warehouse: não existe atualização
    # automática, e quem instalou uma vez ficaria preso naquela versão pra
    # sempre. O catálogo (v7) carrega pluginLatest; aqui comparamos com a
    # nossa VERSION e avisamos UMA vez por sessão. Nunca bloqueia nada.
    def emit_catalog(data)
      emit('catalog', data)
      check_plugin_update(data)
    end

    def check_plugin_update(data)
      return if @update_notified
      return unless data.is_a?(Hash)

      latest = data['pluginLatest']
      return unless latest.is_a?(Hash)

      version = latest['version'].to_s
      return unless version_newer?(version, VERSION)

      @update_notified = true
      path = latest['path'].to_s
      url = path.start_with?('/') ? "#{api_base_url}#{path}" : path
      emit('pluginUpdate', {
        :version => version,
        :current => VERSION,
        :url => url,
        :note => latest['note'].to_s
      })
    rescue StandardError
      nil
    end

    # Comparação NUMÉRICA por segmento — string comparison diria que "1.0.9"
    # é maior que "1.0.10".
    def version_newer?(a, b)
      pa = a.to_s.split('.').map(&:to_i)
      pb = b.to_s.split('.').map(&:to_i)
      return false if a.to_s.strip.empty?

      [pa.length, pb.length].max.times do |i|
        x = pa[i] || 0
        y = pb[i] || 0
        return true if x > y
        return false if x < y
      end
      false
    end

    # Sempre com token fresco (renova via pair/refresh quando pareado). Um
    # 401 mesmo assim — token que morreu entre a checagem e o GET — renova e
    # tenta UMA vez; na segunda o erro vai pro painel com authExpired, que
    # oferece reconectar em vez de "tentar de novo" pra sempre.
    def refresh_catalog(allow_retry = true)
      return unless authenticated?

      ensure_fresh_session(nil) do
        on_fail = proc do |error|
          status = error.respond_to?(:status) ? error.status.to_i : 0
          if status == 401 && allow_retry && device_paired?
            # handle_auth_failure já zerou expires_at: a próxima
            # ensure_fresh_session renova de verdade antes do GET.
            refresh_catalog(false)
          else
            # Sem catálogo o painel fica sem presets/custos — o painel mostra
            # aviso com ação de tentar de novo (callback refreshCatalog).
            emit('catalogError', { :message => error.message, :authExpired => status == 401 })
          end
        end
        json_request(:get, '/api/sketchup/catalog', nil, on_fail) do |data|
          @catalog = data
          write_json_default('catalog_json', JSON.generate(data))
          begin
            ::Sketchup.write_default(PREFERENCES_KEY, 'catalog_at', Time.now.to_i)
          rescue StandardError
            nil
          end
          emit_catalog(data)
        end
      end
    end

    def cached_catalog
      return @catalog if @catalog

      raw = read_json_default('catalog_json')
      at = ::Sketchup.read_default(PREFERENCES_KEY, 'catalog_at', 0).to_i
      return nil if raw.nil? || raw.empty?
      return nil if Time.now.to_i - at > CATALOG_TTL_SECONDS

      parsed = JSON.parse(raw)
      # Cache de antes do bloco 'animar' esconderia a seção por até 6 h
      # depois de atualizar o plugin — descarta e força refresh.
      return nil if parsed.is_a?(Hash) && parsed['version'].to_i < CATALOG_MIN_VERSION

      @catalog = parsed
    rescue StandardError
      nil
    end

    # write_default/read_default têm bugs históricos de round-trip com aspas
    # e barras invertidas (pior no macOS/plist) — JSON vai SEMPRE em Base64.
    def write_json_default(key, json)
      ::Sketchup.write_default(PREFERENCES_KEY, key, Base64.strict_encode64(json.to_s))
    rescue StandardError
      nil
    end

    def read_json_default(key)
      raw = ::Sketchup.read_default(PREFERENCES_KEY, key, '').to_s
      return nil if raw.empty?

      Base64.strict_decode64(raw).force_encoding('UTF-8')
    rescue StandardError
      nil
    end

    # ── Captura ──────────────────────────────────────────────────────────────

    def handle_capture(raw = nil)
      payload = parse_json(raw)
      capture = capture_viewport('2k', :photo => photo_settings_from(payload['photo']))
      @last_capture_path = capture[:path]
      emit('capture', capture_event_payload(capture[:path]).merge(:photo => capture[:photo_report]))
    end

    # ── Fotografia ───────────────────────────────────────────────────────────
    #
    # Princípio: a IA preserva o que vê — então o que dá realismo é a CAPTURA
    # sair como uma fotografia de arquitetura: proporção escolhida, lente
    # coerente, olho na altura de uma pessoa e verticais paralelas. Proporção
    # e lente mexem na câmera viva (o SketchUp mostra a moldura); "nivelar"
    # é só na captura (câmera temporária + recorte), sem tocar na vista do
    # usuário.

    # Ajustes persistentes vindos do painel: { aspect, level, guide }.
    # aspect: Float (largura/altura) ou 0 = livre (segue a viewport).
    def handle_set_photo(raw)
      payload = parse_json(raw)
      settings = photo_settings_from(payload)
      @photo = settings
      begin
        model = ::Sketchup.active_model
        if model
          camera = model.active_view.camera
          apply_camera_aspect(camera, settings[:aspect])
          sync_guides_overlay(model, settings)
          model.active_view.invalidate
        end
      rescue StandardError
        nil
      end
      emit_camera_facts
    end

    def photo_settings_from(value)
      base = @photo || { :aspect => 0.0, :level => false, :guide => 'none' }
      return base unless value.is_a?(Hash)

      out = base.dup
      if value.key?('aspect')
        aspect = value['aspect'].to_f
        out[:aspect] = PHOTO_ASPECT_RANGE.cover?(aspect) ? aspect : 0.0
      end
      out[:level] = value['level'] == true if value.key?('level')
      if value.key?('guide')
        guide = value['guide'].to_s
        out[:guide] = PHOTO_GUIDES.include?(guide) ? guide : 'none'
      end
      out
    end

    # Livre (0) só limpa a moldura que o PAINEL pôs — uma moldura que o
    # usuário definiu por conta própria no SketchUp fica como está.
    def apply_camera_aspect(camera, aspect)
      return unless camera.respond_to?(:aspect_ratio=)

      target = aspect.to_f > 0 ? aspect.to_f : 0.0
      current = camera.aspect_ratio.to_f
      if target > 0
        camera.aspect_ratio = target if (current - target).abs > 0.001
        @panel_aspect = target
      elsif @panel_aspect && (current - @panel_aspect).abs < 0.001
        camera.aspect_ratio = 0.0
        @panel_aspect = nil
      end
    rescue StandardError
      nil
    end

    # Lente: focal equivalente full-frame (pela altura do sensor) → fov
    # vertical do SketchUp. Mantém olho, alvo e up.
    def handle_apply_lens(raw)
      payload = parse_json(raw)
      mm = payload['mm'].to_f
      raise 'Lente fora do intervalo (8–400 mm).' unless PHOTO_LENS_RANGE_MM.cover?(mm)

      model = ::Sketchup.active_model
      raise 'Nenhum modelo aberto no SketchUp.' unless model

      view = model.active_view
      camera = view.camera
      raise 'A lente só se aplica em perspectiva (a câmera está em projeção paralela).' unless camera.perspective?

      fov_v = 2.0 * Math.atan(PHOTO_SENSOR_HALF_HEIGHT_MM / mm) * 180.0 / Math::PI
      set_vertical_fov(camera, fov_v, frame_aspect(view, camera))
      view.invalidate
      emit_camera_facts
    end

    # Altura do olho: raio pra baixo a partir do olho acha o piso (geometria
    # visível); move olho E alvo juntos — a direção não muda.
    def handle_apply_eye_height(raw)
      payload = parse_json(raw)
      meters = payload['meters'].to_f
      raise 'Altura fora do intervalo (0,2–12 m).' unless PHOTO_EYE_RANGE_M.cover?(meters)

      model = ::Sketchup.active_model
      raise 'Nenhum modelo aberto no SketchUp.' unless model

      view = model.active_view
      camera = view.camera
      floor_z = floor_under(model, camera.eye)
      raise t(:no_floor) unless floor_z

      dz = (floor_z + meters * INCH_PER_M) - camera.eye.z
      shift = ::Geom::Vector3d.new(0, 0, dz)
      camera.set(camera.eye.offset(shift), camera.target.offset(shift), camera.up)
      view.invalidate
      emit_camera_facts
    end

    # Cota z do primeiro elemento visível abaixo do ponto (polegadas) ou nil.
    # ── Medidas do ambiente (raytest a partir do olho) ──────────────────────
    #
    # A imagem sozinha não dá escala: é por isso que um render inventa
    # pé-direito de 4 m numa sala de 2,70 m, porta de 2,40 m e bancada na
    # altura errada. O plugin está DENTRO do modelo e pode simplesmente medir.
    # Já fazíamos isso para a altura do olho; aqui vão o pé-direito (piso até
    # teto sob a câmera) e a largura parede a parede na altura do olho.
    #
    # Honestidade do fato: tudo é medido NO PONTO DA CÂMERA, e o prompt diz
    # isso. Um raio lateral pode acertar uma estante em vez da parede — o erro
    # é da ordem da profundidade do móvel, e a faixa de sanidade descarta o
    # resto. Sem acerto (câmera fora da edificação) não mandamos nada.
    def ray_distance_m(model, origin, vector)
      hit = model.raytest([origin, vector], true)
      return nil unless hit && hit[0]

      meters = origin.distance(hit[0]) / INCH_PER_M
      ROOM_RAY_RANGE_M.cover?(meters) ? meters : nil
    rescue StandardError
      nil
    end

    def room_facts(model, camera)
      eye = camera.eye
      room = {}

      up = ray_distance_m(model, eye, ::Geom::Vector3d.new(0, 0, 1))
      floor_z = floor_under(model, eye)
      down = floor_z ? (eye.z - floor_z) / INCH_PER_M : nil
      if up && down && down > 0
        ceiling = up + down
        room[:ceilingM] = ceiling.round(2) if ROOM_CEILING_RANGE_M.cover?(ceiling)
      end

      dir = camera.direction
      flat = ::Geom::Vector3d.new(dir.x, dir.y, 0)
      if flat.length > 1e-6
        flat.normalize!
        # Vector3d#* é produto VETORIAL (o escalar é %): dá a perpendicular
        # horizontal à direção da vista.
        side = flat * ::Geom::Vector3d.new(0, 0, 1)
        if side.length > 1e-6
          side.normalize!
          left = ray_distance_m(model, eye, side)
          right = ray_distance_m(model, eye, side.reverse)
          if left && right
            width = left + right
            room[:widthM] = width.round(2) if ROOM_RAY_RANGE_M.cover?(width)
          end
        end
      end

      room.empty? ? nil : room
    rescue StandardError
      nil
    end

    def floor_under(model, point)
      hit = model.raytest([point, ::Geom::Vector3d.new(0, 0, -1)], true)
      return nil unless hit && hit[0]

      z = hit[0].z
      return nil if z > point.z

      z
    rescue StandardError
      nil
    end

    # Proporção efetiva do quadro: a moldura da câmera, se houver; senão a
    # viewport.
    def frame_aspect(view, camera)
      begin
        ar = camera.aspect_ratio.to_f
        return ar if ar > 0
      rescue StandardError
        nil
      end
      vpw = [view.vpwidth.to_f, 1.0].max
      vph = [view.vpheight.to_f, 1.0].max
      vpw / vph
    end

    def fov_is_height?(camera)
      camera.respond_to?(:fov_is_height?) ? camera.fov_is_height? : true
    rescue StandardError
      true
    end

    # fov vertical em graus, qualquer que seja o eixo em que o SketchUp mede.
    def vertical_fov_deg(camera, aspect)
      fov = camera.fov.to_f
      return fov if fov_is_height?(camera)

      half = Math.atan(Math.tan(fov * Math::PI / 360.0) / [aspect.to_f, 0.01].max)
      half * 360.0 / Math::PI
    end

    def set_vertical_fov(camera, fov_v_deg, aspect)
      value = fov_v_deg.to_f
      unless fov_is_height?(camera)
        half = Math.atan(Math.tan(value * Math::PI / 360.0) * [aspect.to_f, 0.01].max)
        value = half * 360.0 / Math::PI
      end
      value = 1.0 if value < 1.0
      value = 120.0 if value > 120.0
      camera.fov = value
    end

    # Focal equivalente (full-frame, pela altura) a partir do fov vertical.
    def lens_mm_for(fov_v_deg)
      half = [fov_v_deg.to_f, 0.5].max * Math::PI / 360.0
      PHOTO_SENSOR_HALF_HEIGHT_MM / Math.tan(half)
    end

    # Inclinação da câmera em graus (+ olhando pra cima).
    def camera_tilt_deg(camera)
      z = camera.direction.z.to_f
      z = 1.0 if z > 1.0
      z = -1.0 if z < -1.0
      Math.asin(z) * 180.0 / Math::PI
    end

    # Fatos de câmera pro HUD do painel e pro prompt. two_point força o valor
    # (captura nivelada); nil deduz da câmera (modo 2 pontos do SketchUp ou
    # direção horizontal).
    def camera_facts(view, camera, two_point = nil)
      facts = { :perspective => camera.perspective? ? true : false }
      begin
        facts[:aspect] = camera.aspect_ratio.to_f
      rescue StandardError
        facts[:aspect] = 0.0
      end
      # Proporção da VIEWPORT (não a da câmera): é contra ela que o painel
      # compara o quadro escolhido pra dizer o que fica fora da captura.
      begin
        facts[:viewAspect] = (view.vpwidth.to_f / [view.vpheight.to_f, 1.0].max).round(4)
      rescue StandardError
        nil
      end
      if camera.perspective?
        aspect = frame_aspect(view, camera)
        fov_v = vertical_fov_deg(camera, aspect)
        tilt = camera_tilt_deg(camera)
        native_2d = camera.respond_to?(:is_2d?) && camera.is_2d?
        facts[:fovDeg] = fov_v.round(1)
        facts[:focalLengthMm] = lens_mm_for(fov_v).round
        facts[:tiltDeg] = tilt.round(1)
        facts[:twoPoint] = two_point.nil? ? (native_2d || tilt.abs < PHOTO_LEVEL_MIN_DEG) : (two_point ? true : false)
      end
      begin
        model = ::Sketchup.active_model
        floor_z = model ? floor_under(model, camera.eye) : nil
        if floor_z
          meters = (camera.eye.z - floor_z) / INCH_PER_M
          facts[:eyeHeightM] = meters.round(2) if PHOTO_EYE_RANGE_M.cover?(meters)
        end
        # Medidas do ambiente: vão pro HUD do painel e, na captura, pro
        # bloco MODEL FACTS do prompt.
        room = model ? room_facts(model, camera) : nil
        facts[:room] = room if room
      rescue StandardError
        nil
      end
      # 1.9.0: o que o modelo NÃO tem e que deixa o render chapado — sombras
      # desligadas e estilo de linha. O painel avisa antes de cobrar; nada é
      # forçado na captura (decisão medida da 1.5.0).
      begin
        model ||= ::Sketchup.active_model
        if model
          facts[:shadowsOn] = model.shadow_info['DisplayShadows'] ? true : false
          mode = model.rendering_options['RenderMode']
          facts[:renderMode] = mode if mode.is_a?(Integer)
          facts[:lineStyle] = true if mode.is_a?(Integer) && [0, 1, 2, 5].include?(mode)
        end
      rescue StandardError
        nil
      end
      facts
    rescue StandardError
      nil
    end

    def emit_camera_facts
      model = ::Sketchup.active_model
      return unless model && @dialog

      view = model.active_view
      facts = camera_facts(view, view.camera)
      return unless facts

      facts[:overlay] = guides_overlay_supported?
      emit('camera', facts)
    rescue StandardError
      nil
    end

    # Registrado já no load, não só quando o painel abre: quem usa só a barra
    # flutuante também precisa do onQuit pra visibilidade não se perder.
    def ensure_app_observer
      return if @app_observer

      @app_observer = PhotoAppObserver.new(self)
      ::Sketchup.add_observer(@app_observer)
    rescue StandardError
      nil
    end

    def mark_quitting
      @quitting = true
      # A janela nativa morre ANTES do Ruby: assim o Windows não manda
      # WM_DESTROY pra um closure que já não existe.
      GlassBar.shutdown
    end

    # Observers: câmera mudou → HUD do painel (com debounce — o orbit dispara
    # dezenas de vezes por segundo); modelo trocou → religa overlay/observer.
    def attach_photo_observers
      model = ::Sketchup.active_model
      return unless model

      view = model.active_view
      unless @view_observer && @observed_view.equal?(view)
        detach_view_observer
        @view_observer = PhotoViewObserver.new(self)
        view.add_observer(@view_observer)
        @observed_view = view
      end
      ensure_app_observer
      sync_guides_overlay(model, @photo || photo_settings_from(nil))
    rescue StandardError
      nil
    end

    def detach_view_observer
      return unless @view_observer && @observed_view

      begin
        @observed_view.remove_observer(@view_observer)
      rescue StandardError
        nil
      end
      @view_observer = nil
      @observed_view = nil
    end

    def detach_photo_observers
      detach_view_observer
      if @app_observer
        begin
          ::Sketchup.remove_observer(@app_observer)
        rescue StandardError
          nil
        end
        @app_observer = nil
      end
      begin
        overlay = @guides_overlay
        overlay.enabled = false if overlay && overlay.respond_to?(:valid?) && overlay.valid?
      rescue StandardError
        nil
      end
    end

    # Chamado pelo ViewObserver a cada mudança de câmera; coalesce num timer.
    # A moldura do quadro mora na CÂMERA (camera.aspect_ratio) — é ela que faz
    # o SketchUp desenhar as barras, em qualquer versão (a overlay exige 2023+).
    # Só que trocar de cena troca a câmera, e a moldura sumia da tela sem que o
    # painel mudasse de ideia: o usuário voltava a ver a viewport inteira e a
    # captura continuava recortando no quadro escolhido. Reaplica sempre que a
    # vista muda. Converge: reaplicar dispara onViewChanged, mas na segunda
    # passada a câmera já está com o valor e apply_camera_aspect não escreve.
    def reapply_camera_frame
      settings = @photo
      return unless settings && settings[:aspect].to_f > 0

      model = ::Sketchup.active_model
      return unless model

      apply_camera_aspect(model.active_view.camera, settings[:aspect])
    rescue StandardError
      nil
    end

    def camera_changed
      return unless @dialog
      return if @camera_timer

      @camera_timer = ::UI.start_timer(0.25, false) do
        @camera_timer = nil
        reapply_camera_frame
        emit_camera_facts
      end
    rescue StandardError
      @camera_timer = nil
    end

    def model_switched
      @guides_overlay = nil
      detach_view_observer
      attach_photo_observers
      reapply_camera_frame
      emit_camera_facts
      emit_mirrors
      emit_project_style(false)
    rescue StandardError
      nil
    end

    # ── Espelhos ─────────────────────────────────────────────────────────────
    #
    # O SketchUp mostra o espelho como uma face chapada e a IA inventa o
    # reflexo. Os concorrentes gravam uma textura na face amarrada a UMA cena
    # (fica velha ao mover a câmera; precisa "apagar reflexos"). Aqui o
    # reflexo é recalculado em toda captura, pra câmera daquela captura, e
    # some com abort_operation — o modelo do usuário nunca muda.
    #
    # Marcação: o usuário seleciona a(s) face(s) no SketchUp (entrando no
    # grupo) e clica em Marcar; guardamos persistent_id da face + o caminho
    # de instâncias (active_path) no .skp, e um atributo na própria face.

    def handle_mark_mirror(raw)
      payload = parse_json(raw)
      kind = payload['kind'].to_s
      kind = 'mirror' unless MIRROR_KINDS.include?(kind)

      model = ::Sketchup.active_model
      raise 'Nenhum modelo aberto no SketchUp.' unless model

      selection = model.selection.to_a
      faces = selection.select { |e| e.is_a?(::Sketchup::Face) }
      if faces.empty?
        has_container = selection.any? { |e| e.is_a?(::Sketchup::Group) || e.is_a?(::Sketchup::ComponentInstance) }
        raise t(has_container ? :mirror_select_inside : :mirror_select_face)
      end

      path_pids = Array(model.active_path).map { |inst| inst.persistent_id }
      entries = mirror_entries(model)
      model.start_operation('SpaceNode: marcar espelho', true)
      begin
        faces.each do |face|
          pid = face.persistent_id
          face.set_attribute('spacenode', 'mirror', kind)
          entries.reject! { |e| e['pid'] == pid }
          entries << { 'pid' => pid, 'path' => path_pids, 'kind' => kind }
        end
        save_mirror_entries(model, entries)
        model.commit_operation
      rescue StandardError
        model.abort_operation
        raise
      end
      emit_mirrors
      # Quantas: marcar em lote (seleção que pegou o grupo inteiro por dentro)
      # tem que ser VISÍVEL na hora, senão o usuário só descobre no render.
      message = if faces.length > 1
                  format(t(kind == 'glass' ? :mirror_marked_glass_n : :mirror_marked_n), faces.length)
                else
                  t(kind == 'glass' ? :mirror_marked_glass : :mirror_marked)
                end
      total = mirror_entries(model).length
      if total > MIRROR_MAX_PER_CAPTURE
        message += ' ' + format(t(:mirror_over_limit), MIRROR_MAX_PER_CAPTURE, MIRROR_MAX_PER_CAPTURE)
      end
      emit('status', { :stage => 'idle', :message => message })
    end

    # 'selection' desmarca as faces selecionadas; 'all' limpa tudo.
    def handle_unmark_mirror(raw)
      payload = parse_json(raw)
      scope = payload['scope'].to_s

      model = ::Sketchup.active_model
      raise 'Nenhum modelo aberto no SketchUp.' unless model

      entries = mirror_entries(model)
      model.start_operation('SpaceNode: desmarcar espelho', true)
      begin
        if scope == 'all'
          resolve_mirror_entries(model, entries, false).each do |r|
            begin
              r[:face].delete_attribute('spacenode', 'mirror')
            rescue StandardError
              nil
            end
          end
          entries = []
        else
          pids = model.selection.to_a.select { |e| e.is_a?(::Sketchup::Face) }.map(&:persistent_id)
          raise t(:mirror_select_face) if pids.empty?

          model.selection.to_a.each do |e|
            next unless e.is_a?(::Sketchup::Face)

            begin
              e.delete_attribute('spacenode', 'mirror')
            rescue StandardError
              nil
            end
          end
          entries.reject! { |e| pids.include?(e['pid']) }
        end
        save_mirror_entries(model, entries)
        model.commit_operation
      rescue StandardError
        model.abort_operation
        raise
      end
      emit_mirrors
    end

    def mirror_entries(model)
      raw = model.get_attribute('spacenode', 'mirrors', nil)
      list = raw.is_a?(String) && !raw.empty? ? JSON.parse(raw) : []
      list.select { |e| e.is_a?(Hash) && e['pid'].is_a?(Integer) }
    rescue StandardError
      []
    end

    def save_mirror_entries(model, entries)
      model.set_attribute('spacenode', 'mirrors', JSON.generate(entries))
    end

    # Resolve pids → faces vivas com a transformação de mundo do caminho.
    # visible_only pula faces/instâncias ocultas ou em tags invisíveis.
    def resolve_mirror_entries(model, entries, visible_only = true)
      return [] if entries.empty?
      return [] unless model.respond_to?(:find_entity_by_persistent_id)

      ids = entries.flat_map { |e| Array(e['path']) + [e['pid']] }.uniq
      found = model.find_entity_by_persistent_id(ids)
      by_id = {}
      ids.each_with_index { |id, i| by_id[id] = found[i] }

      out = []
      entries.each do |e|
        face = by_id[e['pid']]
        next unless face.is_a?(::Sketchup::Face) && face.valid?

        instances = Array(e['path']).map { |id| by_id[id] }
        next unless instances.all? { |i| (i.is_a?(::Sketchup::Group) || i.is_a?(::Sketchup::ComponentInstance)) && i.valid? }

        if visible_only
          next if entity_invisible?(face) || instances.any? { |i| entity_invisible?(i) }
        end
        tr = ::Geom::Transformation.new
        instances.each { |i| tr = tr * i.transformation }
        out << { :face => face, :transform => tr, :kind => MIRROR_KINDS.include?(e['kind'].to_s) ? e['kind'].to_s : 'mirror', :pid => e['pid'] }
      end
      out
    rescue StandardError
      []
    end

    def entity_invisible?(entity)
      return true if entity.hidden?

      layer = entity.layer
      return true if layer && !layer.visible?

      false
    rescue StandardError
      false
    end

    def emit_mirrors
      model = ::Sketchup.active_model
      return unless model && @dialog

      entries = mirror_entries(model)
      resolved = resolve_mirror_entries(model, entries, false)
      emit('mirrors', {
        :count => resolved.length,
        :mirror => resolved.count { |r| r[:kind] == 'mirror' },
        :glass => resolved.count { |r| r[:kind] == 'glass' },
        :stale => entries.length - resolved.length,
        :supported => model.respond_to?(:find_entity_by_persistent_id) && defined?(::Sketchup::ImageRep) ? true : false
      })
    rescue StandardError
      nil
    end

    # ── Reflexo na captura ───────────────────────────────────────────────────

    # Parâmetros da câmera que vai renderizar a imagem (a do usuário ou a
    # temporária nivelada), normalizados pra projeção manual de pontos.
    def render_camera_params(view, camera, plan, width, height)
      if plan
        eye = plan[:eye]
        dir = plan[:target] - eye
        up = ::Geom::Vector3d.new(0, 0, 1)
        fov_v = plan[:fov_v].to_f
        w = plan[:width].to_i
        h = plan[:render_h].to_i
      else
        eye = camera.eye
        dir = camera.direction
        up = camera.up
        w = width.to_i
        h = height.to_i
        fov_v = vertical_fov_deg(camera, w.to_f / h)
      end
      dir = dir.clone
      dir.normalize!
      right = dir * up
      return nil if right.length < 1e-9

      right.normalize!
      up2 = right * dir
      up2.normalize!
      tan_v = Math.tan(fov_v * Math::PI / 360.0)
      { :eye => eye, :dir => dir, :right => right, :up => up2, :fov_v => fov_v,
        :tan_v => tan_v, :tan_h => tan_v * (w.to_f / h), :w => w, :h => h }
    rescue StandardError
      nil
    end

    # Pixel (x, y, profundidade) de um ponto do mundo na imagem da câmera.
    def project_pixel(cam, point)
      q = point - cam[:eye]
      z = q % cam[:dir]
      return nil if z <= 1e-6

      x = (q % cam[:right]) / z
      y = (q % cam[:up]) / z
      [cam[:w] * (0.5 + x / (2.0 * cam[:tan_h])), cam[:h] * (0.5 - y / (2.0 * cam[:tan_v])), z]
    end

    def reflect_point(point, p0, n)
      d = (point - p0) % n
      point.offset(n, -2.0 * d)
    end

    def reflect_vector(vector, n)
      d = vector % n
      out = ::Geom::Vector3d.new(vector.x - 2.0 * d * n.x, vector.y - 2.0 * d * n.y, vector.z - 2.0 * d * n.z)
      out
    end

    # Normal (Newell) do polígono já em coordenadas de mundo.
    def polygon_normal(points)
      nx = ny = nz = 0.0
      points.each_with_index do |a, i|
        b = points[(i + 1) % points.length]
        nx += (a.y - b.y) * (a.z + b.z)
        ny += (a.z - b.z) * (a.x + b.x)
        nz += (a.x - b.x) * (a.y + b.y)
      end
      v = ::Geom::Vector3d.new(nx, ny, nz)
      return nil if v.length < 1e-9

      v.normalize!
      v
    end

    # Esconde (dentro da operação aberta) tudo que está atrás do plano ou
    # sobre ele: é o que a câmera refletida não pode ver. Instâncias que
    # cruzam o plano são abertas só se a definição tem UMA instância
    # (esconder uma face de definição compartilhada esconderia nas outras).
    def hide_behind_plane(entities, tr, p0, n, list, stats, depth)
      entities.each do |e|
        stats[:visited] += 1
        break if stats[:visited] > MIRROR_MAX_ENTITIES

        begin
          next if e.hidden?
        rescue StandardError
          next
        end
        case e
        when ::Sketchup::Face, ::Sketchup::Edge
          pts = e.vertices.map { |v| v.position.transform(tr) }
          if pts.all? { |pt| (pt - p0) % n <= MIRROR_PLANE_EPS_IN }
            e.hidden = true
            list << e
          end
        when ::Sketchup::Group, ::Sketchup::ComponentInstance, ::Sketchup::Image
          bb = e.bounds
          ds = (0..7).map { |i| (bb.corner(i).transform(tr) - p0) % n }
          if ds.max <= MIRROR_PLANE_EPS_IN
            e.hidden = true
            list << e
          elsif ds.min >= -MIRROR_PLANE_EPS_IN
            next
          elsif (e.is_a?(::Sketchup::Group) || e.is_a?(::Sketchup::ComponentInstance)) && depth < 8
            definition = e.definition
            if definition.instances.length == 1
              hide_behind_plane(definition.entities, tr * e.transformation, p0, n, list, stats, depth + 1)
            else
              stats[:straddle] += 1
            end
          end
        end
      end
    rescue StandardError
      nil
    end

    # Recorte retangular (linhas E colunas) via ImageRep → arquivo de textura.
    def crop_image_rect(src_path, dst_path, x0, y0, cw, ch)
      return false unless defined?(::Sketchup::ImageRep)

      rep = ::Sketchup::ImageRep.new
      rep.load_file(src_path)
      w = rep.width.to_i
      h = rep.height.to_i
      bpp = rep.bits_per_pixel.to_i
      pad = rep.row_padding.to_i
      return false if w <= 0 || h <= 0 || ![24, 32].include?(bpp)

      bytes = bpp / 8
      stride = (w * bytes) + pad
      data = rep.data
      return false unless data && data.bytesize >= stride * h

      x0 = [[x0, 0].max, w - 1].min
      y0 = [[y0, 0].max, h - 1].min
      cw = [[cw, 1].max, w - x0].min
      ch = [[ch, 1].max, h - y0].min
      top_down = imagerep_top_down?(rep, data, stride, bpp, w, h)
      rows = []
      ch.times do |i|
        r = y0 + i
        mem = top_down ? r : (h - 1 - r)
        rows << data.byteslice((mem * stride) + (x0 * bytes), cw * bytes)
      end
      rows.reverse! unless top_down
      out = ::Sketchup::ImageRep.new
      out.set_data(cw, ch, bpp, 0, rows.join.force_encoding('ASCII-8BIT'))
      out.save_file(dst_path)
      File.exist?(dst_path)
    rescue StandardError
      false
    end

    # Abre a operação, renderiza o reflexo de cada plano marcado e aplica a
    # textura projetada nas faces. Devolve o estado pra end_mirrors (que
    # SEMPRE aborta a operação). Nunca levanta: qualquer falha vira relatório.
    def begin_mirrors(model, view, camera, plan, width, height, stamp)
      state = { :operation => false, :requested => 0, :applied => 0, :skipped => [], :files => [], :kinds => [] }
      entries = mirror_entries(model)
      return state if entries.empty?

      resolved = resolve_mirror_entries(model, entries, true)
      state[:requested] = resolved.length
      return state if resolved.empty?
      unless defined?(::Sketchup::ImageRep)
        state[:skipped] << 'no_imagerep'
        return state
      end

      cam = render_camera_params(view, camera, plan, width, height)
      unless cam
        state[:skipped] << 'camera'
        return state
      end

      # Agrupa por plano (normal + distância) — um render refletido por plano.
      groups = []
      resolved.each do |r|
        pts = r[:face].outer_loop.vertices.map { |v| v.position.transform(r[:transform]) }
        next if pts.length < 3

        normal = polygon_normal(pts)
        next unless normal

        p0 = pts[0]
        # Lado espelhado = o que encara a câmera.
        front_side = ((cam[:eye] - p0) % normal) >= 0
        n = front_side ? normal : normal.reverse
        r[:points] = pts
        r[:front] = front_side
        group = groups.find { |g| (g[:n] % n) > 0.9995 && ((p0 - g[:p0]) % g[:n]).abs < MIRROR_PLANE_EPS_IN }
        if group
          group[:faces] << r
        else
          groups << { :n => n, :p0 => p0, :faces => [r] }
        end
      end
      if groups.length > MIRROR_MAX_PER_CAPTURE
        state[:skipped] << 'too_many_planes'
        groups = groups.first(MIRROR_MAX_PER_CAPTURE)
      end
      return state if groups.empty?

      model.start_operation('SpaceNode: reflexo (temporário)', true)
      state[:operation] = true

      original_camera = view.camera
      original_state = camera_state_of(view)
      groups.each_with_index do |g, gi|
        n = g[:n]
        p0 = g[:p0]

        # Região do espelho na imagem (todas as faces do plano) → recorte.
        xs = []
        ys = []
        behind = false
        g[:faces].each do |r|
          r[:points].each do |pt|
            px = project_pixel(cam, pt)
            if px.nil?
              behind = true
              break
            end
            xs << px[0]
            ys << px[1]
          end
          break if behind
        end
        if behind || xs.empty?
          state[:skipped] << 'behind_camera'
          next
        end
        if xs.max < 0 || ys.max < 0 || xs.min > cam[:w] || ys.min > cam[:h]
          state[:skipped] << 'off_screen'
          next
        end

        # Teto pelo lado MAIOR (retrato 9:16 tem a altura como lado maior).
        long_edge = [cam[:w], cam[:h]].max
        s = long_edge > MIRROR_REFLECTION_EDGE ? MIRROR_REFLECTION_EDGE.to_f / long_edge : 1.0
        ref_w = [(cam[:w] * s).round, 1].max
        ref_h = [(cam[:h] * s).round, 1].max
        # Coordenadas na imagem refletida: x espelhado (a câmera refletida
        # inverte a horizontal), y igual.
        rx0 = ((cam[:w] - xs.max) * s).floor
        rx1 = ((cam[:w] - xs.min) * s).ceil
        ry0 = (ys.min * s).floor
        ry1 = (ys.max * s).ceil
        margin = [((rx1 - rx0) * 0.03).ceil, ((ry1 - ry0) * 0.03).ceil, 2].max
        rx0 = [rx0 - margin, 0].max
        ry0 = [ry0 - margin, 0].max
        rx1 = [rx1 + margin, ref_w].min
        ry1 = [ry1 + margin, ref_h].min
        cw = rx1 - rx0
        chh = ry1 - ry0
        if cw < 4 || chh < 4
          state[:skipped] << 'too_small'
          next
        end

        # Câmera refletida.
        eye2 = reflect_point(cam[:eye], p0, n)
        dir2 = reflect_vector(cam[:dir], n)
        up2 = reflect_vector(cam[:up], n)
        target2 = eye2.offset(dir2, 100.0)
        reflected = ::Sketchup::Camera.new(eye2, target2, up2)
        reflected.perspective = true
        set_vertical_fov(reflected, cam[:fov_v], cam[:w].to_f / cam[:h])
        begin
          reflected.aspect_ratio = cam[:w].to_f / cam[:h]
        rescue StandardError
          nil
        end

        hidden = []
        stats = { :visited => 0, :straddle => 0 }
        raw_path = File.join(Dir.tmpdir, "spacenode-reflect-#{stamp}-#{gi}.png")
        tex_path = File.join(Dir.tmpdir, "spacenode-reflect-#{stamp}-#{gi}-tex.png")
        ok = false
        begin
          hide_behind_plane(model.entities, ::Geom::Transformation.new, p0, n, hidden, stats, 0)
          view.camera = reflected
          ok = view.write_image(:filename => raw_path, :width => ref_w, :height => ref_h, :antialias => true)
        rescue StandardError
          ok = false
        ensure
          restore_view_camera(view, original_camera, original_state)
          hidden.each do |e|
            begin
              e.hidden = false
            rescue StandardError
              nil
            end
          end
        end
        state[:files] << raw_path
        unless ok && File.exist?(raw_path)
          state[:skipped] << 'render_failed'
          next
        end
        unless crop_image_rect(raw_path, tex_path, rx0, ry0, cw, chh)
          state[:skipped] << 'crop_failed'
          next
        end
        state[:files] << tex_path
        state[:skipped] << 'shared_definition' if stats[:straddle] > 0

        kind = g[:faces].first[:kind]
        material = nil
        begin
          material = model.materials.add("SpaceNode reflexo #{gi + 1}")
          material.texture = tex_path
          material.alpha = MIRROR_ALPHA[kind] || 1.0
        rescue StandardError
          state[:skipped] << 'texture_failed'
          next
        end

        g[:faces].each do |r|
          face = r[:face]
          # 4 cantos do retângulo envolvente da face NO PLANO → pinos
          # (projeção perspectiva de um plano é uma homografia: 4 pares
          # definem o mapeamento exato, seja qual for o contorno).
          e1 = r[:points][1] - r[:points][0]
          if e1.length < 1e-6
            state[:skipped] << 'degenerate'
            next
          end

          e1.normalize!
          e2 = n * e1
          e2.normalize!
          origin = r[:points][0]
          st = r[:points].map { |pt| v = pt - origin; [v % e1, v % e2] }
          smin = st.map(&:first).min
          smax = st.map(&:first).max
          tmin = st.map(&:last).min
          tmax = st.map(&:last).max
          corners = [[smin, tmin], [smax, tmin], [smax, tmax], [smin, tmax]].map do |sv, tv|
            origin.offset(e1, sv).offset(e2, tv)
          end
          inverse = r[:transform].inverse
          pins = []
          bad = false
          corners.each do |c|
            px = project_pixel(cam, c)
            if px.nil?
              bad = true
              break
            end
            u = (((cam[:w] - px[0]) * s) - rx0) / cw
            v = 1.0 - (((px[1] * s) - ry0) / chh)
            pins << c.transform(inverse) << ::Geom::Point3d.new(u, v, 0)
          end
          if bad
            state[:skipped] << 'behind_camera'
            next
          end
          previous = r[:front] ? face.material : face.back_material
          begin
            if r[:front]
              face.material = material
            else
              face.back_material = material
            end
            placed = face.position_material(material, pins, r[:front])
            if placed
              state[:applied] += 1
              state[:kinds] << kind
            else
              if r[:front]
                face.material = previous
              else
                face.back_material = previous
              end
              state[:skipped] << 'pin_failed'
            end
          rescue StandardError
            state[:skipped] << 'pin_failed'
          end
        end
      end
      state
    rescue StandardError => e
      state[:skipped] << "error:#{e.class.name}"
      state
    end

    def end_mirrors(model, state)
      return unless state

      if state[:operation]
        begin
          model.abort_operation
        rescue StandardError
          nil
        end
        state[:operation] = false
      end
      Array(state[:files]).each { |f| delete_quiet(f) }
    rescue StandardError
      nil
    end

    # ── Revisão de materiais: máscara a partir da seleção ───────────────────
    #
    # A seleção do SketchUp vira uma máscara 2D alinhada ao render base: dois
    # renders pela MESMA câmera e o MESMO quadro da captura (proporção e
    # nivelamento), com a seleção pintada em duas cores distintas, dentro de
    # uma operação abortada no fim (modelo intacto, nada na pilha de desfazer).
    # Onde os dois renders diferem é exatamente onde a seleção está VISÍVEL:
    # oclusão por outros objetos, vidro na frente e componentes aninhados são
    # resolvidos pelo próprio renderizador — projetar caixas ou IDs não daria
    # a área ocluída certa. Componentes com várias instâncias são tornados
    # únicos (make_unique) antes de pintar, senão as cópias entrariam na
    # máscara; a operação abortada devolve a definição compartilhada.
    SELECTION_MASK_EDGE = 1280            # lado maior da máscara (o servidor a redimensiona à imagem)
    SELECTION_MASK_COLORS = [[255, 0, 255], [0, 255, 255]].freeze
    SELECTION_MASK_DIFF_THRESHOLD = 48    # |ΔR|+|ΔG|+|ΔB| acima disso = a seleção está neste pixel
    SELECTION_PAINT_MAX_FACES = 250_000
    SELECTION_MASK_OPTIONS = {
      'RenderMode' => 2,                  # sombreado sem texturas: cor chapada, render mais rápido
      'EdgeDisplayMode' => 0,             # sem arestas: linha preta idêntica nos dois passes viraria buraco
      'DrawSilhouettes' => false,
      'DrawDepthQue' => false,
      'DrawLineEnds' => false,
      'DisplayFog' => false,
      'ModelTransparency' => false
    }.freeze

    def handle_selection_mask(raw)
      payload = parse_json(raw)
      model = ::Sketchup.active_model
      raise 'Nenhum modelo aberto no SketchUp.' unless model
      raise t(:mask_no_imagerep) unless defined?(::Sketchup::ImageRep)
      raise t(:busy) if @generating

      targets = selection_targets(model)
      raise t(:mask_select_something) if targets.empty?

      view = model.active_view
      emit('status', { :stage => 'capture', :message => t(:mask_rendering) })

      # Câmera do render base (quando o painel a tem): a máscara é calculada
      # pela vista do render, não pela vista atual — se o usuário orbitou
      # depois de renderizar, ainda assim a área cai no lugar certo da imagem.
      base_camera = payload['camera'].is_a?(Hash) ? payload['camera'] : nil
      current = snapshot_camera(view)
      camera_moved = base_camera && current ? camera_moved?(base_camera, current) : false
      photo = photo_settings_from(payload['photo'])
      frame_aspect = payload['photo'].is_a?(Hash) ? payload['photo']['frameAspect'].to_f : 0.0

      original = view.camera
      original_state = camera_state_of(view)
      temp_applied = false
      begin
        if base_camera && camera_moved
          temp = camera_from_hash(base_camera)
          if temp
            view.camera = temp
            temp_applied = true
          end
        end
        result = render_selection_mask(model, view, targets, photo, frame_aspect)
      ensure
        restore_view_camera(view, original, original_state) if temp_applied
      end

      shared = shared_instances_in_path(model)
      fingerprint = model_fingerprint
      stored = payload['modelFingerprint'].is_a?(Hash) ? payload['modelFingerprint'] : nil
      model_changed = stored && fingerprint && (stored['entities'].to_i != fingerprint[:entities] || stored['definitions'].to_i != fingerprint[:definitions])

      emit('status', { :stage => 'idle', :message => '' })
      if result[:pixels].to_i <= 0
        emit('selectionMask', { :ok => false, :message => t(:mask_no_pixels), :count => targets.length })
        return
      end
      emit('selectionMask', {
        :ok => true,
        :maskDataUrl => "data:image/png;base64,#{Base64.strict_encode64(File.binread(result[:path]))}",
        :width => result[:width],
        :height => result[:height],
        :coverage => result[:coverage].round(4),
        :count => targets.length,
        :names => targets.first(12).map { |e| entity_label(e) },
        :pids => targets.first(64).map { |e| e.respond_to?(:persistent_id) ? e.persistent_id : nil }.compact,
        :faces => result[:faces],
        :uniqueMade => result[:unique],
        :cameraMoved => camera_moved ? true : false,
        :cameraAligned => temp_applied,
        :sharedInstances => shared,
        :modelChanged => model_changed ? true : false,
        :level => result[:level] ? true : false
      })
    ensure
      delete_quiet(result && result[:path]) if defined?(result) && result.is_a?(Hash)
    end

    def selection_targets(model)
      model.selection.to_a.select do |e|
        e.is_a?(::Sketchup::Face) || e.is_a?(::Sketchup::Group) || e.is_a?(::Sketchup::ComponentInstance)
      end
    rescue StandardError
      []
    end

    def entity_label(entity)
      if entity.is_a?(::Sketchup::ComponentInstance)
        name = entity.name.to_s
        name = entity.definition.name.to_s if name.empty?
        name.empty? ? 'Componente' : name
      elsif entity.is_a?(::Sketchup::Group)
        name = entity.name.to_s
        name.empty? ? 'Grupo' : name
      else
        'Face'
      end
    rescue StandardError
      'Objeto'
    end

    # Quantas cópias a mais o contexto ativo tem: faces selecionadas dentro
    # de um componente com N instâncias são pintadas em TODAS (a face é da
    # definição). O painel avisa que as cópias entram junto.
    def shared_instances_in_path(model)
      Array(model.active_path).map do |inst|
        inst.respond_to?(:definition) ? inst.definition.instances.length - 1 : 0
      end.max || 0
    rescue StandardError
      0
    end

    def camera_from_hash(data)
      eye = vector3(data['eye'])
      target = vector3(data['target'])
      up = vector3(data['up'])
      return nil unless eye && target && up

      camera = ::Sketchup::Camera.new(
        ::Geom::Point3d.new(*eye),
        ::Geom::Point3d.new(*target),
        ::Geom::Vector3d.new(*up)
      )
      fov = data['fov']
      if data['perspective'] == false
        camera.perspective = false
        height = data['height']
        camera.height = height if height.is_a?(Numeric) && height > 0
      elsif fov.is_a?(Numeric) && fov > 0
        camera.fov = fov
      end
      camera
    rescue StandardError
      nil
    end

    # Mesma conta de quadro da captura (capture_viewport): proporção da foto,
    # ou a moldura própria da câmera, ou a viewport; lado maior = alvo.
    def capture_frame(view, camera, photo, target_edge, forced_aspect = 0.0)
      vpw = [view.vpwidth.to_i, 1].max
      vph = [view.vpheight.to_i, 1].max
      aspect = forced_aspect.to_f
      if aspect <= 0
        aspect = photo[:aspect].to_f
        if aspect <= 0
          own = begin
            camera.aspect_ratio.to_f
          rescue StandardError
            0.0
          end
          aspect = own > 0 ? own : vpw.to_f / vph
        end
      end
      if aspect >= 1.0
        width = target_edge
        height = [(target_edge / aspect).round, 1].max
      else
        height = target_edge
        width = [(target_edge * aspect).round, 1].max
      end
      frame_px = [vpw.to_f / vph >= aspect ? vph * aspect : vpw, vpw.to_f / vph >= aspect ? vph : vpw / aspect]
      scale = width.to_f / [frame_px[0], 1.0].max
      scale = 1.0 if scale < 1.0
      scale = 4.0 if scale > 4.0
      { :width => width, :height => height, :scale => scale, :aspect => aspect }
    end

    def render_selection_mask(model, view, targets, photo, frame_aspect)
      camera = view.camera
      frame = capture_frame(view, camera, photo, SELECTION_MASK_EDGE, frame_aspect)
      width = frame[:width]
      height = frame[:height]
      aspect = frame[:aspect]

      aspect_saved = nil
      if (photo[:aspect].to_f > 0 || frame_aspect.to_f > 0) && camera.respond_to?(:aspect_ratio=)
        begin
          aspect_saved = camera.aspect_ratio.to_f
          camera.aspect_ratio = aspect if (aspect_saved - aspect).abs > 0.001
        rescue StandardError
          aspect_saved = nil
        end
      end
      plan = photo[:level] ? level_plan(view, camera, width, height) : nil
      plan = nil if plan && plan[:reason]

      rendering = model.rendering_options
      clean = CLEAN_CAPTURE_OPTIONS.merge(SELECTION_MASK_OPTIONS)
      clean_saved = apply_rendering_options(rendering, clean)
      shadow_prev = nil
      begin
        shadow = model.shadow_info
        shadow_prev = shadow['DisplayShadows'] ? true : nil
        shadow['DisplayShadows'] = false if shadow_prev
      rescue StandardError
        shadow_prev = nil
      end

      stamp = "#{Time.now.strftime('%Y%m%d-%H%M%S')}-#{SecureRandom.hex(3)}"
      path_a = File.join(Dir.tmpdir, "spacenode-selmask-a-#{stamp}.png")
      path_b = File.join(Dir.tmpdir, "spacenode-selmask-b-#{stamp}.png")
      path_out = File.join(Dir.tmpdir, "spacenode-selmask-#{stamp}.png")
      stats = { :faces => 0, :unique => 0 }
      operation = false
      begin
        model.start_operation('SpaceNode: máscara da seleção (temporário)', true)
        operation = true
        material = model.materials.add("SPACENODE_MASK_#{stamp}")
        material.color = ::Sketchup::Color.new(*SELECTION_MASK_COLORS[0])
        paint_selection_targets(targets, material, stats)
        raise t(:mask_too_big) if stats[:faces] > SELECTION_PAINT_MAX_FACES

        options = { :width => width, :height => height, :antialias => false }
        options[:scale_factor] = frame[:scale] if frame[:scale] > 1.0
        write_mask_pass(view, plan, path_a, options)
        # Trocar a COR do material repinta tudo de uma vez — o segundo passe
        # não precisa percorrer a seleção de novo.
        material.color = ::Sketchup::Color.new(*SELECTION_MASK_COLORS[1])
        write_mask_pass(view, plan, path_b, options)
      ensure
        if operation
          begin
            model.abort_operation
          rescue StandardError
            nil
          end
        end
        restore_rendering_options(rendering, clean_saved)
        if shadow_prev
          begin
            model.shadow_info['DisplayShadows'] = true
          rescue StandardError
            nil
          end
        end
        if aspect_saved && (aspect_saved - aspect).abs > 0.001
          begin
            live = view.camera
            live.aspect_ratio = aspect_saved if live.respond_to?(:aspect_ratio=)
          rescue StandardError
            nil
          end
        end
      end

      diff = diff_mask_files(path_a, path_b, path_out)
      raise 'Não foi possível comparar os renders da seleção.' unless diff

      diff.merge(:path => path_out, :faces => stats[:faces], :unique => stats[:unique], :level => plan ? true : false)
    ensure
      delete_quiet(path_a) if defined?(path_a)
      delete_quiet(path_b) if defined?(path_b)
    end

    def write_mask_pass(view, plan, path, options)
      opts = options.merge(:filename => path)
      done = plan ? write_leveled_image(view, plan, path, opts) : false
      unless done
        ok = view.write_image(opts)
        raise 'Não foi possível renderizar a seleção.' unless ok && File.exist?(path)
      end
      path
    end

    def paint_selection_targets(targets, material, stats)
      targets.each do |entity|
        if entity.is_a?(::Sketchup::Face)
          paint_face(entity, material, stats)
        else
          paint_instance_tree(entity, material, stats, 0)
        end
      end
    end

    def paint_face(face, material, stats)
      face.material = material
      face.back_material = material
      stats[:faces] += 1
    rescue StandardError
      nil
    end

    def paint_instance_tree(inst, material, stats, depth)
      return if depth > 16 || stats[:faces] > SELECTION_PAINT_MAX_FACES

      definition = inst.definition
      # Definição compartilhada: pintar as faces pintaria TODAS as cópias.
      # make_unique dentro da operação abortada devolve tudo ao fim.
      if definition.instances.length > 1 && inst.respond_to?(:make_unique)
        inst.make_unique
        stats[:unique] += 1
        definition = inst.definition
      end
      begin
        inst.material = material
      rescue StandardError
        nil
      end
      definition.entities.each do |e|
        if e.is_a?(::Sketchup::Face)
          paint_face(e, material, stats)
        elsif e.is_a?(::Sketchup::Group) || e.is_a?(::Sketchup::ComponentInstance)
          paint_instance_tree(e, material, stats, depth + 1)
        end
      end
    rescue StandardError
      nil
    end

    # Diferença pixel a pixel dos dois passes → PNG branco (seleção visível)
    # sobre preto, na mesma ordem de linhas do buffer de origem (o ImageRep
    # grava o que recebe; os dois lados têm a mesma ordem).
    def diff_mask_files(path_a, path_b, out_path)
      rep_a = ::Sketchup::ImageRep.new
      rep_a.load_file(path_a)
      rep_b = ::Sketchup::ImageRep.new
      rep_b.load_file(path_b)
      w = rep_a.width.to_i
      h = rep_a.height.to_i
      bpp = rep_a.bits_per_pixel.to_i
      return nil unless w > 0 && h > 0 && [24, 32].include?(bpp)
      return nil unless rep_b.width.to_i == w && rep_b.height.to_i == h && rep_b.bits_per_pixel.to_i == bpp

      bytes = bpp / 8
      stride = (w * bytes) + rep_a.row_padding.to_i
      stride_b = (w * bytes) + rep_b.row_padding.to_i
      da = rep_a.data
      db = rep_b.data
      return nil unless da && db && da.bytesize >= stride * h && db.bytesize >= stride_b * h

      white = "\xFF\xFF\xFF".b
      black = "\x00\x00\x00".b
      black_row = black * w
      rows = Array.new(h)
      count = 0
      threshold = SELECTION_MASK_DIFF_THRESHOLD
      h.times do |y|
        ra = da.byteslice(y * stride, w * bytes)
        rb = db.byteslice(y * stride_b, w * bytes)
        if ra == rb
          rows[y] = black_row
          next
        end
        ua = ra.unpack('C*')
        ub = rb.unpack('C*')
        row = String.new(:capacity => w * 3)
        i = 0
        w.times do
          d = (ua[i] - ub[i]).abs + (ua[i + 1] - ub[i + 1]).abs + (ua[i + 2] - ub[i + 2]).abs
          if d > threshold
            row << white
            count += 1
          else
            row << black
          end
          i += bytes
        end
        rows[y] = row
      end

      out = ::Sketchup::ImageRep.new
      out.set_data(w, h, 24, 0, rows.join.force_encoding('ASCII-8BIT'))
      out.save_file(out_path)
      return nil unless File.exist?(out_path)

      { :coverage => count.to_f / (w * h), :width => w, :height => h, :pixels => count }
    rescue StandardError
      nil
    end

    def guides_overlay_supported?
      defined?(::Sketchup::Overlay) ? true : false
    end

    # Overlay é por modelo: (re)adiciona quando necessário e liga/desliga
    # conforme a guia escolhida. Sem Overlay (SketchUp < 2023) as guias
    # existem só no preview do painel.
    def sync_guides_overlay(model, settings)
      return unless guides_overlay_supported? && model.respond_to?(:overlays)

      overlay = @guides_overlay
      unless overlay && overlay.respond_to?(:valid?) && overlay.valid? && overlay.model_id == model.object_id
        overlay = nil
        begin
          model.overlays.each { |o| overlay = o if o.is_a?(GuidesOverlay) }
        rescue StandardError
          overlay = nil
        end
        unless overlay
          overlay = GuidesOverlay.new
          model.overlays.add(overlay)
        end
        overlay.model_id = model.object_id
        @guides_overlay = overlay
      end
      overlay.guide = settings[:guide].to_s
      overlay.aspect = settings[:aspect].to_f
      # Liga também quando só há proporção escolhida — o draw decide se tem o
      # que desenhar (quadro igual à viewport não desenha nada).
      wanted = overlay.guide != 'none' || overlay.aspect > 0
      overlay.enabled = wanted if overlay.enabled? != wanted
      model.active_view.invalidate
    rescue StandardError
      nil
    end

    # Segmentos (x1, y1, x2, y2) em fração do quadro — compartilhado com o
    # painel (mesma tabela em JS).
    def self.guide_segments(guide)
      phi = 0.381966
      case guide.to_s
      when 'thirds'
        [[1 / 3.0, 0, 1 / 3.0, 1], [2 / 3.0, 0, 2 / 3.0, 1], [0, 1 / 3.0, 1, 1 / 3.0], [0, 2 / 3.0, 1, 2 / 3.0]]
      when 'golden'
        [[phi, 0, phi, 1], [1 - phi, 0, 1 - phi, 1], [0, phi, 1, phi], [0, 1 - phi, 1, 1 - phi]]
      when 'center'
        [[0.5, 0, 0.5, 1], [0, 0.5, 1, 0.5]]
      when 'diagonals'
        [[0, 0, 1, 1], [1, 0, 0, 1]]
      else
        []
      end
    end

    # Plano de captura nivelada ("shift" de lente): câmera temporária com a
    # direção horizontal e fov vertical maior (fov + 2·inclinação), render
    # mais alto e recorte da faixa que corresponde ao quadro original. As
    # verticais saem paralelas e o enquadramento vertical é preservado (a
    # cobertura horizontal fica um pouco mais larga — geometria do plano
    # vertical). nil = nada a fazer; { :reason } = não dá.
    # Razões "brandas" (nada a fazer, a imagem já sai certa): not_perspective,
    # native_2d, already_level — o painel não avisa nesses casos.
    def level_plan(view, camera, width, height)
      return { :reason => 'not_perspective' } unless camera.perspective?
      return { :reason => 'native_2d' } if camera.respond_to?(:is_2d?) && camera.is_2d?

      tilt_deg = camera_tilt_deg(camera)
      return { :reason => 'already_level', :tilt => tilt_deg.round(1) } if tilt_deg.abs < PHOTO_LEVEL_MIN_DEG
      return { :reason => 'too_steep', :tilt => tilt_deg.round(1) } if tilt_deg.abs > PHOTO_LEVEL_MAX_DEG

      aspect = width.to_f / height
      fv = vertical_fov_deg(camera, frame_aspect(view, camera)) * Math::PI / 180.0
      tilt = tilt_deg * Math::PI / 180.0
      half = tilt.abs + fv / 2.0
      fov2_deg = half * 360.0 / Math::PI
      return { :reason => 'too_steep', :tilt => tilt_deg.round(1) } if fov2_deg > PHOTO_FOV_MAX_DEG

      span = Math.tan(tilt + fv / 2.0) - Math.tan(tilt - fv / 2.0)
      return { :reason => 'degenerate' } if span <= 0

      render_h = (2.0 * height * Math.tan(half) / span).ceil
      render_h = height if render_h < height
      top = ((render_h / 2.0) * (1.0 - Math.tan(tilt + fv / 2.0) / Math.tan(half))).round
      top = 0 if top < 0
      top = render_h - height if top > render_h - height

      dir = camera.direction
      flat = ::Geom::Vector3d.new(dir.x, dir.y, 0)
      return { :reason => 'degenerate' } if flat.length < 1e-6

      flat.normalize!
      dist = camera.eye.distance(camera.target)
      dist = 100.0 if dist < 1e-3
      target = camera.eye.offset(flat, dist)
      {
        :eye => camera.eye, :target => target,
        :fov_v => fov2_deg, :width => width, :render_h => render_h,
        :top => top, :height => height, :tilt => tilt_deg.round(1), :aspect => aspect
      }
    rescue StandardError
      { :reason => 'error' }
    end

    def leveled_camera_for(plan)
      camera = ::Sketchup::Camera.new(plan[:eye], plan[:target], ::Geom::Vector3d.new(0, 0, 1))
      camera.perspective = true
      render_aspect = plan[:width].to_f / plan[:render_h]
      set_vertical_fov(camera, plan[:fov_v], render_aspect)
      camera.aspect_ratio = render_aspect if camera.respond_to?(:aspect_ratio=)
      camera
    end

    # Renderiza com a câmera nivelada e recorta a faixa. Devolve true se o
    # arquivo em `path` ficou pronto; false mantém a captura normal.
    def write_leveled_image(view, plan, path, options)
      original = view.camera
      original_state = camera_state_of(view)
      temp = leveled_camera_for(plan)
      scale = options[:height].to_f / plan[:height]
      scale = 1.0 if scale <= 0
      render_h = (plan[:render_h] * scale).round
      top = (plan[:top] * scale).round
      height = options[:height].to_i
      render_h = height if render_h < height
      top = render_h - height if top > render_h - height
      top = 0 if top < 0

      write_options = options.merge(:height => render_h)
      begin
        view.camera = temp
        ok = view.write_image(write_options)
      ensure
        restore_view_camera(view, original, original_state)
      end
      return false unless ok && File.exist?(path)

      crop_rows(path, top, height)
    rescue StandardError
      false
    end

    # Recorte vertical no lugar via ImageRep (SketchUp 2018+). A ordem das
    # linhas do buffer não é documentada — detectamos comparando as bordas
    # com color_at_uv (v=0 é a base da imagem, por doc).
    def crop_rows(path, top, height)
      return false unless defined?(::Sketchup::ImageRep)

      rep = ::Sketchup::ImageRep.new
      rep.load_file(path)
      w = rep.width.to_i
      h = rep.height.to_i
      bpp = rep.bits_per_pixel.to_i
      pad = rep.row_padding.to_i
      return false if w <= 0 || h <= 0 || ![8, 24, 32].include?(bpp)
      return true if top <= 0 && height >= h

      stride = ((w * bpp) / 8) + pad
      data = rep.data
      return false unless data && data.bytesize >= stride * h

      height = h - top if top + height > h
      first = imagerep_top_down?(rep, data, stride, bpp, w, h) ? top : (h - top - height)
      sliced = data.byteslice(first * stride, height * stride)
      return false unless sliced && sliced.bytesize == height * stride

      out = ::Sketchup::ImageRep.new
      out.set_data(w, height, bpp, pad, sliced.force_encoding('ASCII-8BIT'))
      out.save_file(path)
      File.exist?(path)
    rescue StandardError
      false
    end

    def imagerep_top_down?(rep, data, stride, bpp, w, h)
      return true if h < 2 || bpp < 24

      bytes = bpp / 8
      columns = [0.1, 0.3, 0.5, 0.7, 0.9].map { |f| [(w * f).floor, w - 1].min }
      score_top_down = 0
      score_bottom_up = 0
      columns.each do |x|
        first = data.byteslice(x * bytes, 3)
        last = data.byteslice((h - 1) * stride + x * bytes, 3)
        next unless first && last

        u = (x + 0.5) / w
        top_color = rep.color_at_uv(u, 1.0 - (0.5 / h), false)
        bottom_color = rep.color_at_uv(u, 0.5 / h, false)
        next unless top_color && bottom_color

        score_top_down += 1 if pixel_matches?(first, top_color) || pixel_matches?(last, bottom_color)
        score_bottom_up += 1 if pixel_matches?(first, bottom_color) || pixel_matches?(last, top_color)
      end
      score_top_down >= score_bottom_up
    rescue StandardError
      true
    end

    def pixel_matches?(raw, color)
      b = raw.bytes
      return false if b.length < 3

      r, g, bl = color.red, color.green, color.blue
      close = ->(x, y) { (x - y).abs <= 3 }
      (close.call(b[0], r) && close.call(b[1], g) && close.call(b[2], bl)) ||
        (close.call(b[0], bl) && close.call(b[1], g) && close.call(b[2], r))
    end

    # ── Sol / câmera / fatos do modelo ──────────────────────────────────────

    # Override temporário do sol (só durante a captura). Devolve o estado
    # salvo pra restauro manual — ShadowInfo tem o mesmo caveat de undo das
    # RenderingOptions.
    def apply_sun_override(model, preset)
      key = preset.to_s
      return nil if key.empty? || key == 'atual' || !SUN_PRESETS.include?(key)

      shadow = model.shadow_info
      saved = {}
      begin
        saved['ShadowTime'] = shadow['ShadowTime']
        saved['DisplayShadows'] = shadow['DisplayShadows']
        target = sun_time_for(shadow, key)
        return nil unless target

        shadow['ShadowTime'] = target
        shadow['DisplayShadows'] = true
        saved
      rescue StandardError
        nil
      end
    end

    def restore_sun_override(model, saved)
      return unless saved

      shadow = model.shadow_info
      saved.each do |key, value|
        begin
          shadow[key] = value unless value.nil?
        rescue StandardError
          nil
        end
      end
    rescue StandardError
      nil
    end

    # ShadowTime do SketchUp guarda o relógio de parede nos componentes UTC
    # do Time — lemos e escrevemos SEMPRE por .utc pra ficar consistente.
    def sun_time_for(shadow, preset)
      base = shadow['ShadowTime'] || Time.now
      wall = base.utc
      case preset
      when 'manha'   then Time.utc(wall.year, wall.month, wall.day, 9, 0)
      when 'meiodia' then Time.utc(wall.year, wall.month, wall.day, 12, 30)
      when 'tarde'   then Time.utc(wall.year, wall.month, wall.day, 15, 30)
      when 'golden'
        sunset = shadow['SunSet']
        if sunset
          s = sunset.utc
          Time.utc(wall.year, wall.month, wall.day, s.hour, s.min) - (45 * 60)
        else
          Time.utc(wall.year, wall.month, wall.day, 17, 45)
        end
      end
    rescue StandardError
      nil
    end

    # Posição solar aproximada (declinação + ângulo horário — NOAA
    # simplificado; erro < ~2°, suficiente pra direção descritiva no prompt).
    def solar_position(lat_deg, lon_deg, wall_time, tz_offset)
      d2r = Math::PI / 180.0
      day = wall_time.yday
      declination = -23.44 * Math.cos(d2r * (360.0 / 365.0) * (day + 10))
      solar_hour = wall_time.hour + (wall_time.min / 60.0) + (lon_deg / 15.0 - tz_offset.to_f)
      hour_angle = (solar_hour - 12.0) * 15.0

      lat = lat_deg * d2r
      dec = declination * d2r
      hra = hour_angle * d2r
      sin_elevation = (Math.sin(lat) * Math.sin(dec)) + (Math.cos(lat) * Math.cos(dec) * Math.cos(hra))
      sin_elevation = 1.0 if sin_elevation > 1.0
      sin_elevation = -1.0 if sin_elevation < -1.0
      elevation = Math.asin(sin_elevation) / d2r
      azimuth = Math.atan2(Math.sin(hra), (Math.cos(hra) * Math.sin(lat)) - (Math.tan(dec) * Math.cos(lat))) / d2r
      [(azimuth + 180.0) % 360.0, elevation]
    end

    # Ativa uma cena PRA CAPTURA de forma fiel. O selected_page= aplica
    # tags/estilo/sombras, MAS a troca de câmera dele é ADIADA (anima "como se
    # o usuário clicasse na aba") e não assenta antes do write_image seguinte
    # — por isso todas as cenas saíam com a vista que estava na tela. A cura é
    # setar view.camera direto: manipulação de câmera é SÍNCRONA e o
    # write_image (source :image) renderiza a partir dela na hora.
    def apply_page_for_capture(model, page)
      pages = model.pages
      begin
        old_transition = page.transition_time
        begin
          page.transition_time = 0
          pages.selected_page = page
        ensure
          page.transition_time = old_transition if old_transition
        end
      rescue StandardError
        nil
      end
      begin
        uses_camera = page.respond_to?(:use_camera?) ? page.use_camera? : true
        model.active_view.camera = page.camera if uses_camera
      rescue StandardError
        nil
      end
    end

    # view.camera devolve a câmera VIVA da vista. Guardar essa referência e
    # reatribuí-la depois pode não restaurar nada (o SketchUp escreve os
    # valores no próprio objeto), e aí a viewport fica na câmera temporária —
    # a refletida do espelho ou a nivelada. Guardamos os números JUNTO com a
    # referência: restaura pela referência, que preserva estados que um
    # Camera.new não reproduz (perspectiva de 2 pontos nativa, por exemplo), e
    # só remonta a partir dos números se a vista não tiver voltado.
    def camera_state_of(view)
      c = view.camera
      {
        :eye => c.eye, :target => c.target, :up => c.up,
        :perspective => c.perspective? ? true : false,
        :fov => (c.perspective? ? c.fov : nil),
        :height => (c.perspective? ? nil : c.height),
        :aspect_ratio => (c.respond_to?(:aspect_ratio) ? c.aspect_ratio.to_f : nil)
      }
    rescue StandardError
      nil
    end

    def camera_matches?(camera, state)
      return true unless state
      return false unless camera
      camera.eye.distance(state[:eye]) < 1e-3 && camera.target.distance(state[:target]) < 1e-3
    rescue StandardError
      false
    end

    def restore_view_camera(view, original, state)
      begin
        view.camera = original if original
      rescue StandardError
        nil
      end
      return true if camera_matches?(view.camera, state)

      begin
        cam = ::Sketchup::Camera.new(state[:eye], state[:target], state[:up])
        cam.perspective = state[:perspective] ? true : false
        if state[:perspective]
          cam.fov = state[:fov] if state[:fov]
        elsif state[:height]
          cam.height = state[:height]
        end
        cam.aspect_ratio = state[:aspect_ratio] if state[:aspect_ratio] && cam.respond_to?(:aspect_ratio=)
        view.camera = cam
        true
      rescue StandardError
        false
      end
    end

    def snapshot_camera(view)
      camera = view.camera
      data = {
        :eye => camera.eye.to_a,
        :target => camera.target.to_a,
        :up => camera.up.to_a,
        :perspective => camera.perspective? ? true : false
      }
      if camera.perspective?
        data[:fov] = camera.fov
      else
        # Em projeção paralela o "zoom" é a altura de vista (polegadas).
        data[:height] = camera.height
      end
      data
    rescue StandardError
      nil
    end

    def restore_camera(raw)
      payload = parse_json(raw)
      data = payload['camera'].is_a?(Hash) ? payload['camera'] : payload
      eye = vector3(data['eye'])
      target = vector3(data['target'])
      up = vector3(data['up'])
      unless eye && target && up
        emit_error('Esta geração não guardou a câmera.')
        return
      end

      camera = ::Sketchup::Camera.new(
        ::Geom::Point3d.new(*eye),
        ::Geom::Point3d.new(*target),
        ::Geom::Vector3d.new(*up)
      )
      fov = data['fov']
      if data['perspective'] == false
        camera.perspective = false
        height = data['height']
        camera.height = height if height.is_a?(Numeric) && height > 0
      elsif fov.is_a?(Numeric) && fov > 0
        camera.fov = fov
      end

      model = ::Sketchup.active_model
      raise 'Nenhum modelo aberto no SketchUp.' unless model

      model.active_view.camera = camera
      emit('status', { :stage => 'idle', :message => t(:view_restored) })
    end

    def vector3(value)
      return nil unless value.is_a?(Array) && value.length == 3
      return nil unless value.all? { |v| v.is_a?(Numeric) }

      value.map(&:to_f)
    end

    # Fatos medidos do modelo pro prompt (câmera + sol) — best-effort: nil
    # em qualquer falha; o servidor sanitiza de novo. Lê o estado VIGENTE
    # (chamado dentro da captura, com override de sol ainda aplicado).
    def collect_model_facts(view = nil, camera = nil, two_point = nil)
      model = ::Sketchup.active_model
      return nil unless model

      facts = {}
      begin
        view ||= model.active_view
        camera ||= view.camera
        if camera.perspective?
          cf = camera_facts(view, camera, two_point) || {}
          cam = {}
          cam[:fovDeg] = cf[:fovDeg] if cf[:fovDeg]
          cam[:focalLengthMm] = cf[:focalLengthMm] if cf[:focalLengthMm]
          cam[:twoPoint] = true if cf[:twoPoint]
          cam[:eyeHeightM] = cf[:eyeHeightM] if cf[:eyeHeightM]
          facts[:camera] = cam unless cam.empty?
          facts[:room] = cf[:room] if cf[:room].is_a?(Hash) && !cf[:room].empty?
        end
      rescue StandardError
        nil
      end

      begin
        shadow = model.shadow_info
        st = shadow['ShadowTime']
        if st
          wall = st.utc
          lat = shadow['Latitude'].to_f
          lon = shadow['Longitude'].to_f
          tz = shadow['TZOffset'].to_f
          azimuth, elevation = solar_position(lat, lon, wall, tz)
          sun = {
            :azimuthDeg => azimuth.round(1),
            :elevationDeg => elevation.round(1),
            :localTime => wall.strftime('%H:%M'),
            :date => wall.strftime('%d %b')
          }
          city = shadow['City'].to_s
          sun[:city] = city[0, 40] unless city.empty?
          sun[:shadowsVisible] = true if shadow['DisplayShadows']
          facts[:sun] = sun
        end
      rescue StandardError
        nil
      end

      facts.empty? ? nil : facts
    end

    # Altura do corte: 1,20 m acima do PISO onde a câmera está (é o pavimento
    # que o usuário está vendo). Sem piso sob a câmera — vista externa, câmera
    # no ar — cai pra base do modelo, que é o térreo.
    def plan_cut_z(model, view)
      eye = view.camera.eye
      floor_z = floor_under(model, eye)
      base = floor_z || model.bounds.min.z
      base + PLAN_CUT_HEIGHT_M * INCH_PER_M
    rescue StandardError
      model.bounds.min.z + PLAN_CUT_HEIGHT_M * INCH_PER_M
    end

    # Câmera de planta: topo, paralela, enquadrando o modelo inteiro. Em
    # projeção paralela o "zoom" é camera.height (altura de vista em polegadas)
    # — não existe fov.
    def plan_camera_for(bounds, aspect)
      center = bounds.center
      eye = ::Geom::Point3d.new(center.x, center.y, bounds.max.z + 1000.0)
      target = ::Geom::Point3d.new(center.x, center.y, bounds.min.z)
      cam = ::Sketchup::Camera.new(eye, target, ::Geom::Vector3d.new(0, 1, 0))
      cam.perspective = false
      plan_w = bounds.width.to_f * PLAN_MARGIN
      plan_h = bounds.height.to_f * PLAN_MARGIN
      cam.height = [plan_h, aspect > 0 ? plan_w / aspect : plan_h].max
      begin
        cam.aspect_ratio = aspect if cam.respond_to?(:aspect_ratio=) && aspect > 0
      rescue StandardError
        nil
      end
      cam
    end

    # Devolve { :path, :section } — section conta DE ONDE veio o corte, porque
    # é o que o usuário precisa saber se a planta sair errada: 'model' = o
    # corte que já estava ativo no arquivo (respeitamos, não mexemos), 'temp' =
    # criamos um e desfizemos, 'none' = não deu (e aí a planta mostra o telhado).
    def capture_plan(spec)
      model = ::Sketchup.active_model
      raise t(:plan_no_model) unless model

      view = model.active_view
      bounds = model.bounds
      raise t(:plan_empty) if bounds.nil? || bounds.width.to_f <= 0 || bounds.height.to_f <= 0

      plan_w = bounds.width.to_f * PLAN_MARGIN
      plan_h = bounds.height.to_f * PLAN_MARGIN
      aspect = plan_h > 0 ? plan_w / plan_h : 1.0
      edge = CAPTURE_EDGE['2k']
      if aspect >= 1.0
        width = edge
        height = [(edge / aspect).round, 1].max
      else
        height = edge
        width = [(edge * aspect).round, 1].max
      end

      stamp = "#{Time.now.strftime('%Y%m%d-%H%M%S')}-#{SecureRandom.hex(3)}"
      path = File.join(Dir.tmpdir, "spacenode-planta-#{stamp}.png")

      camera_state = camera_state_of(view)
      original_camera = view.camera
      rendering = model.rendering_options
      clean_saved = nil
      section_source = 'none'
      operation = false
      previous_section = nil
      temp_plane = nil

      begin
        # Corte que o arquivo JÁ tem manda: quem mantém uma cena de planta no
        # .skp cortou onde queria, e sobrescrever isso seria trocar o projeto
        # do usuário pelo nosso palpite.
        existing = begin
          model.active_section_plane
        rescue StandardError
          nil
        end

        if existing
          section_source = 'model'
        else
          begin
            model.start_operation('SpaceNode: planta (temporário)', true)
            operation = true
            cut_z = plan_cut_z(model, view)
            center = bounds.center
            plane = [::Geom::Point3d.new(center.x, center.y, cut_z), ::Geom::Vector3d.new(0, 0, 1)]
            temp_plane = model.entities.add_section_plane(plane)
            if temp_plane
              previous_section = model.active_section_plane
              # A normal aponta pro lado que SOME: (0,0,1) esconde o que está
              # acima do corte, que é o telhado. Se um dia sair invertido, é
              # este vetor.
              temp_plane.activate if temp_plane.respond_to?(:activate)
              model.active_section_plane = temp_plane if model.respond_to?(:active_section_plane=)
              section_source = 'temp'
            end
          rescue StandardError
            section_source = 'none'
          end
        end

        clean_saved = apply_rendering_options(rendering, PLAN_CAPTURE_OPTIONS)
        view.camera = plan_camera_for(bounds, width.to_f / height)
        ok = view.write_image(:filename => path, :width => width, :height => height, :antialias => true)
        raise t(:plan_failed) unless ok && File.exist?(path)
      ensure
        restore_rendering_options(rendering, clean_saved) if clean_saved
        begin
          model.active_section_plane = previous_section if section_source == 'temp' && model.respond_to?(:active_section_plane=)
        rescue StandardError
          nil
        end
        # abort_operation desfaz o plano criado; RenderingOptions e câmera não
        # entram em operação e são restaurados à mão (acima e abaixo).
        begin
          model.abort_operation if operation
        rescue StandardError
          nil
        end
        restore_view_camera(view, original_camera, camera_state)
      end

      { :path => path, :section => section_source, :width => width, :height => height }
    end

    # ── Cenas / materiais do modelo ─────────────────────────────────────────

    # Nova cena com a vista atual. O lote e o Space vivem de cenas — e criar
    # cena é trabalho manual no SketchUp (menu, nomear, conferir). pages.add
    # captura a câmera viva e já seleciona a página nova.
    def handle_add_scene
      model = ::Sketchup.active_model
      raise t(:scene_no_model) unless model

      pages = model.pages
      page = pages.add(unique_page_name(pages, t(:scene_base_name)))
      raise t(:scene_failed) unless page

      emit('sceneAdded', { :name => page.name.to_s })
      list_scenes
      page.name.to_s
    end

    def unique_page_name(pages, base)
      taken = {}
      pages.each { |p| taken[p.name.to_s] = true }
      index = pages.count + 1
      index += 1 while taken["#{base} #{index}"]
      "#{base} #{index}"
    end

    # Nome da cena selecionada (nil fora de cena): vai no diário como origem
    # do render e da revisão.
    def current_scene_name
      model = ::Sketchup.active_model
      return nil unless model

      page = model.pages.selected_page
      page ? page.name.to_s : nil
    rescue StandardError
      nil
    end

    def list_scenes
      model = ::Sketchup.active_model
      scenes = []
      selected = nil
      if model
        begin
          pages = model.pages
          pages.each_with_index do |page, index|
            scenes << { :index => index, :name => page.name.to_s }
            selected = index if pages.selected_page && page.equal?(pages.selected_page)
          end
        rescue StandardError
          nil
        end
      end
      emit('scenes', { :scenes => scenes, :selectedIndex => selected })
    end

    def list_materials
      model = ::Sketchup.active_model
      materials = []
      if model
        begin
          model.materials.each do |material|
            next unless material.texture

            display = material.display_name.to_s
            display = material.name.to_s if display.empty?
            ext, _mime = texture_export_format(material)
            entry = { :name => material.name.to_s, :displayName => display }
            # Textura .tif/.bmp/.psd… não sai como jpg/png — o painel mostra
            # desabilitado em vez de deixar o usuário escolher e não receber.
            entry[:unsupported] = true unless ext
            materials << entry
            break if materials.length >= 40
          end
        rescue StandardError
          nil
        end
      end
      emit('materials', { :materials => materials })
    end

    def capture_event_payload(path)
      size = @last_capture_size || [4, 3]
      {
        :ok => true,
        :imageDataUrl => thumbnail_data_url(path),
        :width => size[0],
        :height => size[1],
        :capturedAt => Time.now.iso8601
      }
    end

    # Preparação fotorrealista da captura: a higiene fixa (CLEAN_CAPTURE_OPTIONS)
    # mais o modo de render, que depende do estilo VIGENTE — só promovemos pra
    # texturizado quem está num modo conhecido que a IA leria como desenho
    # (wireframe, linha escondida, sombreado sem textura, monocromático).
    # Estilo fora dessa lista fica como está: é escolha do usuário.
    def photo_capture_options(rendering)
      clean = CLEAN_CAPTURE_OPTIONS.dup
      begin
        mode = rendering['RenderMode']
        clean['RenderMode'] = PHOTO_RENDER_MODE if mode.is_a?(Integer) && mode != PHOTO_RENDER_MODE && [0, 1, 2, 5].include?(mode)
      rescue StandardError
        nil
      end
      clean
    end

    # Aplica overrides de RenderingOptions devolvendo APENAS o que mudou (pra
    # restauração exata). Chave inexistente na versão (nil) é pulada.
    def apply_rendering_options(rendering, overrides)
      saved = {}
      overrides.each do |key, value|
        begin
          current = rendering[key]
          next if current.nil?
          next if current == value

          saved[key] = current
          rendering[key] = value
        rescue StandardError
          nil
        end
      end
      saved
    end

    def restore_rendering_options(rendering, saved)
      return unless saved

      saved.each do |key, value|
        begin
          rendering[key] = value
        rescue StandardError
          nil
        end
      end
    end

    # Captura determinística. opts:
    #   :sun_preset — 'atual'|'manha'|'meiodia'|'tarde'|'golden' (sol aplicado
    #                 só durante a captura, com restauro manual do ShadowInfo)
    #   :edge_map   — true captura também o hidden-line da MESMA câmera
    #   :photo      — { :aspect, :level } (proporção do quadro; nivelar
    #                 verticais com câmera temporária + recorte)
    # Retorna { :path, :edge_path } e preenche @last_capture_size/mime/camera.
    def capture_viewport(resolution, opts = {})
      model = ::Sketchup.active_model
      raise 'Nenhum modelo aberto no SketchUp.' unless model

      view = model.active_view
      vpw = [view.vpwidth.to_i, 1].max
      vph = [view.vpheight.to_i, 1].max

      photo = opts[:photo] || @photo || photo_settings_from(nil)
      capture_camera = view.camera
      aspect = photo[:aspect].to_f
      if aspect <= 0
        # Livre: se o usuário já pôs uma moldura na câmera (Advanced Camera
        # Tools etc.), a captura segue ELA; senão, a viewport.
        own = begin
          capture_camera.aspect_ratio.to_f
        rescue StandardError
          0.0
        end
        aspect = own > 0 ? own : vpw.to_f / vph
      end
      # Quadro: lado maior = alvo da resolução; o outro segue a proporção.
      # A moldura (aspect_ratio) é aplicada na câmera antes do write_image
      # pra pixels e quadro concordarem; sem moldura escolhida, o quadro é a
      # viewport (comportamento anterior).
      target_edge = CAPTURE_EDGE[resolution.to_s] || CAPTURE_EDGE['2k']
      if aspect >= 1.0
        width = target_edge
        height = [(target_edge / aspect).round, 1].max
      else
        height = target_edge
        width = [(target_edge * aspect).round, 1].max
      end
      frame_px = [vpw.to_f / vph >= aspect ? vph * aspect : vpw, vpw.to_f / vph >= aspect ? vph : vpw / aspect]
      scale = width.to_f / [frame_px[0], 1.0].max
      scale = 1.0 if scale < 1.0
      scale = 4.0 if scale > 4.0

      aspect_saved = nil
      if photo[:aspect].to_f > 0 && capture_camera.respond_to?(:aspect_ratio=)
        begin
          aspect_saved = capture_camera.aspect_ratio.to_f
          capture_camera.aspect_ratio = aspect if (aspect_saved - aspect).abs > 0.001
        rescue StandardError
          aspect_saved = nil
        end
      end
      level_requested = photo[:level] ? true : false
      plan = level_requested ? level_plan(view, capture_camera, width, height) : nil
      level_reason = plan && plan[:reason] ? plan[:reason] : nil
      plan = nil if level_reason
      level_applied = false
      # "Voltar à vista" restaura a câmera do USUÁRIO — nunca a temporária.
      @last_capture_camera = snapshot_camera(view)

      stamp = "#{Time.now.strftime('%Y%m%d-%H%M%S')}-#{SecureRandom.hex(3)}"
      path = File.join(Dir.tmpdir, "spacenode-viewport-#{stamp}.png")
      edge_path = nil

      rendering = model.rendering_options
      sun_preset = opts[:sun_preset].to_s
      sun_requested = !sun_preset.empty? && sun_preset != 'atual'
      sun_saved = apply_sun_override(model, opts[:sun_preset])
      # Higiene salva/restaurada MANUALMENTE — RenderingOptions não são
      # registradas em operações (abort_operation não as reverte; só viraram
      # undoáveis no SketchUp 2026, e apenas no nível de Page).
      clean_saved = apply_rendering_options(rendering, photo_capture_options(rendering))
      edge_reason = opts[:edge_map] ? 'write_failed' : 'not_requested'
      mirrors = nil

      begin
        # Reflexos: render refletido + textura projetada, dentro de uma
        # operação que end_mirrors aborta no ensure (modelo intocado).
        mirrors = begin_mirrors(model, view, capture_camera, plan, width, height, stamp) unless opts[:skip_mirrors]

        options = {
          :filename => path,
          :width => width,
          :height => height,
          :antialias => true
        }
        options[:scale_factor] = scale if scale > 1.0

        if plan
          level_applied = write_leveled_image(view, plan, path, options)
          level_reason = 'render_failed' unless level_applied
        end
        unless level_applied
          ok = view.write_image(options)
          raise 'Não foi possível capturar a vista atual.' unless ok && File.exist?(path)
        end

        # Um viewport 4K em PNG pode passar do teto da área de upload — cai
        # pra JPEG de alta qualidade antes de falhar. O teto é da ÁREA de
        # destino (render-source 15 MB; spaces-sketch 10 MB via :max_bytes).
        max_bytes = opts[:max_bytes] || SOURCE_PNG_MAX_BYTES
        if File.size(path) > max_bytes
          jpg = path.sub(/\.png\z/, '.jpg')
          if level_applied
            # Já recortado: reencoda o próprio arquivo (ImageRep salva jpg).
            begin
              rep = ::Sketchup::ImageRep.new
              rep.load_file(path)
              rep.save_file(jpg)
            rescue StandardError
              nil
            end
          else
            view.write_image(
              :filename => jpg,
              :width => width,
              :height => height,
              :antialias => true,
              :compression => 0.92
            )
          end
          if File.exist?(jpg)
            begin
              File.delete(path)
            rescue StandardError
              nil
            end
            path = jpg
          end
        end

        # Segunda captura pequena só pro preview do painel — nunca injetamos
        # o arquivo cheio (megabytes de base64 dentro de execute_script
        # travam o CEF). Mesmo quadro (proporção e nivelamento) da captura.
        preview = "#{path}.preview.jpg"
        preview_scale = 900.0 / [width, height].max
        preview_scale = 1.0 if preview_scale > 1.0
        preview_w = [(width * preview_scale).round, 1].max
        preview_h = [(height * preview_scale).round, 1].max
        preview_options = {
          :filename => preview,
          :width => preview_w,
          :height => preview_h,
          :antialias => true,
          :compression => 0.85
        }
        preview_done = false
        if level_applied
          preview_done = write_leveled_image(view, plan, preview, preview_options)
        end
        view.write_image(preview_options) unless preview_done
        @last_preview_path = File.exist?(preview) ? preview : nil

        # Fatos do modelo coletados AQUI, com o override de sol ainda
        # aplicado — coletar depois do ensure descreveria o sol restaurado,
        # contradizendo as sombras realmente visíveis na captura. A câmera
        # descrita é a do usuário (lente/altura); twoPoint só é verdade se
        # a captura saiu nivelada (ou a câmera já era).
        facts = collect_model_facts(view, capture_camera, level_applied ? true : nil)

        # Edge map nativo: hidden-line da MESMA câmera, MESMO tamanho (o
        # condicionamento estrutural exige alinhamento pixel a pixel).
        # Falha aqui nunca derruba a captura — segue sem edge map.
        if opts[:edge_map]
          edge_saved = apply_rendering_options(rendering, EDGE_CAPTURE_OPTIONS.merge(edge_pass_colors))
          # Sombras poluiriam o mapa de arestas (hidden line renderiza
          # sombras!) — desligadas via ShadowInfo, que é onde elas vivem.
          edge_shadow_prev = nil
          begin
            shadow = model.shadow_info
            edge_shadow_prev = shadow['DisplayShadows'] ? true : nil
            shadow['DisplayShadows'] = false if edge_shadow_prev
          rescue StandardError
            edge_shadow_prev = nil
          end
          begin
            candidate = File.join(Dir.tmpdir, "spacenode-edge-#{stamp}.png")
            edge_options = {
              :filename => candidate,
              :width => width,
              :height => height,
              :antialias => true
            }
            edge_options[:scale_factor] = scale if scale > 1.0
            # Mesmo plano nivelado da captura — o edge map precisa casar
            # pixel a pixel; se o recorte falhar aqui, segue sem edge map.
            edge_done = level_applied ? write_leveled_image(view, plan, candidate, edge_options) : false
            if level_applied && !edge_done
              delete_quiet(candidate)
              edge_reason = 'level_mismatch'
            elsif !level_applied
              view.write_image(edge_options)
            end
            if File.exist?(candidate)
              if File.size(candidate) > 14_000_000
                edge_reason = 'too_large'
                delete_quiet(candidate)
              elsif edge_map_blank?(candidate)
                # Sem tinta (quadro vazio, estilo que ainda assim não desenha):
                # melhor nenhum mapa do que um mapa branco como verdade.
                edge_reason = 'empty'
                delete_quiet(candidate)
              else
                edge_path = candidate
                edge_reason = nil
              end
            end
          rescue StandardError
            edge_path = nil
            edge_reason = 'write_failed'
          ensure
            restore_rendering_options(rendering, edge_saved)
            if edge_shadow_prev
              begin
                model.shadow_info['DisplayShadows'] = true
              rescue StandardError
                nil
              end
            end
          end
        end
      ensure
        end_mirrors(model, mirrors)
        restore_rendering_options(rendering, clean_saved)
        restore_sun_override(model, sun_saved)
        # Moldura temporária (só quando a câmera não tinha a escolhida).
        # Restaurada na câmera VIVA: se algum passo (espelho, nivelamento)
        # trocou o objeto da vista, capture_camera virou cópia solta e
        # escrever nela deixaria a moldura presa na viewport do usuário.
        if aspect_saved && (aspect_saved - aspect).abs > 0.001
          begin
            live = view.camera
            live.aspect_ratio = aspect_saved if live.respond_to?(:aspect_ratio=)
          rescue StandardError
            nil
          end
        end
      end

      @last_capture_size = [width, height]
      @last_capture_mime = path.end_with?('.jpg') ? 'image/jpeg' : 'image/png'
      photo_report = {
        :aspect => photo[:aspect].to_f > 0 ? photo[:aspect].to_f.round(4) : 0,
        # Proporção EFETIVA do quadro (inclui "Livre" = viewport ou moldura
        # própria da câmera): é ela que a máscara da seleção reproduz.
        :frameAspect => (width.to_f / height).round(4),
        :levelRequested => level_requested,
        :levelApplied => level_applied,
        :levelReason => level_reason,
        :tiltDeg => plan ? plan[:tilt] : (level_requested ? camera_tilt_deg(capture_camera).round(1) : nil),
        :mirrorsRequested => mirrors ? mirrors[:requested].to_i : 0,
        :mirrorsApplied => mirrors ? mirrors[:applied].to_i : 0,
        :mirrorReasons => mirrors ? mirrors[:skipped].uniq : []
      }
      if facts.is_a?(Hash) && mirrors && mirrors[:applied].to_i > 0
        facts[:mirrors] = {
          :count => mirrors[:applied].to_i,
          :glass => mirrors[:kinds].count { |k| k == 'glass' }
        }
      end
      {
        :path => path, :edge_path => edge_path, :facts => facts,
        # Relatório honesto do que a captura conseguiu — vai pro painel no
        # resultado (o usuário paga o máximo e precisa saber se recebeu).
        :edge_reason => edge_reason,
        :sun_requested => sun_requested,
        :sun_applied => sun_requested && !sun_saved.nil?,
        :photo_report => photo_report
      }
    end

    # Mapa de arestas sem tinta: amostra 1 linha em 8 e 1 pixel em 2 (≈1 M
    # amostras num 4096², ~0,1 s) e conta os escuros. Abaixo de 0,3 % o
    # mapa é descartado — o servidor passaria a condicionar a geração num
    # vazio e desligaria o mapa derivado da própria imagem. Falha de leitura
    # mantém o mapa (o servidor valida de novo).
    EDGE_MAP_MIN_INK = 0.003

    def edge_map_blank?(path)
      return false unless defined?(::Sketchup::ImageRep)

      rep = ::Sketchup::ImageRep.new
      rep.load_file(path)
      w = rep.width.to_i
      h = rep.height.to_i
      bpp = rep.bits_per_pixel.to_i
      return false unless w > 0 && h > 0 && [24, 32].include?(bpp)

      bytes = bpp / 8
      stride = (w * bytes) + rep.row_padding.to_i
      data = rep.data
      return false unless data && data.bytesize >= stride * h

      # Linhas a cada 8, pixels de 2 em 2 (unpack da linha inteira: índice de
      # Array é barato) — pular 16 colunas deixava uma linha vertical de 1 px
      # fora da grade passar como "sem tinta".
      sampled = 0
      dark = 0
      y = 0
      while y < h
        vals = data.byteslice(y * stride, w * bytes).unpack('C*')
        i = 0
        limit = w * bytes
        while i + 2 < limit
          sampled += 1
          dark += 1 if vals[i] < 96 && vals[i + 1] < 96 && vals[i + 2] < 96
          i += bytes * 2
        end
        y += 8
      end
      sampled > 0 && dark.to_f / sampled < EDGE_MAP_MIN_INK
    rescue StandardError
      false
    end

    # Cores do passe do edge map: fundo e faces brancos, aresta preta. Fora do
    # SketchUp (harness) não há Sketchup::Color e o hash fica vazio — as chaves
    # booleanas de EDGE_CAPTURE_OPTIONS continuam valendo.
    def edge_pass_colors
      return {} unless defined?(::Sketchup::Color)

      {
        'BackgroundColor' => ::Sketchup::Color.new(255, 255, 255),
        'ForegroundColor' => ::Sketchup::Color.new(0, 0, 0),
        'FaceFrontColor' => ::Sketchup::Color.new(255, 255, 255),
        'FaceBackColor' => ::Sketchup::Color.new(255, 255, 255)
      }
    rescue StandardError
      {}
    end

    def thumbnail_data_url(path)
      preview = @last_preview_path
      source = preview && File.exist?(preview) ? preview : path
      mime = source.end_with?('.jpg') ? 'image/jpeg' : 'image/png'
      "data:#{mime};base64,#{Base64.strict_encode64(File.binread(source))}"
    end

    def cleanup_stale_captures
      # Cobre viewport, edge map e texturas de material — os caminhos de
      # falha/cancelamento deixam órfãos que só esta varredura recolhe.
      pattern = File.join(Dir.tmpdir, 'spacenode-*')
      cutoff = Time.now - (24 * 3600)
      Dir.glob(pattern).each do |file|
        begin
          File.delete(file) if File.mtime(file) < cutoff
        rescue StandardError
          nil
        end
      end
    rescue StandardError
      nil
    end

    # ── Geração ──────────────────────────────────────────────────────────────

    def handle_generate(raw)
      payload = parse_json(raw)
      unless authenticated?
        emit_error(t(:connect_first), true, true)
        return
      end
      if @generating
        # Sem tocar no lock da geração em andamento (generation: false).
        emit_error(t(:busy))
        return
      end

      ensure_fresh_session(true) { run_generation(payload) }
    end

    def run_generation(payload)
      if @generating
        emit_error(t(:busy))
        return
      end

      @generating = true
      # Época invalida callbacks de gerações antigas/canceladas: cada
      # continuação assíncrona confere a época antes de seguir.
      @generation_epoch = (@generation_epoch || 0) + 1
      @generation_context = { :mode => :single }
      execute_generation(payload)
    rescue StandardError => e
      fail_generation(e.message)
    end

    # ── Cenas em lote ────────────────────────────────────────────────────────

    def handle_generate_batch(raw)
      payload = parse_json(raw)
      unless authenticated?
        emit_error(t(:connect_first), true, true)
        return
      end
      if @generating
        emit_error(t(:busy))
        return
      end

      # Identidade das cenas viaja como {index, name} — o nome é a âncora
      # caso as cenas tenham mudado no SketchUp desde o clique.
      entries = Array(payload['scenes']).select { |s| s.is_a?(Hash) }
      entries = Array(payload['sceneIndexes']).map { |i| { 'index' => i.to_i } } if entries.empty?
      if entries.empty?
        emit_error('Selecione ao menos uma cena.')
        return
      end

      ensure_fresh_session(true) { run_batch(payload, entries) }
    end

    def run_batch(payload, entries, opts = {})
      model = ::Sketchup.active_model
      raise 'Nenhum modelo aberto no SketchUp.' unless model

      pages = model.pages
      original = nil
      begin
        pages.each_with_index do |page, index|
          original = index if pages.selected_page && page.equal?(pages.selected_page)
        end
      rescue StandardError
        original = nil
      end

      @generating = true
      @generation_epoch = (@generation_epoch || 0) + 1
      @generation_context = {
        :mode => :batch,
        :queue => entries.dup,
        :total => entries.length,
        :done => 0,
        # Retomada carrega o que o lote anterior já entregou: sem isto,
        # "Salvar as imagens" gravaria só o pedaço retomado do caderno.
        :results => Array(opts[:results]),
        :errors => [],
        :payload => payload,
        # Entradas que falharam, pra "Retomar" saber o que refazer.
        :failed_entries => [],
        :current_entry => nil,
        :shared_seed => (payload['seed'].to_s =~ /\A\d+\z/ ? payload['seed'].to_i : nil),
        :original_scene => original
      }
      emit('batchStart', { :total => entries.length, :resumed => opts[:resumed] ? true : false })
      process_next_scene
    end

    def process_next_scene
      ctx = @generation_context
      return unless ctx && ctx[:mode] == :batch

      if ctx[:queue].empty?
        finalize_batch
        return
      end

      model = ::Sketchup.active_model
      unless model
        finalize_batch('O modelo foi fechado no meio do lote.')
        return
      end

      entry = ctx[:queue].shift
      ctx[:current_entry] = entry
      index = entry.is_a?(Hash) ? entry['index'].to_i : entry.to_i
      expected_name = entry.is_a?(Hash) ? entry['name'].to_s : ''
      pages = model.pages
      page = nil
      begin
        page = pages[index]
        # O painel selecionou por índice num instante anterior — se as cenas
        # mudaram no SketchUp, o índice pode apontar pra OUTRA página.
        # A identidade é o nome: divergiu, busca por nome; sumiu, pula.
        if page && !expected_name.empty? && page.name.to_s != expected_name
          match = nil
          pages.each { |p| match = p if match.nil? && p.name.to_s == expected_name }
          page = match
        end
      rescue StandardError
        page = nil
      end
      unless page
        label = expected_name.empty? ? "Cena #{index + 1}" : expected_name
        ctx[:errors] << { :scene => label, :message => 'Cena não encontrada no modelo.' }
        # Cena apagada do modelo não volta no Retomar — retomar geraria o
        # mesmo erro pra sempre.
        ctx[:current_entry] = nil
        emit('batchProgress', {
          :done => ctx[:done], :total => ctx[:total],
          :sceneName => label, :status => 'error',
          :message => 'Cena não encontrada no modelo.'
        })
        process_next_scene
        return
      end

      ctx[:current_scene] = page.name.to_s
      emit('batchProgress', {
        :done => ctx[:done], :total => ctx[:total],
        :sceneName => ctx[:current_scene], :status => 'generating'
      })

      apply_page_for_capture(model, page)

      payload = ctx[:payload].dup
      payload['seed'] = ctx[:shared_seed] if ctx[:shared_seed]
      # Âncora não se aplica a lote: cada cena é geometria própria; a
      # coerência do conjunto vem do seed compartilhado + mesmos presets.
      payload['useAnchor'] = false
      # Sessão conferida a CADA cena — o token dura ~1 h e um lote 4K passa
      # disso; a renovação é coalescida e só dispara quando faltam <10 min.
      ensure_fresh_session(:batch) { execute_generation(payload, :scene_name => ctx[:current_scene]) }
    rescue StandardError => e
      fail_generation(e.message)
    end

    # Continuação de geração ainda válida? (não cancelada/substituída)
    def generation_alive?(epoch)
      @generating && epoch == @generation_epoch
    end

    # Pipeline de uma geração (single ou uma cena do lote):
    # captura (+sol +edge) → upload da vista → upload do edge → upload dos
    # materiais → POST /api/generate.
    def execute_generation(payload, opts = {})
      # 2.0.0: painel no modo 3.0 → captura, leitura e /api/render3 (render3.rb).
      return execute_render3(payload, opts) if render3_payload?(payload)

      epoch = @generation_epoch
      @generation_started_at = Time.now

      emit('status', { :stage => 'capture', :message => t(:capturing) })
      resolution = payload['resolution'].to_s
      # Edge map nativo sempre que não há âncora (em variação o render
      # anterior já é a estrutura). Não depende mais de nível de fidelidade:
      # o seletor foi descontinuado e a fidelidade é sempre máxima.
      want_edge = !payload['useAnchor']

      capture = capture_viewport(
        resolution,
        :sun_preset => payload['sunPreset'],
        :edge_map => want_edge,
        :photo => photo_settings_from(payload['photo'])
      )
      @last_capture_path = capture[:path]
      emit('capture', capture_event_payload(capture[:path]).merge(:photo => capture[:photo_report]))

      facts = capture[:facts]
      camera = @last_capture_camera
      mime = @last_capture_mime || 'image/png'
      report = capture[:photo_report] || {}
      conditioning = {
        :edgeRequested => want_edge,
        :edgeMap => false,
        :edgeReason => capture[:edge_reason],
        :sunRequested => capture[:sun_requested] ? true : false,
        :sunApplied => capture[:sun_applied] ? true : false,
        :levelRequested => report[:levelRequested] ? true : false,
        :levelApplied => report[:levelApplied] ? true : false,
        :levelReason => report[:levelReason],
        :tiltDeg => report[:tiltDeg],
        :mirrorsRequested => report[:mirrorsRequested].to_i,
        :mirrorsApplied => report[:mirrorsApplied].to_i,
        :mirrorReasons => report[:mirrorReasons] || [],
        :materialsRequested => 0,
        :materialsSent => 0,
        :skipped => [],
        # 1.9.0: o que a captura mandou de fato (PNG ou JPEG) e se as sombras
        # do modelo estavam ligadas — vai pro painel nas notas do resultado.
        :sourceMime => mime,
        :shadowsOn => facts.is_a?(Hash) && facts[:sun].is_a?(Hash) ? (facts[:sun][:shadowsVisible] ? true : false) : nil
      }

      emit('status', { :stage => 'upload', :message => t(:sending) })
      upload_direct(capture[:path], mime, 'render-source', false, epoch) do |source_key, _url|
        delete_quiet(capture[:path])
        upload_edge_map(capture[:edge_path], epoch) do |edge_key|
          conditioning[:edgeMap] = !edge_key.nil?
          conditioning[:edgeReason] = 'upload_failed' if want_edge && capture[:edge_path] && edge_key.nil?
          conditioning[:edgeReason] = nil if edge_key
          upload_materials(payload, epoch) do |material_refs, report|
            if report.is_a?(Hash)
              conditioning[:materialsRequested] = report[:requested].to_i
              conditioning[:materialsSent] = report[:sent].to_i
              conditioning[:skipped] = report[:skipped] || []
            end
            request_generation(source_key, payload,
                               :edge_key => edge_key,
                               :facts => facts,
                               :camera => camera,
                               :material_refs => material_refs,
                               :scene_name => opts[:scene_name] || current_scene_name,
                               :conditioning => conditioning,
                               :photo => {
                                 :aspect => report[:aspect],
                                 :frameAspect => report[:frameAspect],
                                 :level => report[:levelApplied] ? true : false
                               },
                               :engine => payload['engine'].to_s,
                               :resolution => payload['resolution'].to_s,
                               :fingerprint => model_fingerprint)
          end
        end
      end
    rescue StandardError => e
      fail_generation(e.message)
    end

    def upload_edge_map(edge_path, epoch, &done)
      if edge_path.nil? || !File.exist?(edge_path)
        done.call(nil)
        return
      end

      upload_direct(edge_path, 'image/png', 'render-source', false, epoch, :optional => true) do |key, _url|
        delete_quiet(edge_path)
        done.call(key)
      end
    end

    # Materiais do modelo selecionados no painel → texturas exportadas e
    # subidas como materialRefs (área render-material, com confirm pra URL).
    # Cada falha individual é pulada — materiais nunca derrubam a geração.
    def upload_materials(payload, epoch, &done)
      selection = payload['materialSel'].is_a?(Array) ? payload['materialSel'].first(4) : []
      report = { :requested => 0, :sent => 0, :skipped => [] }
      if selection.empty?
        done.call([], report)
        return
      end

      model = ::Sketchup.active_model
      jobs = []
      selection.each do |item|
        next unless item.is_a?(Hash)

        name = item['name'].to_s
        field = item['field'].to_s
        next if name.empty? || field.empty?

        report[:requested] += 1
        exported = export_material_texture(model, name)
        if exported[:error]
          report[:skipped] << { :name => name, :reason => exported[:error] }
          next
        end

        jobs << { :path => exported[:path], :field => field, :mime => exported[:mime], :name => name }
      end

      results = []
      step = nil
      step = proc do
        if jobs.empty?
          done.call(results, report)
        else
          job = jobs.shift
          upload_direct(job[:path], job[:mime] || 'image/png', 'render-material', true, epoch, :optional => true) do |_key, url|
            delete_quiet(job[:path])
            if url && !url.empty?
              results << { :field => job[:field], :url => url }
              report[:sent] += 1
            else
              report[:skipped] << { :name => job[:name], :reason => 'upload_failed' }
            end
            step.call
          end
        end
      end
      emit('status', { :stage => 'upload', :message => t(:sending_materials) }) unless jobs.empty?
      step.call
    end

    # Upload direto genérico: sign → PUT (→ confirm quando o consumidor
    # precisa da URL pública). :optional => true não derruba a geração em
    # falha — devolve nil e o chamador segue sem o arquivo.
    #
    # Nesta fase NADA foi cobrado: falha aqui falha na hora (nunca cai na
    # reconciliação, que existe só pro POST /api/generate). O watchdog cobre
    # o caso de request que nunca responde (Sketchup::Http não tem timeout).
    def upload_direct(path, mime, area, want_url, epoch, opts = {}, &done)
      optional = opts[:optional] ? true : false
      settled = { :done => false }
      settle = proc do |key, url|
        unless settled[:done]
          settled[:done] = true
          done.call(key, url)
        end
      end
      on_fail = proc do |error|
        if generation_alive?(epoch) && !settled[:done]
          if optional
            settle.call(nil, nil)
          else
            settled[:done] = true
            status = error.respond_to?(:status) ? error.status : nil
            fail_generation(error.message, status == 401, status)
          end
        end
      end

      ::UI.start_timer(UPLOAD_TIMEOUT_SECONDS, false) do
        if generation_alive?(epoch) && !settled[:done]
          on_fail.call(ApiError.new('O envio travou. Verifique a internet e tente de novo.'))
        end
      end

      size = File.size(path)
      sign_body = { :area => area, :contentType => mime, :sizeBytes => size }
      sign_body[:params] = opts[:params] if opts[:params]
      json_request(:post, '/api/uploads/sign', sign_body, on_fail) do |sign|
        next unless generation_alive?(epoch) && !settled[:done]

        upload_url = sign['uploadUrl'].to_s
        key = sign['key'].to_s
        if upload_url.empty? || key.empty?
          on_fail.call(ApiError.new('Não foi possível preparar o envio da imagem.'))
          next
        end

        binary = File.binread(path)
        http_request(:put, upload_url, :body => binary, :content_type => mime, :auth => false) do |response|
          next unless generation_alive?(epoch) && !settled[:done]

          status = response.status_code.to_i
          unless status >= 200 && status < 300
            on_fail.call(ApiError.new('Falha no envio da imagem. Verifique sua internet e tente de novo.', status))
            next
          end

          if want_url
            confirm_body = { :area => area, :key => key }
            confirm_body[:params] = opts[:params] if opts[:params]
            json_request(:post, '/api/uploads/confirm', confirm_body, on_fail) do |confirm|
              next unless generation_alive?(epoch) && !settled[:done]

              settle.call(key, confirm['url'].to_s)
            end
          else
            settle.call(key, nil)
          end
        end
      end
    end

    def delete_quiet(path)
      File.delete(path) if path && File.exist?(path)
    rescue StandardError
      nil
    end

    # Exporta a textura de um material pra tmp. Texture#write NÃO converte
    # formato pela extensão — preserva os bytes de origem; extensão+mime saem
    # do arquivo original e formatos fora de jpg/png são pulados (as áreas
    # de upload só aceitam jpeg/png/webp). Devolve { :path, :mime } ou nil.
    # Devolve { :path, :mime } ou { :error => motivo } — o motivo vai pro
    # relatório de condicionamento do resultado (nunca silencia).
    def export_material_texture(model, name)
      material = nil
      begin
        material = model && model.materials[name]
      rescue StandardError
        material = nil
      end
      return { :error => 'not_found' } unless material && material.texture

      ext, mime = texture_export_format(material)
      return { :error => 'unsupported_format' } unless ext

      tmp = File.join(Dir.tmpdir, "spacenode-mat-#{SecureRandom.hex(4)}#{ext}")
      written = false
      begin
        # colorize=true respeita o ajuste de cor do material (o que o
        # usuário vê no viewport); fallback pro write simples.
        written = material.texture.write(tmp, true)
      rescue StandardError
        written = false
      end
      unless written
        begin
          written = material.texture.write(tmp)
        rescue StandardError
          written = false
        end
      end
      return { :error => 'export_failed' } unless written && File.exist?(tmp)
      if File.size(tmp) > 7_800_000
        delete_quiet(tmp)
        return { :error => 'too_large' }
      end

      { :path => tmp, :mime => mime }
    end

    # Texture#write não converte formato: só jpg/png saem como estão. Sem
    # extensão (textura embutida) o SketchUp grava PNG.
    def texture_export_format(material)
      source_ext = ''
      begin
        source_ext = File.extname(material.texture.filename.to_s).downcase
      rescue StandardError
        source_ext = ''
      end
      case source_ext
      when '.jpg', '.jpeg' then ['.jpg', 'image/jpeg']
      when '.png', ''      then ['.png', 'image/png']
      else [nil, nil]
      end
    end

    # ── Dimensões de imagem (PNG IHDR / JPEG SOF) ───────────────────────────

    def image_dimensions(bytes)
      return nil if bytes.nil? || bytes.bytesize < 26

      b = bytes.bytes
      if b[0, 4] == [0x89, 0x50, 0x4E, 0x47]
        width = (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]
        height = (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]
        return [width, height] if width > 0 && height > 0
        return nil
      end
      if b[0, 2] == [0xFF, 0xD8]
        i = 2
        size = bytes.bytesize
        while i + 9 < size
          break unless b[i] == 0xFF

          marker = b[i + 1]
          seg_len = (b[i + 2] << 8) | b[i + 3]
          if [0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF].include?(marker)
            height = (b[i + 5] << 8) | b[i + 6]
            width = (b[i + 7] << 8) | b[i + 8]
            return [width, height] if width > 0 && height > 0
            return nil
          end
          i += 2 + seg_len
        end
      end
      nil
    rescue StandardError
      nil
    end

    def request_generation(source_key, payload, extras = {})
      epoch = @generation_epoch
      body = build_generate_payload(source_key, payload)
      body[:edgeMapKey] = extras[:edge_key] if extras[:edge_key]
      body[:modelFacts] = extras[:facts] if extras[:facts]
      if extras[:material_refs].is_a?(Array) && !extras[:material_refs].empty?
        body[:materialRefs] = extras[:material_refs]
      end

      emit('status', { :stage => 'generate', :message => t(:generating) })

      extras = extras.merge(:anchor_dropped => true) if @anchor_dropped
      request = json_request(:post, '/api/generate', body, generation_error_handler_for(epoch)) do |data|
        finish_generation(data, extras) if generation_alive?(epoch)
      end
      @generate_request = request

      ::UI.start_timer(GENERATE_TIMEOUT_SECONDS, false) do
        if generation_alive?(epoch) && @generate_request.equal?(request)
          begin
            request.cancel
          rescue StandardError
            nil
          end
          reconcile_lost_generation
        end
      end
    end

    def build_generate_payload(source_key, payload)
      project_type = payload['projectType'] == 'exterior' ? 'exterior' : 'interior'

      body = {
        :sourceKey => source_key,
        :projectType => project_type,
        :segment => payload['segment'].to_s,
        :environment => payload['environment'].to_s,
        :lighting => payload['lighting'].to_s,
        :background => payload['background'].to_s.empty? ? 'Preservar Original' : payload['background'].to_s,
        :sceneElements => Array(payload['sceneElements']).map(&:to_s),
        # Sempre máxima — "Equilibrado"/"Criativo" foram descontinuados
        # (deixavam a IA alucinar no projeto). O servidor também coage.
        :fidelityLevel => 'maximum',
        :engine => payload['engine'].to_s,
        :resolution => payload['resolution'].to_s,
        # 1.9.0: origem declarada — o servidor registra (telemetria por versão
        # do plugin); nenhum ramo de geração depende disso.
        :client => { :kind => 'sketchup', :version => VERSION }
      }

      prompt = payload['prompt'].to_s.strip
      body[:refinementText] = prompt unless prompt.empty?

      # Variação: o render anterior vira âncora de materiais/atmosfera e o
      # refino passa a ser cirúrgico (contrato do /api/generate). O painel
      # manda a URL explícita — @last_result é só fallback e não existe após
      # reiniciar o SketchUp (o resultado restaurado do .skp fica só no JS).
      #
      # Desde a 0.6.0 a âncora é PEDIDA (botão "Variação deste render"), não
      # automática — e só vale se a câmera ainda é a do render ancorado: com
      # a vista em outro cômodo, ancorar preservaria materiais/atmosfera de
      # uma cena que não é esta. Divergiu → gera sem âncora e avisa.
      @anchor_dropped = false
      if payload['useAnchor']
        anchor = payload['anchorUrl'].to_s
        anchor = @last_result && @last_result[:outputUrl].to_s if anchor.empty?
        anchor_camera = payload['anchorCamera'].is_a?(Hash) ? payload['anchorCamera'] : (@last_result && @last_result[:camera])
        if anchor && anchor =~ %r{\Ahttps?://}
          # Sem câmera de um dos lados não há como garantir que é a mesma
          # vista — fail-safe é NÃO ancorar (o painel nem oferece a variação
          # pra resultado sem câmera; isto cobre payload antigo/forjado).
          if !anchor_camera || !@last_capture_camera || camera_moved?(anchor_camera, @last_capture_camera)
            @anchor_dropped = true
          else
            body[:anchorUrl] = anchor
          end
        end
      end
      seed = payload['seed']
      body[:seed] = seed.to_i if (seed.is_a?(Numeric) || seed.to_s =~ /\A\d+\z/) && !@anchor_dropped
      # "Corrigir automaticamente" (1.9.0, paridade com o web): a MESMA semente
      # do render reprovado pela verificação estrutural, sem âncora, e o
      # servidor desloca o ladder (edge map + mídia em resolução máxima desde
      # a 1ª tentativa). Muda o condicionamento, não a amostra.
      body[:structuralBoost] = true if payload['structuralBoost'] == true && body[:seed]

      body
    end

    # A câmera "mudou" quando olho ou alvo andaram mais de 2% da distância
    # olho→alvo, o FOV mudou mais de meio grau, ou trocou perspectiva ↔
    # paralela. Tolerante a chaves string (JSON do painel) e símbolo (Ruby).
    def camera_moved?(a, b)
      get = proc { |h, k| h[k] || h[k.to_s] || h[k.to_sym] }
      ea = get.call(a, :eye); ta = get.call(a, :target)
      eb = get.call(b, :eye); tb = get.call(b, :target)
      return true unless [ea, ta, eb, tb].all? { |v| v.is_a?(Array) && v.length == 3 }

      dist = proc { |p, q| Math.sqrt((0..2).map { |i| (p[i].to_f - q[i].to_f)**2 }.sum) }
      radius = dist.call(ea, ta)
      radius = 1.0 if radius < 1.0
      moved = dist.call(ea, eb) + dist.call(ta, tb)
      return true if moved > radius * 0.02

      pa = get.call(a, :perspective); pb = get.call(b, :perspective)
      return true if !pa.nil? && !pb.nil? && (pa ? true : false) != (pb ? true : false)

      fa = get.call(a, :fov); fb = get.call(b, :fov)
      return true if fa.is_a?(Numeric) && fb.is_a?(Numeric) && (fa - fb).abs > 0.5

      false
    rescue StandardError
      true
    end

    def generation_error_handler_for(epoch)
      proc do |error|
        if generation_alive?(epoch)
          status = error.respond_to?(:status) ? error.status : nil
          if status.nil? || status.to_i.zero?
            # Queda de rede DEPOIS do POST: o servidor pode ter cobrado e gerado.
            reconcile_lost_generation
          else
            fail_generation(error.message, status == 401, status)
          end
        end
      end
    end

    # Handler pra fluxos SEM reconciliação (upscale/edit/etapas do Space):
    # a reconciliação procura em /api/renders/list — vistas/edits/upscales
    # nunca estão lá, e adotar um render alheio como resultado é pior que
    # falhar. Queda de rede aqui falha na hora com mensagem honesta.
    def direct_error_handler_for(epoch, network_message = nil)
      proc do |error|
        if generation_alive?(epoch)
          status = error.respond_to?(:status) ? error.status : nil
          message = error.message
          if (status.nil? || status.to_i.zero?) && network_message
            message = network_message
          end
          fail_generation(message, status == 401, status)
        end
      end
    end

    def finish_generation(data, extras = {})
      return unless @generating

      result = {
        :outputUrl => data['outputUrl'],
        :previewUrl => data['previewUrl'],
        :originalUrl => data['originalUrl'],
        :renderId => data['renderId'],
        :nodesCharged => data['nodesCharged'],
        :totalBalance => data['totalBalance'],
        :fidelityScore => data['fidelityScore'],
        :fidelityWarning => data['fidelityWarning'] || data['semanticWarning'],
        :seed => data['seed'],
        # 1.9.0: o servidor diz se a semente chegou ao fornecedor (Quasar e
        # Orion não têm o campo). nil = servidor antigo, sem veredito.
        :seedApplied => data.key?('seedApplied') ? data['seedApplied'] == true : nil
      }
      result[:camera] = extras[:camera] if extras[:camera]
      result[:sceneName] = extras[:scene_name] if extras[:scene_name]
      result[:conditioning] = extras[:conditioning] if extras[:conditioning]
      # 1.9.0: o servidor diz se o mapa nativo passou na validação dele — senão
      # o diário diria "com mapa" quando a geração caiu pro mapa derivado.
      if result[:conditioning].is_a?(Hash) && data.key?('edgeMapNative')
        result[:conditioning] = result[:conditioning].merge(:edgeMapServer => data['edgeMapNative'] == true, :edgeMapRejected => data['edgeMapRejected'])
      end
      result[:anchorDropped] = true if extras[:anchor_dropped]
      # Origem completa pro diário e pra revisão: quadro da captura (a máscara
      # da seleção precisa da MESMA proporção e nivelamento), motor e a
      # impressão digital do modelo naquele momento.
      result[:photo] = extras[:photo] if extras[:photo]
      result[:engine] = extras[:engine] if extras[:engine]
      result[:resolution] = extras[:resolution] if extras[:resolution]
      result[:modelFingerprint] = extras[:fingerprint] if extras[:fingerprint]
      deliver_result(result, data)
    end

    # Fim comum do render clássico e do 3.0 (finish_render3): diário, último
    # resultado e entrega ao lote ou ao painel.
    def deliver_result(result, data)
      result[:kind] = 'render'
      result[:id] = result[:renderId].to_s.empty? ? "r-#{SecureRandom.hex(6)}" : result[:renderId].to_s
      result[:createdAt] = Time.now.iso8601
      # URLs assinadas duram 1 h (lib/storage/signed.ts): o painel usa isto
      # pra saber quando re-assinar por renderId em vez de mostrar imagem morta.
      result[:signedAt] = Time.now.to_i
      journal_add(result)

      @last_result = result
      @balance = { 'totalBalance' => data['totalBalance'] } if data['totalBalance']
      @generate_request = nil

      ctx = @generation_context
      if ctx && ctx[:mode] == :batch
        # Semente compartilhada só quando ela de fato valeu — no Quasar o
        # servidor devolvia a seed sem usá-la e o lote fingia coerência.
        ctx[:shared_seed] ||= result[:seed] unless result[:seedApplied] == false
        ctx[:done] += 1
        # A cena entregou: sai de "em voo" pra não voltar no Retomar.
        ctx[:current_entry] = nil
        ctx[:results] << result
        emit('batchProgress', {
          :done => ctx[:done], :total => ctx[:total],
          :sceneName => ctx[:current_scene], :status => 'done',
          :result => result
        })
        process_next_scene
      else
        @generating = false
        @generation_context = nil
        persist_last_result(result)
        emit('result', result)
        # O arquiteto pode estar modelando com o painel fechado ou atrás: a
        # notificação do SketchUp avisa (como Animar e Planta já faziam).
        notify_panel(t(:notif_render_ready)) unless panel_open?
      end
    end

    # A conexão caiu com uma geração possivelmente concluída no servidor.
    # Espera e busca no histórico um render criado depois do início desta
    # geração — se existir, o resultado (já pago) é recuperado.
    def reconcile_lost_generation
      return unless @generating
      # 2.0.0: o POST do 3.0 devolve 1 ou 2 renders de motores próprios.
      ctx3 = @generation_context
      return reconcile_lost_render3 if ctx3 && ctx3[:render3_extras]

      started_at = @generation_started_at || Time.now
      emit('status', { :stage => 'reconcile', :message => t(:reconciling) })

      epoch = @generation_epoch
      previous_id = @last_result && (@last_result[:renderId] || @last_result['renderId'])

      ::UI.start_timer(6, false) do
        on_fail = proc do |_e|
          fail_generation('Não foi possível confirmar a geração. Veja o Histórico antes de gerar de novo — os Nodes podem ter sido usados.') if generation_alive?(epoch)
        end
        json_request(:get, '/api/renders/list', nil, on_fail) do |data|
          next unless generation_alive?(epoch)

          renders = data['renders'].is_a?(Array) ? data['renders'] : []
          # Nunca adotar o render ANTERIOR como se fosse o desta geração:
          # exclui o último renderId conhecido e exige created_at após o
          # início (com 60s de folga pra clock skew cliente↔servidor).
          found = renders.find do |r|
            begin
              # /api/renders/list não filtra ambient: um take terminado há
              # pouco entraria aqui como se fosse o render (mp4 num <img>).
              next false if r['ambient'].to_s == 'video'
              next false if previous_id && r['id'].to_s == previous_id.to_s

              Time.parse(r['created_at'].to_s) >= started_at - 60
            rescue StandardError
              false
            end
          end
          if found && found['output_url']
            ctx = @generation_context
            base = {
              'outputUrl' => found['output_url'],
              'previewUrl' => found['preview_url'],
              'originalUrl' => found['input_url'],
              'renderId' => found['id'],
              'nodesCharged' => found['nodes_charged']
            }
            extras = {
              :camera => @last_capture_camera,
              :scene_name => ctx && ctx[:mode] == :batch ? ctx[:current_scene] : nil
            }
            # 1.9.0: semente e veredito da verificação estrutural vêm de
            # /api/sketchup/render — sem eles, um lote cuja 1ª cena caiu em
            # timeout perdia a semente compartilhada e o aviso nunca chegava.
            # Falha nessa consulta não derruba a recuperação: segue sem eles.
            finish_with = proc do |details|
              data = base.dup
              if details.is_a?(Hash)
                %w[seed fidelityScore fidelityWarning semanticWarning].each { |k| data[k] = details[k] if details.key?(k) }
              end
              finish_generation(data, extras) if generation_alive?(epoch)
            end
            json_request(:get, "/api/sketchup/render?id=#{URI.encode_www_form_component(found['id'].to_s)}", nil,
                         proc { |_e| finish_with.call(nil) }) do |details|
              finish_with.call(details)
            end
          else
            fail_generation('A conexão caiu durante a geração. Veja o Histórico antes de gerar de novo — os Nodes podem ter sido usados.')
          end
        end
      end
    end

    def handle_cancel
      request = @generate_request
      ctx = @generation_context
      @generate_request = nil
      @generating = false
      @generation_context = nil
      @pending_generate = nil
      # Invalida TODA continuação em voo (sign/PUT/generate) — sem isso, o
      # callback do sign ainda dispararia o POST /api/generate e cobraria
      # Nodes de uma geração cancelada.
      @generation_epoch = (@generation_epoch || 0) + 1
      if request
        begin
          request.cancel
        rescue StandardError
          nil
        end
      end
      restore_original_scene(ctx)
      if ctx && ctx[:mode] == :batch
        emit('batchDone', {
          :results => ctx[:results], :errors => ctx[:errors],
          :total => ctx[:total], :cancelled => true,
          :pending => remember_batch_pending(ctx)
        })
      end
      if ctx && ctx[:mode] == :space
        emit('spaceDone', {
          :spaceId => ctx[:space_id], :cancelled => true,
          :spaceUrl => ctx[:space_id] ? "#{api_base_url}/app/spaces/#{ctx[:space_id]}" : nil,
          :name => ctx[:space_name],
          :vistas => [], :errors => ctx[:vista_errors] || []
        })
      end
      late_video = ctx && ctx[:mode] == :animar && ctx[:posted]
      # `posted`: o POST que cobra já tinha saído (request vivo) — o painel
      # diz se os nodes podem ter sido usados, em vez de adivinhar pelo relógio.
      posted = !request.nil? || (ctx && ctx[:posted]) ? true : false
      emit('status', { :stage => 'idle', :message => late_video ? t(:video_cancel_warn) : t(:cancelled), :cancelled => true, :posted => posted })
    end

    # Falha de UMA geração. No lote: saldo/sessão abortam o restante; outros
    # erros registram a cena e seguem pra próxima.
    def fail_generation(message, auth_expired = false, status = nil)
      ctx = @generation_context
      @generate_request = nil

      if ctx && ctx[:mode] == :batch
        @batch_insufficient = true if status == 402
        # Falha SEM status (rede caiu depois do POST) pode ter sido cobrada:
        # o Retomar avisa em vez de fingir que é seguro regerar.
        ctx[:uncertain] = (ctx[:uncertain] || 0) + 1 if status.nil?
        if auth_expired || status == 402
          # A cena corrente vira erro visível antes do encerramento — senão
          # a linha dela fica presa como "em andamento" num lote morto.
          ctx[:errors] << { :scene => ctx[:current_scene].to_s, :message => message.to_s }
          ctx[:failed_entries] << ctx[:current_entry] if ctx[:current_entry]
          emit('batchProgress', {
            :done => ctx[:done], :total => ctx[:total],
            :sceneName => ctx[:current_scene], :status => 'error',
            :message => message.to_s
          })
          finalize_batch(message, auth_expired)
        else
          ctx[:errors] << { :scene => ctx[:current_scene].to_s, :message => message.to_s }
          ctx[:failed_entries] << ctx[:current_entry] if ctx[:current_entry]
          emit('batchProgress', {
            :done => ctx[:done], :total => ctx[:total],
            :sceneName => ctx[:current_scene], :status => 'error',
            :message => message.to_s
          })
          process_next_scene
        end
      else
        @generating = false
        @generation_context = nil
        restore_original_scene(ctx) if ctx && ctx[:original_scene]
        notify_panel(t(:notif_video_failed)) if ctx && ctx[:mode] == :animar
        emit_error(message, auth_expired, true)
      end
    end

    def finalize_batch(abort_message = nil, auth_expired = false)
      ctx = @generation_context
      @generating = false
      @generation_context = nil
      @generate_request = nil
      return unless ctx

      restore_original_scene(ctx)
      persist_last_result(@last_result) if @last_result
      emit('batchDone', {
        :results => ctx[:results],
        :errors => ctx[:errors],
        :total => ctx[:total],
        :aborted => abort_message ? true : false,
        :abortMessage => abort_message,
        :pending => remember_batch_pending(ctx),
        :insufficient => @batch_insufficient ? true : false,
        :uncertain => ctx[:uncertain] || 0
      })
      @batch_insufficient = false
      emit_error(abort_message, auth_expired, true) if abort_message
      notify_panel(t(:notif_batch_ready)) if !abort_message && !panel_open? && ctx[:results] && !ctx[:results].empty?
    end

    # Cenas que não entregaram = as que sobraram na fila + as que falharam.
    # Saldo ou sessão caindo no meio não podem obrigar o arquiteto a refazer
    # o caderno inteiro — nem a pagar de novo pelas que já saíram.
    def remember_batch_pending(ctx)
      return 0 unless ctx && ctx[:mode] == :batch

      # current_entry só sobrevive aqui quando a cena NÃO entregou nem falhou
      # (sessão caiu ou cancelaram no meio dela) — finish_generation e o ramo
      # de cena inexistente zeram. Ela é pendente como qualquer outra.
      em_voo = ctx[:current_entry]
      pending = (Array(ctx[:queue]) + Array(ctx[:failed_entries]) + [em_voo]).compact
      if pending.empty?
        @batch_pending = nil
        return 0
      end
      payload = ctx[:payload].is_a?(Hash) ? ctx[:payload].dup : {}
      payload['seed'] = ctx[:shared_seed] if ctx[:shared_seed]
      @batch_pending = {
        :payload => payload,
        :entries => pending,
        # Retomar noutro arquivo geraria (e cobraria) cenas do projeto errado.
        :model => batch_model_key,
        :results => Array(ctx[:results])
      }
      pending.length
    end

    # Chave do modelo ativo: guid quando existe (não muda ao salvar), path
    # como reserva.
    def batch_model_key
      model = ::Sketchup.active_model
      return nil unless model

      key = model.respond_to?(:guid) ? model.guid.to_s : ''
      key = model.path.to_s if key.empty?
      key.empty? ? nil : key
    rescue StandardError
      nil
    end

    def handle_resume_batch
      raise t(:busy) if @generating

      pending = @batch_pending
      raise t(:batch_resume_empty) unless pending && !Array(pending[:entries]).empty?

      if pending[:model] && batch_model_key && pending[:model] != batch_model_key
        raise t(:batch_resume_other_model)
      end

      unless authenticated?
        emit_error(t(:connect_first), true, true)
        return
      end

      # @batch_pending só é limpa QUANDO o lote realmente recomeça: se a
      # renovação de sessão falhar aqui, o botão Retomar tem que continuar
      # valendo — senão a pendência morre com o clique.
      ensure_fresh_session(true) do
        @batch_pending = nil
        run_batch(pending[:payload], pending[:entries],
                  :resumed => true, :results => Array(pending[:results]))
      end
    end

    def restore_original_scene(ctx)
      return unless ctx && ctx[:original_scene]

      model = ::Sketchup.active_model
      return unless model

      page = model.pages[ctx[:original_scene]]
      if page
        old_transition = page.transition_time
        begin
          page.transition_time = 0
          model.pages.selected_page = page
        ensure
          page.transition_time = old_transition if old_transition
        end
      end
    rescue StandardError
      nil
    end

    # Última geração viaja com o arquivo .skp (operação transparente — não
    # cria passo próprio na pilha de undo do usuário).
    def persist_last_result(result)
      model = ::Sketchup.active_model
      return unless model

      begin
        model.start_operation('SpaceNode', true, false, true)
        model.set_attribute('spacenode', 'last_result', JSON.generate(result))
        model.commit_operation
      rescue StandardError
        begin
          model.abort_operation
        rescue StandardError
          nil
        end
      end
    end

    # ── Diário do arquivo: renders e revisões ───────────────────────────────
    #
    # O Histórico do servidor não sabe de cena, câmera nem quadro — isso só o
    # plugin tem, e só na hora da captura. O diário grava no .skp (dicionário
    # `spacenode`, chave `journal`) cada render e cada revisão com a origem
    # completa: render base, cena, câmera, foto, seleção, amostra, instrução,
    # resultado, custo e job. É o que permite reabrir o arquivo dias depois e
    # saber de onde cada imagem saiu — e o que a próxima etapa (repetir a
    # revisão em outras cenas do mesmo ambiente) vai consumir.
    JOURNAL_MAX_ENTRIES = 40

    def journal_entries(model = ::Sketchup.active_model)
      return [] unless model

      raw = model.get_attribute('spacenode', 'journal', nil)
      return [] unless raw.is_a?(String) && !raw.empty?

      list = JSON.parse(raw)
      list.is_a?(Array) ? list.select { |e| e.is_a?(Hash) } : []
    rescue StandardError
      []
    end

    def save_journal(model, entries)
      model.start_operation('SpaceNode', true, false, true)
      model.set_attribute('spacenode', 'journal', JSON.generate(entries.first(JOURNAL_MAX_ENTRIES)))
      model.commit_operation
    rescue StandardError
      begin
        model.abort_operation
      rescue StandardError
        nil
      end
    end

    def journal_add(entry)
      model = ::Sketchup.active_model
      return unless model && entry.is_a?(Hash)

      # Chaves em string desde já: é assim que voltam do JSON do .skp, e o
      # painel lê um formato só.
      normalized = JSON.parse(JSON.generate(entry))
      id = normalized['id'].to_s
      id = normalized['clientRequestId'].to_s if id.empty?
      id = "j-#{SecureRandom.hex(6)}" if id.empty?
      normalized['id'] = id
      normalized['createdAt'] ||= Time.now.iso8601
      entries = journal_entries(model)
      entries.reject! { |e| e['id'].to_s == id || (!normalized['clientRequestId'].to_s.empty? && e['clientRequestId'].to_s == normalized['clientRequestId'].to_s) }
      entries.unshift(normalized)
      save_journal(model, entries)
      emit_journal(model)
    rescue StandardError
      nil
    end

    def emit_journal(model = ::Sketchup.active_model)
      emit('journal', { :entries => journal_entries(model) })
    rescue StandardError
      nil
    end

    def handle_journal_delete(raw)
      id = parse_json(raw)['id'].to_s
      model = ::Sketchup.active_model
      return if id.empty? || !model

      entries = journal_entries(model).reject { |e| e['id'].to_s == id }
      save_journal(model, entries)
      emit_journal(model)
    end

    # Impressão digital barata do modelo: se a geometria mudou desde o render
    # base, a máscara da seleção pode não bater com a imagem. Não é hash de
    # geometria (custaria segundos num modelo grande) — é um aviso honesto.
    def model_fingerprint
      model = ::Sketchup.active_model
      return nil unless model

      {
        :entities => model.entities.length,
        :definitions => model.definitions.length,
        :diag => begin
          model.bounds.diagonal.to_f.round(1)
        rescue StandardError
          0.0
        end
      }
    rescue StandardError
      nil
    end

    # ── Histórico / download ─────────────────────────────────────────────────

    def fetch_history(raw)
      payload = parse_json(raw)
      cursor = payload['cursor'].to_s
      path = cursor.empty? ? '/api/renders/list' : "/api/renders/list?cursor=#{URI.encode_www_form_component(cursor)}"
      json_request(:get, path, nil, method(:emit_api_error)) do |data|
        emit('history', data)
      end
    end

    # URLs assinadas vencem em 1 h. Um resultado restaurado do .skp (ou um
    # painel aberto há mais de uma hora) mostraria imagem morta com
    # Baixar/Ampliar/Editar vivos — GET /api/sketchup/render re-assina pelo
    # renderId e o painel troca as URLs em silêncio (evento resultRefreshed).
    RENDER_ID_RE = /\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i

    def refresh_result(raw)
      payload = parse_json(raw)
      render_id = payload['renderId'].to_s
      return unless render_id =~ RENDER_ID_RE
      return unless authenticated?

      on_fail = proc do |_error|
        emit('resultRefreshFailed', { :renderId => render_id })
      end
      json_request(:get, "/api/sketchup/render?id=#{URI.encode_www_form_component(render_id)}", nil, on_fail) do |data|
        fresh = {
          :renderId => render_id,
          :outputUrl => data['outputUrl'],
          :previewUrl => data['previewUrl'],
          :signedAt => Time.now.to_i
        }
        # 1.9.0: a re-assinatura também devolve a semente e o score — um
        # resultado restaurado do .skp (SketchUp reaberto) volta a oferecer
        # "Corrigir automaticamente" e a mostrar o veredito.
        fresh[:seed] = data['seed'] if data['seed'].is_a?(Numeric)
        fresh[:fidelityScore] = data['fidelityScore'] if data['fidelityScore'].is_a?(Numeric)
        fresh[:fidelityWarning] = true if data['fidelityWarning'] == true || data['semanticWarning'] == true
        if fresh[:outputUrl].to_s.empty?
          on_fail.call(nil)
        else
          if @last_result && @last_result[:renderId].to_s == render_id
            @last_result = @last_result.merge(fresh)
            persist_last_result(@last_result)
          else
            merge_persisted_result(render_id, fresh)
          end
          emit('resultRefreshed', fresh)
        end
      end
    end

    # Atualiza as URLs do last_result gravado no .skp quando o Ruby já não
    # tem @last_result (SketchUp reaberto) — sem isso a próxima abertura
    # voltaria a mostrar a URL vencida.
    def merge_persisted_result(render_id, fresh)
      model = ::Sketchup.active_model
      return unless model

      stored = model.get_attribute('spacenode', 'last_result', nil)
      return unless stored.is_a?(String) && !stored.empty?

      current = JSON.parse(stored)
      return unless current.is_a?(Hash) && current['renderId'].to_s == render_id

      fresh.each { |k, v| current[k.to_s] = v }
      persist_last_result(current)
    rescue StandardError
      nil
    end

    # ── Animar: take curto do render (POST /api/video, síncrono até 300 s) ──
    #
    # O painel NUNCA reproduz vídeo (o CEF do SketchUp não decodifica H.264):
    # o resultado é pôster + ações, e o mp4 cai no disco ao lado do .skp.
    # Fonte = preview do render (WebP ≤1600 px — cabe na área animar-source
    # e basta pra 1080p). Custo vem do catálogo; ids são REVALIDADOS aqui.

    def handle_animar(raw)
      payload = parse_json(raw)
      url = payload['url'].to_s
      raise 'Nenhum render pra animar.' if url.empty? || url !~ %r{\Ahttps?://}
      raise t(:connect_first) unless authenticated?
      raise t(:busy) if @generating

      catalog = cached_catalog
      cfg = catalog && catalog['animar']
      raise 'Reconecte pra atualizar o catálogo de custos.' unless cfg.is_a?(Hash)

      spec = animar_spec_from_catalog(cfg, payload)
      ensure_fresh_session(true) { execute_animar(spec) }
    end

    def animar_spec_from_catalog(cfg, payload)
      invalid = 'Opção de vídeo inválida. Feche e reabra o painel pra atualizar o catálogo.'
      engines = cfg['engines'].is_a?(Array) ? cfg['engines'] : []
      engine = engines.find { |e| e.is_a?(Hash) && e['id'].to_s == payload['engine'].to_s }
      raise invalid unless engine

      durations = engine['durations'].is_a?(Array) ? engine['durations'] : []
      dur = durations.find { |d| d.is_a?(Hash) && d['id'].to_s == payload['duration'].to_s }
      raise invalid unless dur

      types = cfg['videoTypes'].is_a?(Array) ? cfg['videoTypes'] : []
      vtype = types.find { |v| v.is_a?(Hash) && v['id'].to_s == payload['videoType'].to_s }
      raise invalid unless vtype

      defaults = vtype['defaults'].is_a?(Hash) ? vtype['defaults'] : {}
      scene_ids = (cfg['scenes'].is_a?(Array) ? cfg['scenes'] : []).map { |s| s.is_a?(Hash) ? s['id'].to_s : nil }.compact
      scene = payload['scene'].to_s
      scene = nil unless scene_ids.include?(scene)
      limits = cfg['limits'].is_a?(Hash) ? cfg['limits'] : {}

      {
        :url => payload['url'].to_s,
        :render_id => payload['renderId'].to_s,
        :scene_name => payload['sceneName'].to_s,
        :video_type => vtype['id'].to_s,
        :engine => engine['id'].to_s,
        :engine_label => engine['label'].to_s,
        :duration => dur['id'].to_s,
        :motion => defaults['motion'].to_s,
        :intensity => defaults['intensity'].to_s,
        # Regra do plugin: nunca reenquadrar a captura — só o Reels pede 9:16.
        :aspect_ratio => vtype['id'].to_s == 'reels' ? defaults['aspectRatio'].to_s : 'auto',
        :scene => scene,
        :nodes => dur['nodes'].to_i,
        :eta_s => engine['estimatedSeconds'].to_i,
        :max_bytes => limits['maxSourceBytes'].to_i
      }
    end

    # ── Planta humanizada ───────────────────────────────────────────────────
    def handle_generate_plan(raw)
      payload = parse_json(raw)
      raise t(:connect_first) unless authenticated?
      raise t(:busy) if @generating

      catalog = cached_catalog
      cfg = catalog && catalog['plan']
      raise t(:plan_no_catalog) unless cfg.is_a?(Hash)

      spec = plan_spec_from_catalog(cfg, payload)
      ensure_fresh_session(true) { execute_plan(spec) }
    end

    # O painel só manda ids; quem diz quais existem é o catálogo. Id fora da
    # lista não vira request — a rota recusaria depois de cobrar o caminho.
    def plan_spec_from_catalog(cfg, payload)
      invalid = t(:plan_invalid)
      pick = proc do |key, value|
        list = cfg[key].is_a?(Array) ? cfg[key] : []
        found = list.find { |i| i.is_a?(Hash) && i['id'].to_s == value.to_s }
        raise invalid unless found

        found['id'].to_s
      end

      wanted = payload['options'].is_a?(Hash) ? payload['options'] : {}
      options = {}
      (cfg['optionOrder'].is_a?(Array) ? cfg['optionOrder'] : []).each do |key|
        options[key.to_s] = wanted[key.to_s] ? true : false
      end

      {
        :project_type => pick.call('projectTypes', payload['projectType']),
        :style => pick.call('styles', payload['style']),
        :level => pick.call('levels', payload['level']),
        :options => options,
        :instructions => payload['instructions'].to_s.strip[0, 400].to_s,
        :nodes => cfg['nodes'].to_i
      }
    end

    def execute_plan(spec)
      return emit_error(t(:busy)) if @generating

      @generating = true
      @generation_epoch = (@generation_epoch || 0) + 1
      @generation_started_at = Time.now
      @generation_context = { :mode => :plan, :spec => spec, :posted => false }
      epoch = @generation_epoch

      emit('status', { :stage => 'capture', :message => t(:plan_capturing) })
      plan = capture_plan(spec)
      emit('planCapture', {
        :imageDataUrl => thumbnail_data_url(plan[:path]),
        :section => plan[:section]
      })

      emit('status', { :stage => 'upload', :message => t(:sending) })
      upload_direct(plan[:path], 'image/png', 'render-source', false, epoch) do |source_key, _url|
        delete_quiet(plan[:path])
        request_plan(source_key, spec, plan, epoch)
      end
    rescue StandardError => e
      fail_generation(e.message)
    end

    def request_plan(source_key, spec, plan, epoch)
      return unless generation_alive?(epoch)

      body = {
        :sourceKey => source_key,
        :projectType => spec[:project_type],
        :style => spec[:style],
        :level => spec[:level],
        :options => spec[:options]
      }
      body[:additionalInstructions] = spec[:instructions] unless spec[:instructions].empty?

      ctx = @generation_context
      ctx[:posted] = true if ctx
      emit('status', { :stage => 'generate', :message => t(:plan_generating) })

      request = json_request(:post, '/api/apresentar/humanized-plan', body, generation_error_handler_for(epoch)) do |data|
        finish_plan(data, spec, plan) if generation_alive?(epoch)
      end
      @generate_request = request

      ::UI.start_timer(GENERATE_TIMEOUT_SECONDS, false) do
        if generation_alive?(epoch) && @generate_request.equal?(request)
          begin
            request.cancel
          rescue StandardError
            nil
          end
          fail_generation(t(:plan_lost))
        end
      end
    end

    def finish_plan(data, spec, plan)
      @generating = false
      @generation_context = nil
      result = {
        :outputUrl => data['url'].to_s,
        :originalUrl => data['originalUrl'].to_s,
        :renderId => data['renderId'],
        :nodesCharged => data['nodesCharged'].to_i,
        :totalBalance => data['creditsRemaining'],
        :section => plan[:section],
        :style => spec[:style],
        :level => spec[:level]
      }
      @generate_request = nil
      # Mesmo contrato do Animar: saldo vem na resposta quando o servidor sabe
      # dizer; senão pergunta pra sessão (nunca deixa o chip desatualizado).
      if data['creditsRemaining'].is_a?(Numeric)
        @balance = { 'totalBalance' => data['creditsRemaining'] }
      else
        check_session
      end
      emit('planResult', result)
      notify_panel(t(:notif_plan_ready))
    rescue StandardError => e
      fail_generation(e.message)
    end

    def execute_animar(spec)
      return emit_error(t(:busy)) if @generating

      @generating = true
      @generation_epoch = (@generation_epoch || 0) + 1
      @generation_started_at = Time.now
      @generation_context = { :mode => :animar, :spec => spec, :posted => false }
      epoch = @generation_epoch
      emit('status', { :stage => 'download', :message => t(:animar_prep) })

      settled = { :done => false }
      ::UI.start_timer(VIDEO_STAGE_TIMEOUT_SECONDS, false) do
        if generation_alive?(epoch) && !settled[:done]
          settled[:done] = true
          fail_generation('O download do render travou. Tente de novo.')
        end
      end

      http_request(:get, spec[:url], :auth => false) do |response|
        next unless generation_alive?(epoch) && !settled[:done]

        settled[:done] = true
        # Este bloco roda DENTRO do callback HTTP: uma exceção aqui cairia no
        # rescue genérico do http_request, que não encerra a geração —
        # @generating preso pra sempre. Tudo passa por fail_generation.
        begin
          body = response.body.to_s
          status = response.status_code.to_i
          unless status >= 200 && status < 300 && image_bytes?(body)
            fail_generation('Não foi possível baixar o render pra animar.')
            next
          end
          if spec[:max_bytes] > 0 && body.bytesize > spec[:max_bytes]
            fail_generation('Este render é grande demais pra animar daqui — anime pelo site.')
            next
          end

          ext, mime = image_ext_and_mime(body)
          path = File.join(Dir.tmpdir, "spacenode-anim-#{SecureRandom.hex(4)}#{ext}")
          File.binwrite(path, body)

          emit('status', { :stage => 'upload', :message => t(:animar_sending) })
          upload_direct(path, mime, 'animar-source', false, epoch) do |key, _url|
            delete_quiet(path)
            request_animar(key, spec, epoch)
          end
        rescue StandardError => e
          fail_generation(e.message)
        end
      end
    rescue StandardError => e
      fail_generation(e.message)
    end

    # Todos os valores em STRING: a rota lê o corpo com str() e ignora
    # número/boolean. cameraMotion OMITIDO quando o preset é 'auto' — o
    # servidor resolve pela cena.
    def request_animar(key, spec, epoch)
      return unless generation_alive?(epoch)

      body = {
        :sourceKey => key,
        :engine => spec[:engine],
        :duration => spec[:duration],
        :videoType => spec[:video_type],
        :aspectRatio => spec[:aspect_ratio],
        :intensity => spec[:intensity],
        :fidelity => 'max',
        :avoidPeople => '1'
      }
      body[:scene] = spec[:scene] unless spec[:scene].to_s.empty?
      body[:cameraMotion] = spec[:motion] unless spec[:motion].to_s.empty? || spec[:motion] == 'auto'

      ctx = @generation_context
      ctx[:posted] = true if ctx
      eta_min = [(spec[:eta_s] / 60.0).round, 1].max
      emit('status', { :stage => 'animate', :message => "#{t(:animating)} #{format(t(:animar_eta), eta_min)}" })

      request = json_request(:post, '/api/video', body, animar_error_handler_for(epoch)) do |data|
        finish_animar(data, spec) if generation_alive?(epoch)
      end
      @generate_request = request

      ::UI.start_timer(GENERATE_TIMEOUT_SECONDS, false) do
        if generation_alive?(epoch) && @generate_request.equal?(request)
          begin
            request.cancel
          rescue StandardError
            nil
          end
          # Nunca falha seco: o servidor pode ter gerado e cobrado.
          reconcile_lost_video(epoch)
        end
      end
    end

    # Queda de rede DEPOIS do POST → reconcilia pelo histórico de vídeos;
    # erro HTTP (400/402/422/500) → falha normal (refund já aconteceu no servidor).
    def animar_error_handler_for(epoch)
      proc do |error|
        next unless generation_alive?(epoch)

        status = error.respond_to?(:status) ? error.status : nil
        if status.nil? || status.to_i.zero?
          reconcile_lost_video(epoch)
        else
          fail_generation(error.message, status == 401, status)
        end
      end
    end

    def reconcile_lost_video(epoch)
      return unless @generating && generation_alive?(epoch)

      started_at = @generation_started_at || Time.now
      spec = @generation_context && @generation_context[:spec]
      emit('status', { :stage => 'reconcile', :message => t(:animar_reconciling) })

      ::UI.start_timer(6, false) do
        next unless generation_alive?(epoch)

        on_fail = proc do |_e|
          fail_generation('Não foi possível confirmar o vídeo. Veja o Histórico no site antes de tentar de novo — os Nodes podem ter sido usados.') if generation_alive?(epoch)
        end
        json_request(:get, '/api/video/history?limit=5', nil, on_fail) do |data|
          next unless generation_alive?(epoch)

          videos = data['videos'].is_a?(Array) ? data['videos'] : []
          # Único em voo pelo lock @generating: o vídeo mais novo criado
          # depois do início (60 s de folga pra clock skew) é o nosso.
          found = videos.find do |v|
            begin
              v['output_url'].to_s.start_with?('http') && Time.parse(v['created_at'].to_s) >= started_at - 60
            rescue StandardError
              false
            end
          end
          if found
            finish_animar({
              'id' => found['id'], 'url' => found['output_url'],
              'nodesCharged' => found['cost_credits'], 'createdAt' => found['created_at']
            }, spec)
          else
            on_fail.call(nil)
          end
        end
      end
    end

    def finish_animar(data, spec)
      return unless @generating

      @generating = false
      @generation_context = nil
      @generate_request = nil
      spec ||= {}
      url = data['url'].to_s
      if url.empty?
        emit_error('A animação não devolveu resultado. Veja o Histórico no site.', false, true)
        return
      end

      video = {
        :videoId => data['id'],
        :videoUrl => url,
        # Pôster = o render já na tela — nunca o inputUrl do fal.storage.
        :posterUrl => spec[:url],
        :renderId => spec[:render_id],
        :sceneName => spec[:scene_name],
        :videoType => spec[:video_type],
        :engineLabel => spec[:engine_label],
        :duration => spec[:duration],
        :nodesCharged => data['nodesCharged'] || spec[:nodes],
        :totalBalance => data['totalBalance'],
        :createdAt => data['createdAt'] || Time.now.utc.iso8601,
        :localPath => nil
      }
      @last_video = video
      persist_last_video(video)
      if data['totalBalance'].is_a?(Numeric)
        @balance = { 'totalBalance' => data['totalBalance'] }
      else
        check_session
      end
      emit('videoResult', video)
      notify_panel("#{t(:notif_video_ready)} · #{spec[:duration]} s")
      auto_save_video(video) if video_save_mode == 'project'
    end

    # Notificação nativa do SketchUp (o arquiteto pode estar modelando com o
    # painel atrás). SketchUp sem UI::Notification só não avisa.
    def notify_panel(message)
      return unless defined?(::UI::Notification)

      ext = defined?(EXTENSION) ? EXTENSION : nil
      return unless ext

      n = ::UI::Notification.new(ext, message)
      n.on_accept(t(:notif_open_panel)) { |_n, _t| show_dialog }
      n.show
      @dialog.bring_to_front if @dialog && @dialog.respond_to?(:visible?) && @dialog.visible? && @dialog.respond_to?(:bring_to_front)
    rescue StandardError
      nil
    end

    # ── Vídeo no .skp e no disco ──

    def persist_last_video(video)
      model = ::Sketchup.active_model
      return unless model

      begin
        model.start_operation('SpaceNode', true, false, true)
        model.set_attribute('spacenode', 'last_video', JSON.generate(video))
        model.commit_operation
      rescue StandardError
        begin
          model.abort_operation
        rescue StandardError
          nil
        end
      end
    end

    def last_video_state
      video = @last_video
      unless video
        model = ::Sketchup.active_model
        stored = model && model.get_attribute('spacenode', 'last_video', nil)
        video = JSON.parse(stored) if stored.is_a?(String) && !stored.empty?
      end
      return nil unless video.is_a?(Hash)

      out = {}
      video.each { |k, v| out[k.to_s] = v }
      out['localExists'] = local_video_ok?(out['localPath'])
      out
    rescue StandardError
      nil
    end

    def remember_local_video(target)
      if @last_video
        @last_video[:localPath] = target
        persist_last_video(@last_video)
      else
        current = last_video_state
        return unless current

        current['localPath'] = target
        current.delete('localExists')
        persist_last_video(current)
      end
    rescue StandardError
      nil
    end

    def video_save_mode
      v = ::Sketchup.read_default(PREFERENCES_KEY, 'video_save', 'project').to_s
      %w[project ask].include?(v) ? v : 'project'
    end

    def video_slug(s)
      s = s.to_s
      begin
        s = s.unicode_normalize(:nfd).gsub(/[\u0300-\u036f]/, '')
      rescue StandardError
        nil
      end
      s.gsub(/[^A-Za-z0-9 _-]/, '').strip.gsub(/\s+/, '-').downcase[0, 40]
    end

    def video_file_name(video)
      model = ::Sketchup.active_model
      title = video_slug(model && model.title)
      scene_name = video[:sceneName] || video['sceneName']
      if scene_name.to_s.empty? && model
        begin
          page = model.pages.selected_page
          scene_name = page && page.name
        rescue StandardError
          scene_name = nil
        end
      end
      scene = video_slug(scene_name)
      parts = [title, scene].reject(&:empty?)
      parts = ['spacenode-video'] if parts.empty?
      duration = video[:duration] || video['duration']
      "#{parts.join('-')}-#{duration}s.mp4"
    end

    # <pasta do .skp>/spacenode-videos — nil quando o modelo nunca foi salvo.
    def video_dir
      model = ::Sketchup.active_model
      return nil unless model && !model.path.to_s.empty?

      dir = File.join(File.dirname(model.path), 'spacenode-videos')
      FileUtils.mkdir_p(dir) unless File.directory?(dir)
      dir
    rescue StandardError
      nil
    end

    # Nunca sobrescreve: -2, -3… Serve vídeo e render (extensão preservada).
    def unique_path(path)
      return path unless File.exist?(path)

      ext = File.extname(path)
      base = ext.empty? ? path : path[0...-ext.length]
      i = 2
      i += 1 while File.exist?("#{base}-#{i}#{ext}")
      "#{base}-#{i}#{ext}"
    end

    def auto_save_video(video)
      dir = video_dir
      unless dir
        emit('videoSaveFailed', { :message => 'Salve o modelo (.skp) pra guardar o vídeo ao lado do projeto — ou use "Salvar vídeo…".' })
        return
      end

      target = unique_path(File.join(dir, video_file_name(video)))
      emit('status', { :stage => 'download', :message => t(:downloading_video) })
      download_to_file(video[:videoUrl], target, 4, :kind => :video, :auto => true)
    rescue StandardError => e
      emit('videoSaveFailed', { :message => "Não foi possível salvar o vídeo ao lado do projeto (#{e.message}). Use \"Salvar vídeo…\"." })
    end

    def save_video_to_disk(raw)
      payload = parse_json(raw)
      url = payload['url'].to_s
      url = (@last_video || {})[:videoUrl].to_s if url.empty?
      raise 'Nenhum vídeo pra salvar.' if url.empty? || url !~ %r{\Ahttps?://}

      suggested = video_file_name(@last_video || last_video_state || { :duration => '' })
      target = ::UI.savepanel(t(:save_video_title), video_dir || default_save_dir, suggested)
      return unless target

      target = "#{target}.mp4" unless target =~ /\.mp4\z/i # savepanel não força extensão
      emit('status', { :stage => 'download', :message => t(:downloading_video) })
      download_to_file(url, target, 4, :kind => :video)
    end

    # Arquivo local só é aberto/revelado se o Ruby o conhece (memória ou
    # atributo do .skp), tem extensão .mp4 e assinatura 'ftyp' — um caminho
    # forjado no .skp nunca vira ShellExecute.
    def local_video_ok?(path)
      path = path.to_s
      return false unless local_path_shape_ok?(path)
      return false if path !~ /\.mp4\z/i || !File.file?(path)

      head = File.binread(path, 12)
      head.bytesize >= 12 && head.byteslice(4, 4) == 'ftyp'
    rescue StandardError
      false
    end

    # Caminho absoluto local, sem UNC (\\host, //host), sem esquema (x://),
    # sem device path (\\?\) — nada que faça o SO abrir rede antes de a
    # gente conferir o arquivo.
    def local_path_shape_ok?(path)
      return false if path.empty? || path.length > 1024
      return false if path.include?('://') || path.start_with?('\\\\', '//')

      if ::Sketchup.platform == :platform_win
        path =~ /\A[A-Za-z]:[\\\/](?![\\\/])/ ? true : false
      else
        path.start_with?('/') && !path.start_with?('//')
      end
    rescue StandardError
      false
    end

    def last_video_local_path
      v = @last_video || last_video_state
      p = v && (v[:localPath] || v['localPath'])
      local_video_ok?(p) ? p : nil
    end

    def open_last_video
      path = last_video_local_path
      if path
        if ::Sketchup.platform == :platform_win
          ::UI.openURL(path) # ShellExecute no app associado ao .mp4
        else
          system('open', path)
        end
        return
      end
      v = @last_video || last_video_state || {}
      url = (v[:videoUrl] || v['videoUrl']).to_s
      raise 'Nenhum vídeo pra abrir.' if url.empty?

      open_url(url)
    end

    def reveal_last_video
      path = last_video_local_path
      raise 'O vídeo ainda não está salvo neste computador.' unless path

      if ::Sketchup.platform == :platform_win
        system('explorer.exe', "/select,#{path.tr('/', '\\')}")
      else
        system('open', '-R', path)
      end
    rescue StandardError => e
      emit_error(e.message)
    end

    def save_result_to_disk(raw)
      payload = parse_json(raw)
      url = payload['url'].to_s
      raise 'Nenhum render pra salvar.' if url.empty?

      suggested = payload['suggestedName'].to_s
      suggested = "spacenode-render-#{Time.now.strftime('%Y%m%d-%H%M')}.png" if suggested.empty?
      # Diretório default explícito (não nil): remove qualquer dúvida de o
      # diálogo não abrir e dá um ponto de partida previsível.
      target = ::UI.savepanel(t(:save_title), default_save_dir, suggested)
      return unless target

      # savepanel não força extensão — garante um sufixo de imagem no destino.
      target = "#{target}.png" unless target =~ /\.(png|jpe?g|webp)\z/i

      emit('status', { :stage => 'download', :message => t(:downloading) })
      download_to_file(url, target, 4)
    end

    def default_save_dir
      base = ENV['USERPROFILE'] || ENV['HOME']
      return nil unless base

      desktop = File.join(base, 'Desktop')
      File.directory?(desktop) ? desktop : base
    rescue StandardError
      nil
    end

    # GET que segue redirects MANUALMENTE — Sketchup::Http::Request não segue
    # 3xx (o preview no CEF vê a imagem porque o Chromium segue sozinho; o
    # Http do SketchUp receberia só o stub do redirect). Grava em binário
    # ('wb') e valida a assinatura de imagem antes de escrever em disco.
    # kind: :image (render, default) ou :video (mp4 — assinatura 'ftyp').
    # Watchdog de DOWNLOAD_TIMEOUT_SECONDS (Sketchup::Http não tem timeout):
    # o estado é compartilhado entre os hops de redirect; cancel FORA do
    # callback de resposta. Vídeo com :auto => true (auto-save) falha em
    # aviso brando (videoSaveFailed) — o botão "Salvar vídeo…" segue vivo.
    def download_to_file(url, target, hops, opts = {})
      kind = opts[:kind] || :image
      state = opts[:state] || { :done => false }
      request = http_request(:get, url, :auth => false) do |response|
        next if state[:done]

        status = response.status_code.to_i

        if status >= 300 && status < 400
          location = redirect_location(response)
          if hops > 0 && location && !location.empty?
            download_to_file(absolute_url(location, url), target, hops - 1, opts.merge(:state => state))
          else
            state[:done] = true
            if opts[:on_finish]
              opts[:on_finish].call(false, 'redirecionamento inválido')
            elsif kind == :video
              download_failed(kind, url, opts, 'redirecionamento inválido', status)
            else
              emit_error('Não foi possível baixar o render. Tente pelo site.')
              open_url(url)
            end
          end
          next
        end

        state[:done] = true
        body = response.body.to_s
        valid = kind == :video ? video_bytes?(body) : image_bytes?(body)
        if status >= 200 && status < 300 && valid
          begin
            File.open(target, 'wb') { |f| f.write(body) }
            if opts[:on_finish]
              opts[:on_finish].call(true, target)
            elsif kind == :video
              remember_local_video(target)
              emit('saved', { :path => target, :kind => 'video', :auto => opts[:auto] ? true : false })
            else
              emit('saved', { :path => target, :kind => 'image' })
            end
          rescue StandardError => e
            if opts[:on_finish]
              opts[:on_finish].call(false, e.message)
            else
              emit_error("Não foi possível salvar o arquivo: #{e.message}")
            end
          end
        else
          # Diagnóstico embutido: o motivo exato aparece pro usuário (e pra
          # nós) sem depender do Ruby Console — status + tamanho recebido.
          reason = status.zero? ? 'sem resposta do servidor' : "HTTP #{status}, #{body.bytesize} bytes"
          download_failed(kind, url, opts, reason, status)
        end
      end

      # O hop em voo é sempre o último request criado — o watchdog cancela ele.
      state[:request] = request
      return if opts[:state] # hop de redirect: o watchdog já está armado

      ::UI.start_timer(DOWNLOAD_TIMEOUT_SECONDS, false) do
        unless state[:done]
          state[:done] = true
          begin
            (state[:request] || request).cancel
          rescue StandardError
            nil
          end
          if kind == :video
            if opts[:auto]
              emit('videoSaveFailed', { :message => 'O download do vídeo travou. Tente "Salvar vídeo…".' })
            else
              emit_error('O download do vídeo travou. Tente "Salvar vídeo…" de novo.')
            end
          elsif opts[:on_finish]
            opts[:on_finish].call(false, 'o download travou')
          else
            emit_error('O download travou. Tente de novo.')
          end
        end
      end
    end

    def download_failed(kind, url, opts, reason, status)
      # Quem passou on_finish cuida do próprio erro — sem isto, uma falha no
      # meio do caderno abriria N abas do navegador.
      return opts[:on_finish].call(false, reason) if opts[:on_finish]

      if kind == :video
        if opts[:auto]
          emit('videoSaveFailed', { :message => "Não foi possível salvar o vídeo ao lado do projeto (#{reason}). Use \"Salvar vídeo…\"." })
        else
          emit_error("Não foi possível baixar o vídeo (#{reason}). Use \"Abrir vídeo\".")
        end
      else
        emit_error("Não foi possível baixar o render (#{reason}). Use \"Abrir no site\".")
        open_url(url) if status >= 200 && status < 300
      end
    end

    # mp4/mov: 'ftyp' nos bytes 4..7 (o Veo real é 'ftypisom').
    def video_bytes?(body)
      !body.nil? && body.bytesize >= 12 && body.byteslice(4, 4) == 'ftyp'
    end

    # Extensão/mime pela assinatura — PNG, JPEG e WebP (preview do render).
    def image_ext_and_mime(body)
      bytes = body.byteslice(0, 12).bytes
      return ['.png', 'image/png'] if bytes[0, 4] == [0x89, 0x50, 0x4E, 0x47]
      return ['.webp', 'image/webp'] if bytes[0, 4] == [0x52, 0x49, 0x46, 0x46] && bytes[8, 4] == [0x57, 0x45, 0x42, 0x50]

      ['.jpg', 'image/jpeg']
    end

    # Location do response (headers é Hash; a chave pode variar de caixa).
    def redirect_location(response)
      headers = response.headers
      return nil unless headers.respond_to?(:each)

      found = nil
      headers.each { |k, v| found = v if k.to_s.downcase == 'location' }
      found.to_s
    rescue StandardError
      nil
    end

    # Resolve Location relativo contra a URL de origem (absoluto passa direto).
    def absolute_url(location, base)
      return location if location =~ %r{\Ahttps?://}

      uri = URI.parse(base)
      port = uri.port
      default_port = (uri.scheme == 'https' && port == 443) || (uri.scheme == 'http' && port == 80)
      host = "#{uri.scheme}://#{uri.host}#{default_port ? '' : ":#{port}"}"
      location.start_with?('/') ? "#{host}#{location}" : "#{host}/#{location}"
    rescue StandardError
      location
    end

    # Assinaturas PNG/JPEG/WebP — o suficiente pra distinguir imagem de uma
    # página de erro/HTML antes de gravar em disco.
    def image_bytes?(body)
      return false if body.nil? || body.bytesize < 12

      bytes = body.byteslice(0, 12).bytes
      return true if bytes[0, 4] == [0x89, 0x50, 0x4E, 0x47]
      return true if bytes[0, 2] == [0xFF, 0xD8]
      return true if bytes[0, 4] == [0x52, 0x49, 0x46, 0x46] && bytes[8, 4] == [0x57, 0x45, 0x42, 0x50]

      false
    end

    # ── Salvar o caderno ─────────────────────────────────────────────────────
    #
    # O lote devolve N imagens e, até aqui, tirá-las do painel era um
    # savepanel por imagem: clicar na miniatura, esperar virar o resultado
    # ativo, "Baixar imagem", escolher pasta e nome. Oito vezes. O VÍDEO já
    # caía sozinho ao lado do .skp; a imagem, que é o produto principal, não.
    # Sequencial de propósito: N downloads simultâneos competiriam com a
    # próxima geração e o Sketchup::Http não tem controle de concorrência.

    def renders_dir
      model = ::Sketchup.active_model
      return nil unless model && !model.path.to_s.empty?

      dir = File.join(File.dirname(model.path), 'spacenode-renders')
      FileUtils.mkdir_p(dir) unless File.directory?(dir)
      dir
    rescue StandardError
      nil
    end

    # <cena>-<data>.png. A extensão sai da URL quando reconhecível — o render
    # em prod é PNG, mas Ampliar/Editar podem devolver outro formato.
    def render_file_name(item, index)
      scene = video_slug(item['sceneName'].to_s)
      scene = format('vista-%02d', index + 1) if scene.empty?
      # 2.0.0: as duas opções do Rigel 3.0 saem lado a lado (-opcao-1, -opcao-2).
      scene = "#{scene}-opcao-#{item['option'].to_i}" if item['option'].to_i > 0
      ext = item['url'].to_s.split('?').first.to_s[/\.(png|jpe?g|webp)\z/i]
      ext = ext ? ext.downcase : '.png'
      "#{scene}-#{Time.now.strftime('%Y%m%d')}#{ext}"
    end

    def handle_save_batch(raw)
      payload = parse_json(raw)
      raise t(:batch_save_busy) if @batch_save

      items = Array(payload['items']).select do |i|
        i.is_a?(Hash) && i['url'].to_s =~ %r{\Ahttps?://}
      end
      raise t(:batch_save_empty) if items.empty?

      dir = renders_dir
      raise t(:batch_save_no_dir) unless dir

      @batch_save = {
        :queue => items.dup, :dir => dir, :total => items.length,
        :saved => 0, :failed => [], :index => 0
      }
      emit('batchSaveProgress', { :done => 0, :total => items.length })
      save_next_render
    end

    def save_next_render
      st = @batch_save
      return unless st

      item = st[:queue].shift
      unless item
        @batch_save = nil
        emit('batchSaveDone', {
          :saved => st[:saved], :failed => st[:failed],
          :total => st[:total], :dir => st[:dir]
        })
        notify_panel(format(t(:batch_saved_n), st[:saved])) if st[:saved] > 0
        return
      end

      index = st[:index]
      st[:index] += 1
      target = unique_path(File.join(st[:dir], render_file_name(item, index)))
      done = proc do |ok, info|
        if ok
          st[:saved] += 1
        else
          st[:failed] << { :scene => item['sceneName'].to_s, :message => info.to_s }
        end
        emit('batchSaveProgress', { :done => st[:saved] + st[:failed].length, :total => st[:total] })
        save_next_render
      end
      download_to_file(item['url'].to_s, target, 3, :kind => :image, :on_finish => done)
    rescue StandardError => e
      st = @batch_save
      @batch_save = nil
      emit('batchSaveDone', {
        :saved => st ? st[:saved] : 0, :failed => st ? st[:failed] : [],
        :total => st ? st[:total] : 0, :dir => st ? st[:dir] : '', :error => e.message
      })
      emit_error(e.message)
    end

    # ── Ampliar (upscale) ────────────────────────────────────────────────────
    #
    # Duas etapas honestas: quote (baixa o render, mede as dimensões e mostra
    # o custo EXATO calculado da grade do catálogo) → confirmação → job.

    def handle_upscale_quote(raw)
      payload = parse_json(raw)
      url = payload['url'].to_s
      scale = payload['scale'].to_s
      raise 'Nenhum render pra ampliar.' if url.empty?
      raise 'Escala inválida.' unless %w[2x 4x].include?(scale)
      raise t(:busy) if @generating

      catalog = cached_catalog
      upscale_cfg = catalog && catalog['upscale']
      raise 'Reconecte pra atualizar o catálogo de custos.' unless upscale_cfg

      ensure_fresh_session(true) { start_upscale_quote(payload, url, scale, upscale_cfg) }
    end

    def start_upscale_quote(payload, url, scale, upscale_cfg)
      return emit_error(t(:busy)) if @generating

      old_pending = @upscale_pending
      @upscale_pending = nil
      delete_quiet(old_pending[:path]) if old_pending

      @generating = true
      @generation_epoch = (@generation_epoch || 0) + 1
      @generation_context = { :mode => :upscale_quote }
      epoch = @generation_epoch
      emit('status', { :stage => 'download', :message => 'Preparando a ampliação…' })

      settled = { :done => false }
      ::UI.start_timer(60, false) do
        if generation_alive?(epoch) && !settled[:done]
          settled[:done] = true
          fail_generation('O download do render travou. Tente de novo.')
        end
      end

      http_request(:get, url, :auth => false) do |response|
        next unless generation_alive?(epoch) && !settled[:done]

        settled[:done] = true
        # Dentro do callback HTTP: Errno no binwrite cairia no rescue
        # genérico do http_request e prenderia @generating. Rede de segurança:
        begin
        body = response.body.to_s
        status = response.status_code.to_i
        unless status >= 200 && status < 300 && image_bytes?(body)
          fail_generation('Não foi possível baixar o render pra ampliar.')
          next
        end

        dims = image_dimensions(body)
        unless dims
          fail_generation('Não foi possível medir o render. Tente pelo site.')
          next
        end

        ext, mime = image_ext_and_mime(body)
        path = File.join(Dir.tmpdir, "spacenode-up-#{SecureRandom.hex(4)}#{ext}")
        File.binwrite(path, body)

        nodes = upscale_cost_for(upscale_cfg, scale, dims[0], dims[1])
        factor = (upscale_cfg['scaleFactor'] || {})[scale].to_i
        factor = scale == '4x' ? 4 : 2 if factor <= 0
        output_mp = (dims[0].to_f * dims[1] * factor * factor) / 1_000_000.0
        max_mp = upscale_cfg['maxOutputMP'].to_i
        if max_mp > 0 && output_mp > max_mp
          delete_quiet(path)
          fail_generation("Essa ampliação passaria de #{max_mp} MP. Use uma escala menor.")
          next
        end

        # Quote pronto: solta o lock — o job só arma de novo na confirmação.
        @generating = false
        @generation_context = nil
        @upscale_pending = {
          :path => path, :mime => mime, :scale => scale, :nodes => nodes,
          :width => dims[0], :height => dims[1]
        }
        emit('status', { :stage => 'idle', :message => '' })
        emit('upscaleQuote', {
          :scale => scale, :nodes => nodes,
          :width => dims[0], :height => dims[1]
        })
        rescue StandardError => e
          fail_generation(e.message)
        end
      end
    end

    def upscale_cost_for(cfg, scale, width, height)
      base = 0
      (cfg['modes'] || []).each do |mode|
        next unless mode['id'] == 'fidelity'

        (mode['scales'] || []).each do |s|
          base = s['baseNodes'].to_i if s['id'] == scale
        end
      end
      mp = (width.to_f * height) / 1_000_000.0
      surcharge = 0
      (cfg['mpSurchargeTiers'] || []).each do |tier|
        max = tier['maxMP']
        if max.nil? || mp <= max.to_f
          surcharge = tier['add'].to_i
          break
        end
      end
      base + surcharge
    end

    def run_upscale
      pending = @upscale_pending
      raise 'Nada pra confirmar.' unless pending
      raise t(:busy) if @generating

      ensure_fresh_session(true) { execute_upscale(pending) }
    end

    def execute_upscale(pending)
      return emit_error(t(:busy)) if @generating

      @upscale_pending = nil
      @generating = true
      @generation_epoch = (@generation_epoch || 0) + 1
      @generation_started_at = Time.now
      @generation_context = { :mode => :upscale }
      epoch = @generation_epoch
      emit('status', { :stage => 'upload', :message => 'Enviando pra ampliação…' })

      upload_direct(pending[:path], pending[:mime], 'upscale-source', false, epoch) do |key, _url|
        delete_quiet(pending[:path])
        body = {
          :sourceKey => key,
          :tab => 'resolution',
          :modeId => 'fidelity',
          :scale => pending[:scale],
          :objectiveId => 'client'
        }
        emit('status', { :stage => 'generate', :message => t(:upscaling) })
        request = json_request(:post, '/api/upscale', body, direct_error_handler_for(epoch, 'A conexão caiu durante a ampliação. Veja o Histórico antes de tentar de novo — os Nodes podem ter sido usados.')) do |data|
          next unless generation_alive?(epoch)

          @generating = false
          @generation_context = nil
          url = data['url'].to_s
          if url.empty?
            emit_error('A ampliação não devolveu resultado. Veja o Histórico.', false, true)
          else
            previous = @last_result || {}
            result = {
              :outputUrl => url,
              :previewUrl => url,
              :originalUrl => data['originalUrl'],
              :nodesCharged => pending[:nodes],
              :seed => previous[:seed],
              :camera => previous[:camera],
              :upscaled => pending[:scale]
            }
            @last_result = result
            persist_last_result(result)
            emit('result', result)
            check_session
          end
        end
        @generate_request = request
        ::UI.start_timer(GENERATE_TIMEOUT_SECONDS, false) do
          if generation_alive?(epoch) && @generate_request.equal?(request)
            begin
              request.cancel
            rescue StandardError
              nil
            end
            fail_generation('A ampliação demorou demais. Veja o Histórico antes de tentar de novo — os Nodes podem ter sido usados.')
          end
        end
      end
    end

    # ── Editar (V4: seleção + recomposição no servidor) ─────────────────────
    #
    # Desde a 1.4.0 o painel fala com /api/edit-v4 — o mesmo motor do editor
    # do site: com máscara, a recomposição no servidor devolve pixel a pixel
    # tudo que está fora da seleção (drift medido e devolvido), e o custo é
    # fixo por edição. A V3 (/api/edit-v3/google) ficou pra trás: dependia de
    # variável de ambiente em produção e cobrava por resolução.

    def handle_edit_quote(raw)
      payload = parse_json(raw)
      source = payload['sourceUrl'].to_s
      return if source.empty? || !authenticated?
      # Quote é cosmético: com token vencido, pular em silêncio (um 401 aqui
      # deslogaria o usuário no meio da digitação via handle_auth_failure).
      return unless session_fresh?

      body = build_edit_body(payload, source, true)
      return unless body

      quote_id = payload['quoteId']
      json_request(:post, '/api/edit-v4', body, proc { |_e| emit('editQuote', { :quoteId => quote_id, :nodes => nil }) }) do |data|
        charge = data['charge'].is_a?(Hash) ? data['charge'] : {}
        emit('editQuote', {
          :quoteId => quote_id,
          :nodes => data['nodes_cost'],
          # Cobrança simulada (EDIT_V4_CHARGE desligada no servidor): o painel
          # diz "sem cobrança" em vez de prometer um débito que não acontece.
          :simulated => charge['simulated'] ? true : false
        })
      end
    end

    def handle_apply_edit(raw)
      payload = parse_json(raw)
      raise t(:connect_first) unless authenticated?
      raise t(:busy) if @generating

      source = payload['sourceUrl'].to_s
      raise 'Nenhum render pra editar.' if source.empty?

      ensure_fresh_session(true) { execute_apply_edit(payload, source) }
    end

    def execute_apply_edit(payload, source)
      return emit_error(t(:busy)) if @generating

      @generating = true
      @generation_epoch = (@generation_epoch || 0) + 1
      @generation_started_at = Time.now
      # started_at e source ficam no contexto: é por eles que uma queda de
      # rede depois do POST reconcilia a edição em /api/edits (paga uma vez).
      @generation_context = { :mode => :edit, :started_at => @generation_started_at, :source => source }
      epoch = @generation_epoch

      # Cadeia: máscara da área selecionada → amostra de material → requisição.
      upload_edit_mask(payload, epoch) do |mask_url|
        upload_edit_reference(payload, epoch) do |reference_url|
          request_edit(payload, source, reference_url, mask_url, epoch)
        end
      end
    end

    # Máscara da área que o usuário pintou no preview (PNG branco-no-preto,
    # já na proporção da fonte). Vai pela área retocar-asset (kind mask).
    def upload_edit_mask(payload, epoch, &done)
      data_url = payload['maskDataUrl'].to_s
      if data_url.empty?
        done.call(nil)
        return
      end

      b64 = data_url.sub(%r{\Adata:image/png;base64,}, '')
      tmp = File.join(Dir.tmpdir, "spacenode-mask-#{SecureRandom.hex(4)}.png")
      File.binwrite(tmp, Base64.decode64(b64))
      emit('status', { :stage => 'upload', :message => 'Enviando a área selecionada…' })
      upload_direct(tmp, 'image/png', 'retocar-asset', true, epoch, :optional => true, :params => { :kind => 'mask' }) do |_key, url|
        delete_quiet(tmp)
        done.call(url && !url.empty? ? url : nil)
      end
    rescue StandardError
      done.call(nil)
    end

    def upload_edit_reference(payload, epoch, &done)
      reference_name = payload['referenceMaterial'].to_s
      if payload['action'] != 'swap_material' || reference_name.empty?
        done.call(nil)
        return
      end

      exported = export_material_texture(::Sketchup.active_model, reference_name)
      # Contrato novo: sempre Hash — { :path, :mime } ou { :error }. Testar
      # só a verdade do Hash mandava path nil pro upload e prendia @generating.
      if exported[:error]
        done.call(nil)
        return
      end
      emit('status', { :stage => 'upload', :message => 'Enviando a amostra do material…' })
      upload_direct(exported[:path], exported[:mime], 'retocar-reference', true, epoch, :optional => true) do |_k, url|
        delete_quiet(exported[:path])
        done.call(url && !url.empty? ? url : nil)
      end
    end

    def request_edit(payload, source, reference_url, mask_url, epoch)
      # O upload da máscara é :optional (uma falha não derruba a edição), mas
      # insert_element EXIGE máscara no servidor (REQUIRES_MASK): sem esta
      # checagem o usuário levaria um erro que se contradiz — "marque a área"
      # com a área marcada.
      if payload['action'].to_s == 'insert_element' && mask_url.to_s.empty?
        fail_generation(t(:edit_mask_failed))
        return
      end

      return unless generation_alive?(epoch)

      has_mask = mask_url && !mask_url.empty?
      body = build_edit_body(payload, source, false, has_mask)
      unless body
        fail_generation('Descreva o que deseja alterar ou selecione uma área.')
        return
      end
      body[:mask_url] = mask_url if has_mask
      has_reference = reference_url && !reference_url.empty?
      body[:references] = [{ :kind => 'material', :url => reference_url }] if has_reference
      # Amostra escolhida mas perdida no upload + sem instrução = nada pra
      # mandar; e com instrução, avisa que vai só pela descrição.
      if payload['action'] == 'swap_material' && !payload['referenceMaterial'].to_s.empty? && !has_reference
        if payload['instruction'].to_s.strip.empty?
          fail_generation('Não foi possível enviar a amostra do material. Tente de novo ou descreva o material desejado.')
          return
        end
        emit('status', { :stage => 'generate', :message => 'Amostra não enviada — editando pela descrição…' })
      end

      # Idempotência: o mesmo pedido leva o mesmo id em toda tentativa. O
      # servidor devolve o resultado já pago em vez de gerar (e cobrar) de
      # novo quando a coluna client_request_id existe; sem ela, a
      # reconciliação por /api/edits abaixo cobre a queda de rede.
      client_request_id = payload['clientRequestId'].to_s
      client_request_id = SecureRandom.uuid if client_request_id.empty?
      body[:client_request_id] = client_request_id
      revision_seed = revision_seed_from(payload, source, mask_url, reference_url, client_request_id)

      emit('status', { :stage => 'generate', :message => t(:editing) })
      request = json_request(:post, '/api/edit-v4', body, edit_error_handler_for(epoch, revision_seed)) do |data|
        next unless generation_alive?(epoch)

        if data['rejected']
          @generating = false
          @generation_context = nil
          # O motivo real vem em reasons[0]; message é o rodapé genérico.
          reason = Array(data['reasons']).first
          message = [reason, data['message']].compact.join(' ').strip
          # A recusa também vira registro: quem reabrir o arquivo vê que a
          # tentativa existiu, o que pediu e que custou zero.
          journal_add(revision_seed.merge(:status => 'rejected', :nodesCharged => 0, :error => message))
          emit('editRejected', { :message => message })
          emit('status', { :stage => 'idle', :message => '' })
        else
          url = data['result_url'].to_s
          if url.empty?
            @generating = false
            @generation_context = nil
            emit_error('A edição não devolveu resultado.', false, true)
          else
            charge = data['charge'].is_a?(Hash) ? data['charge'] : {}
            finish_edit(revision_seed, url, data['nodes_cost'], data['job_id'],
                        :charged => charge['debited'] ? true : false,
                        :warning => data['warning'],
                        :replayed => data['replayed'] ? true : false)
          end
        end
      end
      @generate_request = request
      ::UI.start_timer(GENERATE_TIMEOUT_SECONDS, false) do
        if generation_alive?(epoch) && @generate_request.equal?(request)
          begin
            request.cancel
          rescue StandardError
            nil
          end
          # O servidor tem maxDuration menor que este timeout: se o cliente
          # desistiu, o servidor já terminou (e talvez cobrou). Reconcilia em
          # vez de mandar o usuário "tentar de novo" às cegas.
          reconcile_lost_edit(epoch, revision_seed)
        end
      end
    end

    # Handler de erro do POST /api/edit-v4. Status nil/0 = a rede caiu DEPOIS
    # do envio: o servidor pode ter terminado e cobrado; procurar em
    # /api/edits antes de declarar falha é o que evita pagar duas vezes.
    def edit_error_handler_for(epoch, revision_seed)
      proc do |error|
        next unless generation_alive?(epoch)

        status = error.respond_to?(:status) ? error.status : nil
        if status.nil? || status.to_i.zero?
          reconcile_lost_edit(epoch, revision_seed)
        elsif status.to_i == 409
          # Mesmo pedido ainda em andamento no servidor (client_request_id):
          # espera o resultado em vez de abrir outra geração.
          reconcile_lost_edit(epoch, revision_seed)
        else
          fail_generation(error.message, status == 401, status)
        end
      end
    end

    EDIT_RECONCILE_POLL_SECONDS = 15
    EDIT_RECONCILE_MAX_SECONDS = 150

    # Procura em /api/edits (Bearer) uma edição concluída DESTA fonte, criada
    # depois do início do pedido. O servidor re-assina a URL da fonte, então
    # a comparação é pelo caminho (sem a query da assinatura). Enquanto o
    # servidor ainda processa, a lista não a tem — repete a cada 15 s por até
    # 150 s (a edição leva ~1 min) e só então declara "não confirmada".
    def reconcile_lost_edit(epoch, revision_seed, elapsed = 0)
      return unless generation_alive?(epoch)

      ctx = @generation_context || {}
      started_at = ctx[:started_at] || @generation_started_at || Time.now
      source_path = url_path_only(revision_seed[:baseUrl])
      emit('status', { :stage => 'reconcile', :message => t(:edit_reconciling) })

      retry_later = proc do
        if elapsed + EDIT_RECONCILE_POLL_SECONDS <= EDIT_RECONCILE_MAX_SECONDS
          ::UI.start_timer(EDIT_RECONCILE_POLL_SECONDS, false) do
            reconcile_lost_edit(epoch, revision_seed, elapsed + EDIT_RECONCILE_POLL_SECONDS)
          end
        else
          journal_add(revision_seed.merge(:status => 'uncertain', :error => t(:edit_unconfirmed)))
          fail_generation(t(:edit_unconfirmed))
        end
      end
      on_fail = proc { |_e| retry_later.call if generation_alive?(epoch) }
      json_request(:get, '/api/edits', nil, on_fail) do |data|
        next unless generation_alive?(epoch)

        edits = data['edits'].is_a?(Array) ? data['edits'] : []
        found = edits.find do |e|
          begin
            next false unless url_path_only(e['source_image_url']) == source_path
            Time.parse(e['created_at'].to_s) >= started_at - 60
          rescue StandardError
            false
          end
        end
        if found && !found['result_image_url'].to_s.empty?
          finish_edit(revision_seed, found['result_image_url'].to_s, found['nodes_cost'], found['id'],
                      :charged => true, :reconciled => true)
        else
          retry_later.call
        end
      end
    end

    def url_path_only(url)
      uri = URI.parse(url.to_s)
      "#{uri.host}#{uri.path}"
    rescue StandardError
      url.to_s.split('?').first.to_s
    end

    # O que a revisão sabe de si ANTES do servidor responder: origem (render
    # base, cena, câmera, quadro), o que foi pedido (ação, instrução,
    # amostra, seleção) e como a máscara nasceu. O resultado e o custo entram
    # depois. É este registro que a próxima etapa (repetir a revisão em
    # outras cenas) vai ler.
    def revision_seed_from(payload, source, mask_url, reference_url, client_request_id)
      previous = @last_result || {}
      selection = payload['selection'].is_a?(Hash) ? payload['selection'] : nil
      {
        :kind => 'revision',
        :clientRequestId => client_request_id,
        :createdAt => Time.now.iso8601,
        :baseId => payload['baseId'].to_s.empty? ? nil : payload['baseId'].to_s,
        :baseRenderId => payload['baseRenderId'].to_s.empty? ? nil : payload['baseRenderId'].to_s,
        :baseUrl => source,
        :originalUrl => source,
        :sceneName => payload['sceneName'].to_s.empty? ? previous[:sceneName] : payload['sceneName'].to_s,
        :camera => payload['camera'].is_a?(Hash) ? payload['camera'] : previous[:camera],
        :photo => payload['photo'].is_a?(Hash) ? payload['photo'] : previous[:photo],
        :seed => previous[:seed],
        :action => payload['action'].to_s,
        :edited => payload['action'].to_s,
        :instruction => payload['instruction'].to_s.strip,
        :referenceMaterial => payload['referenceMaterial'].to_s,
        :referenceSent => reference_url && !reference_url.empty? ? true : false,
        :maskSource => mask_url && !mask_url.empty? ? payload['maskSource'].to_s : 'none',
        :maskCoverage => selection && selection['coverage'].is_a?(Numeric) ? selection['coverage'] : nil,
        :selection => selection ? {
          :count => selection['count'].to_i,
          :names => Array(selection['names']).first(12).map(&:to_s),
          :pids => Array(selection['pids']).first(64)
        } : nil,
        :modelFingerprint => model_fingerprint
      }
    end

    def finish_edit(revision_seed, url, nodes, job_id, extras = {})
      @generating = false
      @generation_context = nil
      @generate_request = nil
      entry_id = job_id.to_s.empty? ? "rev-#{SecureRandom.hex(6)}" : job_id.to_s
      result = revision_seed.merge(
        :id => entry_id,
        :jobId => job_id.to_s.empty? ? nil : job_id.to_s,
        :outputUrl => url,
        :previewUrl => url,
        :nodesCharged => nodes,
        :charged => extras[:charged] ? true : false,
        :status => extras[:reconciled] ? 'reconciled' : 'completed',
        :warning => extras[:warning],
        :replayed => extras[:replayed] ? true : false,
        # O resultado da edição é URL pública do Storage (não assinada):
        # sem signedAt o painel não a trata como vencida.
        :signedAt => nil
      )
      @last_result = result
      persist_last_result(result)
      journal_add(result)
      emit('result', result)
      if extras[:reconciled]
        emit('status', { :stage => 'idle', :message => t(:edit_recovered) })
      end
      check_session
    end

    def build_edit_body(payload, source, dry_run, has_mask = false)
      action = payload['action'].to_s
      # insert_element exige máscara (REQUIRES_MASK no servidor) E instrução:
      # a área diz ONDE, o texto diz O QUÊ. O painel espelha essa regra.
      return nil unless %w[remove swap_material refine_area insert_element].include?(action)

      instruction = payload['instruction'].to_s.strip
      # remove/refine COM área selecionada não exigem instrução — a máscara já
      # diz ONDE, e a ação já diz O QUÊ.
      mask_action = has_mask && %w[remove refine_area].include?(action)
      return nil if instruction.empty? && !dry_run && !mask_action && payload['referenceMaterial'].to_s.empty?

      # Contrato do /api/edit-v4: sem quality/resolução (a saída é recomposta
      # na resolução da própria imagem); borda e dilatação são decididas no
      # servidor por ação (swap_material mescla, remove/refine cortam).
      body = {
        :action => action,
        :source_image_url => source,
        :preservation => 'maximum',
        :intensity => 'standard'
      }
      body[:instruction] = instruction unless instruction.empty?
      body[:dry_run] = true if dry_run
      body
    end

    # ── Criar Space das cenas ───────────────────────────────────────────────
    #
    # A máquina de estados do Spaces (draft → mestre → DNA → lock → prints →
    # generate) roda inteira aqui, invisível pro arquiteto. A vista mestre é
    # a VISTA ATUAL; as cenas selecionadas viram prints (autoridade
    # geométrica própria + identidade do DNA por cima).

    def handle_create_space(raw)
      payload = parse_json(raw)
      raise t(:connect_first) unless authenticated?
      raise t(:busy) if @generating

      ensure_fresh_session(true) { execute_create_space(payload) }
    end

    def execute_create_space(payload)
      return emit_error(t(:busy)) if @generating

      name = payload['name'].to_s.strip
      name = default_space_name if name.empty?
      category = %w[residencial comercial conceito].include?(payload['category']) ? payload['category'] : 'residencial'
      engine = payload['engine'].to_s
      quality = payload['quality'].to_s
      scenes = Array(payload['scenes']).select { |s| s.is_a?(Hash) }.first(10)
      raise 'Selecione ao menos uma cena pros prints.' if scenes.empty?

      model = ::Sketchup.active_model
      raise 'Nenhum modelo aberto no SketchUp.' unless model

      original = nil
      begin
        pages = model.pages
        pages.each_with_index do |page, index|
          original = index if pages.selected_page && page.equal?(pages.selected_page)
        end
      rescue StandardError
        original = nil
      end

      @generating = true
      @generation_epoch = (@generation_epoch || 0) + 1
      @generation_started_at = Time.now
      @generation_context = {
        :mode => :space, :original_scene => original,
        :space_name => name,
        :vistas => [], :vista_errors => []
      }
      epoch = @generation_epoch
      ctx = @generation_context

      space_progress(1, 'Criando o Space…')
      json_request(:post, '/api/spaces', { :name => name, :category => category, :engine => engine }, direct_error_handler_for(epoch, 'Sem conexão ao criar o Space. Nada foi cobrado — tente de novo.')) do |data|
        next unless generation_alive?(epoch)

        space = data['space'] || {}
        space_id = space['id'].to_s
        if space_id.empty?
          fail_generation('Não foi possível criar o Space.')
        else
          ctx[:space_id] = space_id
          space_upload_master(space_id, quality, scenes, engine, epoch)
        end
      end
    end

    def default_space_name
      model = ::Sketchup.active_model
      title = model && model.title.to_s
      title.nil? || title.empty? ? "Projeto SketchUp #{Time.now.strftime('%d/%m')}" : title[0, 80]
    rescue StandardError
      "Projeto SketchUp #{Time.now.strftime('%d/%m')}"
    end

    def space_progress(step, message)
      emit('spaceProgress', { :step => step, :total => 6, :message => message })
      emit('status', { :stage => 'generate', :message => message })
    end

    def space_upload_master(space_id, quality, scenes, engine, epoch)
      ensure_fresh_session(:space) { space_upload_master_now(space_id, quality, scenes, engine, epoch) }
    end

    def space_upload_master_now(space_id, quality, scenes, engine, epoch)
      # A renovação de sessão é assíncrona: um Cancelar nesse intervalo não
      # pode deixar a etapa seguir (e cobrar) depois.
      return unless generation_alive?(epoch)

      space_progress(2, 'Enviando a vista mestre…')
      # capture/File podem levantar dentro de callback HTTP — sem este rescue
      # o @generating ficaria preso (o rescue genérico do http_request não
      # encerra a geração).
      begin
        capture = capture_viewport(quality.empty? ? '2k' : quality)
        master_path = capture[:path]
        mime = @last_capture_mime || 'image/png'
        size = File.size(master_path)
      rescue StandardError => e
        fail_generation(e.message)
        return
      end

      sign_body = { :contentType => mime, :sizeBytes => size }
      json_request(:post, "/api/spaces/#{space_id}/upload-vista-mestre/sign", sign_body, direct_error_handler_for(epoch, 'Sem conexão ao enviar a vista mestre. O Space ficou criado — continue pelo site ou tente de novo.')) do |sign|
        next unless generation_alive?(epoch)

        upload_url = sign['uploadUrl'].to_s
        key = sign['key'].to_s
        if upload_url.empty? || key.empty?
          fail_generation('Não foi possível preparar a vista mestre.')
          next
        end

        http_request(:put, upload_url, :body => File.binread(master_path), :content_type => mime, :auth => false) do |response|
          next unless generation_alive?(epoch)

          delete_quiet(master_path)
          unless response.status_code.to_i.between?(200, 299)
            fail_generation('Falha no envio da vista mestre.')
            next
          end

          json_request(:post, "/api/spaces/#{space_id}/upload-vista-mestre/confirm", { :key => key }, direct_error_handler_for(epoch, 'Sem conexão ao confirmar a vista mestre. O Space ficou criado — continue pelo site.')) do |_confirm|
            next unless generation_alive?(epoch)

            space_extract_dna(space_id, quality, scenes, engine, epoch)
          end
        end
      end
    end

    def space_extract_dna(space_id, quality, scenes, engine, epoch)
      ensure_fresh_session(:space) { space_extract_dna_now(space_id, quality, scenes, engine, epoch) }
    end

    def space_extract_dna_now(space_id, quality, scenes, engine, epoch)
      return unless generation_alive?(epoch)

      space_progress(3, 'Extraindo o DNA do projeto…')
      json_request(:post, "/api/spaces/#{space_id}/extract-dna", {}, direct_error_handler_for(epoch, 'A conexão caiu na extração do DNA — os 8 Nodes podem ter sido usados. Confira o Space no site antes de repetir.')) do |_data|
        next unless generation_alive?(epoch)

        space_progress(4, 'Travando a identidade…')
        json_request(:post, "/api/spaces/#{space_id}/lock", {}, direct_error_handler_for(epoch, 'Sem conexão ao travar a identidade. Continue pelo site — o DNA já foi extraído.')) do |_lock|
          next unless generation_alive?(epoch)

          space_upload_prints(space_id, quality, scenes, engine, epoch, scenes.dup, [])
        end
      end
    end

    def space_upload_prints(space_id, quality, scenes, engine, epoch, queue, prints)
      return unless generation_alive?(epoch)

      if queue.empty?
        space_generate_vistas(space_id, quality, engine, epoch, prints)
        return
      end

      entry = queue.shift
      index = entry['index'].to_i
      expected_name = entry['name'].to_s
      model = ::Sketchup.active_model
      page = nil
      begin
        pages = model.pages
        page = pages[index]
        if page && !expected_name.empty? && page.name.to_s != expected_name
          match = nil
          pages.each { |p| match = p if match.nil? && p.name.to_s == expected_name }
          page = match
        end
        apply_page_for_capture(model, page) if page
      rescue StandardError
        page = nil
      end

      unless page
        space_upload_prints(space_id, quality, scenes, engine, epoch, queue, prints)
        return
      end

      space_progress(5, "Enviando cena #{prints.length + 1} de #{scenes.length}…")
      begin
        # Área spaces-sketch aceita 10 MB (não os 15 da render-source) — o
        # fallback JPEG da captura precisa disparar antes desse teto.
        capture = capture_viewport(quality.empty? ? '2k' : quality, :max_bytes => 9_500_000)
      rescue StandardError => e
        fail_generation(e.message)
        return
      end
      upload_direct(capture[:path], @last_capture_mime || 'image/png', 'spaces-sketch', true, epoch,
                    :optional => true, :params => { :spaceId => space_id }) do |_key, url|
        delete_quiet(capture[:path])
        if url && !url.empty?
          prints << { :url => url, :label => page.name.to_s[0, 48] }
        else
          # Cena perdida NUNCA some em silêncio — entra no resumo final.
          ctx = @generation_context
          ctx[:vista_errors] << { 'label' => page.name.to_s, 'error' => 'Falha ao enviar a cena.' } if ctx
        end
        space_upload_prints(space_id, quality, scenes, engine, epoch, queue, prints)
      end
    end

    def space_generate_vistas(space_id, quality, engine, epoch, prints)
      return unless generation_alive?(epoch)

      if prints.empty?
        fail_generation('Nenhuma cena pôde ser enviada. O Space ficou criado — continue pelo site.')
        return
      end

      chunks = prints.each_slice(4).to_a
      space_generate_chunk(space_id, quality, epoch, chunks, 0, prints.length)
    end

    def space_generate_chunk(space_id, quality, epoch, chunks, done_count, total)
      return unless generation_alive?(epoch)

      if chunks.empty?
        finish_space(space_id)
        return
      end
      # Cada bloco de vistas pode levar minutos — renova antes se preciso.
      ensure_fresh_session(:space) { space_generate_chunk_now(space_id, quality, epoch, chunks, done_count, total) }
    end

    def space_generate_chunk_now(space_id, quality, epoch, chunks, done_count, total)
      return unless generation_alive?(epoch)

      ctx = @generation_context

      chunk = chunks.shift
      space_progress(6, "Gerando vistas (#{done_count + chunk.length} de #{total})…")
      body = {
        :action => 'nova_vista',
        :reference => { :kind => 'print', :prints => chunk },
        :quality => quality.empty? ? '2k' : quality
      }
      request = json_request(:post, "/api/spaces/#{space_id}/generate", body, direct_error_handler_for(epoch, 'A conexão caiu gerando as vistas. As concluídas ficaram salvas — veja o Space no site.')) do |data|
        next unless generation_alive?(epoch)

        ctx[:vistas].concat(Array(data['vistas']))
        ctx[:vista_errors].concat(Array(data['errors']))
        balance = data['balance_after']
        @balance = { 'totalBalance' => balance['total_balance'] } if balance.is_a?(Hash) && balance['total_balance']
        space_generate_chunk(space_id, quality, epoch, chunks, done_count + chunk.length, total)
      end
      @generate_request = request
      ::UI.start_timer(GENERATE_TIMEOUT_SECONDS, false) do
        if generation_alive?(epoch) && @generate_request.equal?(request)
          begin
            request.cancel
          rescue StandardError
            nil
          end
          fail_generation('A geração das vistas demorou demais. O Space ficou criado — veja pelo site.')
        end
      end
    end

    def finish_space(space_id)
      ctx = @generation_context
      @generating = false
      @generation_context = nil
      @generate_request = nil
      restore_original_scene(ctx)

      vistas = (ctx && ctx[:vistas]) || []
      errors = (ctx && ctx[:vista_errors]) || []
      emit('spaceDone', {
        :spaceId => space_id,
        :spaceUrl => "#{api_base_url}/app/spaces/#{space_id}",
        :name => ctx && ctx[:space_name],
        :vistas => vistas.map { |v| { :url => v['image_url'], :label => v['axis_label'] } },
        :errors => errors
      })
      emit('status', { :stage => 'idle', :message => '' })
      send_state
    end

    # ── Estilo do projeto ────────────────────────────────────────────────────
    #
    # A dor nº 1 de quem renderiza com IA é o conjunto: cinco vistas do mesmo
    # projeto voltam como cinco projetos diferentes. Aqui a semente do render
    # aprovado + os presets que o geraram ficam gravados NO ARQUIVO (dicionário
    # 'spacenode', chave 'style'). Enquanto travado, toda geração deste .skp
    # repete a mesma semente — e quem abre o arquivo (outra máquina, outro
    # projetista) herda o estilo junto com o modelo.
    #
    # O painel é quem manda a semente no payload; aqui só guardamos, devolvemos
    # e validamos. Miniatura é URL assinada (vence em ~1 h): serve pra sessão,
    # e o painel esconde sozinho quando o link morre.
    PROJECT_STYLE_KEY = 'style'

    def project_style
      model = ::Sketchup.active_model
      return nil unless model

      raw = model.get_attribute('spacenode', PROJECT_STYLE_KEY, nil)
      return nil unless raw.is_a?(String) && !raw.empty?

      style = JSON.parse(raw)
      # 2.0.0: no 3.0 o estilo trava só os ajustes (motor, luz, luminárias,
      # texto e amostras) — não há semente (decisão do dono, 03/12/2026).
      return nil unless style.is_a?(Hash) && (style['seed'].to_s =~ /\A\d+\z/ || style['mode'].to_s == '3')

      style
    rescue StandardError
      nil
    end

    def handle_save_project_style(raw)
      payload = parse_json(raw)
      seed = payload['seed']
      mode3 = payload['mode'].to_s == '3'
      unless mode3 || seed.is_a?(Numeric) || seed.to_s =~ /\A\d+\z/
        raise t(:style_no_seed)
      end

      preset = payload['preset'].is_a?(Hash) ? payload['preset'] : {}
      style = {
        'seed' => mode3 ? nil : seed.to_i,
        'preset' => preset,
        # Corta o que não cabe num atributo de modelo por engano (URL longa,
        # texto colado gigante): o arquivo do usuário não é depósito.
        'thumb' => payload['thumb'].to_s[0, 2048],
        'renderId' => payload['renderId'].to_s[0, 128],
        'createdAt' => Time.now.to_i,
        'version' => VERSION
      }
      style['mode'] = '3' if mode3
      write_project_style(JSON.generate(style))
      emit('projectStyle', { :style => style, :saved => true })
    end

    def handle_clear_project_style
      write_project_style(nil)
      emit('projectStyle', { :style => nil, :saved => true })
    end

    def emit_project_style(saved)
      emit('projectStyle', { :style => project_style, :saved => saved })
    rescue StandardError
      nil
    end

    # Operação transparente: gravar o estilo não vira um passo de desfazer na
    # pilha do usuário (mesmo tratamento do último resultado).
    def write_project_style(json)
      model = ::Sketchup.active_model
      return unless model

      begin
        model.start_operation('SpaceNode', true, false, true)
        if json
          model.set_attribute('spacenode', PROJECT_STYLE_KEY, json)
        else
          dict = model.attribute_dictionary('spacenode')
          dict.delete_key(PROJECT_STYLE_KEY) if dict
        end
        model.commit_operation
      rescue StandardError
        begin
          model.abort_operation
        rescue StandardError
          nil
        end
        raise
      end
    end

    # ── Configurações ────────────────────────────────────────────────────────

    def handle_save_settings(raw)
      payload = parse_json(raw)

      requested_locale = payload['locale'].to_s
      if %w[auto pt en].include?(requested_locale)
        ::Sketchup.write_default(PREFERENCES_KEY, 'locale', requested_locale)
      end

      # Tema do painel: 'auto' resolve no JS (escolha local → preferência da
      # conta → tema do SO → escuro); 'light'/'dark' são override manual,
      # mesmo padrão do override de idioma acima.
      requested_theme = payload['theme'].to_s
      if %w[auto light dark].include?(requested_theme)
        ::Sketchup.write_default(PREFERENCES_KEY, 'theme', requested_theme)
      end

      # Vídeos: 'project' = salva sozinho em <pasta do .skp>/spacenode-videos;
      # 'ask' = só pelo botão "Salvar vídeo…".
      requested_video_save = payload['videoSave'].to_s
      if %w[project ask].include?(requested_video_save)
        ::Sketchup.write_default(PREFERENCES_KEY, 'video_save', requested_video_save)
      end

      # Só mexe no servidor quando o painel manda a chave — trocar tema ou
      # idioma não pode gravar um campo de URL meio digitado e derrubar a
      # sessão (trocar de servidor limpa a sessão de propósito).
      if payload.key?('apiBaseUrl')
        next_url = normalize_api_base_url(payload['apiBaseUrl'].to_s)
        current_url = api_base_url

        ::Sketchup.write_default(PREFERENCES_KEY, 'api_base_url', next_url)
        if next_url != current_url
          clear_session
          @catalog = nil
          @balance = nil
          ::Sketchup.write_default(PREFERENCES_KEY, 'catalog_json', '')
        end
      end
      send_state
    end

    def api_base_url
      normalize_api_base_url(
        ::Sketchup.read_default(PREFERENCES_KEY, 'api_base_url', DEFAULT_API_BASE_URL).to_s
      )
    rescue StandardError
      DEFAULT_API_BASE_URL
    end

    # https obrigatório (o Bearer viaja em toda request) — http só em
    # localhost pra desenvolvimento.
    def normalize_api_base_url(value)
      raw = value.to_s.strip
      raw = DEFAULT_API_BASE_URL if raw.empty?
      uri = URI.parse(raw)
      raise 'A URL da API deve começar com http:// ou https://.' unless %w[http https].include?(uri.scheme)
      raise 'URL da API inválida.' if uri.host.to_s.empty?

      local = ['localhost', '127.0.0.1'].include?(uri.host)
      raise 'Só HTTPS é aceito (HTTP apenas em localhost).' if uri.scheme == 'http' && !local

      port = uri.port
      default_port = (uri.scheme == 'https' && port == 443) || (uri.scheme == 'http' && port == 80)
      "#{uri.scheme}://#{uri.host}#{default_port ? '' : ":#{port}"}"
    end

    # ── Estado / ponte com o painel ─────────────────────────────────────────

    def send_state
      panel_state = nil
      begin
        raw = read_json_default('panel_state')
        panel_state = JSON.parse(raw) if raw && !raw.empty?
      rescue StandardError
        panel_state = nil
      end

      model_result = nil
      begin
        model = ::Sketchup.active_model
        stored = model && model.get_attribute('spacenode', 'last_result', nil)
        model_result = JSON.parse(stored) if stored.is_a?(String) && !stored.empty?
      rescue StandardError
        model_result = nil
      end

      emit('state', {
        :apiBaseUrl => api_base_url,
        :authenticated => authenticated?,
        :sessionFresh => session_fresh?,
        :devicePaired => device_paired?,
        :locale => locale,
        :localeSetting => ::Sketchup.read_default(PREFERENCES_KEY, 'locale', 'auto').to_s,
        :themeSetting => ::Sketchup.read_default(PREFERENCES_KEY, 'theme', 'auto').to_s,
        :accountTheme => @account_theme,
        :userEmail => ::Sketchup.read_default(PREFERENCES_KEY, 'user_email', '').to_s,
        :version => VERSION,
        :balance => @balance,
        :panelState => panel_state,
        :lastResult => @last_result || model_result,
        :journal => journal_entries,
        :videoSave => video_save_mode,
        :lastVideo => last_video_state,
        :photo => @photo,
        :projectStyle => project_style,
        :guidesOverlay => guides_overlay_supported?
      })
    end

    def parse_json(raw)
      JSON.parse(raw.to_s)
    rescue JSON::ParserError
      {}
    end

    def emit(event, payload = {})
      dialog = @dialog
      return unless dialog

      script = "window.SpaceNodeBridge && window.SpaceNodeBridge.receive(#{JSON.generate(event)}, #{JSON.generate(payload)});"
      begin
        dialog.execute_script(script)
      rescue StandardError
        nil
      end
    end

    # generation=true marca erros que encerram uma geração — só esses podem
    # destravar a UI de "gerando" no painel (erros paralelos, como uma falha
    # do histórico, não podem soltar o overlay de uma geração em andamento).
    def emit_error(message, auth_expired = false, generation = false)
      emit('error', {
        :message => message.to_s,
        :authExpired => auth_expired ? true : false,
        :generation => generation ? true : false
      })
    end

    def open_url(url)
      raw = url.to_s.strip
      uri = URI.parse(raw)
      return unless %w[http https].include?(uri.scheme)

      ::UI.openURL(raw)
    rescue StandardError
      emit_error('URL inválida.')
    end

    # ── Fotografia: overlay de guias e observers ─────────────────────────────

    # Guias de composição desenhadas na viewport (SketchUp 2023+). Overlay é
    # passivo: não toma cliques nem a ferramenta ativa, e não sai no export.
    if defined?(::Sketchup::Overlay)
      class GuidesOverlay < ::Sketchup::Overlay
        attr_accessor :guide, :aspect, :model_id

        def initialize
          super('com.spacenode.sketchup.guides', 'SpaceNode · Moldura e guias',
                description: 'A moldura do que a captura vai ver, e as guias de composição dentro dela.')
          @guide = 'none'
          @aspect = 0.0
          @model_id = nil
        end

        def draw(view)
          w = view.vpwidth.to_f
          h = view.vpheight.to_f
          return if w < 2 || h < 2

          x0 = 0.0
          y0 = 0.0
          fw = w
          fh = h
          if @aspect.to_f > 0
            if w / h > @aspect
              fw = h * @aspect
              x0 = (w - fw) / 2.0
            else
              fh = w / @aspect
              y0 = (h - fh) / 2.0
            end
          end

          # A captura NÃO é um print da viewport: ela re-renderiza no quadro
          # escolhido preservando o campo de visão VERTICAL. Numa viewport
          # 2,6:1 com 16:9 escolhido, ~32% da largura fica fora — e até aqui
          # nada na tela dizia isso (a moldura só era desenhada junto com uma
          # guia de composição, e as barras nativas do SketchUp só existem
          # DURANTE o write_image). O que fica fora sai escurecido.
          if fw < w - 1 || fh < h - 1
            # Quando a própria câmera já está com a moldura, o SketchUp desenha
            # as barras cinza — escurecer de novo por cima seria ruído. Aí a
            # overlay entra só com a borda (e as guias, abaixo).
            native = begin
              view.camera.aspect_ratio.to_f
            rescue StandardError
              0.0
            end
            bands = []
            if (native - @aspect.to_f).abs > 0.001
              if x0 > 0.5
                bands << [[0.0, 0.0], [x0, 0.0], [x0, h], [0.0, h]]
                bands << [[x0 + fw, 0.0], [w, 0.0], [w, h], [x0 + fw, h]]
              end
              if y0 > 0.5
                bands << [[0.0, 0.0], [w, 0.0], [w, y0], [0.0, y0]]
                bands << [[0.0, y0 + fh], [w, y0 + fh], [w, h], [0.0, h]]
              end
            end
            unless bands.empty?
              view.drawing_color = ::Sketchup::Color.new(0, 0, 0, 92)
              bands.each do |b|
                view.draw2d(::GL_QUADS, b.map { |p| ::Geom::Point3d.new(p[0], p[1], 0) })
              end
            end
            border = [[x0, y0], [x0 + fw, y0], [x0 + fw, y0 + fh], [x0, y0 + fh], [x0, y0]]
              .map { |p| ::Geom::Point3d.new(p[0], p[1], 0) }
            view.line_stipple = ''
            view.line_width = 3
            view.drawing_color = ::Sketchup::Color.new(0, 0, 0, 70)
            view.draw2d(::GL_LINE_STRIP, border)
            view.line_width = 1
            view.drawing_color = ::Sketchup::Color.new(255, 255, 255, 220)
            view.draw2d(::GL_LINE_STRIP, border)
          end

          segments = SpaceNode::SketchUp.guide_segments(@guide)
          return if segments.empty?

          points = []
          segments.each do |s|
            points << ::Geom::Point3d.new(x0 + s[0] * fw, y0 + s[1] * fh, 0)
            points << ::Geom::Point3d.new(x0 + s[2] * fw, y0 + s[3] * fh, 0)
          end
          view.line_stipple = ''
          # Halo escuro + linha clara: legível sobre céu branco e sombra.
          view.line_width = 3
          view.drawing_color = ::Sketchup::Color.new(0, 0, 0, 70)
          view.draw2d(::GL_LINES, points)
          view.line_width = 1
          view.drawing_color = ::Sketchup::Color.new(255, 255, 255, 200)
          view.draw2d(::GL_LINES, points)
        rescue StandardError
          nil
        end
      end
    end

    class PhotoViewObserver < ::Sketchup::ViewObserver
      def initialize(owner)
        @owner = owner
      end

      def onViewChanged(_view)
        @owner.camera_changed
      rescue StandardError
        nil
      end
    end

    class PhotoAppObserver < ::Sketchup::AppObserver
      def initialize(owner)
        @owner = owner
      end

      def onNewModel(_model)
        @owner.model_switched
      rescue StandardError
        nil
      end

      def onOpenModel(_model)
        @owner.model_switched
      rescue StandardError
        nil
      end

      def onActivateModel(_model)
        @owner.model_switched
      rescue StandardError
        nil
      end

      # Marca o encerramento pra distinguir "o usuário fechou a barra" de "o
      # SketchUp está saindo" — o set_on_closed do diálogo dispara nos dois.
      def onQuit
        @owner.mark_quitting
      rescue StandardError
        nil
      end

      def expectsStartupModelNotifications
        false
      end
    end

    # ── Toolbar nativa ───────────────────────────────────────────────────────
    #
    # O painel resolve tudo, mas quem está modelando quer as ações de um
    # clique. Capturar e Gerar PRECISAM do painel (é ele que mostra progresso,
    # custo e resultado): fechado, ele abre e a ação espera o 'ready'. Nova
    # cena e Marcar espelho agem no modelo e valem sozinhas — sem painel, o
    # retorno vai pra barra de status.
    def panel_open?
      !!(@dialog && @dialog.respond_to?(:visible?) && @dialog.visible?)
    rescue StandardError
      false
    end

    def selection_empty?
      model = ::Sketchup.active_model
      model.nil? || model.selection.empty?
    rescue StandardError
      false
    end

    def with_panel(&block)
      if panel_open?
        @dialog.bring_to_front if @dialog.respond_to?(:bring_to_front)
        block.call
      else
        @pending_toolbar_action = block
        activate
      end
    rescue StandardError => e
      ::UI.messagebox(e.message)
    end

    # ── Moldura das janelas (Windows) ────────────────────────────────────────
    #
    # Os window styles são do Qt e ele os reimpõe: pedir 0x96080000 (sem
    # WS_CAPTION, sem WS_THICKFRAME) e forçar SetWindowPos(SWP_FRAMECHANGED)
    # não adianta — a leitura IMEDIATA seguinte já devolve 0x96C80000. O Qt
    # reverte dentro da própria chamada, então não existe HtmlDialog sem
    # moldura aqui.
    #
    # Os atributos do DWM são outra coisa: não são window styles, são estado do
    # compositor por HWND, e o Qt não mexe neles. Todos voltam S_OK e sobrevivem
    # a mover e a trocar foco (medido). Com a barra de título na cor do fundo da
    # página e o texto do título na MESMA cor (ou seja, invisível), a janela
    # passa a ler como um objeto só, em vez de uma moldura clara do Windows em
    # volta de um painel escuro. A moldura continua existindo — isto é o mais
    # perto que a plataforma deixa chegar.
    module Win32Chrome
      module_function

      # COLORREF é 0x00BBGGRR — não 0xRRGGBB.
      def bgr(rgb)
        ((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF)
      end

      def available?
        return @available unless @available.nil?

        @available = begin
          if ::Sketchup.platform == :platform_win
            require 'fiddle'
            user32 = ::Fiddle.dlopen('user32.dll')
            dwmapi = ::Fiddle.dlopen('dwmapi.dll')
            ptr = ::Fiddle::TYPE_VOIDP
            int = ::Fiddle::TYPE_INT
            @find = ::Fiddle::Function.new(user32['FindWindowExW'], [ptr, ptr, ptr, ptr], ptr)
            @classname = ::Fiddle::Function.new(user32['GetClassNameW'], [ptr, ptr, int], int)
            @metrics = ::Fiddle::Function.new(user32['GetSystemMetrics'], [int], int)
            @setpos = ::Fiddle::Function.new(user32['SetWindowPos'], [ptr, ptr, int, int, int, int, int], int)
            @dwm = ::Fiddle::Function.new(dwmapi['DwmSetWindowAttribute'], [ptr, int, ptr, int], int)
            true
          else
            false
          end
        rescue ::StandardError, ::LoadError
          false
        end
      end

      # O terminador precisa nascer dentro do encode: juntar UTF-16LE com uma
      # string UTF-8 levanta Encoding::CompatibilityError.
      def wide(text)
        (text + " ").encode('UTF-16LE').force_encoding('BINARY')
      end

      def windows_named(title)
        needle = ::Fiddle::Pointer[wide(title)]
        nothing = ::Fiddle::Pointer[0]
        previous = nothing
        found = []
        16.times do
          handle = @find.call(nothing, previous, nothing, needle)
          break if handle.null?

          buffer = "\x00" * 512
          length = @classname.call(handle, ::Fiddle::Pointer[buffer], 255)
          name = begin
            buffer[0, length * 2].force_encoding('UTF-16LE').encode('UTF-8')
          rescue ::StandardError
            ''
          end
          found << [handle, name]
          previous = handle
        end
        found
      end

      def attribute(handle, id, value)
        @dwm.call(handle, id, ::Fiddle::Pointer[[value].pack('L')], 4)
      end

      # Retângulo que cobre TODOS os monitores (SM_*VIRTUALSCREEN), não só o
      # primário: com dois monitores o secundário costuma ter x negativo, e um
      # teste contra a tela primária jogaria fora uma posição perfeitamente
      # válida. nil quando não é Windows.
      def virtual_screen
        return nil unless available?

        rect = [@metrics.call(76), @metrics.call(77), @metrics.call(78), @metrics.call(79)]
        rect[2] > 0 && rect[3] > 0 ? rect : nil
      rescue ::StandardError
        nil
      end

      def paint(handle, color, dark)
        attribute(handle, 20, dark ? 1 : 0) # USE_IMMERSIVE_DARK_MODE
        attribute(handle, 35, color)        # CAPTION_COLOR
        attribute(handle, 36, color)        # TEXT_COLOR: igual ao fundo = some
        attribute(handle, 34, color)        # BORDER_COLOR
        attribute(handle, 33, 2)            # WINDOW_CORNER_PREFERENCE = round
        # NOSIZE|NOMOVE|NOZORDER|FRAMECHANGED — só recalcula a área não-cliente.
        @setpos.call(handle, ::Fiddle::Pointer[0], 0, 0, 0, 0, 0x0027)
      end

      # A toolbar NATIVA (UI::Toolbar) segue registrada como SPACENODE — é a
      # chave de persistência de posição/visibilidade — mas é pintada pelo Qt e
      # ignora o DWM (medido) — cai aqui e não acontece nada, sem problema.
      def apply(panel_rgb, bar_rgb, dark)
        return false unless available?

        panel = bgr(panel_rgb)
        bar = bgr(bar_rgb)
        windows_named('SpaceNode').each do |handle, klass|
          # A barra nativa (glass_bar.rb) também se chama SpaceNode, mas não
          # tem moldura nenhuma pra pintar.
          next if klass.include?(GlassBar::CLASS_NAME)

          if klass.include?('ToolSaveBits')
            paint(handle, bar, true) # a toolbar.html não tem tema claro
          else
            paint(handle, panel, dark)
          end
        end
        true
      rescue ::StandardError
        false
      end
    end

    # Espelham --bg de dialog.html e o fundo de toolbar.html.
    CHROME_PANEL_RGB = { 'dark' => 0x151618, 'light' => 0xF7F7F5 }.freeze
    CHROME_TOOLBAR_RGB = 0x0B0B0D

    # Chamado pela página a cada applyTheme (inclusive quando o SO muda de tema)
    # e depois de abrir a barra flutuante, que nasce com um HWND novo.
    def apply_window_chrome(theme = nil)
      resolved = theme.to_s == 'light' ? 'light' : 'dark'
      @frame_theme = resolved
      Win32Chrome.apply(CHROME_PANEL_RGB[resolved], CHROME_TOOLBAR_RGB, resolved != 'light')
    rescue StandardError
      false
    end

    # ── Toolbar flutuante em vidro ───────────────────────────────────────────
    #
    # LIMITE DA PLATAFORMA, medido no SketchUp 2026/Windows (não é escolha de
    # projeto): a janela do HtmlDialog é do Qt — classe
    # `Qt691QWindowToolSaveBits` — e o Qt REIMPÕE os próprios flags. Tirar
    # WS_CAPTION ou ligar WS_EX_LAYERED por Win32 (Fiddle) não gruda: o estilo
    # volta a 0x96C80000 e `SetLayeredWindowAttributes` devolve 0. Por isso:
    #   - a barra de título fina do Qt FICA (não existe HtmlDialog sem moldura);
    #     o que dá pra fazer é pintá-la na cor da página e apagar o texto do
    #     título pelo DWM — ver Win32Chrome acima;
    #   - o `backdrop-filter` (que o CEF suporta) borra o fundo DA PÁGINA, não
    #     a viewport — a página desenha o próprio fundo ambiente pro vidro ter
    #     o que refratar.
    # A `UI::Toolbar` nativa continua existindo e é quem encaixa/ancora; esta é
    # a versão flutuante com a linguagem visual do produto.
    TOOLBAR_ORIENTATIONS = %w[horizontal vertical].freeze
    TOOLBAR_DEFAULT_SIZE = { 'horizontal' => [312, 108], 'vertical' => [108, 312] }.freeze

    def toolbar_orientation
      value = ::Sketchup.read_default(PREFERENCES_KEY, 'toolbar_orientation', 'horizontal').to_s
      TOOLBAR_ORIENTATIONS.include?(value) ? value : 'horizontal'
    end

    def glass_toolbar_open?
      return true if GlassBar.visible?

      @toolbar_dialog && @toolbar_dialog.respond_to?(:visible?) && @toolbar_dialog.visible? ? true : false
    rescue StandardError
      false
    end

    def toggle_glass_toolbar
      glass_toolbar_open? ? close_glass_toolbar : show_glass_toolbar
    rescue StandardError => e
      ::UI.messagebox(e.message)
    end

    # Porta de entrada do N na toolbar nativa: mostra a barra e, se ela já
    # está na tela, esconde. A janela nativa não tem ×, então o N é quem
    # fecha — nunca uma segunda instância.
    def open_glass_toolbar
      toggle_glass_toolbar
    end

    # Só reabre se o usuário deixou aberta. Chamado por timer no load: abrir
    # um HtmlDialog enquanto o SketchUp ainda monta a UI o faz nascer atrás da
    # janela principal.
    def restore_glass_toolbar
      return unless ::Sketchup.read_default(PREFERENCES_KEY, 'toolbar_visible', false)

      show_glass_toolbar
    rescue StandardError
      nil
    end

    def remember_toolbar_visible(visible)
      ::Sketchup.write_default(PREFERENCES_KEY, 'toolbar_visible', visible ? true : false)
    rescue StandardError
      nil
    end

    # ── Barra nativa (Windows): janela própria com alfa por pixel ────────────
    # Ver glass_bar.rb. Devolve false quando a janela não pôde nascer, e aí o
    # HtmlDialog abaixo assume — ele segue sendo a barra do macOS.
    def show_native_glass_bar
      if GlassBar.visible?
        GlassBar.front
        emit_toolbar_state
        return true
      end

      spot = native_glass_bar_spot
      shown = GlassBar.show(spot[0], spot[1], toolbar_orientation,
                            File.join(__dir__, 'assets', 'glassbar'), locale,
                            :on_action => method(:glass_bar_action),
                            :on_moved => method(:remember_glass_bar_position))
      return false unless shown

      remember_toolbar_visible(true)
      emit_toolbar_state
      true
    rescue StandardError
      false
    end

    # Canto da PLACA em px de tela: a posição guardada, trazida de volta pra
    # tela se o monitor sumiu; sem posição, centrada sobre o SketchUp.
    def native_glass_bar_spot
      left = ::Sketchup.read_default(PREFERENCES_KEY, 'toolbar_left', nil)
      top = ::Sketchup.read_default(PREFERENCES_KEY, 'toolbar_top', nil)
      vertical = toolbar_orientation == 'vertical'
      w = vertical ? 54 : 274
      h = vertical ? 274 : 54
      spot = left && top ? onscreen_toolbar_spot(left.to_i, top.to_i, w, h) : nil
      spot || GlassBar.suggested_spot(w, h)
    end

    # A janela nativa avisa quando o usuário solta o arrasto.
    def remember_glass_bar_position(x, y)
      ::Sketchup.write_default(PREFERENCES_KEY, 'toolbar_left', x.to_i)
      ::Sketchup.write_default(PREFERENCES_KEY, 'toolbar_top', y.to_i)
    rescue StandardError
      nil
    end

    # Os mesmos comandos dos callbacks do toolbar.html.
    def glass_bar_action(id)
      case id.to_s
      when 'panel' then toolbar_action { activate }
      when 'capture' then toolbar_action { toolbar_capture }
      when 'generate' then toolbar_action { toolbar_generate }
      when 'scene' then toolbar_action { toolbar_add_scene }
      when 'edit' then toolbar_action { toolbar_edit }
      when 'orientation' then toolbar_action { flip_toolbar_orientation }
      end
    end

    def show_glass_toolbar
      return if GlassBar.available? && show_native_glass_bar

      if glass_toolbar_open?
        @toolbar_dialog.bring_to_front if @toolbar_dialog.respond_to?(:bring_to_front)
        return
      end

      # Janela morta com o objeto ainda vivo: fecha antes, senão sobra uma
      # instância órfã sem ninguém pra fechar.
      if @toolbar_dialog
        begin
          @toolbar_dialog.close
        rescue StandardError
          nil
        end
        @toolbar_dialog = nil
      end

      size = TOOLBAR_DEFAULT_SIZE[toolbar_orientation]
      dialog = ::UI::HtmlDialog.new(
        :dialog_title => 'SpaceNode',
        :preferences_key => "#{PREFERENCES_KEY}.toolbar",
        :scrollable => false,
        :resizable => false,
        # UTILITY é a moldura mais fina que o Qt oferece — o mais perto de
        # "sem moldura" que a plataforma permite.
        :style => ::UI::HtmlDialog::STYLE_UTILITY,
        :width => size[0],
        :height => size[1]
      )
      attach_toolbar_callbacks(dialog)
      dialog.set_file(File.join(__dir__, 'toolbar.html'))
      dialog.set_on_closed do
        if @toolbar_dialog.equal?(dialog)
          remember_toolbar_position
          # Fechar pode ser escolha do usuário OU o SketchUp encerrando, e o
          # set_on_closed dispara igual nos dois. O onQuit NÃO resolve: ele
          # chega depois do diálogo fechar (medido — a preferência ia pra
          # false no encerramento mesmo com a guarda). O que separa os casos
          # é o timer: durante o encerramento ele nunca roda, então a
          # preferência fica como estava e a barra volta na sessão seguinte.
          ::UI.start_timer(0.15, false) do
            remember_toolbar_visible(false) unless @quitting
          end
          @toolbar_dialog = nil
        end
      end
      @toolbar_dialog = dialog
      dialog.show
      restore_toolbar_position
      remember_toolbar_visible(true)
      # O HWND só nasce no show, e o Qt ainda pode estar montando a janela.
      ::UI.start_timer(0.2, false) { apply_window_chrome(@frame_theme) }
    end

    def close_glass_toolbar
      if GlassBar.visible?
        pos = GlassBar.position
        remember_glass_bar_position(pos[0], pos[1]) if pos
        GlassBar.hide
      end
      remember_toolbar_position
      remember_toolbar_visible(false)
      @toolbar_dialog.close if @toolbar_dialog
      @toolbar_dialog = nil
    rescue StandardError
      @toolbar_dialog = nil
    end

    def restore_toolbar_position
      return unless @toolbar_dialog.respond_to?(:set_position)

      left = ::Sketchup.read_default(PREFERENCES_KEY, 'toolbar_left', nil)
      top = ::Sketchup.read_default(PREFERENCES_KEY, 'toolbar_top', nil)
      size = TOOLBAR_DEFAULT_SIZE[toolbar_orientation]
      spot = left && top ? onscreen_toolbar_spot(left.to_i, top.to_i, size[0], size[1]) : nil
      if spot
        @toolbar_dialog.set_position(spot[0], spot[1])
      elsif @toolbar_dialog.respond_to?(:center)
        # Monitor desligado, resolução menor, notebook sem a dock: a posição
        # guardada some da tela e a barra ficaria inalcançável.
        @toolbar_dialog.center
      end
    rescue StandardError
      nil
    end

    # Quanto da janela precisa sobrar na tela pra ela continuar pegável: uma
    # faixa de barra de título é o que basta pra arrastar de volta.
    TOOLBAR_MIN_ONSCREEN = [96, 44].freeze

    # Devolve a posição corrigida. Sem saber onde fica a tela (fora do
    # Windows), devolve a guardada como está — melhor honrar a escolha do
    # usuário do que centralizar por precaução.
    def onscreen_toolbar_spot(left, top, width, height)
      bounds = Win32Chrome.virtual_screen
      return [left, top] if bounds.nil?

      bx, by, bw, bh = bounds
      keep_x = [TOOLBAR_MIN_ONSCREEN[0], width].min
      keep_y = [TOOLBAR_MIN_ONSCREEN[1], height].min
      x = left
      x = bx if x < bx
      x = bx + bw - keep_x if x > bx + bw - keep_x
      y = top
      y = by if y < by
      y = by + bh - keep_y if y > by + bh - keep_y
      [x, y]
    rescue StandardError
      nil
    end

    # Não existe evento de "janela movida": a posição é guardada a cada ação e
    # no fechamento, que cobre o uso real.
    def remember_toolbar_position
      return unless @toolbar_dialog && @toolbar_dialog.respond_to?(:get_position)

      pos = @toolbar_dialog.get_position
      return unless pos.is_a?(Array) && pos.length >= 2

      ::Sketchup.write_default(PREFERENCES_KEY, 'toolbar_left', pos[0].to_i)
      ::Sketchup.write_default(PREFERENCES_KEY, 'toolbar_top', pos[1].to_i)
    rescue StandardError
      nil
    end

    def attach_toolbar_callbacks(dialog)
      dialog.add_action_callback('tbReady') { |_ctx| emit_toolbar_state }
      dialog.add_action_callback('tbSize') do |_ctx, raw|
        begin
          data = parse_json(raw)
          w = data['width'].to_i
          h = data['height'].to_i
          # A página sabe a largura real da pílula; a janela encolhe até ela.
          # set_content_SIZE, não set_size: o segundo inclui a barra de título
          # do Qt e o conteúdo sairia cortado por baixo.
          if w > 40 && h > 40 && @toolbar_dialog
            if @toolbar_dialog.respond_to?(:set_content_size)
              @toolbar_dialog.set_content_size(w, h)
            else
              @toolbar_dialog.set_size(w, h)
            end
          end
        rescue StandardError
          nil
        end
      end
      dialog.add_action_callback('tbPanel') { |_ctx| toolbar_action { activate } }
      dialog.add_action_callback('tbCapture') { |_ctx| toolbar_action { toolbar_capture } }
      dialog.add_action_callback('tbGenerate') { |_ctx| toolbar_action { toolbar_generate } }
      dialog.add_action_callback('tbScene') { |_ctx| toolbar_action { toolbar_add_scene } }
      dialog.add_action_callback('tbEdit') { |_ctx| toolbar_action { toolbar_edit } }
      dialog.add_action_callback('tbOrientation') { |_ctx| toolbar_action { flip_toolbar_orientation } }
    end

    def toolbar_action(&block)
      remember_toolbar_position
      block.call
      emit_toolbar_state
    rescue StandardError => e
      ::UI.messagebox(e.message)
      emit_toolbar_state
    end

    def flip_toolbar_orientation
      novo = toolbar_orientation == 'horizontal' ? 'vertical' : 'horizontal'
      ::Sketchup.write_default(PREFERENCES_KEY, 'toolbar_orientation', novo)
      GlassBar.orientation = novo if GlassBar.visible?
      size = TOOLBAR_DEFAULT_SIZE[novo]
      if @toolbar_dialog
        if @toolbar_dialog.respond_to?(:set_content_size)
          @toolbar_dialog.set_content_size(size[0], size[1])
        else
          @toolbar_dialog.set_size(size[0], size[1])
        end
      end
      emit_toolbar_state
      # A página remede a pílula depois de trocar o eixo.
      toolbar_script('window.__spnToolbarReportSize && window.__spnToolbarReportSize();')
    end

    # Editar é a única ação que depende de já existir render: leva ao painel,
    # na aba Editar.
    def toolbar_edit
      with_panel { emit('openTab', { :tab => 'edit' }) }
    end

    def toolbar_script(script)
      dialog = @toolbar_dialog
      return unless dialog

      dialog.execute_script(script)
    rescue StandardError
      nil
    end

    def emit_toolbar_state
      return unless @toolbar_dialog || GlassBar.visible?

      disabled = []
      disabled << 'generate' unless authenticated?
      disabled << 'edit' unless @last_result || stored_result?
      busy = nil
      if @generating
        busy = @generation_context && @generation_context[:mode] == :edit ? 'edit' : 'generate'
      end
      if GlassBar.visible?
        GlassBar.update(:locale => locale, :panel_open => panel_open?, :disabled => disabled, :busy => busy)
      end
      return unless @toolbar_dialog

      payload = {
        :locale => locale,
        :orientation => toolbar_orientation,
        :panelOpen => panel_open?,
        :disabled => disabled,
        :busy => busy,
        :ambient => toolbar_ambient_url
      }
      toolbar_script("window.SpaceNodeToolbar && window.SpaceNodeToolbar.receive(#{JSON.generate(payload)});")
    end

    def stored_result?
      model = ::Sketchup.active_model
      raw = model && model.get_attribute('spacenode', 'last_result', nil)
      raw.is_a?(String) && !raw.empty?
    rescue StandardError
      false
    end

    # O vidro precisa de algo pra refratar: usa a prévia do último resultado.
    def toolbar_ambient_url
      url = @last_result && (@last_result[:previewUrl] || @last_result[:outputUrl])
      url.to_s =~ %r{\Ahttps?://} ? url.to_s : nil
    rescue StandardError
      nil
    end

    def toolbar_capture
      with_panel { handle_capture }
    end

    def toolbar_generate
      with_panel { emit('runGenerate') }
    end

    def toolbar_add_scene
      name = handle_add_scene
      ::Sketchup.status_text = format(t(:tb_scene_done), name) unless panel_open?
    rescue StandardError => e
      ::UI.messagebox(e.message)
    end

    def toolbar_mark_mirror
      handle_mark_mirror(JSON.generate({ 'kind' => 'mirror' }))
      ::Sketchup.status_text = t(:mirror_marked) unless panel_open?
    rescue StandardError => e
      ::UI.messagebox(e.message)
    end

    # PNG nas DUAS plataformas: o renderizador de SVG do SketchUp no Windows
    # exibe ícones feitos só de stroke (sem fill) em branco — o botão parecia
    # inexistente. Caminho absoluto, e o 48 cai pro 24 se faltar.
    def build_command(label, hint, icon, &block)
      command = ::UI::Command.new(label) { block.call }
      command.tooltip = label
      command.status_bar_text = hint
      base = File.join(__dir__, 'assets')
      small = File.join(base, "#{icon}-24.png")
      large = File.join(base, "#{icon}-48.png")
      if File.exist?(small)
        command.small_icon = small
        command.large_icon = File.exist?(large) ? large : small
      end
      command
    end

    # ── Registro de UI ───────────────────────────────────────────────────────

    unless file_loaded?(__FILE__)
      commands = [
        build_command(t(:tb_panel), t(:tb_panel_hint), 'spacenode') { SpaceNode::SketchUp.activate },
        build_command(t(:tb_capture), t(:tb_capture_hint), 'toolbar-capture') { SpaceNode::SketchUp.toolbar_capture },
        build_command(t(:tb_generate), t(:tb_generate_hint), 'toolbar-generate') { SpaceNode::SketchUp.toolbar_generate },
        build_command(t(:tb_scene), t(:tb_scene_hint), 'toolbar-scene') { SpaceNode::SketchUp.toolbar_add_scene },
        build_command(t(:tb_mirror), t(:tb_mirror_hint), 'toolbar-mirror') { SpaceNode::SketchUp.toolbar_mark_mirror }
      ]
      # Marcar espelho age sobre a seleção: cinza quando não há nada
      # selecionado (a proc roda a cada refresh de UI — só uma checagem).
      commands.last.set_validation_proc { SpaceNode::SketchUp.selection_empty? ? MF_GRAYED : MF_ENABLED }

      # A barra flutuante em vidro é OPCIONAL e mora no menu: a toolbar NATIVA
      # continua sendo a que encaixa e ancora, e quem quiser a flutuante liga.
      float_command = build_command(t(:tb_float), t(:tb_float_hint), 'spacenode') do
        SpaceNode::SketchUp.toggle_glass_toolbar
      end
      float_command.set_validation_proc do
        SpaceNode::SketchUp.glass_toolbar_open? ? MF_CHECKED : MF_UNCHECKED
      end

      menu = ::UI.menu('Extensions').add_submenu('SpaceNode')
      commands.each { |c| menu.add_item(c) }
      menu.add_separator
      menu.add_item(float_command)

      # A toolbar NATIVA virou porta de entrada, não paleta: um botão só, o N.
      # As ferramentas moram na barra flutuante, que é o acesso principal.
      # Manter as cinco aqui era repetir a barra de vidro numa fileira cinza
      # do Windows — e a fileira cinza é justamente o que não dá pra estilizar.
      open_command = build_command(t(:tb_open), t(:tb_open_hint), 'spacenode') do
        SpaceNode::SketchUp.open_glass_toolbar
      end

      toolbar = ::UI::Toolbar.new('SPACENODE')
      toolbar.add_item(open_command)
      # restore sozinho NÃO exibe no primeiro load (get_last_state
      # TB_NEVER_SHOWN) — só reposiciona se já foi mostrada antes. show força
      # a exibição na estreia; nas próximas sessões restore respeita a escolha
      # do usuário (se ele fechou a barra, fica fechada).
      begin
        never_shown = defined?(TB_NEVER_SHOWN) ? TB_NEVER_SHOWN : -1
        if toolbar.get_last_state == never_shown
          toolbar.show
        else
          toolbar.restore
        end
      rescue StandardError
        toolbar.restore
      end

      SpaceNode::SketchUp.ensure_app_observer
      # A barra flutuante volta como o usuário deixou. Timer porque no load o
      # SketchUp ainda está montando a UI e um HtmlDialog aberto agora nasce
      # atrás da janela principal.
      ::UI.start_timer(1.0, false) { SpaceNode::SketchUp.restore_glass_toolbar }

      file_loaded(__FILE__)
    end
  end
end
