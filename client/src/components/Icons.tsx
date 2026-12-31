import React from 'react';

/** Icônes SVG inline d'OpenReel Studio (aucune dépendance externe). */
export interface IconProps { size?: number; className?: string; }

function Svg({ size = 18, className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const IconPlay = (p: IconProps) => <Svg {...p}><path d="M7 4.5l12 7.5-12 7.5z" fill="currentColor" stroke="none" /></Svg>;
export const IconPause = (p: IconProps) => <Svg {...p}><rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" /></Svg>;
export const IconFirst = (p: IconProps) => <Svg {...p}><path d="M6 5v14" /><path d="M19 5l-10 7 10 7z" fill="currentColor" stroke="none" /></Svg>;
export const IconPrev = (p: IconProps) => <Svg {...p}><path d="M8 5v14" /><path d="M19 5l-9 7 9 7z" fill="currentColor" stroke="none" /></Svg>;
export const IconNext = (p: IconProps) => <Svg {...p}><path d="M16 5v14" /><path d="M5 5l9 7-9 7z" fill="currentColor" stroke="none" /></Svg>;
export const IconLast = (p: IconProps) => <Svg {...p}><path d="M18 5v14" /><path d="M5 5l10 7-10 7z" fill="currentColor" stroke="none" /></Svg>;
export const IconLoop = (p: IconProps) => <Svg {...p}><path d="M17 2l3 3-3 3" /><path d="M4 11V9a4 4 0 0 1 4-4h12" /><path d="M7 22l-3-3 3-3" /><path d="M20 13v2a4 4 0 0 1-4 4H4" /></Svg>;
export const IconUndo = (p: IconProps) => <Svg {...p}><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></Svg>;
export const IconRedo = (p: IconProps) => <Svg {...p}><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></Svg>;
export const IconFilm = (p: IconProps) => <Svg {...p}><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></Svg>;
export const IconScissors = (p: IconProps) => <Svg {...p}><circle cx="6" cy="6" r="2.6" /><circle cx="6" cy="18" r="2.6" /><path d="M20 4L8.2 15.8M20 20L8.2 8.2" /></Svg>;
export const IconColor = (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.2" /><path d="M12 3v5.8M12 15.2V21M3 12h5.8M15.2 12H21" /></Svg>;
export const IconWave = (p: IconProps) => <Svg {...p}><path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2M21.5 12h.5" /></Svg>;
export const IconUpload = (p: IconProps) => <Svg {...p}><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 20h16" /></Svg>;
export const IconLink = (p: IconProps) => <Svg {...p}><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></Svg>;
export const IconFullscreen = (p: IconProps) => <Svg {...p}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Svg>;
export const IconHelp = (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M9.2 9a2.9 2.9 0 1 1 4.4 2.5c-.9.6-1.6 1.2-1.6 2.3" /><circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none" /></Svg>;
export const IconSearch = (p: IconProps) => <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></Svg>;
export const IconGrid = (p: IconProps) => <Svg {...p}><rect x="4" y="4" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" /></Svg>;
export const IconList = (p: IconProps) => <Svg {...p}><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="0.9" fill="currentColor" stroke="none" /><circle cx="4" cy="12" r="0.9" fill="currentColor" stroke="none" /><circle cx="4" cy="18" r="0.9" fill="currentColor" stroke="none" /></Svg>;
export const IconRefresh = (p: IconProps) => <Svg {...p}><path d="M20 11a8 8 0 0 0-14.6-3.5L4 9" /><path d="M4 4v5h5" /><path d="M4 13a8 8 0 0 0 14.6 3.5L20 15" /><path d="M20 20v-5h-5" /></Svg>;
export const IconLock = (p: IconProps) => <Svg {...p}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Svg>;
export const IconEye = (p: IconProps) => <Svg {...p}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></Svg>;
export const IconEyeOff = (p: IconProps) => <Svg {...p}><path d="M3 3l18 18" /><path d="M10.6 6.1A9.7 9.7 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3.2 3.9M6.6 7.6A15.6 15.6 0 0 0 2.5 12S6 18 12 18c1.2 0 2.3-.2 3.3-.6" /></Svg>;
export const IconSpeaker = (p: IconProps) => <Svg {...p}><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" /><path d="M16 9a4.2 4.2 0 0 1 0 6M18.8 6.4a8 8 0 0 1 0 11.2" /></Svg>;
export const IconSpeakerOff = (p: IconProps) => <Svg {...p}><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" /><path d="M16 9.5l5 5M21 9.5l-5 5" /></Svg>;
export const IconPlus = (p: IconProps) => <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>;
export const IconTrash = (p: IconProps) => <Svg {...p}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5" /></Svg>;
export const IconPencil = (p: IconProps) => <Svg {...p}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></Svg>;
export const IconCopy = (p: IconProps) => <Svg {...p}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></Svg>;
export const IconMagnet = (p: IconProps) => <Svg {...p}><path d="M6 4H3v8a9 9 0 0 0 18 0V4h-3v8a6 6 0 0 1-12 0z" /><path d="M3 9h3M18 9h3" /></Svg>;
export const IconChevronDown = (p: IconProps) => <Svg {...p}><path d="M6 9l6 6 6-6" /></Svg>;
export const IconArrowUp = (p: IconProps) => <Svg {...p}><path d="M12 19V5M6 11l6-6 6 6" /></Svg>;
export const IconExport = (p: IconProps) => <Svg {...p}><path d="M12 15V3M7 8l5-5 5 5" /><path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" /></Svg>;
export const IconChevronLeft = (p: IconProps) => <Svg {...p}><path d="M15 6l-6 6 6 6" /></Svg>;
export const IconChevronRight = (p: IconProps) => <Svg {...p}><path d="M9 6l6 6-6 6" /></Svg>;
