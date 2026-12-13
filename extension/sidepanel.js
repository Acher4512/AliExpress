import { loadSettings } from './lib/config.js';
import { chat, parseJsonLoose } from './lib/llm.js';
import { buildOneStep, buildVision, buildTitle, normalizeTitles } from './lib/prompt.js';

const $ = (id) => document.getElementById(id);
const FORM_FIELDS = ['coreKeyword', 'mustInclude', 'mustExclude', 'language', 'maxLength', 'count', 'note', 'usePageText'];
const MODE_NAMES = { onestep: '看图直出', twostep: '看图→写标题', textonly: '仅文字' };

const state = {
  images: [], // {id, src, selected, failed}
  page: null, // {url, title, h1, desc, text, selection}
  settings: null,
  abort: null,
  lastAttrs: null
};
let idSeq = 1;

// ---------- 初始化 ----------
init();

async function init() {
  $('version').textContent = 'v' + chrome.runtime.getManifest().version;
  $('openOptions').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
  await refreshSettings();
  await restoreForm();
  FORM_FIELDS.forEach((f) => $(f).addEventListener('change', saveForm));

  $('btnGrab').onclick = () => grabPage();
  $('btnUpload').onclick = () => $('fileInput').click();
  $('fileInput').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  $('btnClear').onclick = () => { state.images = []; state.page = null; renderImages(); renderPageInfo(); };
  $('btnSelectAll').onclick = toggleAll;
  $('btnGenerate').onclick = generate;
  $('btnStop').onclick = () => state.abort?.abort();
  $('btnCopyAll').onclick = copyAll;
  $('btnClearHistory').onclick = async () => { await chrome.storage.local.set({ history: [] }); renderHistory(); };
  $('historyBox').addEventListener('toggle', renderHistory);

  document.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.items || [])]
      .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
      .map((i) => i.getAsFile());
    if (files.length) { e.preventDefault(); addFiles(files); }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) refreshSettings();
    if (area === 'session' && (changes.pendingImages || changes.pendingGrab)) consumePending();
  });
  consumePending();
  renderImages();
}

async function refreshSettings() {
  state.settings = await loadSettings();
  const s = state.settings;
  $('modeBadge').textContent = MODE_NAMES[s.mode] || s.mode;
  const needed = s.mode === 'onestep' ? [s.visionProvider]
    : s.mode === 'twostep' ? [s.visionProvider, s.textProvider] : [s.textProvider];
  const missing = needed.some((p) => !s.providers[p]?.apiKey);
  $('setupTip').classList.toggle('hidden', !missing);
  renderImages();
}

async function restoreForm() {
  const { panelForm } = await chrome.storage.local.get('panelForm');
  if (!panelForm) return;
  for (const f of FORM_FIELDS) {
    if (panelForm[f] === undefined) continue;
    if ($(f).type === 'checkbox') $(f).checked = panelForm[f];
    else $(f).value = panelForm[f];
  }
}

function saveForm() {
  const data = {};
  for (const f of FORM_FIELDS) data[f] = $(f).type === 'checkbox' ? $(f).checked : $(f).value;
  chrome.storage.local.set({ panelForm: data });
}

async function consumePending() {
  const { pendingImages = [], pendingGrab } = await chrome.storage.session.get(['pendingImages', 'pendingGrab']);
  if (pendingImages.length) {
    await chrome.storage.session.remove('pendingImages');
    pendingImages.forEach((u) => addImage(u, true));
    renderImages();
    toast(`已添加 ${pendingImages.length} 张图片`);
  }
  if (pendingGrab) {
    await chrome.storage.session.remove('pendingGrab');
    await grabPage(pendingGrab.selection);
  }
}

// ---------- 图片 ----------
function normalizeImageUrl(u) {
  try {
    const url = new URL(u);
    // 阿里系 CDN 缩略图 -> 原图，如 xxx.jpg_220x220q75.jpg_.avif / xxx.jpg_.webp / xxx.310x310.jpg
    if (/alicdn\.com|aliexpress-media\.com|aliexpress\.com|tbcdn|taobaocdn/i.test(url.hostname)) {
      url.pathname = url.pathname
        .replace(/(\.(?:jpe?g|png|webp|gif))_[^/]*$/i, '$1')
        .replace(/(\.(?:jpe?g|png|webp|gif))\.\d+x\d+\.(?:jpe?g|png|webp)$/i, '$1');
      url.search = '';
    }
    return url.href;
  } catch {
    return u;
  }
}

function addImage(src, selected) {
  if (!src) return;
  if (!src.startsWith('data:')) src = normalizeImageUrl(src);
  if (state.images.some((i) => i.src === src)) return;
  state.images.push({ id: idSeq++, src, selected, failed: false });
}

