### HLD: Topologia multi nó e estado local ao nó

Versão: 1.0
Data: 2026-08-11
Responsável: Patric Vinicios

---

### Objetivo técnico
Descrever o que precisa mudar para que a aplicação rode em mais de uma instância sem quebrar entrega, contenção de abuso e revogação de sessão, e declarar explicitamente o que hoje impede isso. Este é o único documento desta série que descreve um estado futuro: os outros quatro descrevem o que existe.

O problema técnico é que a aplicação tem duas classes de estado em memória com propriedades opostas, e elas se parecem no código. `Phoenix.PubSub` e `Phoenix.Presence` são projetados para um aglomerado: com os nós conectados por distribuição Erlang, uma difusão alcança assinantes em qualquer nó e a presença converge sem configuração adicional. Já os três estados guardados em ETS pela aplicação, o teto de envio, o teto de tentativas de login e a lista de tokens revogados, não têm coordenação alguma e não a ganham por estarem em um aglomerado. Replicar a aplicação hoje não degrada esses três de forma proporcional: transforma cada um deles em um teto multiplicado pelo número de instâncias, o que é o oposto do que cada um existe para fazer.

O segundo problema é anterior a esse: não existe caminho de construção para produção. O `Dockerfile` fixa `MIX_ENV=dev` e inicia com `mix phx.server`, sem release, sem nome de nó e sem cookie de distribuição. Antes de discutir quantas instâncias, é preciso poder produzir uma instância implantável.

Dependências com outros sistemas
- HLD-01, que descreve o caminho de entrega que depende de difusão
- HLD-03, que descreve revogação e throttle
- `Phoenix.PubSub` 2.2 e `Phoenix.Presence`, já capazes de operar em aglomerado
- PostgreSQL 16, único estado compartilhado existente hoje
- Hipótese: um armazenamento de baixa latência compartilhado, hoje inexistente no projeto

---

### Arquitetura geral
O estado alvo é um conjunto de instâncias idênticas atrás de um balanceador, conectadas entre si por distribuição Erlang, com o PostgreSQL como estado durável compartilhado e um armazenamento de baixa latência compartilhado para os contadores que hoje vivem em ETS local.

A mudança é dividida em três camadas, que podem avançar de forma independente.

A primeira é a camada de empacotamento: produzir um release em `MIX_ENV=prod` com nome de nó e cookie definidos, o que é pré requisito de qualquer aglomerado e também da operação de uma única instância em produção.

A segunda é a camada de formação de aglomerado: descoberta automática dos nós, tipicamente com `libcluster`, escolhendo a estratégia conforme o orquestrador. Assim que os nós se conectam, difusão e presença passam a funcionar entre eles sem alteração de código, porque nenhum dos dois foi escrito com premissa de nó único. É a parte mais barata da mudança e a que mais engana, porque faz parecer que o sistema ficou distribuído quando três estados ainda não estão.

A terceira é a camada de estado compartilhado: mover teto de envio, throttle de login e revogação de token para fora do ETS local. Para os dois primeiros basta um contador atômico com expiração. Para a revogação existe uma alternativa que dispensa infraestrutura, descrita adiante como decisão pendente: encurtar o token de acesso a ponto de a revogação deixar de ser necessária.

Ambiente de implantação
- Hoje: uma instância, imagem de desenvolvimento, sem distribuição habilitada
- Alvo, hipótese: múltiplas instâncias em orquestrador de contêineres, com balanceador à frente e conexões WebSocket de longa duração
- Alvo: o balanceador não precisa de afinidade de sessão, desde que a difusão seja de fato entre nós; sem aglomerado, afinidade não resolve o problema, apenas o esconde

Tecnologias principais
- Release do Elixir com `mix release`, hoje ausente
- `libcluster` para formação do aglomerado, hoje ausente
- Hipótese: Redis ou equivalente para contadores compartilhados com expiração
- PostgreSQL 16, já presente

Padrões adotados
- Estado durável no banco, estado efêmero coordenado fora do processo
- Falhar na direção segura: perder estado efêmero reabre tolerância, nunca concede acesso
- Nenhuma premissa de nó único no código de domínio, o que já é verdade hoje

---

### Componentes e responsabilidades
| Componente | Responsabilidades | Dependências |
| ----------- | ----------------- | ------------ |
| Release de produção | Empacotar a aplicação em `MIX_ENV=prod` com nome de nó e cookie, substituindo `mix phx.server` | `mix release`, `Dockerfile` |
| Formação de aglomerado | Descobrir e conectar os nós conforme o orquestrador | `libcluster`, hipótese |
| `Phoenix.PubSub` | Difundir entre nós conectados; já capaz, apenas não exercitado | distribuição Erlang |
| `ApiWeb.Presence` | Convergir presença entre nós; já capaz, apenas não exercitado | `Phoenix.PubSub` |
| `ApiWeb.RateLimiter` | Passar de contador ETS local a contador compartilhado, mantendo a chamada fora do caminho de um GenServer | armazenamento compartilhado |
| `ApiWeb.LoginThrottle` | Mesma mudança, com duas chaves por janela, por IP e por username | armazenamento compartilhado |
| `Api.TokenRevocation` | Passar a estado compartilhado, ou ser eliminado por encurtamento do TTL do token | armazenamento compartilhado, ou decisão de HLD-03 |
| Balanceador | Distribuir HTTP e sustentar WebSocket de longa duração | hipótese, dependente do orquestrador |

