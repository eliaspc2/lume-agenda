# Lume Agenda

App nova e pequena para gerir alertas WhatsApp por calendario.

Para agentes/LLMs que mexam neste repo, ler primeiro [AGENTS.md](AGENTS.md).

Objetivo:

- ligar ao WhatsApp via Baileys
- manter calendario por grupo em ficheiros JSON
- disparar alertas quando chega a hora
- responder ao admin em privado
- responder em grupos apenas quando `@lume`/`@lumehub` e tagado ou quando respondem a uma mensagem do bot
- permitir que Codex popule tudo por CLI e ficheiros

## Configuracao

Admin:

```text
config/admin-phone.txt
```

Exemplo:

```text
+351910000000
```

Settings:

```json
{
  "timeZone": "Europe/Lisbon",
  "tickIntervalMs": 60000,
  "whatsapp": {
    "enabled": true,
    "authDir": "data/runtime/whatsapp-auth"
  },
  "assistant": {
    "nameTags": ["@lume", "@lumehub"],
    "maxGroupEvents": 5
  }
}
```

## Uso por Codex/CLI

Ver estado:

```bash
npm run cli -- status
```

Adicionar grupo:

```bash
npm run cli -- group add --jid "120363xxx@g.us" --name "Turma A" --course EFA
```

Definir prompt do grupo:

```bash
npm run cli -- group prompt --jid "120363xxx@g.us" --file /caminho/prompt.md
```

Adicionar evento com alertas:

```bash
npm run cli -- event add --group "120363xxx@g.us" --title "Aula" --at "2026-05-20T09:00:00+01:00" --message "Lembrete da aula." --alerts "24h,15m"
```

Adicionar evento ao calendario principal do curso:

```bash
npm run cli -- event add --course EFA --title "Aula" --at "2026-05-20T09:00:00+01:00" --message "Lembrete da aula."
```

Regras-base ja configuradas:

- `EFA`: alerta no dia anterior as 20:00
- `CET`: alerta no proprio dia as 17:00
- `CET-CIBER` e `CET-DADOS`: calendarios independentes, ambos com alerta no proprio dia as 17:00

Ver calendarios principais:

```bash
npm run cli -- course list
```

Comparacao de tamanho com o LumeHub:

- ver [docs/size-comparison.md](docs/size-comparison.md)

Migração dos agendamentos do LumeHub:

- ver [docs/lumehub-migration.md](docs/lumehub-migration.md)

Executar um tick manual:

```bash
npm run cli -- tick
```

Arrancar runtime:

```bash
npm start
```

No primeiro arranque do WhatsApp, ler o QR no terminal.
