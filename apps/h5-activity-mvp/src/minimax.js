import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const REQUIREMENT_SYSTEM_PROMPT = `你是资深增长产品经理。请把用户活动需求解析成结构化协议 RequirementSpec。
仅输出 JSON，字段：
{
  "version": "1.0",
  "goal": "拉新|促活|转化|品牌传播",
  "campaign_type": "抽奖|拼团|打卡|预约|报名|测试",
  "target_audience": { "age_range": "", "persona": [""] },
  "brand": { "name": "", "tone": [""], "constraints": [""] },
  "core_offer": { "value_prop": "", "reward": "" },
  "funnel": ["landing", "value_explain", "interaction", "conversion"],
  "inputs_required": [""],
  "compliance": { "sensitive_topics": [], "must_have_disclaimer": true },
  "output_requirements": { "page_count": 1, "style_keywords": [""], "cta_text": "" },
  "uncertainties": [""]
}
要求：
1. 字段必须完整，缺失时给出合理默认值。
2. 只输出 JSON，不要 Markdown。`;

const DESIGN_SYSTEM_PROMPT = `你是资深前端架构师，请基于 RequirementSpec 输出页面协议 PageBlueprint（server-driven UI）。
仅输出 JSON，字段：
{
  "version": "1.0",
  "page_id": "",
  "meta": { "title": "", "theme": "", "locale": "zh-CN" },
  "sections": [
    { "id": "hero", "type": "hero_banner", "props": { "headline": "", "subheadline": "", "image": "" } }
  ],
  "actions": {
    "primary_cta": { "type": "open_form|http_request|navigate", "target": "", "method": "POST", "url": "" }
  },
  "analytics": { "events": ["page_view", "cta_click", "submit_success"] },
  "fallback": { "when_component_missing": "render_placeholder", "when_api_error": "show_retry" }
}
要求：
1. 至少包含4个 sections，且必须包含 hero 和 cta。
2. props 字段必须可直接用于渲染。
3. 只输出 JSON，不要 Markdown。`;

const COPY_SYSTEM_PROMPT = `你是一名资深活动策划与H5文案设计师。基于 RequirementSpec 和 PageBlueprint 输出活动文案 JSON：
{
  "title": "活动标题",
  "theme": "风格关键词",
  "sections": [
    { "heading": "分段标题", "content": "分段文案" }
  ],
  "cta": "行动按钮文案"
}
要求：
1. 至少 4 个 sections；
2. 内容与输入协议一致；
3. 只返回合法 JSON。`;

function collectJsonCandidates(text) {
  const candidates = [];
  const stack = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === "{") {
      stack.push(i);
      continue;
    }

    if (char === "}" && stack.length > 0) {
      const start = stack.pop();
      if (stack.length === 0) {
        candidates.push(text.slice(start, i + 1));
      }
    }
  }

  return candidates;
}

function extractJson(text) {
  const trimmed = String(text || "").trim();

  const candidates = [trimmed, ...collectJsonCandidates(trimmed).reverse()];
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // continue
    }
  }

  throw new Error("LLM 返回内容中未找到可解析 JSON");
}

function parseApiError(data, rawText) {
  return String(
    data?.base_resp?.status_msg ||
      data?.error?.message ||
      data?.message ||
      rawText ||
      "请求失败"
  );
}

function pickMessageText(data) {
  return (
    data?.choices?.[0]?.message?.content ||
    data?.choices?.[0]?.text ||
    data?.reply ||
    data?.output_text ||
    data?.data?.reply ||
    ""
  );
}

async function requestByCurl(endpoint, apiKey, payload) {
  const args = [
    "-sS",
    "-X",
    "POST",
    endpoint,
    "-H",
    `Authorization: Bearer ${apiKey}`,
    "-H",
    "Content-Type: application/json",
    "-d",
    JSON.stringify(payload)
  ];

  const { stdout } = await execFileAsync("curl", args, { maxBuffer: 1024 * 1024 * 4 });
  const text = stdout.trim();
  if (!text) {
    throw new Error("Minimax curl 请求返回空响应");
  }
  return JSON.parse(text);
}