---

### Fluxo de requisições e de dados
**Fluxo de requisição**
- O cliente abre WebSocket e o balanceador o encaminha para uma instância qualquer
- O handshake resolve o token localmente, verificando assinatura sem ida à rede, e consulta a revogação no estado compartilhado
- O join na conversa consulta o PostgreSQL, que já é compartilhado, então a autorização não muda com a topologia
- Um envio consulta o teto compartilhado, persiste no PostgreSQL e difunde; com os nós conectados, a difusão alcança participantes atendidos por qualquer instância
- A presença converge entre os nós e o relay para o canal da conversa continua idêntico ao de nó único

**Fluxo de dados**
- Mensagem persistida → difusão entre nós → assinantes em qualquer instância
- Conexão aberta ou fechada → presença replicada → `presence:diff` em qualquer instância
- Envio → incremento em contador compartilhado com expiração → decisão de teto igual em todas as instâncias
- Logout → `jti` no estado compartilhado → rejeitado por qualquer instância até o vencimento

---

### Modelo de dados (alto nível)
Entidades principais
- Nenhuma entidade nova no PostgreSQL: a mudança é de estado efêmero, não de esquema
- Chaves efêmeras compartilhadas: contador de envio por usuário e janela, contadores de falha de login por IP e por username e janela, conjunto de `jti` revogados com expiração igual ao `exp` do token

Relações
- Toda chave efêmera é derivada de uma entidade durável já existente, usuário ou token, e nenhuma delas é fonte de verdade de nada

Fonte de verdade
- PostgreSQL para tudo que é durável. O armazenamento compartilhado guarda apenas decisões de contenção, cuja perda reabre tolerância e nunca concede acesso indevido

---

### Interfaces públicas
| Nome | Tipo | Protocolo | Exposição | SLAs/Limites |
| ---- | ---- | ---------- | --------- | ------------- |
| Distribuição Erlang entre nós | API | Distribuição Erlang | Interna | Somente rede privada; jamais exposta externamente |
| Armazenamento compartilhado de contadores | API | Hipótese: protocolo Redis | Interna | Hipótese: p95 abaixo de 5 ms, pois entra no caminho de cada envio |
| Superfícies externas | API | REST e WebSocket | Externa | Inalteradas: nenhuma mudança de contrato é necessária |

---

### Considerações de escalabilidade e disponibilidade
Abordagem geral
- Escala horizontal por instâncias sem estado próprio, com o estado efêmero externalizado e o durável já compartilhado
- O gargalo esperado passa a ser o pool do PostgreSQL somado ao número de instâncias, o que exige revisar `POOL_SIZE` em conjunto com a contagem de réplicas em vez de por instância

Técnicas aplicadas
- Externalização de contadores com expiração nativa, que preserva a semântica de janela sem varredura
- Distribuição de difusão e presença sem alteração de código
- Implantação com substituição gradual, possível somente depois do aglomerado: com uma instância, toda implantação derruba todas as conexões

Meta de disponibilidade
- Hipótese: 99.9% mensal para as superfícies externas depois do aglomerado, ante os 99.5% assumidos hoje para o WebSocket em instância única
- Hipótese: nenhuma queda de conexões durante implantação, uma vez que a substituição gradual seja possível

---

### Segurança
Autenticação
- Inalterada. A verificação de token é local e não exige coordenação

Autorização
- Inalterada. A autorização de conversa é consulta ao PostgreSQL, que já é compartilhado, e este é o motivo pelo qual a correção de acesso não depende da topologia

Proteção de dados
- A distribuição Erlang precisa ficar restrita à rede privada, com cookie tratado como segredo
- Hipótese: TLS na distribuição caso os nós atravessem fronteira de rede não confiável

Gestão de segredos
- O cookie de distribuição passa a ser um segredo novo, com o mesmo tratamento de `JWT_SECRET`
- Hipótese: credencial do armazenamento compartilhado injetada pelo orquestrador

---

### Observabilidade
Logs
- Todo log passa a precisar do identificador do nó, sem o qual uma investigação em múltiplas instâncias não é reconstruível

Métricas
- Necessárias e hoje inexistentes: conexões por nó, tamanho do aglomerado, partições detectadas, latência do armazenamento compartilhado, rejeições por teto de envio
- A lacuna já registrada em HLD-01, de as métricas só existirem no LiveDashboard em desenvolvimento, passa de inconveniente a bloqueio: com múltiplas instâncias não há onde olhar

