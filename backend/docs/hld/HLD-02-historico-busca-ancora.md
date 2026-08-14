### HLD: Histórico, busca full-text e navegação por âncora

Versão: 1.0
Data: 2026-08-11
Responsável: Patric Vinicios

---

### Objetivo técnico
Servir a história de uma conversa a custo constante, estável sob inserts concorrentes, e tornar alcançável uma mensagem que está a milhares de posições de profundidade. São três problemas técnicos distintos com uma solução comum. Primeiro, `LIMIT/OFFSET` desloca e duplica linhas sempre que chega mensagem nova durante a rolagem, que é o caso normal em um chat ao vivo. Segundo, uma busca que devolve apenas o texto do acerto é inútil se o cliente não consegue chegar até ele, porque caminhar página a página até a posição do acerto é justamente o que a paginação existe para evitar. Terceiro, contar o total de acertos e a posição de cada um exige uma resposta global, não por página.

A solução comum é uma única chave de ordenação, `(inserted_at, seq)`, usada de forma idêntica pela leitura de histórico, pela busca e pela janela ancorada, com o mesmo cursor opaco atravessando as três.

Dependências com outros sistemas
- `Api.Conversations.read_access/2`, que decide quanto da conversa o chamador pode ler
- `Api.Messages.Cursor` e `Api.Cursor` para codificação e decodificação da posição
- `Api.Messages.Highlight` para converter a headline do PostgreSQL em offsets de destaque
- PostgreSQL 16 com `unaccent` e a configuração de busca `portuguese_unaccent`
- `ApiWeb.Pagination` e `ApiWeb.Params` para rejeitar parâmetros fora de faixa antes da consulta

---

### Arquitetura geral
Três leituras sobre a mesma tabela e a mesma chave de ordenação, expostas por um controlador único. O contexto `Api.Messages` monta as consultas em partes componíveis: um filtro por conversa, um limite por `left_at` quando o leitor é ex membro, um predicado de cursor por direção, uma ordenação por direção e um preload do remetente. Histórico, busca e janela ancorada combinam essas mesmas partes, o que é o que impede as três de divergirem em ordenação ou em regra de acesso.

O desempenho depende de dois detalhes que não são visíveis na assinatura das funções. O predicado de cursor é escrito como construtor de linha, `(inserted_at, seq) < (?, ?)`, para que o planejador o leia como um único limite de faixa sobre o índice composto em vez de um `OR` que planeja como duas varreduras. E toda consulta paginada busca uma linha além do pedido, porque comparar a quantidade retornada com o tamanho da página não distingue uma página cheia com mais atrás dela de uma página exatamente cheia que esgotou a conversa.

A busca não usa `ILIKE`. A tabela tem uma coluna `search_vector` gerada e armazenada, indexada por GIN, e a consulta a compara com `websearch_to_tsquery`.

Ambiente de implantação
- Mesmo nó da aplicação, sem serviço de busca separado
- Toda a busca é resolvida pelo PostgreSQL 16, sem Elasticsearch nem índice externo

Tecnologias principais
- Ecto com fragmentos SQL para construtor de linha, `ts_headline` e `websearch_to_tsquery`
- PostgreSQL 16 com coluna gerada `tsvector` e índice GIN
- Configuração de busca `portuguese_unaccent`, cópia da `portuguese` com `unaccent` antes do stemmer
- `bigserial` em `seq` como desempate estável da ordenação

Padrões adotados
- Paginação keyset, nunca offset
- Uma linha além do limite para tornar `has_more` exato
- Cursor opaco codificado em um só lugar, com as colunas nomeadas por um módulo dedicado por contexto
- Regra de acesso aplicada dentro da consulta, não por filtragem da página já lida
- Predicado de cursor como construtor de linha, para preservar a varredura de faixa

---

