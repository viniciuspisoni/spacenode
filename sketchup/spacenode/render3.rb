# frozen_string_literal: true

# Renderizar 3.0 no plugin (2.0.0).
#
# Mesmo caminho do site (/app/renderizar-3): a vista sobe para a área
# render-source, POST /api/render3/read devolve o print normalizado + a
# leitura (tipo de projeto e superfícies trocáveis) e POST /api/render3 gera
# 1 ou 2 opções. O que só o plugin tem:
#
#   - as amostras de material saem do PRÓPRIO modelo: a textura do material
#     do SketchUp que o usuário liga a uma superfície lida vira a amostra
#     (sem recorte, sem foto de catálogo);
#   - os fatos medidos do modelo (lente, olho, pé-direito, espelhos, sol)
#     entram no prompt pelo mesmo bloco MODEL FACTS dos clássicos;
#   - uma contagem por raio dos materiais texturizados que aparecem na vista
#     (e em que orientação: piso, teto, parede) para o painel sugerir qual
#     textura vai em qual superfície.
#
# Regras (as mesmas do main.rb): HTTP só por Sketchup::Http (json_request /
# upload_direct), toda continuação confere generation_alive?, sintaxe de
# Ruby 2.5 (sem rescue inline em bloco do…end).

require 'digest'

