import React from 'react';
import { MathFormattedText } from './MathFormattedText';

export interface AIRendererProps {
  content: string;
  className?: string;
}

/**
 * AIRenderer delegates to MathFormattedText for robust last-working-state rendering.
 */
export const AIRenderer: React.FC<AIRendererProps> = (props) => {
  return <MathFormattedText {...props} />;
};
