### HLD: Núcleo de entrega de mensagens em tempo real

Versão: 1.0
Data: 2026-08-11
Responsável: Patric Vinicios

---

### Objetivo técnico
Garantir que uma mensagem seja durável antes de existir para qualquer cliente, e que chegue a todas as conexões dos demais participantes sem polling, com a ordem decidida pelo servidor. O problema técnico é a distância entre "escrito" e "visto": sem transporte push, o cliente reconstrói ordem a partir de respostas independentes, não distingue mensagem perdida de mensagem lenta, e cada cliente gasta uma consulta por intervalo para descobrir que nada mudou. A decisão central deste desenho é a ordem das duas operações do envio: persistir e só então difundir, de modo que nenhum evento entregue nomeie uma linha que uma leitura de histórico não retorne.

Dependências com outros sistemas
- `Api.Messages` para validação do corpo e insert
- `Api.Conversations` para `participant?/2` e `participant_ids/1`
- `Phoenix.PubSub` nomeado `Api.PubSub`, local ao nó
- `ApiWeb.Presence` para estado de conexão relayado ao canal
- `ApiWeb.RateLimiter` para o teto de envio por usuário
- PostgreSQL 16 como fonte de verdade do histórico

---

### Arquitetura geral
Monolito Elixir/OTP em nó único, com quatro camadas atravessadas por um envio: transporte (`ApiWeb.UserSocket`), canal (`ApiWeb.ConversationChannel` e `ApiWeb.UserChannel`), contexto de domínio (`Api.Messages`, `Api.Conversations`) e persistência (Ecto sobre PostgreSQL). O socket resolve o JWT uma vez no handshake e mantém o usuário em `assigns`; cada tópico de conversa é um processo de canal independente sobre a mesma conexão. A difusão é feita por PubSub em memória, sem broker externo.

O fan-out tem duas rotas distintas e propositais. O evento `message:new` vai para o tópico da conversa, que só quem passou pelo `join/3` autorizado assina. O evento `conversation:updated`, que atualiza a inbox, vai para o tópico pessoal de cada participante, alcançando também quem não tem aquela conversa aberta.

Ambiente de implantação
- Container Docker da aplicação mais PostgreSQL 16, orquestrados por `docker-compose.dev.yml` e `docker-compose.test.yml`
- Nó único: não há `libcluster`, adaptador de PubSub distribuído nem estado replicado
- Hipótese: em produção o TLS termina em proxy à frente do Bandit, já que `config/runtime.exs` publica a URL como `https` na porta 443 mas o endpoint escuta HTTP em `PORT`

Tecnologias principais
- Elixir 1.20 e Phoenix 1.8.8
- Bandit como servidor HTTP e WebSocket
- Phoenix Channels sobre Phoenix.PubSub local
- Ecto SQL e Postgrex
- ETS para o contador do teto de envio

Padrões adotados
- Persistir antes de difundir, nunca o inverso
- Fan-out de notificação por tópico pessoal, separado do tópico da conversa
- Exclusão do remetente por processo de canal, não por usuário, de modo que uma segunda aba do mesmo usuário recebe o evento como assinante comum
- Correlação otimista por `client_ref`, ecoado também nas falhas
- Nenhum replay no join: o histórico REST é a única fonte de verdade e o canal não reenvia nada ao reconectar

---