Tracing
- Ausente, e o custo da ausência cresce com a topologia, já que uma requisição pode envolver mais de um nó

Dashboards e alertas
- Alertas mínimos sugeridos: tamanho do aglomerado diferente do esperado, partição de rede, latência do armazenamento compartilhado, distribuição desigual de conexões entre nós

---

### Riscos arquiteturais e mitigação
#### Replicar antes de externalizar o estado efêmero
- **Probabilidade:** alta
- **Impacto:** é o modo de falha mais provável, porque a segunda instância parece funcionar. Difusão e presença passam a funcionar assim que há aglomerado, e nada indica que teto de envio, throttle de login e revogação não acompanharam. Na prática o teto de envio vira 20 por 10 s por instância, o throttle de login tolera o dobro ou o triplo de tentativas, e um logout deixa de valer nas instâncias que não o atenderam
- **Mitigação:**
  - Tratar a externalização dos três estados como pré requisito da segunda instância, não como melhoria posterior
  - Registrar em ADR a restrição de instância única enquanto ela valer
  - Adicionar verificação de inicialização que falhe alto se houver mais de um nó no aglomerado com os contadores ainda locais
- **Plano de contingência:** reduzir para uma instância imediatamente ao detectar divergência de teto

#### Não existe caminho de construção para produção
- **Probabilidade:** alta
- **Impacto:** a imagem atual é de desenvolvimento, com `MIX_ENV=dev` e `mix phx.server`. Não há release, nome de nó nem cookie, então nem o aglomerado nem uma operação de produção de instância única são possíveis a partir dela. Também significa que código de desenvolvimento, incluindo o recarregador e as rotas do LiveDashboard, é o que rodaria
- **Mitigação:**
  - Construir imagem de release em `MIX_ENV=prod`, com estágio de compilação separado
  - Definir nome de nó e cookie por variável de ambiente
  - Confirmar que `:dev_routes` fica desligado na imagem de produção
- **Plano de contingência:** manter a implantação restrita a ambientes não produtivos até que o release exista

#### Aglomerado com partição de rede
- **Probabilidade:** média
- **Impacto:** nós separados por partição continuam aceitando conexões e escrevendo no banco, mas param de difundir entre si; dois participantes em lados opostos deixam de ver as mensagens um do outro em tempo real, embora o histórico permaneça correto e completo para ambos
- **Mitigação:**
  - Monitorar o tamanho do aglomerado e alertar sobre divergência do esperado
  - Manter o histórico como fonte de verdade e a reconciliação por releitura, o que já é o desenho atual
  - Documentar no contrato do cliente que reconexão exige refetch
- **Plano de contingência:** degradação assumida e temporária para o tempo real, com o histórico intacto; retirar do balanceador os nós isolados

#### Armazenamento compartilhado no caminho de cada envio
- **Probabilidade:** média
- **Impacto:** o teto de envio passa a exigir uma ida à rede por mensagem, trocando uma operação de ETS em microssegundos por uma chamada sujeita a latência e indisponibilidade; se ele cair, é preciso decidir entre bloquear todos os envios ou liberar todos
- **Mitigação:**
  - Definir explicitamente o comportamento na falha, com a recomendação de liberar, coerente com a escolha atual de reiniciar zerando as janelas
  - Manter um teto local como segunda camada, que sozinho é frouxo mas limita o pior caso durante a indisponibilidade
  - Medir a latência dessa chamada como métrica de primeira classe
- **Plano de contingência:** desligar o teto compartilhado e voltar ao contador local, aceitando o teto multiplicado até o restabelecimento

---

### ADRs e próximos passos
ADRs associados
- Nenhum ADR registrado. A natureza local ao nó de cada estado está descrita nos `moduledoc` de `ApiWeb.RateLimiter`, `ApiWeb.LoginThrottle` e `Api.TokenRevocation`, sempre com a observação de que perder o estado falha na direção segura

Decisões pendentes
- Registrar em ADR que instância única é restrição declarada de implantação, e não omissão
- Decidir se a revogação de token migra para estado compartilhado ou é eliminada pelo encurtamento do TTL definido em HLD-03; as duas opções resolvem o mesmo risco com custos muito diferentes
- Escolher a estratégia de descoberta do aglomerado conforme o orquestrador de destino
- Definir o comportamento do teto de envio quando o armazenamento compartilhado estiver indisponível

Próximos passos
- Construir a imagem de release de produção, que é pré requisito de todo o resto
- Exportar as métricas de telemetria fora do LiveDashboard, o que HLD-01 já pede e esta topologia torna obrigatório
- Externalizar os três contadores antes de qualquer aumento de réplicas
- Só então introduzir formação de aglomerado e validar difusão e presença entre nós com teste de integração de dois nós
