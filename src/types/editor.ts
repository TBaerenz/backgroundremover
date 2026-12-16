export type AiModelId = 'isnet' | 'u2netp';

export type ToolMode =
  | 'ai'
  | 'wand'
  | 'checkerboard'
  | 'lasso-free'
  | 'lasso-poly'
  | 'erase'
  | 'restore'
  | 'pan';

export type PreviewBackground = 'checkerboard' | 'black' | 'white' | 'neongreen';

export type AspectPreset = 'original' | '1:1' | '4:3' | '16:9';

export type CustomBackgroundType =
  | 'transparent'
  | 'solid'
  | 'gradient'
  | 'image';

export interface MaskRefinementSettings {
  feather: number; // 0..12 px
  choke: number; // -8..8 px (negative shrinks/erodes edge, positive expands)
  decontaminate: number; // 0..100 %
}

export interface CropSettings {
  autoTrim: boolean;
  padding: number; // 0..64 px
  aspect: AspectPreset;
}

export interface CreativeExtrasSettings {
  dropShadow: boolean;
  shadowBlur: number;
  shadowOffsetY: number;
  shadowOpacity: number;
  outline: boolean;
  outlineSize: number;
  outlineColor: string;
  backgroundType: CustomBackgroundType;
  solidColor: string;
  gradientFrom: string;
  gradientTo: string;
  backgroundImageUrl: string | null;
}

export interface LoadedImageDocument {
  id: string;
  name: string;
  originalWidth: number;
  originalHeight: number;
  workWidth: number;
  workHeight: number;
  sourceCanvas: HTMLCanvasElement;
  workRgba: Uint8ClampedArray;
  baseMask: Uint8Array;
}

export type ModelCacheState =
  | 'unknown'
  | 'not-cached'
  | 'downloading'
  | 'cached';

export type InferenceBackend = 'webgpu' | 'wasm-single' | 'unknown';

export interface ModelDownloadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  phase: 'downloading' | 'initializing' | 'inferring';
}

export interface BatchItem {
  id: string;
  name: string;
  file: File;
  width: number;
  height: number;
  status: 'pending' | 'processing' | 'done' | 'error';
  resultPng?: Uint8Array;
  previewUrl?: string;
  errorMessage?: string;
}
