# Modelos do Lume

O seletor usa apenas modelos confirmados por uma chamada real do Codex CLI
com a conta do servico. O catalogo generico, por si so, nao autoriza um modelo.

- Validacao local em `data/runtime/codex-model-access.json`, ignorada pelo Git.
- A validacao fica vinculada por hash ao auth e ao executavel do CLI; nao guarda tokens.
- Uma atualizacao do executavel invalida os resultados anteriores e exige nova verificacao.
- Nova conta exige nova validacao. Modelos configurados mas nao validados nao
  sao acrescentados automaticamente ao seletor.
- O servico verifica a validade do catalogo e atualiza-o a cada seis horas.
- O botao de verificar modelos permite atualizar imediatamente.
- A primeira chamada do CLI atualiza o catalogo da conta; as entradas descobertas
  so aparecem depois de responderem ao teste de disponibilidade.
- Falhas temporarias podem ocultar um modelo ate a proxima verificacao.
- A descoberta nao troca automaticamente o modelo escolhido pelo admin.

As verificacoes usam pedidos minimos sem historico, calendarios ou ferramentas.
Consomem uma pequena quantidade da quota da conta. O raciocinio e as restantes
restricoes das mensagens normais mantem-se configurados no Lume.
