// 配置：默认值 <- preset.json(团队统一预设，可选) <- 本机设置(只保存与预设不同的部分)

export const DEFAULT_SETTINGS = {
  // onestep: 豆包看图并直接写标题
  // twostep: 豆包看图识别属性 -> DeepSeek(或其他)写标题
  // textonly: 不看图，只用页面文字+关键词写标题
  mode: 'onestep',
  visionProvider: 'doubao',
  textProvider: 'deepseek',
  providers: {
    doubao: {
      name: '豆包 (火山方舟)',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      apiKey: '',
      model: 'doubao-seed-1-6-250615',
      disableThinking: true
    },
    deepseek: {
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com',
      apiKey: '',
      model: 'deepseek-chat',
      disableThinking: false
    },
    custom: {
      name: '自定义 (OpenAI 兼容)',
      baseUrl: '',
      apiKey: '',
      model: '',
      disableThinking: false
    }
  },
  temperature: 0.7,
  maxImages: 6,
  imageMaxSide: 1024,
  timeoutSec: 120,
  // 团队统一的额外标题规则（会附加到提示词中）
  extraRules: ''
};

export const PROVIDER_IDS = ['doubao', 'deepseek', 'custom'];

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

export function deepMerge(base, over) {
  const out = structuredClone(base);
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined || v === null) continue;
    if (isObj(v) && isObj(out[k])) out[k] = deepMerge(out[k], v);
    else out[k] = structuredClone(v);
  }
  return out;
}

// 只保留 current 中与 base 不同的字段
export function diff(current, base) {
  const out = {};
  for (const [k, v] of Object.entries(current)) {
    if (isObj(v) && isObj(base?.[k])) {
      const d = diff(v, base[k]);
      if (Object.keys(d).length) out[k] = d;
    } else if (JSON.stringify(v) !== JSON.stringify(base?.[k])) {
      out[k] = v;
    }
  }
  return out;
}

let presetCache;
export async function loadPreset() {
  if (presetCache !== undefined) return presetCache;
  try {
    const res = await fetch(chrome.runtime.getURL('preset.json'), { cache: 'no-store' });
    presetCache = res.ok ? await res.json() : null;
  } catch {
    presetCache = null;
  }
  return presetCache;
}

export async function loadBaseSettings() {
  return deepMerge(DEFAULT_SETTINGS, await loadPreset());
}

export async function loadSettings() {
  const base = await loadBaseSettings();
  const { settings } = await chrome.storage.local.get('settings');
  return deepMerge(base, settings);
}

export async function saveSettings(full) {
  const base = await loadBaseSettings();
  await chrome.storage.local.set({ settings: diff(full, base) });
}

export async function resetSettings() {
  await chrome.storage.local.remove('settings');
}
