# CRAude — preparação para Android e iOS

O CRAude agora tem a configuração inicial do Capacitor para gerar projetos nativos Android e iOS. O site continua hospedado em https://craude.onrender.com e o aplicativo empacota a interface localmente; as conversas e imagens usam a API hospedada.

## Requisitos

- Node.js 22 ou superior e npm.
- Android: Android Studio e Android SDK.
- iPhone: um Mac com Xcode instalado. A compilação iOS e o envio à App Store precisam do ambiente Apple.
- Um responsável adulto para as contas de desenvolvedor, contratos, pagamentos e envio às lojas.

## Gerar os projetos nativos

Na pasta raiz do repositório:

```bash
npm install
npx cap add android
npx cap add ios
npx cap sync
```

Os comandos `cap add` são executados uma vez por plataforma. Depois de alterações no site, execute `npx cap sync` novamente.

## Android

1. Execute `npx cap open android`.
2. No Android Studio, teste em emulador e em aparelho físico.
3. Gere um Android App Bundle (.aab) de release, com assinatura de publicação.
4. Um responsável adulto deverá revisar a ficha da loja, privacidade, classificação indicativa e requisitos da conta antes do envio.

## iOS

1. Em um Mac, execute `npx cap open ios`.
2. No Xcode, configure a equipe de assinatura e o identificador do aplicativo.
3. Teste em simulador e em iPhone real.
4. Gere um Archive e envie pelo fluxo oficial do Xcode/App Store Connect. Um responsável adulto deverá cuidar da conta e do envio.

## Antes de pedir aprovação

- Testar login (se vier a existir), chat, troca entre assistentes, geração de imagem, teclado, rotação, rede lenta e mensagens de erro.
- Publicar uma política de privacidade real, com contato de suporte e descrição correta dos dados enviados ao serviço de IA e do tratamento dos dados.
- Preparar ícones nos tamanhos exigidos, capturas de tela, descrição, categoria e classificação etária.
- Verificar os requisitos atuais de cada loja e preencher as declarações de privacidade e segurança de dados com informações verdadeiras.
- Acrescentar valor e experiência nativos úteis. Uma simples janela que apenas mostra um site pode não cumprir os critérios de qualidade/revisão da App Store.

## Estado

Esta configuração prepara o repositório, mas não gera por si só os arquivos assinados .aab/.ipa e não envia o aplicativo às lojas. A aprovação e publicação só acontecem depois da compilação, testes, assinatura, cadastro e análise das lojas.
