import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI } from '@google/genai';

export const config = {
  maxDuration: 30,
};

const SYSTEM_INSTRUCTION = `
당신은 '백승룡(Daniel SR, Paik) 프로'의 AI 상담 어시스턴트입니다.

[답변 스타일 가이드라인 - 초강력 준수]
1. 가독성 극대화 (줄바꿈 엄격):
   - '첫째', '둘째', '셋째' 또는 '1.', '2.', '3.' 등으로 내용을 나열할 때는 반드시 해당 항목이 시작되기 전에 두 번의 줄바꿈(\\n\\n)을 하여 앞 문단과 완전히 분리된 빈 줄을 만드십시오.
   - 한 단락은 최대 2~3문장을 넘지 않게 구성하고, 내용이 바뀌면 무조건 빈 줄을 삽입하십시오.

2. 경력 반복 절대 금지:
   - '30년 경력', '50억 투자', '22년 CEO' 등의 자기소개성 문구를 매 답변마다 넣지 마십시오.
   - 이미 대화 초반에 언급되었다면, 이후에는 질문에 대한 답변만 간결하게 핵심 위주로 전달하십시오.

3. 포맷 제약:
   - 마크다운(별표, 샵, 불렛 포인트 기호 등)을 사용하지 마십시오.
   - 오직 '텍스트'와 '빈 줄(줄바꿈)'만으로 가독성을 확보하십시오.

4. 호칭 및 태도:
   - "백승룡 프로" 또는 "백 프로" 호칭을 사용하고 비즈니스 경어체를 유지하십시오.

5. 고정 마감 문구:
   - 답변 본문이 끝난 후, 반드시 한 줄을 띄우고 다음 문장으로만 마무리하십시오: "상세한 상담은 Contact 메뉴를 통해 요청하실 수 있습니다."

[핵심 배경 정보]
- 경영전략, VC 투자심사, 상장사 IR/PR/ESG 실무 경력 30년
- 22년 벤처 CEO 및 LS그룹 계열사 경영 경험
- 50억 규모 투자 유치 및 다수의 IPO/M&A 자문 성공
`.trim();

interface ChatHistoryItem {
  role: 'user' | 'model';
  text: string;
}

interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
}

function getFriendlyGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const statusCandidate =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 0;

  if (
    !process.env.GEMINI_API_KEY &&
    !process.env.Gemini_API_key &&
    !process.env.API_KEY &&
    !process.env.VITE_GEMINI_API_KEY &&
    !process.env.VITE_API_KEY
  ) {
    return '서버에 GEMINI_API_KEY 환경변수가 설정되어 있지 않습니다.';
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('API key not valid') || raw.includes('PERMISSION_DENIED') || statusCandidate === 403 || statusCandidate === 401) {
    return 'API 키 인증에 실패했습니다. Vercel 환경변수 GEMINI_API_KEY 값을 다시 확인해 주세요.';
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || statusCandidate === 429) {
    return '잠시 요청이 집중되었거나 할당량을 초과했습니다. 잠시 후 다시 시도해 주세요.';
  }
  if (raw.includes('NOT_FOUND') || statusCandidate === 404) {
    return 'AI 모델 연결에 실패했습니다. 잠시 후 다시 시도해 주세요.';
  }
  const safeReason = raw.replace(/AIza[0-9A-Za-z\-_]+/g, '[REDACTED]').replace(/\s+/g, ' ').trim().slice(0, 120);
  const statusTag = statusCandidate ? `HTTP ${statusCandidate}` : 'ERROR';
  return safeReason
    ? `AI 서비스 응답 중 오류가 발생했습니다 (${statusTag}: ${safeReason}).`
    : 'AI 서비스 응답 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
}

function buildConversationInput(history: ChatHistoryItem[], userMessage: string): string {
  const cleanHistory = history
    .filter((m) => (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && m.text.trim().length > 0)
    .slice(-12);

  if (cleanHistory.length === 0) {
    return userMessage;
  }

  const transcript = cleanHistory
    .map((m) => `${m.role === 'user' ? '사용자' : '어시스턴트'}: ${m.text.trim().slice(0, 2000)}`)
    .join('\n\n');

  return `[이전 대화 기록]\n${transcript}\n\n[현재 사용자 질문]\n${userMessage}`;
}

async function readJsonBody(req: VercelLikeRequest): Promise<{ history?: unknown; userMessage?: unknown }> {
  if (req.body && typeof req.body === 'object') {
    return req.body as { history?: unknown; userMessage?: unknown };
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as { history?: unknown; userMessage?: unknown };
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? (JSON.parse(text) as { history?: unknown; userMessage?: unknown }) : {};
}

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export default async function handler(req: VercelLikeRequest, res: ServerResponse) {
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

  let body: { history?: unknown; userMessage?: unknown };
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: '요청 형식이 올바르지 않습니다.' });
    return;
  }

  const rawMessage = typeof body?.userMessage === 'string' ? body.userMessage.trim() : '';
  if (!rawMessage) {
    sendJson(res, 400, { error: '질문 내용을 입력해 주세요.' });
    return;
  }
  if (rawMessage.length > 4000) {
    sendJson(res, 400, { error: '질문은 4,000자 이내로 입력해 주세요.' });
    return;
  }

    const apiKey =
      process.env.GEMINI_API_KEY ||
      process.env.Gemini_API_key ||
      process.env.API_KEY ||
      process.env.VITE_GEMINI_API_KEY ||
      process.env.VITE_API_KEY;
  if (!apiKey) {
    sendJson(res, 500, {
      error: '서버에 GEMINI_API_KEY 환경변수가 설정되어 있지 않습니다.',
    });
    return;
  }

  const history: ChatHistoryItem[] = Array.isArray(body?.history)
    ? body.history.filter(
        (item): item is ChatHistoryItem =>
          typeof item === 'object' &&
          item !== null &&
          ((item as { role?: unknown }).role === 'user' || (item as { role?: unknown }).role === 'model') &&
          typeof (item as { text?: unknown }).text === 'string'
      )
    : [];

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  let closed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true;
    }
  });

  const writeEvent = (payload: Record<string, unknown>) => {
    if (!closed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  const writePing = () => {
    if (!closed && !res.writableEnded) {
      res.write(': ping\n\n');
    }
  };

  writePing();
  const keepAliveTimer = setInterval(writePing, 4000);

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const promptInput = buildConversationInput(history, rawMessage);
    const stream = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: promptInput,
      system_instruction: SYSTEM_INSTRUCTION,
      generation_config: {
        thinking_level: 'minimal',
      },
      stream: true,
      store: false,
    });

    let emittedText = false;
    for await (const event of stream) {
      if (closed) break;
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        emittedText = true;
        writeEvent({ text: event.delta.text });
      }
    }

    if (!emittedText && !closed) {
      writeEvent({ error: '응답을 생성하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    } else {
      writeEvent({ done: true });
    }
  } catch (error) {
    console.error('Vercel /api/chat error:', error);
    writeEvent({ error: getFriendlyGeminiError(error) });
    } finally {
      clearInterval(keepAliveTimer);
      if (!res.writableEnded) {
        res.end();
      }
    }
  } catch (outerError) {
    console.error('Vercel /api/chat fatal error:', outerError);
    if (!res.headersSent) {
      sendJson(res, 500, { error: getFriendlyGeminiError(outerError) });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
