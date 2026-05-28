const detailsEl = document.querySelector("#details");
const systemInfoEl = document.querySelector("#systemInfo");
const imagesEl = document.querySelector("#images");
const imagePreviewEl = document.querySelector("#imagePreview");
const solveBtn = document.querySelector("#solveBtn");
const sampleBtn = document.querySelector("#sampleBtn");
const statusEl = document.querySelector("#status");
const resultEl = document.querySelector("#result");

const sap4meUrl = "https://me.sap.com/servicessupport";
const maxImages = 4;
const maxImageBytes = 4_000_000;
const allowedImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
let selectedImages = [];

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderList(items = []) {
  if (!items.length) {
    return "<p>未返回。</p>";
  }
  return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function renderWeightTable(items = []) {
  return `
    <table class="score-table">
      <thead>
        <tr><th>来源</th><th>权重</th></tr>
      </thead>
      <tbody>
        ${items.map((item) => `<tr><td>${escapeHtml(item.source)}</td><td>${escapeHtml(item.weight)}</td></tr>`).join("")}
      </tbody>
    </table>
  `;
}

function renderSources(sources = []) {
  if (!sources.length) {
    return "<p>没有返回 grounding sources。不要直接采纳结论，建议走 SAP4ME case。</p>";
  }
  return `<ol class="source-list">${sources
    .map(
      (source) => `
        <li>
          <a href="${escapeHtml(source.uri)}" target="_blank" rel="noreferrer">${escapeHtml(source.title)}</a>
          <div class="source-meta">
            <span class="pill">Type: ${escapeHtml(source.type)}</span>
            <span class="pill">Weight: ${escapeHtml(source.weight)}</span>
            <span class="pill ${source.trusted ? "official_match" : "analysis_only"}">${source.trusted ? "Trusted" : "Background only"}</span>
          </div>
          <p class="source-reason">${escapeHtml(source.reason)}</p>
        </li>`
    )
    .join("")}</ol>`;
}

function renderAccuracy(accuracy = {}) {
  const verdict = accuracy.verdict || "case_required";
  const verdictText = {
    usable_with_change_control: "可采纳，但仍需按变更流程验证",
    review_required: "需要人工复核后再采纳",
    case_required: "证据不足，建议提 SAP4ME case"
  }[verdict] || verdict;

  return `
    <div class="section">
      <h2>准确性验证</h2>
      <div class="meta">
        <span class="pill ${accuracy.can_use_answer ? "official_match" : "needs_sap_case"}">${escapeHtml(verdictText)}</span>
        <span class="pill">Max weight: ${escapeHtml(accuracy.max_weight ?? 0)}</span>
        <span class="pill">Trusted sources: ${escapeHtml(accuracy.accepted_source_count ?? 0)}</span>
      </div>
      <p>${escapeHtml(accuracy.reason || "")}</p>
      ${renderWeightTable(accuracy.required_sources || [])}
    </div>
  `;
}

function renderAnswer(payload) {
  const answer = payload.answer || {};
  const solution = answer.solution || {};
  const caseInfo = answer.sap4me_case || {};
  const assessment = answer.evidence_assessment || {};
  const problem = answer.problem_understanding || {};
  const sources = payload.accuracy?.sources || payload.grounding?.sources || [];
  const queries = payload.grounding?.webSearchQueries || [];
  const confidence = answer.confidence || "analysis_only";

  resultEl.className = "result";
  resultEl.innerHTML = `
    <div class="section">
      <h2>结论</h2>
      <p>${escapeHtml(answer.summary || answer.raw || "未能解析模型输出。")}</p>
      <div class="meta">
        <span class="pill ${escapeHtml(confidence)}">${escapeHtml(confidence)}</span>
        <span class="pill">Component: ${escapeHtml(answer.likely_component || caseInfo.component || "未判断")}</span>
        <span class="pill">Model: ${escapeHtml(payload.model || "")}</span>
        <span class="pill">Images: ${escapeHtml(payload.imageCount ?? 0)}</span>
      </div>
    </div>

    <div class="section">
      <h2>问题理解</h2>
      <p><strong>Error signature:</strong> ${escapeHtml(problem.error_signature || "")}</p>
      <p><strong>Affected area:</strong> ${escapeHtml(problem.affected_area || "")}</p>
      <p><strong>Likely root cause:</strong> ${escapeHtml(problem.likely_root_cause || "")}</p>
    </div>

    ${renderAccuracy(payload.accuracy)}

    <div class="section">
      <h2>证据判断</h2>
      <p>${assessment.official_answer_found ? "已找到官方或强匹配证据。" : "未确认官方标准答案。"}</p>
      <p>${escapeHtml(assessment.why || "")}</p>
      <div class="meta">
        <span class="pill">Best source: ${escapeHtml(assessment.best_source_type || "none")}</span>
        <span class="pill">Weight: ${escapeHtml(assessment.best_source_weight ?? 0)}</span>
      </div>
      <div class="search-box mono">${escapeHtml(queries.join("\n") || "未返回搜索词。")}</div>
    </div>

    <div class="section">
      <h2>处理步骤</h2>
      ${renderList(solution.immediate_steps)}
    </div>

    <div class="section">
      <h2>验证方式</h2>
      ${renderList(solution.verification_steps)}
    </div>

    <div class="section">
      <h2>风险和补充分析</h2>
      ${renderList([...(solution.risk_notes || []), ...(answer.further_analysis || [])])}
    </div>

    <div class="section">
      <h2>SAP4ME Case</h2>
      <div class="case-box">
        <p><strong>是否建议建 case：</strong>${caseInfo.required ? "是" : "否"}</p>
        <p><strong>Priority：</strong>${escapeHtml(caseInfo.priority_suggestion || "Medium")}</p>
        <p><strong>Component：</strong>${escapeHtml(caseInfo.component || answer.likely_component || "")}</p>
        <p><strong>Subject：</strong>${escapeHtml(caseInfo.subject || "")}</p>
        <div class="security-note">本工具不会接收或保存 S-user 密码。请在 SAP4ME 官方页面完成 SSO/MFA 登录和提交。</div>
        <div class="mono" id="caseDraft">${escapeHtml(caseInfo.description || "")}</div>
        <div class="case-actions">
          <button type="button" id="copyCaseBtn">复制 case 草稿</button>
          <button type="button" id="openSapBtn" class="secondary">打开 SAP4ME 官方提单入口</button>
        </div>
      </div>
    </div>

    <div class="section">
      <h2>来源评分</h2>
      ${renderSources(sources)}
    </div>
  `;

  document.querySelector("#copyCaseBtn")?.addEventListener("click", async () => {
    const text = [
      `Subject: ${caseInfo.subject || ""}`,
      `Component: ${caseInfo.component || answer.likely_component || ""}`,
      `Priority: ${caseInfo.priority_suggestion || "Medium"}`,
      "",
      caseInfo.description || ""
    ].join("\n");
    await navigator.clipboard.writeText(text);
    statusEl.textContent = "已复制 SAP4ME case 草稿。";
  });

  document.querySelector("#openSapBtn")?.addEventListener("click", () => {
    window.open(sap4meUrl, "_blank", "noopener,noreferrer");
  });
}

function fileToPayload(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const dataUrl = String(reader.result || "");
      const [, base64 = ""] = dataUrl.split(",");
      resolve({
        name: file.name,
        mimeType: file.type,
        size: file.size,
        data: base64,
        previewUrl: dataUrl
      });
    });
    reader.addEventListener("error", () => reject(new Error(`无法读取图片：${file.name}`)));
    reader.readAsDataURL(file);
  });
}

