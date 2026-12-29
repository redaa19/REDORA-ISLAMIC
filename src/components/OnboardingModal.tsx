import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import {
  Sparkles,
  CheckSquare,
  Compass,
  Bell,
  HardDrive,
  ChevronRight,
  ChevronLeft,
  X,
} from 'lucide-react';
import type { Locale } from '../lib/i18n';
import type { ExtendedRoute } from './Dock';

interface OnboardingModalProps {
  open: boolean;
  locale: Locale;
  onClose: (dontShowAgain: boolean) => void;
  onNavigate: (route: ExtendedRoute) => void;
}

const STEPS = [
  { key: 'welcome', icon: Sparkles, route: 'desktop' as ExtendedRoute },
  { key: 'productivity', icon: CheckSquare, route: 'tasks' as ExtendedRoute },
  { key: 'islamic', icon: Compass, route: 'islamic' as ExtendedRoute },
  { key: 'notifications', icon: Bell, route: 'settings' as ExtendedRoute },
  { key: 'sync', icon: HardDrive, route: 'settings' as ExtendedRoute },
];

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  open,
  locale,
  onClose,
  onNavigate,
}) => {
  const { t } = useTranslation();
  const [stepIndex, setStepIndex] = useState(0);
  const isAr = locale === 'ar';
  const step = STEPS[stepIndex];
  const Icon = step.icon;
  const isLast = stepIndex === STEPS.length - 1;

  const NextIcon = isAr ? ChevronLeft : ChevronRight;
  const PrevIcon = isAr ? ChevronRight : ChevronLeft;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="redora-onboarding-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="glass-elevated relative w-full max-w-lg rounded-[30px] p-6 sm:p-7"
          >
            <button
              type="button"
              onClick={() => onClose(true)}
              aria-label={t('onboarding.skip')}
              className="absolute top-4 end-4 rounded-full p-2 text-slate-500 hover:bg-black/10 dark:text-slate-300 dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-1.5">
              {STEPS.map((s, idx) => (
                <button
                  key={s.key}
                  type="button"
                  aria-label={`${idx + 1}`}
                  aria-current={idx === stepIndex ? 'step' : undefined}
                  onClick={() => setStepIndex(idx)}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === stepIndex
                      ? 'w-8 bg-emerald-600'
                      : idx < stepIndex
                      ? 'w-4 bg-emerald-600/45'
                      : 'w-4 bg-black/15 dark:bg-white/20'
                  }`}
                />
              ))}
            </div>

            <div className="mt-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-600/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
              <Icon className="h-7 w-7" />
            </div>

            <h2
              id="redora-onboarding-title"
              className="mt-4 font-display text-2xl font-semibold text-slate-900 dark:text-white"
            >
              {t(`onboarding.steps.${step.key}.title`)}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {t(`onboarding.steps.${step.key}.body`)}
            </p>

            <div className="mt-4 rounded-2xl bg-black/[0.04] p-3.5 text-xs leading-relaxed text-slate-700 dark:bg-white/[0.06] dark:text-slate-200">
              {t(`onboarding.steps.${step.key}.tip`)}
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {stepIndex > 0 ? (
                  <button
                    type="button"
                    onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                    className="flex items-center gap-1 rounded-xl bg-black/[0.06] px-3.5 py-2 text-xs font-medium hover:bg-black/10 dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
                  >
                    <PrevIcon className="h-3.5 w-3.5" />
                    {t('onboarding.back')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onClose(true)}
                    className="rounded-xl px-3 py-2 text-xs font-medium text-slate-500 hover:underline dark:text-slate-400"
                  >
                    {t('onboarding.skip')}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onNavigate(step.route);
                    onClose(true);
                  }}
                  className="rounded-xl bg-black/[0.06] px-3.5 py-2 text-xs font-medium hover:bg-black/10 dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
                >
                  {t('onboarding.openSection')}
                </button>
                {isLast ? (
                  <button
                    type="button"
                    onClick={() => onClose(true)}
                    className="accent-btn rounded-xl px-5 py-2 text-xs font-semibold"
                  >
                    {t('onboarding.finish')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setStepIndex((i) => Math.min(STEPS.length - 1, i + 1))}
                    className="accent-btn flex items-center gap-1 rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    {t('onboarding.next')}
                    <NextIcon className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
