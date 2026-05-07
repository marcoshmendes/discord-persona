# Decisões do MVP

Data: 2026-05-07

## Objetivo

Criar primeiro bot/persona para Discord com:
- resposta por menção
- fala espontânea desde dia zero
- personalidade configurável
- baixo risco de spam
- fácil edição sem banco de dados

## Decisões fechadas

### 1. MVP com 1 persona

Começar com uma persona só.

Razão:
- menos ruído
- ajuste fino mais fácil
- mais controle social no server

### 2. Fala espontânea desde o início

O bot já nasce com comportamento espontâneo.

Mas com limites fortes:
- canais específicos
- cooldown por canal
- cooldown por persona
- limite diário de falas espontâneas
- desligamento rápido por comando admin

### 3. Persistência em JSON e JSONL

Não usar banco no MVP inicial.

Formato:
- `JSON` para configuração e estado pequeno
- `JSONL` para histórico de mensagens e eventos

Razão:
- mais simples
- mais rápido para validar
- fácil editar e inspecionar
- suficiente para 1 server, 1 processo, 1 persona

### 4. Persona Engine em JSON editável

Cada persona fica em arquivo JSON próprio, fácil de editar.

Esse arquivo define:
- nome
- descrição
- tom
- assuntos preferidos
- assuntos evitados
- limites de tamanho
- cooldown
- pesos de comportamento
- prompt/base instructions

### 5. Worker com intervalo aleatório

Não usar cron fixo para fala espontânea.

Usar loop com intervalo semi-aleatório e contextual.

Janela inicial:
- entre 20 e 60 minutos

O worker:
1. escolhe canais permitidos
2. lê contexto recente
3. calcula atividade
4. detecta tópico dominante
5. verifica persona candidata
6. roda Decision Engine
7. gera resposta se aprovado
8. publica
9. registra evento

### 6. Fluxo de mensagens mantido

Fluxo aceito para cada mensagem recebida:

1. Ignorar mensagens de outros bots.
2. Salvar mensagem.
3. Verificar menção à persona.
4. Se houve menção, tentar resposta direta.
5. Se não houve menção, alimentar contexto.
6. Worker periódico analisa conversas recentes para fala espontânea.

### 7. Fluxo de resposta direta mantido

Quando alguém mencionar persona:

```text
User message
  ↓
Load last N messages from channel
  ↓
Load persona config
  ↓
Load relevant memories
  ↓
Generate answer
  ↓
Save agent response
  ↓
Send to Discord
```

### 8. Decision Engine mantido

`Decision Engine` continua como peça central.

Responsabilidade:
- decidir se persona deve falar
- escolher modo de fala
- justificar decisão

Saída esperada:

```json
{
  "shouldSpeak": true,
  "mode": "reflection",
  "confidence": 0.82,
  "reason": "Contexto combina com persona e cooldown permite fala."
}
```

### 9. Pesos de comportamento mantidos

Distribuição original será mantida como base do comportamento espontâneo:

- 70% silêncio
- 20% comentário curto
- 8% reflexão/provocação
- 2% iniciar tópico novo

Implementação:
- isso funciona como **peso de seleção**
- não como regra cega
- menção direta não usa esse sorteio
- cooldown e contexto podem bloquear qualquer fala

### 10. Slash commands para administração

Usar slash commands desde começo.

Função:
- ligar/desligar persona
- silenciar bot
- ver status
- testar fala manual
- habilitar/desabilitar espontâneo

Permissão:
- não ficam abertos para todo mundo
- execução restrita a dono/admin/cargos permitidos
- checagem também no código

## Arquitetura do MVP

```text
Discord
  ↓
Message Listener
  ↓
Message Store (JSONL)
  ↓
Context Loader
  ↓
Decision Engine
  ↓
Persona Engine (JSON)
  ↓
LLM Client
  ↓
Response Formatter
  ↓
Discord Publisher
  ↓
Event Store / Memory Store
```

## Persistência proposta

Estrutura inicial:

```text
discord-persona/
  src/
  data/
    personas/
      steve.json
    messages.jsonl
    agent-events.jsonl
    channel-summaries.json
    memories.json
    state.json
  config/
    channels.json
    runtime.json
```

### `data/personas/steve.json`

Config editável da persona.

### `data/messages.jsonl`

Uma linha por mensagem capturada ou publicada.

Uso:
- reconstruir contexto recente
- saber o que aconteceu no canal
- evitar respostas repetidas

### `data/agent-events.jsonl`

Uma linha por decisão, bloqueio, tentativa ou fala publicada.

Uso:
- auditoria
- tuning de comportamento
- entender por que bot falou ou calou

### `data/channel-summaries.json`

Resumos curtos por canal para economizar tokens.

### `data/memories.json`

Memória simples e útil.

Blocos iniciais:
- `server_profile`
- `persona_notes`
- `channel_notes`

### `data/state.json`

Estado operacional pequeno:
- cooldowns
- último ciclo
- persona habilitada/desabilitada
- contadores diários

## Modos de resposta

Modos suportados no MVP:
- `direct_reply`
- `short_comment`
- `reflection`
- `new_topic`
- `silence`

Observação:
- `provocation` pode entrar já no MVP ou ser tratado como subtipo de `reflection`
- `news_comment` fica para fase posterior
- `debate` com outros bots fica desativado inicialmente

## Guardrails do dia zero

Config inicial recomendada:
- 1 canal de teste com espontâneo ligado
- 1 ou 2 canais no máximo com observação
- 1 fala espontânea por canal a cada 90 min
- no máximo 3 falas espontâneas por dia por canal
- se conversa humana estiver intensa, preferir silêncio
- se confiança estiver baixa, silêncio
- se contexto estiver fraco, silêncio

## O que fica fora do MVP agora

- MySQL
- Drizzle ORM
- múltiplas personas simultâneas
- dashboard
- notícias externas
- debate entre bots
- memória sofisticada

## Critério de sucesso do MVP

MVP está bom se:
- responde bem quando mencionado
- fala espontaneamente sem incomodar
- não parece script repetitivo
- dá para ajustar persona em JSON sem dor
- logs deixam claro por que falou ou calou

## Próxima etapa depois desta documentação

Implementar projeto com:
- `discord.js`
- persona JSON
- persistência `JSON/JSONL`
- resposta direta por menção
- worker espontâneo com intervalo aleatório
- Decision Engine
- slash commands administrativos restritos
