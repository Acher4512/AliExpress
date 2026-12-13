// 提示词：看图识别 + 组合标题

const ATTR_SCHEMA = `{
  "category": "商品类目（中文）",
  "product_cn": "商品中文名称",
  "product_en": "商品英文核心名称（买家常用搜索词）",
  "material": ["材质"],
  "color": ["颜色"],
  "style": ["风格/款式"],
  "features": ["功能卖点/设计细节"],
  "scenes": ["使用场景"],
  "audience": ["适用人群"],
  "quantity": "数量/套装信息，看不出则留空",
  "spec": "尺寸/规格，图中有明确依据才填",
  "visible_text": ["图片上能看到的文字"],
  "brand_or_logo": "图中出现的品牌或 logo，没有则留空",
  "keywords_en": ["5-10 个适合放进标题的英文搜索词"]
}`;

function pageBlock(page) {
  if (!page) return '';
  const parts = [];
  if (page.title) parts.push(`页面标题：${page.title}`);
  if (page.h1 && page.h1 !== page.title) parts.push(`主标题：${page.h1}`);
  if (page.desc) parts.push(`页面描述：${page.desc}`);
  if (page.selection) parts.push(`用户选中的文字：${page.selection}`);
  if (page.text) parts.push(`页面属性/详情文字（可能有噪音，仅供参考）：\n${page.text}`);
  return parts.length ? `\n\n【参考资料：来源网页】\n${parts.join('\n')}` : '';
}

function userBlock(opts) {
  const parts = [];
  if (opts.coreKeyword) parts.push(`核心关键词（放在标题最前面）：${opts.coreKeyword}`);
  if (opts.mustInclude) parts.push(`必须包含的词：${opts.mustInclude}`);
  if (opts.mustExclude) parts.push(`禁止出现的词：${opts.mustExclude}`);
  if (opts.note) parts.push(`补充说明：${opts.note}`);
  return parts.length ? `\n\n【用户要求（优先级最高）】\n${parts.join('\n')}` : '';
}

function rules(opts, extraRules) {
  const min = Math.round(opts.maxLength * 0.75);
  const isEn = /english|英语|英文/i.test(opts.language);
  const list = [
    `标题语言：${opts.language}。`,
    `每个标题长度不超过 ${opts.maxLength} 个字符（含空格），尽量写到 ${min} 个字符以上，充分利用标题空间。`,
    `结构：核心商品词靠前 + 关键属性（材质/规格/数量/功能/款式） + 适用场景或人群，语句自然，符合海外买家搜索习惯。`,
    `不要写任何品牌名、商标或可能侵权的词（除非出现在用户的“必须包含的词”中）。`,
    `不要写夸大或违规词，如 free shipping、best、hot sale、100%、cheap、top quality、No.1 等。`,
    `不要使用 ! ? * # ~ 等特殊符号和表情，不要重复堆砌同一个词。`,
    `不要编造图片和资料中没有依据的具体参数（尺寸、功率、容量等）。`,
    `生成 ${opts.count} 个侧重点不同的标题（例如：偏搜索词覆盖、偏卖点、偏场景人群）。`
  ];
  if (isEn) list.push('英文标题采用每个单词首字母大写（介词、冠词可小写）。');
  if (extraRules && extraRules.trim()) list.push(`团队规则：${extraRules.trim()}`);
  return list.map((r, i) => `${i + 1}. ${r}`).join('\n');
}

const TITLE_SCHEMA = `"titles": [ { "title": "标题", "cn": "该标题的中文意思" } ]`;

const SYSTEM = '你是资深跨境电商运营，精通速卖通（AliExpress）等平台的商品标题优化与 SEO，同时擅长从商品图片中准确识别商品信息。你只输出合法 JSON，不输出任何其他文字。';

function imageParts(dataUrls) {
  return dataUrls.map((url) => ({ type: 'image_url', image_url: { url } }));
}

// 一步：看图 + 写标题
export function buildOneStep(images, page, opts, extraRules) {
  const text = `下面是同一个商品的 ${images.length} 张图片。请先仔细识别商品，然后为它撰写商品标题。${pageBlock(page)}${userBlock(opts)}

【标题规则】
${rules(opts, extraRules)}

只输出如下 JSON：
{
  "attributes": ${ATTR_SCHEMA},
  ${TITLE_SCHEMA}
}`;
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: [{ type: 'text', text }, ...imageParts(images)] }
  ];
}

// 两步之一：只看图识别属性
export function buildVision(images, page) {
  const text = `下面是同一个商品的 ${images.length} 张图片。请仔细观察，识别商品信息，用于后续撰写跨境电商标题。识别要准确，看不出来的字段留空，不要猜测。${pageBlock(page)}

只输出如下 JSON：
${ATTR_SCHEMA}`;
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: [{ type: 'text', text }, ...imageParts(images)] }
  ];
}

// 两步之二 / 纯文字：根据属性和资料写标题
export function buildTitle(attributes, page, opts, extraRules) {
  const attrText = attributes
    ? `\n\n【商品识别结果（来自图片，可信度高）】\n${JSON.stringify(attributes, null, 2)}`
    : '';
  const text = `请为下面的商品撰写商品标题。${attrText}${pageBlock(page)}${userBlock(opts)}

【标题规则】
${rules(opts, extraRules)}

只输出如下 JSON：
{
  ${TITLE_SCHEMA}
}`;
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: text }
  ];
}

// 把模型返回的 titles 统一成 [{title, cn}]
export function normalizeTitles(obj, raw) {
  let list = obj?.titles;
  if (!Array.isArray(list)) {
    // 兜底：按行拆
    list = String(raw || '')
      .split('\n')
      .map((l) => l.replace(/^\s*(\d+[.)、]|[-*•])\s*/, '').trim())
      .filter((l) => l.length > 10 && !/[{}\[\]]/.test(l));
  }
  return list
    .map((t) => (typeof t === 'string' ? { title: t } : { title: t?.title || '', cn: t?.cn || '' }))
    .map((t) => ({ ...t, title: cleanTitle(t.title) }))
    .filter((t) => t.title);
}

export function cleanTitle(s) {
  return String(s || '')
    .replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
