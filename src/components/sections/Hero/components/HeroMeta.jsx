import { lazy, Suspense, useEffect, useState } from 'react';
import { motion } from 'framer-motion';

const DotLottieReact = lazy(() =>
  import('@lottiefiles/dotlottie-react').then((module) => ({
    default: module.DotLottieReact,
  }))
);

const NIGHT_START_HOUR = 22;
const NIGHT_END_HOUR = 5;

/** Night in the visitor's own local time. */
const isNightForVisitor = () => {
  const hour = new Date().getHours();
  return hour >= NIGHT_START_HOUR || hour < NIGHT_END_HOUR;
};

const SunIcon = () => (
  <svg
    className="hero__sunIcon"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="4.2" fill="currentColor" />
    <path
      d="M12 1.75v3M12 19.25v3M22.25 12h-3M4.75 12h-3M19.25 4.75l-2.12 2.12M6.87 17.13l-2.12 2.12M19.25 19.25l-2.12-2.12M6.87 6.87L4.75 4.75"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      fill="none"
    />
  </svg>
);

/** Decorative sun or sleeping moon, following the visitor's local day and night. */
const DaylightIcon = ({ isNight }) => {
  if (isNight) {
    return (
      <span className="hero__statusIcon hero__statusIcon--night" aria-hidden="true">
        <Suspense fallback={<span className="hero__sleepIcon" />}>
          <DotLottieReact
            src="/animations/sleep.lottie"
            loop
            autoplay
            className="hero__sleepIcon"
          />
        </Suspense>
      </span>
    );
  }

  return (
    <span className="hero__statusIcon hero__statusIcon--day" aria-hidden="true">
      <SunIcon />
    </span>
  );
};

export const HeroMeta = () => {
  // Resolved after mount (the visitor's clock is unknown at build time), so
  // prerendered markup matches the first client render.
  const [isNight, setIsNight] = useState(false);

  useEffect(() => {
    const updateStatus = () => {
      setIsNight(isNightForVisitor());
    };

    updateStatus();

    const intervalId = window.setInterval(updateStatus, 60 * 1000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  return (
    <motion.div
      className="hero__metaRow"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8, delay: 0.1 }}
    >
      <h1 className="hero__tagline">Web Design, Development &amp; SEO/AEO Agency</h1>

      <div className="hero__daylight">
        <DaylightIcon isNight={isNight} />
      </div>

      <motion.p
        className="hero__scroll"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.8, delay: 0.9 }}
      >
        Scroll to explore
      </motion.p>
    </motion.div>
  );
};