module SpaceNode
  module SketchUp
    RENDER3_LIGHTS = %w[original dia entardecer noite].freeze
    RENDER3_FIXTURES = %w[preserve on off].freeze
    # Valores de renders.engine do 3.0 — a reconciliação só adota estes.
    RENDER3_DB_ENGINES = %w[mai27flash mai27 seedream55 nb21].freeze
    RENDER3_READ_TIMEOUT_SECONDS = 75   # /api/render3/read tem maxDuration=60
    RENDER3_PREPARED_TTL_SECONDS = 45 * 60
    # Cada opção tem 150 s no servidor (OPTION_TIMEOUT_MS): a reconciliação de
    # uma queda de rede espera o clique inteiro terminar antes de procurar.
    RENDER3_RECONCILE_WAIT_SECONDS = 170
    RENDER3_RAY_COLS = 24
    RENDER3_RAY_ROWS = 16

    RENDER3_STRINGS = {
      'pt' => {
        :reading => 'Lendo a vista…',
        :no_catalog => 'O Renderizar 3.0 não está disponível nesta conta. Reconecte para atualizar o catálogo.',
        :invalid_engine => 'Motor 3.0 inválido. Feche e reabra o painel para atualizar o catálogo.',
        :no_output => 'Não conseguimos gerar agora. Seus nodes foram devolvidos. Tente de novo.',
        :read_failed => 'Não foi possível preparar a vista. Tente de novo.',
        :read_stuck => 'A leitura da vista travou. Verifique a internet e tente de novo.',
        :lost => 'A conexão caiu durante a geração. Veja o Histórico antes de gerar de novo — os Nodes podem ter sido usados.'
      },
      'en' => {
        :reading => 'Reading the view…',
        :no_catalog => 'Render 3.0 is not available on this account. Reconnect to refresh the catalogue.',
        :invalid_engine => 'Invalid 3.0 engine. Close and reopen the panel to refresh the catalogue.',
        :no_output => 'We could not render right now. Your nodes were refunded. Try again.',
        :read_failed => 'Could not prepare the view. Try again.',
        :read_stuck => 'Reading the view got stuck. Check your connection and try again.',
        :lost => 'The connection dropped during the render. Check History before rendering again — Nodes may have been used.'
      }
    }.freeze

    def t3(key)
      table = RENDER3_STRINGS[locale] || RENDER3_STRINGS['pt']
      table[key] || RENDER3_STRINGS['pt'][key] || key.to_s
    end

    def attach_render3_callbacks(dialog)
      dialog.add_action_callback('render3Read') do |_ctx, raw|
        begin
          handle_render3_read(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
      dialog.add_action_callback('render3Option') do |_ctx, raw|
        begin
          handle_render3_option(raw)
        rescue StandardError => e
          emit_error(e.message)
        end
      end
    end

    # ── Catálogo ─────────────────────────────────────────────────────────────

    # Bloco render3 do catálogo (v11). Só vem para quem passa no
    # canUseRender3 do servidor; sem ele o painel fica no clássico.
    def render3_catalog
      catalog = cached_catalog
      block = catalog.is_a?(Hash) ? catalog['render3'] : nil
      return nil unless block.is_a?(Hash) && block['engines'].is_a?(Array) && !block['engines'].empty?

      block
    end

    def render3_engine(block, id)
      return nil unless block

      Array(block['engines']).find { |e| e.is_a?(Hash) && e['id'].to_s == id.to_s }
    end

    def render3_payload?(payload)
      payload.is_a?(Hash) && payload['mode'].to_s == '3'
    end

    # ── Ler a vista (grátis) ─────────────────────────────────────────────────
    #
    # Captura + upload + leitura, sem gerar: o painel recebe as superfícies e
    # os materiais visíveis para o usuário ligar texturas do modelo a elas. O
    # print preparado fica guardado: se o clique seguinte em Gerar capturar
    # exatamente os mesmos bytes, ele é reaproveitado (sem 2º upload/leitura).

    def handle_render3_read(raw)
      payload = parse_json(raw)
      unless authenticated?
        emit_error(t(:connect_first), true, true)
        return
      end
      if @generating
        emit_error(t(:busy))
        return
      end
      raise t3(:no_catalog) unless render3_catalog

      ensure_fresh_session(true) { run_render3_read(payload) }
    end

    def run_render3_read(payload)
      if @generating
        emit_error(t(:busy))
        return
      end

      @generating = true
      @generation_epoch = (@generation_epoch || 0) + 1
      @generation_context = { :mode => :render3_read }
      @generation_started_at = Time.now
      epoch = @generation_epoch
      prepare_render3_source(payload['photo'], epoch) do |prepared|
        next unless generation_alive?(epoch)

        @generating = false
        @generation_context = nil
        emit('render3Reading', render3_reading_event(prepared))
      end
    rescue StandardError => e
      fail_generation(e.message)
    end

    def render3_reading_event(prepared)
      {
        :projectType => prepared[:project_type],
        :surfaces => prepared[:surfaces],
        :readingOk => prepared[:reading_ok] ? true : false,
        :materials => prepared[:materials] || [],
        :sceneName => current_scene_name,
        :camera => prepared[:camera]
      }
    end

    # Captura a vista e devolve (no bloco) o print preparado pelo servidor:
    # { :input_url, :project_type, :surfaces, :reading_ok, :facts, :camera,
    #   :report, :materials, :mime, :reused }.
    def prepare_render3_source(photo, epoch, &done)
      emit('status', { :stage => 'capture', :message => t(:capturing) })
      capture = capture_viewport('2k', :photo => photo_settings_from(photo))
      @last_capture_path = capture[:path]
      emit('capture', capture_event_payload(capture[:path]).merge(:photo => capture[:photo_report]))

      local = {
        :facts => capture[:facts],
        :camera => @last_capture_camera,
        :report => capture[:photo_report] || {},
        :mime => @last_capture_mime || 'image/png',
        :materials => render3_visible_materials
      }
      digest = file_digest(capture[:path])
      reuse = render3_prepared_for(digest)
      if reuse
        delete_quiet(capture[:path])
        done.call(reuse.merge(local).merge(:reused => true))
        return
      end

      emit('status', { :stage => 'upload', :message => t(:sending) })
      upload_direct(capture[:path], local[:mime], 'render-source', false, epoch) do |source_key, _url|
        delete_quiet(capture[:path])
        read_render3_source(source_key, epoch) do |read|
          @render3_prepared = read.merge(:digest => digest, :at => Time.now.to_i, :account => render3_account)
          done.call(read.merge(local).merge(:reused => false))
        end
      end
    end

    def read_render3_source(source_key, epoch, &done)
      emit('status', { :stage => 'read', :message => t3(:reading) })
      settled = { :done => false }
      on_fail = proc do |error|
        if generation_alive?(epoch) && !settled[:done]
          settled[:done] = true
          status = error.respond_to?(:status) ? error.status : nil
          message = status.nil? || status.to_i.zero? ? t3(:read_failed) : error.message
          fail_generation(message, status == 401, status)
        end
      end
      ::UI.start_timer(RENDER3_READ_TIMEOUT_SECONDS, false) do
        on_fail.call(ApiError.new(t3(:read_stuck), 0)) if generation_alive?(epoch) && !settled[:done]
      end
      json_request(:post, '/api/render3/read', { :sourceKey => source_key }, on_fail) do |data|
        next unless generation_alive?(epoch) && !settled[:done]

        settled[:done] = true
        begin
          read = parse_render3_read(data)
          if read
            done.call(read)
          else
            fail_generation(t3(:read_failed))
          end
        rescue StandardError => e
          fail_generation(e.message)
        end
      end
    end

    # Nunca confia no formato: só o que o painel e o /api/render3 usam.
    def parse_render3_read(data)
      return nil unless data.is_a?(Hash)

      input_url = data['inputUrl'].to_s
      return nil unless input_url =~ %r{\Ahttps?://}

      reading = data['reading'].is_a?(Hash) ? data['reading'] : {}
      surfaces = Array(reading['surfaces']).select { |s| s.is_a?(Hash) }.map do |s|
        {
          :nome => s['nome'].to_s[0, 40],
          :material => s['material'].to_s[0, 60],
          :surface => s['surface'].to_s[0, 60],
          :where => s['where'].to_s[0, 160]
        }
      end
      surfaces = surfaces.reject { |s| s[:nome].empty? || s[:surface].empty? }.first(8)
      {
        :input_url => input_url,
        :project_type => reading['projectType'] == 'exterior' ? 'exterior' : 'interior',
        :surfaces => surfaces,
        :reading_ok => data['readingOk'] == true
      }
    end

    def render3_prepared_for(digest)
      prev = @render3_prepared
      return nil unless prev && digest && prev[:digest] == digest
      return nil if Time.now.to_i - prev[:at].to_i > RENDER3_PREPARED_TTL_SECONDS
      # O print pertence a uma conta: trocar de conta exige subir de novo.
      return nil unless prev[:account] == render3_account

      prev.reject { |k, _| [:digest, :at, :account].include?(k) }
    end

    def render3_account
      [api_base_url.to_s, ::Sketchup.read_default(PREFERENCES_KEY, 'user_email', '').to_s].join('|')
    rescue StandardError
      ''
    end

    def file_digest(path)
      return nil unless path && File.exist?(path)

      Digest::SHA256.file(path).hexdigest
    rescue StandardError
      nil
    end

    # ── Materiais visíveis (raio por célula da vista) ───────────────────────
    #
    # Uma grade de raios da câmera viva: para cada face atingida, o material
    # do lado que olha para a câmera (ou o herdado do grupo/componente) e a
    # orientação dela no mundo — 'up' (piso, bancada), 'down' (teto) ou
    # 'side' (parede, fachada, marcenaria). Só materiais com textura entram:
    # cor chapada não é amostra. Falha em qualquer ponto = lista vazia (o
    # painel segue sem sugestão; nada é bloqueado).
    def render3_visible_materials
      model = ::Sketchup.active_model
      return [] unless model && model.respond_to?(:raytest)

      view = model.active_view
      return [] unless view.respond_to?(:pickray)

      w = view.vpwidth.to_f
      h = view.vpheight.to_f
      return [] unless w > 0 && h > 0

      stats = {}
      RENDER3_RAY_ROWS.times do |j|
        RENDER3_RAY_COLS.times do |i|
          x = (i + 0.5) * w / RENDER3_RAY_COLS
          y = (j + 0.5) * h / RENDER3_RAY_ROWS
          hit = render3_ray_hit(model, view, x, y)
          next unless hit

          rec = stats[hit[:name]] ||= { :material => hit[:material], 'up' => 0, 'down' => 0, 'side' => 0, :n => 0, :x => 0.0, :y => 0.0 }
          rec[hit[:orient]] += 1
          rec[:n] += 1
          rec[:x] += x / w
          rec[:y] += y / h
        end
      end
      render3_material_stats(stats, RENDER3_RAY_ROWS * RENDER3_RAY_COLS)
    rescue StandardError
      []
    end

    def render3_ray_hit(model, view, x, y)
      ray = view.pickray(x, y)
      hit = model.raytest(ray, true)
      return nil unless hit && hit[1].is_a?(Array)

      path = hit[1]
      face = path.last
      return nil unless face.is_a?(::Sketchup::Face)

      tr = ::Geom::Transformation.new
      path[0...-1].each { |e| tr *= e.transformation if e.respond_to?(:transformation) }
      normal = face.normal.transform(tr)
      normal.normalize!
      front = normal.dot(ray[1]) < 0
      material = front ? face.material : face.back_material
      if material.nil?
        path[0...-1].reverse_each do |e|
          material = e.material if e.respond_to?(:material)
          break if material
        end
      end
      return nil unless material && material.texture

      z = front ? normal.z : -normal.z
      orient = z > 0.7 ? 'up' : (z < -0.7 ? 'down' : 'side')
      { :name => material.name.to_s, :material => material, :orient => orient }
    rescue StandardError
      nil
    end

    # Pura (testável): estatística → lista para o painel, do mais visto ao
    # menos. cx/cy = centro médio das células (0–1) — o painel usa pra
    # desempatar ("piso" fica embaixo).
    def render3_material_stats(stats, total)
      list = stats.map do |name, r|
        material = r[:material]
        display = ''
        begin
          display = material.display_name.to_s if material.respond_to?(:display_name)
        rescue StandardError
          display = ''
        end
        display = name if display.empty?
        ext = nil
        begin
          ext, _mime = texture_export_format(material) if material
        rescue StandardError
          ext = nil
        end
        n = r[:n].to_i
        entry = {
          :name => name, :displayName => display,
          :share => total > 0 ? (n.to_f / total).round(3) : 0.0,
          :up => r['up'].to_i, :down => r['down'].to_i, :side => r['side'].to_i,
          :cx => n > 0 ? (r[:x] / n).round(3) : 0.5,
          :cy => n > 0 ? (r[:y] / n).round(3) : 0.5
        }
        entry[:unsupported] = true unless ext
        entry
      end
      list.sort_by { |e| -e[:share] }.first(12)
    end

    # ── Geração ─────────────────────────────────────────────────────────────

    def execute_render3(payload, opts = {})
      epoch = @generation_epoch
      @generation_started_at = Time.now
      ctx = @generation_context
      block = render3_catalog
      raise t3(:no_catalog) unless block

      engine = render3_engine(block, payload['engine3'])
      raise t3(:invalid_engine) unless engine

      light = RENDER3_LIGHTS.include?(payload['light3'].to_s) ? payload['light3'].to_s : 'original'
      fixtures = RENDER3_FIXTURES.include?(payload['fixtures3'].to_s) ? payload['fixtures3'].to_s : 'preserve'
      limits = block['limits'].is_a?(Hash) ? block['limits'] : {}
      text_max = limits['sceneTextMax'].to_i > 0 ? limits['sceneTextMax'].to_i : 500
      max_samples = limits['maxSamples'].to_i > 0 ? limits['maxSamples'].to_i : 4
      scene_text = payload['sceneText'].to_s.gsub(/\s+/, ' ').strip[0, text_max]
      batch = ctx && ctx[:mode] == :batch
      ctx[:render3] = true if ctx

      prepare_render3_source(payload['photo'], epoch) do |prep|
        next unless generation_alive?(epoch)

        begin
          # Amostra sem par na leitura desta captura só segue com o que o
          # painel leu se a câmera ainda é a daquela leitura — numa vista
          # nova (ou no lote) o "onde" antigo apontaria pro lugar errado.
          read_camera = payload['readCamera']
          strict = batch || !read_camera.is_a?(Hash) || !prep[:camera] || camera_moved?(read_camera, prep[:camera])
          plan = render3_sample_plan(payload['samples3'], prep[:surfaces], strict, max_samples)
          upload_render3_samples(plan, epoch) do |samples, sample_report|
            next unless generation_alive?(epoch)

            begin
              body = {
                :inputUrl => prep[:input_url],
                :engine => engine['id'].to_s,
                :light => light,
                :fixtures => fixtures,
                :projectType => prep[:project_type],
                :samples => samples,
                :sceneText => scene_text,
                :client => { :kind => 'sketchup', :version => VERSION }
              }
              body[:modelFacts] = prep[:facts] if prep[:facts]
              report = prep[:report] || {}
              extras = {
                :engine => engine['id'].to_s,
                :engine_name => engine['name'].to_s,
                :options => engine['options'].to_i > 0 ? engine['options'].to_i : 1,
                :light => light,
                :fixtures => fixtures,
                :scene_text => scene_text,
                :input_url => prep[:input_url],
                :project_type => prep[:project_type],
                :camera => prep[:camera],
                :scene_name => opts[:scene_name] || current_scene_name,
                :photo => {
                  :aspect => report[:aspect],
                  :frameAspect => report[:frameAspect],
                  :level => report[:levelApplied] ? true : false
                },
                :conditioning => render3_conditioning(prep, sample_report, light),
                :fingerprint => model_fingerprint
              }
              request_render3(body, extras)
            rescue StandardError => e
              fail_generation(e.message)
            end
          end
        rescue StandardError => e
          fail_generation(e.message)
        end
      end
    rescue StandardError => e
      fail_generation(e.message)
    end

    # O que a geração NÃO conseguiu mandar vai pras notas do resultado (o
    # mesmo formato do clássico: o painel já sabe ler).
    def render3_conditioning(prep, sample_report, light)
      report = prep[:report] || {}
      facts = prep[:facts]
      shadows = facts.is_a?(Hash) && facts[:sun].is_a?(Hash) ? (facts[:sun][:shadowsVisible] ? true : false) : nil
      {
        :render3 => true,
        :edgeRequested => false,
        :levelRequested => report[:levelRequested] ? true : false,
        :levelApplied => report[:levelApplied] ? true : false,
        :levelReason => report[:levelReason],
        :tiltDeg => report[:tiltDeg],
        :mirrorsRequested => report[:mirrorsRequested].to_i,
        :mirrorsApplied => report[:mirrorsApplied].to_i,
        :mirrorReasons => report[:mirrorReasons] || [],
        :materialsRequested => sample_report[:requested].to_i,
        :materialsSent => sample_report[:sent].to_i,
        :skipped => sample_report[:skipped] || [],
        :sourceMime => prep[:mime],
        :readingOk => prep[:reading_ok] ? true : false,
        :reused => prep[:reused] ? true : false,
        # Sombras só importam com a luz Original (as outras trocam a luz).
        :shadowsOn => light == 'original' ? shadows : nil
      }
    end

    # Pura (testável). selection = [{ nome, surface, where, material }] do
    # painel; surfaces = leitura DESTA captura. Liga pelo nome da superfície
    # (sem caixa), depois pelo nome em inglês. Sem par: numa vista avulsa
    # segue com o que o painel leu (mesma vista, leitura anterior); no lote a
    # amostra é pulada — outra cena pode não ter "Parede do fundo".
    def render3_sample_plan(selection, surfaces, strict, max_samples = 4)
      plan = []
      skipped = []
      used = {}
      Array(selection).each do |item|
        next unless item.is_a?(Hash)

        material = item['material'].to_s
        nome = item['nome'].to_s
        next if material.empty? || nome.empty?

        match = Array(surfaces).find { |s| s[:nome].to_s.downcase == nome.downcase }
        en = item['surface'].to_s.downcase
        match ||= Array(surfaces).find { |s| !en.empty? && s[:surface].to_s.downcase == en }
        if match.nil? && !strict && !item['surface'].to_s.empty?
          match = { :nome => nome, :surface => item['surface'].to_s[0, 60], :where => item['where'].to_s[0, 160] }
        end
        if match.nil?
          skipped << { :name => material, :reason => 'no_surface', :surface => nome }
          next
        end
        next if used[match[:surface].to_s.downcase]

        if plan.length >= max_samples
          skipped << { :name => material, :reason => 'too_many', :surface => nome }
          next
        end
        used[match[:surface].to_s.downcase] = true
        plan << { :material => material, :nome => match[:nome], :surface => match[:surface], :where => match[:where].to_s }
      end
      { :items => plan, :skipped => skipped, :requested => plan.length + skipped.length }
    end

    # Exporta a textura de cada material e sobe para render-material. A URL
    # fica guardada pelo hash do arquivo: a mesma textura não sobe duas vezes
    # na sessão (lote de 10 cenas com o mesmo piso = 1 upload).
    def upload_render3_samples(plan, epoch, &done)
      report = { :requested => plan[:requested].to_i, :sent => 0, :skipped => plan[:skipped].dup }
      jobs = plan[:items].dup
      samples = []
      @render3_sample_urls ||= {}
      model = ::Sketchup.active_model
      step = nil
      step = proc do
        if jobs.empty?
          done.call(samples, report)
        else
          job = jobs.shift
          exported = export_material_texture(model, job[:material])
          if exported[:error]
            report[:skipped] << { :name => job[:material], :reason => exported[:error], :surface => job[:nome] }
            step.call
          else
            digest = file_digest(exported[:path])
            cached = digest && @render3_sample_urls[digest]
            if cached
              delete_quiet(exported[:path])
              samples << { :url => cached, :surface => job[:surface], :where => job[:where] }
              report[:sent] += 1
              step.call
            else
              emit('status', { :stage => 'upload', :message => t(:sending_materials) })
              upload_direct(exported[:path], exported[:mime] || 'image/png', 'render-material', true, epoch, :optional => true) do |_key, url|
                delete_quiet(exported[:path])
                if url && url =~ %r{\Ahttps?://}
                  @render3_sample_urls[digest] = url if digest
                  samples << { :url => url, :surface => job[:surface], :where => job[:where] }
                  report[:sent] += 1
                else
                  report[:skipped] << { :name => job[:material], :reason => 'upload_failed', :surface => job[:nome] }
                end
                step.call
              end
            end
          end
        end
      end
      step.call
    end

    def request_render3(body, extras)
      epoch = @generation_epoch
      ctx = @generation_context
      # Marca do 3.0 pra reconciliação (no lote, vale pra cena em voo: cada
      # cena reescreve antes do próprio POST).
      ctx[:render3_extras] = extras if ctx
      emit('status', { :stage => 'generate', :message => t(:generating) })
      request = json_request(:post, '/api/render3', body, generation_error_handler_for(epoch)) do |data|
        finish_render3(data, extras) if generation_alive?(epoch)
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

    # Pura (testável): resposta do /api/render3 → resultado do painel. A 1ª
    # opção é a vigente (outputUrl/renderId); o painel troca com
    # render3Option, e Baixar/Ampliar/Animar/Editar seguem a escolhida.
    def render3_result_from(data, extras)
      outputs = Array(data['outputs']).select { |o| o.is_a?(Hash) && o['url'].to_s =~ %r{\Ahttps?://} }
      return nil if outputs.empty?

      options = outputs.map do |o|
        { :outputUrl => o['url'].to_s, :renderId => o['renderId'], :variant => o['variant'] }
      end
      first = options.first
      result = {
        :outputUrl => first[:outputUrl],
        :previewUrl => nil,
        :originalUrl => extras[:input_url],
        :renderId => first[:renderId],
        :options => options,
        :optionIndex => 0,
        :failedOptions => data['failed'].to_i,
        :refunded => data['refunded'].to_i,
        :nodesCharged => data['nodesCharged'],
        :totalBalance => data['totalBalance'],
        :render3 => true,
        :engine => extras[:engine],
        :engineName => extras[:engine_name],
        :light => extras[:light],
        :fixtures => extras[:fixtures],
        :resolution => '2k'
      }
      result[:camera] = extras[:camera] if extras[:camera]
      result[:sceneName] = extras[:scene_name] if extras[:scene_name]
      result[:conditioning] = extras[:conditioning] if extras[:conditioning]
      result[:photo] = extras[:photo] if extras[:photo]
      result[:modelFingerprint] = extras[:fingerprint] if extras[:fingerprint]
      result
    end

    def finish_render3(data, extras)
      return unless @generating

      result = render3_result_from(data, extras || {})
      unless result
        fail_generation(t3(:no_output))
        return
      end
      deliver_result(result, data)
    end

    # Queda de rede depois do POST: o servidor segue gerando (e cobrando). Espera
    # o clique terminar e adota as linhas 3.0 criadas depois do início — no
    # máximo tantas quantas o motor gera por clique.
    def reconcile_lost_render3
      return unless @generating

      ctx = @generation_context
      extras = (ctx && ctx[:render3_extras]) || {}
      started_at = @generation_started_at || Time.now
      epoch = @generation_epoch
      known = []
      if @last_result
        Array(@last_result[:options] || @last_result['options']).each { |o| known << (o[:renderId] || o['renderId']).to_s }
        known << (@last_result[:renderId] || @last_result['renderId']).to_s
      end
      expected = extras[:options].to_i > 0 ? extras[:options].to_i : 1
      wait = RENDER3_RECONCILE_WAIT_SECONDS - (Time.now - started_at).to_i
      wait = 8 if wait < 8
      emit('status', { :stage => 'reconcile', :message => t(:reconciling) })

      ::UI.start_timer(wait, false) do
        on_fail = proc do |_e|
          fail_generation(t3(:lost)) if generation_alive?(epoch)
        end
        json_request(:get, '/api/renders/list', nil, on_fail) do |list|
          next unless generation_alive?(epoch)

          begin
            found = render3_adoptable(list, started_at, known).first(expected)
            if found.empty?
              fail_generation(t3(:lost))
            else
              data = {
                'outputs' => found.map { |r| { 'url' => r['output_url'], 'renderId' => r['id'], 'variant' => nil } },
                'nodesCharged' => found.map { |r| r['nodes_charged'].to_i }.sum,
                'failed' => expected - found.length
              }
              finish_render3(data, extras)
            end
          rescue StandardError => e
            fail_generation(e.message)
          end
        end
      end
    end

    # Pura (testável): linhas 3.0 deste clique, da mais antiga para a mais nova.
    def render3_adoptable(list, started_at, known)
      renders = list.is_a?(Hash) && list['renders'].is_a?(Array) ? list['renders'] : []
      found = renders.select do |r|
        begin
          r.is_a?(Hash) &&
            RENDER3_DB_ENGINES.include?(r['engine'].to_s) &&
            r['output_url'].to_s =~ %r{\Ahttps?://} &&
            !known.include?(r['id'].to_s) &&
            Time.parse(r['created_at'].to_s) >= started_at - 60
        rescue StandardError
          false
        end
      end
      found.reverse
    end

    # ── Escolha da opção ────────────────────────────────────────────────────
    #
    # O painel troca a opção vigente; o Ruby acompanha para o .skp guardar a
    # escolha (last_result e diário) — reabrir o arquivo volta na mesma.
    def handle_render3_option(raw)
      payload = parse_json(raw)
      id = payload['id'].to_s
      index = payload['index'].to_i
      return if id.empty?

      if @last_result && @last_result[:id].to_s == id
        chosen = render3_choose(@last_result, index)
        if chosen
          @last_result = chosen
          persist_last_result(@last_result)
        end
      end
      model = ::Sketchup.active_model
      return unless model

      entries = journal_entries(model)
      changed = false
      entries = entries.map do |e|
        if e['id'].to_s == id
          picked = render3_choose(e, index)
          if picked
            changed = true
            next JSON.parse(JSON.generate(picked))
          end
        end
        e
      end
      return unless changed

      save_journal(model, entries)
      emit_journal(model)
    end

    # Pura: devolve o resultado com a opção `index` vigente (ou nil).
    def render3_choose(result, index)
      options = result[:options] || result['options']
      return nil unless options.is_a?(Array) && index >= 0 && index < options.length

      opt = options[index]
      url = opt[:outputUrl] || opt['outputUrl']
      return nil unless url.to_s =~ %r{\Ahttps?://}

      sym = result.key?(:options)
      out = result.dup
      out[sym ? :outputUrl : 'outputUrl'] = url
      out[sym ? :renderId : 'renderId'] = opt[:renderId] || opt['renderId']
      out[sym ? :optionIndex : 'optionIndex'] = index
      out[sym ? :previewUrl : 'previewUrl'] = nil
      out
    end
  end
end
