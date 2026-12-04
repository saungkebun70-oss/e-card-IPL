import React, { useEffect, useId, useRef, useState } from 'react';
import watermarkMossAsset from '../assets/saung-kebun-watermark-moss.png';
import watermarkCreamAsset from '../assets/saung-kebun-watermark-cream.png';
import { useAppBrand } from '../lib/brandContext';
import { navigateToSuperAdminConsole } from '../lib/superAdminSession';

export const LOGO_SAUNG_KEBUN_SRC = watermarkMossAsset;
export const DEVELOPER_PANEL_EVENT = 'saungkebun-open-developer-panel';

interface BrandLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'light' | 'dark' | 'transparent' | 'cream';
  className?: string;
  srcOverride?: string | null;
  altOverride?: string;
  showWordmark?: boolean;
  enableDeveloperTap?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<BrandLogoProps['size']>, string> = {
  xs: 'w-10 h-11',
  sm: 'w-11 h-12 sm:w-12 sm:h-13',
  md: 'w-13 h-15 sm:w-14 sm:h-16',
  lg: 'w-18 h-20 sm:w-20 sm:h-24',
  xl: 'w-24 h-28 sm:w-28 sm:h-32',
};

const ICON_ONLY_SIZE_CLASSES: Record<NonNullable<BrandLogoProps['size']>, string> = {
  xs: 'w-8 h-8',
  sm: 'w-9 h-9',
  md: 'w-10 h-10',
  lg: 'w-12 h-12',
  xl: 'w-16 h-16',
};

/**
 * Logo SVG transparan resmi Saung Kebun (100% tanpa background & tanpa kotak pembungkus):
 * - Siluet rumah dengan potongan dua helai daun kecil di dalam rumah
 * - Siluet daun melengkung di sisi kiri beserta 3 helai tunas & tulang daun
 * - Mendukung mode ikon saja (showWordmark=false) & varian krem hangat untuk header scenic
 */
export function SaungKebunEmblem({
  className = 'w-11 h-12',
  tone = 'moss',
  showWordmark = true,
  ariaLabel,
  onClick,
}: {
  className?: string;
  tone?: 'cream' | 'moss';
  showWordmark?: boolean;
  ariaLabel?: string;
  onClick?: (event: React.MouseEvent<SVGSVGElement>) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const veinMaskId = `sk-vein-${uid}`;
  const houseLeavesMaskId = `sk-house-leaves-${uid}`;

  const isCream = tone === 'cream';
  const houseFill = isCream ? '#F1EADA' : '#105C2B';
  const leafFill = isCream ? '#D2CAAF' : '#598226';
  const wordmarkFill = isCream ? '#F6F3EA' : '#496E24';
  const viewBox = showWordmark ? '0 0 220 296' : '0 0 220 176';

  return (
    <svg
      viewBox={viewBox}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel || undefined}
      aria-hidden={ariaLabel ? undefined : true}
      onClick={onClick}
      className={className}
    >
      <defs>
        <mask id={veinMaskId}>
          <rect width="220" height="296" fill="white" />
          <path
            d="M 63 88 C 66 122 81 146 111 164 L 106 168 C 74 148 59 122 59 88 Z"
            fill="black"
          />
        </mask>
        <mask id={houseLeavesMaskId}>
          <rect width="220" height="296" fill="white" />
          <path
            d="M 146 95 C 134 102 132 117 140 126 C 147 119 150 106 146 95 Z"
            fill="black"
          />
          <path
            d="M 171 124 C 155 121 141 129 138 142 C 151 144 162 134 171 124 Z"
            fill="black"
          />
          <path
            d="M 110 165 C 122 162 132 152 137 140 C 141 131 149 128 158 130 C 148 134 142 141 139 151 C 135 162 126 167 112 168 Z"
            fill="black"
          />
        </mask>
      </defs>

      {/* Daun kecil melengkung di kiri puncak atap */}
      <path
        d="M 79 44 C 72 34 75 21 89 19 C 85 26 83 34 83 41 C 86 38 92 31 99 27 C 90 36 85 43 79 44 Z"
        fill={houseFill}
      />

      {/* Siluet rumah + potongan dua helai daun kecil di dalam rumah */}
      <path
        mask={`url(#${houseLeavesMaskId})`}
        d="M 73 48 C 77 52 84 52 91 46 L 122 22 L 210 93 L 176 93 L 176 164 L 116 164 L 110 160 C 127 153 135 136 128 119 C 120 100 94 84 78 65 C 73 59 71 53 73 48 Z"
        fill={houseFill}
      />

      {/* Tunas 3 helai daun atas & daun utama melengkung di sisi kiri */}
      <g mask={`url(#${veinMaskId})`}>
        <path
          d="M 65 44 C 55 31 50 16 52 3 C 62 12 68 26 67 42 Z"
          fill={leafFill}
        />
        <path
          d="M 61 48 C 46 47 34 40 27 30 C 40 31 53 37 63 46 Z"
          fill={leafFill}
        />
        <path
          d="M 68 43 C 69 32 74 22 81 16 C 78 26 75 35 70 44 Z"
          fill={leafFill}
        />
        <path
          d="M 68 44 C 66 56 76 74 93 92 C 113 113 128 130 123 149 C 120 158 112 162 104 164 C 76 158 55 137 52 108 C 50 85 57 62 68 44 Z"
          fill={leafFill}
        />
      </g>

      {/* Teks SAUNG dan KEBUN */}
      {showWordmark && (
        <>
          <text
            x="110"
            y="218"
            textAnchor="middle"
            fill={wordmarkFill}
            fontFamily="'Optima', 'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif"
            fontSize="40"
            fontWeight="500"
            letterSpacing="3.2"
          >
            SAUNG
          </text>
          <text
            x="110"
            y="274"
            textAnchor="middle"
            fill={wordmarkFill}
            fontFamily="'Optima', 'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif"
            fontSize="40"
            fontWeight="500"
            letterSpacing="3.2"
          >
            KEBUN
          </text>
        </>
      )}
    </svg>
  );
}

