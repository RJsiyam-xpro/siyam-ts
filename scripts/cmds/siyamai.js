const fs = require('fs-extra');
const path = require('path');
const vm = require('vm');
const os = require('os');
const axios = require('axios');

const CONFIG = {
  geminiKey: process.env.SIYAMAI_GEMINI_API_KEY || process.env.GEMINI_API_KEY || "AQ.Ab8RN6Kh2X5hDtnCZoRBBEAQoxtpidaKIME5ibMSyPSMjh9tHA",
  groqKey: process.env.GROQ_API_KEY || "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",
  hfKey: process.env.SIYAMAI_HUGGINGFACE_API_KEY || process.env.HF_TOKEN || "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",
  sambanovaKey: process.env.SIYAMAI_SAMBANOVA_API_KEY || process.env.SAMBANOVA_API_KEY || "5503ea04-d68b-421a-a029-cf5b96af2bab",
  cohereKey: process.env.SIYAMAI_COHERE_API_KEY || process.env.COHERE_API_KEY || "1a42jwdrgYVArLBjrfZvjC30foJH2vyKQGx3GkNg",
  cfToken: process.env.SIYAMAI_CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN || "Cfut_J0spwg6Gg0Yc3UzjKBeTkZPkgI9tRteq5ECYMwBV4dea3961",
  cfAccountId: process.env.SIYAMAI_CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || "777cc2cfa3ff72403bf9a4c5f0a70d88",
  openrouterKey: process.env.SIYAMAI_OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY || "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",
  owner: "𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍",
  header: "⚡ 𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍 𝐀𝐈 ⚡",
  footer: "𝐎𝐰𝐧𝐞𝐫: 𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍",
  border: "━━━━━━━━━━━━━━━━"
};

const COMMANDS_DIR = __dirname;
const BACKUP_DIR = path.join(COMMANDS_DIR, 'backups');
const CACHE_DIR = path.join(COMMANDS_DIR, 'cache');

const memoryStore = new Map();
const voiceModeThreads = new Set();
const commandUsage = new Map();
const unloadedCommands = new Map();
const processedEvents = new Map();
let autoHealTimer = null;

function formatBox(body) {
  return `${CONFIG.header}\n${CONFIG.border}\n${body}\n${CONFIG.border}\n${CONFIG.footer}`;
}

function isDuplicateEvent(event) {
  const mid = event?.messageID;
  if (!mid) return false;
  const now = Date.now();
  for (const [k, t] of processedEvents.entries()) {
    if (now - t > 20000) processedEvents.delete(k);
  }
  if (processedEvents.has(mid)) return true;
  processedEvents.set(mid, now);
  return false;
}

function isBotAdmin(senderID, role = 0) {
  if (Number(role) >= 2) return true;
  const uid = String(senderID);
  const mirai = global.config?.ADMINBOT || [];
  const goat = global.GoatBot?.config?.adminBot || [];
  return mirai.map(String).includes(uid) || goat.map(String).includes(uid);
}

function getRegistry() {
  if (global.GoatBot && global.GoatBot.commands) return global.GoatBot.commands;
  if (global.client && global.client.commands) return global.client.commands;
  return new Map();
}

function resolveCmdName(raw, fallback = "mod") {
  const clean = String(raw || "").replace(/\.js$/i, "").replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase();
  if (clean.length >= 2) return clean.slice(0, 12);
  return fallback + Math.floor(10 + Math.random() * 89);
}

async function replyText(api, event, message, text) {
  if (message && typeof message.reply === 'function') return message.reply(text);
  return api.sendMessage(text, event.threadID, event.messageID);
}

async function backupFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    await fs.ensureDir(BACKUP_DIR);
    await fs.copy(filePath, path.join(BACKUP_DIR, `${path.basename(filePath)}.${Date.now()}.bak`));
  } catch (e) {}
}

