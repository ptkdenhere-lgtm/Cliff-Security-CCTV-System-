import { useState } from 'react';
import { Shield } from 'lucide-react';
import { LOGO_URL } from '../types';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function BrandLogo({ size = 'md', className = '' }: BrandLogoProps) {
  const [failed, setFailed] = useState(false);

  const dims =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-14 h-14' : 'w-10 h-10';

  if (failed) {
    return (
      <div
        className={`${dims} rounded-md bg-navy-900 text-white flex items-center justify-center shrink-0 ${className}`}
        aria-label="Cliff Security"
      >
        <Shield className={size === 'lg' ? 'w-7 h-7' : 'w-5 h-5'} />
      </div>
    );
  }

  return (
    <img
      src={LOGO_URL}
      alt="Cliff Security Crest"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${dims} rounded-md object-cover bg-white shrink-0 border border-slate-200 ${className}`}
    />
  );
}
