/**
 * Node.js AI Service Client (Flow 3.4)
 * Resolution order:
 * 1. Python FastAPI `ai-service/` via AI_SERVICE_URL (trained scikit-learn ML + Gemini Hybrid)
 * 2. Direct Gemini API fallback if GEMINI_API_KEY is set on Node.js BE
 * 3. Lightweight rule-based fallback so Swagger/FE always work smoothly even offline
 */

const normalizeAnalysisResult = (raw, fallbackModel = 'rule-based-fallback') => {
  const priority = String(raw?.suggestedPriority || 'MEDIUM').toUpperCase();
  const subtasks = Array.isArray(raw?.subtasks)
    ? raw.subtasks
        .map((s) => (typeof s === 'string' ? { title: s.trim() } : { title: String(s?.title || '').trim() }))
        .filter((s) => s.title)
    : [];

  return {
    summary: String(raw?.summary || '').trim(),
    detailedDescription: String(raw?.detailedDescription || '').trim(),
    suggestedPriority: ['LOW', 'MEDIUM', 'HIGH'].includes(priority) ? priority : 'MEDIUM',
    estimatedHours: Number(raw?.estimatedHours) > 0 ? Number(raw.estimatedHours) : 3,
    subtasks,
    risksAndTips: Array.isArray(raw?.risksAndTips)
      ? raw.risksAndTips.map((t) => String(t).trim()).filter(Boolean)
      : [],
    model: String(raw?.model || fallbackModel)
  };
};

const callPythonAiService = async (payload) => {
  const baseUrl = (process.env.AI_SERVICE_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) return null;

  const serviceKey = (process.env.AI_SERVICE_KEY || '').trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    const res = await fetch(`${baseUrl}/ai/analyze-task`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(serviceKey ? { 'x-ai-service-key': serviceKey } : {})
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (!res.ok) {
      console.warn(`[AI Service]: Python ai-service returned HTTP ${res.status}`);
      return null;
    }

    const json = await res.json();
    if (json?.success && json?.data) {
      return normalizeAnalysisResult(json.data, 'python-ai-service');
    }
    return null;
  } catch (err) {
    console.warn(`[AI Service]: Python ai-service unreachable (${err.message}), falling back...`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
};

const callDirectGeminiFallback = async (payload) => {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;

  const modelName = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const langLabel = payload.language === 'en' ? 'English' : 'Vietnamese (Tiếng Việt)';

  const prompt = `
You are a senior technical project manager in LifeOS.
Analyze this meeting task and return ONLY valid JSON in ${langLabel}:
Meeting: ${payload.meetingTitle}
Agenda: ${payload.meetingAgenda || 'N/A'}
Assignee: ${payload.assigneeName || 'Team Member'}
Task Title: ${payload.taskTitle}
Requirement: ${payload.rawRequirement || payload.taskTitle}
Deadline: ${payload.deadline || 'Not specified'}

Schema:
{
  "summary": "1-2 sentence goal summary",
  "detailedDescription": "Clear actionable description and acceptance criteria",
  "suggestedPriority": "LOW" | "MEDIUM" | "HIGH",
  "estimatedHours": 4,
  "subtasks": [{ "title": "Step 1" }, { "title": "Step 2" }],
  "risksAndTips": ["Tip 1", "Tip 2"]
}
`.trim();

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.3,
          responseMimeType: 'application/json'
        }
      })
    });

    if (!res.ok) return null;
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    const parsed = JSON.parse(text);
    return normalizeAnalysisResult({ ...parsed, model: `node-fallback+${modelName}` });
  } catch (err) {
    console.warn(`[AI Service]: Direct Gemini fallback failed (${err.message})`);
    return null;
  }
};

