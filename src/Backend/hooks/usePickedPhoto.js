import { useEffect, useState } from "react";

// An address for a picture just picked from the phone, so a form can show it
// before it is saved instead of only its file name. "" while there is none.
export function usePickedPhoto(file) {
  const [picked, setPicked] = useState({ file: null, url: "" });

  useEffect(() => {
    if (!file) {
      setPicked({ file: null, url: "" });
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPicked({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Never the last picture's address, which is gone by the time this one shows.
  return file && picked.file === file ? picked.url : "";
}