### Componentes e responsabilidades
| Componente | Responsabilidades | Dependências |
| ----------- | ----------------- | ------------ |
| `Api.Messages.list_messages/4` | Uma página de histórico, ascendente, com cursor que continua na direção pedida; aceita `:before` para ler para trás e `:after` para ler para frente | `Conversations.read_access/2`, `Api.Messages.Cursor` |
| `Api.Messages.messages_around/4` | Janela centrada em uma mensagem, com contagem por lado, sinalizando se há mais de cada lado e devolvendo o cursor para estender | mesmas dependências, mais `fetch_readable_message/3` |
| `Api.Messages.search_messages/4` | Página de acertos do mais novo para o mais antigo, com posição global de cada acerto, total real de acertos e offsets de destaque | índice GIN, `Api.Messages.Highlight` |
| `Api.Messages.Highlight` | Converte a headline delimitada do PostgreSQL em pares de offset sobre o corpo original | nenhuma |
| `Api.Messages.Cursor` | Nomeia as colunas que ordenam a lista, `(inserted_at, seq)` | `Api.Cursor` |
| `Api.Conversations.read_access/2` | Responde se o leitor é membro ativo, ex membro limitado a `left_at`, ou forasteiro | tabela de participação |
| `ApiWeb.Conversations.MessageController` | Valida `limit`, cursor e o termo `q` antes de qualquer chamada de domínio | `ApiWeb.Pagination`, `ApiWeb.Params` |
| `ApiWeb.Conversations.MessageJSON` | Serializa a mensagem canônica, a página de histórico e a página de acertos | `ApiWeb.Accounts.UserJSON` |

---

### Fluxo de requisições e de dados
**Fluxo de requisição**
- `GET /api/conversations/:id/messages` chega pela pipeline autenticada, com `current_user` já resolvido
- O controlador valida `limit` contra a faixa aceita e responde 422 nomeando o campo antes de qualquer consulta
- O contexto valida o id, resolve o acesso de leitura e só então decodifica o cursor, de modo que um forasteiro recebe `not_found` sem nunca conseguir distinguir cursor inválido de conversa inexistente
- A consulta aplica conversa, limite por `left_at`, predicado de cursor pela direção, ordenação pela direção e limite de página mais um
- A página é revertida quando a leitura foi para trás, porque a saída é sempre ascendente
- `GET /api/conversations/:id/messages/search` valida `q` entre 2 e 100 caracteres, com trim antes da medição, e a validação roda antes mesmo da checagem de acesso, então termo inválido é 422 e não 404
- A busca conta o total de acertos sobre o conjunto filtrado, calcula o posto do primeiro acerto da página contando quantos acertos são mais novos que ele, e monta cada acerto com posição global, offsets e a âncora para retomar a leitura

**Fluxo de dados**
- `body` no INSERT → coluna gerada `search_vector` via `to_tsvector('portuguese_unaccent', body)` → índice GIN
- `q` do cliente → `websearch_to_tsquery('portuguese_unaccent', q)` → varredura por GIN → `ts_headline` → `Highlight.offsets_from_headline/1` → pares de offset sobre o corpo original
- `(inserted_at, seq)` da última linha da ordem buscada → `Cursor.encode/1` → cursor opaco → `Cursor.decode/1` → construtor de linha na próxima consulta
- Mensagem âncora → duas consultas laterais, uma por lado, cada uma com contagem mais um → janela ascendente com a âncora no centro

---

### Modelo de dados (alto nível)
Entidades principais
- `messages` com `conversation_id`, `sender_id`, `body`, `inserted_at` em `utc_datetime_usec`, `seq` como `bigserial` e `search_vector` como coluna gerada e armazenada
- `conversation_participants` com `joined_at` e `left_at`, que definem o teto de leitura de um ex membro
- Índice `messages_conversation_id_inserted_at_seq_index` sobre `(conversation_id, inserted_at DESC, seq DESC)`
- Índice GIN `messages_search_vector_index` sobre `search_vector`

Relações
- Uma mensagem pertence a uma conversa e a um remetente, e o remetente é sempre pré carregado porque toda serialização o utiliza
- A ordenação total da conversa é `(inserted_at, seq)`; `seq` é uma sequência global da tabela, usada como desempate estável e não como número de mensagem dentro da conversa

Fonte de verdade
- A tabela `messages`. O `search_vector` é derivado e mantido pelo próprio PostgreSQL na escrita, então não existe caminho em que corpo e índice de busca divirjam, e não há reindexação a orquestrar

