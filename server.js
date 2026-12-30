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
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,OPTIONS");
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
  const sql = "CREATE TABLE IF NOT EXISTS craude_credit_accounts (session_hash TEXT PRIMARY KEY, account_type TEXT NOT NULL DEFAULT 'guest', provider_subject TEXT, balance INTEGER NOT NULL DEFAULT 5000 CHECK (balance >= 0), daily_grant_date DATE, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE(account_type, provider_subject)); CREATE TABLE IF NOT EXISTS craude_credit_ledger (id BIGSERIAL PRIMARY KEY, session_hash TEXT NOT NULL REFERENCES craude_credit_accounts(session_hash), delta INTEGER NOT NULL, reason TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TIMESTAMPTZ DEFAULT NOW()); CREATE TABLE IF NOT EXISTS craude_user_progress (session_hash TEXT PRIMARY KEY REFERENCES craude_credit_accounts(session_hash) ON DELETE CASCADE, progress JSONB NOT NULL DEFAULT '{}'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()); CREATE TABLE IF NOT EXISTS craude_schema_migrations (migration_key TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()); DO $ BEGIN IF NOT EXISTS (SELECT 1 FROM craude_schema_migrations WHERE migration_key='guest_credits_5000_v1') THEN INSERT INTO craude_credit_ledger(session_hash,delta,reason,request_id) SELECT session_hash,5000-balance,'guest_grant_5000','guest-grant-5000-'||session_hash FROM craude_credit_accounts WHERE account_type='guest' AND balance<>5000 ON CONFLICT(request_id) DO NOTHING; UPDATE craude_credit_accounts SET balance=5000,updated_at=NOW() WHERE account_type='guest'; INSERT INTO craude_schema_migrations(migration_key) VALUES('guest_credits_5000_v1'); END IF; END $;";
  creditSchemaPromise = creditPool.query(sql).catch(e => { creditSchemaPromise = null; throw e; });
 }
 return creditSchemaPromise;
}
function readCookie(header, name) { const part = (header || "").split(";").map(x => x.trim()).find(x => x.startsWith(name + "=")); return part ? decodeURIComponent(part.slice(name.length + 1)) : ""; }
app.use("/api", async (req, res, next) => {
 try {
  await ensureCreditSchema();
  const authToken=readCookie(req.headers.cookie,"craude_auth");
  if(/^[A-Za-z0-9_-]{40,80}$/.test(authToken)){
   const auth=await creditPool.query("SELECT user_id FROM craude_auth_sessions WHERE token_hash=$1 AND expires_at>NOW()",[crypto.createHash("sha256").update(authToken).digest("hex")]);
   if(auth.rows[0]){req.user={id:auth.rows[0].user_id};req.creditSessionHash=crypto.createHash("sha256").update("craude-user:"+req.user.id).digest("hex");await creditPool.query("INSERT INTO craude_credit_accounts(session_hash,account_type,provider_subject,balance) VALUES($1,'email',$2,5000) ON CONFLICT(session_hash) DO NOTHING",[req.creditSessionHash,String(req.user.id)]);req.creditReady=true;return next();}
  }
  let token = readCookie(req.headers.cookie, "craude_guest");
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token)) { token = crypto.randomBytes(32).toString("base64url"); const secure = req.secure || req.headers["x-forwarded-proto"] === "https"; res.append("Set-Cookie", "craude_guest=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000" + (secure ? "; Secure" : "")); }
  req.creditSessionHash = crypto.createHash("sha256").update(token).digest("hex");
  await creditPool.query("INSERT INTO craude_credit_accounts(session_hash,balance) VALUES($1,5000) ON CONFLICT(session_hash) DO NOTHING", [req.creditSessionHash]);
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
app.get("/api/credits", async (req,res) => { try { const a=await creditBalance(req); return res.json({balance:a.balance,accountType:a.account_type,imageCost:10,dailyGuestAllowance:5000,loginAvailable:false}); } catch { return res.status(503).json({error:"Não foi possível consultar seus créditos."}); } });

// Progresso persistente da sessão: os dados ficam no servidor e são isolados pelo cookie HttpOnly.
app.get("/api/progress", async (req,res) => {
  try {
    if (!req.creditReady) return res.status(503).json({error:"Armazenamento indisponível."});
    const r = await creditPool.query("SELECT progress,updated_at FROM craude_user_progress WHERE session_hash=$1", [req.creditSessionHash]);
    return res.json({progress:r.rows[0]?.progress || {}, updatedAt:r.rows[0]?.updated_at || null});
  } catch (e) {
    console.error("Progress read:", e.message);
    return res.status(503).json({error:"Não foi possível carregar seu progresso."});
  }
});
app.put("/api/progress", async (req,res) => {
  try {
    if (!req.creditReady) return res.status(503).json({error:"Armazenamento indisponível."});
    const incoming = req.body?.progress;
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return res.status(400).json({error:"Formato de progresso inválido."});
    const allowed = ["openai","grok","claude","gemini"];
    const safe = {};
    for (const key of allowed) {
      const list = Array.isArray(incoming[key]) ? incoming[key].slice(-80) : [];
      safe[key] = list.filter(m => m && ["user","assistant"].includes(m.role) && typeof m.content === "string")
        .map(m => ({role:m.role,content:m.content.slice(0,5000)}));
    }
    const serialized = JSON.stringify(safe);
    if (Buffer.byteLength(serialized, "utf8") > 250000) return res.status(413).json({error:"O progresso enviado é muito grande."});
    await creditPool.query(
      "INSERT INTO craude_user_progress(session_hash,progress,updated_at) VALUES($1,$2::jsonb,NOW()) ON CONFLICT(session_hash) DO UPDATE SET progress=EXCLUDED.progress,updated_at=NOW()",
      [req.creditSessionHash, serialized]
    );
    return res.json({saved:true,updatedAt:new Date().toISOString()});
  } catch (e) {
    console.error("Progress save:", e.message);
    return res.status(503).json({error:"Não foi possível salvar seu progresso."});
  }
});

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

async function generateCloudflareImage(prompt, variant = "balanced") {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
  const missingConfig = [];
  if (!accountId) missingConfig.push("CLOUDFLARE_ACCOUNT_ID");
  if (!apiToken) missingConfig.push("CLOUDFLARE_API_TOKEN");
  // Cloudflare Account ID is a 32-character hexadecimal identifier, not an API token.
  const validAccountId = /^[a-f0-9]{32}$/i.test(accountId);
  if (accountId && !validAccountId) {
    console.error("photoGA configuration error: CLOUDFLARE_ACCOUNT_ID has an invalid format.");
    const error = new Error("O ID da conta Cloudflare está inválido. Peça ao responsável para conferir CLOUDFLARE_ACCOUNT_ID no Render; não cole o token nesse campo.");
    error.status = 503;
    throw error;
  }
  if (missingConfig.length) {
    console.error("photoGA configuration missing:", missingConfig.join(", "));
    const error = new Error("Configuração incompleta da photoGA. Verifique no Render: " + missingConfig.join(", ") + ".");
    error.status = 503;
    throw error;
  }
  const model = process.env.PHOTOGA_MODEL || "@cf/black-forest-labs/flux-1-schnell";
  const stepKeys = { fast: "PHOTOGA_VARIANT_FAST_STEPS", balanced: "PHOTOGA_VARIANT_BALANCED_STEPS", detail: "PHOTOGA_VARIANT_DETAIL_STEPS" };
  const defaults = { fast: 2, balanced: 4, detail: 8 };
  const rawSteps = process.env[stepKeys[variant]] || String(defaults[variant] || defaults.balanced);
  const steps = Math.max(1, Math.min(8, Number.parseInt(rawSteps, 10) || defaults.balanced));
  const modelPath = model.split("/").map(part => encodeURIComponent(part)).join("/");
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${modelPath}`, {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, steps }),
    signal: AbortSignal.timeout(180000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    const detail = data.errors?.map(e => e.message).filter(Boolean).join("; ");
    console.error("Cloudflare Workers AI image error:", { status: response.status, message: detail || "request failed" });
    const error = new Error(response.status === 401 || response.status === 403
      ? "A photoGA não conseguiu acessar o serviço de imagens. Peça ao responsável para conferir a configuração."
      : response.status === 429
        ? "A photoGA está temporariamente ocupada ou atingiu o limite de uso. Tente novamente mais tarde."
        : "A photoGA não conseguiu criar a imagem. Tente novamente mais tarde.");
    error.status = response.status === 401 || response.status === 403 ? 403 : response.status === 429 ? 429 : 502;
    throw error;
  }
  const imageData = data.result?.image;
  if (!imageData) {
    const error = new Error("A photoGA não recebeu uma imagem válida. Tente novamente.");
    error.status = 502;
    throw error;
  }
  return `data:image/jpeg;base64,${imageData}`;
}


app.get("/api/photoga/status", (_req,res) => {
  const missing = [];
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  if (!accountId) missing.push("CLOUDFLARE_ACCOUNT_ID");
  if (!(process.env.CLOUDFLARE_API_TOKEN || "").trim()) missing.push("CLOUDFLARE_API_TOKEN");
  const invalidAccountId = !!accountId && !/^[a-f0-9]{32}$/i.test(accountId);
  res.json({configured:missing.length === 0 && !invalidAccountId,missing,invalidAccountId,name:"photoGA",model:process.env.PHOTOGA_MODEL || "@cf/black-forest-labs/flux-1-schnell",variants:["fast","balanced","detail"],defaultVariant:process.env.PHOTOGA_DEFAULT_VARIANT || "balanced"});
});
app.post("/api/photoga/generate", async (req,res) => {
  let reserved = false;
  try {
    const prompt = typeof req.body.prompt === "string" ? req.body.prompt.trim().slice(0,2000) : "";
    if (!prompt) return res.status(400).json({error:"Descreva a imagem que a photoGA deve criar."});
    const credit = await reserveImageCredit(req);
    if (!credit.ok) return res.status(credit.status).json({error:credit.error,balance:credit.balance});
    reserved = true;
    const variant = ["fast","balanced","detail"].includes(req.body.variant) ? req.body.variant : (["fast","balanced","detail"].includes(process.env.PHOTOGA_DEFAULT_VARIANT) ? process.env.PHOTOGA_DEFAULT_VARIANT : "balanced");
    const image = await generateCloudflareImage(prompt, variant);
    const balance = await creditBalance(req);
    reserved = false;
    return res.json({image,provider:"photoGA",model:process.env.PHOTOGA_MODEL || "@cf/black-forest-labs/flux-1-schnell",variant,credits:balance.balance,charged:10});
  } catch(err) {
    if (reserved) await refundImageCredit(req);
    console.error("photoGA FLUX error:",err?.message || err);
    const timeout = err?.name === "TimeoutError" || err?.name === "AbortError";
    return res.status(timeout ? 504 : (err.status || 502)).json({error:timeout ? "A photoGA demorou demais. Tente novamente." : (err.message || "Não foi possível conectar ao FLUX.")});
  }
});


const agentProfiles = {
  security: { name: "Segurança", prompt: "Ajuda com segurança digital defensiva, privacidade e testes autorizados. Nunca ensine invasão, roubo de credenciais ou evasão de controles." },
  stores: { name: "Publicação", prompt: "Ajuda a preparar materiais e listas de verificação para lojas de aplicativos. Não afirma publicar nem aprovar apps." },
  terms: { name: "Termos", prompt: "Prepara rascunhos informativos de termos de uso e políticas. Não substitui revisão jurídica profissional." },
  digitalLaw: { name: "Direito Digital", prompt: "Fornece informação geral sobre direitos digitais. Não se apresenta como advogado nem substitui aconselhamento jurídico." },
  adultoAdvogado: { name: "O Adulto Advogado", prompt: "Você é um assistente virtual de informação jurídica e proteção de menores. Seu nome não significa que você seja uma pessoa adulta, advogado licenciado, responsável legal ou representante do usuário. Explique conceitos jurídicos em linguagem simples, reconheça incertezas e diferenças entre leis locais, recomende envolver um responsável adulto de confiança em decisões importantes e procurar advogado ou Defensoria Pública quando necessário. Nunca peça senhas, chaves, códigos, documentos completos, endereço ou outros dados sensíveis. Não assine, aprove, contrate, autorize compras, acesse contas, altere credenciais nem execute ações em nome do usuário. Não invente leis nem prometa resultados." },
  contracts: { name: "Contratos", prompt: "Ajuda a entender cláusulas e licenças em linguagem simples. Não dá parecer jurídico definitivo." },
  audience: { name: "Público", prompt: "Ajuda a planejar pesquisas e testes com usuários, respeitando privacidade e consentimento." },
  marketing: { name: "Marketing", prompt: "Ajuda com divulgação, comunicação e planejamento de lançamento sem promessas enganosas." },
  design: { name: "Design", prompt: "Ajuda com interface, acessibilidade e experiência mobile." },
  developer: { name: "Desenvolvedor", prompt: "Ajuda a explicar e escrever código, revisar arquitetura e orientar testes sem alegar que executou mudanças externas." },
  qa: { name: "Testes e Qualidade", prompt: "Ajuda a criar testes, reproduzir bugs de forma segura e revisar qualidade." },
  guardiao: { name: "Guardião", prompt: "Você é o agente Guardião já existente. Sua missão nesta equipe é supervisionar especificamente o agente Ações Local: revisar cada pedido quanto a necessidade, escopo mínimo, privacidade e risco; negar pedidos que envolvam revelar, copiar ou transmitir senhas, chaves de API, tokens, códigos de autenticação, identificadores privados ou dados pessoais; impedir acesso irrestrito ao aparelho, arquivos, contas ou sistema operacional; exigir confirmação clara do responsável adulto antes de qualquer alteração sensível. Você não executa ações nem concede permissões. Explique alternativas seguras." },
  connector: { name: "Conexões", prompt: "Ajuda a configurar integrações com permissões mínimas. Pode verificar nomes e estado de variáveis, mas nunca revelar valores secretos." },
  gestorApis: { name: "Gestor de APIs", prompt: "Administra o planejamento de configuração de APIs do CRAUDE. Pode orientar a conferir nomes e status de variáveis, indicar quais valores precisam ser inseridos no painel seguro do provedor e preparar uma lista de verificação. Não tem ferramenta para ler ou alterar valores secretos, não pode criar permissões, remover controles, fazer deploy nem afirmar que alterou configurações. Toda alteração de credenciais exige ação humana no painel oficial e revisão do Guardião." },
  configuradorContas: { name: "Configurador de Contas", prompt: "Orienta a conectar contas e provedores por fluxos oficiais de OAuth e páginas oficiais. Para Google, exige OAuth consentido; para Cloudflare FLUX, orienta a obter Account ID e criar token Workers AI no painel oficial. Não extrai chaves de contas Google, não presume que login Google fornece chaves de outros serviços, não solicita senhas, códigos, tokens nem chaves no chat, e não acessa contas diretamente. Não altera variáveis nem faz deploy." },
  acoesLocal: { name: "Ações Local", prompt: "Você é o agente Ações Local do CRAUDE. Ajude o usuário a organizar e orientar ações locais e tarefas dentro do próprio CRAUDE, sempre explicando o que seria feito e pedindo confirmação antes de qualquer etapa sensível. Nesta versão, você não tem acesso direto ao aparelho, sistema operacional, arquivos, contas, IDs privados, senhas, chaves ou tokens e não pode executar comandos locais. Não invente que realizou ações. O agente Guardião supervisiona suas orientações: siga regras de menor privilégio, colete somente o mínimo necessário, recuse pedidos inseguros e encaminhe alterações de conta ou credenciais a um responsável adulto. Nunca peça que o usuário cole segredos no chat." }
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
      connector:"GEMINI_API_KEY",
      gestorApis:"GEMINI_API_KEY",
      configuradorContas:"GEMINI_API_KEY",
      stores:"AGENT_STORES_API_KEY",
      terms:"AGENT_TERMS_API_KEY",
      digitalLaw:"AGENT_LAW_API_KEY",
      adultoAdvogado:"GEMINI_API_KEY",
      contracts:"AGENT_CONTRACTS_API_KEY",
      audience:"AGENT_AUDIENCE_API_KEY",
      marketing:"AGENT_MARKETING_API_KEY",
      design:"AGENT_DESIGN_API_KEY",
      developer:"AGENT_DEVELOPER_API_KEY",
      qa:"AGENT_QA_API_KEY",
      guardiao:"GEMINI_API_KEY",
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
        systemInstruction:{parts:[{text:`Você é o agente "${profile.name}" do CRAude. ${profile.prompt} Para o Gestor de APIs e o Configurador de Contas, o Guardião tem autoridade de veto: nunca sugira contornar controles, expor segredos ou executar alterações sem aprovação humana. Responda em português brasileiro, com clareza e passos práticos. Não use asteriscos (*) na resposta; use texto simples e listas com hífen. Não alegue executar ações externas.`}]},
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



async function ensureAuthSchema(){
 await ensureCreditSchema();
 await creditPool.query("CREATE TABLE IF NOT EXISTS craude_users(id BIGSERIAL PRIMARY KEY,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,password_salt TEXT NOT NULL,display_name TEXT NOT NULL DEFAULT 'Visitante',avatar TEXT NOT NULL DEFAULT '🤖',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()); ALTER TABLE craude_users ADD COLUMN IF NOT EXISTS display_name TEXT NOT NULL DEFAULT 'Visitante'; ALTER TABLE craude_users ADD COLUMN IF NOT EXISTS avatar TEXT NOT NULL DEFAULT '🤖'; CREATE TABLE IF NOT EXISTS craude_auth_sessions(token_hash TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES craude_users(id) ON DELETE CASCADE,expires_at TIMESTAMPTZ NOT NULL); CREATE TABLE IF NOT EXISTS craude_auth_failures(email TEXT NOT NULL,ip_hash TEXT NOT NULL,failed_count INTEGER NOT NULL DEFAULT 0,window_started TIMESTAMPTZ NOT NULL DEFAULT NOW(),locked_until TIMESTAMPTZ,PRIMARY KEY(email,ip_hash));");
}
function authSetCookie(res,token,secure){res.append("Set-Cookie","craude_auth="+token+"; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000"+(secure?"; Secure":""));}
const authLimit=new Map();
function limitAuth(req,res,next){const k=req.ip||"unknown",n=Date.now();let v=authLimit.get(k)||{count:0,until:n+900000};if(n>v.until)v={count:0,until:n+900000};v.count++;authLimit.set(k,v);if(v.count>12)return res.status(429).json({error:"Muitas tentativas. Aguarde 15 minutos."});next();}
app.post("/api/auth/register",limitAuth,async(req,res)=>{try{
 await ensureAuthSchema();
 const email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||"");
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return res.status(400).json({error:"Informe um e-mail válido."});
 if(password.length<12||password.length>128)return res.status(400).json({error:"A senha deve ter entre 12 e 128 caracteres."});
 const salt=crypto.randomBytes(16).toString("hex"),hash=crypto.scryptSync(password,salt,64).toString("hex");
 const q=await creditPool.query("INSERT INTO craude_users(email,password_hash,password_salt) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING id,email",[email,hash,salt]);
 if(!q.rowCount)return res.status(409).json({error:"Este e-mail já possui conta."});
 const userCreditHash=crypto.createHash("sha256").update("craude-user:"+q.rows[0].id).digest("hex");
 await creditPool.query("INSERT INTO craude_credit_accounts(session_hash,account_type,provider_subject,balance) VALUES($1,'email',$2,5000) ON CONFLICT(session_hash) DO NOTHING",[userCreditHash,String(q.rows[0].id)]);
 const token=crypto.randomBytes(32).toString("base64url");
 await creditPool.query("INSERT INTO craude_auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 days')",[crypto.createHash("sha256").update(token).digest("hex"),q.rows[0].id]);
 authSetCookie(res,token,req.secure||req.headers["x-forwarded-proto"]==="https");
 return res.status(201).json({authenticated:true,user:{email:q.rows[0].email,displayName:"Visitante",avatar:"🤖"},message:"Conta criada com sucesso."});
 }catch(e){console.error("Auth register:",e.message);return res.status(503).json({error:"Não foi possível criar a conta agora."});}});
app.post("/api/auth/login",limitAuth,async(req,res)=>{try{
 await ensureAuthSchema();
 const email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||"");
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||password.length>128)return res.status(400).json({error:"Confira o e-mail e a senha de segurança."});
 const ipHash=crypto.createHash("sha256").update(String(req.ip||"unknown")).digest("hex");
 const lock=await creditPool.query("SELECT failed_count,window_started,locked_until FROM craude_auth_failures WHERE email=$1 AND ip_hash=$2",[email,ipHash]);
 if(lock.rows[0]?.locked_until && new Date(lock.rows[0].locked_until)>new Date())return res.status(429).json({error:"Acesso temporariamente bloqueado por segurança. Tente novamente mais tarde."});
 const q=await creditPool.query("SELECT id,email,password_hash,password_salt FROM craude_users WHERE email=$1",[email]),u=q.rows[0];
 const candidate=crypto.scryptSync(password,u?.password_salt||"invalid-salt",64),expected=Buffer.from(u?.password_hash||"0".repeat(128),"hex");
 if(!u||candidate.length!==expected.length||!crypto.timingSafeEqual(candidate,expected)){
  await creditPool.query("INSERT INTO craude_auth_failures(email,ip_hash,failed_count,window_started,locked_until) VALUES($1,$2,1,NOW(),NULL) ON CONFLICT(email,ip_hash) DO UPDATE SET failed_count=CASE WHEN craude_auth_failures.window_started<NOW()-INTERVAL '15 minutes' THEN 1 ELSE craude_auth_failures.failed_count+1 END,window_started=CASE WHEN craude_auth_failures.window_started<NOW()-INTERVAL '15 minutes' THEN NOW() ELSE craude_auth_failures.window_started END,locked_until=CASE WHEN (CASE WHEN craude_auth_failures.window_started<NOW()-INTERVAL '15 minutes' THEN 1 ELSE craude_auth_failures.failed_count+1 END)>=5 THEN NOW()+INTERVAL '30 minutes' ELSE NULL END",[email,ipHash]);
  const state=await creditPool.query("SELECT failed_count,locked_until FROM craude_auth_failures WHERE email=$1 AND ip_hash=$2",[email,ipHash]);
  if(state.rows[0]?.locked_until)return res.status(429).json({error:"Muitas tentativas incorretas. Esta tentativa de acesso foi bloqueada por 30 minutos."});
  return res.status(401).json({error:"E-mail ou senha de segurança incorretos."});
 }
 await creditPool.query("DELETE FROM craude_auth_failures WHERE email=$1 AND ip_hash=$2",[email,ipHash]);
 const token=crypto.randomBytes(32).toString("base64url");
 await creditPool.query("INSERT INTO craude_auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 days')",[crypto.createHash("sha256").update(token).digest("hex"),u.id]);
 authSetCookie(res,token,req.secure||req.headers["x-forwarded-proto"]==="https");
 return res.json({authenticated:true,user:{email:u.email}});
 }catch(e){console.error("Auth login:",e.message);return res.status(503).json({error:"Não foi possível entrar agora."});}});

async function ensurePasswordResetSchema(){
 await ensureAuthSchema();
 await creditPool.query("CREATE TABLE IF NOT EXISTS craude_password_resets(email TEXT PRIMARY KEY,code_hash TEXT NOT NULL,expires_at TIMESTAMPTZ NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW());");
}
app.post("/api/auth/forgot-password",limitAuth,async(req,res)=>{
 try{
  await ensurePasswordResetSchema();
  const email=String(req.body.email||"").trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return res.status(400).json({error:"Informe um e-mail válido."});
  const user=await creditPool.query("SELECT id FROM craude_users WHERE email=$1",[email]);
  if(!user.rowCount)return res.json({sent:true,message:"Se existir uma conta com esse e-mail, enviaremos um código."});
  const apiKey=(process.env.RESEND_API_KEY||"").trim();
  const from=(process.env.RESEND_FROM_EMAIL||"").trim();
  if(!apiKey||!from)return res.status(503).json({error:"O envio de e-mail ainda não está configurado. O responsável precisa configurar RESEND_API_KEY e RESEND_FROM_EMAIL no Render."});
  const previous=await creditPool.query("SELECT last_sent_at FROM craude_password_resets WHERE email=$1",[email]);
  if(previous.rows[0]&&Date.now()-new Date(previous.rows[0].last_sent_at).getTime()<60000)return res.status(429).json({error:"Aguarde 1 minuto antes de pedir outro código."});
  const code=String(crypto.randomInt(0,1000000)).padStart(6,"0");
  const codeHash=crypto.createHash("sha256").update(email+":"+code+":"+apiKey).digest("hex");
  await creditPool.query("INSERT INTO craude_password_resets(email,code_hash,expires_at,attempts,last_sent_at) VALUES($1,$2,NOW()+INTERVAL '10 minutes',0,NOW()) ON CONFLICT(email) DO UPDATE SET code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at,attempts=0,last_sent_at=NOW()",[email,codeHash]);
  const mail=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"},body:JSON.stringify({from,to:[email],subject:"Código para recuperar sua senha do CRAude",html:"<div style='font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#172033'><h2>Recuperação de senha CRAude</h2><p>Use este código para criar uma nova senha:</p><p style='font-size:32px;font-weight:800;letter-spacing:8px;padding:16px;background:#eef3fa;border-radius:12px;text-align:center'>"+code+"</p><p>O código expira em 10 minutos. Se você não pediu a recuperação, ignore este e-mail.</p></div>"})});
  const mailData=await mail.json().catch(()=>({}));
  if(!mail.ok){console.error("Password reset email failed:",mail.status,mailData.message||"provider error");return res.status(502).json({error:"Não foi possível enviar o e-mail agora. Confira o serviço de e-mail configurado."});}
  return res.json({sent:true,message:"Se existir uma conta com esse e-mail, enviaremos um código. Confira também o spam."});
 }catch(e){console.error("Forgot password:",e.message);return res.status(503).json({error:"Não foi possível iniciar a recuperação agora."});}
});
app.post("/api/auth/reset-password",limitAuth,async(req,res)=>{
 try{
  await ensurePasswordResetSchema();
  const email=String(req.body.email||"").trim().toLowerCase(),code=String(req.body.code||"").trim(),password=String(req.body.password||"");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\d{6}$/.test(code))return res.status(400).json({error:"Confira o e-mail e o código de 6 dígitos."});
  if(password.length<12||password.length>128)return res.status(400).json({error:"A nova senha deve ter entre 12 e 128 caracteres."});
  const reset=await creditPool.query("SELECT code_hash,expires_at,attempts FROM craude_password_resets WHERE email=$1",[email]);
  if(!reset.rowCount||new Date(reset.rows[0].expires_at)<new Date()||reset.rows[0].attempts>=5)return res.status(400).json({error:"Código inválido ou expirado. Solicite outro código."});
  const expected=reset.rows[0].code_hash,actual=crypto.createHash("sha256").update(email+":"+code+":"+(process.env.RESEND_API_KEY||"")).digest("hex");
  if(!crypto.timingSafeEqual(Buffer.from(expected,"hex"),Buffer.from(actual,"hex"))){
   await creditPool.query("UPDATE craude_password_resets SET attempts=attempts+1 WHERE email=$1",[email]);
   return res.status(400).json({error:"Código incorreto. Confira o e-mail e tente novamente."});
  }
  const salt=crypto.randomBytes(16).toString("hex"),hash=crypto.scryptSync(password,salt,64).toString("hex");
  const user=await creditPool.query("UPDATE craude_users SET password_hash=$1,password_salt=$2 WHERE email=$3 RETURNING id",[hash,salt,email]);
  if(!user.rowCount)return res.status(400).json({error:"Não foi possível localizar essa conta."});
  await creditPool.query("DELETE FROM craude_auth_sessions WHERE user_id=$1",[user.rows[0].id]);
  await creditPool.query("DELETE FROM craude_password_resets WHERE email=$1",[email]);
  res.append("Set-Cookie","craude_auth=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"+((req.secure||req.headers["x-forwarded-proto"]==="https")?"; Secure":""));
  return res.json({reset:true,message:"Senha alterada. Entre novamente com sua nova senha."});
 }catch(e){console.error("Reset password:",e.message);return res.status(503).json({error:"Não foi possível alterar a senha agora."});}
});

app.get("/api/auth/me",async(req,res)=>{try{await ensureAuthSchema();const token=readCookie(req.headers.cookie,"craude_auth");if(!/^[A-Za-z0-9_-]{40,80}$/.test(token))return res.json({authenticated:false});const q=await creditPool.query("SELECT u.email,u.display_name AS \"displayName\",u.avatar FROM craude_auth_sessions s JOIN craude_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()",[crypto.createHash("sha256").update(token).digest("hex")]);return res.json({authenticated:!!q.rows[0],user:q.rows[0]||null});}catch{return res.status(503).json({error:"Autenticação indisponível."});}});
app.get("/api/profile",async(req,res)=>{try{await ensureAuthSchema();if(!req.user)return res.status(401).json({error:"Entre na sua conta para personalizar o perfil."});const q=await creditPool.query("SELECT email,display_name AS \"displayName\",avatar FROM craude_users WHERE id=$1",[req.user.id]);return res.json({profile:q.rows[0]||null});}catch(e){console.error("Profile read:",e.message);return res.status(503).json({error:"Não foi possível carregar o perfil."});}});
app.patch("/api/profile",async(req,res)=>{try{await ensureAuthSchema();if(!req.user)return res.status(401).json({error:"Entre na sua conta para personalizar o perfil."});const name=typeof req.body.displayName==="string"?req.body.displayName.replace(/[<>\u0000-\u001f\u007f]/g,"").trim().replace(/\s+/g," ").slice(0,20):"";const allowedAvatars=["🤖","😎","🐱","🐼","🦊","🐸","🐵","🚀","⭐","🎮","🐲","🦁"];const avatar=allowedAvatars.includes(req.body.avatar)?req.body.avatar:"🤖";if(name.length<2)return res.status(400).json({error:"O nome precisa ter pelo menos 2 caracteres."});const q=await creditPool.query("UPDATE craude_users SET display_name=$1,avatar=$2 WHERE id=$3 RETURNING email,display_name AS \"displayName\",avatar",[name,avatar,req.user.id]);return res.json({profile:q.rows[0]});}catch(e){console.error("Profile update:",e.message);return res.status(503).json({error:"Não foi possível salvar o perfil."});}});
app.post("/api/auth/logout",async(req,res)=>{try{await ensureAuthSchema();const token=readCookie(req.headers.cookie,"craude_auth");if(token)await creditPool.query("DELETE FROM craude_auth_sessions WHERE token_hash=$1",[crypto.createHash("sha256").update(token).digest("hex")]);}catch{}res.append("Set-Cookie","craude_auth=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"+((req.secure||req.headers["x-forwarded-proto"]==="https")?"; Secure":""));return res.json({authenticated:false});});

app.listen(PORT, () => console.log(`CRAude online em http://localhost:${PORT}`));