### Componentes e responsabilidades
| Componente | Responsabilidades | Dependências |
| ----------- | ----------------- | ------------ |
| `ApiWeb.UserSocket` | Resolve o token do parâmetro `token` no handshake, recusa qualquer conexão sem usuário válido, deriva o id `user_socket:<user_id>` que permite desconectar todas as sessões de uma pessoa de uma vez | `Api.Accounts.Guardian` |
| `ApiWeb.ConversationChannel` | Autoriza o join pelo mesmo predicado do REST, aplica o teto de envio, persiste, difunde `message:new`, dispara o fan-out de inbox, relaya presença dos participantes e encerra o canal quando a associação é revogada | `Api.Conversations`, `Api.Messages`, `ApiWeb.RateLimiter`, `ApiWeb.Presence`, `ApiWeb.Endpoint` |
| `ApiWeb.UserChannel` | Tópico pessoal `user:<id>`, único lugar onde a presença é rastreada, recebe `conversation:updated` e agenda o refresh periódico de `last_seen_at` | `ApiWeb.Presence`, `Api.Accounts` |
| `ApiWeb.RateLimiter` | Teto de 20 envios por 10 s por usuário, em janela fixa, com `:ets.update_counter/4` executado no próprio processo do canal | ETS, supervisionado por `Api.Application` |
| `Api.Messages` | Valida o corpo, verifica acesso à conversa e faz o insert que decide a ordem | `Api.Repo`, `Api.Conversations` |
| `ApiWeb.Presence` | Rastreia conexões por usuário e grava `last_seen_at` apenas na última saída | `Phoenix.PubSub`, `Api.Accounts` |
| `ApiWeb.Conversations.MessageJSON` | Serializa a mensagem uma única vez para REST, busca e broadcast | `ApiWeb.Accounts.UserJSON` |

---

### Fluxo de requisições e de dados
**Fluxo de requisição**
- O cliente abre `/socket` passando `token`; `connect/3` resolve o JWT e recusa o handshake se ele não nomear um usuário real
- O cliente entra em `user:<id>`, cujo join exige que o id do tópico seja o do próprio usuário, e a presença passa a contar mais uma conexão
- O cliente entra em `conversation:<id>`; `join/3` pergunta `Conversations.participant?/2` e colapsa forasteiro, ex membro, id inexistente e id malformado na mesma resposta `unauthorized`
- No `:after_join` o canal tira um retrato dos participantes, envia `presence:state` e assina o tópico pessoal de cada um, e só deles
- O cliente envia `new_message` com `body` e `client_ref`; o canal consulta o teto de envio e responde `rate_limited` com `retry_after_ms` quando excedido
- A mensagem é persistida; um insert rejeitado vira `validation_error` com os campos, e acesso perdido vira `unauthorized`
- Com a linha gravada, o canal difunde `message:new` para o tópico da conversa excluindo o processo remetente, percorre os participantes difundindo `conversation:updated` em cada tópico pessoal, e só então responde ao remetente com o registro persistido e o `client_ref`

**Fluxo de dados**
- `payload.body` → changeset de `Api.Messages` → INSERT em `messages` com `inserted_at` e `seq` → `MessageJSON.data/1` → `message:new` no tópico da conversa
- Linha persistida → `ConversationJSON.updated/1` por destinatário → `conversation:updated` em `user:<id>` de cada participante
- Conexão aberta ou fechada → `ApiWeb.Presence` → `presence:diff` no tópico pessoal → relay pelo canal da conversa → `presence:diff` para o cliente
- Última saída de um usuário → `handle_metas/4` → UPDATE de `last_seen_at` em `users`

---

### Modelo de dados (alto nível)
Entidades principais
- `messages`: `conversation_id`, `sender_id`, `body`, `inserted_at` em `utc_datetime_usec`, `seq` como `bigserial`
- `conversation_participants`: `conversation_id`, `user_id`, `joined_at`, `left_at`, `last_read_at`
- `conversations`: `type`, `name`, `creator_id`, `participant_key`
- `users`: identidade e `last_seen_at`

Relações
- Uma conversa tem muitas mensagens e muitas linhas de participação
- Uma mensagem pertence a exatamente uma conversa e a um remetente
- A associação é uma linha temporal, não um conjunto: sair grava `left_at` em vez de apagar a linha

Fonte de verdade
- A tabela `messages` no PostgreSQL. O canal não guarda estado de conversa, não mantém buffer e não replica nada; qualquer divergência entre o que o cliente recebeu e o que existe é resolvida por uma leitura de histórico

---