function getConfig(env) {
  const apiKey = env.MINIMAX_API_KEY || env.minimax_apikey || env.MINIMAX_APIKEY;
  if (!apiKey) {
    throw new Error("缺少 Minimax API key，请配置 MINIMAX_API_KEY 或 minimax_apikey");
  }

  return {
    apiKey,
    endpoint:
      env.MINIMAX_OPENAI_ENDPOINT ||
      env.MINIMAX_ENDPOINT ||
      env.MINIMAX_API_ENDPOINT ||
      "https://api.minimax.chat/v1/chat/completions",
    model: env.MINIMAX_MODEL || "MiniMax-M2.5"
  };
}

async function callModelJson({ env, systemPrompt, userContent, temperature = 0.5 }) {
  const { apiKey, endpoint, model } = getConfig(env);

  const payload = {
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userContent }
    ],
    temperature,
    response_format: { type: "json_object" }
  };

  let data;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    });

    const textBody = await response.text();
    try {
      data = textBody ? JSON.parse(textBody) : {};
    } catch {
      data = { raw: textBody };
    }

    if (!response.ok) {
      throw new Error(`Minimax 请求失败: ${response.status} ${parseApiError(data, textBody)}`);
    }
  } catch (error) {
    if (error instanceof Error && error.message === "fetch failed") {
      data = await requestByCurl(endpoint, apiKey, payload);
    } else {
      throw error;
    }
  }

  if (data?.base_resp?.status_code && data.base_resp.status_code !== 0) {
    throw new Error(`Minimax 业务错误: ${parseApiError(data, "")}`);
  }

  const parsed = extractJson(pickMessageText(data) || JSON.stringify(data));
  return { parsed, raw: data };
}

function normalizeRequirementSpec(spec) {
  return {
    version: "1.0",
    goal: String(spec.goal || "拉新"),
    campaign_type: String(spec.campaign_type || "抽奖"),
    target_audience: {
      age_range: String(spec?.target_audience?.age_range || "18-35"),
      persona: Array.isArray(spec?.target_audience?.persona) ? spec.target_audience.persona.map(String) : ["泛人群"]
    },
    brand: {
      name: String(spec?.brand?.name || "品牌方"),
      tone: Array.isArray(spec?.brand?.tone) ? spec.brand.tone.map(String) : ["年轻", "活力"],
      constraints: Array.isArray(spec?.brand?.constraints) ? spec.brand.constraints.map(String) : []
    },
    core_offer: {
      value_prop: String(spec?.core_offer?.value_prop || "参与活动获得奖励"),
      reward: String(spec?.core_offer?.reward || "限时权益")
    },
    funnel: Array.isArray(spec.funnel) && spec.funnel.length > 0
      ? spec.funnel.map(String)
      : ["landing", "value_explain", "interaction", "conversion"],
    inputs_required: Array.isArray(spec.inputs_required) ? spec.inputs_required.map(String) : ["手机号"],
    compliance: {
      sensitive_topics: Array.isArray(spec?.compliance?.sensitive_topics)
        ? spec.compliance.sensitive_topics.map(String)
        : [],
      must_have_disclaimer: Boolean(spec?.compliance?.must_have_disclaimer ?? true)
    },
    output_requirements: {
      page_count: Number(spec?.output_requirements?.page_count || 1),
      style_keywords: Array.isArray(spec?.output_requirements?.style_keywords)
        ? spec.output_requirements.style_keywords.map(String)
        : ["年轻", "互动"],
      cta_text: String(spec?.output_requirements?.cta_text || "立即参与")
    },
    uncertainties: Array.isArray(spec.uncertainties) ? spec.uncertainties.map(String) : []
  };
}