const buildRuleBasedFallback = (payload) => {
  const text = `${payload.taskTitle} ${payload.rawRequirement || ''}`.toLowerCase();
  const isHigh = /(urgent|gấp|critical|crash|payment|payos|auth|security|deploy|livekit|ai|sập)/.test(text);
  const isLow = /(typo|chính tả|readme|icon|color|màu|nhỏ|css)/.test(text);
  const suggestedPriority = isHigh ? 'HIGH' : isLow ? 'LOW' : 'MEDIUM';
  const estimatedHours = isHigh ? 6 : isLow ? 2 : 4;

  const isEn = payload.language === 'en';
  const hasMeeting = Boolean(payload.meetingTitle && String(payload.meetingTitle).trim());
  const summary = hasMeeting
    ? (isEn
        ? `Deliver "${payload.taskTitle}" for meeting "${payload.meetingTitle}".`
        : `Hoàn thành đầu việc "${payload.taskTitle}" trong cuộc họp "${payload.meetingTitle}".`)
    : (isEn
        ? `Deliver personal task "${payload.taskTitle}".`
        : `Hoàn thành đầu việc cá nhân "${payload.taskTitle}".`);

  return normalizeAnalysisResult({
    summary,
    detailedDescription: isEn
      ? `Requirement: ${payload.rawRequirement || payload.taskTitle}\nAssignee: ${payload.assigneeName || 'Member'}\nEstimated effort: ~${estimatedHours}h.`
      : `Yêu cầu chi tiết: ${payload.rawRequirement || payload.taskTitle}\nNgười phụ trách: ${payload.assigneeName || 'Thành viên'}\nThời lượng dự kiến: ~${estimatedHours} giờ.`,
    suggestedPriority,
    estimatedHours,
    subtasks: isEn
      ? [
          { title: 'Clarify scope, inputs, and acceptance criteria' },
          { title: 'Implement core functionality' },
          { title: 'Verify edge cases and test thoroughly' },
          { title: 'Review and report completion to meeting host' }
        ]
      : [
          { title: 'Làm rõ phạm vi yêu cầu và tiêu chí nghiệm thu' },
          { title: 'Triển khai chức năng chính theo đúng thiết kế' },
          { title: 'Kiểm thử các trường hợp biên và sửa lỗi phát sinh' },
          { title: 'Cập nhật trạng thái DONE trên Kanban và báo cáo Host' }
        ],
    risksAndTips: isEn
      ? ['Break work into small verifiable steps and update Kanban status early.']
      : ['Chia nhỏ đầu việc theo từng bước và cập nhật tiến độ sớm nếu gặp vướng mắc.'],
    model: 'node-rule-based-fallback'
  });
};

const analyzeMeetingTaskWithAI = async (payload) => {
  const pythonResult = await callPythonAiService(payload);
  if (pythonResult) return pythonResult;

  const geminiResult = await callDirectGeminiFallback(payload);
  if (geminiResult) return geminiResult;

  return buildRuleBasedFallback(payload);
};

const extractFaceProfileWithAI = async ({ imageBase64 }) => {
  const baseUrl = (process.env.AI_SERVICE_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    const err = new Error('AI_SERVICE_URL is not configured for face extraction.');
    err.status = 503;
    throw err;
  }

  const serviceKey = (process.env.AI_SERVICE_KEY || '').trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    const res = await fetch(`${baseUrl}/ai/face/extract`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(serviceKey ? { 'x-ai-service-key': serviceKey } : {})
      },
      body: JSON.stringify({ imageBase64 }),
      signal: controller.signal
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.success) {
      const err = new Error(json?.detail || json?.message || `AI face extract failed (HTTP ${res.status})`);
      err.status = res.status >= 400 && res.status < 500 ? res.status : 502;
      throw err;
    }
    return json.data;
  } finally {
    clearTimeout(timeout);
  }
};

const verifyMeetingFaceWithAI = async ({ imageBase64, referenceDescriptor = null, threshold = 0.78 }) => {
  const baseUrl = (process.env.AI_SERVICE_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    return {
      faceDetected: true,
      faceCount: 1,
      identityMatched: null,
      similarity: 1,
      status: 'PRESENT',
      model: 'ai-service-unconfigured-fallback'
    };
  }

  const serviceKey = (process.env.AI_SERVICE_KEY || '').trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(`${baseUrl}/ai/face/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(serviceKey ? { 'x-ai-service-key': serviceKey } : {})
      },
      body: JSON.stringify({
        imageBase64,
        referenceDescriptor: Array.isArray(referenceDescriptor) && referenceDescriptor.length > 0
          ? referenceDescriptor
          : null,
        threshold
      }),
      signal: controller.signal
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = await res.json();
    if (!json?.success || !json?.data) {
      throw new Error('Invalid AI face verify response');
    }
    return json.data;
  } catch (err) {
    console.warn(`[AI Service]: Python face verify unavailable (${err.message})`);
    return {
      faceDetected: false,
      faceCount: 0,
      identityMatched: null,
      similarity: 0,
      status: 'ABSENT',
      model: 'ai-face-error-fallback',
      error: err.message
    };
  } finally {
    clearTimeout(timeout);
  }
};

module.exports = {
  analyzeMeetingTaskWithAI,
  extractFaceProfileWithAI,
  verifyMeetingFaceWithAI
};
