import { create } from 'zustand';
import { ApiError, post, registerStepUpPrompt, setStepUpToken } from './api';
import { derivePasswordKeys } from './vault';

/**
 * Step-up confirmation (Phase 6.4). Dangerous actions answer 403 `step_up_required`; the API
 * client then calls `requestStepUp()`, which opens <StepUpDialog>, and retries once confirmed.
 * The token lasts 5 minutes and lives only in memory.
 */

interface StepUpState {
  open: boolean;
  needsCode: boolean;
  resolve: ((ok: boolean) => void) | null;
}

export const useStepUp = create<StepUpState>()(() => ({ open: false, needsCode: false, resolve: null }));

let pending: Promise<boolean> | null = null;

/** Opens the password prompt; resolves true once a step-up token is held. Concurrent calls share one prompt. */
export function requestStepUp(): Promise<boolean> {
  if (pending) return pending;
  pending = new Promise<boolean>((resolve) => {
    useStepUp.setState({ open: true, resolve: (ok) => { pending = null; useStepUp.setState({ open: false, resolve: null }); resolve(ok); } });
  });
  return pending;
}

registerStepUpPrompt(requestStepUp);

/**
 * Exchanges a password (and 2FA code, when enabled) for a step-up token.
 * Throws ApiError; `code === 'totp_required'` on the error means a 2FA code is needed.
 */
export async function stepUpWithPassword(username: string, password: string, code?: string) {
  const params = await post<{ kdfSalt: string; kdfIterations: number }>('/auth/prelogin', { username });
  const { authKey } = await derivePasswordKeys(password, params.kdfSalt, params.kdfIterations);
  return stepUpWithAuthKey(authKey, code);
}

export async function stepUpWithAuthKey(authKey: string, code?: string) {
  const issued = await post<{ token: string; expiresAt: number }>('/me/reauth', { authKey, code: code?.trim() || undefined });
  setStepUpToken(issued);
}

export const needsTotp = (e: unknown) => e instanceof ApiError && e.code === 'totp_required';
