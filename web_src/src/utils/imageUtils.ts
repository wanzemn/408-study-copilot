import type React from 'react';
import type { ChatImageAttachment } from '../types';

export const MAX_NOTE_IMAGES = 4;

export async function compressImageFile(
  file: File,
  maxSide = 1280,
  quality = 0.80
): Promise<ChatImageAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片格式无法解析'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const ratio = Math.min(maxSide / width, maxSide / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('画布初始化失败'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({
          id: `img_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
          data_url: dataUrl,
          mime_type: 'image/jpeg',
          name: file.name || 'image.jpg',
        });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function extractClipboardImageFiles(e: React.ClipboardEvent): File[] {
  const imgFiles: File[] = [];
  const items = e.clipboardData?.items;
  if (items) {
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const f = items[i].getAsFile();
        if (f) imgFiles.push(f);
      }
    }
  }
  if (imgFiles.length === 0 && e.clipboardData?.files?.length) {
    for (let i = 0; i < e.clipboardData.files.length; i++) {
      const f = e.clipboardData.files[i];
      if (f.type.startsWith('image/')) imgFiles.push(f);
    }
  }
  return imgFiles;
}