function renderImagePreview() {
  if (!selectedImages.length) {
    imagePreviewEl.innerHTML = "";
    return;
  }

  imagePreviewEl.innerHTML = selectedImages
    .map(
      (image, index) => `
        <div class="image-tile">
          <img src="${escapeHtml(image.previewUrl)}" alt="${escapeHtml(image.name)}">
          <div>
            <strong>${escapeHtml(image.name)}</strong>
            <span>${Math.round(image.size / 1024)} KB</span>
          </div>
          <button type="button" class="icon-button" data-remove-image="${index}" aria-label="移除图片">×</button>
        </div>`
    )
    .join("");
}

async function handleImageSelection() {
  const files = [...(imagesEl.files || [])];
  const accepted = [];

  for (const file of files.slice(0, maxImages)) {
    if (!allowedImageTypes.has(file.type)) {
      statusEl.textContent = `${file.name} 不是支持的图片格式，请使用 PNG、JPEG 或 WebP。`;
      continue;
    }
    if (file.size > maxImageBytes) {
      statusEl.textContent = `${file.name} 超过 4MB，请压缩后再上传。`;
      continue;
    }
    accepted.push(await fileToPayload(file));
  }

  selectedImages = accepted;
  renderImagePreview();
  statusEl.textContent = accepted.length ? `已选择 ${accepted.length} 张图片。` : "等待输入。";
}

async function solve() {
  const details = detailsEl.value.trim();
  if (details.length < 20 && selectedImages.length === 0) {
    statusEl.textContent = "请粘贴更完整的 SAP error/dump details，或上传至少一张截图。";
    return;
  }

  solveBtn.disabled = true;
  statusEl.textContent = selectedImages.length
    ? "正在识别截图、调用 Gemini API，并使用 Google Search grounding 检索 SAP 来源..."
    : "正在调用 Gemini API，并使用 Google Search grounding 检索 SAP 官方/可信来源...";
  resultEl.className = "result empty";
  resultEl.textContent = "";

  try {
    const response = await fetch("/api/solve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        details,
        systemInfo: systemInfoEl.value.trim(),
        images: selectedImages.map(({ name, mimeType, data }) => ({ name, mimeType, data })),
        language: "zh-CN"
      })
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "请求失败");
    }
    statusEl.textContent = "分析完成。请优先查看准确性验证和来源评分。";
    renderAnswer(payload);
  } catch (error) {
    statusEl.textContent = error.message;
  } finally {
    solveBtn.disabled = false;
  }
}

sampleBtn.addEventListener("click", () => {
  detailsEl.value = `Runtime Errors         DBSQL_SQL_ERROR
ABAP Program           SAPLSD_ENTRY
Application Component  BC-DB-HDB
Short Text             SQL error "SQL code: 129, transaction rolled back by lock wait timeout"

Database error text: SQL message: transaction rolled back by lock wait timeout
The termination occurred in ABAP program or include "LSD_ENTRYF01".
Steps before dump: user saved billing document; several background jobs running; ST22 dump repeated since transport last night.`;
  systemInfoEl.value = `S/4HANA 2022 FPS02
SAP_BASIS 757
HANA 2.0 SPS07
Production client, issue started after batch window, affects billing save for multiple users.`;
});

imagesEl.addEventListener("change", handleImageSelection);
imagePreviewEl.addEventListener("click", (event) => {
  const removeIndex = event.target?.dataset?.removeImage;
  if (removeIndex === undefined) {
    return;
  }
  selectedImages.splice(Number(removeIndex), 1);
  imagesEl.value = "";
  renderImagePreview();
});
solveBtn.addEventListener("click", solve);
