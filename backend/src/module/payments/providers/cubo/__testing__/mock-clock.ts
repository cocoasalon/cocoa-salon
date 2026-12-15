export const CLOCK_PORT = Symbol('CLOCK_PORT');

export interface ClockPort {
  now(): Date;
}

export class SystemClock implements ClockPort {
  now(): Date {
    return new Date();
  }
}

export class MockClock implements ClockPort {
  private currentMs: number;

  constructor(initialIso = '2026-12-15T16:00:00.000Z') {
    this.currentMs = new Date(initialIso).getTime();
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  advanceByMs(ms: number): void {
    this.currentMs += ms;
  }

  setIso(iso: string): void {
    this.currentMs = new Date(iso).getTime();
  }
}
