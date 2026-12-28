# Hospedar o CRAude no Google Cloud Run

O projeto possui um servidor Node.js/Express (server.js) e pode ser executado em um contêiner.

## Antes de publicar
- Um responsável adulto deve criar/selecionar um projeto no Google Cloud.
- Ativar faturamento e as APIs necessárias (Cloud Run e Cloud Build).
- Criar o serviço no Cloud Run a partir deste repositório e escolher o Dockerfile da raiz.
- Configurar as variáveis secretas do CRAude no serviço, usando Secret Manager sempre que possível. Não coloque chaves no GitHub.

## Variáveis necessárias
Configure as mesmas variáveis que já existem no ambiente atual do Render, conforme as funções que serão usadas:
- GEMINI_API_KEY e/ou GEMINI_API_KEY_CRAUDE, GEMINI_API_KEY_GROK, GEMINI_API_KEY_CLAUDE, GEMINI_API_KEY_GEMINI
- GEMINI_MODEL (opcional)
- GEMINI_IMAGE_MODEL (opcional)
- Chaves individuais dos agentes: AGENT_SECURITY_API_KEY, AGENT_STORES_API_KEY, AGENT_TERMS_API_KEY, AGENT_LAW_API_KEY, AGENT_CONTRACTS_API_KEY, AGENT_AUDIENCE_API_KEY, AGENT_MARKETING_API_KEY, AGENT_DESIGN_API_KEY, AGENT_DEVELOPER_API_KEY, AGENT_QA_API_KEY
- Modelos individuais dos agentes, se usados: AGENT_SECURITY_MODEL, AGENT_STORES_MODEL, AGENT_TERMS_MODEL, AGENT_LAW_MODEL, AGENT_CONTRACTS_MODEL, AGENT_AUDIENCE_MODEL, AGENT_MARKETING_MODEL, AGENT_DESIGN_MODEL, AGENT_DEVELOPER_MODEL, AGENT_QA_MODEL

## Migração sem interromper o site atual
1. Publique primeiro um serviço de teste no Cloud Run com as variáveis necessárias.
2. Teste a página inicial, /api/status, chat, agentes e geração de imagens.
3. Só depois de um responsável confirmar que tudo funciona, configure o domínio personalizado e o DNS.
4. Mantenha o Render ativo até o domínio novo estar funcionando. Não apague o serviço antigo durante os testes.

O Dockerfile instala apenas dependências de produção e inicia npm start. O Cloud Run fornece a variável PORT automaticamente.
