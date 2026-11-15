export interface TakeoutMetadata {
  takenAt?: string;
  gps?: { lat: number; lng: number };
  description?: string;
}

export function findTakeoutSidecar(mediaPath: string, sidecarPaths: string[]): string | null;
export function parseTakeoutSidecar(input: string | unknown): TakeoutMetadata;
export function readTakeoutSidecar(stream: AsyncIterable<Uint8Array | ArrayBuffer>): Promise<TakeoutMetadata>;
