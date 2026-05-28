import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import dns from "node:dns";

dns.setDefaultResultOrder("ipv4first");

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(__dirname, "public");
const port = Number(process.env.PORT || 5173);
const model = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";
const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
const geminiApiBaseUrl = process.env.GEMINI_API_BASE_URL || "https://generativelanguage.googleapis.com";
const requestTimeoutMs = Number(process.env.GEMINI_TIMEOUT_MS || 120_000);
const maxRequestBytes = Number(process.env.MAX_REQUEST_BYTES || 25_000_000);
const maxImages = Number(process.env.MAX_IMAGES || 4);
const maxImageBytes = Number(process.env.MAX_IMAGE_BYTES || 4_000_000);
const allowedImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload)
  });
  res.end(payload);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > maxRequestBytes) {
      throw new Error(`Input is too large. Keep the total request under ${Math.round(maxRequestBytes / 1_000_000)} MB.`);
    }
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function extractResponseText(data) {
  return data?.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim() || "";
}

function sanitizeImages(images = []) {
  if (!Array.isArray(images)) {
    return [];
  }

  return images.slice(0, maxImages).map((image, index) => {
    const mimeType = image.mimeType || "";
    const data = image.data || "";
    const name = image.name || `image-${index + 1}`;
    if (!allowedImageTypes.has(mimeType)) {
      throw new Error(`Unsupported image type for ${name}. Use PNG, JPEG, or WebP.`);
    }
    if (!/^[A-Za-z0-9+/=]+$/.test(data)) {
      throw new Error(`Invalid base64 image data for ${name}.`);
    }
    const byteLength = Buffer.byteLength(data, "base64");
    if (byteLength > maxImageBytes) {
      throw new Error(`${name} is too large. Keep each image under ${Math.round(maxImageBytes / 1_000_000)} MB.`);
    }
    return { name, mimeType, data, byteLength };
  });
}

function classifySource(source) {
  const uri = (source.uri || "").toLowerCase();
  const title = (source.title || "").toLowerCase();
  const text = `${uri} ${title}`;

  if (
    text.includes("launchpad.support.sap.com/#/notes/") ||
    text.includes("me.sap.com/notes/") ||
    text.includes("sap note") ||
    text.includes("sap notes")
  ) {
    return {
      type: "SAP Note",
      weight: 10,
      trusted: true,
      reason: "SAP Note is the highest priority support source."
    };
  }

  if (
    text.includes("userapps.support.sap.com/sap/support/knowledge/") ||
    text.includes("support.sap.com") ||
    text.includes("me.sap.com/knowledge/") ||
    text.includes("kba") ||
    text.includes("knowledge base article")
  ) {
    return {
      type: "Official SAP KBA",
      weight: 10,
      trusted: true,
      reason: "Official SAP knowledge base/support source."
    };
  }

  if (
    text.includes("help.sap.com") ||
    text.includes("learning.sap.com") ||
    text.includes("developers.sap.com") ||
    text.includes("sap.com/docs")
  ) {
    return {
      type: "Official SAP Documentation",
      weight: 9,
      trusted: true,
      reason: "Official SAP documentation."
    };
  }

  if (text.includes("community.sap.com") || text.includes("answers.sap.com")) {
    const accepted = text.includes("accepted") || text.includes("best answer") || text.includes("solved");
    return {
      type: accepted ? "SAP Community accepted answer" : "SAP Community",
      weight: accepted ? 8 : 6,
      trusted: accepted,
      reason: accepted
        ? "SAP Community page appears to identify an accepted or solved answer."
        : "SAP Community is useful, but this source is not clearly marked as accepted."
    };
  }

  if (text.includes("blogs.sap.com") || text.includes("community.sap.com/t5/technology-blogs-by-sap")) {
    return {
      type: "Verified/ordinary blog",
      weight: 3,
      trusted: false,
      reason: "Blog content is low-weight evidence and needs manual validation against the exact system context."
    };
  }

  if (text.includes("sap")) {
    return {
      type: "SAP-related blog/site",
      weight: 3,
      trusted: false,
      reason: "SAP-related but not an official support/documentation source."
    };
  }

  return {
    type: "Ordinary blog/site",
    weight: 3,
    trusted: false,
    reason: "Low-trust source. Use only as background context."
  };
}

