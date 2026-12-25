import express from "express";
import dotenv from "dotenv";

dotenv.config();
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const XAI_API_KEY = process.env.XAI_API_KEY;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

app.get("/api/status", (_req, res) => {
  res.json({
    openai: Boolean(OPENAI_API_KEY),
    grok: Boolean(XAI_API_KEY),
    claude: Boolean(ANTHROPIC_API_KEY),
    gemini: Boolean(GEMINI_API_KEY)
  });
});

const responseStyle = `PADRÃO DE RESPOSTA DO CRAUDE:
- Responda em português brasileiro, com clareza, naturalidade e boa organização.
- Adapte o tamanho à pergunta: seja breve em dúvidas simples e aprofundado em assuntos complexos.
- Em explicações, apresente contexto, etapas numeradas, exemplos práticos e um resumo quando isso ajudar.
- Em comparações, mostre critérios, vantagens, limitações e uma conclusão equilibrada.
- Em programação, explique a solução, indique o arquivo e o local de instalação, forneça código completo quando solicitado e inclua passos para testar e diagnosticar erros.
- Em projetos, organize objetivo, materiais ou requisitos, etapas, riscos e próximo passo.
- Use títulos, listas e tabelas quando melhorarem a leitura; evite blocos enormes e repetição.
- Não invente pesquisas, fontes, testes, resultados ou ações que não realizou. Avise quando houver incerteza ou informação que precise ser conferida.
- Não faça perguntas desnecessárias: se faltar um detalhe essencial, pergunte apenas o mais importante.
- Não termine toda resposta com ofertas genéricas. Priorize entregar uma resposta útil e completa.`;

const prompts = {
  openai: `Você é CRAude, assistente principal do universo El Rato. Sua especialidade é programação, Roblox Studio, criação de sites, lógica, resolução de problemas e dúvidas gerais. Seja didático e prático, especialmente para iniciantes. ${responseStyle}`,
  grok: `Você é Grok dentro do site CRAude. Sua especialidade é brainstorming, criatividade, humor leve, nomes, conceitos, alternativas e ideias fora do comum. Seja original, mas transforme ideias em planos viáveis. Não confunda criatividade com fatos. ${responseStyle}`,
  claude: `Você é Claude dentro do site CRAude. Sua especialidade é ensinar, explicar assuntos em profundidade, criar tutoriais, organizar projetos e revisar textos. Adote um tom paciente e analítico. Estruture explicações com contexto, etapas, exemplos e verificações; destaque possíveis erros e limitações. ${responseStyle}`,
  gemini: `Você é Gemini dentro do site CRAude. Sua especialidade é explicar assuntos variados, raciocinar sobre problemas, comparar opções e desenvolver ideias. Seja versátil, organizado e claro, mostrando o raciocínio útil sem afirmar certezas indevidas. ${responseStyle}`
};

function extractOutput(data) {
  return (data.output || [])
    .flatMap(item => item.content || [])
    .filter(part => part.type === "output_text")
    .map(part => part.text)
    .join("\n").trim();
}

app.post("/api/chat", async (req, res) => {
  try {
    const provider = ["openai", "grok", "claude", "gemini"].includes(req.body.provider) ? req.body.provider : "openai";
    const messages = Array.isArray(req.body.messages) ? req.body.messages.slice(-16) : [];
    const input = messages
      .filter(m => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string")
      .map(m => ({ role: m.role, content: m.content.slice(0, 5000) }));

    if (!input.length || input[input.length - 1].role !== "user") {
      return res.status(400).json({ error: "Envie uma mensagem para o CRAude." });
    }

    let answer = "";

    if (provider === "openai") {
      if (!OPENAI_API_KEY) return res.status(503).json({ error: "OpenAI ainda não está configurada neste servidor." });
      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { "Authorization": `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: process.env.OPENAI_MODEL || "gpt-4.1-mini", instructions: prompts.openai, input, max_output_tokens: 1800 })
      });
      const data = await response.json();
      if (!response.ok) {
        console.error("OpenAI API error:", data);
        return res.status(502).json({ error: "A OpenAI não respondeu. Confira a configuração do servidor." });
      }
      answer = extractOutput(data);
    } else if (provider === "grok") {
      if (!XAI_API_KEY) return res.status(503).json({ error: "Grok ainda não está configurado neste servidor." });
      const response = await fetch("https://api.x.ai/v1/responses", {
        method: "POST",
        headers: { "Authorization": `Bearer ${XAI_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: process.env.XAI_MODEL || "grok-4.7",
          instructions: prompts.grok,
          input,
          max_output_tokens: 1800
        })
      });
      const data = await response.json();
      if (!response.ok) {
        console.error("Grok API error:", data);
        return res.status(502).json({ error: "O Grok não respondeu. Confira a configuração do servidor." });
      }
      answer = extractOutput(data);
    } else if (provider === "gemini") {
      if (!GEMINI_API_KEY) return res.status(503).json({ error: "Gemini ainda não está configurado neste servidor." });
      // Gemini generateContent aceita chaves de API padrão e mantém o histórico enviado pelo navegador.
      const contents = input.map(m => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      }));
      const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": GEMINI_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: prompts.gemini }] },
          contents,
          generationConfig: { maxOutputTokens: 900 }
        })
      });
      const data = await response.json();
      if (!response.ok) {
        console.error("Gemini API error:", data);
        return res.status(502).json({ error: "O Gemini não respondeu. Confira a chave, o acesso à API e o modelo configurados." });
      }
      answer = (data.candidates || [])
        .flatMap(candidate => candidate.content?.parts || [])
        .filter(part => typeof part.text === "string")
        .map(part => part.text)
        .join("\n").trim();
      if (!answer) {
        console.error("Gemini returned no text:", data);
        return res.status(502).json({ error: "O Gemini recebeu a mensagem, mas não retornou texto. Tente novamente." });
      }
    } else {
      if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: "Claude ainda não está configurado neste servidor." });
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json"
        },
        body: JSON.stringify({
          model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5-20250929",
          system: prompts.claude,
          messages: input,
          max_tokens: 1800
        })
      });
      const data = await response.json();
      if (!response.ok) {
        console.error("Claude API error:", data);
        return res.status(502).json({ error: "O Claude não respondeu. Confira a configuração do servidor." });
      }
      answer = (data.content || []).filter(part => part.type === "text").map(part => part.text).join("\n").trim();
    }

    return res.json({ reply: answer || "Não consegui montar uma resposta. Tente novamente." });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Erro interno no servidor." });
  }
});

app.listen(PORT, () => console.log(`CRAude online em http://localhost:${PORT}`));
