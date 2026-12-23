import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { Star, Quote } from 'lucide-react';
import { collection, getCountFromServer, getDocs, query, limit, where } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { buildApiUrl } from '../../lib/apiConfig';

const STUDENT_COUNT_CACHE_KEY = 'nx_home_student_count_v2';
const REVIEWS_CACHE_KEY = 'nx_home_reviews_v1';
const COUNT_TTL_MS = 5 * 60 * 1000;
const REVIEWS_TTL_MS = 15 * 60 * 1000;

interface TestimonialItem {
  id: string;
  name: string;
  batch: string;
  rating: number;
  content: string;
}

const INITIAL_REVIEWS: TestimonialItem[] = [
  {
    id: 'rev_1',
    name: 'সাদিয়া ইসলাম',
    batch: 'SSC 27 বিজ্ঞান বিভাগ',
    rating: 5,
    content: 'পদার্থবিজ্ঞান আর রসায়নের বেসিক নিয়ে খুব ভয়ে ছিলাম। টিচারদের ক্লাসগুলো একদম গোড়া থেকে ধরে বোঝায়, কনসেপ্ট ক্লিয়ার হতে কোনো সমস্যা হয়নি।',
  },
  {
    id: 'rev_2',
    name: 'তানভীর আহমেদ',
    batch: 'HSC 28 বিজ্ঞান বিভাগ',
    rating: 5,
    content: 'প্রতিটি অধ্যায় শেষেই রুটিনমাফিক এক্সাম ও প্র্যাকটিস শিট দেওয়ার কারণে নিজের ভুলগুলো সাথে সাথে শুধরে নিতে পেরেছি। নেক্সোরা এডুকেশনের সার্বিক গাইডলাইন অসাধারণ!',
  },
  {
    id: 'rev_3',
    name: 'মাহমুদুল হাসান',
    batch: 'SSC 28 শিক্ষার্থী',
    rating: 5,
    content: 'লাইভ ক্লাসে সরাসরি প্রশ্ন করার সুযোগ এবং অ্যাপের স্টাডি ট্র্যাকিং আমাকে প্রতিদিন নিয়মিত পড়তে উদ্বুদ্ধ করে। সত্যি চমৎকার একটি প্ল্যাটফর্ম।',
  },
  {
    id: 'rev_4',
    name: 'ফাতিমা তুজ জোহরা',
    batch: 'SSC 27 মানবিক',
    rating: 5,
    content: 'অনলাইন ব্যাচগুলোতে যেভাবে প্রতিটি টপিক ধরে বুঝানো হয়, অফলাইনের থেকেও ভালো প্রস্তুতি নেওয়া সম্ভব হচ্ছে। নিয়মিত এক্সামগুলো আত্মবিশ্বাস অনেক বাড়িয়ে দিয়েছে।',
  },
  {
    id: 'rev_5',
    name: 'রাশেদুল ইসলাম',
    batch: 'HSC 27 বিজ্ঞান',
    rating: 5,
    content: 'সল্ভ ক্লাস এবং চ্যাপ্টারভিত্তিক প্র্যাকটিস শিটগুলো পরীক্ষার প্রস্তুতিতে সবচেয়ে বেশি সাহায্য করেছে। নেক্সোরা টিমকে অসংখ্য ধন্যবাদ এত সুন্দর একটি সিস্টেম তৈরি করার জন্য।',
  },
  {
    id: 'rev_6',
    name: 'নুসরাত জাহান',
    batch: 'SSC 28 শিক্ষার্থী',
    rating: 5,
    content: 'প্রতিদিনের পড়া জমিয়ে না রেখে নিয়মিত শেষ করার জন্য ডেইলি স্ট্রিক ও রিমাইন্ডার ফিচারটি দারুণ কাজের। আমার পড়াশোনার গতি পুরোপুরি বদলে গেছে।',
  },
];

