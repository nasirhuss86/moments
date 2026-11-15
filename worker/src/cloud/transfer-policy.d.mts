export interface TransferFileProgress { size: number; doneBytes: number }
export function failureTransition(attempts: number, maxAttempts?: number): { status: 'queued' | 'failed'; attempts: number };
export function progressTransition(file: TransferFileProgress, input: { size?: number; doneBytes?: number }): TransferFileProgress;
export function summarizeFileStats(stats: { total: number; failed: number; done: number; bytes: number; doneBytes: number }): {
  total: number; failed: number; done: number; bytes: number; doneBytes: number; status: 'failed' | 'complete';
};
export function summarizeFiles(files: Array<TransferFileProgress & { status: string }>): ReturnType<typeof summarizeFileStats>;
export function duplicateSignature(file: { name?: string; size?: number; modifiedTime?: string | null }): Promise<string>;
export function isRetryable(status: number, attempt: number, maxAttempts?: number): boolean;
export function retryDelay(error: { retryAfter?: string | null }, attempt: number, now?: number): number;