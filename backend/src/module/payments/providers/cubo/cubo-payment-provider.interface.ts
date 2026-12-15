export const CUBO_PAYMENT_PROVIDER = Symbol('CUBO_PAYMENT_PROVIDER');

export type CuboErrorCategory = 'certainFailure' | 'uncertain';

export type CuboProviderErrorCode =
  | 'CUBO_BAD_REQUEST'
  | 'CUBO_AUTH_ERROR'
  | 'CUBO_NOT_FOUND'
  | 'CUBO_RATE_LIMITED'
  | 'CUBO_UPSTREAM_ERROR'
  | 'CUBO_TIMEOUT'
  | 'CUBO_NETWORK_ERROR'
  | 'CUBO_INVALID_RESPONSE'
  | 'CUBO_REDIRECT_BLOCKED'
  | 'CUBO_CONFIG_ERROR';

export class CuboProviderError extends Error {
  readonly code: CuboProviderErrorCode;
  readonly httpStatus: number | null;
  readonly category: CuboErrorCategory;
  readonly correlationId: string;

  constructor(params: {
    code: CuboProviderErrorCode;
    httpStatus: number | null;
    category: CuboErrorCategory;
    correlationId: string;
    message: string;
  }) {
    super(params.message);
    this.name = 'CuboProviderError';
    this.code = params.code;
    this.httpStatus = params.httpStatus;
    this.category = params.category;
    this.correlationId = params.correlationId;
  }
}

export interface CuboCreateTransactionRequest {
  /** Monto entero positivo en centavos (ej. $10.50 USD -> 1050). */
  amount: number;
  currency?: 'USD';
  cardIdentifier?: string;
  referenceId?: string;
  branchId?: string;
  returnUrl?: string;
  description?: string;
  threeDSecure?: boolean;
}

export interface CuboTransactionResponse {
  id?: string;
  status: string;
  amount?: number;
  currency?: string;
  responseCode?: string;
  authorizationCode?: string;
  paymentLinkUrl?: string;
  threeDSecure?: Record<string, unknown>;
}

export interface CuboPaymentProvider {
  createTransaction(
    payload: CuboCreateTransactionRequest,
    idempotencyKey: string,
    correlationId?: string,
  ): Promise<CuboTransactionResponse>;

  createOneUseLink(
    payload: Record<string, unknown>,
    idempotencyKey: string,
    correlationId?: string,
  ): Promise<unknown>;

  getTransaction(
    transactionId: string,
    correlationId?: string,
  ): Promise<CuboTransactionResponse>;

  getTransactionByToken?(
    paymentIntentToken: string,
    correlationId?: string,
  ): Promise<unknown>;
}