---

### Interfaces públicas
| Nome | Tipo | Protocolo | Exposição | SLAs/Limites |
| ---- | ---- | ---------- | --------- | ------------- |
| `GET /api/conversations/:id/messages` | API | REST JSON | Externa | `limit` padrão 30 e máximo 100; página sempre ascendente; `next_cursor` continua na direção pedida |
| `GET /api/conversations/:id/messages/search` | API | REST JSON | Externa | `q` entre 2 e 100 caracteres; `limit` padrão 30 e máximo 100; devolve `total_matches` global |
| `Api.Messages.messages_around/4` | API | Chamada de contexto | Interna | `before` e `after` com padrão 30 e teto 100 por lado; zero é pedido válido; ainda sem rota HTTP correspondente |

---

### Considerações de escalabilidade e disponibilidade
Abordagem geral
- O custo de uma leitura é função do tamanho da página, não do tamanho da conversa. A página mais nova e qualquer página limitada por cursor são a mesma varredura de faixa sobre o índice composto
- A busca entra pelo índice GIN e não degrada com o crescimento da conversa, embora a contagem total percorra todos os acertos

Técnicas aplicadas
- Índice composto com igualdade à frente e faixa em seguida, na mesma ordem em que a leitura ordena
- Coluna gerada e armazenada, que troca custo de leitura por custo de escrita e elimina a manutenção de gatilho
- Limite de página com teto rígido validado na borda HTTP
- Uma linha além do limite em vez de uma segunda consulta de contagem

Meta de disponibilidade
- Hipótese: 99.9% mensal para as rotas REST de leitura, que não dependem de estado em memória e sobrevivem a reinicializações
- Hipótese: p95 abaixo de 150 ms para uma página de histórico e abaixo de 300 ms para uma página de busca com contagem total

---

### Segurança
Autenticação
- Todas as rotas ficam atrás da pipeline autenticada, com o chamador sempre lido de `conn.assigns.current_user`

Autorização
- O acesso é resolvido antes de o cursor ser decodificado, o que impede que a diferença entre `invalid_cursor` e `not_found` revele a existência de uma conversa
- O limite do ex membro é aplicado dentro da consulta, então `has_more` e `next_cursor` não vazam, por contagem de página, que a conversa seguiu sem ele
- Uma âncora que o chamador não pode ler recebe `not_found`, a mesma resposta de uma mensagem inexistente

Proteção de dados
- O corpo é devolvido verbatim, inclusive nos acertos de busca; os offsets de destaque são posições e não texto reescrito, então o cliente destaca sem que o servidor altere o conteúdo
- Identificadores públicos são UUID, o que torna inviável enumerar mensagens

Gestão de segredos
- Não se aplica diretamente a este módulo, que não guarda credencial própria

---

### Observabilidade
Logs
- `Plug.RequestId` correlaciona a requisição HTTP; as consultas do Repo emitem telemetria com tempos separados

Métricas
- Disponíveis hoje: `api.repo.query.total_time`, `query_time`, `queue_time`, `decode_time` e `idle_time`, além de `phoenix.router_dispatch.stop.duration`
- Lacuna: nenhuma métrica separa histórico de busca, e a contagem total de acertos não é medida isoladamente apesar de ser a parte mais cara da busca

Tracing
- Ausente. Uma busca lenta não é atribuível a varredura por GIN, a `ts_headline` ou ao cálculo de posição sem instrumentação adicional

Dashboards e alertas
- Alertas mínimos sugeridos: p95 da busca, taxa de 422 por termo inválido e tempo de fila do pool do Repo

---

### Riscos arquiteturais e mitigação
#### A janela ancorada existe no domínio mas não tem superfície HTTP
- **Probabilidade:** alta
- **Impacto:** `messages_around/4` está implementada e documentada no contexto, mas não há rota, ação de controlador, serialização nem teste; o campo `anchor` já adicionado a cada acerto de busca é descartado por `MessageJSON.hit/1`, então o cliente recebe a posição do acerto e não recebe como chegar até ele. A funcionalidade não é utilizável de fora
- **Mitigação:**
  - Adicionar a rota da janela ancorada com contagem por lado validada na borda, como as demais leituras já fazem
  - Renderizar `anchor` no acerto de busca, já que o contexto o produz
  - Cobrir com teste os casos de âncora inexistente, âncora de outra conversa e âncora posterior ao `left_at` de um ex membro