async function addFiles(files) {
  const list = [...files].filter((f) => f.type.startsWith('image/'));
  for (const f of list) {
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(f);
    });
    addImage(dataUrl, true);
  }
  renderImages();
  if (list.length) toast(`已添加 ${list.length} 张图片`);
}

function selectedImages() {
  return state.images.filter((i) => i.selected && !i.failed);
}

function toggleAll() {
  const any = state.images.some((i) => i.selected);
  state.images.forEach((i) => (i.selected = !any));
  renderImages();
}

function renderImages() {
  const grid = $('grid');
  grid.innerHTML = '';
  let n = 0;
  for (const img of state.images) {
    const div = document.createElement('div');
    div.className = 'thumb' + (img.selected ? ' sel' : '');
    div.title = img.src.startsWith('data:') ? '本地图片' : img.src;
    const el = document.createElement('img');
    el.referrerPolicy = 'no-referrer';
    el.loading = 'lazy';
    el.src = img.src;
    el.onerror = () => { img.failed = true; img.selected = false; div.classList.remove('sel'); div.innerHTML = '<div class="bad">加载失败</div>'; updateCount(); };
    div.appendChild(el);
    if (img.selected) {
      const no = document.createElement('span');
      no.className = 'no';
      no.textContent = ++n;
      div.appendChild(no);
    }
    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '×';
    del.title = '移除';
    del.onclick = (e) => { e.stopPropagation(); state.images = state.images.filter((i) => i !== img); renderImages(); };
    div.appendChild(del);
    div.onclick = () => { if (!img.failed) { img.selected = !img.selected; renderImages(); } };
    grid.appendChild(div);
  }
  updateCount();
}

function updateCount() {
  const max = state.settings?.maxImages || 6;
  const sel = selectedImages().length;
  $('imgCount').textContent = state.images.length
    ? `已选 ${sel} / 共 ${state.images.length}（最多发送 ${max} 张）`
    : '';
  $('imgCount').style.color = sel > max ? 'var(--bad)' : '';
}

function renderPageInfo() {
  const el = $('pageInfo');
  if (!state.page) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.textContent = '页面：' + (state.page.title || state.page.url);
  el.title = state.page.url;
}

// ---------- 抓取网页 ----------
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function grabPage(selection = '') {
  setStatus('正在抓取当前页面…');
  try {
    const tab = await getActiveTab();
    if (!tab?.id || !/^https?:/.test(tab.url || '')) throw new Error('当前标签页不是普通网页，无法抓取');
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: collectPageData });
    const data = results?.[0]?.result;
    if (!data) throw new Error('未获取到页面数据');
    state.page = { url: data.url, title: data.title, h1: data.h1, desc: data.desc, text: data.text, selection };
    const max = state.settings?.maxImages || 6;
    let selCount = selectedImages().length;
    const before = state.images.length;
    for (const u of data.images) {
      const n = state.images.length;
      addImage(u, selCount < Math.min(4, max));
      if (state.images.length > n && state.images[n].selected) selCount++;
    }
    renderImages();
    renderPageInfo();
    setStatus(`抓取完成：新增 ${state.images.length - before} 张图片。请点选主图（建议 2-4 张能看清商品的图）。`);
  } catch (e) {
    setStatus('抓取失败：' + e.message, true);
  }
}

// 注入到网页里执行（必须自包含）
function collectPageData() {
  const found = new Map();
  const add = (u, area) => {
    if (!u) return;
    u = u.trim();
    if (u.startsWith('//')) u = location.protocol + u;
    try { u = new URL(u, location.href).href; } catch { return; }
    if (!/^https?:/.test(u)) return;
    if (/\.svg(\?|$)|sprite|icon|logo|avatar|loading|placeholder|blank\.gif|1x1/i.test(u)) return;
    const prev = found.get(u);
    if (prev === undefined || area > prev) found.set(u, area);
  };
  const og = document.querySelector('meta[property="og:image"]')?.content;
  if (og) add(og, 1e9);
  document.querySelectorAll('img').forEach((img) => {
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original') || img.getAttribute('data-ks-lazyload');
    let src = img.currentSrc || img.src;
    if (img.srcset) {
      const parts = img.srcset.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
      if (parts.length) src = parts[parts.length - 1];
    }
    if (w >= 150 && h >= 150) add(src, w * h);
    else if (lazy) add(lazy, 1);
    else if (!img.complete && src) add(src, 1);
  });
  const images = [...found.keys()].slice(0, 80);

  const pick = (sel) => {
    const out = [];
    document.querySelectorAll(sel).forEach((el) => {
      const t = (el.innerText || '').replace(/\s+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();
      if (t && t.length < 3000 && !out.some((o) => o.includes(t))) out.push(t);
    });
    return out.join('\n');
  };
  let text = pick('[class*="specification" i],[class*="attr" i],[class*="prop" i],[class*="sku" i],[class*="param" i]');
  if (text.length < 50) text = (document.body.innerText || '').slice(0, 1500);
  return {
    url: location.href,
    title: document.title,
    h1: document.querySelector('h1')?.innerText?.trim() || '',
    desc: document.querySelector('meta[name="description"]')?.content || '',
    text: text.slice(0, 1500),
    images
  };
}

// ---------- 图片转 base64（缩放压缩，节省 token） ----------
async function toDataUrl(src, maxSide) {
  const res = await fetch(src, { referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`图片下载失败 ${res.status}`);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  return await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(out);
  });
}

