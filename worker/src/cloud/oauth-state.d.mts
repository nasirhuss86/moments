export type CloudProvider = 'google' | 'dropbox' | 'onedrive';
export interface OAuthStatePayload {
  provider: CloudProvider;
  nonce: string;
  expiresAt: number;
}
export declare function createOAuthState(secret: string, payload: OAuthStatePayload): Promise<string>;
export declare function parseOAuthState(secret: string, state: string, now?: number): Promise<OAuthStatePayload>;
export declare function createPkcePair(): Promise<{ verifier: string; challenge: string }>;

