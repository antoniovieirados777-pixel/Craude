# CRAude — projeto completo

Este pacote contém um site com:
- interface responsiva para celular e computador;
- chat conectado ao servidor;
- integração real com a API da OpenAI (a chave fica apenas no servidor);
- personalidade do CRAude, contexto de El Gato, 10 agentes e NPC Rato/Gato do Mercado Rataria.

## O que ainda precisa ser feito para ficar público
O projeto está pronto para rodar, mas não está publicado na internet e precisa de uma chave de API e hospedagem. A chave/API pode ter custos de uso.

## Rodar no computador
1. Instale Node.js 18 ou superior.
2. Extraia o ZIP e abra a pasta `craude-real`.
3. No terminal, execute `npm install`.
4. Copie `.env.example` para `.env`.
5. Coloque sua chave no campo `OPENAI_API_KEY` do `.env`. **Nunca compartilhe esse arquivo nem coloque a chave no HTML.**
6. Execute `npm start`.
7. Abra `http://localhost:3000`.

## Publicar
Hospede o projeto em um serviço que aceite Node.js (por exemplo, Render ou Railway). Configure as variáveis de ambiente `OPENAI_API_KEY` e, opcionalmente, `OPENAI_MODEL`. Não envie o arquivo `.env` ao repositório.

## Importante
- Este projeto não cria nem altera jogos diretamente no Roblox.
- O chat usa a API real quando a chave e o servidor estiverem configurados.
- Como o usuário é menor de idade, peça ajuda a um responsável para configurar conta, chave, hospedagem e possíveis pagamentos.
- Para um site público, adicione autenticação, limites de uso e proteção contra abuso antes de divulgar.
