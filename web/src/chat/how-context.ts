import { createContext, useContext } from 'react';
import type { HowDetail } from '@/transcript';

export const HowContext = createContext<(key: string) => HowDetail | null>(() => null);
export const useHow = () => useContext(HowContext);
