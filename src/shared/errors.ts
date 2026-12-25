export class NotImplementedError extends Error {
  constructor(message = 'This feature is not yet implemented.') {
    super(message);
    this.name = 'NotImplementedError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export type AIErrorCode =
  | 'MISSING_KEY'
  | 'INVALID_KEY'
  | 'RATE_LIMITED'
  | 'INVALID_MODEL'
  | 'NETWORK_ERROR'
  | 'PROVIDER_ERROR';

export interface AIProviderErrorOptions {
  code?: AIErrorCode;
  status?: number;
  cause?: unknown;
}

export class AIProviderError extends Error {
  readonly code: AIErrorCode;
  readonly status?: number;

  constructor(message: string, options: AIProviderErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AIProviderError';
    this.code = options.code ?? 'PROVIDER_ERROR';
    this.status = options.status;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PinRequiredError extends Error {
  constructor(message = 'Parent/Teacher PIN is required to perform this action.') {
    super(message);
    this.name = 'PinRequiredError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
