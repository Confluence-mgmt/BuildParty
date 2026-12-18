import { useEffect, useRef, useState } from "react";

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * UI-6: the landing hero's looping clip (three friends in one world, from the
 * T-26 world e2e), muted, with a poster frame. Under reduced motion it shows
 * the poster only and never plays.
 */
export function HeroClip({ src = "/landing/hero-world.mp4", poster = "/landing/hero-world-poster.jpg" }: { src?: string; poster?: string }) {
  const [still, setStill] = useState(reduced);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const on = () => setStill(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  useEffect(() => {
    if (still) video.current?.pause?.();
  }, [still]);
  return (
    <div className="hero-clip" aria-hidden="true">
      {still ? (
        <img src={poster} alt="" data-testid="hero-poster" />
      ) : (
        <video ref={video} src={src} poster={poster} autoPlay muted loop playsInline preload="metadata" data-testid="hero-clip" />
      )}
    </div>
  );
}