- **Plano de contingência:** reverter a adição de `anchor` no contrato de busca até que a rota exista, evitando publicar um campo que ninguém consome

#### Contagem total de acertos percorre todo o conjunto
- **Probabilidade:** média
- **Impacto:** `total_matches` é contagem exata sobre todos os acertos, não sobre a página; um termo muito comum em uma conversa muito longa transforma cada busca em uma varredura proporcional ao número de acertos, e o custo não é pago uma vez e sim a cada página
- **Mitigação:**
  - Medir a contagem separadamente da página antes de decidir
  - Limitar a contagem a um teto e sinalizar transbordo, como a inbox já faz com o contador de não lidas
  - Calcular o total apenas na primeira página e deixar o cliente carregá-lo adiante
- **Plano de contingência:** devolver contagem aproximada acima de um limiar, mantendo exatidão abaixo dele

#### Sem teto agregado para a janela ancorada
- **Probabilidade:** média
- **Impacto:** cada lado é limitado a 100, mas nada limita a soma; uma janela pode devolver 201 mensagens com remetente pré carregado em uma resposta, mais que o dobro do teto de qualquer outra leitura da API
- **Mitigação:**
  - Validar a soma na borda HTTP quando a rota for criada
  - Alinhar o teto agregado ao `max_limit` já publicado nas demais leituras
- **Plano de contingência:** reduzir o teto por lado enquanto não houver validação agregada

#### `seq` é sequência global da tabela
- **Probabilidade:** baixa
- **Impacto:** funciona perfeitamente como desempate estável, mas não é um número de mensagem por conversa e não deve ser exposto como tal; um cliente que o interprete como posição dentro da conversa fará contas erradas
- **Mitigação:**
  - Manter `seq` fora do contrato público, como está hoje, visível apenas dentro do cursor opaco
  - Documentar que a posição dentro da conversa vem de `position` na busca, e de nenhum outro campo
- **Plano de contingência:** renomear o campo caso ele precise ser exposto, para não sugerir semântica que não tem

#### Configuração de busca fixa em português
- **Probabilidade:** baixa
- **Impacto:** a coluna gerada fixa `portuguese_unaccent` na definição da tabela; suportar outro idioma exige migração que reescreve a coluna e reconstrói o índice GIN, operação cara em tabela grande
- **Mitigação:**
  - Tratar a escolha do idioma como decisão de produto registrada em ADR
  - Se o multilíngue entrar em escopo, avaliar coluna de idioma por conversa com índice parcial por configuração
- **Plano de contingência:** manter a configuração atual e aceitar stemming subótimo para conteúdo em outro idioma, já que `unaccent` continua ajudando

---

### ADRs e próximos passos
ADRs associados
- Nenhum ADR registrado. As justificativas vivem em comentários de migração e em `moduledoc`, em especial a escolha de `portuguese_unaccent` sobre a `portuguese` padrão e a troca do desempate de `id` para `seq`

Decisões pendentes
- Promover a ADR a escolha de paginação keyset sobre offset, com o construtor de linha como parte da decisão
- Promover a ADR a escolha de busca no PostgreSQL em vez de mecanismo dedicado, com o critério que faria essa decisão ser revisitada
- Definir se `total_matches` continua exato ou passa a ter teto com transbordo

Próximos passos
- Expor a janela ancorada em rota HTTP, com validação agregada de tamanho e serialização do `anchor` no acerto de busca
- Cobrir com teste a paginação bidirecional recém adicionada, incluindo a precedência de `:before` sobre `:after`
- Medir a contagem total de acertos isoladamente para decidir o teto
- Verificar no plano de execução que o construtor de linha continua produzindo varredura de faixa após a mudança de direção
