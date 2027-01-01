export type BangladeshGreetingText =
  | 'শুভ সকাল'
  | 'শুভ দুপুর'
  | 'শুভ বিকাল'
  | 'শুভ সন্ধ্যা'
  | 'শুভ রাত্রি';

const DHAKA_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Dhaka',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  hourCycle: 'h23',
});

export interface BangladeshClockParts {
  hour: number;
  minute: number;
  second: number;
}

/**
 * Extracts the current wall-clock hour, minute, and second in Asia/Dhaka
 * independently of the device's local timezone or any server timezone.
 */
export function getBangladeshClockParts(date: Date = new Date()): BangladeshClockParts {
  const parts = DHAKA_TIME_FORMATTER.formatToParts(date);
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    if (part.type === 'hour') {
      const parsed = Number.parseInt(part.value, 10);
      hour = Number.isFinite(parsed) ? parsed % 24 : 0;
    } else if (part.type === 'minute') {
      const parsed = Number.parseInt(part.value, 10);
      minute = Number.isFinite(parsed) ? parsed % 60 : 0;
    } else if (part.type === 'second') {
      const parsed = Number.parseInt(part.value, 10);
      second = Number.isFinite(parsed) ? parsed % 60 : 0;
    }
  }

  return { hour, minute, second };
}

/**
 * Returns the Bangladesh Standard Time (Asia/Dhaka) hour (0-23).
 */
export function getBangladeshHour(date: Date = new Date()): number {
  return getBangladeshClockParts(date).hour;
}

/**
 * Maps any Date (or timestamp) in Asia/Dhaka time to the corresponding Bengali greeting:
 * - 05:00–11:59 → শুভ সকাল
 * - 12:00–15:59 → শুভ দুপুর
 * - 16:00–17:59 → শুভ বিকাল
 * - 18:00–19:59 → শুভ সন্ধ্যা
 * - 20:00–04:59 → শুভ রাত্রি
 */
export type BangladeshTimeTheme =
  | 'morning'
  | 'noon'
  | 'afternoon'
  | 'evening'
  | 'night';

/**
 * Returns the Bangladesh Standard Time (Asia/Dhaka) visual sky theme
 * aligned with the greeting boundaries:
 * - 05:00–11:59 → morning
 * - 12:00–15:59 → noon
 * - 16:00–17:59 → afternoon
 * - 18:00–19:59 → evening
 * - 20:00–04:59 → night
 */
export function getBangladeshTimeTheme(date: Date = new Date()): BangladeshTimeTheme {
  const hour = getBangladeshHour(date);
  if (hour >= 5 && hour <= 11) return 'morning';
  if (hour >= 12 && hour <= 15) return 'noon';
  if (hour >= 16 && hour <= 17) return 'afternoon';
  if (hour >= 18 && hour <= 19) return 'evening';
  return 'night';
}

export function getBangladeshGreeting(date: Date = new Date()): BangladeshGreetingText {
  const theme = getBangladeshTimeTheme(date);
  switch (theme) {
    case 'morning':
      return 'শুভ সকাল';
    case 'noon':
      return 'শুভ দুপুর';
    case 'afternoon':
      return 'শুভ বিকাল';
    case 'evening':
      return 'শুভ সন্ধ্যা';
    default:
      return 'শুভ রাত্রি';
  }
}

export interface BangladeshMotivationQuote {
  text: string;
}

