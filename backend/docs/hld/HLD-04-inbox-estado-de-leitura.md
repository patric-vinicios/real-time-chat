### HLD: Inbox agregada e estado de leitura

Versão: 1.0
Data: 2026-08-11
Responsável: Patric Vinicios

---

### Objetivo técnico
Responder em uma única ida ao banco uma tela que nenhuma tabela sozinha responde. Renderizar a lista de conversas exige, por conversa, o título de exibição (nome do grupo, ou nome e `@username` do interlocutor em uma conversa privada), o corpo e o instante da última mensagem, o autor dela, a contagem de não lidas e o número de membros. Montado de forma ingênua isso é um N+1 sobre a maior tabela do esquema, e a contagem de não lidas por conversa é uma varredura completa a menos que o estado de leitura seja modelado explicitamente.

Há um segundo problema, menos visível e mais caro: ordenar por atividade recente não pode vir da tabela de conversas, porque atividade mora em mensagens. E ordenação instável quebra a paginação por keyset de forma silenciosa, descartando conversas sem que o cliente perceba.

Dependências com outros sistemas
- `Api.Accounts` para a busca por nome e `@username` do interlocutor
- `Api.Conversations.Cursor` para a posição na lista, com os três componentes da ordenação
- `Api.Conversations.Preview` para a regra de truncamento do prévia
- Tabela `messages`, alcançada como fonte SQL crua e não pelo esquema, porque o contexto de mensagens já depende deste e a aresta inversa fecharia um ciclo de compilação
- Índices de trigram sobre nomes de usuário e de grupo, e o índice de histórico sobre `(conversation_id, inserted_at DESC, seq DESC)`

---

### Arquitetura geral
Uma consulta agregada única, dirigida pelas próprias linhas de participação ativa do chamador. Entrar pela participação e não pela conversa é o que limita o plano à associação da pessoa antes de qualquer junção rodar.

Sobre esse conjunto, quatro sub planos correlacionados em `LEFT JOIN LATERAL` anexam os fatos que faltam, cada um rendendo no máximo uma linha: a última mensagem, a contagem de não lidas já limitada, o interlocutor da conversa privada e o número de membros ativos. Nenhum fato custa uma consulta por conversa, e todos vêm na mesma viagem.

A ordenação é por atividade decrescente, depois pela criação da conversa e depois pelo id. Os três componentes existem por necessidade e não por zelo: o limite do keyset é uma comparação estrita, então qualquer componente ausente é um componente sobre o qual o limite não sabe desempatar, e toda linha empatada no que sobrou é pulada. Conversa sem mensagem alguma não tem atividade, e ausência ordena por último, comparada como `-infinity` e não como `NULL`.

O filtro por título é o ponto onde a forma de escrever a consulta muda a ordem de grandeza do custo. Expresso como predicado sobre a junção lateral do interlocutor, ele obriga toda a inbox a atravessar os quatro sub planos de enriquecimento antes que a primeira linha possa ser descartada. Expresso como pertencimento a um conjunto calculado à parte, deixa o planejador entrar pelos índices de trigram sobre os nomes, que são muito mais seletivos, e enriquecer apenas os sobreviventes. A medição registrada no código para uma inbox de 10 000 conversas é de 140 424 buffers e cerca de 140 ms na primeira forma contra 73 buffers e cerca de 12 ms na segunda.

Ambiente de implantação
- Mesmo nó da aplicação, sem cache externo e sem materialização
- Toda a agregação é resolvida pelo PostgreSQL em tempo de requisição

Tecnologias principais
- Ecto com `LEFT JOIN LATERAL` sobre fragmentos SQL, com `type/2` recuperando os tipos que um esquema carregaria
- Índices de trigram com `immutable_unaccent`, que é o que faz `familia` encontrar `Família`
- `GREATEST` no SQL para tornar a marcação de leitura monotônica

Padrões adotados
- Uma consulta por tela, com sub planos laterais no lugar de N+1
- Contagem limitada na origem, com transbordo sinalizado, em vez de contagem exata sem teto
- Filtro resolvido como pertencimento a conjunto, calculado antes do enriquecimento
- Cursor que carrega todos os componentes da ordenação
- Marcação de leitura que nunca retrocede

---

### Componentes e responsabilidades
| Componente | Responsabilidades | Dependências |
| ----------- | ----------------- | ------------ |
| `Api.Conversations.list_conversations/2` | Monta a consulta agregada, aplica filtro por título, cursor e limite, e devolve a página com `has_more` exato | `Cursor`, `Preview`, `Api.Accounts` |
| Sub plano de última mensagem | Uma linha por conversa, ordenada pelo mesmo índice que o histórico usa | tabela `messages` |
| Sub plano de não lidas | Conta mensagens de terceiros posteriores a `GREATEST(last_read_at, joined_at)`, com `LIMIT 100` dentro da própria contagem | tabela `messages`, `conversation_participants` |
| Sub plano de interlocutor | Resolve nome, `@username` e `last_seen_at` do outro participante de uma conversa privada | `users`, `conversation_participants` |
| Sub plano de contagem de membros | Número de membros ativos de um grupo | `conversation_participants` |
| `Api.Conversations.Preview` | Colapsa espaços e quebras, corta na última fronteira de palavra que cabe e acrescenta reticência, sem jamais alterar o corpo armazenado | nenhuma |
| `Api.Conversations.Cursor` | Codifica a posição com atividade, criação e id, com sentinela para atividade ausente | `Api.Cursor` |
| `mark_read` | Grava `last_read_at` como `GREATEST(valor atual, agora)` | `conversation_participants` |
| `ApiWeb.UserChannel` | Recebe `conversation:updated`, que mantém a inbox viva sem nova requisição | `Phoenix.PubSub` |

