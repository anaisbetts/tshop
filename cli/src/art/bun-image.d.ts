declare module "bun" {
  export interface ImageMetadata {
    width: number;
    height: number;
    format: string;
  }

  export interface ImageResizeOptions {
    fit?: "cover" | "contain" | "fill" | "inside" | "outside";
  }

  export interface ImageWebpOptions {
    quality?: number;
  }

  export class Image {
    readonly width: number;
    readonly height: number;
    constructor(input: Uint8Array | ArrayBuffer | Blob | string);
    metadata(): Promise<ImageMetadata>;
    resize(
      width?: number | null,
      height?: number | null,
      options?: ImageResizeOptions,
    ): Image;
    webp(options?: number | ImageWebpOptions): Image;
    bytes(): Promise<Uint8Array>;
  }
}

export {};