export const WATERMARK_MOSS_SRC = watermarkMossAsset;
export const WATERMARK_CREAM_SRC = watermarkCreamAsset;

/**
 * Watermark transparan (tanpa background) menggunakan logo resmi Saung Kebun
 * untuk latar kartu, sidebar, header drawer, laporan bulanan, dan LPJ.
 */
export function SaungKebunWatermark({
  className = 'right-3 bottom-2 w-28 h-36',
  tone = 'cream',
}: {
  className?: string;
  tone?: 'cream' | 'moss';
}) {
  const hasPosition = /\b(absolute|fixed|relative|static)\b/.test(className);
  const hasOpacity = /\bopacity-/.test(className);
  const src = tone === 'moss' ? WATERMARK_MOSS_SRC : WATERMARK_CREAM_SRC;

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none select-none ${hasPosition ? '' : 'absolute'} ${
        hasOpacity ? '' : tone === 'moss' ? 'opacity-[0.07]' : 'opacity-[0.12]'
      } ${className}`.trim()}
    >
      <img
        src={src}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="w-full h-full object-contain"
      />
    </div>
  );
}

export function BrandLogo({
  size = 'md',
  variant = 'light',
  className = '',
  srcOverride,
  altOverride,
  showWordmark = true,
  enableDeveloperTap = true,
}: BrandLogoProps) {
  const { brand } = useAppBrand();
  const hasCustomOverride = srcOverride !== undefined;
  const customSrc = hasCustomOverride ? srcOverride : null;
  const isCream = variant === 'cream';
  const isDarkSurface = variant === 'dark' || variant === 'transparent';
  const resolvedAlt = altOverride || `Logo ${brand.app_name || 'Saung Kebun'}`;
  const sizeClass = showWordmark ? SIZE_CLASSES[size] : ICON_ONLY_SIZE_CLASSES[size];

  const [failed, setFailed] = useState(false);
  const tapCountRef = useRef<number>(0);
  const tapResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setFailed(false);
  }, [customSrc]);

  useEffect(() => {
    return () => {
      if (tapResetTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(tapResetTimerRef.current);
      }
    };
  }, []);

  const handleLogoTap = (event: React.MouseEvent<Element>) => {
    if (!enableDeveloperTap || typeof window === 'undefined') return;

    if (tapResetTimerRef.current !== null) {
      window.clearTimeout(tapResetTimerRef.current);
      tapResetTimerRef.current = null;
    }

    const nextCount = tapCountRef.current + 1;
    if (nextCount >= 5) {
      tapCountRef.current = 0;
      event.stopPropagation();
      navigateToSuperAdminConsole();
      window.dispatchEvent(new CustomEvent(DEVELOPER_PANEL_EVENT));
      return;
    }

    tapCountRef.current = nextCount;
    tapResetTimerRef.current = window.setTimeout(() => {
      tapCountRef.current = 0;
      tapResetTimerRef.current = null;
    }, 2000);
  };

  const contrastFilter = isCream
    ? 'drop-shadow-sm'
    : isDarkSurface
      ? 'drop-shadow-sm [filter:drop-shadow(0_0_2.5px_rgba(255,253,248,0.88))_drop-shadow(0_1px_2px_rgba(0,0,0,0.28))]'
      : '';

  if (customSrc && !failed) {
    return (
      <img
        src={customSrc}
        alt={resolvedAlt}
        referrerPolicy="no-referrer"
        decoding="async"
        onError={() => setFailed(true)}
        onClick={handleLogoTap}
        className={`shrink-0 object-contain select-none ${enableDeveloperTap ? 'cursor-pointer' : ''} ${sizeClass} ${contrastFilter} ${className}`.trim()}
      />
    );
  }

  return (
    <SaungKebunEmblem
      tone={isCream ? 'cream' : 'moss'}
      showWordmark={showWordmark}
      ariaLabel={resolvedAlt}
      onClick={handleLogoTap}
      className={`shrink-0 select-none ${enableDeveloperTap ? 'cursor-pointer' : ''} ${sizeClass} ${contrastFilter} ${className}`.trim()}
    />
  );
}
