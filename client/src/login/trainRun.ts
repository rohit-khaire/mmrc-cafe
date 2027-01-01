import { useEffect, useRef, useState } from 'react';

/** Where the train is at one moment of its run down the line. */
export interface Frame {
  /** Position of the train's nose along the line. */
  nose: number;
  /** 0 (standing) to 1 (full speed). */
  speed: number;
  /** Stops the train has reached on this run. */
  reached: number;
  waiting: boolean;
  /** Between two runs, with no train on the line. */
  resting: boolean;
}

export interface Route {
  stops: readonly number[];
  /** How far the nose stands past a stop, so the train is centred on it. */
  overshoot: number;
  /** Nose positions before the train comes into view and after it has left. */
  from: number;
  to: number;
}

// Milliseconds.
const RIDE = 1600;
const WAIT = 1100;
const LAST_WAIT = 3200;
const LEAVE = 1300;
const REST = 600;

export function frameAt(time: number, { stops, overshoot, from, to }: Route): Frame {
  const lap = stops.length * RIDE + (stops.length - 1) * WAIT + LAST_WAIT + LEAVE + REST;
  let t = time % lap;
  let at = from;
  for (const [i, stop] of stops.entries()) {
    const next = stop + overshoot;
    if (t < RIDE) {
      const p = t / RIDE;
      // Pulls away gently and brakes gently, like a real metro.
      const eased = p * p * p * (p * (p * 6 - 15) + 10);
      const speed = (30 * p * p * (1 - p) * (1 - p)) / 1.875;
      return { nose: at + (next - at) * eased, speed, reached: i, waiting: false, resting: false };
    }
    t -= RIDE;
    const wait = i === stops.length - 1 ? LAST_WAIT : WAIT;
    if (t < wait) return { nose: next, speed: 0, reached: i + 1, waiting: true, resting: false };
    t -= wait;
    at = next;
  }
  if (t < LEAVE) {
    const p = t / LEAVE;
    return { nose: at + (to - at) * p * p * p, speed: p * p, reached: stops.length, waiting: false, resting: false };
  }
  return { nose: from, speed: 0, reached: 0, waiting: false, resting: true };
}

type Stage = Pick<Frame, 'reached' | 'waiting' | 'resting'>;

/**
 * Runs the train continuously in a loop while `host` is on screen. `draw` is called on every
 * animation frame, and the component renders again only when the train reaches or leaves a stop.
 */
export function useTrainRun<T extends Element>(route: Route, draw: (frame: Frame) => void) {
  const host = useRef<T>(null);
  const paint = useRef(draw);
  const [stage, setStage] = useState<Stage>({ reached: 0, waiting: false, resting: false });

  useEffect(() => {
    paint.current = draw;
  });

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let request = 0;
    let previous: number | undefined;
    let elapsed = 0;
    let visible = false;
    let shown: Stage = { reached: 0, waiting: false, resting: false };

    const show = (frame: Frame) => {
      paint.current(frame);
      const { reached, waiting, resting } = frame;
      if (reached === shown.reached && waiting === shown.waiting && resting === shown.resting) return;
      shown = { reached, waiting, resting };
      setStage(shown);
    };
    const tick = (time: number) => {
      // A background tab stops getting frames. Do not let the train jump when the person comes back.
      elapsed += Math.min(Math.max(time - (previous ?? time), 0), 50);
      previous = time;
      show(frameAt(elapsed, route));
      request = requestAnimationFrame(tick);
    };
    const restart = () => {
      cancelAnimationFrame(request);
      previous = undefined;
      if (visible) request = requestAnimationFrame(tick);
    };

    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      restart();
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(request);
      observer.disconnect();
    };
  }, [route]);

  return { host, stage };
}
