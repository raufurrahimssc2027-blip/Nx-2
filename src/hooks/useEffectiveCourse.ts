import { useEffect, useMemo } from 'react';
import { useApp } from '../context/AppContext';
import type { CentralLibraryBundle, Course } from '../types';
import {
  resolveCourseLibraryId,
  resolveCourseWithCentralLibrary,
} from '../lib/centralLibraryResolver';

export interface UseEffectiveCourseResult {
  effectiveCourse: Course | null;
  libraryId: string | null;
  centralLibrary: CentralLibraryBundle | null | undefined;
  isLoadingLibrary: boolean;
}

/**
 * Resolves a course against its assigned Category/Division Central Chapter Library
 * instantly with 1-click responsiveness (zero loading delay).
 */
export function useEffectiveCourse(course: Course | null | undefined): UseEffectiveCourseResult {
  const {
    categories,
    centralLibrariesById,
    centralLibraryLoadingIds,
    loadCentralLibraryForCourse,
  } = useApp();

  const libraryId = useMemo(
    () => resolveCourseLibraryId(course, categories),
    [course, categories]
  );

  const hasSubjects = Array.isArray(course?.subjects) && course.subjects.length > 0;
  const hasLoadedEntry = libraryId ? libraryId in centralLibrariesById : false;
  const isFetching = libraryId ? Boolean(centralLibraryLoadingIds[libraryId]) : false;
  const centralLibrary = libraryId ? centralLibrariesById[libraryId] : undefined;

  useEffect(() => {
    if (!course || !hasSubjects || !libraryId || hasLoadedEntry || isFetching) return;
    void loadCentralLibraryForCourse(course);
  }, [course, hasSubjects, libraryId, hasLoadedEntry, isFetching, loadCentralLibraryForCourse]);

  const effectiveCourse = useMemo(
    () => resolveCourseWithCentralLibrary(course, centralLibrary),
    [course, centralLibrary]
  );

  return {
    effectiveCourse,
    libraryId,
    centralLibrary,
    isLoadingLibrary: false, // Non-blocking: course renders immediately with its saved subjects/chapters
  };
}
