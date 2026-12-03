'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { LoginModal } from '@/components/LoginModal';
import { B2BModal } from '@/components/B2BModal';
import {
  PASSWORD_RESET_SUCCESS_MESSAGE,
  PASSWORD_RESET_SUCCESS_QUERY_VALUE,
} from '@/lib/password-reset/constants';

export function HomeClient() {
  const searchParams = useSearchParams();
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [isB2BOpen, setIsB2BOpen] = useState(false);
  const notice =
    searchParams.get('reset') === PASSWORD_RESET_SUCCESS_QUERY_VALUE ? PASSWORD_RESET_SUCCESS_MESSAGE : null;

  useEffect(() => {
    if (searchParams.get('login') === '1') {
      setIsLoginOpen(true);
    } else if (searchParams.get('b2b') === '1') {
      setIsB2BOpen(true);
    }
  }, [searchParams]);

  return (
    <>
      <LoginModal isOpen={isLoginOpen} onClose={() => setIsLoginOpen(false)} notice={notice} />
      <B2BModal isOpen={isB2BOpen} onClose={() => setIsB2BOpen(false)} notice={notice} />
    </>
  );
}
