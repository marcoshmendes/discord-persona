# Discord Persona MVP

MVP de persona social para Discord com:
- resposta por menção
- fala espontânea desde dia zero
- persona configurável em JSON
- persistência em `JSON/JSONL`
- comandos admin restritos

## Stack

- Node.js
- `discord.js`
- `dotenv`
- OpenRouter opcional

## Estrutura

```text
config/
  channels.json
  runtime.json
data/
  personas/
    steve.json
  memories.json
  channel-summaries.json
  state.json
  messages.jsonl
  agent-events.jsonl
src/
  ...
```

## Setup

1. Copiar `.env.example` para `.env`
2. Preencher:
   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `DISCORD_GUILD_ID`
   - `OPENROUTER_API_KEY` opcional
   - `OPENROUTER_DECISION_MODEL` opcional
   - `OPENROUTER_GENERATION_MODEL` opcional
3. Editar `config/channels.json`
4. Editar `data/personas/steve.json` se quiser ajustar tom/persona
5. Instalar dependências
6. Rodar bot

No Discord Developer Portal, habilitar também:
- `MESSAGE CONTENT INTENT`
- `SERVER MEMBERS INTENT` não é obrigatório para este MVP

## Comandos

```bash
npm install
npm start
```

## Deploy

Produção alvo:
- servidor Hetzner
- pasta isolada em `/home/marcos/discord-persona`
- processo gerenciado por `pm2`

Arquivos relevantes:
- [ecosystem.config.cjs](/Users/marcoshmendes/Documents/software/discord-persona/ecosystem.config.cjs)
- [scripts/deploy.sh](/Users/marcoshmendes/Documents/software/discord-persona/scripts/deploy.sh)
- [.github/workflows/deploy.yml](/Users/marcoshmendes/Documents/software/discord-persona/.github/workflows/deploy.yml)

Fluxo:
1. push em `main`
2. GitHub Actions conecta via SSH no servidor
3. servidor roda `git pull --ff-only`
4. servidor roda `npm ci --omit=dev`
5. servidor reinicia `discord-persona` via `pm2`

## Canais

`config/channels.json` controla:
- canais observados
- menções permitidas
- espontâneo ligado/desligado
- cooldown por canal

Substituir `REPLACE_WITH_DISCORD_CHANNEL_ID` por ID real do canal.

## Persona

Cada persona fica em `data/personas/*.json`.

Campos principais:
- `displayName`
- `enabled`
- `tone`
- `speaksAbout`
- `avoids`
- `cooldownMinutes`
- `weights`
- `systemPrompt`

## Comandos admin

- `/agent-status`
- `/agent-enable`
- `/agent-disable`
- `/agent-silence`
- `/agent-speak`

Restrição:
- dono do server
- admins
- IDs/cargos definidos em `config/runtime.json`

## Observação

Sem OpenRouter configurado, bot usa respostas fallback locais.
Isso serve para testar fluxo, não qualidade final de persona.