const MOTIVATIONS_BN: Record<BangladeshTimeTheme, readonly string[]> = {
  morning: [
    'আজকের ছোট্ট একটি চেষ্টা, আগামীকালের বড় সাফল্যের শুরু।',
    'সকালের শান্ত মনটাই সবচেয়ে ভালো শেখার সময়—শুরু করে দাও।',
    'প্রতিদিনের ধারাবাহিকতাই তোমাকে অন্যদের চেয়ে এগিয়ে রাখবে।',
  ],
  noon: [
    'ক্লান্তি এলেও থেমো না—তোমার লক্ষ্যটা কিন্তু অনেক সুন্দর।',
    'একটি অধ্যায় শেষ মানেই স্বপ্নের দিকে আরও এক ধাপ এগিয়ে যাওয়া।',
    'মনোযোগ দিয়ে পড়া প্রতিটি মিনিট ভবিষ্যতে আত্মবিশ্বাস হয়ে ফিরবে।',
  ],
  afternoon: [
    'বিকেলের এই সময়টা রিভিশন আর নিজেকে ঝালিয়ে নেওয়ার সেরা সুযোগ।',
    'যা পড়েছো তা গুছিয়ে নাও—দৃঢ় প্রস্তুতিই সাফল্যের আসল চাবিকাঠি।',
    'অন্যের সাথে নয়, নিজেকে ছাড়িয়ে যাওয়ার প্রতিযোগিতায় নামো।',
  ],
  evening: [
    'সন্ধ্যার নিরবতায় একটু বাড়তি মনোযোগই গড়ে দিতে পারে বড় পার্থক্য।',
    'ভুল থেকে শেখো, প্রতিটি অনুশীলন তোমাকে আরও দক্ষ করে তুলছে।',
    'স্বপ্ন পূরণের পথটা পরিশ্রমের, কিন্তু গন্তব্যটা অসাধারণ।',
  ],
  night: [
    'দিনের শেষ পর্যন্ত চেষ্টা করাটা সত্যিই প্রশংসনীয়—মন শান্ত রেখে পড়ো।',
    'আজ যতটুকু এগিয়েছো, তার জন্য নিজেকে ধন্যবাদ দাও এবং ভালো বিশ্রাম নাও।',
    'নীরব পরিশ্রম একদিন সবচেয়ে সুন্দর ফলাফল হয়ে কথা বলবে।',
  ],
};

const MOTIVATIONS_EN: Record<BangladeshTimeTheme, readonly string[]> = {
  morning: [
    'Small focused steps today build remarkable results tomorrow.',
    'A calm morning mind learns fastest—start strong today.',
    'Consistency quietly separates great progress from wishes.',
  ],
  noon: [
    'Stay steady—every chapter finished brings your goal closer.',
    'Deep focus for one hour beats hours of distracted effort.',
    'Every minute invested now returns as calm confidence later.',
  ],
  afternoon: [
    'Afternoon is ideal for clear revision and strengthening weak spots.',
    'Organize what you know—structured preparation builds lasting mastery.',
    'Compete with yesterday’s version of yourself.',
  ],
  evening: [
    'Quiet evening focus turns difficult topics into clear strengths.',
    'Learn from every mistake—practice is how skill compounds.',
    'The path takes patience, but the outcome is worth it.',
  ],
  night: [
    'Respect your effort today—study calmly, then rest well.',
    'Quiet dedication today becomes your strongest result tomorrow.',
    'Be proud of every step you completed before calling it a day.',
  ],
};

/**
 * Returns a calm, concise motivational line matched to Bangladesh time of day
 * and rotated deterministically by the Asia/Dhaka calendar day.
 */
export function getBangladeshMotivation(
  date: Date = new Date(),
  language: 'bn' | 'en' = 'bn'
): string {
  const theme = getBangladeshTimeTheme(date);
  const pool = language === 'en' ? MOTIVATIONS_EN[theme] : MOTIVATIONS_BN[theme];
  const dayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  const dayNumber = Number.parseInt(dayStr.replace(/-/g, ''), 10) || 0;
  return pool[dayNumber % pool.length];
}

const TRANSITION_HOURS = [5, 12, 16, 18, 20] as const;

/**
 * Computes milliseconds until the next greeting period boundary in Asia/Dhaka,
 * capped so timers stay reliable across device sleep/wake cycles.
 */
export function getMsUntilNextBangladeshGreetingChange(date: Date = new Date()): number {
  const { hour, minute, second } = getBangladeshClockParts(date);
  const currentSecOfDay = hour * 3600 + minute * 60 + second;

  let nextBoundarySec = TRANSITION_HOURS[0] * 3600 + 24 * 3600;
  for (const boundaryHour of TRANSITION_HOURS) {
    const candidateSec = boundaryHour * 3600;
    if (candidateSec > currentSecOfDay) {
      nextBoundarySec = candidateSec;
      break;
    }
  }

  const diffMs = (nextBoundarySec - currentSecOfDay) * 1000 - date.getMilliseconds();
  return Math.max(500, diffMs + 50);
}
