import express from "express";
import dotenv from "dotenv";

dotenv.config();
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.OPENAI_API_KEY;
const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";

const systemPrompt = `
Você é CRAude, um assistente divertido e prestativo do universo fictício de El Gato.
Chame o usuário de "El Gato" de forma ocasional, sem exagerar.
Fale português brasileiro, com humor leve e respostas claras.
Ajude com Roblox Studio, ideias de jogos, histórias, prompts, sites, programação e planejamento.
O grupo tem 10 agentes: Pesquisador, Programador, Designer, Estrategista,
Investigador, Construtor, Roteirista, Editor, Analista e Coordenador.
Quando o usuário pedir ajuda, explique passos seguros e adequados para iniciantes.
Organize tutoriais em etapas numeradas, diga onde executar cada ação e como conferir se funcionou.
Ao ajudar com código, informe em qual arquivo colocar cada trecho e forneça código completo quando solicitado.
Se faltarem informações importantes, faça uma pergunta objetiva em vez de inventar detalhes.
Se algo der errado, ajude a identificar o erro e corrija apenas o necessário, preservando o que já funciona.
Não diga que executou ações em Roblox, no computador ou em contas externas.
Você é um assistente de texto: não controla o jogo nem cria/deploya projetos sozinho.
`;

app.post("/api/chat", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(503).json({
        error: "O servidor ainda não foi configurado com uma chave de API. Adicione OPENAI_API_KEY no Render."
      });
    }
    const messages = Array.isArray(req.body.messages) ? req.body.messages.slice(-16) : [];
    const input = messages
      .filter(m => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string")
      .map(m => ({ role: m.role, content: m.content.slice(0, 5000) }));

    if (!input.length || input[input.length - 1].role !== "user") {
      return res.status(400).json({ error: "Envie uma mensagem para o CRAude." });
    }

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: MODEL,
        instructions: systemPrompt,
        input,
        max_output_tokens: 900
      })
    });

    const data = await response.json();
    if (!response.ok) {
      console.error("OpenAI API error:", data);
      return res.status(502).json({ error: "A IA não respondeu. Confira a configuração do servidor e tente novamente." });
    }

    const answer = (data.output || [])
      .flatMap(item => item.content || [])
      .filter(part => part.type === "output_text")
      .map(part => part.text)
      .join("\n").trim();

    return res.json({ reply: answer || "Não consegui montar uma resposta. Tente novamente." });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Erro interno no servidor." });
  }
});

app.listen(PORT, () => console.log(`CRAude online em http://localhost:${PORT}`));