// ---------- 生成 ----------
function getOpts() {
  return {
    coreKeyword: $('coreKeyword').value.trim(),
    mustInclude: $('mustInclude').value.trim(),
    mustExclude: $('mustExclude').value.trim(),
    language: $('language').value,
    maxLength: Math.max(20, Number($('maxLength').value) || 128),
    count: Math.min(10, Math.max(1, Number($('count').value) || 3)),
    note: $('note').value.trim()
  };
}

async function generate() {
  saveForm();
  const s = (state.settings = await loadSettings());
  const opts = getOpts();
  const page = $('usePageText').checked ? state.page : null;
  const needImages = s.mode !== 'textonly';
  const imgs = selectedImages().slice(0, s.maxImages || 6);

  if (needImages && !imgs.length) {
    setStatus('请先抓取或上传商品图片，并至少选中 1 张。', true);
    return;
  }
  if (!needImages && !page && !opts.coreKeyword && !opts.note) {
    setStatus('「仅文字」模式下请先抓取页面，或填写核心关键词/补充说明。', true);
    return;
  }

  state.abort = new AbortController();
  const signal = state.abort.signal;
  setBusy(true);
  const callOpts = { temperature: Number(s.temperature) || 0.7, timeoutSec: Number(s.timeoutSec) || 120, signal };
  const t0 = Date.now();
  try {
    let dataUrls = [];
    if (needImages) {
      setStatus(`正在处理图片（${imgs.length} 张）…`);
      const results = await Promise.allSettled(imgs.map((i) => toDataUrl(i.src, Number(s.imageMaxSide) || 1024)));
      dataUrls = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      if (!dataUrls.length) throw new Error('图片全部读取失败：' + (results[0].reason?.message || ''));
      if (dataUrls.length < imgs.length) toast(`${imgs.length - dataUrls.length} 张图片读取失败，已跳过`);
    }

    let attrs = null;
    let titles = [];
    if (s.mode === 'onestep') {
      const p = s.providers[s.visionProvider];
      setStatus(`${p.name} 正在看图并生成标题…`);
      const raw = await chat(p, buildOneStep(dataUrls, page, opts, s.extraRules), callOpts);
      const obj = parseJsonLoose(raw);
      attrs = obj?.attributes || null;
      titles = normalizeTitles(obj, raw);
    } else {
      if (s.mode === 'twostep') {
        const pv = s.providers[s.visionProvider];
        setStatus(`第 1 步：${pv.name} 正在识别图片…`);
        const raw1 = await chat(pv, buildVision(dataUrls, page), { ...callOpts, temperature: 0.2 });
        attrs = parseJsonLoose(raw1) || { description: raw1 };
      }
      const pt = s.providers[s.textProvider];
      setStatus(`${s.mode === 'twostep' ? '第 2 步：' : ''}${pt.name} 正在撰写标题…`);
      const raw2 = await chat(pt, buildTitle(attrs, page, opts, s.extraRules), callOpts);
      titles = normalizeTitles(parseJsonLoose(raw2), raw2);
    }

    if (!titles.length) throw new Error('模型没有返回可用的标题，请重试或调整设置');
    state.lastAttrs = attrs;
    renderResults(titles, attrs, opts.maxLength);
    await saveHistory(titles);
    setStatus(`完成，用时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒。`);
  } catch (e) {
    setStatus('生成失败：' + e.message, true);
  } finally {
    setBusy(false);
    state.abort = null;
  }
}

function setBusy(b) {
  $('btnGenerate').disabled = b;
  $('btnGenerate').textContent = b ? '生成中…' : '生成标题';
  $('btnStop').classList.toggle('hidden', !b);
}

