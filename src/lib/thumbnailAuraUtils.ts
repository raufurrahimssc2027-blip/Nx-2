/**
 * Utility to extract or map dominant RGB glow colors for course thumbnails
 * ensuring a luxurious, soft matching aura glow around all sides of every image.
 */
import { GLOW_RGB_MAP, parseColorToRgbTriplet } from './adaptiveGlow';

const thumbnailGlowCache = new Map<string, string>();

export function getThumbnailGlowRgb(thumbnailUrl?: string, category?: string): string {
  const cacheKey = `${category || ''}::${thumbnailUrl || ''}`;
  const cached = thumbnailGlowCache.get(cacheKey);
  if (cached) return cached;

  let resolved: string;
  const cat = (category || '').toLowerCase();
  if (cat.includes('math') || cat.includes('physics') || cat.includes('গণিত') || cat.includes('পদার্থ')) {
    resolved = GLOW_RGB_MAP.blue;
  } else if (cat.includes('biology') || cat.includes('chemistry') || cat.includes('রসায়ন') || cat.includes('জীববিজ্ঞান') || cat.includes('science')) {
    resolved = GLOW_RGB_MAP.emerald;
  } else if (cat.includes('english') || cat.includes('bengali') || cat.includes('bangla') || cat.includes('literature') || cat.includes('বাংলা') || cat.includes('ইংরেজি')) {
    resolved = GLOW_RGB_MAP.violet;
  } else if (cat.includes('ict') || cat.includes('computer') || cat.includes('প্রযুক্তি')) {
    resolved = GLOW_RGB_MAP.cyan;
  } else if (cat.includes('exam') || cat.includes('model') || cat.includes('quiz') || cat.includes('পরীক্ষা') || cat.includes('কুইজ')) {
    resolved = GLOW_RGB_MAP.amber;
  } else if (!thumbnailUrl) {
    resolved = GLOW_RGB_MAP.blue;
  } else {
    let hash = 0;
    for (let i = 0; i < thumbnailUrl.length; i++) {
      hash = thumbnailUrl.charCodeAt(i) + ((hash << 5) - hash);
    }
    const r = (hash & 0xFF) % 170 + 60;
    const g = ((hash >> 8) & 0xFF) % 170 + 60;
    const b = ((hash >> 16) & 0xFF) % 170 + 60;
    resolved = `${r}, ${g}, ${b}`;
  }

  if (thumbnailGlowCache.size > 500) {
    thumbnailGlowCache.clear();
  }
  thumbnailGlowCache.set(cacheKey, resolved);
  return resolved;
}
