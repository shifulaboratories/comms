'use client';

import { createContext, useContext } from 'react';
import type { OptionalFeatures } from '@comms/db';

const FeaturesContext = createContext<OptionalFeatures>({
  voiceTranscription: false,
  reports: false,
  campaigns: false,
  slaPolicies: false,
  assignmentRules: false,
});

/**
 * Which optional features are on, for client components deep in the tree
 * (the voice memo's Transcribe button, the contact panel's consent row)
 * that would otherwise need the flag threaded through every page.
 */
export function FeaturesProvider({
  value,
  children,
}: {
  value: OptionalFeatures;
  children: React.ReactNode;
}) {
  return <FeaturesContext.Provider value={value}>{children}</FeaturesContext.Provider>;
}

export function useFeatures(): OptionalFeatures {
  return useContext(FeaturesContext);
}
