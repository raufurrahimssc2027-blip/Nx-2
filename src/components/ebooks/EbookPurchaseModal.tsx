import React, { useEffect, useState } from 'react';
import {
  X,
  ShieldCheck,
  Copy,
  Check,
  Send,
  MessageCircle,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  buildTelegramLink,
  buildWhatsAppLink,
  cleanHandle,
} from '../../lib/enrollmentContacts';
import { createEbookPurchaseRequest } from '../../lib/studentEbookService';
import { formatEbookPrice } from '../../lib/ebookDriveUtils';
import { pushBackHandler } from '../../lib/backHandler';
import { EbookCover } from './EbookCover';
import type { Ebook } from '../../types';

interface EbookPurchaseModalProps {
  ebook: Ebook;
  onClose: () => void;
  onAlreadyOwned: () => void;
}

/**
 * Reuses Nexora's existing manual payment confirmation workflow (`enrollmentRequests` + `enrollmentContacts`).
 * Authoritative price is always fetched server-side from Firestore (`POST /api/ebooks/:id/purchase-request`).
 * Never grants ownership client-side — access activates only after confirmed payment/admin approval.
 */
export const EbookPurchaseModal: React.FC<EbookPurchaseModalProps> = ({
  ebook,
  onClose,
  onAlreadyOwned,
}) => {
  const { currentUser, enrollmentContacts, showToast, setHideBottomNavigation } = useApp();
  const { language } = useLanguage();

  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [confirmLink, setConfirmLink] = useState<string | null>(null);
  const [authoritativePrice, setAuthoritativePrice] = useState<number>(ebook.price);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);

  useEffect(() => {
    setHideBottomNavigation(true);
    const removeBack = pushBackHandler(() => {
      onClose();
      return true;
    });
    return () => {
      setHideBottomNavigation(false);
      removeBack();
    };
  }, [onClose, setHideBottomNavigation]);

  const rawTgUser = enrollmentContacts.telegramUsername || 'RaufurRahim';
  const tgDisplayName = enrollmentContacts.telegramDisplayName || `@${cleanHandle(rawTgUser)}`;
  const rawWaNumber = enrollmentContacts.whatsappNumber || '+8801306556832';
  const waDisplayName = enrollmentContacts.whatsappDisplayName || 'Nexora Education';

  const priceDisplay = formatEbookPrice(authoritativePrice, 'paid', ebook.currency);

  const ensureRequest = async (): Promise<void> => {
    if (!currentUser || requestId || isCreating) return;
    setIsCreating(true);
    setError(null);
    try {
      const res = await createEbookPurchaseRequest({
        ebookId: ebook.id,
        student: currentUser,
      });
      if (res.alreadyOwned) {
        showToast(
          language === 'bn'
            ? 'এই ই-বুকটি ইতিমধ্যে আপনার লাইব্রেরিতে আছে।'
            : 'You already own this e-book.',
          'info'
        );
        onAlreadyOwned();
        onClose();
        return;
      }
      setRequestId(res.requestId);
      setConfirmLink(res.confirmLink);
      setAuthoritativePrice(res.authoritativePrice);
      showToast(
        language === 'bn'
          ? 'পেমেন্ট ভেরিফিকেশন রিকোয়েস্ট তৈরি হয়েছে।'
          : 'Purchase verification request created.',
        'success'
      );
    } catch (err: any) {
      setError(
        err?.message ||
          (language === 'bn'
            ? 'রিকোয়েস্ট তৈরি করা যায়নি। আবার চেষ্টা করুন।'
            : 'Could not create purchase request. Please try again.')
      );
    } finally {
      setIsCreating(false);
    }
  };

  useEffect(() => {
    void ensureRequest();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ebook.id]);

  const paymentMessage = [
    'Hello Nexora Education Admin,',
    'I would like to purchase the E-Book:',
    `"${ebook.title}" (ID: ${ebook.id})`,
    `Authoritative Price: ${priceDisplay}`,
    requestId ? `Request ID: ${requestId}` : '',
    `Student Account ID: ${currentUser?.accountNumber || ''}`,
    `Student Email: ${currentUser?.email || ''}`,
    `Name: ${currentUser?.name || ''}`,
    confirmLink ? `\nVerification Link:\n${confirmLink}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const whatsAppUrl = buildWhatsAppLink(rawWaNumber, paymentMessage);
  const telegramUrl = buildTelegramLink(rawTgUser, paymentMessage);

  const handleCopyAccount = () => {
    if (!currentUser?.accountNumber) return;
    navigator.clipboard?.writeText(currentUser.accountNumber);
    setCopiedId(true);
    showToast(
      language === 'bn'
        ? `${currentUser.accountNumber} কপি হয়েছে`
        : `${currentUser.accountNumber} copied`,
      'success'
    );
    window.setTimeout(() => setCopiedId(false), 2000);
  };

  const handleCopyMessage = () => {
    navigator.clipboard?.writeText(paymentMessage);
    setCopiedMsg(true);
    showToast(
      language === 'bn' ? 'পেমেন্ট মেসেজ কপি হয়েছে' : 'Payment message copied',
      'success'
    );
    window.setTimeout(() => setCopiedMsg(false), 2000);
  };

  return (
    <div
      id="ebook-purchase-modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-4 backdrop-blur-sm overflow-hidden overscroll-none"
      onClick={onClose}
    >
      <div
        id="ebook-purchase-modal"
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto overscroll-contain rounded-3xl border border-slate-200 dark:border-[var(--brand-primary)]/25 bg-white dark:bg-[#0B1B33] p-5 sm:p-6 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-white/10 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                {language === 'bn' ? 'ই-বুক ক্রয় নিশ্চিতকরণ' : 'Buy E-Book'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {language === 'bn'
                  ? 'যাচাইকৃত পেমেন্টের পরে অ্যাক্সেস চালু হবে'
                  : 'Access unlocks after verified payment'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Selected book summary */}
        <div className="flex items-center gap-3.5 rounded-2xl bg-slate-50 dark:bg-[#071324] border border-slate-200/80 dark:border-white/10 p-3">
          <div className="w-14 shrink-0">
            <EbookCover ebook={ebook} size="sm" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug">
              {ebook.title}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {ebook.classBatchName} · {ebook.subjectName}
            </p>
            <p className="text-base font-bold text-[var(--brand-text-emphasis)] tabular-nums">
              {priceDisplay}
            </p>
          </div>
        </div>

        {isCreating && (
          <div className="flex items-center gap-2 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 px-3.5 py-2.5 text-xs text-[var(--brand-text-emphasis)]">
            <Loader2 className="h-4 w-4 animate-spin shrink-0" />
            <span>
              {language === 'bn'
                ? 'সার্ভার থেকে মূল্য যাচাই ও রিকোয়েস্ট তৈরি হচ্ছে...'
                : 'Verifying price and creating purchase request...'}
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-400/25 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-2 flex-1">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => void ensureRequest()}
                className="text-xs font-semibold underline cursor-pointer"
              >
                {language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
              </button>
            </div>
          </div>
        )}

        {requestId && (
          <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-400/25 p-3.5 space-y-1.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                {language === 'bn'
                  ? 'ভেরিফিকেশন রিকোয়েস্ট প্রস্তুত'
                  : 'Verification request created'}
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 font-mono text-[11px]">
              ID: {requestId}
            </p>
          </div>
        )}

        {/* Student Account ID */}
        <div className="flex items-center justify-between rounded-2xl bg-slate-50 dark:bg-[#071324] border border-slate-200/80 dark:border-white/10 px-3.5 py-2.5">
          <div>
            <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              {language === 'bn' ? 'শিক্ষার্থী আইডি' : 'Student Account ID'}
            </p>
            <p className="text-sm font-bold text-slate-900 dark:text-white font-mono">
              {currentUser?.accountNumber || '—'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyAccount}
            className="min-h-9 px-3 rounded-xl bg-white dark:bg-white/10 border border-slate-200 dark:border-white/10 text-xs font-semibold text-[var(--brand-text-emphasis)] flex items-center gap-1.5 cursor-pointer"
          >
            {copiedId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedId ? (language === 'bn' ? 'কপি হয়েছে' : 'Copied') : (language === 'bn' ? 'কপি' : 'Copy')}</span>
          </button>
        </div>

        {/* Verified Payment Contact Actions */}
        <div className="space-y-2.5 pt-1">
          <a
            href={whatsAppUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#25D366] hover:bg-[#1ebe5b] px-4 text-sm font-semibold text-white transition-colors"
          >
            <MessageCircle className="h-4 w-4" />
            <span>
              {language === 'bn'
                ? `হোয়াটসঅ্যাপে পেমেন্ট করুন (${waDisplayName})`
                : `Confirm on WhatsApp (${waDisplayName})`}
            </span>
          </a>

          <a
            href={telegramUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#229ED9] hover:bg-[#1b8cc2] px-4 text-sm font-semibold text-white transition-colors"
          >
            <Send className="h-4 w-4" />
            <span>
              {language === 'bn'
                ? `টেলিগ্রামে পাঠান (${tgDisplayName})`
                : `Confirm on Telegram (${tgDisplayName})`}
            </span>
          </a>

          <button
            type="button"
            onClick={handleCopyMessage}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/10 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            {copiedMsg ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            <span>
              {copiedMsg
                ? language === 'bn'
                  ? 'মেসেজ কপি হয়েছে'
                  : 'Message copied'
                : language === 'bn'
                ? 'পেমেন্ট মেসেজ কপি করুন'
                : 'Copy payment message'}
            </span>
          </button>
        </div>

        <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-slate-500 dark:text-slate-400">
          <Lock className="h-3 w-3 shrink-0" />
          <span>
            {language === 'bn'
              ? 'পেমেন্ট অ্যাডমিন যাচাই করলে বইটি আপনার লাইব্রেরিতে যুক্ত হবে।'
              : 'Read online only · Added to My E-Books once payment is confirmed.'}
          </span>
        </p>
      </div>
    </div>
  );
};
