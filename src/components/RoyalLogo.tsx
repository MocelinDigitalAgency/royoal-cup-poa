import { useState } from 'react';
import { ASSETS } from '../assets';

interface RoyalLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showWordmark?: boolean;
  className?: string;
  onEmblemClick?: () => void;
}

const SIZE_CLASSES: Record<NonNullable<RoyalLogoProps['size']>, string> = {
  sm: 'h-9 w-9',
  md: 'h-12 w-12',
  lg: 'h-20 w-20',
  xl: 'h-24 w-24 sm:h-28 sm:w-28',
};

export function RoyalLogo({
  size = 'sm',
  showWordmark = false,
  className = '',
  onEmblemClick,
}: RoyalLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={`inline-flex items-center gap-3 ${className}`}>
      <div
        onClick={
          onEmblemClick
            ? (e) => {
                e.preventDefault();
                e.stopPropagation();
                onEmblemClick();
              }
            : undefined
        }
        className={`${SIZE_CLASSES[size]} relative shrink-0 overflow-hidden rounded-full border-2 border-gold-400 bg-obsidian-950 shadow-sm`}
      >
        {!imgFailed ? (
          <img
            src={ASSETS.crestRoyalEmblem}
            alt="Escudo oficial Royal Cup POA"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover scale-110"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-obsidian-900">
            <svg
              viewBox="0 0 64 64"
              className="h-3/5 w-3/5"
              aria-hidden="true"
            >
              <path
                d="M12 42L8 20l14 10 10-16 10 16 14-10-4 22H12z"
                fill="#D4AF37"
              />
              <rect x="12" y="45" width="40" height="5" rx="2" fill="#F5D77A" />
            </svg>
          </div>
        )}
      </div>
      {showWordmark && (
        <span className="font-display text-base font-bold tracking-[0.14em] text-obsidian-900 whitespace-nowrap shrink-0">
          Royal Cup POA
        </span>
      )}
    </div>
  );
}