function verifyModuleCode(code, hint = "check") {
  new vm.Script(code, { filename: `${hint}.js` });
  fs.ensureDirSync(CACHE_DIR);
  const tmp = path.join(CACHE_DIR, `_tmp_${hint}_${Date.now()}.js`);
  try {
    fs.writeFileSync(tmp, code, 'utf8');
    delete require.cache[require.resolve(tmp)];
    const mod = require(tmp);
    delete require.cache[require.resolve(tmp)];
    fs.removeSync(tmp);
    const hasEntry = typeof mod?.onStart === 'function' || typeof mod?.run === 'function' || typeof mod?.onChat === 'function' || typeof mod?.handleEvent === 'function';
    if (!mod || !mod.config || !mod.config.name || !hasEntry) {
      return { valid: false, error: "config.name বা entry ফাংশন নেই" };
    }
    return { valid: true, mod };
  } catch (err) {
    try {
      delete require.cache[require.resolve(tmp)];
      fs.removeSync(tmp);
    } catch (e) {}
    return { valid: false, error: err.message };
  }
}

function reloadModule(filePath) {
  try {
    if (!fs.existsSync(filePath)) return false;
    delete require.cache[require.resolve(filePath)];
    const mod = require(filePath);
    if (mod?.config?.name) {
      const key = mod.config.name.toLowerCase();
      if (global.GoatBot?.commands) global.GoatBot.commands.set(key, mod);
      if (global.client?.commands) global.client.commands.set(mod.config.name, mod);
      return true;
    }
  } catch (e) {}
  return false;
}

async function callOpenAICompat(url, key, model, messages, isJson = false, extraHeaders = {}) {
  const payload = { model, messages, temperature: 0.7, max_tokens: 4096 };
  if (isJson) payload.response_format = { type: "json_object" };
  const res = await axios.post(url, payload, {
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extraHeaders },
    timeout: 35000
  });
  return res.data?.choices?.[0]?.message?.content || "";
}

