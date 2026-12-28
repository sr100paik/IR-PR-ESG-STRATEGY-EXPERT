import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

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

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface ChatHistoryItem {
  role: 'user' | 'model';
  text: string;
}

function getFriendlyGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const statusCandidate =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;

  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 500,
      message: '서버에 Gemini API 키가 설정되어 있지 않습니다. Settings > Secrets에서 GEMINI_API_KEY를 확인해 주세요.',
    };
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || statusCandidate === 403) {
    return {
      status: 403,
      message: 'API 키 인증에 실패했습니다. Settings > Secrets 패널에서 유효한 키를 확인해 주세요.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || statusCandidate === 429) {
    return {
      status: 429,
      message: '잠시 요청이 집중되었거나 할당량을 초과했습니다. 잠시 후 다시 시도해 주세요.',
    };
  }
  if (raw.includes('NOT_FOUND') || statusCandidate === 404) {
    return {
      status: 404,
      message: 'AI 모델 연결에 실패했습니다. 잠시 후 다시 시도해 주세요.',
    };
  }
  return {
    status: 502,
    message: 'AI 서비스 응답 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
  };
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const body = req.body as { history?: unknown; userMessage?: unknown } | undefined;
    const rawMessage = typeof body?.userMessage === 'string' ? body.userMessage.trim() : '';

    if (!rawMessage) {
      res.status(400).json({ error: '질문 내용을 입력해 주세요.' });
      return;
    }
    if (rawMessage.length > 4000) {
      res.status(400).json({ error: '질문은 4,000자 이내로 입력해 주세요.' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: '서버에 Gemini API 키가 설정되어 있지 않습니다. Settings > Secrets에서 GEMINI_API_KEY를 확인해 주세요.',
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

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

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

    // Flush an immediate SSE comment and keep the proxy connection alive while waiting for the model
    writePing();
    const keepAliveTimer = setInterval(writePing, 4000);

    try {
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
      console.error('Gemini /api/chat error:', error);
      const { message } = getFriendlyGeminiError(error);
      writeEvent({ error: message });
    } finally {
      clearInterval(keepAliveTimer);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code.replace(
          'async connect(handlers) {',
          'async connect(handlers) { return;'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
