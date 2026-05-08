// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * Image Storage Utility
 * Handles saving and loading images via Electron IPC or HTTP backend
 */

import { detectMode } from './runtime-mode';
import { createHttpImageStorage, type ImageStorageApi } from './storage-backends/http-image-storage';

// Type declarations for the imageStorage API exposed by preload
declare global {
  interface Window {
    imageStorage?: {
      saveImage: (url: string, category: string, filename: string) => Promise<{ success: boolean; localPath?: string; error?: string }>;
      getImagePath: (localPath: string) => Promise<string | null>;
      deleteImage: (localPath: string) => Promise<boolean>;
      readAsBase64: (localPath: string) => Promise<{ success: boolean; base64?: string; mimeType?: string; size?: number; error?: string }>;
      getAbsolutePath: (localPath: string) => Promise<string | null>;
    };
  }
}

const noopBackend: ImageStorageApi = {
  saveImage: async () => ({ success: false, error: 'not available' }),
  readAsBase64: async () => ({ success: false, error: 'not available' }),
  deleteImage: async () => false,
  getImagePath: async () => null,
  getAbsolutePath: async () => null,
};

function getBackend(): ImageStorageApi {
  const mode = detectMode();
  if (mode === 'electron' && typeof window !== 'undefined' && window.imageStorage) {
    return window.imageStorage as ImageStorageApi;
  }
  if (mode === 'web') return createHttpImageStorage();
  return noopBackend;
}

export type ImageCategory = 'characters' | 'scenes' | 'shots' | 'wardrobe' | 'videos' | 'styles' | 'props';

/**
 * Check if running in Electron environment
 */
export const isElectron = (): boolean => {
  return typeof window !== 'undefined' && !!window.imageStorage;
};

/**
 * Save an image from URL to local storage
 * @param url - The URL of the image to save
 * @param category - Category folder (characters, scenes, shots, wardrobe)
 * @param filename - Optional filename hint
 * @returns Local path (local-image://...) or original URL if not in Electron
 */
export async function saveImageToLocal(
  url: string, 
  category: ImageCategory, 
  filename: string = 'image.png'
): Promise<string> {
  if (detectMode() === 'browser-only') {
    console.warn('browser-only mode: image will not be saved');
    return url;
  }

  try {
    const result = await getBackend().saveImage(url, category, filename);
    
    if (result.success && result.localPath) {
      console.log(`Image saved locally: ${result.localPath}`);
      return result.localPath;
    } else {
      console.error('Failed to save image:', result.error);
      return url; // Fallback to original URL
    }
  } catch (error) {
    console.error('Error saving image:', error);
    return url; // Fallback to original URL
  }
}

/**
 * Resolve a local-image:// path to an actual file:// URL
 * Falls back to the original path if not a local-image path or not in Electron
 */
export async function resolveImagePath(path: string): Promise<string> {
  // If not a local-image path, return as-is
  if (!path.startsWith('local-image://')) {
    return path;
  }

  // In browser-only mode, can't resolve local paths
  if (detectMode() === 'browser-only') {
    console.warn('browser-only mode: cannot resolve local image path');
    return path;
  }

  try {
    const resolvedPath = await getBackend().getImagePath(path);
    return resolvedPath || path;
  } catch (error) {
    console.error('Error resolving image path:', error);
    return path;
  }
}

/**
 * Delete a locally stored image
 */
export async function deleteLocalImage(localPath: string): Promise<boolean> {
  if (!localPath.startsWith('local-image://')) {
    return false;
  }

  if (detectMode() === 'browser-only') {
    return false;
  }

  try {
    return await getBackend().deleteImage(localPath);
  } catch (error) {
    console.error('Error deleting image:', error);
    return false;
  }
}

/**
 * Read a local image as base64 (for AI API calls like video generation)
 * Works with local-image://, file://, or absolute paths
 * @returns base64 data URL (e.g., "data:image/png;base64,...")
 */
export async function readImageAsBase64(imagePath: string): Promise<string | null> {
  // If already a data URL, return as-is
  if (imagePath.startsWith('data:')) {
    return imagePath;
  }

  // If it's a remote URL, fetch and convert
  if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) {
    try {
      const response = await fetch(imagePath);
      const blob = await response.blob();
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch (error) {
      console.error('Error fetching remote image:', error);
      return null;
    }
  }

  // For local images, use backend
  if (detectMode() === 'browser-only') {
    console.warn('browser-only mode: cannot read local image');
    return null;
  }

  try {
    const result = await getBackend().readAsBase64(imagePath);
    if (result.success && result.base64) {
      return result.base64;
    }
    console.error('Failed to read image:', result.error);
    return null;
  } catch (error) {
    console.error('Error reading image as base64:', error);
    return null;
  }
}

/**
 * Get the absolute file path for a local-image:// URL
 * Useful for local video generation tools like FFmpeg
 */
export async function getAbsoluteImagePath(localPath: string): Promise<string | null> {
  if (!localPath.startsWith('local-image://')) {
    // Already an absolute path or other format
    return localPath;
  }

  if (detectMode() === 'browser-only') {
    console.warn('browser-only mode: cannot get absolute path');
    return null;
  }

  try {
    return await getBackend().getAbsolutePath(localPath);
  } catch (error) {
    console.error('Error getting absolute path:', error);
    return null;
  }
}

/**
 * Save a video from URL to local storage
 * @param url - The URL of the video to save
 * @param filename - Optional filename hint
 * @returns Local path (local-image://videos/...) or original URL if not in Electron
 */
export async function saveVideoToLocal(
  url: string, 
  filename: string = 'video.mp4'
): Promise<string> {
  // If already local, return as-is
  if (url.startsWith('local-image://') || url.startsWith('data:')) {
    return url;
  }

  if (detectMode() === 'browser-only') {
    return url;
  }

  try {
    const result = await getBackend().saveImage(url, 'videos', filename);
    
    if (result.success && result.localPath) {
      console.log(`Video saved locally: ${result.localPath}`);
      return result.localPath;
    } else {
      console.error('Failed to save video:', result.error);
      return url;
    }
  } catch (error) {
    console.error('Error saving video:', error);
    return url;
  }
}
