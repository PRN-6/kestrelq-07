export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export class SubsystemLogger {
  private readonly scope: string;

  constructor(scope: string) {
    this.scope = scope;
  }

  debug(message: string, ...args: unknown[]): void {
    if (import.meta.env.DEV) {
      console.debug(`[86:${this.scope}] ${message}`, ...args);
    }
  }

  info(message: string, ...args: unknown[]): void {
    console.info(`[86:${this.scope}] ${message}`, ...args);
  }

  warn(message: string, ...args: unknown[]): void {
    console.warn(`[86:${this.scope}] ${message}`, ...args);
  }

  error(message: string, ...args: unknown[]): void {
    console.error(`[86:${this.scope}] ${message}`, ...args);
  }
}

export function createLogger(scope: string): SubsystemLogger {
  return new SubsystemLogger(scope);
}
