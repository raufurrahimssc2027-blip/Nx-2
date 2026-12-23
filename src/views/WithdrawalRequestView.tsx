import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { TopBar } from '../components/common/TopBar';
import { AnimatedView } from '../components/common/AnimatedView';
import {
  WithdrawalRequest,
  WalletTransaction,
  StudentWalletSummary,
} from '../types';
import {
  subscribeReferralSettings,
  DEFAULT_REFERRAL_SETTINGS,
  calculateWalletBalances,
  requestWithdrawal,
} from '../lib/referralService';
import { db } from '../lib/firebase';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import {
  Wallet,
  ArrowUpRight,
  Send,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Phone,
  ShieldCheck,
  Loader2,
  Sparkles,
} from 'lucide-react';

export const WithdrawalRequestView: React.FC = () => {
  const { language, t } = useLanguage();
  const { currentUser, navigateTo, showToast } = useApp();

  const [settings, setSettings] = useState(DEFAULT_REFERRAL_SETTINGS);
  const [walletSummary, setWalletSummary] = useState<StudentWalletSummary>({
    availableBalance: 0,
    pendingBalance: 0,
    totalEarned: 0,
    totalWithdrawn: 0,
  });

  // Form State
  const [amountInput, setAmountInput] = useState<string>('');
  const [bkashNumberInput, setBkashNumberInput] = useState<string>(
    currentUser?.phone?.replace(/\D/g, '').startsWith('88')
      ? currentUser.phone.replace(/\D/g, '').slice(2)
      : currentUser?.phone || ''
  );
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [myWithdrawals, setMyWithdrawals] = useState<WithdrawalRequest[]>([]);

  const studentUid = currentUser?.uid || currentUser?.id || '';

  // Subscribe to settings
  useEffect(() => {
    const unsub = subscribeReferralSettings((s) => {
      setSettings(s);
      if (!amountInput && s.minimumWithdrawal) {
        // Optional default
      }
    });
    return () => unsub();
  }, [amountInput]);

  // Subscribe to student's wallet transactions
  useEffect(() => {
    if (!studentUid) return;

    const txQuery = query(
      collection(db, 'walletTransactions'),
      where('userId', '==', studentUid)
    );

    const unsubTx = onSnapshot(
      txQuery,
      (snap) => {
        const list: WalletTransaction[] = [];
        snap.forEach((d) => list.push(d.data() as WalletTransaction));
        setWalletSummary(calculateWalletBalances(list));
      },
      (err) => {
        console.warn('[WithdrawalRequestView] Transactions listener notice:', err);
      }
    );

    // Subscribe to student's withdrawals
    const wthQuery = query(
      collection(db, 'withdrawals'),
      where('userId', '==', studentUid)
    );

    const unsubWth = onSnapshot(
      wthQuery,
      (snap) => {
        const list: WithdrawalRequest[] = [];
        snap.forEach((d) => {
          const data = d.data();
          list.push({
            id: d.id,
            withdrawalId: data.withdrawalId || d.id,
            userId: data.userId,
            userName: data.userName,
            userEmail: data.userEmail,
            userAccountNumber: data.userAccountNumber,
            amount: Number(data.amount) || 0,
            bkashNumber: data.bkashNumber,
            status: data.status || 'pending',
            createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || new Date().toISOString(),
            processedAt: data.processedAt?.toDate ? data.processedAt.toDate().toISOString() : data.processedAt,
            processedBy: data.processedBy,
            adminNote: data.adminNote,
            transactionId: data.transactionId,
          });
        });
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setMyWithdrawals(list);
      },
      (err) => {
        console.warn('[WithdrawalRequestView] Withdrawals listener notice:', err);
      }
    );

    return () => {
      unsubTx();
      unsubWth();
    };
  }, [studentUid]);

  const numAmount = Number(amountInput) || 0;
  const isAmountValid = numAmount >= settings.minimumWithdrawal && numAmount <= walletSummary.availableBalance;

  // bKash format check: 11 digits starting with 01
  const cleanPhone = bkashNumberInput.replace(/\D/g, '');
  const isPhoneValid = cleanPhone.length === 11 && cleanPhone.startsWith('01');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!isAmountValid) {
      if (numAmount < settings.minimumWithdrawal) {
        showToast(
          `${language === 'bn' ? 'সর্বনিম্ন উত্তোলনের পরিমাণ' : 'Minimum withdrawal is'} ৳${settings.minimumWithdrawal}`,
          'error'
        );
      } else {
        showToast(
          language === 'bn' ? 'আপনার ওয়ালেটে পর্যাপ্ত ব্যালেন্স নেই' : 'Insufficient wallet balance',
          'error'
        );
      }
      return;
    }

    if (!isPhoneValid) {
      showToast(
        language === 'bn' ? 'সঠিক ১১ ডিজিটের বিকাশ পার্সোনাল নম্বর দিন (যেমন: 017xxxxxxxx)' : 'Enter valid 11-digit bKash number',
        'error'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      if (!currentUser) {
        showToast('লগইন আবশ্যক', 'error');
        return;
      }
      await requestWithdrawal({
        studentUid: currentUser.uid,
        studentName: currentUser.name,
        studentEmail: currentUser.email,
        accountNumber: currentUser.accountNumber,
        amount: numAmount,
        bkashNumber: cleanPhone,
      });

      showToast(
        language === 'bn'
          ? 'উত্তোলনের আবেদন সফলভাবে সম্পন্ন হয়েছে! ১২-২৪ ঘণ্টার মধ্যে প্রসেস হবে।'
          : 'Withdrawal requested successfully! Processing within 12-24 hours.',
        'success'
      );

      setAmountInput('');
    } catch (err: any) {
      showToast(err?.message || 'উত্তোলন আবেদন ব্যর্থ হয়েছে', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div id="withdrawal-request-view" className="min-h-screen pb-28 transition-colors">
      <TopBar title={t('withdrawTitle')} showBack={true} />

      <div className="max-w-md mx-auto px-4 pt-3 space-y-4">
        {/* Balance Status Banner */}
        <AnimatedView glow="emerald" glowIntensity="subtle">
        <div className="p-4 rounded-3xl glass-panel border border-[var(--border-subtle)] flex items-center justify-between">
          <div className="space-y-0.5">
            <span className="text-xs text-[var(--text-secondary)] block">
              {t('availableBalance')}
            </span>
            <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400 font-inter">
              ৳{walletSummary.availableBalance.toLocaleString('en-US')}
            </span>
          </div>

          <div className="text-right">
            <span className="text-[11px] text-[var(--text-muted)] block">
              {t('minimumWithdrawal')}
            </span>
            <span className="text-xs font-bold text-[var(--text-primary)] font-inter">
              ৳{settings.minimumWithdrawal}
            </span>
          </div>
        </div>
        </AnimatedView>

        {/* Withdrawal Form Card */}
        <AnimatedView glow="blue" glowIntensity="subtle">
        <form
          onSubmit={handleSubmit}
          className="p-5 rounded-3xl glass-panel border border-[var(--border-subtle)] space-y-4"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
            <h3 className="nx-card-title text-[var(--text-primary)] flex items-center gap-1.5">
              <ArrowUpRight className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>{language === 'bn' ? 'বিকাশে টাকা তুলুন' : 'Withdraw via bKash'}</span>
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-pink-500/10 text-pink-600 dark:text-pink-400 border border-pink-500/20 font-inter">
              bKash Personal
            </span>
          </div>

          {/* Amount Input */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--text-secondary)] block">
              {t('withdrawAmountLabel')} (টাকা ৳)
            </label>
            <div className="relative">
              <input
                type="number"
                min={settings.minimumWithdrawal}
                max={walletSummary.availableBalance}
                step="1"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder={`যেমন: ${settings.minimumWithdrawal}`}
                className="w-full px-3.5 py-2.5 rounded-2xl glass-panel text-base font-bold text-[var(--text-primary)] font-inter focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
              />
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[var(--text-muted)] pointer-events-none">
                ৳
              </span>
            </div>

            {/* Quick Amount Chips */}
            <div className="flex items-center gap-1.5 pt-1 overflow-x-auto">
              {[settings.minimumWithdrawal, 200, 500].map((amt) => {
                if (amt > walletSummary.availableBalance) return null;
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setAmountInput(String(amt))}
                    className="px-2.5 py-1 rounded-xl bg-[var(--surface-sunken)] hover:bg-[var(--brand-primary)]/10 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--brand-primary)] border border-[var(--border-subtle)] transition-all cursor-pointer font-inter"
                  >
                    ৳{amt}
                  </button>
                );
              })}

              {walletSummary.availableBalance >= settings.minimumWithdrawal && (
                <button
                  type="button"
                  onClick={() => setAmountInput(String(walletSummary.availableBalance))}
                  className="px-2.5 py-1 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 transition-all cursor-pointer"
                >
                  {language === 'bn' ? 'সব টাকা' : 'Full Balance'}
                </button>
              )}
            </div>
          </div>

          {/* bKash Phone Input */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--text-secondary)] block">
              {t('bkashNumberLabel')}
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-pink-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="tel"
                maxLength={11}
                required
                value={bkashNumberInput}
                onChange={(e) => setBkashNumberInput(e.target.value.replace(/\D/g, '').slice(0, 11))}
                placeholder="01XXXXXXXXX"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-2xl glass-panel text-sm font-bold text-[var(--text-primary)] font-mono tracking-wider focus:outline-none focus:ring-2 focus:ring-pink-500/40"
              />
            </div>
            <span className="text-[11px] text-[var(--text-muted)] block">
              {language === 'bn' ? 'শুধুমাত্র বিকাশ পার্সোনাল অ্যাকাউন্ট নম্বর প্রদান করবেন' : 'Please provide bKash Personal number only'}
            </span>
          </div>

          {/* Policy Notice */}
          <div className="p-3 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-start gap-2.5 text-[11px] text-blue-600 dark:text-blue-400 leading-snug">
            <ShieldCheck className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>
              {language === 'bn'
                ? 'উত্তোলন সাবমিট করার পর অ্যাডমিন কর্তৃক যাচাই করে ১২-২৪ ঘণ্টার মধ্যে বিকাশে টাকা প্রেরণ করা হবে।'
                : 'Withdrawal requests are processed via bKash within 12-24 hours after verification.'}
            </span>
          </div>

          {/* Submit Button */}
          <button
            type="submit"
            disabled={!isAmountValid || !isPhoneValid || isSubmitting}
            className="w-full py-3 px-4 rounded-2xl bg-[var(--brand-primary)] hover:bg-[var(--brand-secondary)] disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs sm:text-sm shadow-md transition-all active:scale-98 flex items-center justify-center gap-2 cursor-pointer"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{language === 'bn' ? 'প্রক্রিয়াকরণ হচ্ছে...' : 'Processing...'}</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>{t('submitWithdrawal')}</span>
              </>
            )}
          </button>
        </form>
        </AnimatedView>

        {/* Recent Withdrawals History */}
        <div className="space-y-2">
          <AnimatedView>
          <h3 className="nx-card-title text-[var(--text-primary)] px-1 flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{t('myWithdrawalsHistory')}</span>
          </h3>
          </AnimatedView>

          {myWithdrawals.length === 0 ? (
            <AnimatedView>
            <div className="p-6 rounded-3xl glass-panel border border-[var(--border-subtle)] text-center text-xs text-[var(--text-muted)]">
              {language === 'bn' ? 'পূর্বে কোনো উত্তোলনের রেকর্ড নেই' : 'No previous withdrawals yet'}
            </div>
            </AnimatedView>
          ) : (
            <div className="space-y-2">
              {myWithdrawals.map((wth, idx) => {
                const isPending = wth.status === 'pending';
                const isApproved = wth.status === 'approved';
                const isPaid = wth.status === 'paid';
                const isRejected = wth.status === 'rejected';

                return (
                  <AnimatedView key={wth.id} staggerIndex={idx}>
                  <div
                    className="p-3.5 rounded-2xl glass-panel border border-[var(--border-subtle)] flex items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[var(--text-primary)] font-mono">
                          bKash: {wth.bkashNumber}
                        </span>
                        <span
                          className={`text-[11px] font-bold px-1.5 py-0.5 rounded-md capitalize ${
                            isPending
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                              : isApproved
                              ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                              : isPaid
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {isPending
                            ? language === 'bn' ? 'অপেক্ষমাণ' : 'Pending'
                            : isApproved
                            ? language === 'bn' ? 'অনুমোদিত' : 'Approved'
                            : isPaid
                            ? language === 'bn' ? 'পরিশোধিত' : 'Paid'
                            : language === 'bn' ? 'বাতিল' : 'Rejected'}
                        </span>
                      </div>

                      <span className="text-[11px] text-[var(--text-muted)] block">
                        {new Date(wth.createdAt).toLocaleString('bn-BD', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>

                      {wth.transactionId && (
                        <span className="text-[11px] text-emerald-600 font-mono font-bold block">
                          TrxID: {wth.transactionId}
                        </span>
                      )}

                      {wth.adminNote && (
                        <span className="text-[11px] text-amber-600 block italic">
                          নোট: {wth.adminNote}
                        </span>
                      )}
                    </div>

                    <div className="text-right">
                      <span className="text-sm font-bold text-[var(--text-primary)] font-inter">
                        ৳{wth.amount}
                      </span>
                    </div>
                  </div>
                  </AnimatedView>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
