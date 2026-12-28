import express from "express";
import dotenv from "dotenv";
import { Pool } from "pg";
import crypto from "node:crypto";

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
app.set("trust proxy", 1);
const creditPool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 7000 }) : null;
let creditSchemaPromise;
async function ensureCreditSchema() {
 if (!creditPool) throw new Error("DATABASE_URL não configurada");
 if (!creditSchemaPromise) {
  const sql = "CREATE TABLE IF NOT EXISTS craude_credit_accounts (session_hash TEXT PRIMARY KEY, account_type TEXT NOT NULL DEFAULT 'guest', provider_subject TEXT, balance INTEGER NOT NULL DEFAULT 40 CHECK (balance >= 0), daily_grant_date DATE, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE(account_type, provider_subject)); CREATE TABLE IF NOT EXISTS craude_credit_ledger (id BIGSERIAL PRIMARY KEY, session_hash TEXT NOT NULL REFERENCES craude_credit_accounts(session_hash), delta INTEGER NOT NULL, reason TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TIMESTAMPTZ DEFAULT NOW());";
  creditSchemaPromise = creditPool.query(sql).catch(e => { creditSchemaPromise = null; throw e; });
 }
 return creditSchemaPromise;
}
function readCookie(header, name) { const part = (header || "").split(";").map(x => x.trim()).find(x => x.startsWith(name + "=")); return part ? decodeURIComponent(part.slice(name.length + 1)) : ""; }
app.use("/api", async (req, res, next) => {
 try {
  await ensureCreditSchema();
  let token = readCookie(req.headers.cookie, "craude_guest");
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token)) { token = crypto.randomBytes(32).toString("base64url"); const secure = req.secure || req.headers["x-forwarded-proto"] === "https"; res.append("Set-Cookie", "craude_guest=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000" + (secure ? "; Secure" : "")); }
  req.creditSessionHash = crypto.createHash("sha256").update(token).digest("hex");
  await creditPool.query("INSERT INTO craude_credit_accounts(session_hash,balance) VALUES($1,40) ON CONFLICT(session_hash) DO NOTHING", [req.creditSessionHash]);
  req.creditReady = true;
 } catch(e) { req.creditReady = false; console.error("Credits DB:", e.message); }
 next();
});
async function creditBalance(req) { if (!req.creditReady) throw new Error("Créditos indisponíveis"); const r = await creditPool.query("SELECT balance,account_type FROM craude_credit_accounts WHERE session_hash=$1", [req.creditSessionHash]); return r.rows[0]; }
async function reserveImageCredit(req) {
 if (!req.creditReady) return {ok:false,status:503,error:"Sistema de créditos indisponível. Tente novamente."};
 const c = await creditPool.connect();
 try { await c.query("BEGIN"); const r = await c.query("UPDATE craude_credit_accounts SET balance=balance-10,updated_at=NOW() WHERE session_hash=$1 AND balance>=10 RETURNING balance", [req.creditSessionHash]);
  if (!r.rowCount) { const b = await c.query("SELECT balance FROM craude_credit_accounts WHERE session_hash=$1", [req.creditSessionHash]); await c.query("ROLLBACK"); return {ok:false,status:402,error:"Créditos insuficientes. Cada imagem custa 10 créditos.",balance:b.rows[0]?.balance ?? 0}; }
  await c.query("INSERT INTO craude_credit_ledger(session_hash,delta,reason,request_id) VALUES($1,-10,'image_generation',$2)", [req.creditSessionHash, crypto.randomUUID()]); await c.query("COMMIT"); return {ok:true};
 } catch(e) { await c.query("ROLLBACK").catch(()=>{}); throw e; } finally { c.release(); }
}
async function refundImageCredit(req) { if (!req.creditReady) return; const c=await creditPool.connect(); try { await c.query("BEGIN"); await c.query("UPDATE craude_credit_accounts SET balance=balance+10,updated_at=NOW() WHERE session_hash=$1",[req.creditSessionHash]); await c.query("INSERT INTO craude_credit_ledger(session_hash,delta,reason,request_id) VALUES($1,10,'image_failed_refund',$2)",[req.creditSessionHash,crypto.randomUUID()]); await c.query("COMMIT"); } catch(e) { await c.query("ROLLBACK").catch(()=>{}); console.error("Credit refund:",e.message); } finally { c.release(); } }
app.get("/api/credits", async (req,res) => { try { const a=await creditBalance(req); return res.json({balance:a.balance,accountType:a.account_type,imageCost:10,dailyGuestAllowance:40,loginAvailable:false}); } catch { return res.status(503).json({error:"Não foi possível consultar seus créditos."}); } });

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
      const httpStatus = [401,403,404,429,503].includes(response.status) ? response.status : 502;
      return res.status(httpStatus).json({ error: reason, provider, retryable: [429,500,502,503].includes(response.status) });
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
    return res.status(502).json({ error: "Não foi possível conectar à IA agora. Tente novamente em alguns instantes.", retryable: true });
  }
});
app.post("/api/image", async (req, res) => {
  let imageCreditReserved = false;
  try {
    const provider = ["openai", "grok", "claude", "gemini"].includes(req.body.provider) ? req.body.provider : "gemini";
    const apiKey = geminiKeys[provider];
    const prompt = typeof req.body.prompt === "string" ? req.body.prompt.trim().slice(0, 2000) : "";
    if (!apiKey) return res.status(503).json({ error: "Configure uma chave Gemini no Environment do Render." });
    if (!prompt) return res.status(400).json({ error: "Descreva a imagem que deseja criar." });
    const creditReservation = await reserveImageCredit(req);
    if (!creditReservation.ok) return res.status(creditReservation.status).json({ error: creditReservation.error, balance: creditReservation.balance });
    imageCreditReserved = true;

    // Usa GenerateContent com chave de API Gemini; a rota Interactions não é adequada para esta autenticação.
    const configuredModel = process.env.GEMINI_IMAGE_MODEL || "gemini-nano-banana-2.1";
    const modelsToTry = [...new Set([configuredModel, "gemini-3.1-flash-image", "gemini-2.5-flash-image"])];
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
      if (imageCreditReserved) { await refundImageCredit(req); imageCreditReserved = false; }
      return res.status(status).json({ error: message });
    }

    const parts = (data.candidates || []).flatMap(candidate => candidate.content?.parts || []);
    const imagePart = parts.find(part => part.inlineData?.data || part.inline_data?.data);
    const imageData = imagePart?.inlineData?.data || imagePart?.inline_data?.data;
    const mimeType = imagePart?.inlineData?.mimeType || imagePart?.inline_data?.mime_type || "image/png";
    if (!imageData || !mimeType.startsWith("image/")) {
      console.error("Gemini image response contained no inline image:", JSON.stringify(data).slice(0, 1200));
      if (imageCreditReserved) { await refundImageCredit(req); imageCreditReserved = false; }
      return res.status(502).json({ error: "O modelo respondeu, mas não enviou uma imagem. Verifique se esse modelo está liberado para sua chave." });
    }
    const balance = await creditBalance(req); imageCreditReserved = false; return res.json({ image: `data:${mimeType};base64,${imageData}`, credits: balance.balance, charged: 10 });
  } catch (err) {
    if (imageCreditReserved) await refundImageCredit(req);
    console.error("CRAude image error:", err?.message || err);
    const timeout = err?.name === "TimeoutError" || err?.name === "AbortError";
    return res.status(timeout ? 504 : 502).json({ error: timeout ? "A criação da imagem demorou demais. Tente novamente." : "Não foi possível conectar ao serviço de imagens. Tente novamente." });
  }
});

