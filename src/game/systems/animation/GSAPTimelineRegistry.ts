import gsap from 'gsap';

/**
 * Centralized GSAP tween/timeline tracker so cinematic camera or UI transitions
 * are cleanly killed on engine shutdown, restart, or React HMR.
 */
export class GSAPTimelineRegistry {
  private readonly animations = new Set<gsap.core.Animation>();

  register<T extends gsap.core.Animation>(animation: T): T {
    this.animations.add(animation);
    return animation;
  }

  createTimeline(vars?: gsap.TimelineVars): gsap.core.Timeline {
    const tl = gsap.timeline(vars);
    this.animations.add(tl);
    return tl;
  }

  pauseAll(): void {
    for (const anim of this.animations) {
      anim.pause();
    }
  }

  resumeAll(): void {
    for (const anim of this.animations) {
      anim.resume();
    }
  }

  dispose(): void {
    for (const anim of this.animations) {
      anim.kill();
    }
    this.animations.clear();
  }
}