function extractGrounding(data) {
  const metadata = data?.candidates?.[0]?.groundingMetadata || {};
  const chunks = metadata.groundingChunks || [];
  const supports = metadata.groundingSupports || [];
  const sources = chunks
    .map((chunk, index) => {
      const source = {
        id: index + 1,
        title: chunk.web?.title || "Untitled source",
        uri: chunk.web?.uri || ""
      };
      return { ...source, ...classifySource(source) };
    })
    .filter((source) => source.uri);

  return {
    webSearchQueries: metadata.webSearchQueries || [],
    searchEntryPoint: metadata.searchEntryPoint?.renderedContent || "",
    sources,
    supports: supports.map((support) => ({
      text: support.segment?.text || "",
      sourceIds: (support.groundingChunkIndices || []).map((index) => index + 1)
    }))
  };
}

function validateAccuracy(answer, grounding) {
  const sources = grounding.sources || [];
  const trustedSources = sources.filter((source) => source.trusted);
  const maxWeight = sources.reduce((max, source) => Math.max(max, source.weight || 0), 0);
  const acceptedSourceCount = trustedSources.filter((source) => source.weight >= 8).length;
  const hasOfficialSource = trustedSources.some((source) => source.weight >= 9);
  const modelConfidence = answer?.confidence || "analysis_only";
  const officialFound = Boolean(answer?.evidence_assessment?.official_answer_found);

  let verdict = "case_required";
  let canUseAnswer = false;
  let reason = "No trusted SAP Note, official KBA, official documentation, or accepted SAP Community answer was found.";

  if (hasOfficialSource && officialFound && modelConfidence !== "analysis_only") {
    verdict = "usable_with_change_control";
    canUseAnswer = true;
    reason = "At least one official SAP source supports the answer. Validate in a non-production or approved change window.";
  } else if (acceptedSourceCount > 0 && maxWeight >= 8) {
    verdict = "review_required";
    reason = "A trusted community source was found, but no official source clearly confirms the fix.";
  } else if (maxWeight >= 9) {
    verdict = "review_required";
    reason = "Official SAP source was found, but the model did not clearly tie it to the final answer.";
  }

  return {
    verdict,
    can_use_answer: canUseAnswer,
    max_weight: maxWeight,
    accepted_source_count: acceptedSourceCount,
    required_sources: [
      { source: "SAP Note", weight: 10 },
      { source: "Official SAP KBA", weight: 10 },
      { source: "Official SAP Documentation", weight: 9 },
      { source: "SAP Community accepted answer", weight: 8 },
      { source: "Verified ordinary blog", weight: 3 }
    ],
    reason,
    sources
  };
}

