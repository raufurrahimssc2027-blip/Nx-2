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
export function getBangladeshGreeting(date: Date = new Date()): BangladeshGreetingText {
  const hour = getBangladeshHour(date);

  if (hour >= 5 && hour <= 11) {
    return 'শুভ সকাল';
  }
  if (hour >= 12 && hour <= 15) {
    return 'শুভ দুপুর';
  }
  if (hour >= 16 && hour <= 17) {
    return 'শুভ বিকাল';
  }
  if (hour >= 18 && hour <= 19) {
    return 'শুভ সন্ধ্যা';
  }
  return 'শুভ রাত্রি';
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
