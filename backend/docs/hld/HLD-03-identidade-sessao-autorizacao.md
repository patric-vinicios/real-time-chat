### HLD: Identidade, sessão e fronteira de autorização

Versão: 1.0
Data: 2026-08-11
Responsável: Patric Vinicios

---

### Objetivo técnico
Manter uma única credencial e uma única regra de acesso válidas em duas superfícies de transporte que não se parecem. O problema técnico é a duplicação: a mesma pergunta "esta pessoa pode ver esta conversa" precisa ser respondida na leitura REST, no `join/3` do canal e no caminho de envio, e implementada três vezes ela diverge na primeira mudança de requisito. O mesmo vale para a credencial: um cabeçalho `Authorization` não existe no handshake de WebSocket do navegador, e resolver isso com uma segunda forma de autenticação criaria duas políticas de expiração, duas de revogação e dois lugares onde um erro vira vazamento.

O desenho responde com um ponto único em cada eixo. Uma emissão e uma verificação de token, em `Api.Accounts.Guardian`, alcançadas tanto pela pipeline HTTP quanto pelo socket. E dois predicados sobre a linha de participação, `participant?/2` e `read_access/2`, que são a única fonte de verdade sobre acesso a conversa em todo o sistema.

Dependências com outros sistemas
- `Api.Accounts` para credenciais, hash de senha e resolução do usuário
- `Api.TokenRevocation` para a lista de tokens invalidados antes do vencimento
- `ApiWeb.LoginThrottle` para o teto de tentativas fracassadas de login
- `Api.Conversations` para os predicados de participação
- ETS para os dois estados em memória, revogação e throttle

---

### Arquitetura geral
Autenticação sem estado com dois complementos com estado, cada um deliberadamente pequeno e local. O token é um JWT HS256 com TTL de 7 dias, emitido no registro e no login. No HTTP ele chega em `Authorization: Bearer` e passa por `ApiWeb.AuthPipeline`, que verifica, garante autenticação e carrega o usuário com `allow_blank: false`, de modo que um token cujo sujeito foi apagado falha na pipeline em vez de chegar a um controlador com `current_user` nulo. No WebSocket ele chega como parâmetro `token` do handshake e passa pelo mesmo `Guardian.resource_from_token/1`.

O complemento com estado é a revogação. Um JWT não pode ser invalidado na origem, então o logout registra o `jti` do token apresentado em uma tabela ETS com o próprio `exp` como validade, e a verificação do Guardian consulta essa tabela nas duas superfícies. A revogação custa exatamente o tempo de vida restante do token e nunca mais que isso.

A autorização de conversa é uma consulta, não um cache. A participação é uma linha temporal com `joined_at` e `left_at`, e sair grava `left_at` em vez de apagar a linha. Isso permite três respostas onde um conjunto daria duas: membro ativo lê tudo, ex membro lê até o instante em que saiu, forasteiro não lê nada.

Ambiente de implantação
- Nó único, com os dois estados em ETS locais ao processo da aplicação
- Segredos por variável de ambiente, sem valor padrão em produção

Tecnologias principais
- Guardian 2.3 com HS256, escolhido explicitamente sobre o HS512 padrão porque HS256 é o contrato publicado
- Argon2 para hash de senha
- ETS para revogação e throttle de login
- CORSPlug com a mesma allowlist que governa a verificação de origem do socket

Padrões adotados
- Uma credencial para as duas superfícies, com um único módulo que conhece a assinatura
- Predicado de acesso único, invocado de três caminhos
- Falha uniforme: forasteiro, conversa inexistente e id malformado colapsam na mesma resposta
- Associação como linha temporal, não como conjunto
- Ordem fixa de guardas na criação de conversa privada, para que id próprio seja erro de intenção e id desconhecido seja 404 em vez de 403
- Estado de segurança que falha na direção segura ao reiniciar

---