### Interfaces públicas
| Nome | Tipo | Protocolo | Exposição | SLAs/Limites |
| ---- | ---- | ---------- | --------- | ------------- |
| `/socket` | API | WebSocket com Phoenix Channels | Externa | Frame máximo de 65.536 bytes; origem restrita à mesma allowlist de `CORS_ORIGINS`; long polling desabilitado |
| `conversation:<id>` | Stream | Tópico PubSub | Externa | Entrada `new_message` limitada a 20 por 10 s por usuário; saída `message:new` e `conversation:membership_revoked` |
| `user:<id>` | Stream | Tópico PubSub | Externa | Somente saída: `conversation:updated`, `presence:diff` |
| `presence:state` e `presence:diff` | Stream | Push de canal | Externa | Restritos aos participantes da conversa aberta |

---

### Considerações de escalabilidade e disponibilidade
Abordagem geral
- Escala vertical em nó único. O BEAM absorve conexões e canais como processos leves, e o gargalo esperado é o pool do PostgreSQL, hoje em 10 conexões por padrão via `POOL_SIZE`
- A resiliência vem da árvore de supervisão em `Api.Application`, que sobe PubSub, Presence, RateLimiter e revogação antes do endpoint, de modo que nenhuma conexão pode chegar antes das tabelas que ela consulta

Técnicas aplicadas
- Teto de envio por usuário em ETS pública, lido no processo do canal com `update_counter`, mantendo o GenServer fora do caminho de envio
- Limite de frame no socket, recusando qualquer payload que não poderia ser uma mensagem válida
- Fan-out executado depois da difusão e antes da resposta ao remetente, cobrando a latência de quem enviou em vez de exigir um ponto de sincronização
- Nenhum replay no join, o que mantém o custo de reconexão constante

Meta de disponibilidade
- Hipótese: 99.5% mensal para a interface WebSocket enquanto a topologia for de nó único, já que uma reinicialização derruba todas as conexões simultaneamente
- Hipótese: entrega p95 abaixo de 1 s entre a resposta ao remetente e o push aos demais participantes conectados no mesmo nó

---

### Segurança
Autenticação
- O mesmo JWT que autentica o HTTP viaja como parâmetro `token` do handshake, porque o navegador não permite cabeçalho próprio no WebSocket, e é resolvido pelo mesmo `Api.Accounts.Guardian`
- O token trafega na URL, o que só é aceitável sob TLS e com vida curta; ver o risco correspondente em HLD-03, já que o TTL configurado é de 7 dias

Autorização
- `Conversations.participant?/2` é o mesmo predicado usado pela leitura REST e pelo caminho de envio, então as três superfícies não podem divergir
- Toda recusa de join é `unauthorized`, sem distinguir conversa inexistente de conversa alheia
- A revogação de associação difunde `membership_revoked`, que o `handle_out` filtra para o usuário atingido e encerra o canal

Proteção de dados
- O corpo é armazenado e devolvido verbatim; escapar é obrigação do cliente
- Restrição de tamanho em duas camadas: changeset e `CHECK` de 1 a 4000 caracteres na tabela
- Hipótese: criptografia em repouso delegada ao volume do PostgreSQL, sem criptografia em nível de coluna

Gestão de segredos
- `JWT_SECRET` e `DATABASE_URL` lidos de variáveis de ambiente em `config/runtime.exs`, sem valor padrão em produção
- Hipótese: injeção pelo orquestrador, sem cofre dedicado

---

### Observabilidade
Logs
- Logger padrão do Phoenix com `Plug.RequestId` no caminho HTTP
- Lacuna: o caminho de canal não tem correlação equivalente, então um envio não é rastreável de ponta a ponta por identificador

Métricas
- Já instrumentadas via `ApiWeb.Telemetry`: `phoenix.socket_connected.duration`, `phoenix.channel_joined.duration`, `phoenix.channel_handled_in.duration` e a família `api.repo.query.*`
- Lacuna: não há métrica de tamanho de fan-out, de rejeições por teto de envio nem de conexões ativas por nó
- Lacuna: as métricas só são visíveis no LiveDashboard, que é compilado apenas quando `:dev_routes` está ligado, portanto não existem em produção

