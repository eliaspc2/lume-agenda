# AGENTS.md

Guia operacional para qualquer agente/LLM que trabalhe neste repositório.

## Papel da app

`lume-agenda` é a app limpa do Lume para agenda e alertas WhatsApp. O objetivo é ser pequena, previsível e gerida por ficheiros.

A app deve:

- enviar alertas WhatsApp a partir de calendários JSON;
- responder ao admin em privado;
- responder em grupos autorizados apenas quando o Lume for chamado por tag/nome ou quando a mensagem for reply a uma mensagem do Lume;
- deixar pedidos de edição vindos de grupos dependentes de aprovação do admin;
- manter a LLM sem acesso ao filesystem quando `assistant.llm.sandbox` estiver em `read-only`;
- preferir respostas humanas, curtas e úteis, sem tom robótico.

## Fontes de verdade

Ler estes ficheiros antes de alterar comportamento:

- `README.md`
- `config/settings.json`
- `config/response-style.md`
- `docs/alert-style-guide.md`
- `docs/model.md`
- `data/courses/course-units.json`
- `data/groups/groups.json`

Calendários principais:

- `data/courses/EFA/calendar.json`
- `data/courses/CET-CIBER/calendar.json`
- `data/courses/CET-DADOS/calendar.json`

Calendários específicos de grupos:

- `data/groups/<group-jid>/calendar.json`

Cada grupo deve ter sempre um calendário próprio nesta localização, mesmo que também esteja associado a um calendário de curso como `EFA`, `CET-CIBER` ou outro CET futuro. Para o utilizador, o nome desse calendário é o nome do grupo. Exemplos:

- “calendário da família” -> grupo `Família GPC`;
- “calendário dos videojogos” -> grupo `Videojogos FMC 01`;
- “calendário do CET” pode referir o grupo `CET Cibersegurança`, o curso `CET-CIBER` ou um CET futuro; se houver ambiguidade operacional, confirmar antes de alterar.

Quando entrar um grupo novo:

1. criar/atualizar a entrada em `data/groups/groups.json`;
2. garantir que existe `data/groups/<group-jid>/calendar.json`;
3. usar o nome do grupo como nome legível do calendário;
4. não expor esta distinção técnica na UI principal se não for necessária ao utilizador.

Prompts de grupos:

- `data/groups/<group-jid>/prompt.md`

Imagens para anexos WhatsApp:

- `data/media/images/alerts/`
- `data/media/images/groups/`
- `data/media/images/tmp/`

## Regras de edição

- Não apagar nem alterar eventos já enviados sem pedido explícito.
- Não recriar calendários inteiros se uma alteração pontual resolve.
- Preservar `sentAt`, `whatsAppMessageId`, `status: "sent"` e histórico de alertas já enviados.
- Não commitar ficheiros runtime em `data/runtime/`.
- Não tocar no auth do WhatsApp salvo pedido explícito.
- Não publicar ou mudar visibilidade do repo sem confirmação clara do utilizador.
- Depois de uma alteração válida, correr testes, reiniciar o serviço se afetar runtime/calendários/config, fazer commit e push.

## Como adicionar eventos de curso

Preferir usar a CLI quando for suficiente:

```bash
npm run cli -- event add --course CET-CIBER --title "VC2 UC00606" --at "2026-06-02T20:00:00+01:00"
```

Para integrações em lote, é aceitável editar `data/courses/<CURSO>/calendar.json`, desde que:

- os eventos fiquem ordenados por `startsAt`;
- `startsAt` e `sendAt` sejam ISO em UTC;
- a hora local seja sempre Lisboa (`Europe/Lisbon`);
- `targetGroupJids` aponte para os grupos corretos quando necessário;
- `metadata.weekId` use semana ISO, segunda-feira a domingo;
- os textos dos alertas venham de `src/calendar/alert-text.js` ou sigam exatamente `docs/alert-style-guide.md`.