### Componentes e responsabilidades
| Componente | Responsabilidades | Dependências |
| ----------- | ----------------- | ------------ |
| `Api.Accounts.Guardian` | Emite e verifica o token, e rejeita `jti` revogado nas duas superfícies | `Api.Accounts`, `Api.TokenRevocation` |
| `ApiWeb.AuthPipeline` | Verifica o cabeçalho, exige autenticação, carrega o usuário e o deixa em `conn.assigns.current_user` | Guardian, `ApiWeb.AuthErrorHandler` |
| `ApiWeb.UserSocket` | Resolve o token do parâmetro de conexão pelo mesmo caminho do HTTP e deriva `user_socket:<id>` | `Api.Accounts.Guardian` |
| `Api.TokenRevocation` | Guarda `jti` revogados em ETS até o `exp` de cada um | ETS, supervisionado por `Api.Application` |
| `ApiWeb.LoginThrottle` | Conta apenas falhas de login, por IP e por username, em janela de 60 s, com tetos de 10 e 5 | ETS, configuração lida em tempo de chamada |
| `Api.Conversations.participant?/2` | Responde se o usuário pode ver a conversa; usado por REST, join de canal e envio | tabela de participação |
| `Api.Conversations.read_access/2` | Mesma linha, com três respostas: ativo, limitado a `left_at`, ou nenhum acesso | tabela de participação |
| `ApiWeb.AuthErrorHandler` | Renderiza qualquer falha de autenticação no envelope padrão da API | nenhuma |

---

### Fluxo de requisições e de dados
**Fluxo de requisição**
- Registro ou login em rota pública produzem o token; o login consulta o throttle antes de verificar a senha e conta apenas o fracasso, para que um usuário legítimo nunca seja bloqueado pelos próprios acessos bem sucedidos
- Uma requisição autenticada apresenta o token no cabeçalho; a pipeline verifica assinatura e validade, consulta a revogação pelo `jti` e carrega o sujeito
- O controlador nunca recebe usuário nulo, então cada ação lê `conn.assigns.current_user` sem checagem defensiva
- Uma leitura de conversa resolve o acesso antes de decodificar cursor ou qualquer outro parâmetro opaco, para que a ordem das falhas não vire canal de informação
- O handshake do socket resolve o mesmo token pelo mesmo módulo, e qualquer falha recusa a conexão sem abrir canal algum
- O join em `conversation:<id>` pergunta o mesmo predicado que a leitura REST perguntou
- O logout registra `jti` e `exp` na revogação e responde 204; a partir daí o mesmo token falha nas duas superfícies

**Fluxo de dados**
- Senha em texto → Argon2 → hash persistido em `users`, nunca devolvido por serialização
- Login bem sucedido → claims com `sub`, `jti` e `exp` → JWT HS256 → cliente
- Logout → `{jti, exp}` → ETS de revogação → consultado em toda verificação até o vencimento
- Falha de login → incremento em duas chaves de janela, uma por IP e uma por username → decisão de bloqueio
- Saída de conversa → `left_at` gravado → `read_access/2` passa a devolver limite temporal → toda leitura daquela conversa fica presa àquele instante

---

### Modelo de dados (alto nível)
Entidades principais
- `users` com credenciais, identidade pública e `last_seen_at`
- `conversation_participants` com `joined_at`, `left_at` e `last_read_at`
- `conversations` com `type`, `creator_id` imutável e `participant_key`
- Estado efêmero em ETS: conjunto de `jti` revogados e contadores de falha de login por janela

Relações
- Um usuário tem muitas linhas de participação, no máximo uma por conversa, garantida por índice único em `(conversation_id, user_id)`
- Uma conversa privada tem exatamente duas participações, com unicidade garantida por índice parcial sobre `participant_key`
- O `creator_id` de um grupo é imutável e o grupo continua funcionando depois que o criador sai

Fonte de verdade
- PostgreSQL para identidade e associação. A revogação e o throttle são estado auxiliar e volátil: perdê los reabre janelas de tolerância, nunca concede acesso a quem não tem participação registrada

---

