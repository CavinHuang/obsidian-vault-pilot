export function encode(
  input: ArrayBuffer | ArrayBufferView,
  sampleRate: number,
): Promise<{ data: Uint8Array; duration: number }>;
export function decode(
  input: ArrayBuffer | ArrayBufferView,
  sampleRate: number,
): Promise<{ data: Uint8Array; duration: number }>;
export function isSilk(data: ArrayBuffer | ArrayBufferView): boolean;
