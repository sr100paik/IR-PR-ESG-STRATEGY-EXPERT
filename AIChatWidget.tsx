
import React, { useState, useRef, useEffect } from 'react';
import { MessageSquare, X, Send, Bot, Info } from 'lucide-react';

type Message = {
  role: 'user' | 'model';
  text: string;
};

const AIChatWidget: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'model',
      text: '안녕하십니까. 백승룡 프로의 AI 어시스턴트입니다. 경영 전략, IR, ESG 실무 등 궁금하신 사항에 대해 전문적인 조언을 드릴 수 있습니다.'
    }
  ]);
  const [isTyping, setIsTyping] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isTyping]);

  const handleSend = async () => {
    if (!input.trim() || isTyping) return;

    const userMessage = input.trim();
    const history = messages.slice(1).map((m) => ({ role: m.role, text: m.text }));
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', text: userMessage }]);
    setIsTyping(true);

    let assistantAdded = false;

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ history, userMessage }),
      });

      if (!response.ok) {
        let errMessage = `서비스 연결이 원활하지 않습니다 (HTTP ${response.status}). 잠시 후 다시 시도해 주시기 바랍니다.`;
        try {
          const rawText = await response.text();
          if (rawText) {
            try {
              const data = JSON.parse(rawText);
              if (typeof data?.error === 'string' && data.error.trim()) {
                errMessage = data.error;
              }
            } catch {
              const cleanSnippet = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
              if (cleanSnippet) {
                errMessage = `서비스 연결이 원활하지 않습니다 (HTTP ${response.status}: ${cleanSnippet}).`;
              }
            }
          }
        } catch {
          // keep status-based message
        }
        throw new Error(errMessage);
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/event-stream') || !response.body) {
        throw new Error('서버 응답 스트림을 열지 못했습니다. 잠시 후 다시 시도해 주시기 바랍니다.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const lines = rawEvent.split('\n');
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;

            let payload: { text?: string; error?: string; done?: boolean };
            try {
              payload = JSON.parse(jsonStr);
            } catch {
              continue;
            }

            if (payload.error) {
              throw new Error(payload.error);
            }

            if (payload.text) {
              fullText += payload.text;
              if (!assistantAdded) {
                assistantAdded = true;
                setMessages((prev) => [...prev, { role: 'model', text: fullText }]);
              } else {
                setMessages((prev) => {
                  const next = [...prev];
                  next[next.length - 1] = { role: 'model', text: fullText };
                  return next;
                });
              }
            }
          }
        }
      }

      if (!assistantAdded) {
        throw new Error('응답을 받지 못했습니다. 잠시 후 다시 시도해 주시기 바랍니다.');
      }
    } catch (error: unknown) {
      console.error('Chat Error:', error);
      const errorDisplay =
        error instanceof Error && error.message
          ? error.message
          : '서비스 연결이 원활하지 않습니다. 잠시 후 다시 시도해 주시기 바랍니다.';

      if (assistantAdded) {
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = {
            role: 'model',
            text: `${next[next.length - 1].text}\n\n[안내] ${errorDisplay}`,
          };
          return next;
        });
      } else {
        setMessages((prev) => [
          ...prev,
          {
            role: 'model',
            text: `죄송합니다. ${errorDisplay}`,
          },
        ]);
      }
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <div className="fixed bottom-6 right-6 z-[100] flex flex-col items-end">
      {isOpen && (
        <div className="mb-4 w-[350px] md:w-[400px] h-[580px] bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-slate-200 animate-in slide-in-from-bottom-5 duration-300">
          <div className="bg-[#0f172a] p-5 text-white flex items-center justify-between shadow-lg">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-600 rounded-full flex items-center justify-center border border-white/10 shadow-inner">
                <Bot size={22} />
              </div>
              <div>
                <h3 className="font-bold text-[15px] tracking-tight">백승룡 AI 어시스턴트</h3>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse"></span>
                  <span className="text-[10px] text-slate-400 uppercase font-bold tracking-widest">Consulting Online</span>
                </div>
              </div>
            </div>
            <button onClick={() => setIsOpen(false)} className="p-2 hover:bg-white/10 rounded-full transition-colors">
              <X size={20} />
            </button>
          </div>

          <div ref={scrollRef} className="flex-grow overflow-y-auto p-5 space-y-5 bg-[#f8fafc]">
            {messages.map((msg, idx) => (
              <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] p-4 rounded-2xl text-[13.5px] whitespace-pre-wrap leading-relaxed shadow-sm ${
                  msg.role === 'user'
                    ? 'bg-[#0f172a] text-white rounded-tr-none'
                    : 'bg-white text-slate-800 border border-slate-200 rounded-tl-none'
                }`}>
                  {msg.text}
                </div>
              </div>
            ))}
            {isTyping && (
              <div className="flex justify-start">
                <div className="bg-white border border-slate-200 p-3 rounded-2xl rounded-tl-none shadow-sm flex gap-1.5">
                  <span className="w-1.5 h-1.5 bg-slate-300 rounded-full animate-bounce"></span>
                  <span className="w-1.5 h-1.5 bg-slate-300 rounded-full animate-bounce [animation-delay:0.2s]"></span>
                  <span className="w-1.5 h-1.5 bg-slate-300 rounded-full animate-bounce [animation-delay:0.4s]"></span>
                </div>
              </div>
            )}
          </div>

          <div className="p-5 bg-white border-t border-slate-100">
            <div className="relative flex items-center">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="궁금하신 내용을 입력해 주세요..."
                className="w-full bg-slate-100 border-none rounded-full py-3.5 pl-6 pr-12 text-[14px] focus:ring-2 focus:ring-blue-500/10 transition-all outline-none"
              />
              <button
                onClick={handleSend}
                disabled={!input.trim() || isTyping}
                className={`absolute right-1.5 p-2.5 rounded-full transition-all ${
                  input.trim() && !isTyping ? 'bg-[#0f172a] text-white shadow-lg' : 'text-slate-300'
                }`}
              >
                <Send size={18} />
              </button>
            </div>
            <div className="mt-4 flex items-center justify-center gap-1.5">
              <Info size={11} className="text-slate-400" />
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-tighter">Powered by Gemini AI Technology</p>
            </div>
          </div>
        </div>
      )}

      <button 
        onClick={() => setIsOpen(!isOpen)}
        className={`w-14 h-14 md:w-16 md:h-16 rounded-full flex items-center justify-center shadow-2xl transition-all duration-300 transform active:scale-95 ${
          isOpen ? 'bg-white text-slate-900 rotate-90 scale-90' : 'bg-[#0f172a] text-white hover:scale-110'
        }`}
      >
        {isOpen ? <X size={28} /> : (
          <div className="relative">
            <MessageSquare size={28} />
            <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-blue-500 border-2 border-[#0f172a] rounded-full"></span>
          </div>
        )}
      </button>
    </div>
  );
};

export default AIChatWidget;
