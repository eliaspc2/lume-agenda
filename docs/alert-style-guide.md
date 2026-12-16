# Guia de estilo dos alertas

Este ficheiro e a regra editorial para criar e normalizar os alertas seguintes da Lume Agenda.

## Fonte das materias

- EFA usa `UFCD`.
- CET usa `UC`.
- As equivalencias entre codigo e designacao ficam em `data/courses/course-units.json`.
- Nao escrever materias manualmente se o codigo existir nesse ficheiro.

## Formato das aulas

- Usar sempre: `<CURSO> - <mensagem>`.
- Expandir o evento para: `<VCx> - <UFCD/UC> <codigo> - <designacao>`.
- Incluir hora local de Lisboa no formato `HH:MM`.
- Os horarios devem aparecer a negrito no WhatsApp: `*HH:MM*`, incluindo no resumo semanal.
- Todos os alertas de aulas devem indicar a duracao: `aula de 1 hora` ou `aula de 2 horas`, de acordo com `metadata.durationMinutes`. VCs sem duracao explicita usam 60 minutos.

## 1 dia antes

```text
EFA - Amanhã, 18/05/2026, há VC0 - UFCD 3933 - Administração de bases de dados para programadores às 13:00.
```

## 15 minutos antes

O alerta de 15 minutos inclui sempre o link Meet do curso, exceto eventos `AS`, que seguem a regra propria de prazo final.

```text
EFA - Daqui a 15 min: VC0 - UFCD 3933 - Administração de bases de dados para programadores às 13:00.
Link: https://meet.google.com/zww-omaj-ihr?pli=1
```

```text
CET - Daqui a 15 min: VC1 - UC 00245 - Desenvolver algoritmos às 20:00.
Link: https://meet.google.com/aep-ejqq-rbz
```

## 24 horas depois

- Este alerta existe apenas para aulas `VCx` em que `x` nao e `0`.
- Nao criar alerta +24h para `VC0`, `AS`, `PRA` ou outros eventos nao-VC.
- `PRA` e o nome da disciplina/evento e nunca leva alerta +24h.

```text
EFA - Já passaram 24h do final da aula VC2 - UFCD 10795 - Segurança no desenvolvimento de software. O teste já deveria estar feito.
```

## AS

Eventos `AS` sao prazos finais, nao aulas. A mensagem deve ser imperativa e clara.
Nao exigir link Meet em eventos `AS`.

```text
EFA - Acabou o prazo de AS - UFCD 10795 - Segurança no desenvolvimento de software. Tem de estar tudo feito HOJE.
```

## Formadores

As aulas incluem `com Nome`, sem parenteses, junto da designacao da UC/UFCD quando o nome
esta confirmado em `data/courses/course-units.json`, em
`courses.<curso>.trainersByUnit.<codigo>`. A mesma fonte e usada na agenda web,
resumos semanais e consultas. Nao atribuir formadores a eventos que nao sejam
VC/CV nem inventar nomes em falta. Preservar textos e estados ja enviados.
Separar a duracao com ` · aula de 1 hora` ou ` · aula de 2 horas`, sem parenteses.