### Interfaces públicas
| Nome | Tipo | Protocolo | Exposição | SLAs/Limites |
| ---- | ---- | ---------- | --------- | ------------- |
| `POST /api/auth/register` | API | REST JSON | Externa | Pública, sem autenticação prévia |
| `POST /api/auth/login` | API | REST JSON | Externa | 10 falhas por IP e 5 por username em 60 s |
| `GET /api/auth/me` | API | REST JSON | Externa | Requer token válido e não revogado |
| `DELETE /api/auth/session` | API | REST JSON | Externa | Revoga somente o token apresentado; responde 204 |
| Pipeline `:authenticated` | API | Plug | Interna | Guarda de todas as rotas de contatos, conversas e mensagens |
| `Api.Conversations.participant?/2` | API | Chamada de contexto | Interna | Contrato de autorização consumido por REST, canal e envio |

---

### Considerações de escalabilidade e disponibilidade
Abordagem geral
- A autenticação é sem estado no caminho quente: verificar um token não toca o banco, apenas a assinatura e uma leitura em ETS
- O carregamento do sujeito é a única consulta por requisição autenticada, e é uma busca por chave primária

Técnicas aplicadas
- Consulta de revogação em ETS pública, sem GenServer no caminho da requisição
- Throttle com leitura sem trava, com o GenServer apenas varrendo janelas vencidas
- Limites lidos da configuração em tempo de chamada, o que permite à suíte de testes elevá los sem recompilar
- Falha na direção segura ao reiniciar: revogações são esquecidas, mas todo token esquecido estava a segundos do próprio vencimento

Meta de disponibilidade
- Hipótese: 99.9% mensal para as rotas de autenticação, alinhada às demais rotas REST
- Hipótese: verificação de token com p95 abaixo de 5 ms, dado que não há ida ao banco além do carregamento do sujeito

---

### Segurança
Autenticação
- JWT HS256 com TTL de 7 dias, emitido no registro e no login, aceito nas duas superfícies
- Senha protegida com Argon2
- Revogação por `jti` até o vencimento, consultada em toda verificação

Autorização
- Predicado único sobre a participação, com três respostas, aplicado dentro das consultas em vez de por filtragem posterior
- Respostas uniformes: forasteiro e recurso inexistente recebem a mesma coisa, então a diferença entre elas não pode ser usada para sondar existência
- Identificadores públicos em UUID, o que remove a enumeração sequencial como vetor
- Revogação de associação em tempo real: quem é removido recebe evento e tem o canal encerrado, sem depender de o cliente reconsultar

Proteção de dados
- Hash de senha nunca sai da camada de dados
- Corpo de mensagem devolvido verbatim, com escape delegado ao cliente e documentado como tal
- CORS restrito por allowlist, compartilhada com a verificação de origem do WebSocket, de modo que as duas superfícies leem um único ajuste
- Hipótese: TLS terminado em proxy; a configuração de runtime publica a URL como `https` na porta 443

Gestão de segredos
- `JWT_SECRET` e `DATABASE_URL` lidos do ambiente em `config/runtime.exs`, sem valor padrão em produção
- Hipótese: injeção pelo orquestrador, sem cofre dedicado nem rotação automatizada

---

### Observabilidade
Logs
- `Plug.RequestId` correlaciona a requisição; falhas de autenticação são renderizadas pelo handler no envelope padrão

Métricas
- Disponíveis hoje: `phoenix.socket_connected.duration` e a família `api.repo.query.*`
- Lacuna: não há contador de falhas de autenticação, de bloqueios por throttle nem de rejeições por token revogado, que são exatamente os sinais de um ataque em andamento

Tracing
- Ausente

Dashboards e alertas
- Alertas mínimos sugeridos: taxa de bloqueio por throttle por janela, taxa de 401 por origem, crescimento anormal da tabela de revogação

---

