#!/usr/bin/env node
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const apiKey = process.env.MINIMAX_API_KEY || process.env.minimax_apikey || process.env.MINIMAX_APIKEY;
const endpoint = process.env.MINIMAX_OPENAI_ENDPOINT || "https://api.minimax.chat/v1/chat/completions";
const model = process.env.MINIMAX_MODEL || "MiniMax-M2.5";

if (!apiKey) {
  console.error("缺少 Minimax API key，请设置 MINIMAX_API_KEY 或 minimax_apikey");
  process.exit(1);
}

const payload = {
  model,
  messages: [
    { role: "system", content: "你是一个严谨的助手。" },
    { role: "user", content: "请只返回合法 JSON：{\"demo\":true,\"provider\":\"minimax\"}" }
  ],
  temperature: 0.2,
  response_format: { type: "json_object" }
};

async function requestByCurl() {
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
  return stdout;
}

let text;
let transport = "fetch";
try {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  text = await response.text();
} catch (error) {
  if (error instanceof Error && error.message === "fetch failed") {
    transport = "curl-fallback";
    text = await requestByCurl();
  } else {
    throw error;
  }
}

let data;
try {
  data = JSON.parse(text);
} catch {
  console.error("响应非 JSON:", text);
  process.exit(2);
}

console.log("Transport:", transport);
console.log("Model:", data.model);
console.log("Base Resp:", data.base_resp || null);
console.log("Assistant Content:", data.choices?.[0]?.message?.content || "");

if (data.base_resp?.status_code && data.base_resp.status_code !== 0) {
  console.error("Minimax 返回业务错误:", data.base_resp.status_msg);
  process.exit(3);
}
