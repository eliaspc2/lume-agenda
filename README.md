# Lume Agenda

App nova e pequena para gerir alertas WhatsApp por calendario.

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
npm run cli -- group add --jid "120363xxx@g.us" --name "Turma A"
```

Definir prompt do grupo:

```bash
npm run cli -- group prompt --jid "120363xxx@g.us" --file /caminho/prompt.md
```

Adicionar evento com alertas:

```bash
npm run cli -- event add --group "120363xxx@g.us" --title "Aula" --at "2026-05-20T09:00:00+01:00" --message "Lembrete da aula." --alerts "24h,30m"
```

Executar um tick manual:

```bash
npm run cli -- tick
```

Arrancar runtime:

```bash
npm start
```

No primeiro arranque do WhatsApp, ler o QR no terminal.