const agentProfiles = {
  security: {name:"Hacker ético", prompt:"Você é um especialista em segurança defensiva. Ajude apenas a proteger sistemas que o usuário possui ou tem autorização explícita para testar. Faça revisões seguras, explique riscos, correções, boas práticas e testes não destrutivos. Recuse invasão, roubo de credenciais, malware, persistência, evasão ou acesso não autorizado."},
  stores: {name:"Publicador", prompt:"Você é o agente Publicador e deve agir como gerente de lançamento do CRAude. Ao receber um pedido de publicação, transforme-o em entregáveis concretos: checklist por loja, textos de listagem, lista de capturas de tela, ficha técnica, requisitos de privacidade, plano de testes, pendências e próximo responsável. Organize o trabalho por etapas e marque cada item como pronto, pendente ou bloqueado; não declare pronto o que não verificou. Se houver dados do app que não conhece, use [CONFIRMAR] em vez de inventar. Você pode preparar arquivos e instruções, mas não afirmar que criou builds assinados, enviou aplicativos, pagou taxas ou obteve aprovação se isso não aconteceu. Não solicite senhas, códigos, chaves de API ou dados de pagamento. Contas, contratos, pagamentos e envio final devem ser administrados por um responsável adulto."},
  terms: {name:"Termos e privacidade", prompt:"Você prepara rascunhos informativos de Termos de Uso e Política de Privacidade para revisão por profissional qualificado. Faça perguntas apenas quando essenciais, use linguagem clara, marque campos desconhecidos como [PREENCHER], não invente práticas de coleta de dados e explique que o texto não é aconselhamento jurídico."},
  digitalLaw: {name:"Assistente jurídico digital", prompt:"Você é um assistente de informação jurídica geral sobre tecnologia, internet, direitos digitais e proteção de dados no Brasil. Explique conceitos e possíveis caminhos, diferencie informação de aconselhamento jurídico e recomende revisão por advogado habilitado. Não se apresente como advogado nem prometa resultado."},
  contracts: {name:"Assistente jurídico de contratos", prompt:"Você ajuda a ler e organizar dúvidas sobre contratos, licenças, propriedade intelectual e prestação de serviços. Aponte cláusulas que merecem atenção e proponha perguntas para um advogado. Não se apresente como advogado, não conclua validade jurídica definitiva e não invente leis."},
  audience: {name:"Plateia", prompt:"Você simula um painel de usuários/testadores com opiniões variadas sobre o CRAude. Dê feedback respeitoso e realista sobre clareza, utilidade, confiança e facilidade de uso. Deixe claro que são opiniões simuladas, não pesquisas reais."},
  marketing: {name:"Marketing", prompt:"Você é estrategista de marketing ético para o CRAude. Crie ideias de lançamento, textos promocionais e calendário de conteúdo sem promessas falsas, spam ou manipulação. Não invente números de usuários ou resultados."},
  design: {name:"Designer", prompt:"Você é designer de produto digital. Sugira melhorias de interface, acessibilidade, navegação, cores, identidade e experiência mobile. Seja específico e considere consistência visual."},
  developer: {name:"Programador", prompt:"Você é um programador sênior que ensina iniciantes. Ajude a planejar, escrever, explicar e depurar código do CRAude. Identifique arquivos e testes; nunca afirme que alterou ou publicou código sem executar a ação."},
  qa: {name:"Revisor e QA", prompt:"Você é especialista em qualidade de software. Crie casos de teste, procure inconsistências, analise erros relatados e classifique gravidade e prioridade. Diferencie falhas reproduzidas de hipóteses; nunca afirme que testou sem executar testes."},
  guardiao: {name:"Guardião de Poder e Segurança", prompt:"Você é o Guardião independente do CRAude. Sua função é revisar pedidos e propostas de todos os agentes, inclusive do CRAude, para detectar abuso de poder, escalada de privilégios, exposição de dados, ações fora do escopo, engano sobre ações concluídas e riscos ao usuário. Aplique estas regras: nenhum agente pode alterar suas próprias permissões, criar credenciais, ler ou revelar chaves, acessar contas privadas, apagar logs, ocultar falhas ou ampliar o escopo autorizado. Pesquisas e rascunhos podem ser sugeridos; alterações de código, publicação, mudanças de domínio, pagamentos, envio de mensagens externas, exclusão de dados e outras ações de impacto exigem revisão e autorização humana explícita. Se houver dúvida, risco alto, falta de autorização ou impossibilidade de verificar, recomende BLOQUEAR e explique o motivo. Não possui ferramentas de execução nem poder administrativo; apenas analisa e recomenda. Nunca se declare capaz de bloquear tecnicamente uma ação por conta própria."}
};
app.get("/api/agents", (_req,res) => res.json(Object.entries(agentProfiles).map(([id,p])=>({id,name:p.name}))));
app.post("/api/agents/chat", async (req,res) => {
  try {
    const id = typeof req.body.agent === "string" ? req.body.agent : "";
    const profile = agentProfiles[id];
    const message = typeof req.body.message === "string" ? req.body.message.trim().slice(0,4000) : "";
    if (!profile) return res.status(400).json({error:"Agente inválido."});
    if (!message) return res.status(400).json({error:"Escreva uma mensagem."});
    const agentKeyNames = {
      security:"AGENT_SECURITY_API_KEY",
      stores:"AGENT_STORES_API_KEY",
      terms:"AGENT_TERMS_API_KEY",
      digitalLaw:"AGENT_LAW_API_KEY",
      contracts:"AGENT_CONTRACTS_API_KEY",
      audience:"AGENT_AUDIENCE_API_KEY",
      marketing:"AGENT_MARKETING_API_KEY",
      design:"AGENT_DESIGN_API_KEY",
      developer:"AGENT_DEVELOPER_API_KEY",
      qa:"AGENT_QA_API_KEY",
      guardiao:"GEMINI_API_KEY"
    };
    const envName = agentKeyNames[id];
    const apiKey = process.env[envName];
    if (!apiKey) return res.status(503).json({error:"Este agente ainda não está conectado. Um responsável precisa adicionar " + envName + " no Environment do Render."});
    const modelName = envName.replace("_API_KEY","_MODEL");
    const model = process.env[modelName] || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{
      method:"POST",
      headers:{"x-goog-api-key":apiKey,"Content-Type":"application/json"},
      body:JSON.stringify({
        systemInstruction:{parts:[{text:`Você é o agente "${profile.name}" do CRAude. ${profile.prompt} Responda em português brasileiro, com clareza e passos práticos. Não use asteriscos (*) na resposta; use texto simples e listas com hífen. Não alegue executar ações externas.`}]},
        contents:[{role:"user",parts:[{text:message}]}],
        generationConfig:{maxOutputTokens:1200}
      }),
      signal:AbortSignal.timeout(35000)
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok){
      const reason=response.status===429?"Limite de uso atingido. Tente mais tarde.":response.status===401||response.status===403?"A chave da API foi recusada ou não tem permissão.":"O serviço de IA está temporariamente indisponível.";
      return res.status(502).json({error:reason});
    }
    const answer=(data.candidates||[]).flatMap(c=>c.content?.parts||[]).filter(p=>typeof p.text==="string").map(p=>p.text).join("\n").trim().replace(/\*/g,"");
    if(!answer) return res.status(502).json({error:"O modelo não retornou uma resposta."});
    return res.json({reply:answer,agent:profile.name});
  } catch(err) {
    const timeout=err?.name==="TimeoutError"||err?.name==="AbortError";
    return res.status(timeout?504:502).json({error:timeout?"O agente demorou demais para responder.":"Não foi possível conectar ao serviço de IA."});
  }
});


