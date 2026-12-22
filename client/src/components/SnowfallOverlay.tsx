import { useEffect, useRef } from 'react';
import { computeWinterFlakeCount } from '@/utils/winterSnow';

interface Flake {
  x: number;
  y: number;
  radius: number;
  speed: number;
  drift: number;
  phase: number;
  depth: number;
}

/** A small, single-canvas winter layer. It never receives pointer input. */
export function SnowfallOverlay({ wallpaper, animate }: { wallpaper: boolean; animate: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!animate) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d', { alpha: true });
    if (!context) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    // Reuse a six-armed crystal for the closest flakes.
    const crystal = new Path2D();
    for (let i = 0; i < 6; i++) {
      const x = Math.cos(i * Math.PI / 3);
      const y = Math.sin(i * Math.PI / 3);
      crystal.moveTo(0, 0);
      crystal.lineTo(x * 8, y * 8);
      crystal.moveTo(x * 6 - y * 2, y * 6 + x * 2);
      crystal.lineTo(x * 4, y * 4);
      crystal.lineTo(x * 6 + y * 2, y * 6 - x * 2);
    }

    const random = (() => {
      let seed = 0x5eeda11;
      return () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0x100000000;
      };
    })();
    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let frame = 0;
    let lastPaint = 0;
    const interval = 1000 / 20;
    let nextPaint = 0;

    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      width = Math.max(1, bounds.width);
      height = Math.max(1, bounds.height);
      const scale = Math.min(window.devicePixelRatio || 1, 1, Math.sqrt(1_400_000 / (width * height)));
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      const count = computeWinterFlakeCount(width, height);
      flakes = Array.from({ length: count }, (_, index) => {
        const depth = index % 8 === 0 ? 3 : index % 3;
        return {
          x: random() * width,
          y: random() * height,
          radius: depth === 0 ? 2.1 + random() * 1.3 : depth === 1 ? 1.4 + random() * 0.9 : 0.9 + random() * 0.8,
          speed: (depth === 3 ? 30 : 24 - depth * 7) + random() * 12,
          drift: (random() - 0.5) * (depth === 3 ? 28 : 16),
          phase: random() * Math.PI * 2,
          depth,
        };
      });
    };
    const paint = (timestamp: number) => {
      if (document.hidden || reducedMotion.matches) return;
      frame = requestAnimationFrame(paint);
      if (timestamp < nextPaint) return;
      nextPaint = Math.max(nextPaint + interval, timestamp + interval * 0.5);
      const delta = Math.min(0.08, (timestamp - (lastPaint || timestamp)) / 1000);
      lastPaint = timestamp;
      context.clearRect(0, 0, width, height);
      const dark = document.documentElement.classList.contains('dark');
      context.fillStyle = dark ? '#f0f9ff' : '#f4fbff';
      context.lineCap = 'round';
      for (const flake of flakes) {
        flake.y += flake.speed * delta;
        flake.x += Math.sin(timestamp / 1700 + flake.phase) * flake.drift * delta;
        if (flake.y > height + 8) {
          flake.y = -8;
          flake.x = random() * width;
        }
        if (flake.x < -8) flake.x = width + 8;
        if (flake.x > width + 8) flake.x = -8;
        if (flake.depth === 3) {
          context.save();
          context.translate(flake.x, flake.y);
          context.rotate(flake.phase + timestamp / 5600);
          context.globalAlpha = dark ? 0.68 : 0.56;
          context.strokeStyle = dark ? '#d8f3ff' : '#e6f6ff';
          context.lineWidth = 1.45;
          context.stroke(crystal);
          context.restore();
          continue;
        }
        context.globalAlpha = (dark ? 0.82 : 0.68) - flake.depth * 0.14;
        context.beginPath();
        context.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
        context.fill();
        if (flake.depth === 0) {
          context.globalAlpha = dark ? 0.16 : 0.12;
          context.beginPath();
          context.arc(flake.x, flake.y, flake.radius * 1.55, 0, Math.PI * 2);
          context.fill();
        }
      }
    };
    const observer = new ResizeObserver(resize);
    const sync = () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      if (document.hidden || reducedMotion.matches) {
        context.clearRect(0, 0, width, height);
        return;
      }
      lastPaint = nextPaint = 0;
      observer.observe(canvas);
      frame = requestAnimationFrame(paint);
    };
    document.addEventListener('visibilitychange', sync);
    reducedMotion.addEventListener('change', sync);
    sync();
    return () => {
      document.removeEventListener('visibilitychange', sync);
      reducedMotion.removeEventListener('change', sync);
      cancelAnimationFrame(frame);
      observer.disconnect();
      context.clearRect(0, 0, width, height);
    };
  }, [animate]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`absolute inset-0 w-full h-full pointer-events-none z-0 ${wallpaper ? 'opacity-60' : 'winter-sky'}`}
    />
  );
}
