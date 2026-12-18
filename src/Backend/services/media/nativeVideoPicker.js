import { Capacitor } from "@capacitor/core";

// iPhone: a video-only upload button opens KunThai's own picker.
//
// iOS's standard picker converts every video before handing it to the page,
// at about the speed the video plays, so a long video took minutes to appear.
// The app's own picker (KunThaiVideoPickCoordinator in
// ios/App/App/KunThaiBridgeViewController.swift) takes the video as it is,
// at once. It only steps in when the page says a video-only button was
// tapped, which is what this does; every other upload button keeps the
// standard picker, and so does an iPhone older than iOS 18.4.

const LABELS = {
  en: ["Photo Library", "Take Video", "Choose File", "Cancel"],
  fr: ["Photothèque", "Filmer une vidéo", "Choisir un fichier", "Annuler"],
  es: ["Fototeca", "Grabar vídeo", "Elegir archivo", "Cancelar"],
  zh: ["照片图库", "录制视频", "选取文件", "取消"],
  ar: ["مكتبة الصور", "تصوير فيديو", "اختيار ملف", "إلغاء"],
  pt: ["Fototeca", "Gravar vídeo", "Escolher ficheiro", "Cancelar"],
  hi: ["फ़ोटो लाइब्रेरी", "वीडियो बनाएँ", "फ़ाइल चुनें", "रद्द करें"],
  bn: ["ফটো লাইব্রেরি", "ভিডিও তুলুন", "ফাইল বেছে নিন", "বাতিল"],
  id: ["Perpustakaan Foto", "Rekam Video", "Pilih File", "Batal"],
  ur: ["فوٹو لائبریری", "ویڈیو بنائیں", "فائل منتخب کریں", "منسوخ کریں"],
  ru: ["Медиатека", "Снять видео", "Выбрать файл", "Отмена"],
  ja: ["写真ライブラリ", "ビデオを撮る", "ファイルを選択", "キャンセル"],
  mr: ["फोटो लायब्ररी", "व्हिडिओ घ्या", "फाइल निवडा", "रद्द करा"],
  vi: ["Thư viện ảnh", "Quay video", "Chọn tệp", "Hủy"],
  de: ["Fotomediathek", "Video aufnehmen", "Datei auswählen", "Abbrechen"],
};

// True for accept="video/*" or a list of video types only.
export function acceptsOnlyVideo(accept = "") {
  const types = String(accept || "").split(",").map((type) => type.trim().toLowerCase()).filter(Boolean);
  return types.length > 0 && types.every((type) => type.startsWith("video/") || /^\.(mp4|mov|m4v|3gp|webm)$/.test(type));
}

let installed = false;

// Called once from main.jsx.
export function installNativeVideoPicker() {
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
    if (!(input instanceof HTMLInputElement) || input.type !== "file" || input.multiple) return;
    if (!acceptsOnlyVideo(input.accept) || input.hasAttribute("capture")) return;
    // The app's language, as set on the page.
    const language = String(document.documentElement.lang || "en").slice(0, 2).toLowerCase();
    const [library, camera, files, cancel] = LABELS[language] || LABELS.en;
    try {
      // Looked up at the tap: the app adds it as the page starts.
      window.webkit?.messageHandlers?.ktVideoPick?.postMessage({ labels: { library, camera, files, cancel } });
    } catch {
      // The standard picker opens as before.
    }
  }, true);
}
