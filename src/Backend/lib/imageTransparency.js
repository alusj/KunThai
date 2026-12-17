// Whether a decoded image (ImageBitmap or <img>) has see-through pixels,
// judged on a 64 px copy: a transparent background or rounded corners always
// show there. Used to keep logos and cut-out products see-through instead of
// turning those parts black in a JPEG.
export function hasTransparency(image) {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, 64, 64);
    const pixels = context.getImageData(0, 0, 64, 64).data;
    for (let index = 3; index < pixels.length; index += 4) {
      if (pixels[index] < 250) return true;
    }
    return false;
  } catch {
    return false;
  }
}

// Formats that can hold see-through parts.
export function mayBeTransparent(file) {
  return /^image\/(png|webp|avif)$/i.test(String(file?.type || ""));
}