### Riscos arquiteturais e mitigação
#### TTL de 7 dias com token trafegando na URL do handshake
- **Probabilidade:** alta
- **Impacto:** o `moduledoc` do socket justifica o token no parâmetro de conexão por ele ser de vida curta por política, mas a configuração define 7 dias. Query string é a parte da requisição com maior chance de acabar em log de proxy, histórico e referer, e um vazamento concede uma semana de acesso. Como o logout revoga apenas o token apresentado, um token vazado não é alcançado por nenhuma ação do usuário legítimo
- **Mitigação:**
  - Reduzir o TTL do token de acesso para minutos e introduzir renovação separada
  - Alternativamente, emitir um token de handshake de uso único e curta duração, distinto do token de API
  - Alinhar a justificativa escrita no `moduledoc` ao valor efetivamente configurado, qualquer que seja a decisão
  - Garantir que a query string não seja registrada em log em nenhuma camada de borda
- **Plano de contingência:** revogação em massa por usuário, invalidando todos os tokens emitidos antes de um instante, o que exige um marcador por usuário que hoje não existe

#### Revogação e throttle são locais ao nó e voláteis
- **Probabilidade:** alta
- **Impacto:** com mais de uma instância, um logout registrado em um nó não impede o uso do token nos demais, e o teto de login passa a valer por nó, multiplicando as tentativas toleradas. Uma reinicialização esquece todas as revogações
- **Mitigação:**
  - Tratar como restrição de topologia enquanto valer o desenho de nó único, detalhado em HLD-05
  - Mover ambos para armazenamento compartilhado de baixa latência antes de replicar
  - Encurtar o TTL, que reduz proporcionalmente o dano de uma revogação perdida
- **Plano de contingência:** manter instância única; em caso de comprometimento, rotacionar `JWT_SECRET`, o que invalida todos os tokens de uma vez

#### Logout não alcança as outras sessões da mesma pessoa
- **Probabilidade:** média
- **Impacto:** revogar apenas o `jti` apresentado significa que sair em um dispositivo não encerra a sessão nos demais; combinado com o TTL longo, um dispositivo perdido continua autenticado por até uma semana
- **Mitigação:**
  - Adicionar marcador por usuário do tipo "tokens emitidos antes de" e verificá lo junto do `jti`
  - Reutilizar o id `user_socket:<id>` já derivado pelo socket para encerrar todas as conexões vivas da pessoa no mesmo ato
- **Plano de contingência:** oferecer troca de senha como forma de encerrar sessões, desde que a troca passe a invalidar tokens

#### A regra de acesso é única no domínio, mas replicável por engano
- **Probabilidade:** baixa
- **Impacto:** o desenho vale enquanto todo caminho novo perguntar aos mesmos predicados; um endpoint futuro que consulte a tabela de participação diretamente reintroduz a divergência que o desenho eliminou
- **Mitigação:**
  - Manter `Boundary` restringindo o que cada contexto exporta
  - Cobrir com teste o pareamento entre leitura REST e join de canal para os mesmos casos de acesso
  - Registrar em ADR que acesso a conversa se pergunta ao contexto, nunca à tabela
- **Plano de contingência:** revisão dirigida a esses dois predicados sempre que uma superfície nova de leitura for adicionada

---

### ADRs e próximos passos
ADRs associados
- Nenhum ADR registrado. As decisões vivem em `moduledoc` de `Api.Accounts.Guardian`, `ApiWeb.UserSocket`, `Api.TokenRevocation` e `Api.Conversations`

Decisões pendentes
- Definir a política de expiração e renovação do token, que é a decisão da qual dependem os três primeiros riscos
- Definir se a revogação passa a ser por usuário além de por token
- Definir se revogação e throttle migram para armazenamento compartilhado ou se a topologia de nó único vira restrição declarada

Próximos passos
- Reconciliar TTL configurado e justificativa escrita, decidindo qual dos dois muda
- Instrumentar contadores de falha de autenticação, bloqueio por throttle e uso de token revogado
- Avaliar encerramento de todas as sessões de um usuário reutilizando o id já derivado pelo socket
- Registrar em ADR a regra de resposta uniforme para forasteiro e recurso inexistente, que é uma decisão de segurança e não um detalhe de implementação
