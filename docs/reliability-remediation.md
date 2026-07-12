# Robustez do Lume Agenda

Lista de problemas encontrados em 2026-07-12 e respetivo tratamento.

## Protecoes rapidas

- [x] Memoria de relacionamento desligada por defeito.
- [x] Limite de 12 MiB para pedidos JSON da interface local.

## Integridade de dados e mensagens

- [x] Serializar escritas JSON por ficheiro e usar nomes temporarios unicos.
- [x] Deduplicar mensagens WhatsApp por chat e `messageId` antes de qualquer efeito.
- [x] Processar mensagens de cada chat em ordem e capturar falhas de processamento.
- [x] Tornar alertas e respostas resistentes a reenvio apos falha entre envio e persistencia, reutilizando o mesmo identificador WhatsApp por chave de idempotencia.

## Dependencias e recuperacao operacional

- [x] Atualizar Baileys para `7.0.0-rc13` e confirmar que a auditoria fica limpa.
- [x] Recuperar o resumo semanal quando o Lume arranca depois da sexta-feira as 22:00.
- [x] Acrescentar testes de concorrencia, deduplicacao e recuperacao apos indisponibilidade.
