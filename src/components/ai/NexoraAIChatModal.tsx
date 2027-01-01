import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { MathFormattedText } from './MathFormattedText';
import { pushBackHandler } from '../../lib/backHandler';
import {
  sendNexoraAiChat,
  fetchUserAiUsage,
  fetchAiSettings,
  subscribeToAiSettings,
  getBangladeshDateKey,
  getOrCreateGuestId,
  optimizeImage,
  AiChatMessage,
} from '../../lib/nexoraAiService';
import { DEFAULT_AI_DAILY_LIMIT, sanitizeDailyLimit } from '../../lib/aiModels';
import {
  Sparkles,
  Send,
  X,
  Trash2,
  Image as ImageIcon,
  Bot,
  User,
  Loader2,
  AlertCircle,
  BookOpen,
  Calculator,
  Atom,
  FlaskConical,
  RotateCcw,
} from 'lucide-react';

interface NexoraAIChatModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface FailedRetryPayload {
  prompt: string;
  image?: { base64: string; mimeType: string };
}

interface ChatMessageItem extends AiChatMessage {
  isError?: boolean;
  retryPayload?: FailedRetryPayload;
}

export const NexoraAIChatModal: React.FC<NexoraAIChatModalProps> = ({ isOpen, onClose }) => {
  const { currentUser, showToast, setHideBottomNavigation } = useApp();

  useEffect(() => {
    if (isOpen) {
      setHideBottomNavigation(true);
    } else {
      setHideBottomNavigation(false);
    }
    return () => {
      setHideBottomNavigation(false);
    };
  }, [isOpen, setHideBottomNavigation]);

  const [messages, setMessages] = useState<ChatMessageItem[]>(() => {
    try {
      const saved = localStorage.getItem('nexora_ai_chat_history');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });

  const [input, setInput] = useState('');
  const [selectedImage, setSelectedImage] = useState<{ base64: string; mimeType: string; previewUrl: string } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [usage, setUsage] = useState<{ count: number; dailyLimit: number; remaining: number }>(() => {
    try {
      const todayKey = getBangladeshDateKey();
      const cached = localStorage.getItem('nexora_ai_usage_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.date === todayKey && typeof parsed.remaining === 'number') {
          const limit = sanitizeDailyLimit(parsed.dailyLimit ?? DEFAULT_AI_DAILY_LIMIT);
          const count = Math.max(0, Math.floor(Number(parsed.count || 0)));
          return {
            count,
            dailyLimit: limit,
            remaining: Math.max(0, limit - count),
          };
        }
      }
    } catch {}
    return { count: 0, dailyLimit: DEFAULT_AI_DAILY_LIMIT, remaining: DEFAULT_AI_DAILY_LIMIT };
  });
  const aiWelcomeMsg = 'হ্যালো! আমি Nexora AI। গণিত, পদার্থ, রসায়ন বা যেকোনো পড়ালেখা বিষয়ক প্রশ্ন করো!';
  const [limitReached, setLimitReached] = useState(false);
  const [isDisabled, setIsDisabled] = useState(false);
  const [viewportStyle, setViewportStyle] = useState<React.CSSProperties>({});

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const requestInFlightRef = useRef<boolean>(false);

  // Dynamic viewport tracking for mobile virtual keyboard handling using dynamic viewport units & visualViewport
  useEffect(() => {
    if (!isOpen) return;

    const originalOverflow = document.body.style.overflow;
    if (window.innerWidth < 640) {
      document.body.style.overflow = 'hidden';
    }

    const updateViewport = () => {
      if (window.innerWidth < 640) {
        if (window.visualViewport) {
          const vv = window.visualViewport;
          setViewportStyle({
            position: 'fixed',
            top: `${vv.offsetTop + 8}px`,
            left: `${vv.offsetLeft + 8}px`,
            width: `${vv.width - 16}px`,
            height: `${vv.height - 16}px`,
            maxHeight: `${vv.height - 16}px`,
            zIndex: 50,
          });
        } else {
          setViewportStyle({
            position: 'fixed',
            top: '8px',
            bottom: '8px',
            left: '8px',
            right: '8px',
            height: 'calc(100dvh - 16px)',
            maxHeight: 'calc(100dvh - 16px)',
            zIndex: 50,
          });
        }
      } else {
        setViewportStyle({});
      }
    };

    updateViewport();

    window.visualViewport?.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, [isOpen]);

  // Intercept Android hardware Back button when AI Chat modal is open
  useEffect(() => {
    if (!isOpen) return;

    return pushBackHandler(() => {
      onClose();
      return true;
    });
  }, [isOpen, onClose]);

  // Save conversation history to local state
  useEffect(() => {
    try {
      localStorage.setItem('nexora_ai_chat_history', JSON.stringify(messages));
    } catch {}
  }, [messages]);

  // Load user usage & subscribe live to AI settings while modal is open
  useEffect(() => {
    if (!isOpen) return;

    let active = true;
    fetchAiSettings().then((st) => {
      if (!active) return;
      setIsDisabled(!st.enabled);
      setUsage((prev) => {
        const dailyLimit = sanitizeDailyLimit(st.dailyLimit);
        const remaining = Math.max(0, dailyLimit - prev.count);
        setLimitReached(remaining <= 0);
        return { ...prev, dailyLimit, remaining };
      });
    });

    const unsubscribe = subscribeToAiSettings((st) => {
      if (!active) return;
      setIsDisabled(!st.enabled);
      setUsage((prev) => {
        const dailyLimit = sanitizeDailyLimit(st.dailyLimit);
        const remaining = Math.max(0, dailyLimit - prev.count);
        setLimitReached(remaining <= 0);
        return { ...prev, dailyLimit, remaining };
      });
    });

    fetchUserAiUsage(currentUser?.uid).then((usg) => {
      if (!active) return;
      const todayKey = getBangladeshDateKey();
      const finalUsage =
        usg.date === todayKey
          ? usg
          : { ...usg, count: 0, remaining: usg.dailyLimit };

      setUsage(finalUsage);
      setLimitReached(finalUsage.remaining <= 0);
      try {
        localStorage.setItem(
          'nexora_ai_usage_cache',
          JSON.stringify({ ...finalUsage, date: todayKey })
        );
      } catch {}
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [isOpen, currentUser?.uid]);

  // Scroll to bottom when new messages arrive or loading/streaming state changes
  useEffect(() => {
    if (isOpen) {
      const rafId = requestAnimationFrame(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      });
      const timer = setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
      return () => {
        cancelAnimationFrame(rafId);
        clearTimeout(timer);
      };
    }
  }, [messages, isLoading, isOpen]);

  if (!isOpen) return null;

  const handleClearHistory = () => {
    setMessages([]);
    localStorage.removeItem('nexora_ai_chat_history');
    showToast('এআই চ্যাট হিস্ট্রি মুছে ফেলা হয়েছে', 'info');
  };

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 15 * 1024 * 1024) {
      showToast('ছবির সাইজ সর্বোচ্চ 15MB হতে পারবে', 'error');
      return;
    }

    setIsLoading(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const result = reader.result as string;
        // Optimize image asynchronously
        const optimized = await optimizeImage(result);
        setSelectedImage({
          base64: optimized.base64,
          mimeType: optimized.mimeType,
          previewUrl: URL.createObjectURL(file),
        });
      } catch (err) {
        console.error('Image optimization failed:', err);
        showToast('ছবিটি প্রসেস করা যাচ্ছে না। অন্য ছবি চেষ্টা করুন।', 'error');
      } finally {
        setIsLoading(false);
      }
    };
    reader.onerror = () => {
      setIsLoading(false);
      showToast('ছবি পড়তে সমস্যা হয়েছে', 'error');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveImage = () => {
    if (selectedImage?.previewUrl) {
      URL.revokeObjectURL(selectedImage.previewUrl);
    }
    setSelectedImage(null);
  };

  const handleSend = async (
    customPrompt?: string,
    retryImagePayload?: { base64: string; mimeType: string }
  ) => {
    if (isLoading || requestInFlightRef.current) return; // Prevent duplicate rapid requests

    const textToSend = (customPrompt || input).trim();
    const hasAttachedImage = Boolean(selectedImage || retryImagePayload);
    if (!textToSend && !hasAttachedImage) return;

    if (!currentUser?.uid) {
      showToast('Nexora AI ব্যবহার করতে অনুগ্রহ করে লগইন করুন।', 'warning');
      return;
    }

    if (isDisabled) {
      showToast('Nexora AI সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।', 'warning');
      return;
    }

    if (limitReached && currentUser?.role !== 'admin') {
      showToast('আজকের AI প্রশ্নের সীমা শেষ হয়েছে। আগামীকাল আবার প্রশ্ন করতে পারবে।', 'warning');
      return;
    }

    const promptText = textToSend || 'অনুগ্রহ করে এই ছবির বিষয়বস্তু সলভ করে দিন।';
    const userMsg: ChatMessageItem = {
      role: 'user',
      content: promptText,
      timestamp: new Date().toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' }),
    };

    const baseMessages = retryImagePayload
      ? messages.filter((m) => !m.isError)
      : [...messages.filter((m) => !m.isError), userMsg];

    if (!retryImagePayload) {
      setMessages((prev) => [...prev, userMsg]);
    }

    const originalInput = input;
    const originalImage = selectedImage;
    const imagePayload =
      retryImagePayload ||
      (selectedImage ? { base64: selectedImage.base64, mimeType: selectedImage.mimeType } : undefined);

    if (!customPrompt) setInput('');
    if (!retryImagePayload) handleRemoveImage();

    requestInFlightRef.current = true;
    setIsLoading(true);

    try {
      const guestId = getOrCreateGuestId();
      const apiMessages: AiChatMessage[] = baseMessages.map((m) => ({
        role: m.role,
        content: m.content,
        timestamp: m.timestamp,
      }));

      const finalRes = await sendNexoraAiChat({
        studentUid: currentUser?.uid,
        studentEmail: currentUser?.email,
        guestId,
        userRole: currentUser?.role,
        messages: apiMessages,
        image: imagePayload,
      });

      if (!finalRes.success) {
        if (!customPrompt && !retryImagePayload) setInput(originalInput);
        if (originalImage && !retryImagePayload) setSelectedImage(originalImage);

        if (finalRes.disabled) setIsDisabled(true);
        if (finalRes.limitReached) setLimitReached(true);
        if (finalRes.usage) {
          setUsage(finalRes.usage);
          try {
            const todayKey = getBangladeshDateKey();
            localStorage.setItem(
              'nexora_ai_usage_cache',
              JSON.stringify({ ...finalRes.usage, date: todayKey })
            );
          } catch {}
        }

        const errText =
          finalRes.error || 'উত্তর তৈরি করা যাচ্ছে না। অনুগ্রহ করে আবার চেষ্টা করুন।';
        showToast(errText, finalRes.disabled || finalRes.limitReached ? 'warning' : 'error');

        const canRetry = !finalRes.disabled && !finalRes.limitReached && !finalRes.authRequired;
        setMessages((prev) => [
          ...prev,
          {
            role: 'model',
            content: errText,
            timestamp: new Date().toLocaleTimeString('bn-BD', {
              hour: '2-digit',
              minute: '2-digit',
            }),
            isError: true,
            retryPayload: canRetry ? { prompt: promptText, image: imagePayload } : undefined,
          },
        ]);
      } else if (finalRes.reply) {
        const aiMsg: ChatMessageItem = {
          role: 'model',
          content: finalRes.reply,
          timestamp: new Date().toLocaleTimeString('bn-BD', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        };
        setMessages((prev) => [...prev, aiMsg]);

        if (finalRes.usage) {
          setUsage(finalRes.usage);
          setLimitReached(finalRes.usage.remaining <= 0);
          try {
            const todayKey = getBangladeshDateKey();
            localStorage.setItem(
              'nexora_ai_usage_cache',
              JSON.stringify({ ...finalRes.usage, date: todayKey })
            );
          } catch {}
        }
      }
    } catch (err) {
      console.error('Failed to send AI message:', err);
      if (!customPrompt && !retryImagePayload) setInput(originalInput);
      if (originalImage && !retryImagePayload) setSelectedImage(originalImage);

      const errorMsg =
        typeof navigator !== 'undefined' && !navigator.onLine
          ? 'ইন্টারনেট সংযোগ নেই। আপনার সংযোগটি পরীক্ষা করে আবার চেষ্টা করুন।'
          : 'সার্ভারের সাথে সংযোগ স্থাপন করতে সমস্যা হচ্ছে। পরে আবার চেষ্টা করুন।';

      showToast(errorMsg, 'error');
      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          content: errorMsg,
          timestamp: new Date().toLocaleTimeString('bn-BD', {
            hour: '2-digit',
            minute: '2-digit',
          }),
          isError: true,
          retryPayload: { prompt: promptText, image: imagePayload },
        },
      ]);
    } finally {
      requestInFlightRef.current = false;
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const suggestions = [
    { icon: Calculator, label: 'গণিত প্রবলেম সলভ', prompt: 'এইচএসসি ও এসএসসি লেভেলের জটিল গণিত সমস্যা সমাধান করার নিয়ম ও সূত্র বুঝিয়ে দাও।' },
    { icon: Atom, label: 'পদার্থবিজ্ঞান সূত্র', prompt: 'পদার্থবিজ্ঞানের প্রধান গতি ও বলের সূত্রগুলো উদাহরণসহ বুঝিয়ে বলো।' },
    { icon: FlaskConical, label: 'রসায়ন বিক্রিয়া সমতা', prompt: 'রসায়নের জারণ-বিজারণ ও রাসায়নিক বিক্রিয়া সমতাকরণের ধাপগুলো উদাহরণসহ ব্যাখ্যা করো।' },
    { icon: BookOpen, label: 'MCQ সমাধান ও ব্যাখ্যা', prompt: 'পড়ালেখায় MCQ প্রশ্ন সঠিক ভাবে উত্তর করার ও কনসেপ্ট মনে রাখার টিপস দাও।' },
  ];

  if (!isOpen) return null;

  return (
    <>
      {/* Mobile Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/40 dark:bg-slate-950/65 backdrop-blur-sm z-40 sm:hidden transition-opacity"
        onClick={onClose}
      />

      <div
        style={viewportStyle}
        data-glow="brand"
        data-glow-2="brand"
        data-glow-level={2}
        className="fixed inset-x-2 bottom-2 top-12 sm:inset-auto sm:right-6 sm:bottom-24 sm:w-[440px] sm:h-[620px] sm:max-h-[85vh] h-[calc(100dvh-16px)] max-h-[calc(100dvh-16px)] rounded-2xl sm:rounded-3xl z-50 glass-panel-solid shadow-2xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200 font-mixed glow-modal"
      >
      {/* Header */}
      <div className="px-4 py-3 bg-[var(--surface-primary)]/80 backdrop-blur-md text-[var(--text-primary)] border-b border-[var(--border-color)] flex items-center justify-between shadow-xs flex-shrink-0 font-mixed">
        <div className="flex items-center gap-2.5">
          <div
            data-glow="brand"
            data-glow-level={1}
            className="w-9 h-9 rounded-2xl bg-[var(--brand-soft)] flex items-center justify-center border border-[var(--brand-primary)]/25 shadow-xs glow-badge"
          >
            <Sparkles className="w-5 h-5 text-[var(--brand-primary)]" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <h3 className="nx-card-title tracking-wide font-mixed">Nexora AI</h3>
              <span className="px-1.5 py-0.5 rounded-md bg-[var(--brand-soft)] nx-caption font-semibold text-[var(--brand-text-emphasis)] font-mixed">
                Tutor
              </span>
            </div>
            <p className="nx-meta font-normal font-mixed">
              আপনার পার্সোনাল স্টাডি অ্যাসিস্ট্যান্ট
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 font-mixed">
          {/* Daily limit badge */}
          <div className="px-2.5 py-1 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1 font-mixed">
            <span>{usage.remaining}টি বাকি</span>
          </div>

          {messages.length > 0 && (
            <button
              onClick={handleClearHistory}
              className="p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] transition-colors cursor-pointer"
              title="চ্যাট ক্লিয়ার করুন"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] transition-colors cursor-pointer"
            title="বন্ধ করুন"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Disabled Banner if turned off by admin */}
      {isDisabled && (
        <div className="p-3 bg-amber-500/10 border-b border-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center gap-2 font-mixed">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>Nexora AI সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।</span>
        </div>
      )}

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto min-h-0 overflow-x-hidden p-3 sm:p-4 space-y-4 bg-[var(--bg-main)] min-w-0 max-w-full font-mixed">
        {/* Welcome Message */}
        <div className="flex items-start gap-2.5 min-w-0 max-w-[92%] sm:max-w-[90%]">
          <div className="w-7 h-7 rounded-xl [background:linear-gradient(to_top_right,var(--btn-primary-bg),var(--brand-secondary))] text-[var(--btn-primary-text)] flex items-center justify-center flex-shrink-0 shadow-xs mt-0.5">
            <Bot className="w-4 h-4" />
          </div>
          <div className="p-3.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] shadow-xs leading-relaxed font-mixed min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
            <p className="font-semibold text-[var(--brand-primary)] mb-1 flex items-center gap-1 font-mixed">
              <span>স্বাগতম!</span>
              <Sparkles className="w-3 h-3 text-amber-500 inline" />
            </p>
            <MathFormattedText content={aiWelcomeMsg} />
            <p className="text-[10px] text-[var(--text-secondary)] mt-2 font-mixed">
              গণিত, পদার্থ, রসায়ন, জীববিজ্ঞান, আইসিটি, ইংরেজি বা যেকোনো বিষয়ে কোনো প্রশ্ন থাকলে নিচে লিখুন বা ছবি পাঠান।
            </p>
          </div>
        </div>

        {/* Suggestion Chips if message count is low */}
        {messages.length === 0 && !isDisabled && (
          <div className="space-y-2 pt-2 font-mixed">
            <span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider block px-1 font-mixed">
              পরামর্শকৃত বিষয়সমূহ:
            </span>
            <div className="grid grid-cols-2 gap-2">
              {suggestions.map((s, idx) => {
                const Icon = s.icon;
                return (
                  <button
                    key={idx}
                    onClick={() => handleSend(s.prompt)}
                    className="p-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-left flex flex-col gap-1 transition-all hover:scale-[1.02] active:scale-95 cursor-pointer font-mixed"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-heading)] font-mixed">
                      <Icon className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                      <span>{s.label}</span>
                    </div>
                    <span className="text-[10px] text-[var(--text-secondary)] line-clamp-1 font-mixed">
                      {s.prompt}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Dynamic Chat Messages */}
        {messages.map((msg, index) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={index}
              className={`flex items-start gap-2.5 min-w-0 max-w-full ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              {!isUser && (
                <div className="w-7 h-7 rounded-xl [background:linear-gradient(to_top_right,var(--btn-primary-bg),var(--brand-secondary))] text-[var(--btn-primary-text)] flex items-center justify-center flex-shrink-0 shadow-xs mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
              )}

              <div
                className={`min-w-0 max-w-[88%] sm:max-w-[85%] p-3 sm:p-3.5 rounded-2xl text-xs sm:text-[13px] leading-relaxed shadow-xs font-mixed break-words ${
                  isUser
                    ? '[background:linear-gradient(to_right,var(--btn-primary-bg),var(--brand-secondary))] text-[var(--btn-primary-text)] rounded-tr-xs'
                    : 'bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] rounded-tl-xs'
                }`}
              >
                {/* Formatted Content */}
                <div className="max-w-full overflow-x-auto no-scrollbar font-mixed font-normal leading-relaxed">
                  <MathFormattedText content={msg.content} className={isUser ? '!text-[var(--btn-primary-text)]' : ''} />
                </div>

                {msg.isError && msg.retryPayload && (
                  <div className="mt-2 pt-2 border-t border-[var(--border-color)]/60 flex items-center justify-end">
                    <button
                      type="button"
                      disabled={isLoading || isDisabled}
                      onClick={() => {
                        const payload = msg.retryPayload;
                        if (!payload) return;
                        setMessages((prev) => prev.filter((_, i) => i !== index));
                        handleSend(payload.prompt, payload.image);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] hover:bg-[var(--border-color)] text-[11px] font-bold text-[var(--brand-primary)] transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>আবার চেষ্টা করুন</span>
                    </button>
                  </div>
                )}

                {msg.timestamp && (
                  <div
                    className={`text-[9px] mt-1.5 text-right font-mixed ${
                      isUser ? 'text-white/70' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {msg.timestamp}
                  </div>
                )}
              </div>

              {isUser && (
                <div className="w-7 h-7 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-primary)] flex items-center justify-center flex-shrink-0 border border-[var(--border-color)] shadow-xs mt-0.5">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          );
        })}

        {/* Loading Spinner */}
        {isLoading && (
          <div className="flex items-start gap-2.5 min-w-0 max-w-full">
            <div className="w-7 h-7 rounded-xl [background:linear-gradient(to_top_right,var(--btn-primary-bg),var(--brand-secondary))] text-[var(--btn-primary-text)] flex items-center justify-center flex-shrink-0 shadow-xs mt-0.5">
              <Bot className="w-4 h-4 animate-bounce" />
            </div>
            <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-secondary)] flex items-center gap-2 shadow-xs font-mixed">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--brand-primary)]" />
              <span>Nexora AI প্রবলেম বিশ্লেষণ করছে...</span>
            </div>
          </div>
        )}

        {/* Limit Reached Warning */}
        {limitReached && currentUser?.role !== 'admin' && (
          <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2 font-mixed">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>আজকের AI প্রশ্নের সীমা শেষ হয়েছে। আগামীকাল আবার প্রশ্ন করতে পারবে।</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Selected Image Preview Area */}
      {selectedImage && (
        <div className="px-3 py-2 bg-[var(--surface-secondary)] border-t border-[var(--border-color)] flex items-center justify-between font-mixed">
          <div className="flex items-center gap-2">
            <img
              src={selectedImage.previewUrl}
              alt="Attached photo"
              className="w-10 h-10 object-cover rounded-lg border border-[var(--border-color)]"
            />
            <div>
              <p className="text-xs font-bold text-[var(--text-heading)] font-mixed">ছবি সংযুক্ত হয়েছে</p>
              <p className="text-[10px] text-[var(--text-secondary)] font-mixed">প্রশ্নটির উত্তর ব্যাখ্যা করা হবে</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRemoveImage}
            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleImageSelect}
      />

      {/* Footer Input Area */}
      <div className="p-2.5 sm:p-3 bg-[var(--surface-primary)]/85 backdrop-blur-md border-t border-[var(--border-color)] flex items-end gap-2 flex-shrink-0 font-mixed">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isLoading || isDisabled || !currentUser?.uid || (limitReached && currentUser?.role !== 'admin')}
          className="p-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-[var(--border-color)] text-[var(--text-primary)] transition-all cursor-pointer disabled:opacity-50 flex-shrink-0"
          title="খাতা বা বইয়ের প্রশ্নের ছবি আপলোড করুন"
        >
          <ImageIcon className="w-4 h-4 text-[var(--brand-primary)]" />
        </button>

        <div className="flex-1 relative">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => {
              setTimeout(() => {
                messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
              }, 200);
            }}
            disabled={isLoading || isDisabled || (limitReached && currentUser?.role !== 'admin')}
            placeholder={
              isDisabled
                ? 'Nexora AI বন্ধ রয়েছে...'
                : limitReached && currentUser?.role !== 'admin'
                ? 'আজকের প্রশ্ন সীমা পূর্ণ...'
                : 'পড়ালেখার প্রশ্ন লিখুন...'
            }
            rows={1}
            className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-mixed text-[var(--text-primary)] placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 focus:border-[var(--brand-primary)] resize-none max-h-24 transition-all"
          />
        </div>

        <button
          type="button"
          onClick={() => handleSend()}
          disabled={isLoading || isDisabled || (!input.trim() && !selectedImage) || (limitReached && currentUser?.role !== 'admin')}
          className="p-2.5 rounded-2xl btn-nexora-primary font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0"
          title="পাঠান"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  </>
);
};
