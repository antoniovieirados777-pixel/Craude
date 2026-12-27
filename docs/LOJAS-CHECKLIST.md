# CRAude — plano de lançamento nas lojas

Este documento acompanha o estado conhecido do repositório. Não representa envio ou aprovação pelas lojas.

## Estado atual

- [x] Site publicado em https://craude.onrender.com
- [x] Dependências do Capacitor 8 declaradas em `package.json`
- [x] Configuração base em `capacitor.config.ts` (`appId: com.craude.mobile`, `appName: CRAude`, `webDir: public`)
- [ ] Projeto nativo Android gerado e testado
- [ ] Projeto nativo iOS gerado e testado
- [ ] Integração nativa testada com as rotas de API do servidor
- [ ] Build Android de lançamento assinado (AAB)
- [ ] Build iOS de distribuição assinado (archive/IPA pelo fluxo oficial)
- [ ] Ícones, screenshots e materiais finais revisados
- [ ] Política de privacidade e termos confirmados com as práticas reais do app
- [ ] Classificação etária e declarações de dados preenchidas corretamente
- [ ] Testes em dispositivos reais concluídos
- [ ] Conta Google Play Console do responsável configurada
- [ ] Conta Apple Developer do responsável configurada
- [ ] Envio e revisão feitos nas contas oficiais

## Bloqueios técnicos antes de gerar builds

1. Conferir o comportamento do frontend em ambiente Capacitor: chamadas `/api/*`, navegação, links externos, permissões e armazenamento.
2. Definir a estratégia de conexão com o backend HTTPS do CRAude e validar CORS/autenticação/limites de uso.
3. Gerar os projetos nativos com Capacitor e executar testes em Android e iOS.
4. Configurar assinatura e identificadores finais nos ambientes de build; não guardar certificados, senhas ou chaves privadas no Git.
5. Validar o fluxo completo de chat, agentes e geração de imagem nos dispositivos.

## Materiais de listagem — rascunho

**Nome:** CRAude

**Descrição curta (rascunho):** Assistente digital com chats especializados e ferramentas para organizar ideias, estudos e projetos.

**Descrição completa (rascunho):**
CRAude reúne assistentes digitais com diferentes especialidades para ajudar a explicar assuntos, desenvolver ideias, apoiar tarefas de programação, revisar projetos e organizar etapas de trabalho. As respostas são geradas por inteligência artificial e podem conter erros; confira informações importantes antes de tomar decisões.

**Recursos a descrever somente após validação:**
- Conversas com assistentes de diferentes especialidades.
- Área com dez agentes especializados.
- Geração de imagens, condicionada à disponibilidade e configuração do serviço.
- Interface adaptada para dispositivos móveis.

## Privacidade e segurança — pendente de confirmação

Não preencher declarações de coleta/compartilhamento de dados por suposição. O responsável pelo app deve confirmar:
- quais dados de conta e conversa são coletados;
- se mensagens ou imagens são enviadas a provedores de IA;
- retenção, exclusão e logs;
- serviços de análise, cookies e terceiros;
- canal de contato e procedimento para solicitações de privacidade.

## Responsabilidades

O agente Publicador pode preparar textos, listas de verificação e apontar pendências. O agente Programador pode preparar alterações de código. O agente Revisor/QA pode propor e executar testes somente quando houver ambiente e ferramentas disponíveis. Nenhum agente deve afirmar que enviou, assinou, pagou ou obteve aprovação sem comprovação.

A criação/gestão de contas de desenvolvedor, aceitação de contratos, pagamentos, assinatura e envio final devem ser realizados por um responsável adulto autorizado. Nunca compartilhe senhas, códigos de verificação, chaves de API ou certificados privados no chat ou no repositório.
