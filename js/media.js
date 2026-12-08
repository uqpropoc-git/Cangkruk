export const MediaHelper = {
  async compressImage(file, maxSide = 1600, quality = 0.75) {
    const img = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    let { width, height } = img;
    if (width > maxSide || height > maxSide) {
      if (width >= height) {
        height = Math.round((height * maxSide) / width);
        width = maxSide;
      } else {
        width = Math.round((width * maxSide) / height);
        height = maxSide;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    const mime = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const dataUrl = canvas.toDataURL(mime, quality);
    const base64Data = dataUrl.split(',')[1];
    const approxBytes = Math.round((base64Data.length * 3) / 4);

    if (approxBytes > 5 * 1024 * 1024) {
      throw new Error('Ukuran gambar setelah kompresi melebihi batas 5 MB');
    }

    return {
      media_type: 'image',
      file_name: file.name.replace(/\.[^.]+$/, mime === 'image/webp' ? '.webp' : '.jpg'),
      mime_type: mime,
      file_size: approxBytes,
      width,
      height,
      base64_data: base64Data
    };
  },

  async readVideoFile(file) {
    if (file.size > 25 * 1024 * 1024) {
      throw new Error('Ukuran video melebihi batas 25 MB');
    }
    const base64Data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    return {
      media_type: 'video',
      file_name: file.name,
      mime_type: file.type || 'video/mp4',
      file_size: file.size,
      base64_data: base64Data
    };
  }
};