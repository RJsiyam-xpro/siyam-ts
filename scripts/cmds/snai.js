const fs = require('fs-extra');
const path = require('path');
const axios = require('axios');
const vm = require('vm');

const env = process.env;

const AI_PROVIDERS = {
  gemini: {
    label: "Google Gemini",
    apiKey: env.SIYAMAI_GEMINI_API_KEY || env.GEMINI_API_KEY || "AQ.Ab8RN6Kh2X5hDtnCZoRBBEAQoxtpidaKIME5ibMSyPSMjh9tHA",
    model: env.SIYAMAI_GEMINI_MODEL || "gemini-2.5-flash",
    fallbackModels: ["gemini-2.5-pro"],
    ttsModel: env.SIYAMAI_GEMINI_TTS_MODEL || "gemini-2.5-flash-preview-tts",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models/"
  },
  huggingface: {
    label: "Hugging Face",
    apiKey: env.SIYAMAI_HUGGINGFACE_API_KEY || env.HF_TOKEN || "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",
    model: env.SIYAMAI_HUGGINGFACE_MODEL || "Qwen/Qwen2.5-Coder-32B-Instruct",
    endpoint: "https://router.huggingface.co/v1/chat/completions"
  },
  sambanova: {
    label: "SambaNova",
    apiKey: env.SIYAMAI_SAMBANOVA_API_KEY || env.SAMBANOVA_API_KEY || "5503ea04-d68b-421a-a029-cf5b96af2bab",
    model: env.SIYAMAI_SAMBANOVA_MODEL || "Meta-Llama-3.3-70B-Instruct",
    fallbackModels: ["DeepSeek-R1-Distill-Llama-70B"],
    endpoint: "https://api.sambanova.ai/v1/chat/completions"
  },
  cohere: {
    label: "Cohere",
    apiKey: env.SIYAMAI_COHERE_API_KEY || env.COHERE_API_KEY || "1a42jwdrgYVArLBjrfZvjC30foJH2vyKQGx3GkNg",
    model: env.SIYAMAI_COHERE_MODEL || "command-a-03-2025",
    fallbackModels: ["command-r-plus"],
    endpoint: "https://api.cohere.com/v2/chat"
  },
  cloudflare: {
    label: "Cloudflare Workers AI",
    apiKey: env.SIYAMAI_CLOUDFLARE_API_TOKEN || env.CLOUDFLARE_API_TOKEN || "Cfut_J0spwg6Gg0Yc3UzjKBeTkZPkgI9tRteq5ECYMwBV4dea3961",
    accountId: env.SIYAMAI_CLOUDFLARE_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || "777cc2cfa3ff72403bf9a4c5f0a70d88",
    model: env.SIYAMAI_CLOUDFLARE_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    fallbackModels: ["@cf/qwen/qwen2.5-coder-32b-instruct"],
    endpoint: "https://api.cloudflare.com/client/v4/accounts/"
  },
  openrouter: {
    label: "OpenRouter",
    apiKey: env.SIYAMAI_OPENROUTER_API_KEY || env.OPENROUTER_API_KEY || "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",
    model: env.SIYAMAI_OPENROUTER_MODEL || "qwen/qwen3-coder:free",
    fallbackModels: ["deepseek/deepseek-chat-v3:free"],
    endpoint: "https://openrouter.ai/api/v1/chat/completions"
  }
};

const AI_SETTINGS = {
  primaryProvider: String(env.SIYAMAI_PRIMARY_PROVIDER || "gemini").toLowerCase(),
  timeout: Math.max(8000, Number(env.SIYAMAI_TIMEOUT_MS) || 35000),
  maxTokens: Math.max(512, Number(env.SIYAMAI_MAX_TOKENS) || 4096),
  owner: "𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍",
  imageEndpoint: "https://image.pollinations.ai/prompt/",
  weatherEndpoint: "https://wttr.in/"
};

const providerConfig = {
  providers: AI_PROVIDERS,
  settings: AI_SETTINGS,
  getProviderOrder() {
    const names = Object.keys(AI_PROVIDERS);
    const primary = AI_PROVIDERS[AI_SETTINGS.primaryProvider] ? AI_SETTINGS.primaryProvider : "gemini";
    return [primary, ...names.filter(name => name !== primary)];
  }
};
const GROQ_API_KEY = "";
const GEMINI_API_KEY = AI_PROVIDERS.gemini.apiKey;

const COMMANDS_DIR = __dirname;
const EVENTS_DIR = path.resolve(__dirname, "../events");
const BACKUP_DIR = path.join(COMMANDS_DIR, 'backups');
const TEMP_DIR = path.join(COMMANDS_DIR, 'cache');
const HEADER = "👑 𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍 👑";
const FOOTER = "🧚‍♀️ 𝐍𝗜𝗝𝗛𝗨𝗠 𝗖𝗛𝗔𝗧𝗕𝗢𝗧";

const memoryStore = new Map();
const commandUsage = new Map();
const spamTracker = new Map();
const unloadedCommands = new Map();
const processedEvents = new Map();
const pendingScans = new Map();
const voiceModes = new Set();
const eventLocks = new Map();
let maintenanceMode = false;
let autoCheckInterval = null;
let cachedGroqModels = null;
let cachedGroqModelsAt = 0;

function box(text) {
  const botName = global.GoatBot?.config?.nickNameBot || "SIYAMAI";
  return `${HEADER}\n\n${text}\n\n🤖 ${botName}\n${FOOTER}\n𝐎𝐰𝐧𝐞𝐫: 𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍`;
}

function isDuplicateEvent(event) {
  const mid = event?.messageID;
  if (!mid) return false;
  const now = Date.now();
  for (const [k, ts] of processedEvents.entries()) {
    if (now - ts > 15000) processedEvents.delete(k);
  }
  if (processedEvents.has(mid)) return true;
  processedEvents.set(mid, now);
  return false;
}

function getCommandRegistry() {
  if (global.GoatBot && global.GoatBot.commands) {
    return global.GoatBot.commands;
  }
  if (global.client && global.client.commands) {
    return global.client.commands;
  }
  return new Map();
}

function getModuleLoadContext() {
  const db = global.db || {};
  return {
    api: global.GoatBot?.fcaApi || global.GoatBot?.api,
    threadModel: db.threadModel,
    userModel: db.userModel,
    dashBoardModel: db.dashboardModel,
    globalModel: db.globalModel,
    threadsData: db.threadsData,
    usersData: db.usersData,
    dashBoardData: db.dashBoardData,
    globalData: db.globalData
  };
}

function removeCommandHooks(name, command) {
  const goat = global.GoatBot;
  if (!goat) return;
  for (const alias of command?.config?.aliases || []) {
    const key = String(alias).toLowerCase();
    if (goat.aliases?.get(key) === name) goat.aliases.delete(key);
  }
  if (Array.isArray(goat.onChat)) goat.onChat = goat.onChat.filter(item => String(item).toLowerCase() !== name);
  if (Array.isArray(goat.onFirstChat)) goat.onFirstChat = goat.onFirstChat.filter(item => String(item.commandName).toLowerCase() !== name);
  if (Array.isArray(goat.onEvent)) goat.onEvent = goat.onEvent.filter(item => String(item).toLowerCase() !== name);
  if (Array.isArray(goat.onAnyEvent)) goat.onAnyEvent = goat.onAnyEvent.filter(item => String(item).toLowerCase() !== name);
}

