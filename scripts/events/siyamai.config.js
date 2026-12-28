const env = process.env;

const providers = {
  gemini: {
    label: "Google Gemini",
    apiKey: env.SIYAMAI_GEMINI_API_KEY || env.GEMINI_API_KEY || env.GOOGLE_API_KEY || "AQ.Ab8RN6Kh2X5hDtnCZoRBBEAQoxtpidaKIME5ibMSyPSMjh9tHA",
    model: env.SIYAMAI_GEMINI_MODEL || "gemini-2.5-flash",
    fallbackModels: ["gemini-2.5-pro"],
    ttsModel: env.SIYAMAI_GEMINI_TTS_MODEL || "gemini-2.5-flash-preview-tts",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models/"
  },
  huggingface: {
    label: "Hugging Face",
    apiKey: env.SIYAMAI_HUGGINGFACE_API_KEY || env.HF_TOKEN || env.HUGGINGFACEHUB_API_TOKEN || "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",
    model: env.SIYAMAI_HUGGINGFACE_MODEL || "Qwen/Qwen2.5-Coder-32B-Instruct",
    endpoint: "https://router.huggingface.co/v1/chat/completions"
  },
  sambanova: {
    label: "SambaNova",
    apiKey: env.SIYAMAI_SAMBANOVA_API_KEY || env.SAMBANOVA_API_KEY || "5503ea04-d68b-421a-a029-cf5b96af2bab",
    model: env.SIYAMAI_SAMBANOVA_MODEL || "gpt-oss-120b",
    fallbackModels: ["MiniMax-M3.1-Flash"],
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

const settings = {
  primaryProvider: String(env.SIYAMAI_PRIMARY_PROVIDER || "gemini").toLowerCase(),
  timeout: Math.max(8000, Number(env.SIYAMAI_TIMEOUT_MS) || 35000),
  maxTokens: Math.max(512, Number(env.SIYAMAI_MAX_TOKENS) || 4096),
  owner: "𝐒𝐈𝐘𝐀𝐌-𝐇𝐀𝐒𝐀𝐍",
  imageEndpoint: "https://image.pollinations.ai/prompt/",
  weatherEndpoint: "https://wttr.in/"
};

module.exports = {
  config: {
    name: "siyamaiConfig",
    version: "1.0.0",
    author: settings.owner,
    category: "events"
  },
  providers,
  settings,
  getProviderOrder() {
    const names = Object.keys(providers);
    const primary = providers[settings.primaryProvider] ? settings.primaryProvider : "gemini";
    return [primary, ...names.filter(name => name !== primary)];
  },
  onStart: async function () {}
};