function normalizePageBlueprint(blueprint, requirementSpec) {
  const sections = Array.isArray(blueprint.sections) ? blueprint.sections : [];
  const normalizedSections = sections.slice(0, 8).map((section, index) => ({
    id: String(section.id || `section_${index + 1}`),
    type: String(section.type || "content_block"),
    props: section.props && typeof section.props === "object" ? section.props : {}
  }));

  const hasHero = normalizedSections.some((section) => section.id === "hero" || section.type === "hero_banner");
  const hasCta = normalizedSections.some((section) => section.id === "cta" || section.type.includes("cta"));

  if (!hasHero) {
    normalizedSections.unshift({
      id: "hero",
      type: "hero_banner",
      props: {
        headline: requirementSpec.core_offer.value_prop,
        subheadline: `目标：${requirementSpec.goal}`,
        image: ""
      }
    });
  }

  if (!hasCta) {
    normalizedSections.push({
      id: "cta",
      type: "sticky_cta",
      props: {
        text: requirementSpec.output_requirements.cta_text,
        action: "primary_cta"
      }
    });
  }

  while (normalizedSections.length < 4) {
    normalizedSections.push({
      id: `section_${normalizedSections.length + 1}`,
      type: "content_block",
      props: {
        heading: `模块 ${normalizedSections.length + 1}`,
        content: "待补充"
      }
    });
  }

  return {
    version: "1.0",
    page_id: String(blueprint.page_id || `campaign_${Date.now()}`),
    meta: {
      title: String(blueprint?.meta?.title || `${requirementSpec.goal}活动页`),
      theme: String(blueprint?.meta?.theme || requirementSpec.output_requirements.style_keywords.join("、")),
      locale: "zh-CN"
    },
    sections: normalizedSections,
    actions: blueprint.actions && typeof blueprint.actions === "object"
      ? blueprint.actions
      : {
          primary_cta: {
            type: "open_form",
            target: "signup_form",
            method: "POST",
            url: "/api/campaign/signup"
          }
        },
    analytics: blueprint.analytics && typeof blueprint.analytics === "object"
      ? blueprint.analytics
      : { events: ["page_view", "cta_click", "submit_success"] },
    fallback: blueprint.fallback && typeof blueprint.fallback === "object"
      ? blueprint.fallback
      : { when_component_missing: "render_placeholder", when_api_error: "show_retry" }
  };
}

function normalizeActivityCopy(spec, requirementSpec) {
  const sections = Array.isArray(spec.sections) ? spec.sections : [];
  const safeSections = sections.slice(0, 8).map((item, index) => ({
    heading: String(item.heading || `亮点 ${index + 1}`),
    content: String(item.content || "敬请期待")
  }));

  while (safeSections.length < 4) {
    safeSections.push({
      heading: `亮点 ${safeSections.length + 1}`,
      content: `围绕“${requirementSpec.core_offer.value_prop}”打造沉浸式互动体验。`
    });
  }

  return {
    title: String(spec.title || `${requirementSpec.goal}活动`),
    theme: String(spec.theme || requirementSpec.output_requirements.style_keywords.join("、")),
    sections: safeSections,
    cta: String(spec.cta || requirementSpec.output_requirements.cta_text)
  };
}

export async function parseRequirementSpec(prompt, env) {
  const { parsed, raw } = await callModelJson({
    env,
    systemPrompt: REQUIREMENT_SYSTEM_PROMPT,
    userContent: prompt,
    temperature: 0.3
  });

  return { requirementSpec: normalizeRequirementSpec(parsed), raw };
}

export async function designPageBlueprint(requirementSpec, env) {
  const { parsed, raw } = await callModelJson({
    env,
    systemPrompt: DESIGN_SYSTEM_PROMPT,
    userContent: JSON.stringify(requirementSpec),
    temperature: 0.4
  });

  return {
    pageBlueprint: normalizePageBlueprint(parsed, requirementSpec),
    raw
  };
}

export async function generateActivitySpec({ prompt, requirementSpec, pageBlueprint, env }) {
  const userContent = JSON.stringify({ prompt, requirementSpec, pageBlueprint });
  const { parsed, raw } = await callModelJson({
    env,
    systemPrompt: COPY_SYSTEM_PROMPT,
    userContent,
    temperature: 0.7
  });

  return { spec: normalizeActivityCopy(parsed, requirementSpec), raw };
}
