import { useEffect, useRef, useState } from 'react';
import { newSearchSession, recordSearchEvent } from './search-api';

export function useSearchSession(searching: boolean, visible = true): string {
  const [session, setSession] = useState(newSearchSession);
  const sentOpened = useRef(false);
  useEffect(() => {
    if (visible) return;
    setSession(newSearchSession());
    sentOpened.current = false;
  }, [visible]);
  useEffect(() => {
    if (visible && searching && !sentOpened.current) {
      sentOpened.current = true;
      recordSearchEvent(session, 'opened');
    }
  }, [visible, searching, session]);
  return session;
}
