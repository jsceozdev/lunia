import dotenv from "dotenv";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  completeActivity,
  createActivity,
  failActivity,
  getActivity,
  listActivities
} from "./storage.js";
import {
  designPageBlueprint,
  generateActivitySpec,
  parseRequirementSpec
} from "./minimax.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, "../.env") });

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "../public")));

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function createHtml(spec) {
  const sectionHtml = spec.sections
    .map(
      (item) => `
      <section class="card">
        <h2>${escapeHtml(item.heading)}</h2>
        <p>${escapeHtml(item.content)}</p>
      </section>`
    )
    .join("\n");

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(spec.title)}</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: linear-gradient(160deg, #18122b, #393053, #635985);
      color: #fff;
    }
    main { max-width: 640px; margin: 0 auto; padding: 24px 16px 56px; }
    .hero { text-align: center; margin-bottom: 20px; }
    .hero h1 { margin-bottom: 8px; font-size: 2rem; }
    .hero p { margin: 0; opacity: .88; }
    .card {
      background: rgba(255, 255, 255, .1);
      border: 1px solid rgba(255,255,255,.25);
      border-radius: 14px;
      padding: 14px 16px;
      margin-bottom: 12px;
      backdrop-filter: blur(4px);
    }
    .cta {
      margin-top: 20px;
      display: block;
      text-align: center;
      text-decoration: none;
      font-weight: 600;
      color: #231942;
      background: #f7d716;
      border-radius: 999px;
      padding: 12px 16px;
    }
  </style>
</head>
<body>
  <main>
    <header class="hero">
      <h1>${escapeHtml(spec.title)}</h1>
      <p>${escapeHtml(spec.theme)}</p>
    </header>
    ${sectionHtml}
    <a class="cta" href="#">${escapeHtml(spec.cta)}</a>
  </main>
</body>
</html>`;
}

function getPrompt(req) {
  return String(req.body?.prompt || "").trim();
}

app.post("/api/requirements/parse", async (req, res) => {
  const prompt = getPrompt(req);
  if (!prompt) {
    return res.status(400).json({ error: "prompt 不能为空" });
  }

  try {
    const { requirementSpec } = await parseRequirementSpec(prompt, process.env);
    return res.json({ prompt, requirementSpec });
  } catch (error) {
    const message = error instanceof Error ? error.message : "需求解析失败";
    return res.status(500).json({ error: message });
  }
});

app.post("/api/design/compose", async (req, res) => {
  const requirementSpec = req.body?.requirementSpec;
  if (!requirementSpec || typeof requirementSpec !== "object") {
    return res.status(400).json({ error: "requirementSpec 不能为空且必须是对象" });
  }

  try {
    const { pageBlueprint } = await designPageBlueprint(requirementSpec, process.env);
    return res.json({ pageBlueprint });
  } catch (error) {
    const message = error instanceof Error ? error.message : "技术设计失败";
    return res.status(500).json({ error: message });
  }
});

app.post("/api/generate", async (req, res) => {
  const prompt = getPrompt(req);
  if (!prompt) {
    return res.status(400).json({ error: "prompt 不能为空" });
  }

  const id = createActivity(prompt);

  try {
    const requirementStep = await parseRequirementSpec(prompt, process.env);
    const designStep = await designPageBlueprint(requirementStep.requirementSpec, process.env);
    const copyStep = await generateActivitySpec({
      prompt,
      requirementSpec: requirementStep.requirementSpec,
      pageBlueprint: designStep.pageBlueprint,
      env: process.env
    });

    const html = createHtml(copyStep.spec);

    completeActivity({
      id,
      title: copyStep.spec.title,
      theme: copyStep.spec.theme,
      status: "completed",
      generatedHtml: html,
      requirementSpec: JSON.stringify(requirementStep.requirementSpec),
      pageBlueprint: JSON.stringify(designStep.pageBlueprint),
      llmRaw: JSON.stringify({
        requirementRaw: requirementStep.raw,
        designRaw: designStep.raw,
        copyRaw: copyStep.raw
      })
    });

    return res.json({
      id,
      ...copyStep.spec,
      requirementSpec: requirementStep.requirementSpec,
      pageBlueprint: designStep.pageBlueprint,
      previewUrl: `/preview/${id}`
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失败";
    failActivity(id, JSON.stringify({ message }), message);
    return res.status(500).json({ error: message, id });
  }
});

app.get("/api/activities", (req, res) => {
  const limit = Number(req.query.limit || 20);
  return res.json(listActivities(limit));
});

app.get("/api/activities/:id", (req, res) => {
  const id = Number(req.params.id);
  const row = getActivity(id);
  if (!row) {
    return res.status(404).json({ error: "activity 不存在" });
  }

  return res.json({
    ...row,
    requirement_spec: row.requirement_spec ? JSON.parse(row.requirement_spec) : null,
    page_blueprint: row.page_blueprint ? JSON.parse(row.page_blueprint) : null
  });
});

app.get("/preview/:id", (req, res) => {
  const id = Number(req.params.id);
  const row = getActivity(id);
  if (!row || !row.generated_html) {
    return res.status(404).send("页面未生成");
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.send(row.generated_html);
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`h5-activity-mvp running at http://localhost:${port}`);
});
