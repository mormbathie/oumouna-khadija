import { useEffect, useState } from 'react';

/** Phone layout: below 768 px (Tailwind's md breakpoint). Computers and tablets are unchanged. */
export const PHONE_QUERY = '(max-width: 767px)';
export const isPhone = () => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches;

export function useIsPhone() {
  const [phone, setPhone] = useState(isPhone);
  useEffect(() => {
    const media = window.matchMedia(PHONE_QUERY);
    const change = () => setPhone(media.matches);
    change(); media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  return phone;
}
