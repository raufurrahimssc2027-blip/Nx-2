import React, { useMemo } from 'react';
import {
  Atom,
  Award,
  BookOpen,
  Briefcase,
  Calculator,
  Check,
  Compass,
  Cpu,
  Dna,
  Feather,
  FlaskConical,
  Globe,
  Landmark,
  Microscope,
  Mountain,
  Play,
  Sprout,
  Star,
  TrendingUp,
} from 'lucide-react';
import {
  buildBannerBackgroundStyle,
  FALLBACK_BANNER_SPEC,
  getOrGenerateLearnBanner,
  LearnBannerDomainKey,
  LearnBannerKind,
  LearnBannerPatternId,
  LearnBannerTitleScale,
} from '../../lib/learnBannerGenerator';

export interface LearnGraphicBannerProps {
  id: string;
  kind: LearnBannerKind;
  title: string;
  kicker?: string;
  subtitle?: string;
  subjectHint?: string;
  isFullLecture?: boolean;
  isCompleted?: boolean;
  isLive?: boolean;
  progressPercent?: number;
  aspectClassName?: string;
  index?: number;
}

const TITLE_SIZE_CLASSES: Record<LearnBannerTitleScale, string> = {
  xl: 'text-[1.45rem] sm:text-[1.95rem] leading-[1.22]',
  lg: 'text-[1.28rem] sm:text-[1.72rem] leading-[1.25]',
  md: 'text-[1.12rem] sm:text-[1.46rem] leading-[1.28]',
  sm: 'text-[1rem] sm:text-[1.24rem] leading-[1.32]',
};

const DOMAIN_ICON_MAP: Record<
  LearnBannerDomainKey,
  React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>
> = {
  physics: Atom,
  chemistry: FlaskConical,
  biology: Dna,
  math: Compass,
  'higher-math': Compass,
  ict: Cpu,
  'bangla-1st': BookOpen,
  'bangla-2nd': Feather,
  'english-1st': BookOpen,
  'english-2nd': Feather,
  bgs: Globe,
  geography: Mountain,
  accounting: Calculator,
  business: Briefcase,
  finance: TrendingUp,
  religion: Star,
  humanities: Landmark,
  agriculture: Sprout,
  'general-science': Microscope,
  general: BookOpen,
};

/**
 * Minimal, editorial thin-stroke SVG line art anchored on the right edge and partially cropped.
 * Left and center areas remain intentionally quiet so long Bengali & English titles stay crisp.
 * Pure stroke/fill primitives only — zero SVG filters, zero blur, zero continuous animation.
 */