function parseModelJson(text) {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text;
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1) {
    return null;
  }
  try {
    return JSON.parse(raw.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}

function buildPrompt({ details, systemInfo, language, images = [] }) {
  return `
You are a senior SAP Basis, ABAP, and functional support triage agent.

Your job:
1. Understand the SAP error, dump, log, trace, incident details, and any uploaded screenshots.
2. Search with Google Search grounding.
3. Summarize only evidence-backed actions.

If screenshots/images are provided:
- First read and transcribe the visible SAP error text, transaction code, dump fields, message class/number, component, program/include, stack, timestamp, and system/version hints.
- Use the transcribed image evidence together with the typed text.
- If an image is blurry or incomplete, list the missing fields in further_analysis.

Hard accuracy rules:
- The final solution must be supported by one of these source classes:
  SAP Note, Official SAP KBA, Official SAP Documentation, SAP Community accepted answer, or a clearly verified blog.
- Do not invent SAP Note/KBA numbers, transactions, parameters, report names, or correction steps.
- If you cannot find a source that directly matches the error and product/version context, do not present the solution as final. Mark it as needs_sap_case.
- Ordinary blogs are low confidence and can only be used as background unless they are clearly verified by matching official sources.

Source weights:
- SAP Note: 10
- Official SAP KBA: 10
- Official SAP Documentation: 9
- SAP Community accepted answer: 8
- Ordinary/verified blog: 3

Return JSON only, no Markdown. Schema:
{
  "summary": "one-sentence problem summary",
  "confidence": "official_match | strong_web_match | analysis_only | needs_sap_case",
  "likely_component": "most likely SAP component/module, e.g. BC-DB-HDB, BC-ABA-LA, FI-GL, CA-FLP-FE-COR",
  "problem_understanding": {
    "error_signature": "key error/dump signature",
    "affected_area": "SAP area/product",
    "likely_root_cause": "evidence-backed or clearly marked hypothesis"
  },
  "evidence_assessment": {
    "official_answer_found": true,
    "why": "why the evidence is or is not enough",
    "best_source_type": "SAP Note | Official SAP KBA | Official SAP Documentation | SAP Community accepted answer | Verified blog | none",
    "best_source_weight": 10
  },
  "solution": {
    "immediate_steps": ["steps"],
    "verification_steps": ["verification"],
    "risk_notes": ["risk/prerequisite notes"]
  },
  "further_analysis": ["minimum extra data needed if not enough evidence"],
  "sap4me_case": {
    "required": true,
    "priority_suggestion": "Low | Medium | High | Very High",
    "component": "most relevant SAP component/module",
    "subject": "case subject",
    "description": "complete English SAP4ME case description with issue, impact, evidence, attempted actions, and requested SAP support action"
  }
}

Output language: ${language || "zh-CN"}
System/environment info:
${systemInfo || "(not provided)"}

SAP error/dump details:
${details || "(not provided; use uploaded screenshots if present)"}

Uploaded image count: ${images.length}
`.trim();
}

async function solveSapIssue(input) {
  if (!apiKey) {
    return {
      error: "Missing GEMINI_API_KEY. Set it in the same PowerShell window and restart the service."
    };
  }

  const images = sanitizeImages(input.images);
  const parts = [
    { text: buildPrompt({ ...input, images }) },
    ...images.map((image) => ({
      inline_data: {
        mime_type: image.mimeType,
        data: image.data
      }
    }))
  ];

  const response = await fetch(`${geminiApiBaseUrl}/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey
    },
    signal: AbortSignal.timeout(requestTimeoutMs),
    body: JSON.stringify({
      contents: [{ parts }],
      tools: [{ google_search: {} }],
      generationConfig: {
        temperature: 0.2
      }
    })
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error?.message || `Gemini API failed: HTTP ${response.status}`);
  }

  const text = extractResponseText(data);
  const parsed = parseModelJson(text);
  const answer = parsed || { raw: text, confidence: "analysis_only" };
  const grounding = extractGrounding(data);
  const accuracy = validateAccuracy(answer, grounding);

  if (!accuracy.can_use_answer && answer.sap4me_case) {
    answer.sap4me_case.required = true;
  }

  return {
    model,
    imageCount: images.length,
    answer,
    rawText: text,
    grounding,
    accuracy
  };
}

async function handleStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const safePath = normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(publicDir, safePath);

  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const content = await readFile(filePath);
    res.writeHead(200, { "content-type": mimeTypes[extname(filePath)] || "application/octet-stream" });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "POST" && req.url === "/api/solve") {
      const body = await readBody(req);
      const imageCount = Array.isArray(body.images) ? body.images.length : 0;
      if ((!body.details || body.details.trim().length < 20) && imageCount === 0) {
        sendJson(res, 400, { error: "Paste more complete SAP error/dump details or upload at least one screenshot." });
        return;
      }
      const result = await solveSapIssue(body);
      sendJson(res, result.error ? 400 : 200, result);
      return;
    }

    if (req.method === "GET" && req.url === "/api/health") {
      sendJson(res, 200, { ok: true, model, hasApiKey: Boolean(apiKey) });
      return;
    }

    if (req.method === "GET") {
      await handleStatic(req, res);
      return;
    }

    res.writeHead(405);
    res.end("Method not allowed");
  } catch (error) {
    const cause = error.cause;
    const networkHint = error.message === "fetch failed" || error.name === "TimeoutError"
      ? "Cannot connect to Google Gemini API. Check network, VPN/proxy, firewall, or set GEMINI_API_BASE_URL to an accessible Gemini gateway."
      : "";
    sendJson(res, 500, {
      error: [error.message || "Server error", cause?.code, cause?.message, networkHint].filter(Boolean).join(" | ")
    });
  }
});

server.listen(port, () => {
  console.log(`SAP Error/Dump Solver running at http://localhost:${port}`);
});
