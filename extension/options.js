import { PROVIDER_IDS, loadSettings, loadPreset, saveSettings, resetSettings, deepMerge, DEFAULT_SETTINGS } from './lib/config.js';
import { chat } from './lib/llm.js';

const $ = (id) => document.getElementById(id);
const NUM_FIELDS = ['temperature', 'maxImages', 'imageMaxSide', 'timeoutSec'];
let current;

init();

async function init() {
  // 生成每个服务的表单
  for (const sec of document.querySelectorAll('[data-provider]')) {
    sec.appendChild($('providerTpl').content.cloneNode(true));
    const id = sec.dataset.provider;
    if (id === 'deepseek') sec.querySelector('[data-act=testVision]').remove();
    sec.querySelector('[data-act=show]').onclick = (e) => {
      const inp = sec.querySelector('[data-k=apiKey]');
      inp.type = inp.type === 'password' ? 'text' : 'password';
      e.target.textContent = inp.type === 'password' ? '显示' : '隐藏';
    };
    sec.querySelector('[data-act=test]').onclick = () => testProvider(sec, false);
    sec.querySelector('[data-act=testVision]')?.addEventListener('click', () => testProvider(sec, true));
  }

  const preset = await loadPreset();
  if (preset) {
    $('presetTip').textContent = '已加载团队预设（插件目录下的 preset.json）。这里留空或不修改的项会使用预设值；本机修改只保存在这台电脑。';
    $('presetTip').classList.remove('hidden');
  }

  current = await loadSettings();
  fill(current);

  $('btnSave').onclick = save;
  $('btnReset').onclick = async () => {
    if (!confirm('确定恢复默认设置？（本机填写的 Key 也会清除）')) return;
    await resetSettings();
    current = await loadSettings();
    fill(current);
    msg('已恢复默认', true);
  };
  $('btnExport').onclick = exportSettings;
  $('btnImport').onclick = () => $('importFile').click();
  $('importFile').onchange = importSettings;
}

function fill(s) {
  document.querySelectorAll('input[name=mode]').forEach((r) => (r.checked = r.value === s.mode));
  $('visionProvider').value = s.visionProvider;
  $('textProvider').value = s.textProvider;
  for (const sec of document.querySelectorAll('[data-provider]')) {
    const p = s.providers[sec.dataset.provider] || {};
    sec.querySelectorAll('[data-k]').forEach((inp) => {
      if (inp.type === 'checkbox') inp.checked = !!p[inp.dataset.k];
      else inp.value = p[inp.dataset.k] ?? '';
    });
  }
  NUM_FIELDS.forEach((f) => ($(f).value = s[f]));
  $('extraRules').value = s.extraRules || '';
}

function collect() {
  const s = structuredClone(current);
  s.mode = document.querySelector('input[name=mode]:checked')?.value || 'onestep';
  s.visionProvider = $('visionProvider').value;
  s.textProvider = $('textProvider').value;
  for (const sec of document.querySelectorAll('[data-provider]')) {
    s.providers[sec.dataset.provider] = readProvider(sec);
  }
  NUM_FIELDS.forEach((f) => {
    const v = Number($(f).value);
    s[f] = Number.isFinite(v) && $(f).value !== '' ? v : DEFAULT_SETTINGS[f];
  });
  s.extraRules = $('extraRules').value;
  return s;
}

function readProvider(sec) {
  const id = sec.dataset.provider;
  const p = { ...(current.providers[id] || {}) };
  sec.querySelectorAll('[data-k]').forEach((inp) => {
    p[inp.dataset.k] = inp.type === 'checkbox' ? inp.checked : inp.value.trim();
  });
  return p;
}

async function save() {
  const s = collect();
  const warn = [];
  const need = s.mode === 'onestep' ? [s.visionProvider]
    : s.mode === 'twostep' ? [s.visionProvider, s.textProvider] : [s.textProvider];
  for (const id of new Set(need)) if (!s.providers[id].apiKey) warn.push(s.providers[id].name);
  await saveSettings(s);
  current = await loadSettings();
  msg(warn.length ? `已保存，但当前模式还需要填写：${warn.join('、')} 的 API Key` : '已保存 ✓', !warn.length);
}

async function testProvider(sec, vision) {
  const out = sec.querySelector('.test-result');
  out.className = 'test-result';
  out.textContent = '测试中…';
  const p = readProvider(sec);
  try {
    let messages;
    if (vision) {
      const c = new OffscreenCanvas(64, 64);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#e00000';
      ctx.fillRect(0, 0, 64, 64);
      const blob = await c.convertToBlob({ type: 'image/png' });
      const dataUrl = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
      messages = [{ role: 'user', content: [
        { type: 'text', text: '这张图片是什么颜色？只回答颜色。' },
        { type: 'image_url', image_url: { url: dataUrl } }
      ] }];
    } else {
      messages = [{ role: 'user', content: '请只回复：OK' }];
    }
    const reply = await chat(p, messages, { temperature: 0, timeoutSec: 60 });
    out.className = 'test-result ok';
    out.textContent = `成功 ✓ 回复：${reply.slice(0, 40)}`;
  } catch (e) {
    out.className = 'test-result err';
    out.textContent = e.message;
  }
}

function exportSettings() {
  const s = collect();
  const withKey = confirm('导出的文件是否包含 API Key？\n确定 = 包含（注意保管）\n取消 = 不包含');
  if (!withKey) PROVIDER_IDS.forEach((id) => (s.providers[id].apiKey = ''));
  const blob = new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'title-helper-settings.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importSettings(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    // 导入文件里没有 Key 时，保留本机已有的 Key
    for (const id of PROVIDER_IDS) if (data.providers?.[id] && !data.providers[id].apiKey) delete data.providers[id].apiKey;
    current = deepMerge(current, data);
    fill(current);
    await save();
  } catch (err) {
    msg('导入失败：' + err.message, false);
  }
}

function msg(text, ok) {
  const el = $('saveMsg');
  el.className = 'test-result ' + (ok ? 'ok' : 'err');
  el.textContent = text;
}
