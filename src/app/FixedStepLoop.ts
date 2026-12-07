/**
 * Fixed-timestep simulation loop (Spec §11: deterministic simulation for replay and tests).
 * The simulation advances in constant steps; rendering happens once per animation frame.
 */
export class FixedStepLoop {
  private acc = 0;
  private last = -1;
  steps = 0;

  constructor(
    readonly dt: number,
    private readonly step: (dt: number, stepIndex: number) => void,
    private readonly maxStepsPerFrame = 8,
  ) {}

  /**
   * Feed wall-clock time (seconds); runs as many fixed steps as needed (`speed` times faster than
   * real time). Returns steps run.
   */
  advance(nowSec: number, speed = 1): number {
    if (this.last < 0) this.last = nowSec;
    this.acc += Math.min(0.25, nowSec - this.last) * speed;
    this.last = nowSec;
    let n = 0;
    while (this.acc >= this.dt && n < this.maxStepsPerFrame) {
      this.step(this.dt, this.steps++);
      this.acc -= this.dt;
      n++;
    }
    if (n === this.maxStepsPerFrame) this.acc = 0; // drop backlog instead of spiralling
    return n;
  }
}
