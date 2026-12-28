# CRAUDE — revisão inicial de segurança defensiva

**Escopo:** leitura estática dos arquivos `server.js`, `package.json`, `public/index.html` e `public/agentes.html` no repositório. Não foram realizados testes de invasão, varreduras externas ou testes dinâmicos. Isto não é uma certificação de segurança.

## Achados

### Alta prioridade — endpoints de IA sem controle de abuso visível
As rotas `POST /api/chat`, `POST /api/image`, `POST /api/agents/chat` e `POST /api/agents/image` não mostram autenticação, limitação de taxa, quotas por usuário/IP ou orçamento por chave no código analisado. O CORS restrito a algumas origens não impede chamadas diretas por scripts ou clientes HTTP. Como essas rotas podem consumir APIs pagas/limitadas, há risco de abuso e consumo inesperado de quota/custos.

**Recomendação:** implementar rate limiting no servidor, limites de tamanho e frequência por IP/sessão, limites de concorrência, proteção contra automação, quotas e alertas de orçamento no provedor. Não expor chaves no frontend. Revisar os limites com cuidado para não bloquear usuários legítimos.

### Alta prioridade — rotas de geração de imagem sem controle de custo visível
A geração de imagens permite pedidos longos (até 2.000 caracteres) e timeout de até 180 segundos, sem quota visível por usuário/IP.

**Recomendação:** impor limites de frequência, concorrência, tamanho de resposta, timeout e orçamento; registrar métricas sem armazenar conteúdo sensível desnecessário.

### Média prioridade — cabeçalhos de segurança
O servidor não mostra configuração explícita de cabeçalhos como Content-Security-Policy, X-Content-Type-Options, Referrer-Policy e Permissions-Policy.

**Recomendação:** avaliar Helmet e configurar cabeçalhos compatíveis com os recursos reais do site. Testar CSP em modo de relatório antes de aplicar política restritiva.

### Média prioridade — validação e observabilidade
Há validação básica de campos e limites de caracteres, mas não foi identificada uma política uniforme de validação de payload, tratamento de erros e monitoramento de abuso em todas as rotas.

**Recomendação:** validar esquemas e tipos, padronizar respostas, evitar retornar detalhes internos, adicionar monitoramento e alertas, e manter logs sem prompts, chaves ou dados pessoais desnecessários.

### Positivo — segredos no servidor
As chaves de API são lidas de variáveis de ambiente no servidor e não aparecem embutidas no HTML examinado. Manter esse padrão; nunca adicionar segredos ao GitHub ou ao frontend.

## Pendências antes da migração para Cloud Run
- [ ] Revisar permissões e acesso ao projeto Google Cloud.
- [ ] Armazenar chaves no Secret Manager ou mecanismo equivalente.
- [ ] Configurar rate limiting, quotas e alertas de orçamento.
- [ ] Definir autenticação ou outra estratégia de proteção contra abuso, se adequada ao produto.
- [ ] Configurar logs e retenção minimizando dados pessoais.
- [ ] Configurar cabeçalhos de segurança e validar CORS para os domínios efetivamente usados.
- [ ] Testar chat, agentes, imagens, limites e falhas em ambiente de homologação.
- [ ] Manter Render ativo até a validação completa do novo ambiente.

## Limitações
Esta análise é preliminar e baseada somente nos arquivos listados. Não confirma a configuração atual do Render, segredos, regras de rede, dependências transitivas, comportamento em produção, políticas dos fornecedores ou conformidade legal. Recomenda-se revisão profissional antes de tratar dados reais.