const BannerGeometricArt: React.FC<{
  patternId: LearnBannerPatternId;
  color: string;
  accent: string;
}> = React.memo(({ patternId, color, accent }) => {
  return (
    <svg
      viewBox="0 0 640 360"
      preserveAspectRatio="xMaxYMid slice"
      fill="none"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 block w-full h-full select-none"
      style={{ width: '100%', height: '100%', display: 'block' }}
    >
      {/* PHYSICS: Wave (Default subject motif) */}
      {patternId === 'physics-waves' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <line x1="406" y1="184" x2="660" y2="184" strokeOpacity="0.16" strokeWidth="1" strokeDasharray="4 6" />
          <path d="M406 184 C 446 66, 496 66, 536 184 C 576 302, 626 302, 666 184" stroke={accent} strokeOpacity="0.34" strokeWidth="1.6" />
          <path d="M406 184 C 446 112, 496 112, 536 184 C 576 256, 626 256, 666 184" strokeOpacity="0.22" strokeWidth="1.25" />
          <path d="M406 184 C 446 296, 496 296, 536 184 C 576 72, 626 72, 666 184" strokeOpacity="0.14" strokeWidth="1.15" strokeDasharray="4 5" />
          <line x1="471" y1="96" x2="471" y2="184" strokeOpacity="0.16" strokeWidth="1" />
          <circle cx="471" cy="96" r="3" fill={accent} fillOpacity="0.45" stroke="none" />
          <circle cx="536" cy="184" r="3.5" fill={color} fillOpacity="0.42" stroke="none" />
          <circle cx="601" cy="272" r="3" fill={accent} fillOpacity="0.36" stroke="none" />
        </g>
      )}

      {/* PHYSICS: Orbital diagram */}
      {(patternId === 'physics-orbital' || patternId === 'orbital') && (
        <g stroke={color}>
          <ellipse cx="566" cy="184" rx="158" ry="62" transform="rotate(-26 566 184)" strokeOpacity="0.26" strokeWidth="1.35" />
          <ellipse cx="566" cy="184" rx="158" ry="62" transform="rotate(26 566 184)" strokeOpacity="0.22" strokeWidth="1.25" />
          <ellipse cx="566" cy="184" rx="134" ry="44" transform="rotate(90 566 184)" stroke={accent} strokeOpacity="0.22" strokeWidth="1.15" strokeDasharray="4 6" />
          <circle cx="566" cy="184" r="24" fill={accent} fillOpacity="0.06" stroke={accent} strokeOpacity="0.34" strokeWidth="1.3" />
          <circle cx="566" cy="184" r="4.5" fill={color} fillOpacity="0.48" stroke="none" />
          <circle cx="452" cy="120" r="3.5" fill={accent} fillOpacity="0.5" stroke="none" />
          <circle cx="566" cy="50" r="3" fill={color} fillOpacity="0.4" stroke="none" />
        </g>
      )}

      {/* PHYSICS: Light & Optics ray diagram */}
      {patternId === 'physics-optics' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <polygon points="534,54 654,288 414,288" strokeOpacity="0.28" strokeWidth="1.45" fill={accent} fillOpacity="0.04" />
          <line x1="534" y1="54" x2="556" y2="288" strokeOpacity="0.12" strokeWidth="1" strokeDasharray="4 6" />
          <line x1="384" y1="212" x2="478" y2="178" stroke={color} strokeOpacity="0.32" strokeWidth="1.5" />
          <line x1="478" y1="178" x2="588" y2="162" stroke={accent} strokeOpacity="0.3" strokeWidth="1.4" />
          <line x1="588" y1="162" x2="672" y2="112" stroke={accent} strokeOpacity="0.34" strokeWidth="1.35" />
          <line x1="588" y1="162" x2="672" y2="152" strokeOpacity="0.26" strokeWidth="1.2" />
          <line x1="588" y1="162" x2="672" y2="196" stroke={accent} strokeOpacity="0.22" strokeWidth="1.15" />
          <line x1="588" y1="162" x2="672" y2="240" strokeOpacity="0.16" strokeWidth="1.1" />
          <circle cx="478" cy="178" r="2.8" fill={color} fillOpacity="0.45" stroke="none" />
          <circle cx="588" cy="162" r="2.8" fill={accent} fillOpacity="0.48" stroke="none" />
        </g>
      )}

      {/* PHYSICS: Motion trajectory curve */}
      {patternId === 'physics-motion' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <line x1="406" y1="286" x2="660" y2="286" strokeOpacity="0.2" strokeWidth="1.15" />
          <line x1="538" y1="92" x2="538" y2="286" strokeOpacity="0.14" strokeWidth="1" strokeDasharray="4 6" />
          <path d="M416 286 Q 538 -14 660 286" stroke={accent} strokeOpacity="0.34" strokeWidth="1.6" />
          <path d="M416 286 Q 530 112 648 286" strokeOpacity="0.16" strokeWidth="1.15" strokeDasharray="4 5" />
          <line x1="416" y1="286" x2="478" y2="180" strokeOpacity="0.26" strokeWidth="1.25" />
          <line x1="538" y1="136" x2="594" y2="136" stroke={accent} strokeOpacity="0.34" strokeWidth="1.25" />
          <path d="M454 286 A 38 38 0 0 0 437 254" strokeOpacity="0.24" strokeWidth="1.1" />
          <circle cx="416" cy="286" r="3" fill={color} fillOpacity="0.45" stroke="none" />
          <circle cx="486" cy="164" r="2.6" fill={color} fillOpacity="0.36" stroke="none" />
          <circle cx="538" cy="136" r="3.4" fill={accent} fillOpacity="0.52" stroke="none" />
          <circle cx="590" cy="164" r="2.6" fill={accent} fillOpacity="0.36" stroke="none" />
        </g>
      )}

      {/* PHYSICS: Electricity circuit traces & field lines */}
      {patternId === 'physics-electric' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M430 190 C 460 80, 616 80, 646 190" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="4 6" />
          <path d="M430 190 C 460 300, 616 300, 646 190" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="4 6" />
          <path d="M430 124 H494 L506 104 L522 144 L538 104 L554 144 L566 124 H660" stroke={accent} strokeOpacity="0.32" strokeWidth="1.45" />
          <path d="M430 124 V256 H490 C 490 232, 514 232, 514 256 C 514 232, 538 232, 538 256 C 538 232, 562 232, 562 256 H660" strokeOpacity="0.24" strokeWidth="1.35" />
          <line x1="430" y1="190" x2="404" y2="190" strokeOpacity="0.2" strokeWidth="1.15" />
          <circle cx="430" cy="190" r="5" fill={color} fillOpacity="0.12" stroke={color} strokeOpacity="0.36" strokeWidth="1.15" />
          <circle cx="646" cy="190" r="5" fill={accent} fillOpacity="0.14" stroke={accent} strokeOpacity="0.38" strokeWidth="1.15" />
        </g>
      )}

      {/* PHYSICS: Vector parallelogram */}
      {patternId === 'physics-vector' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M430 288 V68 M430 288 H656" strokeOpacity="0.16" strokeWidth="1.1" />
          <line x1="444" y1="274" x2="594" y2="238" strokeOpacity="0.28" strokeWidth="1.4" />
          <line x1="444" y1="274" x2="500" y2="122" strokeOpacity="0.28" strokeWidth="1.4" />
          <line x1="500" y1="122" x2="650" y2="86" strokeOpacity="0.16" strokeWidth="1.1" strokeDasharray="4 5" />
          <line x1="594" y1="238" x2="650" y2="86" strokeOpacity="0.16" strokeWidth="1.1" strokeDasharray="4 5" />
          <line x1="444" y1="274" x2="648" y2="88" stroke={accent} strokeOpacity="0.38" strokeWidth="1.6" />
          <path d="M488 264 A 46 46 0 0 0 462 232" strokeOpacity="0.22" strokeWidth="1.1" />
          <circle cx="444" cy="274" r="3" fill={accent} fillOpacity="0.48" stroke="none" />
          <circle cx="648" cy="88" r="3" fill={accent} fillOpacity="0.48" stroke="none" />
        </g>
      )}

      {/* PHYSICS: Gravitation & planetary orbits */}
      {patternId === 'physics-gravity' && (
        <g stroke={color}>
          <ellipse cx="566" cy="190" rx="164" ry="82" transform="rotate(-18 566 190)" strokeOpacity="0.26" strokeWidth="1.3" />
          <ellipse cx="566" cy="190" rx="108" ry="54" transform="rotate(-18 566 190)" stroke={accent} strokeOpacity="0.22" strokeWidth="1.15" strokeDasharray="4 6" />
          <circle cx="516" cy="206" r="42" fill={accent} fillOpacity="0.05" stroke={accent} strokeOpacity="0.32" strokeWidth="1.35" />
          <circle cx="516" cy="206" r="16" strokeOpacity="0.28" strokeWidth="1.1" />
          <circle cx="628" cy="112" r="5" fill={color} fillOpacity="0.42" stroke="none" />
        </g>
      )}

      {/* PHYSICS: Thermodynamics P-V curve */}
      {patternId === 'physics-thermo' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M428 74 V288 H656" strokeOpacity="0.2" strokeWidth="1.2" />
          <path d="M456 108 Q 518 164 624 198 Q 584 238 592 266 Q 508 242 454 182 Z" fill={accent} fillOpacity="0.05" stroke={accent} strokeOpacity="0.32" strokeWidth="1.4" />
          <path d="M456 146 Q 528 196 638 226" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="4 5" />
          <circle cx="456" cy="108" r="3" fill={color} fillOpacity="0.42" stroke="none" />
          <circle cx="624" cy="198" r="3" fill={accent} fillOpacity="0.46" stroke="none" />
          <circle cx="592" cy="266" r="3" fill={color} fillOpacity="0.38" stroke="none" />
        </g>
      )}

      {/* CHEMISTRY: Molecular structure (Default subject motif) */}
      {(patternId === 'chem-molecule' || patternId === 'hex-lattice') && (
        <g stroke={color} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <polygon points="528,58 584,90 584,154 528,186 472,154 472,90" strokeOpacity="0.32" fill={accent} fillOpacity="0.04" />
          <circle cx="528" cy="122" r="30" stroke={accent} strokeOpacity="0.28" strokeWidth="1.2" strokeDasharray="5 5" />
          <polygon points="640,122 696,154 696,218 640,250 584,218 584,154" strokeOpacity="0.24" />
          <polygon points="528,186 584,218 584,282 528,314 472,282 472,218" strokeOpacity="0.2" />
          <path d="M472 154 L424 182" strokeOpacity="0.22" />
          <line x1="528" y1="58" x2="528" y2="20" strokeOpacity="0.22" />
          <circle cx="528" cy="58" r="2.8" fill={accent} fillOpacity="0.45" stroke="none" />
          <circle cx="584" cy="154" r="3" fill={color} fillOpacity="0.42" stroke="none" />
          <circle cx="472" cy="218" r="2.8" fill={accent} fillOpacity="0.4" stroke="none" />
        </g>
      )}

      {/* CHEMISTRY: Molecular bonding */}
      {patternId === 'chem-bond' && (
        <g stroke={color} strokeLinecap="round">
          <line x1="452" y1="142" x2="548" y2="188" stroke={accent} strokeOpacity="0.32" strokeWidth="1.45" />
          <line x1="548" y1="188" x2="652" y2="128" strokeOpacity="0.26" strokeWidth="1.35" />
          <line x1="548" y1="188" x2="548" y2="304" stroke={accent} strokeOpacity="0.26" strokeWidth="1.35" />
          <line x1="548" y1="188" x2="468" y2="268" strokeOpacity="0.18" strokeWidth="1.15" strokeDasharray="4 5" />
          <circle cx="548" cy="188" r="34" fill={accent} fillOpacity="0.05" stroke={accent} strokeOpacity="0.34" strokeWidth="1.35" />
          <circle cx="452" cy="142" r="20" strokeOpacity="0.26" strokeWidth="1.2" />
          <circle cx="652" cy="128" r="24" strokeOpacity="0.26" strokeWidth="1.2" />
          <circle cx="548" cy="304" r="18" strokeOpacity="0.22" strokeWidth="1.2" />
        </g>
      )}

      {/* CHEMISTRY: Atomic orbitals */}
      {patternId === 'chem-orbital' && (
        <g stroke={color}>
          <circle cx="566" cy="184" r="144" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="4 6" />
          <circle cx="566" cy="184" r="106" strokeOpacity="0.24" strokeWidth="1.25" />
          <circle cx="566" cy="184" r="66" stroke={accent} strokeOpacity="0.26" strokeWidth="1.2" strokeDasharray="5 5" />
          <ellipse cx="566" cy="124" rx="24" ry="52" stroke={accent} strokeOpacity="0.28" strokeWidth="1.2" fill={accent} fillOpacity="0.04" />
          <ellipse cx="566" cy="244" rx="24" ry="52" stroke={accent} strokeOpacity="0.28" strokeWidth="1.2" fill={accent} fillOpacity="0.04" />
          <circle cx="566" cy="184" r="14" strokeOpacity="0.36" strokeWidth="1.25" />
          <circle cx="566" cy="184" r="4" fill={color} fillOpacity="0.46" stroke="none" />
          <circle cx="491" cy="109" r="3" fill={accent} fillOpacity="0.48" stroke="none" />
        </g>
      )}

      {/* CHEMISTRY: Periodic table grid */}
      {patternId === 'chem-periodic' && (
        <g stroke={color} strokeWidth="1.15">
          <rect x="444" y="88" width="52" height="52" rx="6" strokeOpacity="0.24" fill={accent} fillOpacity="0.04" />
          <rect x="506" y="88" width="52" height="52" rx="6" strokeOpacity="0.16" />
          <rect x="630" y="88" width="52" height="52" rx="6" stroke={accent} strokeOpacity="0.3" />
          <rect x="444" y="150" width="52" height="52" rx="6" strokeOpacity="0.18" />
          <rect x="506" y="150" width="52" height="52" rx="6" stroke={accent} strokeOpacity="0.3" fill={accent} fillOpacity="0.05" />
          <rect x="568" y="150" width="52" height="52" rx="6" strokeOpacity="0.22" />
          <rect x="630" y="150" width="52" height="52" rx="6" strokeOpacity="0.18" />
          <rect x="444" y="212" width="52" height="52" rx="6" strokeOpacity="0.14" />
          <rect x="506" y="212" width="52" height="52" rx="6" strokeOpacity="0.18" />
          <rect x="568" y="212" width="52" height="52" rx="6" strokeOpacity="0.24" fill={color} fillOpacity="0.03" />
          <rect x="630" y="212" width="52" height="52" rx="6" strokeOpacity="0.18" />
        </g>
      )}

      {/* CHEMISTRY: Conical flask */}
      {patternId === 'chem-flask' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M524 54 H584 M534 54 V136 L466 286 Q 458 304 478 304 H630 Q 650 304 642 286 L574 136 V54" strokeOpacity="0.3" strokeWidth="1.45" fill={accent} fillOpacity="0.03" />
          <path d="M492 228 Q 554 214 616 228" stroke={accent} strokeOpacity="0.32" strokeWidth="1.3" />
          <circle cx="540" cy="264" r="5" strokeOpacity="0.24" strokeWidth="1.15" />
          <circle cx="576" cy="248" r="3.5" stroke={accent} strokeOpacity="0.32" strokeWidth="1.1" />
          <circle cx="556" cy="186" r="4" strokeOpacity="0.22" strokeWidth="1.1" />
        </g>
      )}

      {/* BIOLOGY: Microscopic cell (Default subject motif) */}
      {(patternId === 'bio-cell' || patternId === 'concentric-rings') && (
        <g stroke={color} strokeLinecap="round">
          <ellipse cx="566" cy="188" rx="154" ry="116" transform="rotate(-14 566 188)" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="4 6" />
          <ellipse cx="566" cy="188" rx="134" ry="100" transform="rotate(-14 566 188)" stroke={accent} strokeOpacity="0.32" strokeWidth="1.45" fill={accent} fillOpacity="0.04" />
          <ellipse cx="566" cy="188" rx="112" ry="80" transform="rotate(-14 566 188)" strokeOpacity="0.18" strokeWidth="1.1" strokeDasharray="5 5" />
          <circle cx="544" cy="186" r="40" stroke={accent} strokeOpacity="0.32" strokeWidth="1.3" fill={color} fillOpacity="0.04" />
          <circle cx="544" cy="186" r="13" strokeOpacity="0.34" strokeWidth="1.15" />
          <ellipse cx="628" cy="148" rx="22" ry="10" transform="rotate(30 628 148)" strokeOpacity="0.26" strokeWidth="1.15" />
          <path d="M484 228 Q 522 252 572 238" strokeOpacity="0.22" strokeWidth="1.2" />
        </g>
      )}

      {/* BIOLOGY: Botanical leaf veins */}
      {patternId === 'bio-botany' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M642 46 C 504 52, 434 156, 448 308 C 588 298, 668 192, 642 46 Z" stroke={accent} strokeOpacity="0.32" strokeWidth="1.45" fill={accent} fillOpacity="0.04" />
          <path d="M420 340 Q 542 198 642 46" strokeOpacity="0.32" strokeWidth="1.35" />
          <path d="M482 256 L568 242 M514 212 L596 200 M548 166 L618 156 M504 226 L474 158 M540 176 L516 112" strokeOpacity="0.22" strokeWidth="1.1" />
        </g>
      )}

      {/* BIOLOGY: DNA double helix */}
      {patternId === 'bio-helix' && (
        <g stroke={color} strokeLinecap="round">
          <path d="M488 0 C 618 76, 446 150, 594 226 C 656 258, 502 320, 566 376" stroke={accent} strokeOpacity="0.36" strokeWidth="1.5" />
          <path d="M604 0 C 474 76, 646 150, 498 226 C 436 258, 590 320, 526 376" strokeOpacity="0.26" strokeWidth="1.35" />
          <line x1="518" y1="34" x2="574" y2="34" strokeOpacity="0.2" strokeWidth="1.1" />
          <line x1="504" y1="108" x2="590" y2="108" stroke={accent} strokeOpacity="0.26" strokeWidth="1.15" />
          <line x1="500" y1="146" x2="594" y2="146" strokeOpacity="0.2" strokeWidth="1.1" />
          <line x1="508" y1="226" x2="590" y2="226" stroke={accent} strokeOpacity="0.26" strokeWidth="1.15" />
          <line x1="494" y1="264" x2="582" y2="264" strokeOpacity="0.2" strokeWidth="1.1" />
          <line x1="510" y1="312" x2="576" y2="312" strokeOpacity="0.18" strokeWidth="1.1" />
        </g>
      )}

      {/* BIOLOGY: Physiology ECG line */}
      {patternId === 'bio-heart' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="566" cy="186" r="124" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="4 6" />
          <circle cx="566" cy="186" r="82" strokeOpacity="0.16" strokeWidth="1.1" />
          <path d="M390 198 H460 L478 176 L494 198 H518 L534 232 L554 94 L574 260 L592 198 H618 L636 170 L656 198 H676" stroke={accent} strokeOpacity="0.36" strokeWidth="1.6" />
        </g>
      )}

      {/* GENERAL MATH: Geometry (Default subject motif) */}
      {patternId === 'math-geometry' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="566" cy="186" r="134" strokeOpacity="0.22" strokeWidth="1.25" />
          <circle cx="566" cy="186" r="78" stroke={accent} strokeOpacity="0.22" strokeWidth="1.1" strokeDasharray="4 6" />
          <polygon points="566,52 678,256 454,256" strokeOpacity="0.3" strokeWidth="1.4" fill={accent} fillOpacity="0.04" />
          <line x1="566" y1="52" x2="566" y2="320" strokeOpacity="0.14" strokeWidth="1" />
          <line x1="418" y1="186" x2="680" y2="186" strokeOpacity="0.14" strokeWidth="1" />
          <circle cx="566" cy="186" r="3" fill={accent} fillOpacity="0.46" stroke="none" />
        </g>
      )}

      {/* GENERAL MATH: Drafting compass */}
      {patternId === 'math-compass' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="566" cy="212" r="126" strokeOpacity="0.18" strokeWidth="1.15" strokeDasharray="5 6" />
          <path d="M566 64 L484 292 M566 64 L648 292" stroke={accent} strokeOpacity="0.34" strokeWidth="1.5" />
          <circle cx="566" cy="54" r="10" strokeOpacity="0.3" strokeWidth="1.25" />
          <line x1="566" y1="28" x2="566" y2="44" strokeOpacity="0.28" strokeWidth="1.3" />
          <path d="M510 218 A 144 144 0 0 0 622 218" strokeOpacity="0.24" strokeWidth="1.2" />
          <line x1="530" y1="176" x2="602" y2="176" strokeOpacity="0.2" strokeWidth="1.1" />
        </g>
      )}

      {/* HIGHER MATH: Coordinate plane & 3D graph curves (Default subject motif) */}
      {patternId === 'math-graph-surface' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M402 266 L502 214 L670 214" strokeOpacity="0.16" strokeWidth="1.1" strokeDasharray="4 5" />
          <line x1="502" y1="48" x2="502" y2="214" strokeOpacity="0.16" strokeWidth="1.1" strokeDasharray="4 5" />
          <path d="M404 242 C 454 202, 506 258, 558 206 C 602 162, 638 204, 676 184" strokeOpacity="0.2" strokeWidth="1.15" />
          <path d="M418 208 C 468 164, 518 214, 568 152 C 610 100, 646 158, 680 142" stroke={accent} strokeOpacity="0.28" strokeWidth="1.3" />
          <path d="M432 174 C 484 116, 532 166, 580 100 C 620 48, 654 118, 684 102" stroke={accent} strokeOpacity="0.36" strokeWidth="1.45" />
          <line x1="432" y1="174" x2="404" y2="242" strokeOpacity="0.14" strokeWidth="1" />
          <line x1="508" y1="138" x2="480" y2="226" strokeOpacity="0.14" strokeWidth="1" />
          <line x1="580" y1="100" x2="554" y2="206" stroke={accent} strokeOpacity="0.2" strokeWidth="1.1" />
          <circle cx="580" cy="100" r="3" fill={accent} fillOpacity="0.48" stroke="none" />
        </g>
      )}

      {/* MATH: Calculus & smooth graph curves */}
      {(patternId === 'math-calculus' || patternId === 'parabola-grid') && (
        <g stroke={color} strokeLinecap="round">
          <path d="M424 44 V320 M476 44 V320 M528 44 V320 M580 44 V320 M632 44 V320" strokeOpacity="0.08" strokeWidth="1" />
          <path d="M402 96 H660 M402 148 H660 M402 200 H660 M402 252 H660" strokeOpacity="0.08" strokeWidth="1" />
          <line x1="402" y1="274" x2="660" y2="274" strokeOpacity="0.22" strokeWidth="1.2" />
          <line x1="538" y1="40" x2="538" y2="322" strokeOpacity="0.22" strokeWidth="1.2" />
          <path d="M412 302 Q 538 22 664 294" stroke={accent} strokeOpacity="0.36" strokeWidth="1.6" />
          <line x1="432" y1="214" x2="652" y2="106" strokeOpacity="0.24" strokeWidth="1.2" />
          <circle cx="538" cy="164" r="3.2" fill={accent} fillOpacity="0.48" stroke="none" />
        </g>
      )}

      {/* MATH: Trigonometry unit circle */}
      {patternId === 'math-trig' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="556" cy="186" r="126" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="4 6" />
          <circle cx="556" cy="186" r="98" strokeOpacity="0.26" strokeWidth="1.3" />
          <line x1="422" y1="186" x2="670" y2="186" strokeOpacity="0.2" strokeWidth="1.1" />
          <line x1="556" y1="54" x2="556" y2="318" strokeOpacity="0.2" strokeWidth="1.1" />
          <polygon points="556,186 632,186 632,122" fill={accent} fillOpacity="0.05" stroke={accent} strokeOpacity="0.34" strokeWidth="1.4" />
          <path d="M594 186 A 38 38 0 0 0 584 162" strokeOpacity="0.3" strokeWidth="1.2" />
          <path d="M622 186 V176 H632" strokeOpacity="0.24" strokeWidth="1.1" />
        </g>
      )}

      {/* MATH: Conics / circle / straight line */}
      {patternId === 'math-conic' && (
        <g stroke={color}>
          <line x1="414" y1="188" x2="670" y2="188" strokeOpacity="0.18" strokeWidth="1.1" />
          <line x1="556" y1="44" x2="556" y2="332" strokeOpacity="0.18" strokeWidth="1.1" />
          <circle cx="556" cy="188" r="96" strokeOpacity="0.26" strokeWidth="1.3" fill={accent} fillOpacity="0.03" />
          <ellipse cx="556" cy="188" rx="134" ry="58" transform="rotate(-24 556 188)" stroke={accent} strokeOpacity="0.28" strokeWidth="1.25" strokeDasharray="5 5" />
          <line x1="442" y1="292" x2="664" y2="86" stroke={accent} strokeOpacity="0.3" strokeWidth="1.35" />
        </g>
      )}

      {/* MATH: Matrix */}
      {patternId === 'math-matrix' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M482 76 H452 V292 H482" strokeOpacity="0.32" strokeWidth="1.5" />
          <path d="M642 76 H672 V292 H642" strokeOpacity="0.32" strokeWidth="1.5" />
          <rect x="488" y="102" width="40" height="40" rx="6" stroke={accent} strokeOpacity="0.32" fill={accent} fillOpacity="0.05" strokeWidth="1.25" />
          <rect x="542" y="102" width="40" height="40" rx="6" strokeOpacity="0.16" strokeWidth="1.1" />
          <rect x="596" y="102" width="40" height="40" rx="6" strokeOpacity="0.16" strokeWidth="1.1" />
          <rect x="488" y="164" width="40" height="40" rx="6" strokeOpacity="0.16" strokeWidth="1.1" />
          <rect x="542" y="164" width="40" height="40" rx="6" stroke={accent} strokeOpacity="0.32" fill={accent} fillOpacity="0.05" strokeWidth="1.25" />
          <rect x="596" y="164" width="40" height="40" rx="6" strokeOpacity="0.16" strokeWidth="1.1" />
          <rect x="488" y="226" width="40" height="40" rx="6" strokeOpacity="0.16" strokeWidth="1.1" />
          <rect x="542" y="226" width="40" height="40" rx="6" strokeOpacity="0.16" strokeWidth="1.1" />
          <rect x="596" y="226" width="40" height="40" rx="6" stroke={accent} strokeOpacity="0.32" fill={accent} fillOpacity="0.05" strokeWidth="1.25" />
        </g>
      )}

      {/* MATH: Statistics & normal curve */}
      {patternId === 'math-stats' && (
        <g stroke={color} strokeLinecap="round">
          <line x1="422" y1="286" x2="664" y2="286" strokeOpacity="0.22" strokeWidth="1.15" />
          <rect x="448" y="220" width="28" height="66" rx="4" strokeOpacity="0.2" strokeWidth="1.15" />
          <rect x="488" y="164" width="28" height="122" rx="4" strokeOpacity="0.26" strokeWidth="1.2" fill={accent} fillOpacity="0.04" />
          <rect x="528" y="114" width="28" height="172" rx="4" stroke={accent} strokeOpacity="0.32" strokeWidth="1.25" fill={accent} fillOpacity="0.05" />
          <rect x="568" y="164" width="28" height="122" rx="4" strokeOpacity="0.26" strokeWidth="1.2" fill={accent} fillOpacity="0.04" />
          <rect x="608" y="220" width="28" height="66" rx="4" strokeOpacity="0.2" strokeWidth="1.15" />
          <path d="M430 264 C 484 260, 508 86, 542 86 C 576 86, 600 260, 654 264" stroke={accent} strokeOpacity="0.34" strokeWidth="1.45" />
        </g>
      )}

      {/* ICT: Circuit traces (Default subject motif) */}
      {(patternId === 'ict-circuit' || patternId === 'circuit') && (
        <g stroke={color} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M670 68 H558 L522 104 H442" strokeOpacity="0.22" />
          <path d="M670 132 H584 L548 168 H478 L448 198 H402" stroke={accent} strokeOpacity="0.32" />
          <path d="M670 228 H576 L536 268 H464" strokeOpacity="0.2" />
          <path d="M670 292 H524 L494 322 H436" strokeOpacity="0.14" />
          <rect x="556" y="176" width="60" height="60" rx="8" strokeOpacity="0.3" fill={accent} fillOpacity="0.04" />
          <rect x="572" y="192" width="28" height="28" rx="4" stroke={accent} strokeOpacity="0.34" />
          <path d="M570 164 V176 M586 164 V176 M602 164 V176 M570 236 V248 M586 236 V248 M602 236 V248" strokeOpacity="0.26" />
          <circle cx="442" cy="104" r="3" fill={color} fillOpacity="0.4" stroke="none" />
          <circle cx="402" cy="198" r="3" fill={accent} fillOpacity="0.46" stroke="none" />
        </g>
      )}

      {/* ICT: Pixel matrix */}
      {patternId === 'ict-pixels' && (
        <g stroke={color} strokeWidth="1.15">
          <rect x="466" y="76" width="38" height="38" rx="4" strokeOpacity="0.14" />
          <rect x="514" y="76" width="38" height="38" rx="4" strokeOpacity="0.24" fill={accent} fillOpacity="0.05" />
          <rect x="562" y="76" width="38" height="38" rx="4" stroke={accent} strokeOpacity="0.32" />
          <rect x="610" y="76" width="38" height="38" rx="4" strokeOpacity="0.16" />
          <rect x="466" y="124" width="38" height="38" rx="4" strokeOpacity="0.22" />
          <rect x="514" y="124" width="38" height="38" rx="4" stroke={accent} strokeOpacity="0.34" fill={accent} fillOpacity="0.06" />
          <rect x="562" y="124" width="38" height="38" rx="4" strokeOpacity="0.2" />
          <rect x="610" y="124" width="38" height="38" rx="4" stroke={accent} strokeOpacity="0.3" fill={accent} fillOpacity="0.04" />
          <rect x="514" y="172" width="38" height="38" rx="4" strokeOpacity="0.18" />
          <rect x="562" y="172" width="38" height="38" rx="4" stroke={accent} strokeOpacity="0.34" fill={accent} fillOpacity="0.06" />
          <rect x="610" y="172" width="38" height="38" rx="4" strokeOpacity="0.22" />
          <rect x="562" y="220" width="38" height="38" rx="4" strokeOpacity="0.18" />
          <rect x="610" y="220" width="38" height="38" rx="4" stroke={accent} strokeOpacity="0.28" />
        </g>
      )}

      {/* ICT: Binary & logic gate */}
      {patternId === 'ict-binary' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <line x1="418" y1="146" x2="482" y2="146" strokeOpacity="0.22" strokeWidth="1.35" />
          <line x1="418" y1="206" x2="482" y2="206" stroke={accent} strokeOpacity="0.3" strokeWidth="1.35" />
          <path d="M482 120 H540 A 56 56 0 0 1 540 232 H482 Z" stroke={accent} strokeOpacity="0.34" strokeWidth="1.5" fill={accent} fillOpacity="0.04" />
          <line x1="596" y1="176" x2="664" y2="176" stroke={accent} strokeOpacity="0.32" strokeWidth="1.45" />
          <path d="M432 288 H468 V256 H506 V288 H544 V256 H582 V288 H628" strokeOpacity="0.24" strokeWidth="1.25" />
        </g>
      )}

      {/* ICT: Network topology */}
      {patternId === 'ict-network' && (
        <g stroke={color}>
          <line x1="564" y1="184" x2="462" y2="108" stroke={accent} strokeOpacity="0.28" strokeWidth="1.3" />
          <line x1="564" y1="184" x2="660" y2="112" strokeOpacity="0.2" strokeWidth="1.2" />
          <line x1="564" y1="184" x2="472" y2="268" strokeOpacity="0.22" strokeWidth="1.2" />
          <line x1="564" y1="184" x2="656" y2="264" stroke={accent} strokeOpacity="0.28" strokeWidth="1.3" />
          <line x1="462" y1="108" x2="660" y2="112" strokeOpacity="0.14" strokeWidth="1" strokeDasharray="4 5" />
          <line x1="472" y1="268" x2="656" y2="264" strokeOpacity="0.14" strokeWidth="1" strokeDasharray="4 5" />
          <circle cx="564" cy="184" r="24" fill={accent} fillOpacity="0.05" stroke={accent} strokeOpacity="0.34" strokeWidth="1.35" />
          <circle cx="462" cy="108" r="12" strokeOpacity="0.28" strokeWidth="1.2" />
          <circle cx="660" cy="112" r="12" strokeOpacity="0.24" strokeWidth="1.2" />
          <circle cx="472" cy="268" r="11" strokeOpacity="0.24" strokeWidth="1.2" />
          <circle cx="656" cy="264" r="12" strokeOpacity="0.28" strokeWidth="1.2" />
        </g>
      )}

      {/* ICT: Code brackets */}
      {patternId === 'ict-code' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <rect x="448" y="80" width="218" height="200" rx="14" strokeOpacity="0.22" strokeWidth="1.3" fill={accent} fillOpacity="0.03" />
          <line x1="448" y1="114" x2="666" y2="114" strokeOpacity="0.16" strokeWidth="1.1" />
          <path d="M518 156 L490 184 L518 212" stroke={accent} strokeOpacity="0.36" strokeWidth="1.6" />
          <path d="M590 156 L618 184 L590 212" stroke={accent} strokeOpacity="0.36" strokeWidth="1.6" />
          <line x1="566" y1="146" x2="542" y2="222" strokeOpacity="0.32" strokeWidth="1.4" />
          <line x1="482" y1="246" x2="584" y2="246" strokeOpacity="0.18" strokeWidth="1.25" />
        </g>
      )}

      {/* BANGLA 1ST PAPER: Book & manuscript lines (Burgundy) */}
      {(patternId === 'bangla-folio' || patternId === 'folio-arches') && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M446 96 Q 502 78 552 104 Q 602 78 662 96 V282 Q 602 264 552 290 Q 502 264 446 282 Z" stroke={accent} strokeOpacity="0.32" strokeWidth="1.4" fill={accent} fillOpacity="0.04" />
          <line x1="552" y1="104" x2="552" y2="290" strokeOpacity="0.28" strokeWidth="1.25" />
          <path d="M468 134 H532 M468 158 H524 M468 182 H534 M468 206 H518 M468 230 H528" strokeOpacity="0.2" strokeWidth="1.15" />
          <path d="M572 134 H638 M572 158 H628 M572 182 H640 M572 206 H622 M572 230 H634" strokeOpacity="0.18" strokeWidth="1.15" />
        </g>
      )}

      {/* BANGLA 2ND PAPER: Pen nib & grammar marks (Muted terracotta) */}
      {patternId === 'bangla-grammar' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M628 56 L504 180 L476 280 L576 252 L700 128 Z" stroke={accent} strokeOpacity="0.34" strokeWidth="1.45" fill={accent} fillOpacity="0.04" />
          <line x1="476" y1="280" x2="562" y2="194" strokeOpacity="0.28" strokeWidth="1.25" />
          <circle cx="568" cy="188" r="8" strokeOpacity="0.32" strokeWidth="1.2" />
          <path d="M430 302 H652" strokeOpacity="0.16" strokeWidth="1.1" strokeDasharray="4 6" />
          <path d="M448 118 H514 M448 142 H496" strokeOpacity="0.18" strokeWidth="1.15" />
        </g>
      )}

      {/* ENGLISH 1ST PAPER: Open book & page outlines (Sapphire blue) */}
      {(patternId === 'english-quill' || patternId === 'diagonal-blades') && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <path d="M428 242 C 470 110, 560 72, 668 62 C 668 188, 636 270, 486 300 Z" stroke={accent} strokeOpacity="0.3" strokeWidth="1.4" fill={accent} fillOpacity="0.04" />
          <path d="M446 258 C 490 144, 570 108, 668 98" strokeOpacity="0.18" strokeWidth="1.15" />
          <path d="M466 274 C 512 178, 584 142, 668 134" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="4 6" />
          <line x1="486" y1="300" x2="668" y2="62" strokeOpacity="0.18" strokeWidth="1.1" />
        </g>
      )}

      {/* ENGLISH 2ND PAPER: Typography & punctuation (Slate teal) */}
      {patternId === 'english-grammar' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          {/* Oversized clean typographic braces & ruled syntax bars */}
          <path d="M482 74 H454 V290 H482 M632 74 H660 V290 H632" stroke={accent} strokeOpacity="0.32" strokeWidth="1.45" />
          <line x1="498" y1="126" x2="616" y2="126" strokeOpacity="0.24" strokeWidth="1.35" />
          <line x1="498" y1="168" x2="588" y2="168" stroke={accent} strokeOpacity="0.3" strokeWidth="1.35" />
          <line x1="498" y1="210" x2="616" y2="210" strokeOpacity="0.2" strokeWidth="1.35" />
          <circle cx="604" cy="248" r="5" stroke={accent} strokeOpacity="0.34" strokeWidth="1.25" />
          <path d="M622 246 C 624 256, 618 264, 612 268" stroke={accent} strokeOpacity="0.34" strokeWidth="1.25" />
        </g>
      )}

      {/* BANGLADESH & GLOBAL STUDIES: Globe & map contours (Antique gold) */}
      {patternId === 'bgs-globe' && (
        <g stroke={color}>
          <circle cx="578" cy="184" r="144" stroke={accent} strokeOpacity="0.3" strokeWidth="1.4" fill={accent} fillOpacity="0.03" />
          <ellipse cx="578" cy="184" rx="74" ry="144" strokeOpacity="0.22" strokeWidth="1.15" />
          <ellipse cx="578" cy="184" rx="144" ry="54" strokeOpacity="0.2" strokeWidth="1.15" />
          <line x1="434" y1="184" x2="722" y2="184" strokeOpacity="0.16" strokeWidth="1.1" />
          <line x1="578" y1="40" x2="578" y2="328" strokeOpacity="0.16" strokeWidth="1.1" />
          <path d="M472 132 Q 524 148 548 120 Q 596 106 626 144 Q 656 164 646 218" stroke={accent} strokeOpacity="0.24" strokeWidth="1.2" strokeDasharray="4 5" />
        </g>
      )}

      {/* GEOGRAPHY: Topographic contours (Olive green) */}
      {patternId === 'geo-topo' && (
        <g stroke={color} strokeLinecap="round">
          <path d="M412 318 C 444 210, 502 150, 578 136 C 632 126, 668 96, 686 58" strokeOpacity="0.16" strokeWidth="1.15" />
          <path d="M446 332 C 474 234, 524 176, 594 162 C 642 152, 672 126, 692 92" stroke={accent} strokeOpacity="0.24" strokeWidth="1.25" />
          <path d="M484 340 C 508 258, 548 206, 608 192 C 648 184, 676 162, 694 134" stroke={accent} strokeOpacity="0.32" strokeWidth="1.35" />
          <path d="M524 344 C 542 282, 574 236, 622 224 C 652 216, 678 198, 696 178" strokeOpacity="0.24" strokeWidth="1.2" />
          <ellipse cx="622" cy="284" rx="46" ry="26" transform="rotate(-22 622 284)" stroke={accent} strokeOpacity="0.26" strokeWidth="1.15" />
          <circle cx="622" cy="284" r="3" fill={accent} fillOpacity="0.4" stroke="none" />
        </g>
      )}

      {/* ACCOUNTING: Ledger grid & calculation lines (Jade green) */}
      {patternId === 'acc-ledger' && (
        <g stroke={color} strokeLinecap="round">
          <rect x="448" y="64" width="224" height="236" rx="10" stroke={accent} strokeOpacity="0.28" strokeWidth="1.35" fill={accent} fillOpacity="0.03" />
          <line x1="448" y1="108" x2="672" y2="108" strokeOpacity="0.24" strokeWidth="1.2" />
          <line x1="560" y1="64" x2="560" y2="300" strokeOpacity="0.22" strokeWidth="1.15" />
          <line x1="618" y1="108" x2="618" y2="300" strokeOpacity="0.16" strokeWidth="1.1" />
          <line x1="448" y1="154" x2="672" y2="154" strokeOpacity="0.16" strokeWidth="1.1" />
          <line x1="448" y1="200" x2="672" y2="200" strokeOpacity="0.16" strokeWidth="1.1" />
          <line x1="448" y1="246" x2="672" y2="246" strokeOpacity="0.16" strokeWidth="1.1" />
          <line x1="468" y1="274" x2="540" y2="274" stroke={accent} strokeOpacity="0.32" strokeWidth="1.3" />
          <line x1="576" y1="274" x2="652" y2="274" stroke={accent} strokeOpacity="0.32" strokeWidth="1.3" />
        </g>
      )}

      {/* BUSINESS ENTREPRENEURSHIP: Briefcase & subtle bar chart (Copper brown) */}
      {patternId === 'biz-briefcase' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <rect x="458" y="132" width="206" height="148" rx="14" stroke={accent} strokeOpacity="0.32" strokeWidth="1.4" fill={accent} fillOpacity="0.04" />
          <path d="M524 132 V108 Q 524 94 538 94 H584 Q 598 94 598 108 V132" strokeOpacity="0.28" strokeWidth="1.35" />
          <line x1="458" y1="194" x2="664" y2="194" strokeOpacity="0.18" strokeWidth="1.15" />
          <path d="M500 250 V222 M538 250 V206 M576 250 V184 M614 250 V162" stroke={accent} strokeOpacity="0.28" strokeWidth="1.6" />
        </g>
      )}

      {/* FINANCE & BANKING: Currency ring & financial graph (Deep plum) */}
      {(patternId === 'fin-graph' || patternId === 'commerce-chart' || patternId === 'diamond-mesh') && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="566" cy="186" r="118" strokeOpacity="0.16" strokeWidth="1.15" strokeDasharray="5 6" />
          <circle cx="566" cy="186" r="80" strokeOpacity="0.24" strokeWidth="1.25" fill={accent} fillOpacity="0.03" />
          <line x1="422" y1="278" x2="666" y2="278" strokeOpacity="0.2" strokeWidth="1.15" />
          <polyline points="434,242 496,204 544,222 612,138 666,102" stroke={accent} strokeOpacity="0.36" strokeWidth="1.55" />
          <circle cx="612" cy="138" r="3" fill={accent} fillOpacity="0.48" stroke="none" />
        </g>
      )}

      {/* RELIGION: Subtle geometric eight-point ornament (Royal blue) */}
      {patternId === 'islamic-star' && (
        <g stroke={color}>
          <rect x="486" y="100" width="164" height="164" rx="4" stroke={accent} strokeOpacity="0.28" strokeWidth="1.35" fill={accent} fillOpacity="0.03" />
          <rect x="486" y="100" width="164" height="164" rx="4" transform="rotate(45 568 182)" strokeOpacity="0.24" strokeWidth="1.3" />
          <circle cx="568" cy="182" r="46" stroke={accent} strokeOpacity="0.3" strokeWidth="1.2" />
          <circle cx="568" cy="182" r="134" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="4 6" />
        </g>
      )}

      {/* HUMANITIES: Classical columns */}
      {patternId === 'humanities-pillars' && (
        <g stroke={color} strokeLinecap="round" strokeLinejoin="round">
          <polygon points="444,126 566,64 688,126" strokeOpacity="0.28" strokeWidth="1.35" fill={accent} fillOpacity="0.03" />
          <line x1="436" y1="140" x2="696" y2="140" strokeOpacity="0.24" strokeWidth="1.25" />
          <line x1="436" y1="292" x2="696" y2="292" strokeOpacity="0.26" strokeWidth="1.3" />
          <rect x="472" y="148" width="26" height="140" strokeOpacity="0.2" strokeWidth="1.15" />
          <rect x="553" y="148" width="26" height="140" stroke={accent} strokeOpacity="0.28" strokeWidth="1.2" />
          <rect x="634" y="148" width="26" height="140" strokeOpacity="0.2" strokeWidth="1.15" />
        </g>
      )}

      {/* AGRICULTURE: Botanical crop stem */}
      {patternId === 'agri-botany' && (
        <g stroke={color} strokeLinecap="round">
          <line x1="568" y1="296" x2="568" y2="86" strokeOpacity="0.3" strokeWidth="1.35" />
          <path d="M568 206 C 488 196, 474 114, 548 102 C 568 138, 568 180, 568 206 Z" stroke={accent} strokeOpacity="0.32" strokeWidth="1.35" fill={accent} fillOpacity="0.04" />
          <path d="M568 180 C 648 170, 662 88, 588 76 C 568 112, 568 154, 568 180 Z" strokeOpacity="0.24" strokeWidth="1.25" />
          <path d="M402 316 Q 538 258 672 308" strokeOpacity="0.16" strokeWidth="1.1" />
        </g>
      )}

      {/* GENERAL SCIENCE: Minimal prism & orbit */}
      {patternId === 'science-prism' && (
        <g stroke={color}>
          <circle cx="566" cy="184" r="118" strokeOpacity="0.16" strokeWidth="1.1" strokeDasharray="4 6" />
          <polygon points="566,86 656,246 476,246" stroke={accent} strokeOpacity="0.3" strokeWidth="1.4" fill={accent} fillOpacity="0.04" />
          <ellipse cx="566" cy="184" rx="158" ry="52" transform="rotate(-24 566 184)" strokeOpacity="0.2" strokeWidth="1.15" />
        </g>
      )}

      {/* FEATURED FULL LECTURE: Restrained geometric rays */}
      {patternId === 'featured-rays' && (
        <g stroke={color}>
          <rect x="492" y="96" width="164" height="164" rx="14" transform="rotate(45 574 178)" stroke={accent} strokeOpacity="0.32" strokeWidth="1.4" fill={accent} fillOpacity="0.04" />
          <rect x="524" y="128" width="100" height="100" rx="10" transform="rotate(45 574 178)" strokeOpacity="0.26" strokeWidth="1.2" />
          <circle cx="574" cy="178" r="142" strokeOpacity="0.14" strokeWidth="1.1" strokeDasharray="5 7" />
        </g>
      )}
    </svg>
  );
});

