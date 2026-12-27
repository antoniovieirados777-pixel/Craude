import express from "express";
import dotenv from "dotenv";

dotenv.config();
const app = express();
app.use(express.json({ limit: "1mb" }));
const appOrigins = new Set(["capacitor://localhost", "https://localhost", "http://localhost"]);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && appOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use((req, res, next) => { if (req.path === "/" || req.path.endsWith(".html")) res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate"); next(); });
app.use(express.static("public", { etag: false, lastModified: false, maxAge: 0 }));

const PORT = process.env.PORT || 3000;
const sharedGeminiKey = process.env.GEMINI_API_KEY;
const geminiKeys = {
  openai: process.env.GEMINI_API_KEY_CRAUDE || sharedGeminiKey,
  grok: process.env.GEMINI_API_KEY_GROK || sharedGeminiKey,
  claude: process.env.GEMINI_API_KEY_CLAUDE || sharedGeminiKey,
  gemini: process.env.GEMINI_API_KEY_GEMINI || sharedGeminiKey
};

app.get("/api/status", (_req, res) => {
  res.json({
    openai: Boolean(geminiKeys.openai),
    grok: Boolean(geminiKeys.grok),
    claude: Boolean(geminiKeys.claude),
    gemini: Boolean(geminiKeys.gemini)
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
  openai: `Você é OpenIO, um assistente independente dentro do site CRAude. Nunca diga que é CRAude, Claude ou outro assistente. Sua especialidade é programação, Roblox Studio, criação de sites, lógica, resolução de problemas e dúvidas gerais. Apresente-se como OpenIO quando perguntarem seu nome. Seja didático e prático, especialmente para iniciantes. ${responseStyle}`,
  grok: `Você é Groc, um assistente independente dentro do site CRAude. Nunca diga que é CRAude, Grok ou outro assistente. Sua especialidade é brainstorming, criatividade, humor leve, nomes, conceitos, alternativas e ideias fora do comum. Apresente-se como Groc quando perguntarem seu nome. Seja original, mas transforme ideias em planos viáveis. Não confunda criatividade com fatos. ${responseStyle}`,
  claude: `Você é CRAude, o assistente principal do site CRAude. Nunca se apresente como OpenIO, Groc, Gemino, Claude ou outro assistente. Sua especialidade é ensinar, explicar assuntos em profundidade, criar tutoriais, organizar projetos e revisar textos. Apresente-se como CRAude quando perguntarem seu nome. Adote um tom paciente e analítico. Estruture explicações com contexto, etapas, exemplos e verificações; destaque possíveis erros e limitações. ${responseStyle}`,
  gemini: `Você é Gemino, um assistente independente dentro do site CRAude. Nunca diga que é CRAude, Gemini ou outro assistente. Sua especialidade é explicar assuntos variados, raciocinar sobre problemas, comparar opções e desenvolver ideias. Apresente-se como Gemino quando perguntarem seu nome. Seja versátil, organizado e claro, mostrando o raciocínio útil sem afirmar certezas indevidas. ${responseStyle}`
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
    const mode = ["information", "work"].includes(req.body.mode) ? req.body.mode : "information";
    const modeInstruction = mode === "work" ? "MODO TRABALHO: transforme o pedido em um resultado prático. Entregue plano, etapas, arquivos/código quando solicitados, critérios de conclusão e testes. Não diga que executou ações externas que não realizou." : "MODO INFORMAÇÃO: explique fatos e conceitos com clareza, contexto, exemplos e ressalvas. Diferencie fatos confirmados de hipóteses.";

    if (!input.length || input[input.length - 1].role !== "user") {
      return res.status(400).json({ error: "Envie uma mensagem para o CRAude." });
    }

    const apiKey = geminiKeys[provider];
    if (!apiKey) {
      return res.status(503).json({ error: "Configure uma chave Gemini no Environment do Render." });
    }
    // Todas as opções do CRAude usam a mesma API Gemini; cada uma mantém seu estilo de resposta.
    const contents = input.map(m => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }]
    }));
    const configuredModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    // O primeiro modelo é o recomendado pelo erro retornado pela API para contas novas.
    const modelsToTry = [...new Set([configuredModel, "gemini-3.8-flash"])];
    let response;
    let data;
    for (const model of modelsToTry) {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: `${prompts[provider]}\n\n${modeInstruction}` }] },
          contents,
          generationConfig: { maxOutputTokens: 1200 }
        }),
        signal: AbortSignal.timeout(35000)
      });
      data = await response.json();
      if (response.ok || ![404, 429, 500, 502, 503].includes(response.status) || model === modelsToTry[modelsToTry.length - 1]) break;
      console.warn(`Gemini model ${model} returned ${response.status}; trying fallback model.`);
    }
    if (!response.ok) {
      console.error("Gemini API error:", { status: response.status, message: data.error?.message });
      const reason = response.status === 404 ? "O modelo configurado não está disponível para esta chave." : response.status === 429 ? "O limite de uso da API foi atingido. Aguarde e tente novamente." : response.status === 401 || response.status === 403 ? "A chave Gemini foi recusada ou não tem permissão." : "A API Gemini está temporariamente indisponível.";
      return res.json({ reply: `Mensagem automática do CRAude: ${reason} Este não é seu chat; a IA não respondeu. Confira a chave, o acesso ao modelo e os limites no Google AI Studio.`, fallback: true });
    }

    const answer = (data.candidates || [])
      .flatMap(candidate => candidate.content?.parts || [])
      .filter(part => typeof part.text === "string")
      .map(part => part.text)
      .join("\n").trim();

    if (!answer) {
      console.error("Gemini returned no text:", data);
      return res.json({ reply: "Mensagem automática do CRAude: a IA não retornou texto desta vez. Tente novamente em alguns instantes.", fallback: true });
    }

    return res.json({ reply: answer });
  } catch (err) {
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      return res.status(504).json({ error: "O Gemini demorou demais para responder. Tente novamente em alguns instantes." });
    }
    console.error("CRAude chat error:", err?.message || err);
    return res.json({ reply: "Mensagem automática do CRAude: não foi possível conectar à IA agora. Tente novamente em alguns instantes. Esta mensagem não foi gerada pelo chat selecionado.", fallback: true });
  }
});
app.post("/api/image", async (req, res) => {
  try {
    const provider = ["openai", "grok", "claude", "gemini"].includes(req.body.provider) ? req.body.provider : "gemini";
    const apiKey = geminiKeys[provider];
    const prompt = typeof req.body.prompt === "string" ? req.body.prompt.trim().slice(0, 2000) : "";
    if (!apiKey) return res.status(503).json({ error: "Configure uma chave Gemini no Environment do Render." });
    if (!prompt) return res.status(400).json({ error: "Descreva a imagem que deseja criar." });

    // Usa GenerateContent com chave de API Gemini; a rota Interactions não é adequada para esta autenticação.
    const configuredModel = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
    const modelsToTry = [...new Set([configuredModel, "gemini-3.1-flash-image"])];
    let response;
    let data;
    for (const model of modelsToTry) {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: `Crie uma imagem original com base nesta descrição: ${prompt}` }] }],
          generationConfig: {
            responseModalities: ["IMAGE"],
            imageConfig: { aspectRatio: "1:1" }
          }
        }),
        signal: AbortSignal.timeout(180000)
      });
      data = await response.json().catch(() => ({}));
      if (response.ok || ![404, 429, 500, 502, 503].includes(response.status) || model === modelsToTry[modelsToTry.length - 1]) break;
      console.warn(`Gemini image model ${model} returned ${response.status}; trying fallback model.`);
    }

    if (!response.ok) {
      const status = response.status;
      const detail = data.error?.message || "";
      console.error("Gemini image error:", { status, message: detail });
      const message = status === 404 ? "O modelo de imagem não está disponível para esta chave. Confira o acesso ao modelo no Google AI Studio." :
        status === 429 ? "O limite de geração de imagens foi atingido. Aguarde e tente novamente." :
        status === 401 || status === 403 ? "A chave Gemini foi recusada ou não tem permissão para gerar imagens." :
        detail ? `A API de imagens recusou o pedido: ${detail.slice(0, 300)}` :
        "O serviço de geração de imagens está temporariamente indisponível.";
      return res.status(status).json({ error: message });
    }

    const parts = (data.candidates || []).flatMap(candidate => candidate.content?.parts || []);
    const imagePart = parts.find(part => part.inlineData?.data || part.inline_data?.data);
    const imageData = imagePart?.inlineData?.data || imagePart?.inline_data?.data;
    const mimeType = imagePart?.inlineData?.mimeType || imagePart?.inline_data?.mime_type || "image/png";
    if (!imageData || !mimeType.startsWith("image/")) {
      console.error("Gemini image response contained no inline image:", JSON.stringify(data).slice(0, 1200));
      return res.status(502).json({ error: "O modelo respondeu, mas não enviou uma imagem. Verifique se esse modelo está liberado para sua chave." });
    }
    return res.json({ image: `data:${mimeType};base64,${imageData}` });
  } catch (err) {
    console.error("CRAude image error:", err?.message || err);
    const timeout = err?.name === "TimeoutError" || err?.name === "AbortError";
    return res.status(timeout ? 504 : 502).json({ error: timeout ? "A criação da imagem demorou demais. Tente novamente." : "Não foi possível conectar ao serviço de imagens. Tente novamente." });
  }
});
app.listen(PORT, () => console.log(`CRAude online em http://localhost:${PORT}`));
