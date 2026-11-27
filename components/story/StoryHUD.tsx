'use client';

import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../LanguageProvider';
import { STORY_EVENT, STORY_SECTIONS } from './StoryWorld';

const N = STORY_SECTIONS.length;

/**
 * Chapter navigation for the 3D story: a vertical progress rail with one
 * node per station (desktop) and a "chapter card" in the bottom-left.
 * Driven by the camera progress broadcast from StoryWorld.
 */
export default function StoryHUD() {
  const { t, locale } = useLanguage();
  const [active, setActive] = useState(0);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const heroScrimRef = useRef<HTMLDivElement | null>(null);
  const contentScrimRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onProgress = (e: Event) => {
      const p = (e as CustomEvent<number>).detail;
      setActive(Math.round(p));
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleY(${p / (N - 1)})`;
      }
      // Cross-fade the readability scrims: left-weighted on the hero (text on
      // the left, 3D core on the right), centred column for every other section.
      const k = Math.min(Math.max(p, 0), 1);
      if (heroScrimRef.current) heroScrimRef.current.style.opacity = String(1 - k);
      if (contentScrimRef.current) contentScrimRef.current.style.opacity = String(k);
    };
    window.addEventListener(STORY_EVENT, onProgress);
    return () => window.removeEventListener(STORY_EVENT, onProgress);
  }, []);

  const chapters = STORY_SECTIONS.map((id) => {
    const eyebrow =
      id === 'top'
        ? locale === 'vi'
          ? '00 — Mở đầu'
          : '00 — Intro'
        : t.ui.sections[id].eyebrow;
    const [num, ...rest] = eyebrow.split('—');
    return { id, num: num.trim(), name: rest.join('—').trim() };
  });
  const current = chapters[active];
  const total = String(N - 1).padStart(2, '0');

  return (
    <>
      {/* Readability scrims: sit between the 3D canvas (-z-10) and the content. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-[5]">
        <div ref={heroScrimRef} className="story-scrim-hero absolute inset-0" />
        <div
          ref={contentScrimRef}
          className="story-scrim-content absolute inset-0"
          style={{ opacity: 0 }}
        />
      </div>

      {/* Vertical chapter rail */}
      <nav
        aria-label="Chapters"
        className="fixed right-5 top-1/2 z-40 hidden -translate-y-1/2 lg:block"
      >
        <div className="relative flex flex-col items-end gap-6 py-1">
          <div className="absolute right-[5px] top-2 bottom-2 w-px bg-border" />
          <div
            ref={fillRef}
            className="absolute right-[5px] top-2 bottom-2 w-px origin-top bg-gradient-to-b from-accent to-cyan transition-transform duration-150"
            style={{ transform: 'scaleY(0)' }}
          />
          {chapters.map((c, i) => {
            const isActive = i === active;
            return (
              <a
                key={c.id}
                href={`#${c.id}`}
                aria-current={isActive ? 'step' : undefined}
                className="group relative flex items-center gap-3"
              >
                <span
                  className={`whitespace-nowrap font-mono text-[11px] tracking-widest transition-all duration-300 ${
                    isActive
                      ? 'translate-x-0 text-ink opacity-100'
                      : 'translate-x-2 text-subtle opacity-0 group-hover:translate-x-0 group-hover:opacity-100'
                  }`}
                >
                  {c.num} · {c.name}
                </span>
                <span
                  className={`relative block h-[11px] w-[11px] rounded-full border transition-all duration-300 ${
                    isActive
                      ? 'scale-125 border-cyan bg-cyan shadow-[0_0_14px_rgb(var(--c-cyan))]'
                      : i < active
                        ? 'border-accent bg-accent'
                        : 'border-border bg-bg group-hover:border-accent'
                  }`}
                />
              </a>
            );
          })}
        </div>
      </nav>

      {/* Chapter card */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed bottom-6 left-6 z-40 hidden font-mono transition-opacity duration-500 md:block ${
          active === 0 ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <div key={active} className="animate-fade-up">
          <div className="flex items-baseline gap-2">
            <span className="gradient-text text-3xl font-extrabold">{current.num}</span>
            <span className="text-xs text-subtle">/ {total}</span>
          </div>
          <p className="mt-1 text-[11px] uppercase tracking-[0.3em] text-muted">
            {current.name}
          </p>
        </div>
      </div>
    </>
  );
}
