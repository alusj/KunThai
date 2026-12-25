import { Capacitor } from "@capacitor/core";

// iPhone: every upload button in the app opens KunThai's own picker.
//
// iOS's standard web picker stops on a review screen ("1 Photo Selected,
// Location Included, Options") after each tap, and converts every video
// before handing it over, which took minutes for a long one. The app's own
// picker (KunThaiMediaPickCoordinator in
// ios/App/App/KunThaiBridgeViewController.swift) adds the photo or video on
// the tap. It only steps in when the page says an upload button was tapped,
// which is what this does. A button that opens the camera by itself
// (`capture`) and an iPhone older than iOS 18.4 keep the standard picker.

// Library, take a video, choose a file, cancel, take a photo, take either.
const LABELS = {
  en: ["Photo Library", "Take Video", "Choose File", "Cancel", "Take Photo", "Take Photo or Video"],
  fr: ["Photothèque", "Filmer une vidéo", "Choisir un fichier", "Annuler", "Prendre une photo", "Prendre une photo ou une vidéo"],
  es: ["Fototeca", "Grabar vídeo", "Elegir archivo", "Cancelar", "Hacer foto", "Hacer foto o vídeo"],
  zh: ["照片图库", "录制视频", "选取文件", "取消", "拍照", "拍照或录像"],
  ar: ["مكتبة الصور", "تصوير فيديو", "اختيار ملف", "إلغاء", "التقاط صورة", "التقاط صورة أو فيديو"],
  pt: ["Fototeca", "Gravar vídeo", "Escolher ficheiro", "Cancelar", "Tirar fotografia", "Tirar fotografia ou gravar vídeo"],
  hi: ["फ़ोटो लाइब्रेरी", "वीडियो बनाएँ", "फ़ाइल चुनें", "रद्द करें", "फ़ोटो लें", "फ़ोटो या वीडियो लें"],
  bn: ["ফটো লাইব্রেরি", "ভিডিও তুলুন", "ফাইল বেছে নিন", "বাতিল", "ছবি তুলুন", "ছবি বা ভিডিও তুলুন"],
  id: ["Perpustakaan Foto", "Rekam Video", "Pilih File", "Batal", "Ambil Foto", "Ambil Foto atau Video"],
  ur: ["فوٹو لائبریری", "ویڈیو بنائیں", "فائل منتخب کریں", "منسوخ کریں", "تصویر لیں", "تصویر یا ویڈیو لیں"],
  ru: ["Медиатека", "Снять видео", "Выбрать файл", "Отмена", "Снять фото", "Снять фото или видео"],
  ja: ["写真ライブラリ", "ビデオを撮る", "ファイルを選択", "キャンセル", "写真を撮る", "写真またはビデオを撮る"],
  mr: ["फोटो लायब्ररी", "व्हिडिओ घ्या", "फाइल निवडा", "रद्द करा", "फोटो घ्या", "फोटो किंवा व्हिडिओ घ्या"],
  vi: ["Thư viện ảnh", "Quay video", "Chọn tệp", "Hủy", "Chụp ảnh", "Chụp ảnh hoặc quay video"],
  de: ["Fotomediathek", "Video aufnehmen", "Datei auswählen", "Abbrechen", "Foto aufnehmen", "Foto oder Video aufnehmen"],
};

const VIDEO_FILE = /^\.(mp4|mov|m4v|3gp|webm)$/;
const IMAGE_FILE = /^\.(jpe?g|png|webp|gif|heic|heif|svg)$/;

// What an upload button takes: photos, videos, and the file types its
// "Choose File" offers. A button that names no type takes any file, and
// photos from the library.
export function pickerRequest({ accept = "", multiple = false } = {}) {
  const types = String(accept || "").split(",").map((type) => type.trim().toLowerCase()).filter(Boolean);
  const photos = !types.length || types.some((type) => type.startsWith("image/") || IMAGE_FILE.test(type));
  const videos = types.some((type) => type.startsWith("video/") || VIDEO_FILE.test(type));
  // 0 is "no limit". A screen with a limit of its own sends it right after
  // this (imageSelection.js).
  return { photos, videos, fileTypes: types, limit: multiple ? 0 : 1 };
}

let installed = false;

// Called once from main.jsx.
export function installNativeMediaPicker() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  try {
    if (Capacitor.getPlatform() !== "ios") return;
  } catch {
    return;
  }

  // In the capture phase, so the app hears about the tap before the picker
  // is asked for. A button that opens its input from code (input.click())
  // sends the same click.
  document.addEventListener("click", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "file" || input.hasAttribute("capture")) return;
    const request = pickerRequest(input);
    // Documents only: the standard picker opens Files, with no photo screen.
    if (!request.photos && !request.videos) return;
    // The app's language, as set on the page.
    const language = String(document.documentElement.lang || "en").slice(0, 2).toLowerCase();
    const [library, video, files, cancel, photo, either] = LABELS[language] || LABELS.en;
    const camera = !request.videos ? photo : !request.photos ? video : either;
    try {
      // Looked up at the tap: the app adds it as the page starts.
      window.webkit?.messageHandlers?.ktMediaPick?.postMessage({ ...request, labels: { library, camera, files, cancel } });
    } catch {
      // The standard picker opens as before.
    }
  }, true);
}