/** Exact new Nexora N mark placed cleanly in the top-right corner of Subject, Chapter & Lecture cards */
const CornerBrandMark: React.FC<{ featured?: boolean }> = ({ featured = false }) => (
  <img
    src="/nexora-mark-dark.png"
    alt=""
    aria-hidden="true"
    draggable={false}
    className={`w-5 h-5 sm:w-[22px] sm:h-[22px] object-contain shrink-0 select-none drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)] ${
      featured ? 'opacity-95' : 'opacity-85'
    }`}
  />
);

const LearnGraphicBannerInner: React.FC<LearnGraphicBannerProps> = React.memo(
  ({
    id,
    kind,
    title,
    kicker,
    subtitle,
    subjectHint,
    isFullLecture = false,
    isCompleted = false,
    isLive = false,
    progressPercent = 0,
    aspectClassName,
    index,
  }) => {
    const safeTitle = String(title || '').trim();

    const spec = useMemo(() => {
      try {
        return getOrGenerateLearnBanner({
          id,
          kind,
          title: safeTitle,
          subjectHint,
          isFullLecture,
          index,
        });
      } catch {
        return FALLBACK_BANNER_SPEC;
      }
    }, [id, kind, safeTitle, subjectHint, isFullLecture, index]);

    const { palette, patternId, titleScale, isFeatured, domainKey } = spec;
    const clampedProgress = Math.max(0, Math.min(100, Math.round(progressPercent || 0)));
    const DomainIcon = isFeatured ? Award : DOMAIN_ICON_MAP[domainKey] || BookOpen;

    const isTallAspect = kind === 'subject' || isFeatured;
    const resolvedAspect =
      aspectClassName || (isTallAspect ? 'aspect-[80/43]' : 'aspect-[80/41]');
    const resolvedInlineAspectRatio = aspectClassName
      ? undefined
      : isTallAspect
      ? '80 / 43'
      : '80 / 41';

    const backgroundImage = useMemo(() => {
      try {
        return buildBannerBackgroundStyle(palette);
      } catch {
        return 'linear-gradient(132deg, #071535 0%, #0F327A 55%, #1D5CD1 100%)';
      }
    }, [palette]);

    return (
      <div
        className={`relative w-full shrink-0 overflow-hidden select-none ring-1 ring-inset ring-black/10 dark:ring-white/10 ${resolvedAspect}`}
        style={{
          aspectRatio: resolvedInlineAspectRatio,
          backgroundColor: palette.stopStart,
          backgroundImage,
          backgroundRepeat: 'no-repeat',
          backgroundSize: '100% 100%',
        }}
      >
        {/* Subject & Chapter-Topic Minimal Right-Cropped Line Art */}
        <BannerGeometricArt
          patternId={patternId}
          color={palette.patternColor}
          accent={palette.accentColor}
        />

        {/* Refined directional scrim keeping Bengali & English titles sharp while letting rich colors shine */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'linear-gradient(96deg, rgba(4,7,14,0.34) 0%, rgba(4,7,14,0.12) 48%, rgba(4,7,14,0.0) 100%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/22 to-transparent"
        />

        {/* Top Inner Hairline Highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px"
          style={{ backgroundColor: palette.borderTint }}
        />

        {/* Top Row: Subject-Matched Domain Icon + Kicker on Left, Exact New N Mark on Top-Right */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 px-4 pt-3.5 sm:px-6 sm:pt-4">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-6 h-6 sm:w-6.5 sm:h-6.5 rounded-lg flex items-center justify-center shrink-0 border ${
                isFeatured
                  ? 'bg-amber-400/15 border-amber-300/35 text-amber-300'
                  : 'bg-white/10 border-white/15 text-white/95'
              }`}
            >
              <DomainIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </span>
            {kicker && (
              <span
                className="text-[11px] sm:text-xs font-semibold tracking-[0.015em] truncate"
                style={{ color: palette.kickerColor }}
              >
                {kicker}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isLive && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold tracking-wide shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                <span>LIVE</span>
              </span>
            )}
            <CornerBrandMark featured={isFeatured} />
          </div>
        </div>

        {/* Left-Editorial Headline Zone — Leaves Right Artwork Showcase Open & Crisp */}
        <div className="relative z-10 flex h-full w-full flex-col items-start justify-center text-left pl-5 sm:pl-6 pr-16 sm:pr-28 pt-11 pb-5 sm:pt-12 sm:pb-6">
          <div
            aria-hidden="true"
            className={`mb-2 h-[3px] rounded-full ${isFeatured ? 'w-11' : 'w-8'}`}
            style={{ backgroundColor: palette.accentColor }}
          />

          <div
            className={`w-full max-w-[94%] py-0.5 font-bold text-white tracking-[0.005em] [text-wrap:balance] break-words line-clamp-3 drop-shadow-[0_2px_10px_rgba(0,0,0,0.55)] ${TITLE_SIZE_CLASSES[titleScale]}`}
          >
            {safeTitle}
          </div>

          {subtitle && (
            <p className="mt-1.5 text-xs sm:text-[13px] font-medium text-white/80 truncate max-w-[90%]">
              {subtitle}
            </p>
          )}
        </div>

        {/* Bottom-Right Functional Media Affordance for Lectures */}
        {kind === 'lecture' && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute right-3.5 bottom-3.5 sm:right-5 sm:bottom-4 z-10 w-9 h-9 sm:w-11 sm:h-11 rounded-full flex items-center justify-center shadow-lg transition-transform duration-200 [@media(hover:hover)]:group-hover:scale-105 ${
              isLive
                ? 'bg-red-600 text-white'
                : isFeatured
                ? 'bg-amber-400 text-slate-950'
                : isCompleted
                ? 'bg-emerald-500 text-white'
                : 'bg-white/95 text-slate-950'
            }`}
          >
            {isCompleted && !isLive ? (
              <Check className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[2.8]" />
            ) : (
              <Play className="w-3.5 h-3.5 sm:w-4.5 sm:h-4.5 fill-current ml-0.5" />
            )}
          </div>
        )}

        {/* Slim Bottom Accent / Progress Line */}
        {clampedProgress > 0 ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[3px] bg-black/35"
          >
            <div
              className="h-full transition-[width] duration-300"
              style={{
                width: `${clampedProgress}%`,
                backgroundColor:
                  clampedProgress === 100
                    ? '#4ADE80'
                    : isFeatured
                    ? '#FBBF24'
                    : palette.accentColor,
              }}
            />
          </div>
        ) : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[2px] opacity-75"
            style={{ background: `linear-gradient(90deg, ${palette.accentColor}, transparent 75%)` }}
          />
        )}
      </div>
    );
  }
);

