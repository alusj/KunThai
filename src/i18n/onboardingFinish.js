// Sign-up's two screens (identity, then "Choose your default experience"):
// the step line above the title, "Skip for now" on the choices screen, and
// the button's words while KunThai opens, and the one message that still
// stops sign-up there (the sign-in itself has ended). Grafted onto TRANSLATIONS as
// `onboardingFinish`; every locale carries the same keys and placeholders.
export const ONBOARDING_FINISH = {
  en: { stepOf: "Step {step} of {total}", skip: "Skip for now", entering: "Opening KunThai…", signInAgain: "Your sign-in has ended. Please sign in again." },
  fr: { stepOf: "Étape {step} sur {total}", skip: "Passer pour l'instant", entering: "Ouverture de KunThai…", signInAgain: "Votre connexion a expiré. Veuillez vous reconnecter." },
  es: { stepOf: "Paso {step} de {total}", skip: "Omitir por ahora", entering: "Abriendo KunThai…", signInAgain: "Tu sesión ha terminado. Vuelve a iniciar sesión." },
  zh: { stepOf: "第 {step} 步，共 {total} 步", skip: "暂时跳过", entering: "正在打开 KunThai…", signInAgain: "你的登录已失效，请重新登录。" },
  ar: { stepOf: "الخطوة {step} من {total}", skip: "تخطَّ الآن", entering: "جارٍ فتح KunThai…", signInAgain: "انتهت جلسة تسجيل دخولك. يرجى تسجيل الدخول مرة أخرى." },
  pt: { stepOf: "Etapa {step} de {total}", skip: "Pular por enquanto", entering: "Abrindo o KunThai…", signInAgain: "Sua sessão terminou. Entre novamente." },
  hi: { stepOf: "चरण {step} / {total}", skip: "अभी छोड़ें", entering: "KunThai खुल रहा है…", signInAgain: "आपका साइन-इन समाप्त हो गया है। कृपया फिर से साइन इन करें।" },
  bn: { stepOf: "ধাপ {step} / {total}", skip: "এখন বাদ দিন", entering: "KunThai খোলা হচ্ছে…", signInAgain: "আপনার সাইন-ইনের মেয়াদ শেষ হয়েছে। আবার সাইন ইন করুন।" },
  id: { stepOf: "Langkah {step} dari {total}", skip: "Lewati dulu", entering: "Membuka KunThai…", signInAgain: "Sesi masuk Anda telah berakhir. Silakan masuk lagi." },
  ur: { stepOf: "مرحلہ {step} از {total}", skip: "ابھی چھوڑ دیں", entering: "KunThai کھل رہا ہے…", signInAgain: "آپ کا سائن اِن ختم ہو گیا ہے۔ براہِ کرم دوبارہ سائن اِن کریں۔" },
  ru: { stepOf: "Шаг {step} из {total}", skip: "Пропустить", entering: "Открываем KunThai…", signInAgain: "Сеанс входа завершён. Войдите снова." },
  ja: { stepOf: "ステップ {step}/{total}", skip: "今はスキップ", entering: "KunThaiを開いています…", signInAgain: "サインインの有効期限が切れました。もう一度サインインしてください。" },
  mr: { stepOf: "पायरी {step} / {total}", skip: "आता वगळा", entering: "KunThai उघडत आहे…", signInAgain: "तुमचे साइन-इन संपले आहे. कृपया पुन्हा साइन इन करा." },
  vi: { stepOf: "Bước {step}/{total}", skip: "Bỏ qua lúc này", entering: "Đang mở KunThai…", signInAgain: "Phiên đăng nhập đã hết. Vui lòng đăng nhập lại." },
  de: { stepOf: "Schritt {step} von {total}", skip: "Jetzt überspringen", entering: "KunThai wird geöffnet…", signInAgain: "Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an." },
};
