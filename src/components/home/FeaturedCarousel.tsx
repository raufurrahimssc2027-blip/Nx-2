import React from 'react';
import {
  StackedFeaturedCourseSlider,
  type StackedFeaturedCourseSliderProps,
} from './StackedFeaturedCourseSlider';

export type FeaturedCarouselProps = StackedFeaturedCourseSliderProps;

export const FeaturedCarousel: React.FC<FeaturedCarouselProps> = (props) => {
  return <StackedFeaturedCourseSlider id="featured-courses-carousel" {...props} />;
};

export { StackedFeaturedCourseSlider };
