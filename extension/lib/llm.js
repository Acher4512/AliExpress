// OpenAI 兼容的聊天接口调用（豆包 / DeepSeek / 自定义 都走这个）

export async function chat(provider, messages, { temperature = 0.7, timeoutSec = 120, signal } = {}) {
  if (!provider) throw new Error('未选择模型服务');
  if (!provider.apiKey) throw new Error(`请先在「设置」中填写 ${provider.name} 的 API Key`);
  if (!provider.baseUrl) throw new Error(`请先在「设置」中填写 ${provider.name} 的接口地址`);
  if (!provider.model) throw new Error(`请先在「设置」中填写 ${provider.name} 的模型名称`);

  const url = provider.baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') + '/chat/completions';
  const body = { model: provider.model, messages, temperature, stream: false };
  if (provider.disableThinking) body.thinking = { type: 'disabled' };

  const send = async (payload) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutSec * 1000);
    const onAbort = () => ctrl.abort(new Error('cancel'));
    signal?.addEventListener('abort', onAbort);
    try {
      return await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${provider.apiKey.trim()}`
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal
      });
    } catch (e) {
      if (signal?.aborted) throw new Error('已取消');
      if (ctrl.signal.aborted) throw new Error(`${provider.name} 请求超时（${timeoutSec} 秒）`);
      throw new Error(`${provider.name} 网络错误：${e.message}`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };

  let res = await send(body);
  // 有些模型不支持 thinking 参数，去掉后重试一次
  if (res.status === 400 && body.thinking) {
    delete body.thinking;
    res = await send(body);
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || text.slice(0, 300);
    throw new Error(`${provider.name} 接口错误 ${res.status}：${msg}${hint(res.status)}`);
  }
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error(`${provider.name} 返回内容为空`);
  return stripThink(content);
}

function hint(status) {
  if (status === 401 || status === 403) return '（API Key 不正确或无权限）';
  if (status === 404) return '（接口地址或模型名称不正确；豆包请填写模型 ID 或接入点 ID ep-xxx）';
  if (status === 429) return '（请求太频繁或余额不足）';
  return '';
}

export function stripThink(s) {
  return s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function parseJsonLoose(text) {
  let t = stripThink(text).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch {}
  const s = t.indexOf('{');
  const e = t.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try { return JSON.parse(t.slice(s, e + 1)); } catch {}
  }
  return null;
}