interface BannerBoundaryState {
  hasError: boolean;
}

interface BannerBoundaryProps {
  title: string;
  kicker?: string;
  isFullLecture?: boolean;
  children: React.ReactNode;
}

class LearnBannerErrorBoundary extends React.Component<
  BannerBoundaryProps,
  BannerBoundaryState
> {
  declare props: Readonly<BannerBoundaryProps>;
  declare state: Readonly<BannerBoundaryState>;

  constructor(props: BannerBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): BannerBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className={`relative aspect-[80/43] w-full shrink-0 flex flex-col items-start justify-center text-left px-6 py-8 text-white ${
            this.props.isFullLecture
              ? 'bg-gradient-to-br from-[#0B101D] via-[#1C160C] to-[#3B2809]'
              : 'bg-gradient-to-br from-[#071535] via-[#0F327A] to-[#1D5CD1]'
          }`}
          style={{ aspectRatio: '80 / 43' }}
        >
          {this.props.kicker && (
            <span className="pointer-events-none absolute left-5 top-3.5 text-xs font-semibold text-white/80 truncate max-w-[75%]">
              {this.props.kicker}
            </span>
          )}
          <img
            src="/nexora-mark-dark.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute right-5 top-3.5 w-5 h-5 object-contain opacity-85"
          />
          <div className="w-full py-0.5 text-xl sm:text-3xl font-bold leading-snug [text-wrap:balance] line-clamp-3">
            {this.props.title}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const LearnGraphicBanner: React.FC<LearnGraphicBannerProps> = (props) => (
  <LearnBannerErrorBoundary
    title={props.title}
    kicker={props.kicker}
    isFullLecture={props.isFullLecture}
  >
    <LearnGraphicBannerInner {...props} />
  </LearnBannerErrorBoundary>
);