## Políticas de alertas

### EFA

- Aulas normais: alerta no dia anterior às 20:00.
- Todas as aulas normais: alerta 15 minutos antes com link Meet do EFA.
- Alerta 24h depois apenas para `VCx` em que `x > 0`.
- `VC0`, `PRA` e `AS` não levam alerta 24h depois.
- `AS` é prazo final, não aula: usar mensagem de prazo no próprio dia.

### CET / CET-CIBER

- Aulas normais: alerta no próprio dia às 17:00.
- Todas as aulas normais: alerta 15 minutos antes com link Meet do CET.
- Alerta 24h depois apenas para `VCx` em que `x > 0`.
- `VC0` não leva alerta 24h depois.

### Links Meet

Links padrão ficam em `data/courses/course-units.json`:

- EFA: `courses.EFA.meetUrl`
- CET-CIBER: `courses.CET-CIBER.meetUrl`
- CET-DADOS: `courses.CET-DADOS.meetUrl` (pode ficar vazio até o admin fornecer o link da turma)

Se uma aula tiver link próprio, usar:

```json
"metadata": {
  "meetUrl": "https://meet.google.com/..."
}
```

O link próprio do evento tem prioridade sobre o link do curso.

## Imagens em alertas WhatsApp

A pasta canónica para imagens anexáveis é:

```text
data/media/images/
```

Organização esperada:

- `data/media/images/alerts/`: imagens finais usadas por alertas agendados;
- `data/media/images/groups/`: imagens específicas de um grupo/turma;
- `data/media/images/tmp/`: imagens temporárias, rascunhos ou material ainda não validado.

