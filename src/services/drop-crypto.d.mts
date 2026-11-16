export declare const DROP_INFO: string;
export declare function b64u(bytes: ArrayBuffer | Uint8Array): string;
export declare function fromB64u(s: string): Uint8Array<ArrayBuffer>;
export declare function createDropKeys(): Promise<{ publicKey: string; privatePkcs8: Uint8Array<ArrayBuffer>; titleKey: Uint8Array<ArrayBuffer> }>;
export declare function dropFragment(publicKey: string, titleKey: Uint8Array): string;
export declare function parseDropFragment(hash: string): { publicKey: string; titleKey: Uint8Array<ArrayBuffer> } | null;
export declare function encryptDropTitle(titleKey: Uint8Array<ArrayBuffer>, title: string): Promise<string>;
export declare function decryptDropTitle(titleKey: Uint8Array<ArrayBuffer>, encTitle: string): Promise<string>;
export declare function wrapForDrop(linkPublicKey: string, rawItemKey: Uint8Array<ArrayBuffer>, uploaderName?: string | null): Promise<{
  ephemeralPublicKey: string; wrappedItemKey: string; uploaderNameEnc: string | null;
}>;
export declare function importDropPrivateKey(pkcs8: Uint8Array<ArrayBuffer>): Promise<CryptoKey>;
export declare function unwrapFromDrop(privateKey: CryptoKey, linkPublicKey: string, upload: {
  ephemeralPublicKey: string; wrappedItemKey: string; uploaderNameEnc?: string | null;
}): Promise<{ rawItemKey: Uint8Array<ArrayBuffer>; uploaderName: string | null }>;