Tracing
- Ausente. Não há `OpenTelemetry` nem propagação de contexto entre o canal e a consulta

Dashboards e alertas
- `/dev/dashboard` apenas em desenvolvimento
- Alertas mínimos sugeridos: taxa de `rate_limited`, falhas de handshake, latência de `channel_handled_in` e saturação do pool do Repo

---

### Riscos arquiteturais e mitigação
#### PubSub e teto de envio são locais ao nó
- **Probabilidade:** alta
- **Impacto:** ao subir uma segunda instância, dois participantes conectados em nós diferentes deixam de ver as mensagens um do outro, e o teto de 20 por 10 s passa a valer por nó, multiplicando o limite real pelo número de instâncias
- **Mitigação:**
  - Tratar a topologia de nó único como restrição declarada de implantação enquanto não houver o desenho de HLD-05
  - Adotar PubSub distribuído com `libcluster` antes de qualquer réplica
  - Mover o contador de envio para armazenamento compartilhado de baixa latência
- **Plano de contingência:** manter uma única réplica e escalar verticalmente, aceitando a janela de indisponibilidade em cada implantação

#### Fan-out linear no processo do remetente
- **Probabilidade:** média
- **Impacto:** o envio percorre todos os participantes emitindo um broadcast por destinatário, então um grupo no teto de 256 membros cobra 256 envios locais mais uma consulta na latência de quem escreveu
- **Mitigação:**
  - Medir `channel_handled_in.duration` segmentado por tamanho do grupo antes de otimizar
  - Difundir `conversation:updated` em uma tarefa supervisionada, desacoplando o fan-out da resposta ao remetente
  - Avaliar um tópico por conversa para a atualização de inbox, trocando N envios por um
- **Plano de contingência:** reduzir o teto de membros por grupo até que o fan-out seja assíncrono

#### Janela entre o insert e a difusão
- **Probabilidade:** baixa
- **Impacto:** se o nó cair entre o commit e o broadcast, a mensagem existe no banco e nenhum cliente conectado a viu; a inbox e o histórico ficam divergentes das janelas abertas até a próxima leitura
- **Mitigação:**
  - Manter o histórico como única fonte de verdade, sem replay no canal, para que uma releitura corrija o estado
  - Documentar no contrato do cliente que reconexão exige refetch da última página
- **Plano de contingência:** o cliente refaz a leitura de histórico ao reconectar, o que já é o comportamento previsto

#### Ausência de tracing e de métricas exportadas
- **Probabilidade:** alta
- **Impacto:** em produção não há como atribuir latência de envio ao insert, ao fan-out ou ao transporte, e uma degradação só aparece como reclamação de usuário
- **Mitigação:**
  - Expor as métricas de telemetria já coletadas por um endpoint de scrape
  - Adicionar identificador de correlação por envio, ecoado no reply junto do `client_ref`
  - Instrumentar tracing no caminho canal para Repo
- **Plano de contingência:** habilitar temporariamente logs de duração por envio em amostragem

---

### ADRs e próximos passos
ADRs associados
- Nenhum ADR está registrado no repositório. As decisões deste desenho existem hoje apenas como `moduledoc` em `ApiWeb.ConversationChannel`, `ApiWeb.UserSocket` e `ApiWeb.RateLimiter`

Decisões pendentes
- Promover a ADR a escolha de persistir antes de difundir e a consequente ausência de replay no join
- Promover a ADR a separação entre tópico de conversa e tópico pessoal para a atualização de inbox
- Definir se o fan-out de `conversation:updated` passa a ser assíncrono, e sob qual critério de tamanho de grupo

Próximos passos
- Instrumentar contadores de fan-out e de rejeição por teto de envio
- Exportar as métricas de telemetria fora do LiveDashboard
- Adicionar correlação de log no caminho de canal, equivalente ao `request_id` do HTTP
- Executar o desenho de HLD-05 antes de qualquer aumento de réplicas
