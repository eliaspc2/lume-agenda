# Imagens do Lume

Pasta canonica para imagens que o Lume pode anexar a alertas WhatsApp.

## Estrutura

- `alerts/`: imagens usadas em alertas agendados.
- `groups/`: imagens especificas de grupos/turmas.
- `tmp/`: imagens temporarias ou em preparacao.

## Como anexar a um evento

No evento do calendario, usar `metadata.imagePath` com caminho relativo ao repositorio:

```json
"metadata": {
  "imagePath": "data/media/images/alerts/exemplo.png"
}
```

Tambem e possivel usar uma imagem remota:

```json
"metadata": {
  "imageUrl": "https://example.com/imagem.png"
}
```

A mensagem do alerta e enviada como legenda da imagem.

Os ficheiros de imagem ficam ignorados por Git por defeito. Esta pasta e local e operacional.