---

### Fluxo de requisições e de dados
**Fluxo de requisição**
- `GET /api/conversations` chega autenticada, com o chamador resolvido
- O contexto normaliza limite e cursor; um cursor malformado é `invalid_cursor` antes de qualquer consulta
- A consulta entra pelas participações ativas do chamador, aplica o filtro por título quando há termo, aplica o limite de keyset e pede uma linha além do tamanho da página
- Cada linha é montada em um resumo: título derivado do tipo da conversa, prévia truncada, não lidas limitadas a 99 com sinalização de transbordo, e `last_read_at`
- `POST /api/conversations/:id/read` grava a marcação com `GREATEST`, de modo que uma requisição atrasada não desfaz uma leitura mais recente
- Depois de cada mensagem persistida, o canal difunde `conversation:updated` no tópico pessoal de cada participante, então a inbox se atualiza sem nova requisição

**Fluxo de dados**
- Participação ativa do chamador → quatro sub planos laterais → uma linha por conversa com todos os fatos
- `body` da última mensagem → `Preview.truncate/1` → prévia, com o corpo armazenado intacto
- `last_read_at` e `joined_at` → `GREATEST` → limite inferior da contagem de não lidas
- Contagem bruta → `min(contagem, 99)` mais indicador de transbordo → contrato do cliente
- Atividade, criação e id da última linha → `Cursor.encode/1` → cursor opaco
- Termo de busca → `immutable_unaccent` mais `ILIKE` sobre índices de trigram → conjunto de ids → pertencimento na consulta principal

---

### Modelo de dados (alto nível)
Entidades principais
- `conversation_participants` com `joined_at`, `left_at` e `last_read_at`, que é onde vive todo o estado de leitura
- `conversations` com `type`, `name`, `creator_id` e `participant_key`
- `messages`, lida apenas pelos sub planos laterais
- `users`, para nome, `@username` e `last_seen_at` do interlocutor

Relações
- O estado de leitura é por par de usuário e conversa, nunca por mensagem, e é o que permite contar não lidas sem tabela de recibos
- A contagem de não lidas usa `GREATEST(last_read_at, joined_at)` como piso, então quem entra em um grupo antigo não recebe todo o histórico como não lido
- Mensagens do próprio chamador são excluídas da contagem

Fonte de verdade
- PostgreSQL. Não há cache, materialização nem contador denormalizado, então não existe caminho pelo qual a inbox possa divergir das mensagens. O custo dessa escolha é que toda leitura de inbox é uma agregação real, e é justamente por isso que ela precisa ser uma única consulta bem planejada

---

### Interfaces públicas
| Nome | Tipo | Protocolo | Exposição | SLAs/Limites |
| ---- | ---- | ---------- | --------- | ------------- |
| `GET /api/conversations` | API | REST JSON | Externa | Limite padrão e máximo de 200; aceita `q` para filtrar por título; devolve `next_cursor` e `has_more` |
| `POST /api/conversations/:id/read` | API | REST JSON | Externa | Idempotente e monotônica; devolve o `last_read_at` efetivo |
| `GET /api/conversations/:id` | API | REST JSON | Externa | Detalhe de uma conversa com participantes |
| `conversation:updated` | Stream | Tópico PubSub `user:<id>` | Externa | Um evento por participante por mensagem persistida |

---

### Considerações de escalabilidade e disponibilidade
Abordagem geral
- O plano é limitado pela associação do chamador antes de qualquer junção, então o custo acompanha o tamanho da inbox de uma pessoa e não o tamanho do sistema
- A contagem de não lidas é limitada na origem, então uma conversa com dezenas de milhares de mensagens não lidas custa o mesmo que uma com cem

Técnicas aplicadas
- Sub planos laterais em vez de N+1
- Contagem com `LIMIT` interno, transformando um custo ilimitado em custo constante por conversa
- Filtro como pertencimento a conjunto, entrando pelos índices de trigram
- Operandos do `ILIKE` escritos exatamente como as expressões indexadas, já que índice de expressão só é usado quando a consulta escreve a expressão da mesma forma
- Uma linha além do limite para `has_more` exato

Meta de disponibilidade
- Hipótese: 99.9% mensal, alinhada às demais rotas REST
- Hipótese: p95 abaixo de 200 ms para uma inbox no teto de 200 conversas, com base nas medições de buffers registradas no código

