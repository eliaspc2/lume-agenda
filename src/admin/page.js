export function renderPage() {
  return `<!doctype html>
<html lang="pt">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Lume Agenda</title>
  <link rel="icon" href="/assets/favicon.ico" sizes="any">
  <link rel="icon" href="/assets/favicon.png" type="image/png">
  <link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
  <link rel="stylesheet" href="/assets/admin.css?v=2">
</head>
<body>
  <header>
    <div class="brand">
      <img src="/assets/favicon-64.png" alt="">
      <div>
        <h1>Lume Agenda</h1>
        <div class="row-muted">Painel local de estado, grupos, LLM e log WhatsApp</div>
      </div>
    </div>
    <div class="topline">
      <button id="waState" class="switch" type="button" aria-pressed="false">WhatsApp</button>
      <button id="llmState" class="switch" type="button" aria-pressed="false">LLM</button>
      <label class="model-control">Modelo <select id="llmModel" aria-label="Modelo do Lume"></select></label>
      <label class="model-control">Raciocínio <select id="llmReasoning" aria-label="Nível de raciocínio do Lume"></select></label>
      <button class="secondary" id="refreshModelsBtn" type="button" title="Verificar modelos disponíveis nesta conta" aria-label="Verificar modelos">↻</button>
      <span id="modelState" class="row-muted" role="status" aria-live="polite"></span>
      <button class="secondary" id="refreshBtn">Atualizar</button>
    </div>
  </header>
  <div id="systemAlert" class="system-alert" role="status" aria-live="polite" hidden></div>
  <nav class="page-nav" aria-label="Navegação principal">
    <button type="button" class="page-nav-button active" data-page="agenda" aria-current="page">Agenda</button>
    <button type="button" class="page-nav-button" data-page="groups">Grupos</button>
    <button type="button" class="page-nav-button" data-page="chat">Codex</button>
    <button type="button" class="page-nav-button" data-page="system">Sistema</button>
    <button type="button" class="page-nav-button" data-page="activity">Atividade</button>
  </nav>
  <section class="weekly-agenda view-pane active" data-view="agenda" aria-labelledby="weeklyAgendaTitle">
    <div class="weekly-agenda-heading">
      <div>
        <h2 id="weeklyAgendaTitle">Agenda da semana</h2>
        <p id="weeklyAgendaRange" class="row-muted"></p>
      </div>
      <div class="weekly-agenda-controls">
        <span id="weeklyAgendaCount" class="agenda-count"></span>
        <button id="agendaPrevBtn" class="secondary agenda-nav" type="button" aria-label="Semana anterior" title="Semana anterior">‹</button>
        <button id="agendaTodayBtn" class="secondary agenda-today" type="button">Hoje</button>
        <button id="agendaNextBtn" class="secondary agenda-nav" type="button" aria-label="Semana seguinte" title="Semana seguinte">›</button>
      </div>
    </div>
    <div id="weeklyAgenda" class="weekly-agenda-days" aria-live="polite"></div>
  </section>
  <main>
    <div class="stack">
      <section class="view-pane" data-view="system">
        <h2>Estado</h2>
        <div class="body"><dl class="kv" id="statusBox"></dl></div>
      </section>
      <section class="view-pane" data-view="system">
        <h2>WhatsApp</h2>
        <div class="body">
          <div id="whatsappBox"></div>
          <div class="actions">
            <button class="secondary" id="waReconnectBtn">Reiniciar ligação</button>
            <button id="waResetBtn">Configurar / trocar WhatsApp</button>
          </div>
          <div id="waSessionState" class="row-muted" style="margin-top:8px"></div>
        </div>
      </section>
      <section class="view-pane" data-view="system">
        <h2>Admin</h2>
        <div class="body">
          <div id="adminBox"></div>
          <textarea id="adminInput" style="margin-top:10px; min-height:72px" placeholder="+351... ou jid@lid, um por linha"></textarea>
          <div class="actions">
            <button class="secondary" id="saveAdminBtn">Guardar admin</button>
            <span id="adminState" class="row-muted"></span>
          </div>
        </div>
      </section>
    </div>
    <div class="stack">
      <section class="view-pane" data-view="groups">
        <h2>Grupos</h2>
        <div class="body table-wrap" style="padding:0"><table class="groups-table">
          <thead><tr><th>Nome usado nas mensagens</th><th>JID</th><th>Guardar</th><th>Autorizado</th><th>Ativo</th></tr></thead>
          <tbody id="groupsBody"></tbody>
        </table></div>
      </section>
      <section class="view-pane" data-view="chat">
        <h2>Falar com Codex</h2>
        <div class="body">
          <div id="chatThread" class="chat-thread">
            <div class="chat-empty">Linha direta com o Codex para configurar envios, calendários, grupos e comportamento do Lume.</div>
          </div>
          <div class="actions">
            <input id="fileInput" type="file" multiple>
          </div>
          <div id="fileList" class="row-muted"></div>
          <div class="chat-composer">
            <textarea id="chatInput" placeholder="Escreve aqui diretamente ao Codex..."></textarea>
            <button id="sendBtn">Enviar</button>
          </div>
          <div id="chatState" class="row-muted" style="margin-top:8px"></div>
        </div>
      </section>
      <section class="view-pane" data-view="activity">
        <h2>Log de atividade</h2>
        <div class="body" style="padding-bottom:0">
          <div class="actions" style="margin-top:0">
            <button class="secondary" id="logOrderBtn">Mais antigo em cima</button>
            <span class="row-muted">Agrupado por mensagem</span>
          </div>
        </div>
        <pre id="activityLog">A carregar...</pre>
      </section>
    </div>
  </main>
  <script src="/assets/admin.js?v=2" defer></script>
</body>
</html>`;
}
