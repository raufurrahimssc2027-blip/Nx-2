import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { getCachedViewDataSync, setCachedViewData } from '../lib/appViewCache';
import {
  HomepageConfiguration,
  HomepageSection,
  HomepageSectionType,
  DEFAULT_HOMEPAGE_CONFIG,
  DEFAULT_HOMEPAGE_SECTIONS,
  CANONICAL_HOMEPAGE_SECTION_ORDER,
} from '../types/homepage';

const HOMEPAGE_CONFIG_DOC = 'homepage_config';
const HOMEPAGE_CONFIG_CACHE_KEY = 'pub:homepageConfig';

const LEGACY_CLASS_TYPES = new Set<HomepageSectionType>([
  'class_6',
  'class_7',
  'class_8',
  'class_9',
  'ssc_27',
  'ssc_28',
  'hsc_27',
  'hsc_28',
]);

const REMOVED_LEGACY_TYPES = new Set<HomepageSectionType>([
  'moving_subject_bar',
  'browse_all_courses',
  'student_statistics',
  'announcement',
  'mcq_quick_access',
]);

function mapLegacySectionType(type: HomepageSectionType): HomepageSectionType {
  if (type === 'hero_banner') return 'hero_section';
  if (type === 'featured_courses') return 'featured_slider';
  if (type === 'learning_hub') return 'live_recorded_classes';
  if (LEGACY_CLASS_TYPES.has(type)) return 'course_categories';
  return type;
}

/**
 * Normalizes and deduplicates raw homepage sections (including legacy Firestore configs)
 * into the canonical non-duplicated section list without deleting any Firestore data.
 */
export function normalizeHomepageSections(rawSections?: HomepageSection[] | null): HomepageSection[] {
  const input = Array.isArray(rawSections) ? rawSections : [];
  const defaultMap = new Map(DEFAULT_HOMEPAGE_SECTIONS.map((s) => [s.type, s]));
  const visibilityByType = new Map<HomepageSectionType, boolean>();
  const customSectionData = new Map<HomepageSectionType, HomepageSection>();

  let hasExplicitClassCategories = false;
  let anyLegacyClassVisible = false;
  let sawLegacyClass = false;

  for (const raw of input) {
    if (!raw || !raw.type) continue;
    if (REMOVED_LEGACY_TYPES.has(raw.type)) continue;

    if (raw.type === 'course_categories') {
      hasExplicitClassCategories = true;
    }
    if (LEGACY_CLASS_TYPES.has(raw.type)) {
      sawLegacyClass = true;
      if (raw.isVisible) anyLegacyClassVisible = true;
    }

    const mappedType = mapLegacySectionType(raw.type);
    if (!CANONICAL_HOMEPAGE_SECTION_ORDER.includes(mappedType)) continue;

    // Deduplicate: keep first metadata and merge visibility safely
    if (!customSectionData.has(mappedType)) {
      const def = defaultMap.get(mappedType);
      customSectionData.set(mappedType, {
        ...def,
        ...raw,
        id: def?.id || raw.id,
        type: mappedType,
      });
    }

    if (mappedType !== 'course_categories') {
      const prevVis = visibilityByType.get(mappedType);
      visibilityByType.set(mappedType, prevVis === undefined ? Boolean(raw.isVisible) : prevVis || Boolean(raw.isVisible));
    } else if (raw.type === 'course_categories') {
      visibilityByType.set('course_categories', Boolean(raw.isVisible));
    }
  }

  if (!hasExplicitClassCategories && sawLegacyClass) {
    visibilityByType.set('course_categories', anyLegacyClassVisible);
  }

  return CANONICAL_HOMEPAGE_SECTION_ORDER.map((type, idx) => {
    const def = defaultMap.get(type)!;
    const existing = customSectionData.get(type);
    const isVisible = visibilityByType.has(type) ? visibilityByType.get(type)! : def.isVisible;
    return {
      ...def,
      ...(existing ? { title: existing.title || def.title, titleBn: existing.titleBn || def.titleBn, config: existing.config } : {}),
      id: def.id,
      type,
      isVisible,
      displayOrder: idx + 1,
    };
  });
}

let cachedHomepageConfig: HomepageConfiguration | null = null;
let inflightHomepageConfigPromise: Promise<HomepageConfiguration> | null = null;

/**
 * Synchronous read of already-cached homepage configuration (0 network, 0 Firestore calls).
 */