---

### Segurança
Autenticação
- Rota atrás da pipeline autenticada, com o chamador sempre lido dos assigns

Autorização
- A consulta é dirigida pelas participações ativas do próprio chamador, então não existe caminho em que a inbox mostre conversa alheia; a autorização é estrutural e não um filtro adicional
- Conversas das quais o usuário saiu não aparecem, porque o predicado exige `left_at` nulo

Proteção de dados
- A prévia é truncada apenas na saída da inbox; o corpo armazenado é intocado e o histórico o devolve verbatim
- `last_seen_at` do interlocutor é exposto na inbox, o que é intencional para a tela, e limitado a quem já tem conversa com a pessoa

Gestão de segredos
- Não se aplica a este módulo

---

### Observabilidade
Logs
- `Plug.RequestId` na requisição; consultas do Repo com tempos separados por telemetria

Métricas
- Disponíveis hoje: família `api.repo.query.*` e `phoenix.router_dispatch.stop.duration`
- Lacuna: a inbox não é medida separadamente das demais rotas, apesar de ser a consulta mais complexa do sistema e a mais sensível a regressão de plano

Tracing
- Ausente

Dashboards e alertas
- Alertas mínimos sugeridos: p95 da rota de inbox isolado, proporção de requisições com filtro por título, e tempo de fila do pool do Repo, que é onde uma regressão de plano aparece primeiro

---

### Riscos arquiteturais e mitigação
#### Regressão silenciosa do plano do filtro por título
- **Probabilidade:** média
- **Impacto:** a diferença entre 12 ms e 140 ms está em como o filtro é escrito, não no que ele retorna. Uma refatoração que transforme o pertencimento em predicado sobre a junção lateral, ou que reescreva os operandos do `ILIKE` de forma diferente da expressão indexada, degrada a rota em uma ordem de grandeza sem quebrar teste algum
- **Mitigação:**
  - Registrar a decisão em ADR, com os números medidos, e não apenas em comentário
  - Adicionar teste de plano que falhe se o filtro deixar de usar os índices de trigram
  - Medir a rota de inbox isoladamente na telemetria
- **Plano de contingência:** reverter para a forma medida e limitar o filtro por título até a causa ser identificada

#### Inbox sem paginação real na prática
- **Probabilidade:** média
- **Impacto:** o limite é 200 tanto como padrão quanto como teto, porque um cliente que pagina a inbox não consegue mostrar estado global de não lidas. Quem passar de 200 conversas perde as menos ativas, o que é a coisa certa a perder, mas é uma perda silenciosa: nada no contrato distingue "você tem 200" de "você tem 5 000"
- **Mitigação:**
  - Usar `has_more` como sinal explícito no cliente, que já é devolvido
  - Avaliar um contador total de conversas, separado da lista
  - Definir o comportamento pretendido acima do teto antes que algum usuário o alcance
- **Plano de contingência:** elevar o teto temporariamente, aceitando o custo por requisição, enquanto o desenho definitivo é decidido

#### Fan-out de `conversation:updated` cresce com o grupo
- **Probabilidade:** média
- **Impacto:** cada mensagem gera um evento por participante, e o custo aparece no processo de quem enviou. É o mesmo risco descrito em HLD-01, visto do lado da inbox: o preço de manter a lista viva sem polling é pago por mensagem e por membro
- **Mitigação:**
  - Considerar um tópico por conversa para atualização de inbox, trocando N envios por um
  - Tornar o fan-out assíncrono em relação à resposta ao remetente
- **Plano de contingência:** o cliente relê a inbox por intervalo quando o evento não chega, aceitando atraso em vez de perda

#### Contagem de não lidas satura em 99
- **Probabilidade:** baixa
- **Impacto:** é uma decisão deliberada e correta para a tela, mas fixa um teto no contrato: nenhum cliente consegue distinguir 100 de 10 000 não lidas
- **Mitigação:**
  - Manter o indicador de transbordo no contrato, como já está, para que o cliente saiba que o número está saturado
  - Documentar o teto na referência da API
- **Plano de contingência:** elevar o teto interno se algum consumidor precisar de granularidade maior, ciente do custo por conversa

---

### ADRs e próximos passos
ADRs associados
- Nenhum ADR registrado. A justificativa da forma do filtro, com as medições de buffers, existe apenas como comentário em `Api.Conversations.apply_title_filter/3`

Decisões pendentes
- Promover a ADR a escolha de agregação em tempo de requisição sobre contador denormalizado, com o critério que faria revisitá la
- Promover a ADR a forma do filtro por título, com os números medidos
- Definir o comportamento da inbox acima de 200 conversas

Próximos passos
- Instrumentar a rota de inbox separadamente na telemetria
- Adicionar teste de plano que proteja o uso dos índices de trigram
- Registrar em ADR a decisão de saturar a contagem de não lidas, que é contrato público e não detalhe interno
- Reavaliar o fan-out de `conversation:updated` em conjunto com HLD-01