Os ficheiros de imagem (`.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, `.avif`) ficam ignorados por Git por defeito. Não commitar imagens reais sem pedido explícito. Manter apenas estrutura, README e metadados seguros.

Para anexar imagem local a um evento, colocar o ficheiro numa destas pastas e referenciar em `metadata.imagePath` com caminho relativo ao repo:

```json
"metadata": {
  "imagePath": "data/media/images/alerts/nome-da-imagem.png"
}
```

Também é possível usar imagem remota:

```json
"metadata": {
  "imageUrl": "https://example.com/imagem.png"
}
```

Regras:

- a mensagem do alerta é enviada como legenda da imagem;
- preferir `imagePath` para material controlado pelo Lume;
- usar nomes de ficheiro simples, em minúsculas, sem espaços, com data ou contexto quando fizer sentido;
- verificar se a imagem pertence ao grupo/curso correto antes de anexar;
- não reutilizar imagens de um grupo noutro sem confirmação;
- não guardar imagens sensíveis, pessoais ou confidenciais nesta pasta sem pedido claro do admin;
- se a imagem for temporária, deixar em `tmp/` e só mover para `alerts/` quando estiver pronta para envio.

## Equivalências de UC/UFCD

As designações ficam em `data/courses/course-units.json`.

- EFA usa `UFCD`.
- CET usa `UC`.
- Não escrever designações manualmente se o código já existir.
- Se um código novo aparecer num cronograma, adicionar a equivalência antes de gerar os textos dos alertas.

## Comportamento no WhatsApp

O estilo base está em `config/response-style.md`.

Regras essenciais:

- responder em português de Portugal;
- ser quente, organizado e direto;
- em agendas, pensar pelo utilizador: destacar próxima aula, agrupar dias/semanas e mencionar quando há duas aulas no mesmo dia;
- semanas são sempre de segunda-feira a domingo;
- em grupos, só responder se houver tag/nome do Lume ou reply a uma mensagem do Lume;
- tags são case-insensitive e aceitam `@lume`, `lume`, `@lumehub`, `lumehub`;
- em privado, responder apenas ao admin configurado;
- não expor dados de outros grupos;
- não dizer “LLM”, “runtime”, “CLI”, “neste contexto” ou “o Codex tem de confirmar” em respostas normais do WhatsApp.

## Contexto da LLM

Quando `assistant.llm.enabled` estiver ativo:

- admin recebe instruções e calendários necessários para gestão;
- grupos recebem apenas prompt/configuração/histórico/calendário pertinentes ao próprio grupo/curso;
- histórico é só daquele chat: todas as mensagens das últimas 24h, recebidas e enviadas; apenas se não houver nenhuma nesse período, usar as últimas 50 (ou as disponíveis se houver menos);
- indicar explicitamente a data/hora atual e a data/hora de cada mensagem em Europe/Lisbon; expressoes relativas do historico referem-se a data da propria mensagem, nao ao dia atual;
- a LLM deve correr em modo cego ao filesystem, salvo pedido explícito em contrário;
- respostas vazias, meta-respostas estranhas ou agenda genérica incoerente devem fazer retry e depois fallback.

Fallback quando a LLM falha:

```text
A Lume não conseguiu gerar uma resposta completa agora. Os próximos eventos são:
...
```

Incluir link de videochamada quando o fallback listar aulas com alerta/Meet.

## Pedidos de edição vindos de grupos

Grupos não editam ficheiros diretamente.

Fluxo esperado:

1. Utilizador do grupo pede uma alteração.
2. Lume cria pedido pendente.
3. Lume envia pedido privado ao admin.
4. Admin aprova por WhatsApp.
5. Só depois a alteração é aplicada.
6. O grupo é avisado do resultado.

Nunca permitir que um grupo escreva diretamente em `data/`, `config/`, `src/` ou outros ficheiros do repo sem aprovação do admin.

## Logs e diagnóstico

O log operacional fica em:

- `data/runtime/activity.log`

O log deve permitir perceber:

- mensagem recebida;
- chat e participante;
- decisão (`admin_private`, `group_requires_tag_or_reply`, `private_not_admin`, etc.);
- presença `composing`/`paused`;
- pedido e resposta da LLM;
- fallback usado;
- mensagem enviada.

`data/runtime/` é runtime local e não deve ser versionado.

## Relationship memory

Existe flag em:

```json
"assistant": {
  "relationshipMemory": {
    "enabled": false
  }
}
```

Estado desejado por defeito: `false`.

Se for ativado por pedido explícito:

- guardar apenas notas práticas, não sensíveis;
- separar por `participantJid`;
- não inferir traços psicológicos, saúde, política, religião, vida íntima ou dados sensíveis;
- não usar manipulação emocional;
- não soar cringe;
- não expor notas privadas no grupo.

## Validação obrigatória

Antes de terminar alterações:

```bash
npm test
```

Se a alteração afetar calendário, alertas, WhatsApp, prompts, config ou runtime:

```bash
systemctl --user restart lume-agenda.service
systemctl --user is-active lume-agenda.service
```

Confirmar que o serviço fica `active`.

## Git

Fluxo normal:

```bash
git status --short --branch
npm test
git add <ficheiros>
git commit -m "<mensagem curta>"
git push
```

Não incluir:

- `data/runtime/*`
- credenciais;
- auth do WhatsApp;
- logs locais;
- backups ou dumps grandes.

O remote esperado é privado em:

```text
https://github.com/eliaspc2/lume-agenda.git
```

Se o remote ou visibilidade não baterem certo, parar e avisar o utilizador.

Neste PC, `lume-calendar-sync.timer` verifica a agenda diariamente às 22:00
(hora de Lisboa). O serviço envia apenas os ficheiros `calendar.json` dos cursos e
grupos, incluindo atualizações de estado e limpeza automática. Não envia
configuração, lista de grupos, sessões nem logs. Se houver alterações
preparadas no Git, outra operação Git, commits locais alheios à agenda ou
divergência de `main`, para sem forçar o envio. Para consultar o resultado:
`journalctl --user -u lume-calendar-sync.service -n 30`.