export const TestimonialsSection: React.FC = React.memo(() => {
  const { language } = useLanguage();
  const { currentUser } = useApp();
  const [actualStudentCount, setActualStudentCount] = useState<number | null>(null);
  const [reviewsList, setReviewsList] = useState<TestimonialItem[]>(INITIAL_REVIEWS);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [isMarqueePaused, setIsMarqueePaused] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Pause continuous marquee animation when scrolled offscreen or document is hidden
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let isInView = true;
    const sync = () => {
      setIsMarqueePaused(!isInView || document.hidden);
    };
    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              if (entry) {
                isInView = entry.isIntersecting;
                sync();
              }
            },
            { rootMargin: '120px 0px' }
          )
        : null;
    observer?.observe(el);
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  // 1. Fetch REAL user count (server cached endpoint first -> role-safe getCountFromServer fallback)
  // Always display exactly 2x the real user count.
  useEffect(() => {
    let cancelled = false;

    try {
      const cachedRaw = localStorage.getItem(STUDENT_COUNT_CACHE_KEY);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        const cachedCount = Number(cached?.count);
        if (Number.isFinite(cachedCount) && cachedCount > 0) {
          setActualStudentCount(cachedCount);
          if (cached?.ts && Date.now() - Number(cached.ts) < COUNT_TTL_MS) {
            return;
          }
        }
      }
    } catch {}

    const persistCount = (count: number) => {
      if (cancelled || !Number.isFinite(count) || count <= 0) return;
      setActualStudentCount(count);
      try {
        localStorage.setItem(
          STUDENT_COUNT_CACHE_KEY,
          JSON.stringify({ count, ts: Date.now() })
        );
      } catch {}
    };

    const loadRealCount = async () => {
      // A. Try server-cached aggregate count first (works for signed-out, students, and admins)
      try {
        const resp = await fetch(buildApiUrl('/api/public/student-count'));
        if (resp.ok) {
          const data = await resp.json();
          const serverCount = Number(data?.count);
          if (data?.ok && Number.isFinite(serverCount) && serverCount > 0) {
            persistCount(serverCount);
            return;
          }
        }
      } catch {
        // Fallback to direct Firestore count below
      }

      if (!auth.currentUser) return;

      const isAdminUser =
        currentUser?.role === 'admin' ||
        currentUser?.adminRole === 'super_admin' ||
        currentUser?.adminRole === 'admin';

      // B. Role-aware Firestore count (avoids permission-denied for students per firestore.rules)
      const primaryQuery = isAdminUser
        ? collection(db, 'users')
        : query(collection(db, 'users'), where('role', '==', 'student'));

      try {
        const snap = await getCountFromServer(primaryQuery);
        const count = snap.data().count;
        if (count > 0) {
          persistCount(count);
          return;
        }
      } catch (err) {
        console.warn('[TestimonialsSection] Primary count query failed:', err);
      }

      // C. Fallback: try the opposite query if primary returned 0 or failed
      try {
        const fallbackQuery = isAdminUser
          ? query(collection(db, 'users'), where('role', '==', 'student'))
          : collection(db, 'users');
        const snap = await getCountFromServer(fallbackQuery);
        const count = snap.data().count;
        if (count > 0) {
          persistCount(count);
        }
      } catch (err) {
        console.warn('[TestimonialsSection] Fallback count query failed:', err);
      }
    };

    void loadRealCount();

    return () => {
      cancelled = true;
    };
  }, [currentUser?.uid, currentUser?.role, currentUser?.adminRole]);

  // 2. Fetch approved/submitted reviews once (not live onSnapshot) with 15m localStorage cache
  useEffect(() => {
    let cancelled = false;
    try {
      const cachedRaw = localStorage.getItem(REVIEWS_CACHE_KEY);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (Array.isArray(cached?.items) && cached.items.length > 0) {
          setReviewsList(cached.items);
        }
        if (cached?.ts && Date.now() - Number(cached.ts) < REVIEWS_TTL_MS) {
          return;
        }
      }
    } catch {}

    const reviewsQuery = query(collection(db, 'reviews'), limit(30));
    getDocs(reviewsQuery)
      .then((snapshot) => {
        if (cancelled || snapshot.empty) return;
        const fetched: TestimonialItem[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          if (data && data.content) {
            fetched.push({
              id: docSnap.id,
              name: data.name || data.studentName || 'শিক্ষার্থী',
              batch: data.batch || data.className || 'Nexora Student',
              rating: Number(data.rating) || 5,
              content: data.content,
            });
          }
        });
        if (fetched.length > 0) {
          const combinedMap = new Map<string, TestimonialItem>();
          [...fetched, ...INITIAL_REVIEWS].forEach((item) => {
            combinedMap.set(item.id || item.content, item);
          });
          const merged = Array.from(combinedMap.values());
          setReviewsList(merged);
          try {
            localStorage.setItem(
              REVIEWS_CACHE_KEY,
              JSON.stringify({ items: merged, ts: Date.now() })
            );
          } catch {}
        }
      })
      .catch(() => {
        // Fallback to static/cached reviews gracefully
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Always show exactly double the real registered user count
  const displayedStudentCount = actualStudentCount !== null ? actualStudentCount * 2 : null;
  const formattedStudentCount =
    displayedStudentCount !== null ? displayedStudentCount.toLocaleString('en-US') : null;

  // Duplicate reviews array to create seamless infinite track loop
  const duplicatedReviews = useMemo(() => [...reviewsList, ...reviewsList], [reviewsList]);

  return (
    <div
      ref={containerRef}
      className={`space-y-4 pt-2 overflow-hidden nexora-marquee-container${isMarqueePaused ? ' nexora-marquee-paused' : ''}`}
    >
      {/* Heading matching reference video */}
      <div className="px-1 space-y-0.5">
        <h2 className="nx-h2 font-inter">
          {formattedStudentCount ? `${formattedStudentCount} students.` : (language === 'bn' ? 'শিক্ষার্থীদের রিভিউ' : 'Student Reviews.')}
        </h2>
        <p className="nx-secondary">
          {language === 'bn' ? 'শিক্ষার্থীদের মতামত শুনুন' : "Here's what a few say."}
        </p>
      </div>

      {/* Continuous Left-to-Right Auto Slider Track */}
      <div className="w-full overflow-hidden py-2 relative">
        {/* Soft edge fade masks */}
        <div className="absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-[var(--surface-main)] to-transparent z-10 pointer-events-none" />
        <div className="absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-[var(--surface-main)] to-transparent z-10 pointer-events-none" />

        <div className="nexora-marquee-track flex gap-4">
          {duplicatedReviews.map((rev, idx) => {
            const uniqueKey = `${rev.id}_${idx}`;
            const isExpanded = expandedId === uniqueKey;

            return (
              <div
                key={uniqueKey}
                className="w-[280px] sm:w-[320px] shrink-0 p-5 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col justify-between space-y-3 shadow-sm transition-colors hover:border-[var(--brand-primary)]/40"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-amber-400">
                    <div className="flex items-center gap-0.5">
                      {[...Array(rev.rating)].map((_, i) => (
                        <Star key={i} className="w-3.5 h-3.5 fill-current text-amber-400 dark:text-amber-300" />
                      ))}
                    </div>
                    <Quote className="w-4 h-4 text-[var(--text-muted)] opacity-40" />
                  </div>

                  <p className={`nx-body text-[var(--text-secondary)] ${isExpanded ? '' : 'line-clamp-4'}`}>
                    "{rev.content}"
                  </p>

                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : uniqueKey)}
                    className="text-[11px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
                  >
                    {isExpanded ? (language === 'bn' ? 'সংক্ষেপ করুন' : 'Show less') : (language === 'bn' ? 'আরও পড়ুন' : 'Read more')}
                  </button>
                </div>

                <div className="pt-2 border-t border-[var(--border-color)] flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-primary)] font-bold text-xs flex items-center justify-center shrink-0 border border-[var(--brand-primary)]/20 font-inter">
                    {rev.name ? rev.name[0] : 'S'}
                  </div>
                  <div className="min-w-0">
                    <h5 className="text-xs font-bold text-[var(--text-heading)] truncate">{rev.name}</h5>
                    <span className="text-[10px] text-[var(--text-muted)] truncate block">{rev.batch}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});