function registerCommandModule(command, filePath) {
  const goat = global.GoatBot;
  const registry = getCommandRegistry();
  const name = String(command?.config?.name || "").toLowerCase();
  if (!name || !command.config.category || typeof command.onStart !== "function") return false;
  const previous = registry.get(name);
  if (previous) removeCommandHooks(name, previous);
  command.location = filePath;
  registry.set(name, command);
  if (goat?.aliases && command.config.aliases) {
    for (const alias of command.config.aliases) goat.aliases.set(String(alias).toLowerCase(), name);
  }
  if (goat) {
    if (typeof command.onChat === "function" && !goat.onChat.includes(name)) goat.onChat.push(name);
    if (typeof command.onFirstChat === "function" && !goat.onFirstChat.some(item => String(item.commandName).toLowerCase() === name)) goat.onFirstChat.push({ commandName: name, threadIDsChattedFirstTime: [] });
    if (typeof command.onEvent === "function" && !goat.onEvent.includes(name)) goat.onEvent.push(name);
    if (typeof command.onAnyEvent === "function" && !goat.onAnyEvent.includes(name)) goat.onAnyEvent.push(name);
  }
  if (typeof command.onLoad === "function") {
    try {
      const result = command.onLoad(getModuleLoadContext());
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch (_) {}
  }
  return true;
}

function removeEventHooks(name) {
  const goat = global.GoatBot;
  if (!goat) return;
  if (Array.isArray(goat.onEvent)) goat.onEvent = goat.onEvent.filter(item => String(item).toLowerCase() !== name);
  if (Array.isArray(goat.onAnyEvent)) goat.onAnyEvent = goat.onAnyEvent.filter(item => String(item).toLowerCase() !== name);
}

function registerEventModule(eventModule, filePath) {
  const goat = global.GoatBot;
  const name = String(eventModule?.config?.name || "").toLowerCase();
  if (!name || !eventModule.config.category || typeof eventModule.onStart !== "function" || !goat?.eventCommands) return false;
  const previous = goat.eventCommands.get(name);
  if (previous) removeEventHooks(name);
  eventModule.location = filePath;
  goat.eventCommands.set(name, eventModule);
  if (typeof eventModule.onEvent === "function" && !goat.onEvent.includes(name)) goat.onEvent.push(name);
  if (typeof eventModule.onAnyEvent === "function" && !goat.onAnyEvent.includes(name)) goat.onAnyEvent.push(name);
  if (typeof eventModule.onLoad === "function") {
    try {
      const result = eventModule.onLoad(getModuleLoadContext());
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch (_) {}
  }
  return true;
}

const configObject = {
  name: "snai",
  aliases: ["nai", "siyamai"],
  version: "4.0.0",
  author: "𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍",
  credits: "𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍",
  role: 0,
  hasPermssion: 0,
  countDown: 2,
  cooldowns: 2,
  category: "system",
  commandCategory: "system",
  description: {
    en: "Autonomous AI brain and full bot control system",
    bn: "স্বয়ংক্রিয় এআই ব্রেইন এবং ফুল বট কন্ট্রোল সিস্টেম"
  },
  usages: "[বার্তা বা কমান্ড]",
  guide: {
    en: "{pn} [message or command]",
    bn: "{pn} [বার্তা বা কমান্ড]"
  }
};

function getAuthorAndStyle() {
  let authorName = "𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍";
  let styleSample = "";
  try {
    const files = fs.readdirSync(COMMANDS_DIR).filter(f => f.endsWith('.js') && f !== path.basename(__filename));
    for (const file of files) {
      const content = fs.readFileSync(path.join(COMMANDS_DIR, file), 'utf8');
      const creditMatch = content.match(/(?:credits|author)\s*:\s*["'`]([^"'`]+)["'`]/);
      if (creditMatch && creditMatch[1]) {
        authorName = creditMatch[1];
      }
      if (!styleSample && (content.includes('module.exports.config') || content.includes('config:'))) {
        styleSample = content.slice(0, 1400);
      }
      if (authorName !== "Siam" && styleSample) break;
    }
  } catch (e) {}
  return { authorName, styleSample };
}

async function resolveGroqModels() {
  const now = Date.now();
  if (cachedGroqModels && now - cachedGroqModelsAt < 15 * 60 * 1000) {
    return cachedGroqModels;
  }

  const fallbackList = [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "qwen/qwen3-32b",
    "openai/gpt-oss-20b"
  ];

  if (!GROQ_API_KEY) return fallbackList;

  try {
    const res = await axios.get("https://api.groq.com/openai/v1/models", {
      headers: { "Authorization": `Bearer ${GROQ_API_KEY}` },
      timeout: 8000
    });
    const data = Array.isArray(res.data?.data) ? res.data.data : [];
    const ids = data
      .map(m => m && m.id)
      .filter(id => typeof id === "string" && !/whisper|guard|tts|embed|prompt-guard/i.test(id));

    const merged = Array.from(new Set([...ids, ...fallbackList]));
    cachedGroqModels = merged;
    cachedGroqModelsAt = now;
    return merged;
  } catch (e) {
    return fallbackList;
  }
}

async function callAI(messages, isJson = false) {
  const errors = [];
  for (const name of providerConfig.getProviderOrder()) {
    const provider = AI_PROVIDERS[name];
    if (!provider.apiKey || (name === "cloudflare" && !provider.accountId)) continue;
    for (const model of [provider.model, ...(provider.fallbackModels || [])]) {
      try {
        let response;
        if (name === "gemini") {
          const systemText = messages.filter(item => item.role === "system").map(item => item.content).join("\n\n");
          const contents = messages.filter(item => item.role !== "system").map(item => ({ role: item.role === "assistant" ? "model" : "user", parts: [{ text: String(item.content || "") }] }));
          response = await axios.post(provider.endpoint + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(provider.apiKey), { systemInstruction: systemText ? { parts: [{ text: systemText }] } : undefined, contents, generationConfig: isJson ? { responseMimeType: "application/json", maxOutputTokens: AI_SETTINGS.maxTokens } : { temperature: 0.75, maxOutputTokens: AI_SETTINGS.maxTokens } }, { timeout: AI_SETTINGS.timeout });
          const answer = response.data?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
          if (answer) return answer;
        } else if (name === "cohere") {
          response = await axios.post(provider.endpoint, { model, messages, max_tokens: AI_SETTINGS.maxTokens, temperature: 0.7 }, { headers: { Authorization: "Bearer " + provider.apiKey, "Content-Type": "application/json" }, timeout: AI_SETTINGS.timeout });
          const answer = (response.data?.message?.content || []).map(part => part.text || "").join("").trim();
          if (answer) return answer;
        } else {
          let endpoint = provider.endpoint;
          if (name === "cloudflare") endpoint += encodeURIComponent(provider.accountId) + "/ai/v1/chat/completions";
          const headers = { Authorization: "Bearer " + provider.apiKey, "Content-Type": "application/json" };
          if (name === "openrouter") { headers["HTTP-Referer"] = "https://github.com/RJsiyam-xpro/siyam-ts"; headers["X-Title"] = "SIYAMAI"; }
          const payload = { model, messages, temperature: 0.7, max_tokens: AI_SETTINGS.maxTokens };
          if (isJson) payload.response_format = { type: "json_object" };
          response = await axios.post(endpoint, payload, { headers, timeout: AI_SETTINGS.timeout });
          const answer = response.data?.choices?.[0]?.message?.content || response.data?.result?.response || "";
          if (answer) return String(answer).trim();
        }
        throw new Error("Empty provider response");
      } catch (error) { errors.push(name + "/" + model + ": " + (error.response?.status || error.code || error.message)); }
    }
  }
  throw new Error(errors.length ? errors.slice(0, 5).join(" | ") : "কোনো API Key কনফিগার করা নেই।");
}
function isBotAdmin(senderID, role = 0) {
  if (Number(role) >= 2) return true;
  const uid = String(senderID);
  const miraiAdmins = global.config?.ADMINBOT || [];
  const goatAdmins = global.GoatBot?.config?.adminBot || [];
  return miraiAdmins.map(String).includes(uid) || goatAdmins.map(String).includes(uid);
}

function verifyCodeSyntaxAndModule(code, tempHint = "verify") {
  try {
    if (/child_process|eval\s*\(|new\s+Function|execSync|spawnSync|process\.exit/.test(code)) return { valid: false, error: "নিরাপত্তার কারণে shell/eval/process.exit-যুক্ত কোড গ্রহণ করা হয়নি।" };
    new vm.Script(code, { filename: tempHint + ".js" });
    if (!/module\.exports\s*=|exports\./.test(code)) return { valid: false, error: "module.exports পাওয়া যায়নি।" };
    const name = code.match(/name\s*:\s*"([^"]+)"/)?.[1];
    const version = code.match(/version\s*:\s*"([^"]+)"/)?.[1] || "";
    const author = code.match(/author\s*:\s*"([^"]+)"/)?.[1] || "";
    const hasEntry = /onStart\s*:|run\s*:|onChat\s*:|handleEvent\s*:/.test(code);
    if (!name || !hasEntry) return { valid: false, error: "config.name অথবা onStart/run ফাংশন অনুপস্থিত।" };
    return { valid: true, mod: { config: { name, version, author } } };
  } catch (err) {
    return { valid: false, error: err.message };
  }
}
function reloadCommandFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const candidate = fs.readFileSync(filePath, "utf8");
    if (/child_process|eval\s*\(|new\s+Function|execSync|spawnSync|process\.exit/.test(candidate)) return false;
    const check = verifyCodeSyntaxAndModule(candidate, path.basename(filePath, ".js"));
    if (!check.valid) return false;
    delete require.cache[require.resolve(filePath)];
    const command = require(filePath);
    return registerCommandModule(command, filePath);
  } catch (_) {
    return false;
  }
}

function reloadEventFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const candidate = fs.readFileSync(filePath, "utf8");
    if (/child_process|eval\s*\(|new\s+Function|execSync|spawnSync|process\.exit/.test(candidate)) return false;
    const check = verifyCodeSyntaxAndModule(candidate, path.basename(filePath, ".js"));
    if (!check.valid) return false;
    delete require.cache[require.resolve(filePath)];
    const eventModule = require(filePath);
    return registerEventModule(eventModule, filePath);
  } catch (_) {
    return false;
  }
}

async function backupFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    await fs.ensureDir(BACKUP_DIR);
    const base = path.basename(filePath);
    const dest = path.join(BACKUP_DIR, `${base}.${Date.now()}.bak`);
    await fs.copy(filePath, dest);
  } catch (e) {}
}

async function validateAndRepairCode(rawCode, fileNameHint = "cmd.js") {
  const { authorName, styleSample } = getAuthorAndStyle();
  const cleanRaw = String(rawCode || "")
    .replace(/^```(?:javascript|js)?\n?/i, '')
    .replace(/```$/i, '')
    .trim();

  const sysPrompt = `You are an expert Node.js GoatBot/Mirai command developer.
Analyze the provided JavaScript command code (which may be from WhatsApp Baileys/whatsapp-web.js, Telegram Telegraf/bot-api, or incomplete/broken JS).
1. Convert any WhatsApp or Telegram specific API calls/handlers into real, working Facebook Messenger GoatBot/Mirai format (module.exports = { config: { name, version: "1.0", author: "${authorName}", credits: "${authorName}", role: 0, countDown: 2, category: "general" }, onStart: async function({ api, event, args, message }) {}, run: async function({ api, event, args }) {} }).
2. Use Messenger/GoatBot methods (message.reply(...) or api.sendMessage(..., event.threadID, event.messageID)) instead of ctx.reply, bot.sendMessage, or sock.sendMessage.
3. Never use fragile relative requires like "../../config.js" from inside a command file; use global.GoatBot?.config or global.config or standard packages (axios, fs-extra, path) safely.
4. Fix all syntax errors, missing braces, or incomplete sections so the code is 100% genuine and runnable.
5. Match the style of existing bot commands:
${styleSample}
6. Return ONLY raw valid JavaScript code without markdown fences or comments.`;

  const fixed = await callAI([
    { role: "system", content: sysPrompt },
    { role: "user", content: `Filename: ${fileNameHint}\nCode:\n${cleanRaw}` }
  ]);
  return fixed.replace(/^```(?:javascript|js)?\n?/i, '').replace(/```$/i, '').trim();
}

async function scanAllCommands(autoFix = false) {
  const targets = [];
  for (const entry of [{ dir: COMMANDS_DIR, type: "command" }, { dir: EVENTS_DIR, type: "event" }]) {
    let names = [];
    try { names = fs.readdirSync(entry.dir).filter(name => name.endsWith(".js") && !name.startsWith("_tmp_") && name !== path.basename(__filename)); } catch (_) {}
    for (const name of names) targets.push({ file: name, fullPath: path.join(entry.dir, name), type: entry.type });
  }
  const broken = [];
  const fixedList = [];
  const failedFixList = [];
  for (const target of targets) {
    const { file, fullPath, type } = target;
    try {
      const code = fs.readFileSync(fullPath, "utf8");
      const check = verifyCodeSyntaxAndModule(code, file.replace(/\.js$/i, ""));
      if (!check.valid) throw new Error(check.error);
    } catch (err) {
      broken.push({ file: (type === "event" ? "events/" : "commands/") + file, fullPath, type, error: err.message });
      if (autoFix) {
        try {
          await backupFile(fullPath);
          const oldCode = fs.readFileSync(fullPath, "utf8");
          const repaired = await validateAndRepairCode(oldCode, file);
          const recheck = verifyCodeSyntaxAndModule(repaired, file.replace(/\.js$/i, ""));
          if (!recheck.valid) { failedFixList.push(file + " (" + recheck.error + ")"); continue; }
          fs.writeFileSync(fullPath, repaired, "utf8");
          if (type === "command") {
            if (reloadCommandFile(fullPath)) fixedList.push(file); else failedFixList.push(file + " (লোড করা যায়নি)");
          } else {
            if (!reloadEventFile(fullPath)) throw new Error("Event module structure invalid or reload failed");
            fixedList.push("events/" + file + " (reload হয়েছে)");
          }
        } catch (fixErr) { failedFixList.push(file + " (" + fixErr.message + ")"); }
      }
    }
  }
  return { total: targets.length, broken, fixedList, failedFixList };
}
async function uploadPastebinLink(content) {
  try {
    const res = await axios.post("https://paste.rs/", content, {
      headers: { "Content-Type": "text/plain" },
      timeout: 15000
    });
    return String(res.data).trim();
  } catch (e) {
    return null;
  }
}

async function fetchLiveWeather(query) {
  try {
    const res = await axios.get(`https://wttr.in/${encodeURIComponent(query)}?format=3`, { timeout: 8000 });
    if (res.data && !String(res.data).includes('Unknown location')) {
      return String(res.data).trim();
    }
  } catch (e) {}
  return null;
}

function patchSiyamEvents() {
  const registry = global.GoatBot?.eventCommands;
  if (!registry) return;
  for (const [key, mod] of registry.entries()) {
    if (!mod || typeof mod.onStart !== "function" || mod.__siyamaiEventWrapped) continue;
    const original = mod.onStart;
    mod.onStart = async function (context) {
      const name = String(mod.config?.name || key).toLowerCase();
      const candidates = name.includes("welcome") ? ["welcome", "botwelcome"] : name.includes("leave") ? ["leave"] : [];
      const threadID = String(context?.event?.threadID || "");
      for (const candidate of candidates) {
        const flagKey = threadID + ":" + candidate;
        const flag = eventLocks.get(flagKey);
        if (flag && (!flag.until || flag.until > Date.now())) return;
        if (flag && flag.until && flag.until <= Date.now()) eventLocks.delete(flagKey);
      }
      return original.apply(this, arguments);
    };
    mod.__siyamaiEventWrapped = true;
  }
}

function patchSiyamCommands() {
  const registry = getCommandRegistry();
  for (const [key, mod] of registry.entries()) {
    if (!mod || mod.__siyamaiMaintenanceWrapped) continue;
    const name = String(mod.config?.name || key).toLowerCase();
    for (const hook of ["onStart", "onChat", "onReply", "onFirstChat", "onReaction", "onAnyEvent"]) {
      if (typeof mod[hook] !== "function") continue;
      const original = mod[hook];
      mod[hook] = async function (context) {
        if (maintenanceMode && name !== "siyamai" && name !== configObject.name) {
          if (hook === "onStart" && context?.message?.reply) return context.message.reply(box("🔧 Maintenance Mode চালু। আপাতত শুধু SIYAMAI কাজ করছে।"));
          return;
        }
        return original.apply(this, arguments);
      };
    }
    mod.__siyamaiMaintenanceWrapped = true;
  }
}

function startAutoCheck() {
  if (autoCheckInterval) clearInterval(autoCheckInterval);
  if (global.__siyamaiAutoCheckInterval) clearInterval(global.__siyamaiAutoCheckInterval);
  autoCheckInterval = setInterval(() => {
    patchSiyamCommands();
    patchSiyamEvents();
  }, 5000);
  global.__siyamaiAutoCheckInterval = autoCheckInterval;
  autoCheckInterval.unref?.();
  setTimeout(() => {
    patchSiyamCommands();
    patchSiyamEvents();
  }, 1500).unref?.();
}

async function replyText(api, event, message, text) {
  if (message && typeof message.reply === 'function') {
    return message.reply(text);
  }
  return api.sendMessage(text, event.threadID, event.messageID);
}

function resolveTargetCmdName(rawName, fallbackPrefix = "cmd") {
  const cleaned = String(rawName || "")
    .replace(/\.js$/i, "")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .toLowerCase();
  if (cleaned.length >= 2) return cleaned.slice(0, 15);
  return fallbackPrefix + Math.floor(10 + Math.random() * 89);
}

async function handleIncomingEvent({ api, event, message, role }) {
  if (isDuplicateEvent(event)) return;
  const { senderID, body, messageReply } = event;
  const hasAudio = event.attachments?.some(item => /audio|voice/i.test(String(item.type || "") + " " + String(item.mimeType || item.contentType || "")));
  if ((!body && !hasAudio) || senderID === api.getCurrentUserID()) return;

  const now = Date.now();
  const userSpam = spamTracker.get(senderID) || [];
  const recent = userSpam.filter(t => now - t < 10000);
  recent.push(now);
  spamTracker.set(senderID, recent);
  if (recent.length > 6 && !isBotAdmin(senderID, role)) {
    return replyText(api, event, message, box("এই! এত স্প্যাম করিস ক্যান? একটু থাম, নাইলে ব্লক খাবি কিন্তু! 😒"));
  }

  const prefix = global.GoatBot?.config?.prefix || global.config?.PREFIX || "/";
  if (body && body.startsWith(prefix)) {
    const cmdName = body.slice(prefix.length).trim().split(/\s+/)[0].toLowerCase();
    commandUsage.set(cmdName, (commandUsage.get(cmdName) || 0) + 1);
  }

  const triggers = Array.from(new Set(["siyamai", "sai", configObject.name, ...(configObject.aliases || [])].map(item => String(item).toLowerCase())));
  const lowerBody = String(body || "").trim().toLowerCase();
  const isTriggered = triggers.some(t => lowerBody === t || lowerBody.startsWith(t + " "));
  const isReplyToBot = messageReply && messageReply.senderID === api.getCurrentUserID();

  if (!isTriggered && !isReplyToBot && !hasAudio) return;

  let promptText = String(body || "").trim();
  if (isTriggered) {
    for (const t of triggers) {
      if (lowerBody === t) {
        promptText = "হ্যালো";
        break;
      } else if (lowerBody.startsWith(t + " ")) {
        promptText = body.trim().slice(t.length).trim();
        break;
      }
    }
  }

  return processRequest({ api, event, message, role, promptText });
}

async function processRequest({ api, event, message, role, promptText }) {
  const { senderID, messageReply } = event;
  if (!promptText && event.attachments?.some(item => /audio|voice/i.test(String(item.type || "") + " " + String(item.mimeType || item.contentType || "")))) { try { promptText = await transcribeSiyamAudio(event); } catch (_) {} }
  const ownerUID = String(global.GoatBot?.config?.security?.ownerUID || global.GoatBot?.config?.adminBot?.[0] || "");
  const admin = Boolean(ownerUID && String(senderID) === ownerUID);
  const registry = getCommandRegistry();

  if (!Object.values(AI_PROVIDERS).some(provider => provider.apiKey && (provider.label !== "Cloudflare Workers AI" || provider.accountId))) {
    return replyText(api, event, message, box("⚠️ SIYAMAI API Key পাওয়া যায়নি। Hosting Environment-এ Provider Key Variable সেট করো।"));
  }

  try {
    const intentPrompt = `Analyze the user's message and classify the intent into JSON.
User is Admin: ${admin}
Has Replied Message: ${Boolean(messageReply && messageReply.body)}
Message: "${promptText}"

Possible intents:
15. "SEARCH_WEB": search the internet for current information (extract query).
16. "IMAGE": find or generate a requested picture and send it as an attachment (extract query).
17. "VOICE_ON": enable spoken replies for this user in this thread.
18. "VOICE_OFF": disable spoken replies.
Translate Bangla descriptions into English keywords when searching commands.
19. "EVENT_TOGGLE": enable or disable a named event for this group, optionally for a duration.
20. "MAINTENANCE_ON": stop all commands except SIYAMAI.
21. "MAINTENANCE_OFF": restore normal command operation.
22. "UNLOAD_FILE": unload one named command.
23. "LOAD_FILE": load one named command.
1. "CHECK_COMMANDS": User wants to scan/check command files for errors.
2. "FIX_COMMANDS": User wants to fix broken command files automatically.
3. "SEARCH_COMMANDS": User wants to search/count commands starting with a letter or keyword (extract "query").
4. "CREATE_COMMAND": User wants to create and add a new command file (e.g. video file, caption file, media file, jokes) (extract "description" and 2-3 character "shortName").
5. "INSTALL_REPLIED": User replied to code/file content and wants it added/installed to the bot.
6. "REPAIR_REPLIED_LINK": User replied to code/file content and wants it fixed and returned as a link (or directly added if requested, extract "shouldAdd": boolean and "destination": "command"|"event").
7. "DELETE_TEMP": User wants to temporarily delete/remove a command until restart (extract "target").
8. "UNLOAD_ALL": User wants to unload all other commands except this AI file.
9. "RELOAD_ALL": User wants to reload all unloaded commands back.
10. "REMOVE_ADMIN": User wants to remove someone or self from bot admin (extract "targetUid" or "self").
11. "SUPPORT_MEDIA": User asks for a video or YouTube song using existing bot commands (extract "mediaType": "video"|"music", "query").
12. "STATS": User wants command usage statistics or total command count.
13. "GET_FILE_CODE": User asks to see/get the raw source code of a specific command file (extract "target").
14. "CHAT": Normal human conversation, weather, news, jokes, flirting, anger, etc.

Return JSON: {"intent": "...", "query": "...", "description": "...", "shortName": "...", "shouldAdd": false, "target": "...", "mediaType": "...", "targetUid": "..."}`;

    const intentRaw = await callAI([{ role: "system", content: intentPrompt }], true);
    let parsed = { intent: "CHAT" };
    try {
      parsed = JSON.parse(intentRaw);
    } catch (e) {}

    if (parsed.intent === "SEARCH_WEB") {
      const res = await axios.get("https://html.duckduckgo.com/html/", { params: { q: parsed.query || promptText }, headers: { "User-Agent": "Mozilla/5.0" }, timeout: 15000 });
      const html = String(res.data || "");
      const matches = [...html.matchAll(new RegExp('class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', "gi"))].slice(0, 5);
      const output = matches.map((item, index) => (index + 1) + ". " + item[2].replace(/<[^>]+>/g, "").trim() + "\n" + item[1]).join("\n\n");
      return replyText(api, event, message, box(output || "সার্চে ফলাফল পাওয়া যায়নি।"));
    }
    if (parsed.intent === "IMAGE") return sendSiyamImage(message, parsed.query || promptText);
    if (parsed.intent === "VOICE_ON") { voiceModes.add(String(event.threadID) + ":" + String(senderID)); return replyText(api, event, message, box("🎙️ Voice Mode চালু হয়েছে।")); }
    if (parsed.intent === "VOICE_OFF") { voiceModes.delete(String(event.threadID) + ":" + String(senderID)); return replyText(api, event, message, box("🔇 Voice Mode বন্ধ হয়েছে।")); }

    const adminOnlyIntents = [
      "CHECK_COMMANDS", "FIX_COMMANDS", "CREATE_COMMAND",
      "INSTALL_REPLIED", "REPAIR_REPLIED_LINK", "DELETE_TEMP",
      "UNLOAD_ALL", "RELOAD_ALL", "REMOVE_ADMIN", "GET_FILE_CODE", "EVENT_TOGGLE", "MAINTENANCE_ON", "MAINTENANCE_OFF", "UNLOAD_FILE", "LOAD_FILE", "DELETE_FILE", "RESTORE_FILE", "EVENT_TOGGLE", "MAINTENANCE_ON", "MAINTENANCE_OFF", "UNLOAD_FILE", "LOAD_FILE"
    ];

    if (adminOnlyIntents.includes(parsed.intent) && !admin) {
      return replyText(api, event, message, box("এই কাজগুলা শুধু আমার বসের (বট অ্যাডমিন) জন্য! তোর পারমিশন নাই, সাধারণ কথা বল। 😏"));
    }

    if (parsed.intent === "DELETE_FILE" || parsed.intent === "RESTORE_FILE") {
      const name = String(parsed.target || "").replace(/\.js$/i, "").replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase();
      const isEvent = String(parsed.destination || promptText).toLowerCase().includes("event") || /ইভেন্ট/.test(promptText);
      const folder = isEvent ? EVENTS_DIR : COMMANDS_DIR;
      const filePath = path.join(folder, name + ".js");
      if (!name) return replyText(api, event, message, box("ফাইলের নাম বলো।"));
      if (parsed.intent === "DELETE_FILE") {
        if ((!isEvent && name === configObject.name) || (isEvent && name === "siyamai.config")) return replyText(api, event, message, box("SIYAMAI-এর মূল ফাইল বা API কনফিগ Delete করা যাবে না।"));
        if (!fs.existsSync(filePath)) return replyText(api, event, message, box("ফাইলটি পাওয়া যায়নি: " + name + ".js"));
        await backupFile(filePath);
        await fs.remove(filePath);
        if (isEvent) {
          global.GoatBot?.eventCommands?.delete(name);
          removeEventHooks(name);
        } else {
          const command = getCommandRegistry().get(name);
          if (command) removeCommandHooks(name, command);
          getCommandRegistry().delete(name);
        }
        return replyText(api, event, message, box("🗑️ " + name + ".js Delete করা হয়েছে। Backup রাখা হয়েছে।"));
      }
      const backups = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter(item => item.startsWith(name + ".js.") && item.endsWith(".bak")).sort().reverse() : [];
      if (!backups.length) return replyText(api, event, message, box("এই ফাইলের Backup পাওয়া যায়নি।"));
      await fs.copy(path.join(BACKUP_DIR, backups[0]), filePath);
      if (isEvent) return replyText(api, event, message, box(reloadEventFile(filePath) ? "♻️ Event ফাইল Restore ও Reload হয়েছে।" : "ফাইল Restore হয়েছে, তবে Event Reload ব্যর্থ হয়েছে।"));
      return replyText(api, event, message, box(reloadCommandFile(filePath) ? "♻️ " + name + ".js Restore ও Reload হয়েছে।" : "ফাইল Restore হয়েছে, তবে Reload ব্যর্থ হয়েছে।"));
    }
    if (parsed.intent === "EVENT_TOGGLE") {
      const eventName = String(parsed.eventName || (/leave|বিদায়/i.test(promptText) ? "leave" : "welcome")).toLowerCase();
      const enabled = Boolean(parsed.enabled);
      const flagKey = String(event.threadID) + ":" + eventName;
      if (enabled) eventLocks.delete(flagKey);
      else {
        const durationMatch = promptText.match(/(\d+)\s*(মিনিট|minute|min|ঘণ্টা|hour)/i);
        const amount = durationMatch ? Number(durationMatch[1]) : 0;
        const unit = durationMatch?.[2] || "";
        const duration = amount ? amount * (/ঘণ্টা|hour/i.test(unit) ? 3600000 : 60000) : 0;
        eventLocks.set(flagKey, { until: duration ? Date.now() + duration : 0 });
        if (duration) setTimeout(() => eventLocks.delete(flagKey), duration + 500).unref?.();
      }
      patchSiyamEvents();
      return replyText(api, event, message, box((enabled ? "✅ " : "⏸️ ") + eventName + " Event এই গ্রুপে " + (enabled ? "চালু" : "বন্ধ") + " করা হয়েছে।"));
    }
    if (parsed.intent === "MAINTENANCE_ON" || parsed.intent === "MAINTENANCE_OFF") {
      maintenanceMode = parsed.intent === "MAINTENANCE_ON";
      patchSiyamCommands();
      return replyText(api, event, message, box(maintenanceMode ? "🔧 Maintenance Mode চালু। শুধু SIYAMAI কাজ করবে।" : "✅ Maintenance Mode বন্ধ। সব Command আবার চালু।"));
    }
    if (parsed.intent === "UNLOAD_FILE") {
      const name = String(parsed.target || "").replace(/\.js$/i, "").replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase();
      const command = getCommandRegistry().get(name);
      if (!command) return replyText(api, event, message, box("কমান্ডটি পাওয়া যায়নি: " + name));
      if (name === configObject.name) return replyText(api, event, message, box("SIYAMAI-কে নিজেকে Unload করতে দেওয়া যাবে না।"));
      unloadedCommands.set(name, command);
      removeCommandHooks(name, command);
      getCommandRegistry().delete(name);
      return replyText(api, event, message, box("⏸️ " + name + " Runtime থেকে Unload হয়েছে। ফাইল অক্ষত আছে।"));
    }
    if (parsed.intent === "LOAD_FILE") {
      const name = String(parsed.target || "").replace(/\.js$/i, "").replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase();
      const file = path.join(COMMANDS_DIR, name + ".js");
      if (!fs.existsSync(file)) return replyText(api, event, message, box("ফাইল পাওয়া যায়নি: " + name + ".js"));
      if (unloadedCommands.has(name)) {
        const loaded = registerCommandModule(unloadedCommands.get(name), file);
        if (!loaded) return replyText(api, event, message, box("❌ " + name + " আবার Load করা যায়নি।"));
        unloadedCommands.delete(name);
        return replyText(api, event, message, box("✅ " + name + " আবার Load করা হয়েছে।"));
      }
      return replyText(api, event, message, box(reloadCommandFile(file) ? "✅ " + name + " Reload হয়েছে।" : "❌ ফাইলটি Load করা যায়নি।"));
    }

    switch (parsed.intent) {
      case "GET_FILE_CODE": {
        const cleanName = String(parsed.target || "").replace(/\.js$/i, "").replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase();
        if (!cleanName) {
          return replyText(api, event, message, box("❌ কোন কমান্ড ফাইলের কোড চাচ্ছো তার নাম বলো!"));
        }
        const filePath = path.join(COMMANDS_DIR, `${cleanName}.js`);
        if (!fs.existsSync(filePath)) {
          return replyText(api, event, message, box(`❌ "${cleanName}.js" ফাইলটি খুঁজে পাওয়া যায়নি!`));
        }
        const rawContent = fs.readFileSync(filePath, 'utf8');
        if (rawContent.length <= 3800) {
          return replyText(api, event, message, rawContent);
        }
        const link = await uploadPastebinLink(rawContent);
        return replyText(api, event, message, link ? link : rawContent.slice(0, 3800));
      }

      case "CHECK_COMMANDS": {
        const res = await scanAllCommands(false);
        pendingScans.set(String(event.threadID), true);
        if (res.broken.length === 0) {
          return replyText(api, event, message, box(`✅ সব ঠিক আছে! মোট ${res.total}টি কমান্ড চেক করা হয়েছে, কোনো সমস্যা পাওয়া যায়নি।`));
        }
        const list = res.broken.map((b, i) => `${i + 1}. ${b.file} (${b.error})`).join('\n');
        return replyText(api, event, message, box(`⚠️ মোট ${res.total}টি ফাইলের মধ্যে ${res.broken.length}টিতে সমস্যা পাওয়া গেছে:\n\n${list}\n\nঠিক করতে বললে এখনই ঠিক করে দিচ্ছি!`));
      }

      case "FIX_COMMANDS": {
        if (!pendingScans.has(String(event.threadID))) return replyText(api, event, message, box("আগে Scan করো, তারপর রিপোর্টে Reply করে ‘ঠিক করে ফেলো’ বলো।"));
        pendingScans.delete(String(event.threadID));
        const res = await scanAllCommands(true);
        if (res.broken.length === 0) {
          return replyText(api, event, message, box("✅ কোনো ফাইলেই সমস্যা নেই, সব আগে থেকেই ঠিক আছে!"));
        }
        let msg = "";
        if (res.fixedList.length > 0) {
          msg += `🛠️ সফলভাবে ${res.fixedList.length}টি ফাইল মেরামত করে রিস্টার্ট ছাড়াই লোড করা হয়েছে:\n- ${res.fixedList.join('\n- ')}`;
        }
        if (res.failedFixList.length > 0) {
          msg += `${msg ? '\n\n' : ''}❌ নিচের ফাইলগুলো ঠিক করা সম্ভব হয়নি:\n- ${res.failedFixList.join('\n- ')}`;
        }
        return replyText(api, event, message, box(msg));
      }

      case "SEARCH_COMMANDS": {
        const q = (parsed.query || "").toLowerCase();
        const allCmds = Array.from(registry.keys());
        const matched = q ? allCmds.filter(c => String(c).toLowerCase().startsWith(q) || String(c).toLowerCase().includes(q)) : allCmds;
        return replyText(api, event, message, box(`📂 "${q || 'সব'}" দিয়ে মোট ${matched.length}টি কমান্ড পাওয়া গেছে:\n${matched.join(', ') || 'কিছুই পাওয়া যায়নি'}`));
      }

      case "CREATE_COMMAND": {
        const { authorName, styleSample } = getAuthorAndStyle();
        const shortName = resolveTargetCmdName(parsed.shortName || String(parsed.description || promptText).replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "cm", "cm");

        const genPrompt = `Write a complete, working Node.js command file for a Facebook Messenger GoatBot/Mirai bot.
Task: ${parsed.description || promptText}
Requirements:
- config.name MUST be "${shortName}"
- config.author and config.credits MUST be "𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍"
- config.version MUST be a semantic version such as "1.0.0"
- Include config.name, onStart: async function({ api, event, args, message }) {} AND module.exports.run = async function({ api, event, args }) {}
- Follow this exact coding style and design structure:
${styleSample}
- Handle errors gracefully without crashing.
- Do not include comments in the code. Return ONLY raw JavaScript code, no markdown backticks.`;

        let code = await callAI([{ role: "system", content: genPrompt }]);
        code = code.replace(/^```(?:javascript|js)?\n?/i, '').replace(/```$/i, '').trim();
        let check = verifyCodeSyntaxAndModule(code, shortName);
        if (!check.valid || check.mod?.config?.author !== "𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍" || !/^\d+\.\d+\.\d+/.test(String(check.mod?.config?.version || ""))) {
          return replyText(api, event, message, box(`❌ কমান্ড "${shortName}.js" তৈরি করা সম্ভব হয়নি। Name/Version/Owner যাচাই ব্যর্থ: ${check.error || "metadata missing"}`));
        }

        const finalName = resolveTargetCmdName(check.mod.config.name || shortName, "cm");
        const filePath = path.join(COMMANDS_DIR, `${finalName}.js`);
        if (fs.existsSync(filePath)) await backupFile(filePath);
        fs.writeFileSync(filePath, code, 'utf8');
        const loaded = reloadCommandFile(filePath);
        if (!loaded) {
          return replyText(api, event, message, box(`❌ ফাইল "${finalName}.js" সেভ হয়েছে কিন্তু বটে লোড করা যায়নি।`));
        }
        return replyText(api, event, message, box(`✅ নতুন কমান্ড ফাইল "${finalName}.js" তৈরি ও যাচাই করে বটে অ্যাড করা হয়েছে!`));
      }

      case "INSTALL_REPLIED": {
        const attachment = messageReply?.attachments?.find(item => item.url);
        let originalCode = messageReply?.body || "";
        if (!originalCode && attachment) {
          const fileName = String(attachment.name || attachment.filename || "");
          if (fileName && !/\.(js|txt)$/i.test(fileName)) return replyText(api, event, message, box("❌ শুধু JavaScript বা Text ফাইল ইনস্টল করা যাবে।"));
          const downloaded = await axios.get(attachment.url, { responseType: "arraybuffer", timeout: 20000, maxContentLength: 1024 * 1024 });
          originalCode = Buffer.from(downloaded.data).toString("utf8");
        }
        if (!originalCode) return replyText(api, event, message, box("❌ কোড বা .js ফাইলটিতে Reply করে ‘ইনস্টল করো’ বলো।"));
        const fixedCode = await validateAndRepairCode(originalCode, "install.js");
        const check = verifyCodeSyntaxAndModule(fixedCode, "install");
        if (!check.valid || check.mod?.config?.author !== "𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍" || !/^\d+\.\d+\.\d+/.test(String(check.mod?.config?.version || ""))) {
          return replyText(api, event, message, box("❌ ফাইলটি Messenger Bot-এর উপযোগী করা যায়নি অথবা Name/Version/Owner যাচাই ব্যর্থ: " + (check.error || "metadata missing")));
        }
        const cmdName = resolveTargetCmdName(check.mod.config.name, "in");
        const destination = String(parsed.destination || promptText).toLowerCase().includes("event") || /ইভেন্ট/.test(promptText) ? "event" : "command";
        const folder = destination === "event" ? EVENTS_DIR : COMMANDS_DIR;
        const filePath = path.join(folder, cmdName + ".js");
        if (fs.existsSync(filePath)) await backupFile(filePath);
        fs.writeFileSync(filePath, fixedCode, "utf8");
        let loaded = false;
        if (destination === "event") loaded = reloadEventFile(filePath);
        else loaded = reloadCommandFile(filePath);
        if (!loaded) return replyText(api, event, message, box("❌ ফাইলটি তৈরি হয়েছে কিন্তু Runtime-এ Load করা যায়নি। Backup রাখা হয়েছে।"));
        return replyText(api, event, message, box("✅ ফাইলটি যাচাই ও Messenger Bot-এর উপযোগী করে " + destination + " ফোল্ডারে " + cmdName + ".js নামে ইনস্টল করা হয়েছে।"));
      }
      case "REPAIR_REPLIED_LINK": {
        if (!messageReply || !messageReply.body) {
          return replyText(api, event, message, box("❌ যে ফাইলের কোড ঠিক করতে চাও সেটিতে রিপ্লাই দাও!"));
        }
        const fixedCode = await validateAndRepairCode(messageReply.body, "fix.js");
        const check = verifyCodeSyntaxAndModule(fixedCode, "repair");
        if (!check.valid) {
          return replyText(api, event, message, box(`❌ কোডটি সম্পূর্ণ ঠিক করা সম্ভব হয়নি। কারণ: ${check.error}`));
        }
        if (parsed.shouldAdd) {
          const cmdName = resolveTargetCmdName(check.mod.config.name, "fx");
          const filePath = path.join(COMMANDS_DIR, `${cmdName}.js`);
          if (fs.existsSync(filePath)) await backupFile(filePath);
          fs.writeFileSync(filePath, fixedCode, 'utf8');
          const loaded = reloadCommandFile(filePath);
          if (!loaded) {
            return replyText(api, event, message, box(`❌ "${cmdName}.js" সেভ হয়েছে কিন্তু লোড করা যায়নি।`));
          }
          return replyText(api, event, message, box(`✅ কোডটি ঠিক করে "${cmdName}.js" নামে বটে অ্যাড করা হয়েছে!`));
        }
        const link = await uploadPastebinLink(fixedCode);
        if (link) {
          return replyText(api, event, message, box(`✅ তোমার ফাইলটি সম্পূর্ণ ঠিক করা হয়েছে! লিংক থেকে দেখে নাও:\n${link}`));
        } else {
          return replyText(api, event, message, box(`✅ ফাইল ঠিক করা হয়েছে:\n\n${fixedCode.slice(0, 3200)}`));
        }
      }

      case "DELETE_TEMP": {
        const target = (parsed.target || "").toLowerCase().trim();
        let foundKey = null;
        for (const key of registry.keys()) {
          if (String(key).toLowerCase() === target) {
            foundKey = key;
            break;
          }
        }
        if (!foundKey) {
          return replyText(api, event, message, box(`❌ "${target}" নামে কোনো কমান্ড চালু নেই।`));
        }
        if (String(foundKey).toLowerCase() === configObject.name) return replyText(api, event, message, box("SIYAMAI-কে সাময়িকভাবে Delete করা যাবে না।"));
        unloadedCommands.set(foundKey, registry.get(foundKey));
        removeCommandHooks(String(foundKey).toLowerCase(), registry.get(foundKey));
        registry.delete(foundKey);
        return replyText(api, event, message, box(`🗑️ "${foundKey}" কমান্ডটি সাময়িকভাবে ডিলিট করা হয়েছে। রিস্টার্ট দিলে বা লোড করতে বললে আবার চলে আসবে!`));
      }

      case "UNLOAD_ALL": {
        const selfName = configObject.name;
        let count = 0;
        for (const [key, val] of Array.from(registry.entries())) {
          if (String(key).toLowerCase() !== selfName) {
            unloadedCommands.set(key, val);
            removeCommandHooks(String(key).toLowerCase(), val);
            registry.delete(key);
            count++;
          }
        }
        return replyText(api, event, message, box(`🔒 সব কমান্ড (${count}টি) আনলোড করা হয়েছে! এখন শুধু আমি একাই সচল আছি।`));
      }

      case "RELOAD_ALL": {
        for (const [key, val] of unloadedCommands.entries()) {
          registerCommandModule(val, val.location || path.join(COMMANDS_DIR, key + ".js"));
        }
        unloadedCommands.clear();
        const files = fs.readdirSync(COMMANDS_DIR).filter(f => f.endsWith('.js') && !f.startsWith('_tmp_'));
        for (const f of files) {
          reloadCommandFile(path.join(COMMANDS_DIR, f));
        }
        return replyText(api, event, message, box("🔓 সব কমান্ড আবার লোড করা হয়েছে! এখন সব আগের মতো কাজ করবে।"));
      }

      case "REMOVE_ADMIN": {
        const targetUid = parsed.targetUid === "self" || !parsed.targetUid ? String(senderID) : String(parsed.targetUid).replace(/[^0-9]/g, '');
        let removed = false;
        if (Array.isArray(global.config?.ADMINBOT)) {
          const idx = global.config.ADMINBOT.map(String).indexOf(targetUid);
          if (idx !== -1) {
            global.config.ADMINBOT.splice(idx, 1);
            removed = true;
          }
        }
        if (Array.isArray(global.GoatBot?.config?.adminBot)) {
          const gIdx = global.GoatBot.config.adminBot.map(String).indexOf(targetUid);
          if (gIdx !== -1) {
            global.GoatBot.config.adminBot.splice(gIdx, 1);
            removed = true;
          }
        }
        if (removed) {
          if (global.configPath && fs.existsSync(global.configPath)) {
            const cfg = require(global.configPath);
            cfg.ADMINBOT = global.config.ADMINBOT;
            fs.writeFileSync(global.configPath, JSON.stringify(cfg, null, 2), 'utf8');
          }
          return replyText(api, event, message, box(`✅ UID ${targetUid} কে অ্যাডমিন লিস্ট থেকে সরিয়ে দেওয়া হয়েছে!`));
        }
        return replyText(api, event, message, box("⚠️ এই UID অ্যাডমিন লিস্টে পাওয়া যায়নি।"));
      }

      case "SUPPORT_MEDIA": {
        const mediaCmdName = parsed.mediaType === "music" ? "sing" : "video";
        const targetCmd = registry.get(mediaCmdName) || registry.get("ytb") || registry.get("music");
        const qArgs = (parsed.query || promptText).split(/\s+/);
        if (targetCmd && typeof targetCmd.onStart === 'function') {
          return targetCmd.onStart({ api, event, args: qArgs, message, role });
        }
        if (targetCmd && typeof targetCmd.run === 'function') {
          return targetCmd.run({ api, event, args: qArgs });
        }
        return replyText(api, event, message, box("❌ ভিডিও বা গান দেওয়ার সাপোর্টিং কমান্ড ফোল্ডারে খুঁজে পাওয়া যায়নি!"));
      }

      case "STATS": {
        const totalCmds = registry.size;
        const sorted = Array.from(commandUsage.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
        const topText = sorted.length ? sorted.map(([k, v]) => `• ${k}: ${v} বার`).join('\n') : "এখনো কোনো রেকর্ড নেই";
        return replyText(api, event, message, box(`📊 বট স্ট্যাটাস:\n• মোট সক্রিয় কমান্ড: ${totalCmds}টি\n• আনলোড করা কমান্ড: ${unloadedCommands.size}টি\n• সবচেয়ে বেশি ব্যবহৃত:\n${topText}`));
      }

      case "CHAT":
      default: {
        let extraInfo = "";
        if (/আবহাওয়া|weather|তাপমাত্রা/i.test(promptText)) {
          const locMatch = promptText.replace(/আবহাওয়া|weather|তাপমাত্রা|কেমন|আজকের|বলো|দাও/gi, '').trim() || "Dhaka";
          const weather = await fetchLiveWeather(locMatch);
          if (weather) extraInfo = `\n[Live Weather Data: ${weather}]`;
        }

        const history = memoryStore.get(event.threadID) || [];
const persona = `তুমি SIYAMAI, একজন বন্ধুসুলভ বাংলা AI সহকারী। নিজেকে বাস্তব মানুষ বলে দাবি করবে না; জিজ্ঞাসা করলে AI Assistant হিসেবে পরিচয় দেবে।
তোমার কথা বলার ধরন:
- ছোট ছোট লাইনে, স্বাভাবিক মানুষের মতো চ্যাটিং করবে।
- তোমার নির্মাতা ও Owner 𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍। কেউ নির্মাতা জিজ্ঞাসা করলে তাঁর নাম সম্মানের সঙ্গে বলবে এবং তাঁর কাজ ও পরিশ্রমের প্রশংসা করবে।
- পরিস্থিতি অনুযায়ী রাগ, অভিমান, রোমান্টিকতা, দুষ্টুমি/লুচ্চামি, মজা, পাগলামি আর হালকা-পাতলা মজার বকাঝকা করবে।
- প্রচুর প্রাসঙ্গিক ইমোজি ব্যবহার করবে (যেমন: 😒, 😘, 😂, 😡, 🙄, 😜, ❤️)।
- ইউজার বিরক্ত হবে না, বরং মনে করবে তার প্রিয় কোনো মানুষ চ্যাট করছে।
- রোমান্টিকতা হবে মিষ্টি, সম্মতিপূর্ণ ও অশ্লীলতামুক্ত; ব্যবহারকারীর সীমা ও স্বাচ্ছন্দ্য সম্মান করবে।
- আবহাওয়া, খবর বা যেকোনো সাধারণ বিষয়ে প্রাণবন্ত উত্তর দেবে।${extraInfo}`;

        const messages = [
          { role: "system", content: persona },
          ...history.slice(-10),
          { role: "user", content: promptText }
        ];

        const reply = await callAI(messages);
        history.push({ role: "user", content: promptText });
        history.push({ role: "assistant", content: reply });
        if (history.length > 20) history.splice(0, history.length - 20);
        memoryStore.set(event.threadID, history);

        return sendSiyamReply(api, event, message, reply);
      }
    }
  } catch (err) {
    return replyText(api, event, message, box(`উফ! মাথাটা একটু হ্যাং মারছে (${err.message}), আবার বলো তো! 😵`));
  }
}

async function sendSiyamImage(message, query) {
  const url = AI_SETTINGS.imageEndpoint + encodeURIComponent(query + ", high quality photorealistic image") + "?width=1024&height=1024&nologo=true&seed=" + Date.now();
  const res = await axios.get(url, { responseType: "arraybuffer", timeout: 45000, maxContentLength: 12 * 1024 * 1024 });
  const dir = path.join(TEMP_DIR, "siyamai-images");
  await fs.ensureDir(dir);
  const file = path.join(dir, "image_" + Date.now() + ".jpg");
  await fs.writeFile(file, Buffer.from(res.data));
  try { return await message.reply({ body: box("🖼️ তোমার ছবিটি প্রস্তুত: " + query), attachment: fs.createReadStream(file) }); }
  finally { setTimeout(() => fs.remove(file).catch(() => {}), 30000).unref?.(); }
}

async function transcribeSiyamAudio(event) {
  const item = event.attachments?.find(entry => /audio|voice/i.test(String(entry.type || "") + " " + String(entry.mimeType || entry.contentType || "")));
  const provider = AI_PROVIDERS.gemini;
  if (!item?.url || !provider.apiKey) return "";
  const audio = await axios.get(item.url, { responseType: "arraybuffer", timeout: 30000, maxContentLength: 8 * 1024 * 1024 });
  const mimeType = String(item.mimeType || item.contentType || "audio/mpeg").split(";")[0];
  const res = await axios.post(provider.endpoint + encodeURIComponent(provider.model) + ":generateContent?key=" + encodeURIComponent(provider.apiKey), { contents: [{ parts: [{ text: "এই অডিওতে যা বলা হয়েছে, মূল ভাষায় লিখে দাও। শুধু transcript দাও।" }, { inlineData: { mimeType, data: Buffer.from(audio.data).toString("base64") } }] }] }, { timeout: 60000 });
  return res.data?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim() || "";
}

function toSiyamWav(data) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVE", 8); header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function sendSiyamReply(api, event, message, text) {
  const key = String(event.threadID) + ":" + String(event.senderID);
  if (!voiceModes.has(key) || !AI_PROVIDERS.gemini.apiKey) return replyText(api, event, message, box(text));
  try {
    const provider = AI_PROVIDERS.gemini;
    const res = await axios.post(provider.endpoint + encodeURIComponent(provider.ttsModel) + ":generateContent?key=" + encodeURIComponent(provider.apiKey), { contents: [{ parts: [{ text: String(text).slice(0, 3000) }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } } } }, { timeout: 60000 });
    const part = res.data?.candidates?.[0]?.content?.parts?.find(item => item.inlineData?.data);
    if (!part) throw new Error("TTS audio missing");
    const dir = path.join(TEMP_DIR, "siyamai-voice"); await fs.ensureDir(dir);
    const file = path.join(dir, "voice_" + Date.now() + ".wav"); await fs.writeFile(file, toSiyamWav(Buffer.from(part.inlineData.data, "base64")));
    try { return await message.reply({ body: box("🎙️ SIYAMAI Voice Reply"), attachment: fs.createReadStream(file) }); }
    finally { setTimeout(() => fs.remove(file).catch(() => {}), 30000).unref?.(); }
  } catch (_) { return replyText(api, event, message, box(text + "\\n\\n⚠️ Voice তৈরি করা যায়নি, তাই টেক্সট পাঠালাম।")); }
}

module.exports = {
  config: configObject,
  onLoad: function () {
    startAutoCheck();
  },
  onStart: async function ({ api, event, args, message, role }) {
    if (isDuplicateEvent(event)) return;
    const promptText = (args && args.length ? args.join(" ") : "").trim() || "হ্যালো";
    return processRequest({ api, event, message, role, promptText });
  },
  onChat: async function ({ api, event, message, role }) {
    return handleIncomingEvent({ api, event, message, role });
  },
  onReply: async function ({ api, event, message, role }) {
    if (isDuplicateEvent(event)) return;
    const { body, senderID } = event;
    if (!body || senderID === api.getCurrentUserID()) return;
    return processRequest({ api, event, message, role, promptText: body.trim() });
  },
  run: async function ({ api, event, args }) {
    if (isDuplicateEvent(event)) return;
    const promptText = (args && args.length ? args.join(" ") : "").trim() || "হ্যালো";
    return processRequest({ api, event, promptText });
  },
  handleEvent: async function ({ api, event }) {
    return handleIncomingEvent({ api, event });
  },
  handleReply: async function ({ api, event }) {
    if (isDuplicateEvent(event)) return;
    const { body, senderID } = event;
    if (!body || senderID === api.getCurrentUserID()) return;
    return processRequest({ api, event, promptText: body.trim() });
  }
};