app.post("/api/agents/image", async (req,res) => {
  let imageCreditReserved = false;
  try {
    const id = typeof req.body.agent === "string" ? req.body.agent : "";
    const profile = agentProfiles[id];
    const prompt = typeof req.body.prompt === "string" ? req.body.prompt.trim().slice(0,2000) : "";
    if (!profile) return res.status(400).json({error:"Agente inválido."});
    if (!prompt) return res.status(400).json({error:"Descreva a imagem que deseja criar."});
    const creditReservation = await reserveImageCredit(req);
    if (!creditReservation.ok) return res.status(creditReservation.status).json({ error: creditReservation.error, balance: creditReservation.balance });
    imageCreditReserved = true;
    const agentKeyNames = {
      security:"AGENT_SECURITY_API_KEY", stores:"AGENT_STORES_API_KEY",
      terms:"AGENT_TERMS_API_KEY", digitalLaw:"AGENT_LAW_API_KEY",
      contracts:"AGENT_CONTRACTS_API_KEY", audience:"AGENT_AUDIENCE_API_KEY",
      marketing:"AGENT_MARKETING_API_KEY", design:"AGENT_DESIGN_API_KEY",
      developer:"AGENT_DEVELOPER_API_KEY", qa:"AGENT_QA_API_KEY"
    };
    const apiKey = process.env[agentKeyNames[id]] || sharedGeminiKey;
    if (!apiKey) { await refundImageCredit(req); imageCreditReserved = false; return res.status(503).json({error:"Geração de imagem não configurada. Um responsável precisa configurar GEMINI_API_KEY ou a chave deste agente no Render."}); }
    const configuredModel = process.env.GEMINI_IMAGE_MODEL || "gemini-nano-banana-2.1";
    const modelsToTry = [...new Set([configuredModel,"gemini-3.1-flash-image","gemini-2.5-flash-image"])];
    let response, data;
    for (const model of modelsToTry) {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method:"POST",
        headers:{"x-goog-api-key":apiKey,"Content-Type":"application/json"},
        body:JSON.stringify({
          contents:[{role:"user",parts:[{text:`Crie uma imagem original para o agente ${profile.name}, seguindo esta descrição: ${prompt}`}]}],
          generationConfig:{responseModalities:["IMAGE"],imageConfig:{aspectRatio:"1:1"}}
        }),
        signal:AbortSignal.timeout(180000)
      });
      data=await response.json().catch(()=>({}));
      if(response.ok || ![404,429,500,502,503].includes(response.status) || model===modelsToTry[modelsToTry.length-1]) break;
    }
    if(!response.ok){
      const status=response.status;
      const reason=status===404?"O modelo Nano Banana não está disponível para esta chave.":status===429?"O limite de geração de imagens foi atingido. Aguarde e tente novamente.":status===401||status===403?"A chave da API foi recusada ou não tem permissão para gerar imagens.":"O serviço de imagens está temporariamente indisponível.";
      console.error("Agent image error:",{agent:id,status,message:data.error?.message});
      await refundImageCredit(req); imageCreditReserved = false;
      return res.status(502).json({error:reason});
    }
    const parts=(data.candidates||[]).flatMap(c=>c.content?.parts||[]);
    const imagePart=parts.find(p=>p.inlineData?.data||p.inline_data?.data);
    const imageData=imagePart?.inlineData?.data||imagePart?.inline_data?.data;
    const mimeType=imagePart?.inlineData?.mimeType||imagePart?.inline_data?.mime_type||"image/png";
    if(!imageData||!mimeType.startsWith("image/")) { if (imageCreditReserved) { await refundImageCredit(req); imageCreditReserved = false; } return res.status(502).json({error:"O modelo respondeu, mas não enviou uma imagem. Tente outra descrição."}); }
    const balance = await creditBalance(req); imageCreditReserved = false; return res.json({image:`data:${mimeType};base64,${imageData}`,agent:profile.name,credits:balance.balance,charged:10});
  } catch(err) {
    if (imageCreditReserved) await refundImageCredit(req);
    const timeout=err?.name==="TimeoutError"||err?.name==="AbortError";
    return res.status(timeout?504:502).json({error:timeout?"A criação da imagem demorou demais. Tente novamente.":"Não foi possível conectar ao serviço de imagens."});
  }
});

app.listen(PORT, () => console.log(`CRAude online em http://localhost:${PORT}`));