async function callAI(messages, isJson = false) {
  const errors = [];
  const promptText = messages.map(m => `${m.role.toUpperCase()}: ${m.content}`).join("\n");

  if (CONFIG.openrouterKey) {
    for (const model of ["qwen/qwen3-coder:free", "deepseek/deepseek-chat-v3:free"]) {
      try {
        const out = await callOpenAICompat("https://openrouter.ai/api/v1/chat/completions", CONFIG.openrouterKey, model, messages, isJson, { "HTTP-Referer": "https://localhost", "X-Title": "SiyamAI" });
        if (out) return out;
      } catch (e) { errors.push(`OR:${e.response?.status || e.message}`); }
    }
  }

  if (CONFIG.groqKey) {
    for (const model of ["llama-3.3-70b-versatile", "qwen/qwen3-32b", "llama-3.1-8b-instant"]) {
      try {
        const out = await callOpenAICompat("https://api.groq.com/openai/v1/chat/completions", CONFIG.groqKey, model, messages, isJson);
        if (out) return out;
      } catch (e) { errors.push(`Groq:${e.response?.status || e.message}`); }
    }
  }

  if (CONFIG.sambanovaKey) {
    for (const model of ["Meta-Llama-3.3-70B-Instruct", "DeepSeek-R1-Distill-Llama-70B"]) {
      try {
        const out = await callOpenAICompat("https://api.sambanova.ai/v1/chat/completions", CONFIG.sambanovaKey, model, messages, isJson);
        if (out) return out;
      } catch (e) { errors.push(`Samba:${e.response?.status || e.message}`); }
    }
  }

  if (CONFIG.hfKey) {
    try {
      const out = await callOpenAICompat("https://router.huggingface.co/v1/chat/completions", CONFIG.hfKey, "Qwen/Qwen2.5-Coder-32B-Instruct", messages, false);
      if (out) return out;
    } catch (e) { errors.push(`HF:${e.response?.status || e.message}`); }
  }

  if (CONFIG.cfToken && CONFIG.cfAccountId) {
    for (const model of ["@cf/qwen/qwen2.5-coder-32b-instruct", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"]) {
      try {
        const res = await axios.post(
          `https://api.cloudflare.com/client/v4/accounts/${CONFIG.cfAccountId}/ai/run/${model}`,
          { messages },
          { headers: { Authorization: `Bearer ${CONFIG.cfToken}` }, timeout: 35000 }
        );
        const out = res.data?.result?.response;
        if (out) return typeof out === "string" ? out : JSON.stringify(out);
      } catch (e) { errors.push(`CF:${e.response?.status || e.message}`); }
    }
  }

  if (CONFIG.cohereKey) {
    try {
      const res = await axios.post(
        "https://api.cohere.com/v2/chat",
        { model: "command-a-03-2025", messages },
        { headers: { Authorization: `Bearer ${CONFIG.cohereKey}`, "Content-Type": "application/json" }, timeout: 35000 }
      );
      const out = res.data?.message?.content?.[0]?.text;
      if (out) return out;
    } catch (e) { errors.push(`Cohere:${e.response?.status || e.message}`); }
  }

  if (CONFIG.geminiKey && CONFIG.geminiKey.startsWith("AIza")) {
    for (const model of ["gemini-2.5-flash", "gemini-2.5-pro"]) {
      try {
        const res = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(CONFIG.geminiKey)}`,
          { contents: [{ parts: [{ text: promptText }] }], generationConfig: isJson ? { responseMimeType: "application/json" } : {} },
          { timeout: 35000 }
        );
        const out = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (out) return out;
      } catch (e) { errors.push(`Gemini:${e.response?.status || e.message}`); }
    }
  }

  throw new Error(errors.slice(0, 4).join(" | ") || "NO_PROVIDER_AVAILABLE");
}

async function repairCode(rawCode, fileName = "cmd.js") {
  const cleaned = String(rawCode || "").replace(/^```(?:javascript|js)?\n?/i, "").replace(/```$/i, "").trim();
  const sys = `Convert and repair this Node.js Messenger GoatBot/Mirai command.
Rules:
- author and credits MUST be "${CONFIG.owner}"
- NO inline // comments
- Valid module.exports with config and onStart/run
- Return ONLY raw JS code.`;
  const res = await callAI([{ role: "system", content: sys }, { role: "user", content: `File: ${fileName}\n${cleaned}` }]);
  return res.replace(/^```(?:javascript|js)?\n?/i, "").replace(/```$/i, "").trim();
}

async function scanAndHeal(autoFix = false) {
  const files = fs.readdirSync(COMMANDS_DIR).filter(f => f.endsWith('.js') && !f.startsWith('_tmp_') && f !== path.basename(__filename));
  const broken = [];
  const fixed = [];
  const failed = [];

  for (const file of files) {
    const full = path.join(COMMANDS_DIR, file);
    const code = fs.readFileSync(full, 'utf8');
    const check = verifyModuleCode(code, file.replace(/\.js$/i, ''));
    if (!check.valid) {
      broken.push({ file, error: check.error });
      if (autoFix) {
        try {
          await backupFile(full);
          const repaired = await repairCode(code, file);
          const recheck = verifyModuleCode(repaired, file.replace(/\.js$/i, ''));
          if (!recheck.valid) {
            failed.push(`${file} (${recheck.error})`);
            continue;
          }
          fs.writeFileSync(full, repaired, 'utf8');
          if (reloadModule(full)) fixed.push(file);
          else failed.push(`${file} (reload failed)`);
        } catch (err) {
          failed.push(`${file} (${err.message})`);
        }
      }
    }
  }
  return { total: files.length, broken, fixed, failed };
}

async function generateImage(prompt, api, event, message) {
  const cleanPrompt = encodeURIComponent(String(prompt || "aesthetic anime girl portrait").slice(0, 250));
  const url = `https://image.pollinations.ai/prompt/${cleanPrompt}?nologo=true`;
  await fs.ensureDir(CACHE_DIR);
  const filePath = path.join(CACHE_DIR, `img_${Date.now()}.jpg`);
  const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 45000 });
  fs.writeFileSync(filePath, Buffer.from(res.data));
  try {
    await api.sendMessage({ body: formatBox(`পিক তৈরি হয়েছে: ${prompt}`), attachment: fs.createReadStream(filePath) }, event.threadID, event.messageID);
  } finally {
    fs.remove(filePath).catch(() => {});
  }
}

async function sendSweetVoice(text, api, event) {
  const speech = String(text || "").replace(/[*_`#]/g, "").slice(0, 220);
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=bn&client=tw-ob&q=${encodeURIComponent(speech)}`;
  await fs.ensureDir(CACHE_DIR);
  const filePath = path.join(CACHE_DIR, `voice_${Date.now()}.mp3`);
  const res = await axios.get(url, { responseType: 'arraybuffer', headers: { "User-Agent": "Mozilla/5.0" }, timeout: 25000 });
  fs.writeFileSync(filePath, Buffer.from(res.data));
  try {
    await api.sendMessage({ attachment: fs.createReadStream(filePath) }, event.threadID, event.messageID);
  } finally {
    fs.remove(filePath).catch(() => {});
  }
}

async function uploadPaste(text) {
  try {
    const res = await axios.post("https://paste.rs/", text, { headers: { "Content-Type": "text/plain" }, timeout: 15000 });
    return String(res.data).trim();
  } catch (e) {
    return null;
  }
}

function getSystemStats() {
  const memUsed = ((os.totalmem() - os.freemem()) / (1024 ** 3)).toFixed(2);
  const memTotal = (os.totalmem() / (1024 ** 3)).toFixed(2);
  const upMin = Math.floor(process.uptime() / 60);
  return `RAM: ${memUsed}/${memTotal} GB | Uptime: ${upMin}m | Commands: ${getRegistry().size}`;
}

function startAutoHeal() {
  if (autoHealTimer) clearInterval(autoHealTimer);
  autoHealTimer = setInterval(() => {
    scanAndHeal(true).catch(() => {});
  }, 15 * 60 * 1000);
}

async function processBrain({ api, event, message, role, prompt }) {
  const admin = isBotAdmin(event.senderID, role);
  const replyBody = event.messageReply?.body || "";

  const intentSys = `Classify user intent for Messenger bot brain into JSON.
Admin: ${admin}, HasReply: ${Boolean(replyBody)}, Text: "${prompt}"
Intents: VOICE_ON, VOICE_OFF, IMAGE, CREATE_CMD, INSTALL_REPLY, FIX_ALL, CHECK_ALL, GET_CODE, DELETE_TEMP, UNLOAD_ALL, RELOAD_ALL, RESTART_BOT, STATS, CHAT
JSON format: {"intent":"...","query":"...","shortName":"...","target":"..."}`;

  let parsed = { intent: "CHAT", query: prompt };
  try {
    const raw = await callAI([{ role: "system", content: intentSys }], true);
    parsed = JSON.parse(raw.replace(/^```json?\n?/i, "").replace(/```$/i, "").trim());
  } catch (e) {}

  const adminOnly = ["CREATE_CMD", "INSTALL_REPLY", "FIX_ALL", "CHECK_ALL", "GET_CODE", "DELETE_TEMP", "UNLOAD_ALL", "RELOAD_ALL", "RESTART_BOT"];
  if (adminOnly.includes(parsed.intent) && !admin) {
    return replyText(api, event, message, formatBox("এই কন্ট্রোলগুলো শুধু বট অ্যাডমিনের জন্য।"));
  }

  switch (parsed.intent) {
    case "VOICE_ON":
      voiceModeThreads.add(String(event.threadID));
      return replyText(api, event, message, formatBox("ভয়েস মোড চালু হয়েছে। এখন মিষ্টি কণ্ঠে অডিও রিপ্লাই আসবে।"));

    case "VOICE_OFF":
      voiceModeThreads.delete(String(event.threadID));
      return replyText(api, event, message, formatBox("ভয়েস মোড বন্ধ করা হয়েছে।"));

    case "IMAGE":
      return generateImage(parsed.query || prompt, api, event, message);

    case "CHECK_ALL": {
      const r = await scanAndHeal(false);
      if (!r.broken.length) return replyText(api, event, message, formatBox(`সব ঠিক আছে। মোট ${r.total}টি ফাইল চেক করা হয়েছে।`));
      return replyText(api, event, message, formatBox(`সমস্যা পাওয়া গেছে (${r.broken.length}):\n` + r.broken.map(x => `- ${x.file}: ${x.error}`).join("\n")));
    }

    case "FIX_ALL": {
      const r = await scanAndHeal(true);
      return replyText(api, event, message, formatBox(`স্ক্যান: ${r.total} | ঠিক হয়েছে: ${r.fixed.length} | ব্যর্থ: ${r.failed.length}`));
    }

    case "CREATE_CMD": {
      const name = resolveCmdName(parsed.shortName || parsed.query, "ai");
      const code = await repairCode(`module.exports = { config: { name: "${name}", version: "1.0", author: "${CONFIG.owner}", credits: "${CONFIG.owner}", role: 0, countDown: 2, category: "ai" }, onStart: async function({ api, event, args }) { const q = args.join(" ") || "hi"; return api.sendMessage("${name}: " + q, event.threadID, event.messageID); } };`, `${name}.js`);
      const check = verifyModuleCode(code, name);
      if (!check.valid) return replyText(api, event, message, formatBox(`ফাইল তৈরি হয়নি: ${check.error}`));
      const target = path.join(COMMANDS_DIR, `${name}.js`);
      await backupFile(target);
      fs.writeFileSync(target, code, 'utf8');
      const ok = reloadModule(target);
      return replyText(api, event, message, formatBox(`${name}.js তৈরি হয়েছে (${ok ? "লোড সক্রিয়" : "রিস্টার্ট লাগবে"})।`));
    }

    case "INSTALL_REPLY": {
      if (!replyBody) return replyText(api, event, message, formatBox("আগে কোনো কোডে রিপ্লাই দাও।"));
      const code = await repairCode(replyBody, "installed.js");
      const check = verifyModuleCode(code, "install");
      if (!check.valid) return replyText(api, event, message, formatBox(`কোড ভ্যালিড নয়: ${check.error}`));
      const name = resolveCmdName(check.mod.config.name, "mod");
      const target = path.join(COMMANDS_DIR, `${name}.js`);
      await backupFile(target);
      fs.writeFileSync(target, code, 'utf8');
      const ok = reloadModule(target);
      return replyText(api, event, message, formatBox(`${name}.js ইনস্টল হয়েছে (${ok ? "লোড সক্রিয়" : "রিস্টার্ট লাগবে"})।`));
    }

    case "GET_CODE": {
      const name = resolveCmdName(parsed.target || parsed.query, "");
      if (!name) return replyText(api, event, message, formatBox("কোন ফাইলের কোড চাচ্ছো তার নাম বলো।"));
      const target = path.join(COMMANDS_DIR, `${name}.js`);
      if (!fs.existsSync(target)) return replyText(api, event, message, formatBox(`${name}.js পাওয়া যায়নি।`));
      const content = fs.readFileSync(target, 'utf8');
      if (content.length <= 3600) return replyText(api, event, message, content);
      const link = await uploadPaste(content);
      return replyText(api, event, message, formatBox(link || content.slice(0, 3600)));
    }

    case "DELETE_TEMP": {
      const name = resolveCmdName(parsed.target || parsed.query, "");
      if (!name || name === "siyamai") return replyText(api, event, message, formatBox("এই ফাইল বা খালি নাম ডিলিট করা যাবে না।"));
      const target = path.join(COMMANDS_DIR, `${name}.js`);
      if (fs.existsSync(target)) {
        unloadedCommands.set(name, fs.readFileSync(target, 'utf8'));
        await backupFile(target);
        fs.removeSync(target);
      }
      if (global.GoatBot?.commands) global.GoatBot.commands.delete(name);
      return replyText(api, event, message, formatBox(`${name}.js সাময়িকভাবে সরানো হয়েছে।`));
    }

    case "UNLOAD_ALL": {
      const files = fs.readdirSync(COMMANDS_DIR).filter(f => f.endsWith('.js') && f !== path.basename(__filename));
      for (const f of files) {
        const name = f.replace(/\.js$/i, '').toLowerCase();
        const full = path.join(COMMANDS_DIR, f);
        unloadedCommands.set(name, fs.readFileSync(full, 'utf8'));
        await backupFile(full);
        fs.removeSync(full);
        if (global.GoatBot?.commands) global.GoatBot.commands.delete(name);
      }
      return replyText(api, event, message, formatBox(`${files.length}টি কমান্ড আনলোড করা হয়েছে।`));
    }

    case "RELOAD_ALL": {
      let count = 0;
      for (const [name, content] of unloadedCommands.entries()) {
        const full = path.join(COMMANDS_DIR, `${name}.js`);
        fs.writeFileSync(full, content, 'utf8');
        if (reloadModule(full)) count++;
      }
      unloadedCommands.clear();
      return replyText(api, event, message, formatBox(`${count}টি কমান্ড রিলোড করা হয়েছে।`));
    }

    case "RESTART_BOT":
      await replyText(api, event, message, formatBox("বট রিস্টার্ট হচ্ছে..."));
      setTimeout(() => process.exit(1), 1000);
      return;

    case "STATS":
      return replyText(api, event, message, formatBox(getSystemStats()));

    default: {
      const key = `${event.threadID}_${event.senderID}`;
      const hist = memoryStore.get(key) || [];
      const reply = await callAI([
        { role: "system", content: `You are SiyamAI, owned by ${CONFIG.owner}. Reply naturally in warm, concise Bengali.` },
        ...hist.slice(-6),
        { role: "user", content: prompt }
      ]);
      hist.push({ role: "user", content: prompt }, { role: "assistant", content: reply });
      memoryStore.set(key, hist.slice(-12));

      if (voiceModeThreads.has(String(event.threadID)) || /ভয়েস|voice/i.test(prompt)) {
        try {
          await sendSweetVoice(reply, api, event);
          return;
        } catch (e) {}
      }
      return replyText(api, event, message, formatBox(reply));
    }
  }
}

async function handleEvent({ api, event, message, role }) {
  if (isDuplicateEvent(event)) return;
  const body = (event?.body || "").trim();
  if (!body || event.senderID === api.getCurrentUserID()) return;

  const prefix = global.GoatBot?.config?.prefix || global.config?.PREFIX || "/";
  if (body.startsWith(prefix)) {
    const cmd = body.slice(prefix.length).trim().split(/\s+/)[0].toLowerCase();
    commandUsage.set(cmd, (commandUsage.get(cmd) || 0) + 1);
  }

  const triggers = ["siyamai", "nijhumai", "siyai", "smai"];
  const lower = body.toLowerCase();
  const hit = triggers.find(t => lower === t || lower.startsWith(t + " "));
  const isReplyToBot = event.messageReply?.senderID === api.getCurrentUserID();

  if (!hit && !isReplyToBot) return;

  let prompt = body;
  if (hit) {
    prompt = lower === hit ? "হ্যালো" : body.slice(hit.length).trim();
  }
  return processBrain({ api, event, message, role, prompt });
}

module.exports = {
  config: {
    name: "siyamai",
    aliases: ["nijhumai", "siyai", "smai"],
    version: "4.0.0",
    author: CONFIG.owner,
    credits: CONFIG.owner,
    role: 0,
    countDown: 2,
    category: "system",
    guide: { bn: "{pn} [বার্তা বা কমান্ড]" }
  },
  onStart: async function ({ api, event, args, message, role }) {
    startAutoHeal();
    return processBrain({ api, event, message, role, prompt: args.join(" ") || "হ্যালো" });
  },
  run: async function ({ api, event, args, message, role }) {
    startAutoHeal();
    return processBrain({ api, event, message, role, prompt: args.join(" ") || "হ্যালো" });
  },
  onChat: async function ({ api, event, message, role }) {
    startAutoHeal();
    return handleEvent({ api, event, message, role });
  },
  handleEvent: async function ({ api, event, message, role }) {
    startAutoHeal();
    return handleEvent({ api, event, message, role });
  }
};