export function getCachedHomepageConfigurationSync(): HomepageConfiguration | null {
  if (cachedHomepageConfig) return cachedHomepageConfig;
  const stored = getCachedViewDataSync<HomepageConfiguration>(HOMEPAGE_CONFIG_CACHE_KEY);
  if (stored && typeof stored === 'object') {
    const normalized: HomepageConfiguration = {
      ...DEFAULT_HOMEPAGE_CONFIG,
      ...stored,
      sections: normalizeHomepageSections(stored.sections),
    };
    cachedHomepageConfig = normalized;
    return normalized;
  }
  return null;
}

/**
 * Fetches the homepage configuration from Firestore under settings/homepage_config.
 * Caches result in memory and dedupes concurrent requests to avoid repeated Firestore reads.
 */
export async function getHomepageConfiguration(forceRefresh = false): Promise<HomepageConfiguration> {
  if (!forceRefresh && cachedHomepageConfig) {
    return cachedHomepageConfig;
  }
  if (!forceRefresh && inflightHomepageConfigPromise) {
    return inflightHomepageConfigPromise;
  }

  inflightHomepageConfigPromise = (async () => {
    try {
      const docRef = doc(db, 'settings', HOMEPAGE_CONFIG_DOC);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const data = snap.data() as HomepageConfiguration;
        const normalizedSections = normalizeHomepageSections(data.sections);

        const result: HomepageConfiguration = {
          ...DEFAULT_HOMEPAGE_CONFIG,
          ...data,
          sections: normalizedSections,
        };
        cachedHomepageConfig = result;
        setCachedViewData(HOMEPAGE_CONFIG_CACHE_KEY, result);
        return result;
      } else {
        await setDoc(docRef, DEFAULT_HOMEPAGE_CONFIG, { merge: true });
        cachedHomepageConfig = DEFAULT_HOMEPAGE_CONFIG;
        setCachedViewData(HOMEPAGE_CONFIG_CACHE_KEY, DEFAULT_HOMEPAGE_CONFIG);
        return DEFAULT_HOMEPAGE_CONFIG;
      }
    } catch (error) {
      console.warn('Failed to fetch homepage configuration from Firestore, using defaults:', error);
      return getCachedHomepageConfigurationSync() || DEFAULT_HOMEPAGE_CONFIG;
    } finally {
      inflightHomepageConfigPromise = null;
    }
  })();

  return inflightHomepageConfigPromise;
}

/**
 * Updates the homepage configuration in Firestore under settings/homepage_config.
 */
export async function saveHomepageConfiguration(
  config: Partial<HomepageConfiguration>,
  adminEmail?: string
): Promise<void> {
  try {
    const docRef = doc(db, 'settings', HOMEPAGE_CONFIG_DOC);
    const payload = {
      ...config,
      updatedAt: new Date().toISOString(),
      updatedBy: adminEmail || 'admin',
    };
    await setDoc(docRef, payload, { merge: true });
    if (cachedHomepageConfig) {
      cachedHomepageConfig = {
        ...cachedHomepageConfig,
        ...payload,
        sections: config.sections ? normalizeHomepageSections(config.sections) : cachedHomepageConfig.sections,
      };
      setCachedViewData(HOMEPAGE_CONFIG_CACHE_KEY, cachedHomepageConfig);
    }
  } catch (error) {
    console.error('Failed to save homepage configuration to Firestore:', error);
    throw error;
  }
}

/**
 * Toggles visibility of a specific homepage section.
 */
export async function toggleHomepageSectionVisibility(
  sectionId: string,
  isVisible: boolean,
  adminEmail?: string
): Promise<void> {
  const current = await getHomepageConfiguration();
  const updatedSections = current.sections.map((sec) =>
    sec.id === sectionId ? { ...sec, isVisible, updatedAt: new Date().toISOString() } : sec
  );
  await saveHomepageConfiguration({ sections: updatedSections }, adminEmail);
}

/**
 * Updates the display order of homepage sections.
 */
export async function updateHomepageSectionOrder(
  sections: Array<{ id: string; displayOrder: number }>,
  adminEmail?: string
): Promise<void> {
  const current = await getHomepageConfiguration();
  const orderMap = new Map(sections.map((s) => [s.id, s.displayOrder]));
  const updatedSections = current.sections.map((sec) =>
    orderMap.has(sec.id) ? { ...sec, displayOrder: orderMap.get(sec.id)! } : sec
  );
  updatedSections.sort((a, b) => a.displayOrder - b.displayOrder);
  await saveHomepageConfiguration({ sections: updatedSections }, adminEmail);
}