// ---------- 结果 ----------
function renderResults(titles, attrs, maxLength) {
  $('resultCard').classList.remove('hidden');
  const box = $('results');
  box.innerHTML = '';
  titles.forEach((t, idx) => {
    const div = document.createElement('div');
    div.className = 'result';
    const ta = document.createElement('textarea');
    ta.rows = 3;
    ta.value = t.title;
    const cn = document.createElement('div');
    cn.className = 'cn';
    cn.textContent = t.cn ? '释义：' + t.cn : '';
    const meta = document.createElement('div');
    meta.className = 'meta';
    const len = document.createElement('span');
    const upd = () => {
      const n = ta.value.length;
      len.className = 'len ' + (n > maxLength ? 'over' : 'ok');
      len.textContent = `#${idx + 1}  ${n} / ${maxLength} 字符${n > maxLength ? '（超长）' : ''}`;
      cutBtn.classList.toggle('hidden', n <= maxLength);
    };
    const btns = document.createElement('div');
    btns.className = 'btns';
    const cutBtn = mkBtn('截断', () => { ta.value = truncateWords(ta.value, maxLength); upd(); });
    const copyBtn = mkBtn('复制', () => copyText(ta.value));
    const fillBtn = mkBtn('填入页面', () => fillToPage(ta.value));
    fillBtn.title = '先在网页上点一下标题输入框，再点这里';
    btns.append(cutBtn, copyBtn, fillBtn);
    meta.append(len, btns);
    ta.addEventListener('input', upd);
    div.append(ta, cn, meta);
    box.appendChild(div);
    upd();
  });
  $('attrBox').classList.toggle('hidden', !attrs);
  $('attrs').textContent = attrs ? JSON.stringify(attrs, null, 2) : '';
}

function mkBtn(text, onclick) {
  const b = document.createElement('button');
  b.className = 'small-btn';
  b.textContent = text;
  b.onclick = onclick;
  return b;
}

function truncateWords(s, max) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const i = cut.lastIndexOf(' ');
  return (i > max * 0.6 ? cut.slice(0, i) : s.slice(0, max)).replace(/[\s,;/&-]+$/, '');
}

function copyAll() {
  const all = [...$('results').querySelectorAll('textarea')].map((t) => t.value).join('\n');
  copyText(all);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('已复制');
}

async function fillToPage(text) {
  try {
    const tab = await getActiveTab();
    if (!tab?.id) throw new Error('没有找到当前网页');
    // 先尝试各个 frame 里当前获得焦点的输入框
    let res = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true }, func: fillTitleInPage, args: [text, false]
    });
    if (!res.some((r) => r.result)) {
      // 再尝试主页面里名字像“标题”的输入框
      res = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: fillTitleInPage, args: [text, true]
      });
    }
    if (res.some((r) => r.result)) toast('已填入页面');
    else toast('没找到输入框：请先在网页上点一下标题输入框');
  } catch (e) {
    toast('填入失败：' + e.message);
  }
}

// 注入到网页里执行（必须自包含）
function fillTitleInPage(text, fallback) {
  const isField = (el) => el && (el.tagName === 'TEXTAREA' ||
    (el.tagName === 'INPUT' && /^(text|search|)$/i.test(el.getAttribute('type') || '')) || el.isContentEditable);
  let el = document.activeElement;
  if (!isField(el)) {
    if (!fallback) return false;
    el = [...document.querySelectorAll('input:not([type]),input[type=text],textarea')].find((e) =>
      /title|subject|标题|商品名称/i.test([e.name, e.id, e.placeholder, e.getAttribute('aria-label')].join(' ')));
    if (!el) return false;
  }
  el.focus();
  if (el.isContentEditable) {
    document.execCommand('selectAll');
    document.execCommand('insertText', false, text);
  } else {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return true;
}

// ---------- 历史 ----------
async function saveHistory(titles) {
  const { history = [] } = await chrome.storage.local.get('history');
  history.unshift({
    time: Date.now(),
    url: state.page?.url || '',
    pageTitle: state.page?.title || '',
    titles: titles.map((t) => t.title)
  });
  await chrome.storage.local.set({ history: history.slice(0, 50) });
  if ($('historyBox').open) renderHistory();
}

async function renderHistory() {
  if (!$('historyBox').open) return;
  const { history = [] } = await chrome.storage.local.get('history');
  const box = $('history');
  box.innerHTML = history.length ? '' : '<div class="muted">暂无</div>';
  for (const h of history) {
    const div = document.createElement('div');
    div.className = 'hist';
    const when = document.createElement('div');
    when.className = 'when';
    when.textContent = new Date(h.time).toLocaleString() + (h.pageTitle ? ' · ' + h.pageTitle.slice(0, 40) : '');
    div.appendChild(when);
    for (const t of h.titles) {
      const line = document.createElement('div');
      line.className = 't';
      line.textContent = t;
      line.title = '点击复制';
      line.onclick = () => copyText(t);
      div.appendChild(line);
    }
    box.appendChild(div);
  }
}

// ---------- 工具 ----------
function setStatus(msg, isErr = false) {
  const el = $('status');
  el.textContent = msg;
  el.classList.toggle('err', isErr);
}

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 1800);
}
