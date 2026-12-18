import { useLayoutEffect, useState } from "react";

// The form keeps the selected File for Save. Its object URL is only for
// display, and can be released even when an upload is still running.
function usePhotoUrl(value) {
  const file = value instanceof Blob ? value : null;
  const [preview, setPreview] = useState("");
  useLayoutEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return file ? preview : value;
}

export function useProfilePhotoPreview(values) {
  const avatarUrl = usePhotoUrl(values.avatarUrl);
  const coverUrl = usePhotoUrl(values.coverUrl);
  return { ...values, avatarUrl, coverUrl };
}
