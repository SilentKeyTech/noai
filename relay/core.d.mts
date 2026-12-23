export declare const UPSTREAM: string;
export declare const MAX_BODY_BYTES: number;
export declare const MAX_TOKENS: number;
export declare function refuse(body: string): string | null;
export declare function relay(
  request: Request,
  env: Record<string, string | undefined>,
  fetchImpl?: (url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array }) => Promise<Response>,
): Promise<Response>;
export declare const VOICE_TOKEN_URL: string;
export declare const VOICE_TOKEN_SECONDS: number;
export declare const VOICE_SESSION_SECONDS: number;
export declare function voiceToken(
  request: Request,
  env: Record<string, string | undefined>,
  fetchImpl?: (url: string, init: { method: string; headers: Record<string, string> }) => Promise<Response>,
): Promise<Response>;
export declare function _resetLimits(): void;
export declare const RELAY_SIGNATURE_HEADER: string;
export declare const RELAY_KEY_HEADER: string;
export declare const RELAY_AT_HEADER: string;
export declare function relayMessage(requestHash: string, responseHash: string, at: string): Uint8Array;
export interface RelaySigner {
  key: CryptoKey;
  /** the public key as SubjectPublicKeyInfo DER, base64url */
  publicKey: string;
}
export declare function signingKey(env: Record<string, string | undefined>): Promise<RelaySigner | null>;
export declare function signResponse(signer: RelaySigner | null, requestBytes: Uint8Array, responseBytes: Uint8Array, at?: string): Promise<Record<string, string>>;
