# Terminus MCP

Base inicial do MCP do projeto, separada do frontend e pronta para crescer em modulos.

## Estrutura

- `src/server.ts`: bootstrap do servidor MCP via stdio.
- `src/context.ts`: contexto compartilhado entre tools e servicos.
- `src/config.ts`: leitura de ambiente e configuracao base.
- `src/services/`: regras de negocio e adapters.
- `src/tools/`: registro modular das tools.

## Tools iniciais

- `terminus_server_capabilities`
- `terminus_project_inspect`
- `terminus_project_scaffold`
- `terminus_memory_read`
- `terminus_memory_write`
- `terminus_agents_list`
- `terminus_files_list`
- `terminus_file_read_text`
- `terminus_file_write_text`
- `terminus_runtime_capabilities`
- `terminus_graph_list_connected`
- `terminus_runtime_list_panels`
- `terminus_terminal_open`
- `terminus_terminal_read`
- `terminus_terminal_write`
- `terminus_panel_close`
- `terminus_browser_open`
- `terminus_browser_update`
- `terminus_browser_list`
- `terminus_browser_snapshot`
- `terminus_browser_get_element`
- `terminus_browser_click`
- `terminus_browser_type`
- `terminus_browser_select`
- `terminus_browser_hover`
- `terminus_browser_focus`
- `terminus_browser_evaluate`
- `terminus_browser_wait`
- `terminus_browser_navigate`
- `terminus_browser_get_url`
- `terminus_browser_get_title`
- `terminus_browser_reload`
- `terminus_browser_back`
- `terminus_browser_forward`
- `terminus_browser_screenshot`
- `terminus_browser_get_console`
- `terminus_missions_list`
- `terminus_mission_get`
- `terminus_mission_create`
- `terminus_mission_update`
- `terminus_mission_get_active`
- `terminus_mission_set_active`
- `terminus_mission_transition`
- `terminus_mission_task_create`
- `terminus_mission_task_update`
- `terminus_mission_submit_report`

## Uso

Build:

```bash
npm run mcp:build
```

Start:

```bash
npm run mcp:start
```

Launcher automatico para agentes:

```bash
npm run mcp:agent
```

Com projeto padrao:

```bash
set TERMINUS_PROJECT_PATH=C:\path\to\project
npm run mcp:start
```

## Extensao

1. Adicione ou ajuste um servico em `src/services`.
2. Registre um novo modulo em `src/tools`.
3. Inclua o modulo em `src/tools/index.ts`.

O runtime agora usa uma bridge local entre o Electron main process e o MCP server. Painéis de navegador (`chromium`) são automáticos via MCP: o agente conectado pode ler o estado da página (`terminus_browser_snapshot`), inspecionar elementos, clicar, digitar, selecionar, navegar, avaliar JavaScript, capturar screenshots (salvos em `.terminus/screenshots/`) e ler o console — tudo sobre o mesmo painel visível no canvas.

O MCP do Terminus e injetado em terminais configurados como orquestrador e como worker (Codex e OpenCode). Um worker recebe uma sessao scoped limitada aos nodes diretamente conectados a ele, sem as tools de missao; o orquestrador controla os nodes conectados e ainda possui as tools de missao. Workers de outros providers (Claude, Kimi, custom) continuam como agentes sem MCP, controlados pelo orquestrador via runtime de terminais. As tools de missao derivam o projeto da sessao do servidor e nao aceitam `projectPath` enviado pelo modelo.

No canvas, clique com o botao direito em um terminal e use `CONFIGURE AGENT`. O modo `WORKER` com Codex ou OpenCode recebe MCP scoped (somente os proprios nodes conectados, sem missao); outros providers iniciam sem MCP. O modo `ORCHESTRATOR` suporta Codex (via overrides efemeros `-c`) e OpenCode (via `OPENCODE_CONFIG_CONTENT`), sem alterar o `config.toml` global do usuario.

Cada sessao scoped (orquestrador ou worker) recebe um token em memoria, limitado ao projeto e ao node de origem. `terminus_graph_list_connected` retorna apenas os destinos de conexoes direcionadas que saem desse node; as tools de terminal e browser recusam qualquer outro painel. Nodes criados pelo MCP sao conectados automaticamente ao node que os criou.

O launcher `dist-mcp/launcher.js` faz duas coisas automaticamente:

- descobre o projeto atual subindo a arvore de pastas ate encontrar `.terminus/config.json`
- le `.terminus/runtime-bridge.json` para conectar no runtime do app sem precisar passar URL/token manualmente
