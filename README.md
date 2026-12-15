# Discord Persona MVP

MVP de persona social para Discord com:
- resposta por menção
- fala espontânea desde dia zero
- persona configurável em JSON
- dados em SQLite (`data/steve.db`)
- comandos admin restritos

## Stack

- Node.js >= 22.13 (usa o `node:sqlite` embutido, sem dependência nativa)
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
  steve.db          # SQLite: messages, events, participants, participant_traits, memory_notes, kv
src/
  storage/database.js      # schema e conexão
  storage/legacyImport.js  # importa os JSON/JSONL antigos uma vez
  ...
```

Na primeira vez que sobe com o banco, o bot importa `messages.jsonl`, `agent-events.jsonl`, `memories.json` e `state.json` para o SQLite e deixa os arquivos onde estão, como backup. Depois, lê uma vez todo o histórico do Discord (canais e threads que ele enxerga) e recalcula os números de cada pessoa. As duas importações ficam marcadas na tabela `kv` e não rodam de novo.

Para olhar os dados no servidor: `sqlite3 data/steve.db`.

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

## Comportamento atual

- Resumo diário "Steve Letter" com notícias de IA às 14h (`aiNews.dailyTime`, fuso `timezone`): abertura de 1 ou 2 linhas na voz do Steve, depois de 1 a 5 notícias em formato de newsletter, cada uma com o link embaixo, sem prévia. Não repete link nem história dos últimos 7 dias do mesmo canal.
- Responde só quando falam com ele: menção, resposta a mensagem dele ou "@Steve" no texto.
- Fala espontânea, enquete semanal, resposta sem ser chamado e reações estão desligadas em `config/channels.json` e `config/runtime.json`. O código continua lá.

## Memória das pessoas

`PeopleMemoryService` lê as mensagens novas a cada `peopleMemory.checkIntervalMinutes` e anota características de cada pessoa na tabela `participant_traits`. O prompt diz o que nunca guardar (saúde, religião, política, dinheiro, carreira delicada, contatos etc.).

`data/steve.db` fica só no servidor e está no `.gitignore`. O repositório é público: dado de pessoa nunca vai para o git.

## Comandos admin

- `/agent-status`
- `/agent-enable`
- `/agent-disable`
- `/agent-silence`
- `/agent-speak`
- `/agent-news`: publica o resumo de notícias agora (conta como o resumo do dia)
- `/agent-profile pessoa`: mostra o que o Steve sabe da pessoa
- `/agent-remember pessoa nota`: ensina um fato sobre a pessoa
- `/agent-forget pessoa`: apaga o que ele aprendeu sobre a pessoa
- `/people`: resumo de cada participante; só no canal `ownerChannelId` de `config/runtime.json`

Restrição:
- dono do server
- admins
- IDs/cargos definidos em `config/runtime.json`

## Observação

Sem OpenRouter configurado, bot usa respostas fallback locais.
Isso serve para testar fluxo, não qualidade final de persona.
